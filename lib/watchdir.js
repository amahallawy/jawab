/* Watch a folder's entries and survive the folder being deleted, moved away or created again (issue 84). Node only: no Electron or VS Code. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** While no folder above the target exists (an unplugged drive, an offline share), look again this often. */
const NO_ANCESTOR_RETRY_MS = 30000;
/** After a watcher error, watch again after this long (not at once, so an error that repeats cannot spin). */
const ERROR_RETRY_MS = 1000;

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

/** A plain entry name, or null (no name, or a path: Windows reports a deleted watched folder by its own path). */
function plainName(filename) {
  const name = filename == null ? '' : String(filename);
  return name !== '' && !/[\\/]/.test(name) ? name : null;
}

/**
 * Watch the entries of dir (not recursive). onChange(name) when an entry changes; onChange(null) when anything may have
 * changed: the folder was created or came back, or the platform did not name the entry.
 *
 * fs.watch alone stops working when its folder goes: on Windows a deleted folder is then reported by its own path
 * without pause (about 40,000 events a second, measured: one core busy), and a folder moved away (Explorer's Delete to
 * the Recycle Bin, a rename) is followed to where it went without any event. So two watches run at a time: one on the
 * folder (or, while it is missing, on the nearest existing folder above it) and one on the folder above that, which
 * sees it being moved, deleted or created. Every event that may concern the watched folder checks it is still the same
 * one (same file id); when it is not, both watches are set up again, and onChange(null) is called once the folder itself
 * is watched again. Nothing polls, except a check every 30 s while no folder above the target exists at all.
 *
 * Cost: on Windows each event a watch receives costs some CPU in fs.watch itself (about 0.5 ms, measured), even for an
 * entry this code ignores at once. With the default data folder the watched folders are quiet (%APPDATA%\api-tester,
 * and %APPDATA% only while the data folder is missing); a data folder set to live directly in a busy folder (such as
 * %TEMP%) pays for that folder's traffic.
 * Returns { close() }.
 */
function watchDir(dir, onChange, opts) {
  const log = (opts && opts.log) || ((m) => console.error(m));
  const target = path.resolve(dir);
  const label = path.basename(target);
  let watchers = [], gen = 0, closed = false, timer = null;

  function stop() {
    gen++; // events of the old watchers are ignored from here on
    watchers.forEach((w) => { try { w.close(); } catch { /* already closed */ } });
    watchers = [];
    clearTimeout(timer); timer = null;
  }
  function later(ms) {
    stop();
    timer = setTimeout(() => arm(true), ms); // comingBack: whatever happened meanwhile is reported once watched again
  }
  /**
   * fs.watch(folder) whose events go to onEvent(event, filename) while this generation lasts; null when it cannot be set up.
   * An error on either watch sets both up again a moment later. Setting up the watch above may fail (a drive root, a
   * folder we may not list): the folder's own watch then works without it.
   */
  function watch(folder, onEvent, essential) {
    const my = gen;
    let w;
    try { w = fs.watch(folder); } catch (e) {
      if (essential) { log('Could not watch ' + label + ': ' + e.message); later(ERROR_RETRY_MS); }
      return null;
    }
    watchers.push(w);
    w.on('error', () => { if (my === gen && !closed) later(ERROR_RETRY_MS); });
    w.on('change', (event, filename) => { if (my === gen && !closed) onEvent(event, filename); });
    return w;
  }

  /** Watch the folder if it exists, else the nearest existing folder above it; plus the folder above the watched one. */
  function arm(comingBack) {
    if (closed) return;
    stop();
    let cur = target, child = null;
    while (identity(cur) === null) {
      const up = path.dirname(cur);
      if (up === cur) { log('Could not watch ' + label + ': no folder above it exists; trying again in 30 s'); later(NO_ANCESTOR_RETRY_MS); return; }
      child = cur; cur = up;
    }
    const curId = identity(cur);
    const myGen = gen;
    const changed = () => identity(cur) !== curId;

    if (child === null) {
      // The folder itself.
      if (!watch(cur, (event, filename) => {
        const name = plainName(filename);
        if ((name === null || event === 'rename') && changed()) { arm(true); return; } // deleted or replaced
        onChange(name);
      }, true)) return;
    } else {
      // Missing: a folder above it, for the next folder down to appear.
      const want = path.basename(child).toLowerCase();
      if (!watch(cur, (event, filename) => {
        const name = plainName(filename);
        if (name !== null && name.toLowerCase() !== want) return; // another entry: no work
        if (identity(child) !== null || changed()) arm(true);
      }, true)) return;
    }
    // The folder above the watched one: sees it moved away (no event reaches its own watch), deleted or replaced.
    const above = path.dirname(cur);
    if (above !== cur) {
      const mine = path.basename(cur).toLowerCase();
      watch(above, (event, filename) => {
        const name = plainName(filename);
        if (name !== null && name.toLowerCase() !== mine) return;
        if (changed()) arm(true);
      }, false);
    }
    if (myGen !== gen) return; // a watch failed and rescheduled
    if (child !== null) { if (identity(child) !== null) arm(true); return; } // created while the watches were being set up
    if (changed()) { arm(true); return; } // replaced while the watches were being set up
    if (comingBack) onChange(null);
  }

  arm(false);
  return {
    close() {
      closed = true;
      stop();
    },
  };
}

module.exports = { watchDir };
