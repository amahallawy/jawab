/* File-backed JSON document store (main process only). Fixed allow-list of document names, atomic writes. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const NAMES = Object.freeze(['workspace', 'environments', 'history', 'collections']);
const MAX_BYTES = 20 * 1024 * 1024;

/** Revision of a document = sha256 of its file text; null when the file does not exist. */
function revOfText(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
/** Text without a leading byte order mark. Editors that save "UTF-8 with BOM" add one, and JSON.parse refuses it. */
function stripBom(text) { return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; }

// One counter for the whole process, not one per store: two stores on the same folder must not pick the same temporary file (issue 49).
let tmpSeq = 0;

/** A temporary file of writeWithRev: <document>.json.<pid>.<n>.tmp. */
const TMP_RE = new RegExp('^(?:' + NAMES.join('|') + ')\\.json\\.(\\d+)\\.\\d+\\.tmp$');
/** A temporary file this old (or dated this far ahead) is a leftover even when its process id is in use again. */
const TMP_STALE_MS = 10 * 60 * 1000;

/** Whether a process with this id is running (on this machine: the data folder is local). */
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

  function fileOf(name) {
    if (typeof name !== 'string' || !NAMES.includes(name)) throw new Error('Unknown document: ' + String(name).slice(0, 40));
    return path.join(dir, name + '.json');
  }

  async function renameWithRetry(from, to) {
    for (let i = 0; ; i++) {
      try { return await fs.promises.rename(from, to); } catch (e) {
        // Windows: AV / indexers can briefly hold the target open
        if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        await new Promise((r) => setTimeout(r, 40 * (i + 1)));
      }
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** The process id written in a lock file, or null (an older version's empty lock, or one whose owner has not written it yet). */
  async function lockOwner(lock) {
    let text;
    try { text = await fs.promises.readFile(lock, 'utf8'); } catch { return null; } // gone or held: decided by age
    return /^\d{1,10}$/.test(text) ? Number(text) : null;
  }

  /** stat() fields that change when the lock is replaced by another one. */
  function lockId(st) { return [st.ino, st.mtimeMs, st.birthtimeMs, st.isDirectory()].join(':'); }

  /**
   * Remove the lock when it is stale; true when it was removed (or changed meanwhile), so the caller tries again at once.
   * Stale: a directory (never one of ours); a lock whose owner process has exited; or one older than lockStaleMs. The age
   * is never less than how long this waiter has seen the same lock, so a modification time in the future still expires.
   */
  async function breakIfStale(lock, firstSeen) {
    const st = await fs.promises.stat(lock);
    const now = Date.now(), id = lockId(st);
    if (!firstSeen.has(id)) firstSeen.set(id, now);
    let stale = st.isDirectory() || Math.max(now - st.mtimeMs, now - firstSeen.get(id)) > lockStaleMs;
    if (!stale) { const owner = await lockOwner(lock); stale = owner !== null && !isAlive(owner); }
    if (!stale) return false;
    if (lockId(await fs.promises.stat(lock)) !== id) return true; // replaced meanwhile: judge the new one
    if (!st.isDirectory()) await fs.promises.unlink(lock);
    else {
      try { await fs.promises.rmdir(lock); } catch { await fs.promises.rename(lock, lock + '.stale-' + now); } // not empty: moved aside, content kept
    }
    return true;
  }

  /**
   * Cross-process lock around "check rev + rename" so two processes (the app and the MCP server) cannot both pass the check.
   * Created with O_EXCL and holding its owner's process id; a stale lock (see breakIfStale) is broken.
   */
  async function withLock(file, fn) {
    const lock = file + '.lock';
    const started = Date.now();
    const firstSeen = new Map(); // lockId -> when this waiter first saw it
    let handle;
    for (;;) {
      try { handle = await fs.promises.open(lock, 'wx'); break; } catch (e) {
        if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') throw e;
        let broken = false;
        try { broken = await breakIfStale(lock, firstSeen); } catch { /* vanished, or held by its owner: try again */ }
        if (broken) continue;
        if (Date.now() - started > lockGiveUpMs) throw new Error('Document is locked by another writer (' + path.basename(lock) + ')', { cause: e });
        await sleep(10 + Math.floor(Math.random() * 20));
      }
    }
    try {
      try { await handle.writeFile(String(process.pid)); } catch { /* without an id the lock still holds; it expires by age */ }
      return await fn();
    } finally {
      try { await handle.close(); } catch { /* ignore */ }
      try { await fs.promises.unlink(lock); } catch { /* already gone */ }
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
    try { await renameWithRetry(file, file + '.corrupt-' + Date.now()); } catch (e2) { /* leave it in place */ }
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
   * Remove the temporary files writers left behind when they were killed mid-save (issue 82): those of a process that
   * has exited, and any older than TMP_STALE_MS (or dated that far ahead). Resolves the names removed.
   */
  async function sweepTemp() {
    let names;
    try { names = await fs.promises.readdir(dir); } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const removed = [];
    for (const n of names) {
      const m = TMP_RE.exec(n);
      if (!m) continue;
      const f = path.join(dir, n), pid = Number(m[1]);
      let st;
      try { st = await fs.promises.lstat(f); } catch { continue; } // already gone
      if (!st.isFile()) continue;
      const old = Math.abs(Date.now() - st.mtimeMs) > TMP_STALE_MS;
      if (!old && (pid === process.pid || isAlive(pid))) continue; // a write in progress
      try { await fs.promises.unlink(f); removed.push(n); } catch { /* in use or already gone: the next sweep tries again */ }
    }
    return removed;
  }
  sweepTemp().catch((e) => console.error('Could not clean temporary files in ' + dir + ':', e.message));

  return { read, readWithRev, write, writeWithRev, peekRev, sweepTemp, dir, NAMES };
}

module.exports = { createStore, NAMES, MAX_BYTES, revOfText, stripBom };
