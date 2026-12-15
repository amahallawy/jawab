'use strict';
// lib/updates.js: the state an in-app update is in, with a fake updater in place of electron-updater.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUpdates, fileSettings, parseVersion, isNewer, shortError } = require('../lib/updates');

/** A fake updater that records what was asked of it. */
function fakeUpdater(over) {
  const calls = [];
  return Object.assign({
    calls,
    check: async () => { calls.push('check'); return { version: '0.5.0' }; },
    download: async (onPercent) => { calls.push('download'); onPercent(10.4); onPercent(10.9); onPercent(55); onPercent(40); },
    install: () => { calls.push('install'); },
  }, over);
}
function memorySettings(on) { let v = on; return { get: () => v, set: (x) => { v = x; } }; }

test('versions: only plain x.y.z is read, and newer means a later release', () => {
  assert.deepStrictEqual(parseVersion('0.4.1'), [0, 4, 1]);
  assert.deepStrictEqual(parseVersion('v1.20.3'), [1, 20, 3]);
  for (const bad of ['', '1.2', '1.2.3-beta.1', 'latest', null, undefined, 123, '1.2.3.4']) assert.strictEqual(parseVersion(bad), null, String(bad));
  assert.strictEqual(isNewer('0.5.0', '0.4.1'), true);
  assert.strictEqual(isNewer('0.4.10', '0.4.9'), true, 'numbers, not strings');
  assert.strictEqual(isNewer('1.0.0', '0.99.99'), true);
  assert.strictEqual(isNewer('0.4.1', '0.4.1'), false);
  assert.strictEqual(isNewer('0.4.0', '0.4.1'), false);
  assert.strictEqual(isNewer('0.5.0-beta.1', '0.4.1'), false, 'a pre-release is never offered');
  assert.strictEqual(isNewer('0.5.0', 'unknown'), false);
});

test('a host with no updater reports its version and does nothing else', async () => {
  const seen = [];
  const u = createUpdates({ version: '0.4.1', onState: (s) => seen.push(s) });
  const idle = { version: '0.4.1', canUpdate: false, auto: false, status: 'idle', latest: null, percent: 0, error: null, manual: false };
  assert.deepStrictEqual(u.state(), idle);
  assert.deepStrictEqual(await u.check(true), idle);
  assert.deepStrictEqual(await u.startupCheck(), idle);
  assert.deepStrictEqual(await u.download(), idle);
  assert.strictEqual(u.install(), false);
  assert.deepStrictEqual(seen, [], 'no state changes were announced');
  assert.strictEqual(createUpdates({ version: 'not a version' }).state().version, '', 'an unreadable version is shown as nothing');
});

test('check, then download on request, then install on request', async () => {
  const seen = [];
  const up = fakeUpdater();
  const u = createUpdates({ version: '0.4.1', updater: up, onState: (s) => seen.push(s.status + (s.status === 'downloading' ? ':' + s.percent : '')) });

  assert.strictEqual(u.install(), false, 'nothing to install yet');
  assert.strictEqual((await u.download()).status, 'idle', 'nothing to download before a check found something');

  const found = await u.check(false);
  assert.deepStrictEqual([found.status, found.latest, found.manual, found.canUpdate, found.auto], ['available', '0.5.0', false, true, true]);
  assert.deepStrictEqual(up.calls, ['check'], 'finding an update does not download it');

  const done = await u.download();
  assert.deepStrictEqual([done.status, done.percent, done.latest], ['ready', 100, '0.5.0']);
  assert.deepStrictEqual(seen, ['checking', 'available', 'downloading:0', 'downloading:10', 'downloading:55', 'ready'], 'progress is whole percents and never goes backwards');
  assert.deepStrictEqual(up.calls, ['check', 'download'], 'a finished download does not install itself');

  assert.strictEqual((await u.check(true)).status, 'ready', 'a later check keeps the downloaded update');
  assert.deepStrictEqual(up.calls, ['check', 'download']);

  assert.strictEqual(u.install(), true);
  assert.deepStrictEqual(up.calls, ['check', 'download', 'install']);
});

test('no newer release: same version, older version, pre-release or no answer', async () => {
  for (const answer of [{ version: '0.4.1' }, { version: '0.3.0' }, { version: '0.5.0-beta.1' }, { version: 'v0.4.1' }, null, {}, { version: 42 }]) {
    const u = createUpdates({ version: '0.4.1', updater: fakeUpdater({ check: async () => answer }) });
    const s = await u.check(true);
    assert.deepStrictEqual([s.status, s.latest, s.manual], ['none', null, true], JSON.stringify(answer));
    assert.strictEqual((await u.download()).status, 'none', 'nothing to download');
  }
});

test('a failed check and a failed download are reported in one short line', async () => {
  const offline = createUpdates({ version: '0.4.1', updater: fakeUpdater({ check: async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED\n    at stack line\nheaders: {...}'); } }) });
  const s = await offline.check(false);
  assert.deepStrictEqual([s.status, s.error, s.manual, s.latest], ['error', 'net::ERR_INTERNET_DISCONNECTED', false, null]);
  assert.strictEqual((await offline.check(true)).status, 'error', 'a check after an error runs again');

  const broken = createUpdates({ version: '0.4.1', updater: fakeUpdater({ download: async () => { throw new Error('sha512 checksum mismatch'); } }) });
  await broken.check(false);
  const d = await broken.download();
  assert.deepStrictEqual([d.status, d.error, d.latest, d.manual], ['error', 'sha512 checksum mismatch', '0.5.0', true], 'the user pressed Update, so the failure is theirs to see');
  assert.strictEqual(broken.install(), false, 'a failed download is never installed');

  assert.strictEqual(shortError(new Error('x'.repeat(500))).length, 200);
  assert.strictEqual(shortError(null), 'Unknown error');
});

test('only one check runs at a time, and a check does not interrupt a download', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const up = fakeUpdater({ check: async () => { up.calls.push('check'); await gate; return { version: '0.5.0' }; } });
  const u = createUpdates({ version: '0.4.1', updater: up });
  const first = u.check(false);
  assert.strictEqual((await u.check(true)).status, 'checking');
  release();
  await first;
  assert.deepStrictEqual(up.calls, ['check']);

  let finish;
  const slow = fakeUpdater({ download: () => new Promise((r) => { finish = r; }) });
  const v = createUpdates({ version: '0.4.1', updater: slow });
  await v.check(false);
  const dl = v.download();
  assert.strictEqual((await v.check(true)).status, 'downloading');
  assert.strictEqual((await v.download()).status, 'downloading', 'a second Update click does not start a second download');
  finish();
  assert.strictEqual((await dl).status, 'ready');
  assert.deepStrictEqual(slow.calls, ['check']);
});

test('the automatic check can be switched off; a manual check still works', async () => {
  const up = fakeUpdater();
  const settings = memorySettings(false);
  const seen = [];
  const u = createUpdates({ version: '0.4.1', updater: up, settings, onState: (s) => seen.push(s.auto) });
  assert.strictEqual(u.state().auto, false);
  assert.strictEqual((await u.startupCheck()).status, 'idle');
  assert.deepStrictEqual(up.calls, [], 'switched off: nothing was contacted at startup');
  assert.strictEqual((await u.check(true)).status, 'available');
  u.setAuto(true);
  assert.strictEqual(settings.get(), true);
  assert.strictEqual(seen[seen.length - 1], true, 'the change is announced');

  const on = createUpdates({ version: '0.4.1', updater: fakeUpdater() });
  assert.strictEqual((await on.startupCheck()).status, 'available', 'on by default');
});

test('fileSettings: on unless the file says off, and it keeps other keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-updates-'));
  const file = path.join(dir, 'app-settings.json');
  const s = fileSettings(file);
  assert.strictEqual(s.get(), true, 'no file yet');
  s.set(false);
  assert.strictEqual(s.get(), false);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { checkForUpdates: false });
  fs.writeFileSync(file, JSON.stringify({ other: 1, checkForUpdates: false }));
  s.set(true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { other: 1, checkForUpdates: true });
  fs.writeFileSync(file, 'not json');
  assert.strictEqual(s.get(), true, 'an unreadable file means on');
  fs.writeFileSync(file, '[1,2]');
  assert.strictEqual(s.get(), true, 'a file that is not an object means on');
});

/* Issue 40: the update switch file saved as "UTF-8 with BOM" is still read. */
test('fileSettings: a byte order mark does not turn "off" back on', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-upd-bom-')), 'settings.json');
  fs.writeFileSync(file, '﻿{"checkForUpdates": false, "other": 1}', 'utf8');
  const s = fileSettings(file);
  assert.strictEqual(s.get(), false);
  s.set(true);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { checkForUpdates: true, other: 1 }); // other keys kept
});

/* ---- a check or download that never answers (issue 85) ---- */

const sleep85 = (ms) => new Promise((r) => setTimeout(r, ms));

test('the default limits: 60 s for a check, 2 minutes without download progress (issue 85)', () => {
  const { UPDATE_TIMEOUTS } = require('../lib/updates');
  assert.deepStrictEqual(UPDATE_TIMEOUTS, { checkMs: 60000, downloadStallMs: 120000 });
});

test('a check that never answers ends with a message, and the next check works (issue 85)', async () => {
  let answerFirst;
  let n = 0;
  const up = fakeUpdater({ check: () => { n++; return n === 1 ? new Promise((r) => { answerFirst = r; }) : Promise.resolve({ version: '0.6.0' }); } });
  const seen = [];
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { checkMs: 200 }, onState: (s) => seen.push(s.status) });
  const t0 = Date.now();
  const r = await u.check(true);
  assert.ok(Date.now() - t0 >= 190, 'gave up too early');
  assert.deepStrictEqual([r.status, r.error, r.manual, r.latest], ['error', 'No answer from the update server after 0.2 s.', true, null]);
  const again = await u.check(true);
  assert.deepStrictEqual([again.status, again.latest], ['available', '0.6.0']);
  answerFirst({ version: '0.5.0' }); // the abandoned check answers late
  await sleep85(20);
  assert.deepStrictEqual([u.state().status, u.state().latest], ['available', '0.6.0'], 'a late answer changes nothing');
  assert.deepStrictEqual(seen, ['checking', 'error', 'checking', 'available']);
});

test('an abandoned check that fails late changes nothing either (issue 85)', async () => {
  let failFirst, n = 0;
  const up = fakeUpdater({ check: () => { n++; return n === 1 ? new Promise((_, rej) => { failFirst = rej; }) : Promise.resolve(null); } });
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { checkMs: 100 } });
  assert.strictEqual((await u.check(false)).status, 'error');
  assert.strictEqual((await u.check(false)).status, 'none');
  failFirst(new Error('late'));
  await sleep85(20);
  assert.deepStrictEqual([u.state().status, u.state().error], ['none', null]);
});

test('a download that stops reporting progress ends with a message; checking and downloading again work (issue 85)', async () => {
  let finishFirst, n = 0;
  const up = fakeUpdater({
    download: (onPercent) => {
      n++;
      if (n === 1) { onPercent(30); return new Promise((r) => { finishFirst = r; }); } // 30 %, then nothing
      onPercent(100); return Promise.resolve();
    },
  });
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { downloadStallMs: 250 } });
  await u.check(false);
  const t0 = Date.now();
  const r = await u.download();
  assert.ok(Date.now() - t0 >= 240, 'gave up too early');
  assert.deepStrictEqual([r.status, r.latest, r.percent, r.manual, r.error], ['error', '0.5.0', 30, true, 'No progress for 0.3 s.']);
  assert.strictEqual(u.install(), false, 'nothing to install');
  assert.strictEqual((await u.check(true)).status, 'available', '"Try again" checks again');
  assert.strictEqual((await u.download()).status, 'ready');
  finishFirst(); // the abandoned download finishes late
  await sleep85(20);
  assert.strictEqual(u.state().status, 'ready');
});

test('a slow download that keeps reporting progress is not stopped, even without a new whole percent (issue 85)', async () => {
  // 1.2 s in all, a report every 100 ms against a 400 ms limit; the percent only moves at the end
  const up = fakeUpdater({ download: async (onPercent) => { for (let i = 1; i <= 12; i++) { await sleep85(100); onPercent(i < 12 ? 10 + i / 100 : 100); } } });
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { downloadStallMs: 400 } });
  await u.check(false);
  assert.strictEqual((await u.download()).status, 'ready');
});

test('a download given up on that finishes after all is shown as ready to install (issue 85)', async () => {
  let finish, progress;
  const up = fakeUpdater({ download: (onPercent) => { progress = onPercent; onPercent(20); return new Promise((r) => { finish = r; }); } });
  const seen = [];
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { downloadStallMs: 150 }, onState: (s) => seen.push(s.status + ':' + s.percent) });
  await u.check(false);
  assert.strictEqual((await u.download()).status, 'error');
  progress(60); // late progress of the abandoned download: not shown
  assert.strictEqual(u.state().percent, 20);
  finish(); // the transfer resumed and completed: electron-updater would install it when the app closes
  await sleep85(20);
  assert.deepStrictEqual([u.state().status, u.state().percent, u.state().error, u.state().latest], ['ready', 100, null, '0.5.0']);
  assert.strictEqual(u.install(), true);
  assert.deepStrictEqual(seen.slice(-2), ['error:20', 'ready:100']);
});

test('a download given up on that finishes after a check found another version leaves that offer alone (issue 85)', async () => {
  let finish, n = 0;
  const up = fakeUpdater({
    check: async () => ({ version: ++n === 1 ? '0.5.0' : '0.6.0' }),
    download: () => new Promise((r) => { finish = r; }),
  });
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { downloadStallMs: 100 } });
  await u.check(false);
  assert.strictEqual((await u.download()).status, 'error');
  assert.deepStrictEqual([(await u.check(true)).status, u.state().latest], ['available', '0.6.0']);
  finish();
  await sleep85(20);
  assert.deepStrictEqual([u.state().status, u.state().latest], ['available', '0.6.0']);
});

test('an abandoned download that fails late does not replace a newer state (issue 85)', async () => {
  let failFirst, n = 0;
  const up = fakeUpdater({ download: () => { n++; return n === 1 ? new Promise((_, rej) => { failFirst = rej; }) : Promise.resolve(); } });
  const u = createUpdates({ version: '0.4.1', updater: up, timeouts: { downloadStallMs: 100 } });
  await u.check(false);
  assert.strictEqual((await u.download()).status, 'error');
  await u.check(true);
  assert.strictEqual((await u.download()).status, 'ready');
  failFirst(new Error('late failure'));
  await sleep85(20);
  assert.strictEqual(u.state().status, 'ready');
});
