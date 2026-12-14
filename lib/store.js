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

function createStore(dir, opts) {
  const maxBytes = (opts && opts.maxBytes) || MAX_BYTES;
  const queues = new Map(); // name -> promise chain, so writes to one document never interleave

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
  let tmpSeq = 0;

  /**
   * Cross-process lock around "check rev + rename" so two processes (the app and the MCP server) cannot both pass the check.
   * Created with O_EXCL; a lock older than STALE_MS belongs to a crashed process and is broken.
   */
  async function withLock(file, fn) {
    const lock = file + '.lock';
    const STALE_MS = 10000, GIVE_UP_MS = 5000;
    const started = Date.now();
    let handle;
    for (;;) {
      try { handle = await fs.promises.open(lock, 'wx'); break; } catch (e) {
        if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') throw e;
        try { const st = await fs.promises.stat(lock); if (Date.now() - st.mtimeMs > STALE_MS) { await fs.promises.unlink(lock); continue; } } catch { /* vanished: retry */ }
        if (Date.now() - started > GIVE_UP_MS) throw new Error('Document is locked by another writer (' + path.basename(lock) + ')', { cause: e });
        await sleep(10 + Math.floor(Math.random() * 20));
      }
    }
    try { return await fn(); } finally {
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

  /** {data, rev}: data is the parsed document (null when missing); rev is the sha256 of the file text (null when missing). A corrupt file is renamed to name.json.corrupt-<ts> and {data:null, rev:null} returned. */
  async function readWithRev(name) {
    const file = fileOf(name);
    let text;
    try { text = await fs.promises.readFile(file, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return { data: null, rev: null };
      throw e;
    }
    try {
      const v = JSON.parse(stripBom(text)); // the rev below stays that of the file as it is on disk
      if (v === null || typeof v !== 'object') throw new Error('not an object');
      return { data: v, rev: revOfText(text) };
    } catch (e) {
      try { await renameWithRetry(file, file + '.corrupt-' + Date.now()); } catch (e2) { /* leave it in place */ }
      return { data: null, rev: null };
    }
  }

  /** Parsed document, or null when missing (see readWithRev). */
  async function read(name) { return (await readWithRev(name)).data; }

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
      const tmp = file + '.' + process.pid + '.' + (++tmpSeq) + '.tmp'; // unique per writer: another process may be writing the same document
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

  return { read, readWithRev, write, writeWithRev, peekRev, dir, NAMES };
}

module.exports = { createStore, NAMES, MAX_BYTES, revOfText, stripBom };
