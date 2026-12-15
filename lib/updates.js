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

/**
 * How long a check may go unanswered, and a download without any progress report, before it is given up (issue 85).
 * Giving up only changes what the interface shows, so "Check for updates" and "Try again" work again: the updater is not
 * told to stop, and a late answer from a call given up on is ignored, except a download that finishes after all (see
 * download()).
 */
const UPDATE_TIMEOUTS = Object.freeze({ checkMs: 60000, downloadStallMs: 120000 });

/** What a call given up on resolves to. */
const NO_ANSWER = Symbol('no answer');

/** "0.2 s", "60 s", "2 min". */
function duration(ms) {
  return ms >= 60000 && ms % 60000 === 0 ? ms / 60000 + ' min' : Math.round(ms / 100) / 10 + ' s';
}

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
 * @param {object} [o.timeouts]              { checkMs, downloadStallMs }: shorter limits for tests (see UPDATE_TIMEOUTS)
 */
function createUpdates(o) {
  const version = parseVersion(o.version) ? String(o.version).trim().replace(/^v/, '') : '';
  const updater = o.updater || null;
  const settings = o.settings || { get: () => true, set: () => {} };
  const onState = o.onState || (() => {});
  const limits = Object.assign({}, UPDATE_TIMEOUTS, o.timeouts);
  const st = { status: 'idle', latest: null, percent: 0, error: null, manual: false };
  let run = 0; // bumped by every check and download: an answer for an older run is ignored

  /** status: idle | checking | none | available | downloading | ready | error. `manual` = the user asked for the last check. */
  function state() {
    return { version, canUpdate: !!updater, auto: !!updater && !!settings.get(), status: st.status, latest: st.latest, percent: st.percent, error: st.error, manual: st.manual };
  }
  function set(patch) { Object.assign(st, patch); onState(state()); }

  /** Ask whether a newer release exists. A check never interrupts a download or discards a downloaded update. */
  async function check(manual) {
    if (!updater || ['checking', 'downloading', 'ready'].includes(st.status)) return state();
    const my = ++run;
    set({ status: 'checking', manual: !!manual, error: null, percent: 0 });
    let timer;
    const noAnswer = new Promise((resolve) => { timer = setTimeout(resolve, limits.checkMs, NO_ANSWER); });
    try {
      const found = await Promise.race([Promise.resolve().then(() => updater.check()), noAnswer]);
      if (my !== run) return state();
      if (found === NO_ANSWER) set({ status: 'error', latest: null, error: 'No answer from the update server after ' + duration(limits.checkMs) + '.' });
      else {
        const latest = found && isNewer(found.version, version) ? String(found.version).trim().replace(/^v/, '') : null;
        set(latest ? { status: 'available', latest } : { status: 'none', latest: null });
      }
    } catch (e) {
      if (my === run) set({ status: 'error', latest: null, error: shortError(e) });
    } finally { clearTimeout(timer); }
    if (my === run && st.status !== 'checking') run++; // done: a late answer of this call is ignored
    return state();
  }

  /** The check made when the app starts: skipped when the user switched it off. */
  function startupCheck() { return settings.get() ? check(false) : Promise.resolve(state()); }

  /** Fetch the update that check() found. Only the user starts this. */
  async function download() {
    if (!updater || st.status !== 'available') return state();
    const my = ++run;
    set({ status: 'downloading', percent: 0, error: null });
    // Given up when no progress has been reported for downloadStallMs; every report, even one without a new whole
    // percent, starts that wait again.
    let timer, stalled;
    const stall = new Promise((resolve) => { stalled = resolve; });
    const arm = () => { clearTimeout(timer); timer = setTimeout(stalled, limits.downloadStallMs, NO_ANSWER); };
    arm();
    const latest = st.latest;
    const work = Promise.resolve().then(() => updater.download((p) => {
      if (my !== run) return;
      arm();
      const pct = Math.max(0, Math.min(100, Math.floor(Number(p) || 0)));
      if (st.status === 'downloading' && pct > st.percent) set({ percent: pct });
    }));
    try {
      const done = await Promise.race([work, stall]);
      if (my !== run) return state();
      if (done === NO_ANSWER) {
        set({ status: 'error', error: 'No progress for ' + duration(limits.downloadStallMs) + '.', manual: true });
        // The updater was not stopped, and a stalled transfer can resume: electron-updater's own request timeout does not
        // apply in Electron. If it finishes, electron-updater installs the update when the app closes, so say so, unless
        // the user has started something since (a new download reports for itself; a check that found another version
        // stays as it is).
        work.then(() => {
          if (st.latest === latest && (st.status === 'error' || st.status === 'available')) set({ status: 'ready', percent: 100, error: null });
        }, () => { /* given up on already */ });
      } else set({ status: 'ready', percent: 100 });
    } catch (e) {
      if (my === run) set({ status: 'error', error: shortError(e), manual: true }); // the user pressed Update: tell them
    } finally { clearTimeout(timer); }
    if (my === run) run++; // done: a late report or answer of this call is ignored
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

module.exports = { createUpdates, fileSettings, parseVersion, isNewer, shortError, UPDATE_TIMEOUTS };
