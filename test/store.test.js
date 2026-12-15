const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, revOfText } = require('../lib/store');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'apitester-store-')); }

test('round-trip, missing file -> null', async () => {
  const dir = path.join(tmp(), 'nested', 'data'); // dir is created on demand
  const s = createStore(dir);
  assert.strictEqual(await s.read('history'), null);
  const doc = { entries: [{ id: 'a', ts: 1, request: { url: 'http://x/ü' } }] };
  await s.write('history', doc);
  assert.deepStrictEqual(await s.read('history'), doc);
  await s.write('history', { entries: [] }); // overwrite existing
  assert.deepStrictEqual(await s.read('history'), { entries: [] });
});

test('unknown / path-like names are rejected for read and write', async () => {
  const dir = tmp(), s = createStore(dir);
  for (const bad of ['nope', '../history', 'history.json', '', null, undefined, 42, 'workspace\\..\\x']) {
    await assert.rejects(() => s.read(bad), /Unknown document/);
    await assert.rejects(() => s.write(bad, {}), /Unknown document/);
  }
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('rejects non-serialisable, non-object and oversized data', async () => {
  const s = createStore(tmp(), { maxBytes: 100 });
  const cyc = {}; cyc.self = cyc;
  await assert.rejects(() => s.write('workspace', cyc), /serialisable/);
  await assert.rejects(() => s.write('workspace', 'str'), /object or array/);
  await assert.rejects(() => s.write('workspace', null), /object or array/);
  await assert.rejects(() => s.write('workspace', { big: 'x'.repeat(200) }), /too large/);
});

test('atomic write leaves no .tmp file, including concurrent writes', async () => {
  const dir = tmp(), s = createStore(dir);
  await Promise.all([1, 2, 3, 4, 5].map((n) => s.write('collections', { collections: [], n })));
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['collections.json']);
  assert.strictEqual((await s.read('collections')).n, 5); // writes to one document are applied in order
});

test('corrupt file is quarantined and null returned', async () => {
  const dir = tmp(), s = createStore(dir);
  fs.writeFileSync(path.join(dir, 'environments.json'), '{"envs": [');
  assert.strictEqual(await s.read('environments'), null);
  const files = fs.readdirSync(dir);
  assert.ok(!files.includes('environments.json'));
  const q = files.find((f) => /^environments\.json\.corrupt-\d+$/.test(f));
  assert.ok(q, 'quarantine file exists: ' + files.join(','));
  assert.strictEqual(fs.readFileSync(path.join(dir, q), 'utf8'), '{"envs": [');
  await s.write('environments', { envs: [] }); // store is usable again afterwards
  assert.deepStrictEqual(await s.read('environments'), { envs: [] });
});

/* ---- revisions / optimistic concurrency ---- */

test('readWithRev: rev is sha256 of the file text, null when missing', async () => {
  const dir = tmp(), s = createStore(dir);
  assert.deepStrictEqual(await s.readWithRev('collections'), { data: null, rev: null });
  await s.write('collections', { collections: [] });
  const text = fs.readFileSync(path.join(dir, 'collections.json'), 'utf8');
  const r = await s.readWithRev('collections');
  assert.deepStrictEqual(r.data, { collections: [] });
  assert.strictEqual(r.rev, require('node:crypto').createHash('sha256').update(text, 'utf8').digest('hex'));
  assert.strictEqual(r.rev, revOfText(text));
});

test('write with the current expectedRev succeeds and returns the new rev', async () => {
  const s = createStore(tmp());
  assert.strictEqual((await s.writeWithRev('history', { entries: [] }, { expectedRev: null })).rev, (await s.readWithRev('history')).rev); // null = must not exist
  const { rev } = await s.readWithRev('history');
  const w = await s.writeWithRev('history', { entries: [{ id: 'a' }] }, { expectedRev: rev });
  assert.notStrictEqual(w.rev, rev);
  assert.strictEqual((await s.readWithRev('history')).rev, w.rev);
  assert.strictEqual(await s.write('history', { entries: [] }, { expectedRev: w.rev }), true);
});

test('stale expectedRev -> CONFLICT, file untouched, no .tmp left', async () => {
  const dir = tmp(), s = createStore(dir), other = createStore(dir);
  await s.write('environments', { envs: [], v: 1 });
  const stale = (await s.readWithRev('environments')).rev;
  await other.write('environments', { envs: [], v: 2 }); // someone else (another process) writes meanwhile
  await assert.rejects(() => s.write('environments', { envs: [], v: 3 }, { expectedRev: stale }), (e) => e.code === 'CONFLICT' && /changed by someone else/.test(e.message));
  assert.strictEqual((await s.read('environments')).v, 2);
  assert.deepStrictEqual(fs.readdirSync(dir), ['environments.json']);
  // expectedRev:null on an existing file conflicts as well; and a missing file conflicts with a non-null rev
  await assert.rejects(() => s.write('environments', { envs: [] }, { expectedRev: null }), (e) => e.code === 'CONFLICT');
  await assert.rejects(() => s.write('collections', { collections: [] }, { expectedRev: stale }), (e) => e.code === 'CONFLICT');
});

test('conflict is checked inside the queue: of two writes with the same rev only the first wins', async () => {
  const dir = tmp(), s = createStore(dir);
  await s.write('collections', { collections: [], n: 0 });
  const { rev } = await s.readWithRev('collections');
  const results = await Promise.allSettled([1, 2, 3].map((n) => s.write('collections', { collections: [], n }, { expectedRev: rev })));
  assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'CONFLICT'));
  assert.strictEqual((await s.read('collections')).n, 1);
});

test('writes without expectedRev stay unconditional', async () => {
  const dir = tmp(), s = createStore(dir), other = createStore(dir);
  await s.write('workspace', { a: 1 });
  await other.write('workspace', { a: 2 });
  await s.write('workspace', { a: 3 }); // no check: last writer wins, as before
  assert.strictEqual((await other.read('workspace')).a, 3);
});

test('cross-instance race on one rev: exactly one conditional write wins, the other conflicts (repeated)', async () => {
  const dir = tmp(), a = createStore(dir), b = createStore(dir);
  await a.write('collections', { collections: [], n: 0 });
  for (let i = 1; i <= 15; i++) {
    const { rev } = await a.readWithRev('collections');
    const res = await Promise.allSettled([a.write('collections', { collections: [], n: i, by: 'a' }, { expectedRev: rev }), b.write('collections', { collections: [], n: i, by: 'b' }, { expectedRev: rev })]);
    assert.strictEqual(res.filter((r) => r.status === 'fulfilled').length, 1, 'round ' + i);
    assert.ok(res.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'CONFLICT'));
  }
  assert.deepStrictEqual(fs.readdirSync(dir), ['collections.json'], 'no .tmp / .lock files left behind');
});

test('a stale lock from a crashed writer is broken; a fresh lock is waited for', async () => {
  const dir = tmp(), s = createStore(dir);
  await s.write('history', { entries: [] });
  const { rev } = await s.readWithRev('history');
  const lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, '');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(lock, old, old);
  await s.write('history', { entries: [{ id: 'x' }] }, { expectedRev: rev }); // stale lock (60 s old) does not block
  assert.ok(!fs.existsSync(lock));
  const rev2 = (await s.readWithRev('history')).rev;
  fs.writeFileSync(lock, ''); // fresh lock, released shortly by its "owner"
  setTimeout(() => fs.unlinkSync(lock), 150);
  const t0 = Date.now();
  await s.write('history', { entries: [] }, { expectedRev: rev2 });
  assert.ok(Date.now() - t0 >= 100, 'waited for the other writer');
});

/* Issue 40: a data file an editor saved as "UTF-8 with BOM" is still a data file. */
test('a data file that starts with a byte order mark is read, not renamed as corrupt', async () => {
  const dir = tmp(), s = createStore(dir);
  const file = path.join(dir, 'collections.json');
  const text = '﻿' + JSON.stringify({ collections: [{ name: 'Kept' }] });
  fs.writeFileSync(file, text, 'utf8');
  const r = await s.readWithRev('collections');
  assert.deepStrictEqual(r.data, { collections: [{ name: 'Kept' }] });
  assert.strictEqual(r.rev, revOfText(text)); // the rev is of the file as it is on disk, so a guarded write still matches
  assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.includes('corrupt')), []);
  await s.write('collections', { collections: [] }, { expectedRev: r.rev });
  assert.deepStrictEqual(await s.read('collections'), { collections: [] });
  assert.notStrictEqual(fs.readFileSync(file, 'utf8').charCodeAt(0), 0xfeff); // written back without the mark
  // Still corrupt: a mark followed by something that is not a JSON object.
  fs.writeFileSync(file, '﻿﻿{}', 'utf8');
  assert.deepStrictEqual(await s.readWithRev('collections'), { data: null, rev: null });
  assert.strictEqual(fs.readdirSync(dir).filter((n) => n.includes('corrupt')).length, 1);
});

/* Issue 41: a file another program is still writing is not corrupt. */
const big = () => JSON.stringify({ collections: Array.from({ length: 2000 }, (_, i) => ({ id: 'c' + i, name: 'Collection ' + i })) });
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const corruptIn = (dir) => fs.readdirSync(dir).filter((n) => n.includes('.corrupt-'));

test('a half-written data file is read once its writer has finished, and is never renamed', async () => {
  const dir = tmp(), s = createStore(dir);
  const file = path.join(dir, 'collections.json'), text = big();
  fs.writeFileSync(file, text.slice(0, text.length >> 1)); // caught half-way
  const reading = s.readWithRev('collections');
  await later(250);
  fs.appendFileSync(file, text.slice(text.length >> 1, -10)); // still not complete
  await later(250);
  fs.appendFileSync(file, text.slice(-10));
  const r = await reading;
  assert.strictEqual(r.data.collections.length, 2000);
  assert.strictEqual(r.rev, revOfText(text));
  assert.deepStrictEqual(corruptIn(dir), []);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
});
test('a file that stays unreadable: moved aside by default, left alone and reported with quarantine: false', async () => {
  const dir = tmp(), s = createStore(dir);
  const file = path.join(dir, 'collections.json');
  fs.writeFileSync(file, '{"collections":[');
  await assert.rejects(() => s.readWithRev('collections', { quarantine: false }), (e) => e.code === 'UNREADABLE' && /collections\.json/.test(e.message) && !e.message.includes(dir));
  await assert.rejects(() => s.read('collections', { quarantine: false }), (e) => e.code === 'UNREADABLE');
  assert.deepStrictEqual(corruptIn(dir), []);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"collections":[');
  assert.deepStrictEqual(await s.readWithRev('collections'), { data: null, rev: null }); // the default: as before
  assert.strictEqual(corruptIn(dir).length, 1);
});
test('a file that has been unreadable for a while is not waited on', async () => {
  const dir = tmp(), s = createStore(dir);
  const file = path.join(dir, 'history.json');
  fs.writeFileSync(file, 'not json');
  const old = new Date(Date.now() - 60000); fs.utimesSync(file, old, old);
  const t0 = Date.now();
  assert.deepStrictEqual(await s.readWithRev('history'), { data: null, rev: null });
  assert.ok(Date.now() - t0 < 500, 'took ' + (Date.now() - t0) + ' ms');
  assert.strictEqual(corruptIn(dir).length, 1);
});
test('a file that keeps changing and never becomes readable is reported, never renamed', async () => {
  const dir = tmp(), s = createStore(dir, { settleMs: 200, settleMaxMs: 700 });
  const file = path.join(dir, 'environments.json');
  fs.writeFileSync(file, '{"envs":[');
  const timer = setInterval(() => { try { fs.appendFileSync(file, '1,'); } catch { /* the test is over */ } }, 50);
  try {
    await assert.rejects(() => s.readWithRev('environments'), (e) => e.code === 'UNREADABLE'); // even with the default
  } finally { clearInterval(timer); }
  assert.deepStrictEqual(corruptIn(dir), []);
});
test('a modification time in the future does not hold a corrupt file for the whole wait', async () => {
  const dir = tmp(), s = createStore(dir, { settleMs: 200, settleMaxMs: 5000 });
  const file = path.join(dir, 'history.json');
  fs.writeFileSync(file, 'not json');
  const future = new Date(Date.now() + 3600000); fs.utimesSync(file, future, future);
  const t0 = Date.now();
  assert.deepStrictEqual(await s.readWithRev('history'), { data: null, rev: null });
  assert.ok(Date.now() - t0 < 2000, 'took ' + (Date.now() - t0) + ' ms');
  assert.strictEqual(corruptIn(dir).length, 1);
});

test('issue 49: two stores in one process never write through the same temporary file', async () => {
  const dir = tmp(), a = createStore(dir), b = createStore(dir);
  const seen = [], real = fs.promises.rename;
  fs.promises.rename = function (from, to) { seen.push(path.basename(String(from))); return real.call(fs.promises, from, to); };
  try {
    for (let i = 0; i < 3; i++) { await a.writeWithRev('history', { entries: [] }); await b.writeWithRev('history', { entries: [] }); }
  } finally { fs.promises.rename = real; }
  const tmps = seen.filter((n) => /\.tmp$/.test(n));
  assert.strictEqual(tmps.length, 6);
  assert.strictEqual(new Set(tmps).size, 6, tmps.join(' '));
});

/* ---- leftovers of a killed writer (issue 82) ---- */

/** The id of a process that has exited. */
function deadPid() { return require('node:child_process').spawnSync(process.execPath, ['-e', '']).pid; }
/** Run a conditional save of history and resolve the time it took; fails the test when the save fails. */
async function timedSave(s) {
  const { rev } = await s.readWithRev('history');
  const t0 = Date.now();
  await s.write('history', { entries: [{ id: 'saved' }] }, { expectedRev: rev });
  return Date.now() - t0;
}

test('a lock left by a process that has exited is broken at once (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, String(deadPid())); // just created: by age alone it would hold for 10 s
  const ms = await timedSave(s);
  assert.ok(ms < 1000, 'took ' + ms + ' ms');
  assert.ok(!fs.existsSync(lock));
  assert.deepStrictEqual(await s.read('history'), { entries: [{ id: 'saved' }] });
});

test('a lock without an owner that turns stale while a save waits does not fail the save (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir, { lockStaleMs: 600 }), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, ''); // an older version's lock, or a writer killed before it wrote its id; never released
  const ms = await timedSave(s);
  assert.ok(ms >= 500 && ms < 3000, 'took ' + ms + ' ms');
  assert.ok(!fs.existsSync(lock));
});

test('a lock that a live owner releases is waited for, not broken (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir, { lockStaleMs: 5000 }), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, String(process.pid));
  setTimeout(() => fs.unlinkSync(lock), 300);
  const ms = await timedSave(s);
  assert.ok(ms >= 250, 'waited ' + ms + ' ms');
});

test('a lock that is a directory does not block saves; its content is kept (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir), lock = path.join(dir, 'history.json.lock');
  fs.mkdirSync(lock);
  let ms = await timedSave(s);
  assert.ok(ms < 1000, 'empty directory: took ' + ms + ' ms');
  assert.ok(!fs.existsSync(lock));

  fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'keep.txt'), 'mine');
  ms = await timedSave(s);
  assert.ok(ms < 1000, 'directory with a file: took ' + ms + ' ms');
  assert.ok(!fs.existsSync(lock));
  const aside = fs.readdirSync(dir).filter((n) => n.startsWith('history.json.lock.stale-'));
  assert.strictEqual(aside.length, 1, fs.readdirSync(dir).join(' '));
  assert.strictEqual(fs.readFileSync(path.join(dir, aside[0], 'keep.txt'), 'utf8'), 'mine');
});

test('a lock dated in the future turns stale after a bounded time (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir, { lockStaleMs: 600 }), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, '');
  const later = new Date(Date.now() + 3600e3);
  fs.utimesSync(lock, later, later);
  const ms = await timedSave(s);
  assert.ok(ms < 3000, 'took ' + ms + ' ms');
  assert.ok(!fs.existsSync(lock));
});

test('sweepTemp removes temporary files of dead writers and old ones, nothing else (issue 82)', async () => {
  const dir = tmp(), dead = deadPid();
  const put = (n, ageMs) => { const p = path.join(dir, n); fs.writeFileSync(p, '{}'); if (ageMs) { const t = new Date(Date.now() - ageMs); fs.utimesSync(p, t, t); } };
  put('history.json.' + dead + '.1.tmp');                 // dead writer: removed
  put('collections.json.' + dead + '.7.tmp');             // dead writer: removed
  put('workspace.json.' + process.pid + '.99.tmp', 3600e3); // live id, an hour old (an id reused after a crash): removed
  put('environments.json.' + process.pid + '.98.tmp');    // live writer, just now: kept
  put('environments.json.' + process.pid + '.97.tmp', -3600e3); // dated an hour ahead: removed
  put('notes.json.' + dead + '.1.tmp');                   // not one of our documents: kept
  put('history.json.tmp');                                // not our naming: kept
  put('history.json');                                    // the document: kept
  fs.mkdirSync(path.join(dir, 'history.json.' + dead + '.2.tmp')); // a directory: kept
  const s = createStore(dir);
  const removed = (await s.sweepTemp()).sort();
  const left = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(left, ['environments.json.' + process.pid + '.98.tmp', 'history.json', 'history.json.' + dead + '.2.tmp', 'history.json.tmp', 'notes.json.' + dead + '.1.tmp'].sort());
  assert.ok(removed.every((n) => !left.includes(n)), removed.join(' '));
  assert.deepStrictEqual(await createStore(path.join(dir, 'missing')).sweepTemp(), []);
});

test('createStore sweeps leftover temporary files by itself (issue 82)', async () => {
  const dir = tmp(), leftover = path.join(dir, 'history.json.' + deadPid() + '.1.tmp');
  fs.writeFileSync(leftover, '{}');
  createStore(dir);
  for (let i = 0; i < 50 && fs.existsSync(leftover); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(!fs.existsSync(leftover));
});
