/*
 * In-app updates for the desktop app: what state an update is in and what may happen next. No Electron in here; the
 * desktop app (main.js) supplies an `updater` that talks to electron-updater, and tests supply a fake one.
 * A host with no updater (running from source, the VS Code tab) still reports its version, and nothing else happens.
 *
 * Nothing is downloaded until download() is called, and nothing is installed until install() is called (AgDR-0008).
 */
'use strict';
const fs = require('node:fs');
const { stripBom } = require('./store');

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;

/** "1.2.3" or "v1.2.3" -> [1, 2, 3]; anything else (pre-releases included) -> null. */
function parseVersion(v) {
  const m = typeof v === 'string' ? VERSION.exec(v.trim()) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when `candidate` is a later release than `current`. Unreadable versions are never newer. */
function isNewer(candidate, current) {
  const a = parseVersion(candidate), b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return false;
}

/** One short line for the interface: an updater error can carry a stack and response headers. */
function shortError(e) {
  const text = String((e && e.message) || e || 'Unknown error').split(/\r?\n/)[0].trim();
  return text.length > 200 ? text.slice(0, 197) + '...' : text;
}

/**
 * The "check for updates automatically" switch, kept in a small JSON file. Missing or unreadable means on.
 * @param {string} file  absolute path of the settings file
 */
function fileSettings(file) {
  function read() {
    try { const j = JSON.parse(stripBom(fs.readFileSync(file, 'utf8'))); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
  }
  return {
    get() { return read().checkForUpdates !== false; },
    set(on) {
      const j = read();
      j.checkForUpdates = !!on;
      try { fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n', 'utf8'); } catch (e) { console.error('Could not save the update setting:', e.message); }
    },
  };
}

/**
 * @param {object} o
 * @param {string} o.version                 the running version
 * @param {object} [o.updater]               { check(): Promise<{version}|null>, download(onPercent): Promise, install() }; absent = this host cannot update itself
 * @param {object} [o.settings]              { get(): boolean, set(boolean) } for the automatic check; absent = always on
 * @param {function(object)} [o.onState]     called with the new state whenever it changes
 */
function createUpdates(o) {
  const version = parseVersion(o.version) ? String(o.version).trim().replace(/^v/, '') : '';
  const updater = o.updater || null;
  const settings = o.settings || { get: () => true, set: () => {} };
  const onState = o.onState || (() => {});
  const st = { status: 'idle', latest: null, percent: 0, error: null, manual: false };

  /** status: idle | checking | none | available | downloading | ready | error. `manual` = the user asked for the last check. */
  function state() {
    return { version, canUpdate: !!updater, auto: !!updater && !!settings.get(), status: st.status, latest: st.latest, percent: st.percent, error: st.error, manual: st.manual };
  }
  function set(patch) { Object.assign(st, patch); onState(state()); }

  /** Ask whether a newer release exists. A check never interrupts a download or discards a downloaded update. */
  async function check(manual) {
    if (!updater || ['checking', 'downloading', 'ready'].includes(st.status)) return state();
    set({ status: 'checking', manual: !!manual, error: null, percent: 0 });
    try {
      const found = await updater.check();
      const latest = found && isNewer(found.version, version) ? String(found.version).trim().replace(/^v/, '') : null;
      set(latest ? { status: 'available', latest } : { status: 'none', latest: null });
    } catch (e) {
      set({ status: 'error', latest: null, error: shortError(e) });
    }
    return state();
  }

  /** The check made when the app starts: skipped when the user switched it off. */
  function startupCheck() { return settings.get() ? check(false) : Promise.resolve(state()); }

  /** Fetch the update that check() found. Only the user starts this. */
  async function download() {
    if (!updater || st.status !== 'available') return state();
    set({ status: 'downloading', percent: 0, error: null });
    try {
      await updater.download((p) => {
        const pct = Math.max(0, Math.min(100, Math.floor(Number(p) || 0)));
        if (st.status === 'downloading' && pct > st.percent) set({ percent: pct });
      });
      set({ status: 'ready', percent: 100 });
    } catch (e) {
      set({ status: 'error', error: shortError(e), manual: true }); // the user pressed Update: tell them
    }
    return state();
  }

  /** Close the app and run the downloaded installer. False when there is nothing downloaded. */
  function install() {
    if (!updater || st.status !== 'ready') return false;
    updater.install();
    return true;
  }

  function setAuto(on) { settings.set(!!on); onState(state()); }

  return { state, check, startupCheck, download, install, setAuto };
}

module.exports = { createUpdates, fileSettings, parseVersion, isNewer, shortError };
