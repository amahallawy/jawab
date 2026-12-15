/* Watch a folder's entries and survive the folder being deleted and created again (issue 84). Node only: no Electron or VS Code. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

/**
 * The folder's identity (file id and creation time), or null when it is not a folder that can be opened. A deleted
 * folder that a watcher still holds open is "delete pending" on Windows: in Electron's runtime it still answers stat()
 * but refuses to be opened (EPERM), and it cannot be created again until that watcher is closed. So it counts as gone.
 */
function identity(p) {
  try {
    const st = fs.statSync(p, { bigint: true });
    if (!st.isDirectory()) return null;
    fs.opendirSync(p).closeSync();
    return st.ino + ':' + st.dev + ':' + st.birthtimeNs;
  } catch { return null; }
}

/**
 * Watch the entries of dir (not recursive). onChange(name) when an entry changes; onChange(null) when anything may have
 * changed: the folder was created or came back, or the platform did not name the entry.
 *
 * fs.watch alone stops working when its folder is deleted: on Windows it then reports the folder's own path without
 * pause (about 40,000 events a second, measured), elsewhere it goes quiet. So every event that is not a plain entry
 * name, and every "rename", checks that the folder is still the one being watched (same file id); when it is gone or
 * was replaced, the watch moves to the nearest folder above it that exists, and back down as the missing folders
 * appear. Nothing polls while the folder is missing. Returns { close() }.
 */
function watchDir(dir, onChange, opts) {
  const log = (opts && opts.log) || ((m) => console.error(m));
  const target = path.resolve(dir);
  let watcher = null, watchedId = null, closed = false, retry = null;

  function stop() {
    if (watcher) { try { watcher.close(); } catch { /* already closed */ } }
    watcher = null; watchedId = null;
  }
  /** On a watcher error: try again in a second (not at once, so an error that repeats cannot spin). */
  function retryLater() {
    stop();
    clearTimeout(retry);
    retry = setTimeout(() => arm(false), 1000);
  }

  /** Watch the folder if it exists, else the nearest existing folder above it. comingBack: report onChange(null) once the folder is watched. */
  function arm(comingBack) {
    if (closed) return;
    stop();
    const id = identity(target);
    if (id !== null) {
      let w;
      try { w = fs.watch(target); } catch (e) { log('Could not watch ' + path.basename(target) + ': ' + e.message); retryLater(); return; }
      watcher = w; watchedId = id;
      w.on('error', () => { if (watcher === w) retryLater(); });
      w.on('change', (event, filename) => {
        if (closed || watcher !== w) return;
        const name = filename == null ? null : String(filename);
        const plain = name !== null && name !== '' && !/[\\/]/.test(name);
        if (!plain || event === 'rename') {
          if (identity(target) !== watchedId) { arm(true); return; } // gone or replaced: watch again (or watch above it)
        }
        onChange(plain ? name : null);
      });
      if (comingBack) onChange(null);
      return;
    }
    // Missing: watch the nearest existing folder above it for the next folder down to appear.
    let child = target, parent = path.dirname(target);
    while (parent !== child && identity(parent) === null) { child = parent; parent = path.dirname(parent); }
    if (identity(parent) === null) { log('Could not watch ' + path.basename(target) + ': no folder above it exists'); return; }
    const want = path.basename(child).toLowerCase();
    let w;
    try { w = fs.watch(parent); } catch (e) { log('Could not watch ' + path.basename(target) + ': ' + e.message); retryLater(); return; }
    watcher = w; watchedId = identity(parent);
    w.on('error', () => { if (watcher === w) retryLater(); });
    w.on('change', (event, filename) => {
      if (closed || watcher !== w) return;
      if (filename != null && String(filename).toLowerCase() !== want && identity(parent) === watchedId) return; // another entry
      if (identity(child) !== null || identity(parent) !== watchedId) arm(true); // a step closer, or the parent itself went
    });
    if (identity(child) !== null) arm(true); // created while the watch was being set up
  }

  arm(false);
  return {
    close() {
      closed = true;
      clearTimeout(retry);
      stop();
    },
  };
}

module.exports = { watchDir };
