/*
 * Host side of the interface's bridge: everything the UI asks the privileged side to do (send a request, read and
 * write the data files, pick and save files), with no Electron and no VS Code in it. The desktop app (main.js, over
 * Electron IPC) and the VS Code extension (vscode/extension.js, over webview messages) both run this same code, so
 * the request validation and the store rules exist once.
 *
 * The caller supplies the three dialogs and is told when another process changed a data file.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { executeRequest } = require('./executor');
const { createStore, NAMES: STORE_NAMES, MAX_BYTES: STORE_MAX, stripBom } = require('./store');
const { watchDir } = require('./watchdir');
const { createUpdates } = require('./updates');
const { createPractice, PRACTICE_ORIGIN } = require('./practice');

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const BODY_MODES = new Set(['none', 'raw', 'urlencoded', 'formdata']);
const NO_REV_CHECK = new Set(['workspace']); // only the interface writes it: last writer wins
const WATCHED = ['environments', 'history', 'collections'];
/** The calls the interface may make. Anything else is refused by call(). */
const API = Object.freeze(['sendRequest', 'cancelRequest', 'pickFile', 'saveFile', 'openTextFile', 'storeRead', 'storeWrite', 'openFeedback', 'appInfo', 'updateCheck', 'updateDownload', 'updateInstall', 'practiceStart', 'setLanguage']);
/** Calls that take nothing from the interface: whatever it sends with them is dropped before the call is made. */
const NO_INPUT = new Set(['openFeedback', 'appInfo', 'updateCheck', 'updateDownload', 'updateInstall', 'practiceStart']);
/** The one address the interface can ask to have opened in the browser. It cannot pass a URL of its own. */
const FEEDBACK_URL = 'https://github.com/amahallawy/jawab/issues/new/choose';

function fail(msg) { throw new Error('Invalid request: ' + msg); }
const isStr = (v) => typeof v === 'string';

function validateSpec(spec) {
  if (!spec || typeof spec !== 'object') fail('spec missing');
  if (!METHODS.has(spec.method)) fail('method not allowed');
  let u;
  try { u = new URL(spec.url); } catch { fail('URL is not valid'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') fail('only http and https URLs are allowed');
  if (!Array.isArray(spec.headers) || !spec.headers.every((h) => Array.isArray(h) && h.length === 2 && isStr(h[0]) && isStr(h[1]))) fail('headers must be [name, value] pairs');
  const b = spec.body;
  if (!b || !BODY_MODES.has(b.mode)) fail('body mode');
  if (b.mode === 'raw' && b.raw != null && !isStr(b.raw)) fail('raw body must be a string');
  if (b.mode === 'urlencoded' || b.mode === 'formdata') {
    if (!Array.isArray(b.fields)) fail('body fields');
    for (const f of b.fields) {
      if (!f || !isStr(f.key) || (f.value != null && !isStr(f.value))) fail('body field');
      if (b.mode === 'formdata' && f.type === 'file' && f.path && (!isStr(f.path) || !path.isAbsolute(f.path))) fail('file path must be absolute');
    }
  }
  const timeoutMs = Number(spec.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 3600000) fail('timeoutMs');
  if (typeof spec.followRedirects !== 'boolean') fail('followRedirects');
  // Names of the headers the Auth tab added (lib/request.js buildSpec). The executor only ever uses them to send LESS: they are left behind on a redirect to another origin.
  const authHeaders = spec.authHeaders == null ? [] : spec.authHeaders;
  if (!Array.isArray(authHeaders) || authHeaders.length > 10 || !authHeaders.every((n) => isStr(n) && n.length <= 200)) fail('authHeaders');
  return {
    method: spec.method, url: spec.url,
    headers: spec.headers, body: b, timeoutMs, followRedirects: spec.followRedirects, authHeaders,
  };
}

/**
 * @param {object} o
 * @param {string} o.dataDir              folder holding the four JSON documents
 * @param {object} o.dialogs              { pickFile(), openTextFile(), saveFile(defaultName) }: each resolves to an absolute path, or null when cancelled
 * @param {function(string)} o.onStoreChanged  called with a document name when another process changed its file
 * @param {function(string)} [o.openExternal]  opens a URL in the user's browser; only ever called with FEEDBACK_URL
 * @param {string} [o.version]            the running version, shown in the interface
 * @param {object} [o.updates]            from lib/updates.js, for a host that can update itself (the installed desktop app); it carries the version too
 * @param {function(string)} [o.onLanguage]  told the interface's language, 'en' or 'ar', for words outside the page (the desktop menu)
 * @param {object} [o.practice]           stands in for the server from lib/practice.js, for tests
 */
const NO_REV = ''; // a rev no file has (a real one is a sha256 in hex, or null for "no file"): a write that expects it is always refused

function createHost(o) {
  const dataDir = o.dataDir;
  const dialogs = o.dialogs;
  const onStoreChanged = o.onStoreChanged || (() => {});
  const openExternal = o.openExternal;
  const onLanguage = o.onLanguage || (() => {});
  const updates = o.updates || createUpdates({ version: o.version }); // no updater: it reports the version and nothing else
  const store = createStore(dataDir);
  const practice = o.practice || createPractice(); // listens on nothing until start()
  const inflight = new Map(); // requestId -> AbortController
  // Concurrency with other writers (the MCP server, a second window): per document, the rev this host last read or wrote. Writes carry it as expectedRev.
  const lastRev = {};
  const readTried = {}; // name -> storeRead was called at least once
  const writing = {};   // name -> writes in flight
  const checkTimers = {};
  const recheck = {};   // a change event arrived while our own write was in flight
  const notified = {};  // name -> disk rev we already reported
  let watcher = null;
  let disposed = false;

  function checkName(name) { if (!isStr(name) || !STORE_NAMES.includes(name)) throw new Error('Unknown document'); }

  function scheduleCheck(name) {
    if (disposed) return;
    clearTimeout(checkTimers[name]);
    checkTimers[name] = setTimeout(() => { checkExternal(name).catch(() => {}); }, 150);
  }
  async function checkExternal(name) {
    if (disposed) return;
    if (writing[name]) { recheck[name] = true; return; }
    const rev = await store.peekRev(name);
    if (rev === lastRev[name] || rev === notified[name]) return;
    if (rev === null) { lastRev[name] = null; return; } // file deleted: the in-memory state stays authoritative and recreates it on the next write
    notified[name] = rev;
    if (!disposed) onStoreChanged(name);
  }
  function startWatcher() {
    if (watcher || disposed) return;
    try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) { console.error('Could not create the data directory:', e.message); }
    // Survives the folder being deleted and created again (issue 84): null means any document may have changed.
    watcher = watchDir(dataDir, (filename) => {
      if (filename === null) { WATCHED.forEach(scheduleCheck); return; }
      const m = /^(environments|history|collections)\.json$/.exec(filename); // name.json.tmp and other files are ignored
      if (m) scheduleCheck(m[1]);
    });
  }

  async function startPractice(options) {
    if (disposed) throw new Error('The app is closing');
    return practice.start(options);
  }

  const api = {
    async sendRequest(payload) {
      const { requestId, spec } = payload || {};
      if (!isStr(requestId) || requestId.length > 100) throw new Error('Invalid request: requestId');
      let clean;
      try { clean = validateSpec(spec); } catch (err) { return { ok: false, error: err.message, code: 'INVALID', timeMs: 0 }; }
      // An id that is still in flight is refused: taking it over would leave the first request with no way to cancel it (issue 49).
      if (inflight.has(requestId)) throw new Error('Invalid request: requestId is already in use');
      const ac = new AbortController();
      inflight.set(requestId, ac);
      try {
        // A practice request reopened from history or a collection must not find nothing listening. If the server cannot start, the send says why itself.
        // Only on the usual port: a server anywhere else would not get this send.
        if (new URL(clean.url).origin === PRACTICE_ORIGIN) await startPractice({ usualPortOnly: true }).catch(() => {});
        return await executeRequest(clean, { signal: ac.signal });
      }
      finally { if (inflight.get(requestId) === ac) inflight.delete(requestId); }
    },

    cancelRequest(payload) {
      const ac = inflight.get(payload && payload.requestId);
      if (ac) ac.abort();
      return !!ac;
    },

    async pickFile() {
      const p = await dialogs.pickFile();
      if (!p) return null;
      return { path: p, name: path.basename(p), size: fs.statSync(p).size };
    },

    async storeRead(name) {
      checkName(name);
      // Only the first read of a document may move an unreadable file aside (so the app can start), whether or not
      // that read succeeds. A later read is a reload after someone else changed the file: it must never rename what
      // may still be mid-write. When a read fails, the rev we hold stays what it was, or becomes NO_REV when we
      // hold none, so our next write is refused as a conflict instead of replacing a file we never read.
      const first = !readTried[name];
      readTried[name] = true;
      let r;
      try { r = await store.readWithRev(name, { quarantine: first }); } catch (e) {
        if (!Object.prototype.hasOwnProperty.call(lastRev, name)) lastRev[name] = NO_REV;
        throw e;
      }
      lastRev[name] = r.rev;
      delete notified[name];
      return r.data;
    },

    async storeWrite(payload) {
      const { name, data } = payload || {};
      checkName(name);
      if (data === null || typeof data !== 'object') throw new Error('Document must be an object or array');
      let text;
      try { text = JSON.stringify(data); } catch { throw new Error('Data is not JSON-serialisable'); }
      // What is written must read back as a document: a Date, or anything else whose toJSON gives a string or a number,
      // would be saved as that, and the next read would set the file aside as corrupt (issue 49).
      if (!isStr(text) || (text.charAt(0) !== '{' && text.charAt(0) !== '[')) throw new Error('Document must be an object or array');
      if (Buffer.byteLength(text, 'utf8') > STORE_MAX) throw new Error('Document too large'); // in bytes, as the store measures it
      const opts = !NO_REV_CHECK.has(name) && Object.prototype.hasOwnProperty.call(lastRev, name) ? { expectedRev: lastRev[name] } : undefined;
      writing[name] = (writing[name] || 0) + 1;
      try {
        const w = await store.writeWithRev(name, data, opts);
        lastRev[name] = w.rev;
        return { ok: true };
      } catch (err) {
        if (err && err.code === 'CONFLICT') return { ok: false, conflict: true }; // the interface reloads from disk and tells the user
        throw err;
      } finally {
        writing[name]--;
        if (!writing[name] && recheck[name]) { recheck[name] = false; scheduleCheck(name); }
      }
    },

    async openTextFile() {
      const p = await dialogs.openTextFile();
      if (!p) return null;
      const size = fs.statSync(p).size;
      if (size > STORE_MAX) throw new Error('File is larger than 20 MB');
      return { name: path.basename(p), text: stripBom(await fs.promises.readFile(p, 'utf8')) }; // the interface parses this as JSON
    },

    /** Open the project's new-issue page in the browser. Takes no input: whatever the interface sends is ignored. */
    async openFeedback() {
      if (typeof openExternal !== 'function') return { opened: false };
      await openExternal(FEEDBACK_URL);
      return { opened: true };
    },

    /** The running version and where an update stands (lib/updates.js). */
    appInfo() { return updates.state(); },

    /** The user asked to look for a newer release. Where to look is fixed when the app is built, not passed in. */
    updateCheck() { return updates.check(true); },

    /** Start fetching the update a check found. Answers at once; progress arrives as state changes. */
    updateDownload() {
      updates.download().catch(() => {}); // failures are already in the state
      return updates.state();
    },

    /** Close the app and install the downloaded update. */
    updateInstall() { return { installing: updates.install() }; },

    /** Start the practice server for the lesson, or say where it already is. */
    practiceStart() { return startPractice(); },

    /** The interface's language. Only these two strings get through. */
    setLanguage(lang) {
      if (lang !== 'en' && lang !== 'ar') throw new Error('Invalid language');
      onLanguage(lang);
    },

    async saveFile(opts) {
      if (!opts || !isStr(opts.data) || !['utf8', 'base64'].includes(opts.encoding)) throw new Error('Invalid save request');
      const name = path.basename(isStr(opts.defaultName) && opts.defaultName ? opts.defaultName : 'response.txt');
      const p = await dialogs.saveFile(name);
      if (!p) return { saved: false };
      await fs.promises.writeFile(p, opts.encoding === 'base64' ? Buffer.from(opts.data, 'base64') : opts.data, opts.encoding === 'base64' ? undefined : 'utf8');
      return { saved: true, path: p };
    },
  };

  /** Run one bridge call by name. Only the names in API exist; anything else is refused. */
  function call(method, arg) {
    if (!API.includes(method)) return Promise.reject(new Error('Unknown bridge call'));
    return Promise.resolve().then(() => (NO_INPUT.has(method) ? api[method]() : api[method](arg)));
  }

  function dispose() {
    disposed = true;
    if (watcher) { try { watcher.close(); } catch { /* already closed */ } watcher = null; }
    Object.keys(checkTimers).forEach((n) => clearTimeout(checkTimers[n]));
    inflight.forEach((ac) => ac.abort());
    inflight.clear();
    practice.stop();
  }

  return { call, startWatcher, dispose };
}

module.exports = { createHost, validateSpec, API, FEEDBACK_URL };
