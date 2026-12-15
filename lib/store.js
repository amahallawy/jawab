/* File-backed JSON document store (main process only). Fixed allow-list of document names, atomic writes. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const NAMES = Object.freeze(['workspace', 'environments', 'history', 'collections']);
const MAX_BYTES = 20 * 1024 * 1024;

/** Revision of a document = sha256 of its file text; null when the file does not exist. */
function revOfText(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
/** Text without a leading byte order mark. Editors that save "UTF-8 with BOM" add one, and JSON.parse refuses it. */
function stripBom(text) { return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; }

// One counter for the whole process, not one per store: two stores on the same folder must not pick the same temporary file (issue 49).
let tmpSeq = 0;

/** A temporary file of writeWithRev: <document>.json.<pid>.<n>.tmp. */
const TMP_RE = new RegExp('^(?:' + NAMES.join('|') + ')\\.json\\.\\d+\\.\\d+\\.tmp$');
/**
 * A temporary file at least this old (or dated this far ahead) is a leftover of a killed writer; per store the limit is
 * also at least twice the time a save may wait for the lock, the longest a live one exists. Its process id is not used: a
 * writer on another system sharing the folder (WSL, a container) has ids that mean nothing here.
 */
const TMP_STALE_MIN_MS = 60 * 1000;
/** A break lock (see withBreakLock) is held for milliseconds; one this old was left by a killed process. */
const BREAK_STALE_MS = 2000;
const LOCK_BUSY = ['EEXIST', 'EPERM', 'EACCES', 'EBUSY'];
/**
 * How long a save keeps retrying the rename over a data file another program has open (issue 83). On Windows the rename
 * fails with EPERM (or EBUSY, EACCES) while any process has the file open. Measured on Windows 11 / NTFS, Node 24, with
 * 4 to 8 processes each reading the file every 10 ms and the rename retried at the timer's pace (a 2 to 6 ms timeout
 * fires about every 16 ms on Windows): 8 to 23 % of first tries failed, 3 to 13 % of saves needed more than the old
 * 0.4 s, and the longest wait was 2.9 s for a 100 KB file and 4.9 s for a 2 MB file. Readers that never pause can hold
 * the file for minutes, which no budget covers: after the budget the save fails with code IN_USE. The budget is about
 * 1.2 times the longest wait seen; the rename runs inside the cross-process lock, so it stays well below the stale-lock
 * age (60 % of it at most).
 */
const RENAME_BUDGET_MS = 6000;
const RENAME_BUSY = ['EPERM', 'EBUSY', 'EACCES'];

/** What a lock file says about its owner, and what this process writes into its own. */
const OWNER = JSON.stringify({ pid: process.pid, platform: process.platform, host: os.hostname() });

/** Whether a process with this id is running on this system. */
function isAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false; // 0 and negative ids mean process groups to kill()
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } // EPERM: it exists, it is not ours to signal
}

function createStore(dir, opts) {
  const maxBytes = (opts && opts.maxBytes) || MAX_BYTES;
  // A file that does not parse may still be mid-write by another program: it counts as settled once it has not
  // changed for settleMs, and it is watched for at most settleMaxMs.
  const settleMs = (opts && opts.settleMs) || 1000;
  const settleMaxMs = (opts && opts.settleMaxMs) || 5000;
  const queues = new Map(); // name -> promise chain, so writes to one document never interleave
  // A lock this old belongs to a crashed or hung writer and is broken. A save waits longer than that before it gives up,
  // so a lock that turns stale while a save waits costs no failed save (issue 82).
  const lockStaleMs = (opts && opts.lockStaleMs) || 10000;
  const lockGiveUpMs = lockStaleMs + Math.max(2000, lockStaleMs / 2);
  const tmpStaleMs = Math.max(TMP_STALE_MIN_MS, 2 * lockGiveUpMs);
  const renameBudgetMs = Math.min((opts && opts.renameBudgetMs) || RENAME_BUDGET_MS, 0.6 * lockStaleMs);

  function fileOf(name) {
    if (typeof name !== 'string' || !NAMES.includes(name)) throw new Error('Unknown document: ' + String(name).slice(0, 40));
    return path.join(dir, name + '.json');
  }

  /** An error a save fails with, whose message names the file but not its folder (it is shown to the user and to MCP clients). */
  function renameError(code, to, text, cause) {
    const err = new Error(path.basename(to) + ' could not be replaced: ' + text, { cause });
    err.code = code;
    return err;
  }

  /**
   * Rename, retried at the timer's pace while the target is held open by another program, for budgetMs (default: see
   * RENAME_BUDGET_MS). After the budget: code IN_USE. A read-only target fails at once with code READ_ONLY: waiting does
   * not help it.
   */
  async function renameWithRetry(from, to, budgetMs) {
    const budget = budgetMs === undefined ? renameBudgetMs : budgetMs;
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      try { return await fs.promises.rename(from, to); } catch (e) {
        if (!RENAME_BUSY.includes(e.code)) throw e;
        if (attempt === 1) {
          let st = null;
          try { st = await fs.promises.stat(to); } catch { /* missing or unreadable: treat as in use */ }
          if (st && st.isFile() && (st.mode & 0o200) === 0) throw renameError('READ_ONLY', to, 'it is read-only. Clear its read-only setting and try again.', e);
        }
        const waited = Date.now() - started;
        if (waited >= budget) {
          throw renameError('IN_USE', to, 'another program has it open. Tried for ' + (waited / 1000).toFixed(1) + ' s. ' +
            'Close programs that keep it open (such as a sync or backup tool, or an editor) and try again.', e);
        }
        await sleep(2 + Math.floor(Math.random() * 5)); // in practice the next timer tick (about 16 ms on Windows)
      }
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * The process id in a lock file, or null: an older version's empty lock, one whose owner has not written it yet, or one
   * written on another system or computer (its ids mean nothing here). A null owner is judged by age alone.
   */
  async function lockOwner(lock) {
    let text;
    try { text = await fs.promises.readFile(lock, 'utf8'); } catch { return null; } // gone or held: decided by age
    let o;
    try { o = JSON.parse(text); } catch { return null; }
    if (!o || typeof o !== 'object' || o.platform !== process.platform || o.host !== os.hostname()) return null;
    return Number.isSafeInteger(o.pid) && o.pid > 0 ? o.pid : null;
  }

  /** stat() fields (bigint: exact file ids) that change when a lock is replaced by another one. */
  function lockId(st) { return [st.ino, st.dev, st.mtimeNs, st.birthtimeNs, st.isDirectory()].join(':'); }
  /**
   * Whether two stats are of the same file: id, volume and creation time (a file id alone is not unique on every file
   * system, e.g. ReFS). Not the modification time: closing a file may still update it.
   */
  function sameFile(a, b) { return a.ino === b.ino && a.dev === b.dev && a.birthtimeNs === b.birthtimeNs; }
  /** Remove a lock file only while it is still the file `mine` (a bigint stat), so a lock another writer put there stays. */
  async function unlinkIfSame(p, mine) {
    let there;
    try { there = await fs.promises.stat(p, { bigint: true }); } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    if (sameFile(there, mine)) await fs.promises.unlink(p);
  }

  /** Remove a lock path: a file is deleted; a folder is removed when empty, else moved aside with its content kept. */
  async function removeLockPath(p, st) {
    if (!st.isDirectory()) return fs.promises.unlink(p);
    try { await fs.promises.rmdir(p); } catch (e) {
      if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') throw e;
      await fs.promises.rename(p, p + '.stale-' + Date.now());
    }
  }

  /**
   * Run fn holding <lock>.break, or resolve undefined when it cannot be had before the deadline. Only its holder removes
   * the lock, after checking that the lock is still the one it judged: without it, two waiters could both judge one stale
   * lock, and the slower one remove the lock the faster one had just taken, letting two writers in at once (issue 82).
   * A break lock left by a killed process expires after BREAK_STALE_MS.
   */
  async function withBreakLock(lock, deadline, fn) {
    const brk = lock + '.break';
    const firstSeen = new Map();
    let handle;
    for (;;) {
      try { handle = await fs.promises.open(brk, 'wx'); break; } catch (e) {
        if (!LOCK_BUSY.includes(e.code)) throw e;
        try {
          const st = await fs.promises.stat(brk, { bigint: true });
          const now = Date.now(), id = lockId(st);
          if (!firstSeen.has(id)) firstSeen.set(id, now);
          if (st.isDirectory() || Math.max(now - Number(st.mtimeMs), now - firstSeen.get(id)) > BREAK_STALE_MS) {
            const again = await fs.promises.stat(brk, { bigint: true }); // still the one judged? else judge the new one next time
            if (lockId(again) === id) await removeLockPath(brk, again);
          }
        } catch { /* vanished, or held: try again */ }
        if (Date.now() > deadline) return undefined;
        await sleep(2 + Math.floor(Math.random() * 8));
      }
    }
    try { return await fn(); } finally {
      let mine = null;
      try { mine = await handle.stat({ bigint: true }); } catch { /* left to expire */ }
      try { await handle.close(); } catch { /* ignore */ }
      if (mine) { try { await unlinkIfSame(brk, mine); } catch { /* left to expire */ } } // only while it is still ours
    }
  }

  /**
   * Remove the lock when it is stale; true when it was removed (or changed meanwhile), so the caller tries again at once.
   * Stale: a directory (never one of ours); a lock whose owner process has exited; or one older than lockStaleMs. The age
   * is never less than how long this waiter has seen the same lock, so a modification time in the future still expires.
   */
  async function breakIfStale(lock, firstSeen, deadline) {
    const st = await fs.promises.stat(lock, { bigint: true });
    const now = Date.now(), id = lockId(st);
    if (!firstSeen.has(id)) firstSeen.set(id, now);
    let stale = st.isDirectory() || Math.max(now - Number(st.mtimeMs), now - firstSeen.get(id)) > lockStaleMs;
    if (!stale) { const owner = await lockOwner(lock); stale = owner !== null && !isAlive(owner); }
    if (!stale) return false;
    const done = await withBreakLock(lock, deadline, async () => {
      let now2;
      try { now2 = await fs.promises.stat(lock, { bigint: true }); } catch (e) {
        if (e.code === 'ENOENT') return true;
        throw e;
      }
      if (lockId(now2) === id) await removeLockPath(lock, now2); // else replaced meanwhile: judge the new one
      return true;
    });
    return done === true;
  }

  /**
   * Release our lock, given the stat of our (closed) lock file: remove it only while it is still ours. A waiter removes it
   * in our place only after it is older than lockStaleMs, and may then have put its own there. (Not done under the break
   * lock: every save would queue on it, and it would only narrow the case of a writer stalled longer than lockStaleMs.)
   */
  async function releaseLock(lock, mine) { await unlinkIfSame(lock, mine); }

  /**
   * Cross-process lock around "check rev + rename" so two processes (the app and the MCP server) cannot both pass the check.
   * Created with O_EXCL and holding its owner (OWNER); a stale lock (see breakIfStale) is broken, and only by the holder
   * of the break lock.
   */
  async function withLock(file, fn) {
    const lock = file + '.lock';
    const deadline = Date.now() + lockGiveUpMs;
    const firstSeen = new Map(); // lockId -> when this waiter first saw it
    let handle;
    for (;;) {
      try { handle = await fs.promises.open(lock, 'wx'); break; } catch (e) {
        if (!LOCK_BUSY.includes(e.code)) throw e;
        let broken = false;
        try { broken = await breakIfStale(lock, firstSeen, deadline); } catch { /* vanished, or held by its owner: try again */ }
        if (broken) continue;
        if (Date.now() > deadline) throw new Error('Document is locked by another writer (' + path.basename(lock) + ')', { cause: e });
        await sleep(10 + Math.floor(Math.random() * 20));
      }
    }
    try {
      try { await handle.writeFile(OWNER); } catch { /* without an owner the lock still holds; it expires by age */ }
      return await fn();
    } finally {
      let mine = null;
      try { mine = await handle.stat({ bigint: true }); } catch { /* checked below */ }
      try { await handle.close(); } catch { /* ignore */ } // closed before removal: on Windows an open file lingers as "delete pending"
      if (mine) { try { await releaseLock(lock, mine); } catch { /* could not check it: left to expire by age */ } }
    }
  }

  /** Current rev of the file on disk (null when missing), read straight from the file. */
  async function revNow(file) {
    try { return revOfText(await fs.promises.readFile(file, 'utf8')); } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  /** The document in this file text, or undefined when the text is not a JSON object or array. */
  function parseDoc(text) {
    try {
      const v = JSON.parse(stripBom(text));
      return v !== null && typeof v === 'object' ? v : undefined;
    } catch { return undefined; }
  }

  function unreadable(name) {
    const err = new Error(name + '.json could not be read: it is not valid JSON, or another program is still writing it. It was left as it is.');
    err.code = 'UNREADABLE';
    return err;
  }

  /**
   * {data, rev}: data is the parsed document (null when missing); rev is the sha256 of the file text as it is on disk
   * (null when missing).
   *
   * A file that does not parse is first given time: another program may be half-way through writing it, so it is read
   * again until it parses or it has not changed for settleMs. "Not changed" means the same text and modification
   * time on every read for that long, or a modification time that far in the past (so a file that has long been
   * corrupt is not waited on). A file another program holds open (EBUSY, EPERM, EACCES) counts as still being written.
   *
   * A file that settled and still does not parse is renamed to name.json.corrupt-<ts> and {data:null, rev:null}
   * returned, unless ropts.quarantine is false: then it is left in place and the read rejects with code 'UNREADABLE'.
   * A file that is still changing or held open when the wait runs out is never renamed: the read rejects with
   * 'UNREADABLE' whatever the option says.
   */
  async function readWithRev(name, ropts) {
    const file = fileOf(name);
    const started = Date.now();
    let seenText = null, seenMtime = NaN, seenAt = 0; // the unreadable state last observed, and since when
    for (;;) {
      let text = null;
      try { text = await fs.promises.readFile(file, 'utf8'); } catch (e) {
        if (e.code === 'ENOENT') return { data: null, rev: null };
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      }
      const now = Date.now();
      if (text !== null) {
        const v = parseDoc(text);
        if (v !== undefined) return { data: v, rev: revOfText(text) };
        let mtimeMs = NaN;
        try { mtimeMs = (await fs.promises.stat(file)).mtimeMs; } catch { /* gone or busy: the next read says which */ }
        if (text !== seenText || mtimeMs !== seenMtime) { seenText = text; seenMtime = mtimeMs; seenAt = now; }
        const quietFor = Math.max(now - seenAt, mtimeMs <= now ? now - mtimeMs : 0);
        if (quietFor >= settleMs) break; // settled, and not a document
        if (now - started >= settleMaxMs) throw unreadable(name); // still being written: hands off
        await sleep(Math.min(100, Math.max(10, settleMs - quietFor)));
      } else {
        seenText = null; // held open by its writer
        if (now - started >= settleMaxMs) throw unreadable(name);
        await sleep(100);
      }
    }
    if (ropts && ropts.quarantine === false) throw unreadable(name);
    try { await renameWithRetry(file, file + '.corrupt-' + Date.now(), 1000); } catch (e2) { /* leave it in place */ } // a short try: the read has waited already
    return { data: null, rev: null };
  }

  /** Parsed document, or null when missing (see readWithRev). */
  async function read(name, ropts) { return (await readWithRev(name, ropts)).data; }

  /**
   * Atomic write. With opts.expectedRev (a rev from readWithRev, or null = "file must not exist") the write is refused with
   * code 'CONFLICT' when the file on disk has a different rev; the check runs inside the per-document queue, right before
   * the rename (under a cross-process lock, so a concurrent writer cannot slip in between). Without expectedRev the write is unconditional. Resolves {rev} of the new file.
   */
  function writeWithRev(name, data, wopts) {
    let file;
    try { file = fileOf(name); } catch (e) { return Promise.reject(e); }
    if (data === null || typeof data !== 'object') return Promise.reject(new Error('Document must be an object or array'));
    let text;
    try { text = JSON.stringify(data); } catch (e) { return Promise.reject(new Error('Data is not JSON-serialisable')); }
    if (typeof text !== 'string') return Promise.reject(new Error('Data is not JSON-serialisable'));
    if (Buffer.byteLength(text, 'utf8') > maxBytes) return Promise.reject(new Error('Document too large (limit ' + Math.round(maxBytes / 1048576) + ' MB)'));
    const checkRev = !!wopts && wopts.expectedRev !== undefined;
    const expectedRev = checkRev ? wopts.expectedRev : undefined;
    const run = async () => {
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = file + '.' + process.pid + '.' + (++tmpSeq) + '.tmp'; // unique per writer: another process, or another store in this one, may be writing the same document
      try {
        await fs.promises.writeFile(tmp, text, 'utf8');
        if (checkRev) {
          await withLock(file, async () => {
            const current = await revNow(file);
            if (current !== expectedRev) {
              const err = new Error('Document "' + name + '" was changed by someone else (revision mismatch)');
              err.code = 'CONFLICT';
              throw err;
            }
            await renameWithRetry(tmp, file);
          });
        } else await renameWithRetry(tmp, file);
      } catch (e) {
        try { await fs.promises.unlink(tmp); } catch (e2) { /* nothing to clean */ }
        throw e;
      }
      return { rev: revOfText(text) };
    };
    const next = (queues.get(name) || Promise.resolve()).then(run, run);
    queues.set(name, next.catch(() => {}));
    return next;
  }

  /** Same as writeWithRev, resolving true (the original contract). */
  function write(name, data, wopts) { return writeWithRev(name, data, wopts).then(() => true); }

  /** Rev of the file on disk right now (null when missing). Never parses, quarantines or changes anything: safe for watchers. */
  function peekRev(name) { return revNow(fileOf(name)); }

  /**
   * Remove the temporary files writers left behind when they were killed mid-save (issue 82): those older than
   * tmpStaleMs, or dated that far ahead. Resolves the names removed.
   */
  async function sweepTemp() {
    let names;
    try { names = await fs.promises.readdir(dir); } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const removed = [];
    for (const n of names) {
      if (!TMP_RE.test(n)) continue;
      const f = path.join(dir, n);
      let st;
      try { st = await fs.promises.lstat(f); } catch { continue; } // already gone
      if (!st.isFile()) continue;
      if (Math.abs(Date.now() - st.mtimeMs) <= tmpStaleMs) continue; // may be a write in progress
      try { await fs.promises.unlink(f); removed.push(n); } catch { /* in use or already gone: the next sweep tries again */ }
    }
    return removed;
  }
  sweepTemp().catch((e) => console.error('Could not clean temporary files in ' + dir + ':', e.message));

  return { read, readWithRev, write, writeWithRev, peekRev, sweepTemp, dir, NAMES };
}

module.exports = { createStore, NAMES, MAX_BYTES, RENAME_BUDGET_MS, revOfText, stripBom };
