const test = require('node:test');
const { assertUnder } = require('./slow');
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
  assertUnder(Date.now() - t0, 500, '', undefined, 950); // waiting for the file to settle takes 1000 ms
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
  assertUnder(Date.now() - t0, 2000);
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

/**
 * A process id no process has: 2147483644 is never handed out by Windows (ids stay far lower) and is refused (ESRCH) on
 * other systems. Not the id of a process that has just exited: Windows may hand such an id to a new process while a test
 * still relies on it, and a lock with a live owner is judged by age (10 s), which would fail the timing checks below.
 */
function deadPid() { return 2147483644; }
/** Lock file content as a writer on this computer writes it, with fields overridden. */
function owner(pid, over) { return JSON.stringify(Object.assign({ pid, platform: process.platform, host: os.hostname() }, over)); }
/** Run a conditional save of history and resolve the time it took; fails the test when the save fails. */
async function timedSave(s) {
  const { rev } = await s.readWithRev('history');
  const t0 = Date.now();
  await s.write('history', { entries: [{ id: 'saved' }] }, { expectedRev: rev });
  return Date.now() - t0;
}

test('a lock left by a process that has exited is broken at once (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, owner(deadPid())); // just created: by age alone it would hold for 10 s
  const ms = await timedSave(s);
  assertUnder(ms, 1000, '', undefined, 9000);
  assert.ok(!fs.existsSync(lock));
  assert.deepStrictEqual(await s.read('history'), { entries: [{ id: 'saved' }] });
});

test('a lock without an owner that turns stale while a save waits does not fail the save (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir, { lockStaleMs: 600 }), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, ''); // an older version's lock, or a writer killed before it wrote its id; never released
  const ms = await timedSave(s);
  assert.ok(ms >= 500, 'took ' + ms + ' ms'); assertUnder(ms, 3000, '', undefined, 9000);
  assert.ok(!fs.existsSync(lock));
});

test('a lock that a live owner releases is waited for, not broken (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir, { lockStaleMs: 5000 }), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, owner(process.pid));
  setTimeout(() => fs.unlinkSync(lock), 300);
  const ms = await timedSave(s);
  assert.ok(ms >= 250, 'waited ' + ms + ' ms');
});

test('a lock from another computer or system, or with junk in it, is judged by age only (issue 82)', async () => {
  const dead = deadPid();
  for (const content of [owner(dead, { host: os.hostname() + '-other' }), owner(dead, { platform: 'other' }), String(dead), '{"pid":', owner(0), owner(-1), owner(1e20)]) {
    const dir = tmp(), s = createStore(dir, { lockStaleMs: 700 }), lock = path.join(dir, 'history.json.lock');
    fs.writeFileSync(lock, content);
    const ms = await timedSave(s);
    assert.ok(ms >= 600, content + ': took ' + ms + ' ms'); assertUnder(ms, 3000, '', undefined, 9000);
    assert.ok(!fs.existsSync(lock));
  }
});

test('a lock that is a directory does not block saves; its content is kept (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir), lock = path.join(dir, 'history.json.lock');
  fs.mkdirSync(lock);
  let ms = await timedSave(s);
  assertUnder(ms, 1000, 'empty directory', undefined, 9000);
  assert.ok(!fs.existsSync(lock));

  fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'keep.txt'), 'mine');
  ms = await timedSave(s);
  assertUnder(ms, 1000, 'directory with a file', undefined, 9000);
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
  assertUnder(ms, 3000);
  assert.ok(!fs.existsSync(lock));
});

test('sweepTemp removes temporary files older than a minute (or dated ahead), nothing else (issue 82)', async () => {
  const dir = tmp(), dead = deadPid();
  const put = (n, ageMs) => { const p = path.join(dir, n); fs.writeFileSync(p, '{}'); if (ageMs) { const t = new Date(Date.now() - ageMs); fs.utimesSync(p, t, t); } };
  put('history.json.' + dead + '.1.tmp', 120e3);          // two minutes old: removed
  put('collections.json.' + process.pid + '.7.tmp', 3600e3); // an hour old, whatever the id: removed
  put('environments.json.' + dead + '.97.tmp', -3600e3);  // dated an hour ahead: removed
  put('workspace.json.' + dead + '.98.tmp');              // just now, even of an exited process: kept (it may belong to a writer on another system)
  put('environments.json.' + process.pid + '.99.tmp', 30e3); // half a minute: kept
  put('notes.json.' + dead + '.1.tmp', 3600e3);           // not one of our documents: kept
  put('history.json.tmp', 3600e3);                        // not our naming: kept
  put('history.json', 3600e3);                            // the document: kept
  fs.mkdirSync(path.join(dir, 'history.json.' + dead + '.2.tmp')); // a directory: kept
  const s = createStore(dir);
  const removed = (await s.sweepTemp()).sort();
  const left = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(left, ['environments.json.' + process.pid + '.99.tmp', 'history.json', 'history.json.' + dead + '.2.tmp', 'history.json.tmp', 'notes.json.' + dead + '.1.tmp', 'workspace.json.' + dead + '.98.tmp'].sort());
  assert.ok(removed.every((n) => !left.includes(n)), removed.join(' '));
  assert.deepStrictEqual(await createStore(path.join(dir, 'missing')).sweepTemp(), []);
});

test('createStore sweeps leftover temporary files by itself (issue 82)', async () => {
  const dir = tmp(), leftover = path.join(dir, 'history.json.' + deadPid() + '.1.tmp');
  fs.writeFileSync(leftover, '{}');
  const old = new Date(Date.now() - 3600e3);
  fs.utimesSync(leftover, old, old);
  createStore(dir);
  for (let i = 0; i < 50 && fs.existsSync(leftover); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(!fs.existsSync(leftover));
});

test('several processes saving while stale locks keep appearing: no save is lost, none fails (issue 82)', { timeout: 300000 }, async () => {
  const { spawn } = require('node:child_process');
  const WORKERS = 6, PER = 25; // a quick regression check: the race is rare, see the next test for the exact case
  const dir = tmp(), lock = path.join(dir, 'history.json.lock'), dead = deadPid();
  const storePath = path.join(__dirname, '..', 'lib', 'store.js');
  // Each worker appends its own entries with conditional saves, retrying on CONFLICT. When two writers are ever inside
  // the lock at once, both pass the revision check and one append is lost: fewer entries on disk than saves reported.
  const worker = `
    const fs = require('node:fs');
    const { createStore } = require(process.argv[1]);
    const [dir, id, n] = process.argv.slice(2);
    const s = createStore(dir, { lockStaleMs: 60000 }); // how long a save waits its turn (90 s): on a slow machine the default was too short
    (async () => {
      let ok = 0, failed = 0;
      for (let i = 0; i < Number(n); i++) {
        for (;;) {
          const { data, rev } = await s.readWithRev('history');
          try { await s.write('history', { entries: ((data && data.entries) || []).concat([id + '-' + i]) }, { expectedRev: rev }); ok++; break; }
          catch (e) { if (e.code === 'CONFLICT') continue; failed++; process.stderr.write(e.message + '\\n'); break; }
        }
      }
      process.stdout.write(JSON.stringify({ ok, failed }));
    })();`;
  const run = (id) => new Promise((resolve) => {
    const p = spawn(process.execPath, ['-e', worker, storePath, dir, id, String(PER)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', () => resolve({ out, err }));
  });
  let crashing = true, made = 0;
  const crasher = (async () => { // leaves locks the way a killed writer would: its owner has exited
    while (crashing && made < 100) { // on a slow machine it would otherwise take nearly every turn, and the saves would not get done
      try { const fd = fs.openSync(lock, 'wx'); fs.writeSync(fd, owner(dead)); fs.closeSync(fd); made++; } catch { /* held */ }
      await new Promise((r) => setTimeout(r, Math.random() * 3));
    }
  })();
  const results = await Promise.all(Array.from({ length: WORKERS }, (_, i) => run('w' + i)));
  crashing = false; await crasher;
  const counts = results.map((r) => { assert.strictEqual(r.err, '', r.err); return JSON.parse(r.out); });
  const ok = counts.reduce((a, c) => a + c.ok, 0);
  assert.strictEqual(counts.reduce((a, c) => a + c.failed, 0), 0);
  assert.strictEqual(ok, WORKERS * PER);
  assert.ok(made > 10, 'the crasher left only ' + made + ' locks');
  const entries = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8')).entries;
  assert.strictEqual(entries.length, ok, 'saves lost: ' + (ok - entries.length));
});

test('a waiter that judged a lock stale leaves alone the lock another writer took meanwhile (issue 82)', async () => {
  // The race of two waiters: B judges a dead writer's lock stale; before B removes it, A removes it and takes the lock
  // itself. B must then leave A's lock alone, or two writers are inside at once and a conditional save is lost.
  const dir = tmp(), s = createStore(dir), lock = path.join(dir, 'history.json.lock');
  fs.writeFileSync(lock, owner(deadPid()));
  const realOpen = fs.promises.open;
  let swapped = false, aStillThere = null;
  fs.promises.open = async function (p, ...rest) {
    if (!swapped && String(p).endsWith('.lock.break')) { // B has judged the dead writer's lock stale: now "A" takes over
      swapped = true;
      fs.unlinkSync(lock);
      fs.writeFileSync(lock, owner(process.pid)); // A, alive, inside the lock
      setTimeout(() => { aStillThere = fs.existsSync(lock); if (aStillThere) fs.unlinkSync(lock); }, 300); // A finishes
    }
    return realOpen.call(this, p, ...rest);
  };
  try {
    const ms = await timedSave(s);
    assert.ok(swapped, 'the break lock was never taken');
    assert.strictEqual(aStillThere, true, "B removed A's lock");
    assert.ok(ms >= 250, 'B did not wait for A: ' + ms + ' ms');
  } finally { fs.promises.open = realOpen; }
});

test('a break lock left by a killed process does not stop a stale lock from being broken (issue 82)', async () => {
  const dir = tmp(), s = createStore(dir), lock = path.join(dir, 'history.json.lock'), brk = lock + '.break';
  fs.writeFileSync(lock, owner(deadPid()));
  fs.writeFileSync(brk, ''); const old = new Date(Date.now() - 60e3); fs.utimesSync(brk, old, old); // killed long ago
  let ms = await timedSave(s);
  assertUnder(ms, 1000, 'old break lock', undefined, 1900); // a fresh one is waited for 2000 ms
  assert.deepStrictEqual(fs.readdirSync(dir), ['history.json']);

  fs.writeFileSync(lock, owner(deadPid()));
  fs.writeFileSync(brk, ''); // just left by a breaker killed now: expires after 2 s
  ms = await timedSave(s);
  assert.ok(ms >= 1500, 'fresh break lock: took ' + ms + ' ms'); assertUnder(ms, 5000);
  assert.deepStrictEqual(fs.readdirSync(dir), ['history.json']);
});

test('the temporary-file age limit grows with the lock wait (issue 82)', async () => {
  const dir = tmp(), p = path.join(dir, 'history.json.' + deadPid() + '.1.tmp');
  fs.writeFileSync(p, '{}');
  const t = new Date(Date.now() - 120e3); fs.utimesSync(p, t, t); // two minutes old
  assert.deepStrictEqual(await createStore(dir, { lockStaleMs: 60e3 }).sweepTemp(), []); // a save may wait 90 s: keep 180 s
  assert.ok(fs.existsSync(p));
  await createStore(dir).sweepTemp(); // the default limit: removed (by this call or by the sweep createStore starts itself)
  assert.ok(!fs.existsSync(p));
});

/* ---- a data file another program keeps open (issue 83) ---- */

/** Replace fs.promises.rename for renames onto history.json with fn(attempt) until restore() is called. */
function stubRename(fn) {
  const real = fs.promises.rename;
  let attempts = 0;
  fs.promises.rename = async function (from, to) {
    if (path.basename(String(to)) === 'history.json') { attempts++; const e = fn(attempts); if (e) throw e; }
    return real.call(this, from, to);
  };
  return { attempts: () => attempts, restore: () => { fs.promises.rename = real; } };
}
const errno = (code) => Object.assign(new Error(code + ': simulated'), { code });

test('a rename refused a few times (file in use) is retried and the save succeeds (issue 83)', async () => {
  const dir = tmp(), s = createStore(dir);
  await s.write('history', { entries: [] });
  const stub = stubRename((n) => (n <= 3 ? errno(['EPERM', 'EBUSY', 'EACCES'][n - 1]) : null));
  try {
    await s.write('history', { entries: [{ id: 'x' }] }, { expectedRev: (await s.readWithRev('history')).rev });
  } finally { stub.restore(); }
  assert.strictEqual(stub.attempts(), 4);
  assert.deepStrictEqual(await s.read('history'), { entries: [{ id: 'x' }] });
  assert.deepStrictEqual(fs.readdirSync(dir), ['history.json']);
});

test('a rename that is never allowed fails after the budget with IN_USE and a plain message, leaving the file as it was (issue 83)', async () => {
  const dir = tmp(), s = createStore(dir, { renameBudgetMs: 300 });
  await s.write('history', { entries: [{ id: 'old' }] });
  const stub = stubRename(() => errno('EPERM'));
  const t0 = Date.now();
  let err;
  try { await s.write('history', { entries: [{ id: 'new' }] }, { expectedRev: (await s.readWithRev('history')).rev }); } catch (e) { err = e; } finally { stub.restore(); }
  const ms = Date.now() - t0;
  assert.ok(err, 'the save should have failed');
  assert.strictEqual(err.code, 'IN_USE');
  assert.match(err.message, /^history\.json could not be replaced: another program has it open\. Tried for 0\.\d s\./);
  assert.ok(!err.message.includes(dir), 'no path in the message: ' + err.message);
  assert.strictEqual(err.cause && err.cause.code, 'EPERM');
  assert.ok(ms >= 300, 'took ' + ms + ' ms'); assertUnder(ms, 2000);
  assert.ok(stub.attempts() > 10, 'retried often: ' + stub.attempts());
  assert.deepStrictEqual(await s.read('history'), { entries: [{ id: 'old' }] });
  assert.deepStrictEqual(fs.readdirSync(dir), ['history.json'], 'no .tmp or .lock left');

  const u = stubRename(() => errno('EPERM')); // an unconditional save fails the same way
  try { await assert.rejects(s.write('history', { entries: [] }), { code: 'IN_USE' }); } finally { u.restore(); }
});

test('other rename errors are not retried (issue 83)', async () => {
  const dir = tmp(), s = createStore(dir);
  await s.write('history', { entries: [] });
  const stub = stubRename(() => errno('EXDEV'));
  try { await assert.rejects(s.write('history', { entries: [{ id: 'x' }] }), { code: 'EXDEV' }); } finally { stub.restore(); }
  assert.strictEqual(stub.attempts(), 1);
});

test('the rename budget is 6 s, and stays well below the stale-lock age (issue 83)', async () => {
  const { RENAME_BUDGET_MS } = require('../lib/store');
  assert.strictEqual(RENAME_BUDGET_MS, 6000);
  const dir = tmp(), s = createStore(dir, { lockStaleMs: 1000 }); // a shorter lock age caps the budget at 60 % of it
  await s.write('history', { entries: [] });
  const stub = stubRename(() => errno('EPERM'));
  const t0 = Date.now();
  try { await assert.rejects(s.write('history', { entries: [{ id: 'x' }] }), { code: 'IN_USE' }); } finally { stub.restore(); }
  const ms = Date.now() - t0;
  assert.ok(ms >= 550, 'took ' + ms + ' ms'); assertUnder(ms, 2000, '', undefined, 5500); // without the cap: 6000 ms
});

test('a save waits for another process to close the data file (Windows) (issue 83)', { timeout: 30000, skip: process.platform !== 'win32' && 'renaming over an open file only fails on Windows' }, async () => {
  const dir = tmp(), s = createStore(dir), file = path.join(dir, 'history.json');
  await s.write('history', { entries: [] });
  const { spawn } = require('node:child_process');
  const holder = spawn(process.execPath, ['-e', 'const fs = require("node:fs"); const fd = fs.openSync(process.argv[1], "r"); process.stdout.write("open"); setTimeout(() => fs.closeSync(fd), 700);', file], { stdio: ['ignore', 'pipe', 'inherit'] });
  // Listened for from the start: the helper exits right after it closes the file, and on a busy CI runner that came
  // before the save below had returned, so an 'exit' listener added afterwards never fired and the test hung until the
  // job's 15 minute limit.
  const exited = new Promise((r) => holder.once('exit', r));
  const opened = await Promise.race([new Promise((r) => holder.stdout.once('data', () => r(true))), exited.then(() => false)]);
  assert.ok(opened, 'the helper exited before it opened the file');
  const t0 = Date.now();
  await s.write('history', { entries: [{ id: 'x' }] }, { expectedRev: (await s.readWithRev('history')).rev });
  const ms = Date.now() - t0;
  await exited;
  assert.ok(ms >= 300, 'the file was open, yet the rename went through after ' + ms + ' ms'); // the old budget gave up at about 400 ms
  assert.deepStrictEqual(await s.read('history'), { entries: [{ id: 'x' }] });
});

test('a read-only data file fails the save at once with READ_ONLY (Windows) (issue 83)', { skip: process.platform !== 'win32' && 'a read-only file only blocks the rename on Windows' }, async () => {
  const dir = tmp(), s = createStore(dir), file = path.join(dir, 'history.json');
  await s.write('history', { entries: [{ id: 'old' }] });
  fs.chmodSync(file, 0o444);
  const t0 = Date.now();
  try {
    await assert.rejects(s.write('history', { entries: [{ id: 'new' }] }, { expectedRev: (await s.readWithRev('history')).rev }),
      (e) => e.code === 'READ_ONLY' && /^history\.json could not be replaced: it is read-only\./.test(e.message) && !e.message.includes(dir));
  } finally { fs.chmodSync(file, 0o666); }
  assertUnder(Date.now() - t0, 1000);
  assert.deepStrictEqual(await s.read('history'), { entries: [{ id: 'old' }] });
  assert.deepStrictEqual(fs.readdirSync(dir), ['history.json']);
});

test('moving a corrupt file aside gives up after a short try when it is held open (issue 83)', async () => {
  const dir = tmp(), s = createStore(dir, { settleMs: 50 }), file = path.join(dir, 'history.json');
  fs.writeFileSync(file, '{ not json');
  const old = new Date(Date.now() - 60e3); fs.utimesSync(file, old, old); // long settled
  const real = fs.promises.rename;
  let tries = 0;
  fs.promises.rename = async function (from, to) { if (/\.corrupt-\d+$/.test(String(to))) { tries++; throw errno('EPERM'); } return real.call(this, from, to); };
  const t0 = Date.now();
  let r;
  try { r = await s.readWithRev('history'); } finally { fs.promises.rename = real; }
  const ms = Date.now() - t0;
  assert.deepStrictEqual(r, { data: null, rev: null });
  assert.ok(tries > 1 && ms >= 900, tries + ' tries in ' + ms + ' ms'); assertUnder(ms, 3000, '', undefined, 5500); // a save tries for 6000 ms
  assert.ok(fs.existsSync(file), 'left in place');
});
