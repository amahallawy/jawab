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
