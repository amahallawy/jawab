'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { watchDir } = require('../lib/watchdir');

/* The data-folder watcher survives the folder being deleted and created again (issue 84). */

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-watch-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) { for (let t = 0; t < ms && !fn(); t += 25) await sleep(25); return fn(); }

test('reports changes to entries of the folder (issue 84)', async () => {
  const dir = tmp(), seen = [];
  const w = watchDir(dir, (name) => seen.push(name));
  try {
    fs.writeFileSync(path.join(dir, 'collections.json'), '[]');
    assert.ok(await until(() => seen.includes('collections.json'), 3000), JSON.stringify(seen));
  } finally { w.close(); }
});

test('after the folder is deleted and created again, changes are reported again (issue 84)', async () => {
  const dir = path.join(tmp(), 'data'), seen = [];
  fs.mkdirSync(dir);
  const w = watchDir(dir, (name) => seen.push(name));
  try {
    fs.rmSync(dir, { recursive: true });
    await sleep(300);
    fs.mkdirSync(dir);
    assert.ok(await until(() => seen.includes(null), 3000), 'the folder coming back is reported: ' + JSON.stringify(seen.slice(0, 5)));
    seen.length = 0;
    fs.writeFileSync(path.join(dir, 'collections.json'), '[1]');
    assert.ok(await until(() => seen.includes('collections.json'), 3000), JSON.stringify(seen.slice(0, 5)));
  } finally { w.close(); }
});

test('no busy loop while the folder is missing (issue 84)', async () => {
  const dir = path.join(tmp(), 'data');
  fs.mkdirSync(dir);
  let calls = 0;
  const w = watchDir(dir, () => { calls++; });
  try {
    fs.rmSync(dir, { recursive: true });
    await sleep(200); // let the deletion's own events settle
    calls = 0;
    const cpu0 = process.cpuUsage();
    await sleep(1000);
    const cpu = process.cpuUsage(cpu0);
    const ms = (cpu.user + cpu.system) / 1000;
    assert.strictEqual(calls, 0, 'callbacks while missing');
    assert.ok(ms < 300, 'used ' + ms.toFixed(0) + ' ms of CPU in 1 s while the folder was missing');
  } finally { w.close(); }
});

test('deleted and created again at once: the new folder is watched, with no stream of events (issue 84)', async () => {
  const dir = path.join(tmp(), 'data'), seen = [];
  fs.mkdirSync(dir);
  const w = watchDir(dir, (name) => seen.push(name));
  try {
    fs.rmSync(dir, { recursive: true });
    // Created again right away. On Windows the deleted folder stays "delete pending" (EPERM) until every watcher on it
    // closes, which ours does on the first event it handles; a program creating it again retries, as here.
    for (let i = 0; ; i++) {
      try { fs.mkdirSync(dir); break; } catch (e) { if (e.code !== 'EPERM' || i > 100) throw e; await sleep(10); }
    }
    await sleep(500);
    const before = seen.length;
    await sleep(500);
    assert.ok(seen.length - before <= 2, 'events kept coming: ' + (seen.length - before) + ' in 0.5 s');
    seen.length = 0;
    fs.writeFileSync(path.join(dir, 'history.json'), '{}');
    assert.ok(await until(() => seen.includes('history.json'), 3000), JSON.stringify(seen.slice(0, 5)));
  } finally { w.close(); }
});

test('the parent folder deleted too: watched again once both exist (issue 84)', async () => {
  const top = tmp(), parent = path.join(top, 'api-tester'), dir = path.join(parent, 'data'), seen = [];
  fs.mkdirSync(dir, { recursive: true });
  const w = watchDir(dir, (name) => seen.push(name));
  try {
    // Asynchronous and retried, as a deleting program in another process would be: on Windows a folder stays "delete
    // pending" while a watcher holds it, and our watcher lets go on the event it gets, which needs the event loop free.
    await fs.promises.rm(parent, { recursive: true, maxRetries: 20, retryDelay: 20 });
    await sleep(300);
    fs.mkdirSync(parent);
    await sleep(300);
    fs.mkdirSync(dir);
    assert.ok(await until(() => seen.includes(null), 3000), JSON.stringify(seen.slice(0, 5)));
    seen.length = 0;
    fs.writeFileSync(path.join(dir, 'environments.json'), '{}');
    assert.ok(await until(() => seen.includes('environments.json'), 3000), JSON.stringify(seen.slice(0, 5)));
  } finally { w.close(); }
});

test('a folder missing from the start is watched once it is created; close() stops everything (issue 84)', async () => {
  const dir = path.join(tmp(), 'later'), seen = [];
  const w = watchDir(dir, (name) => seen.push(name));
  fs.mkdirSync(dir);
  assert.ok(await until(() => seen.includes(null), 3000), JSON.stringify(seen));
  w.close();
  seen.length = 0;
  fs.writeFileSync(path.join(dir, 'collections.json'), '[]');
  fs.rmSync(dir, { recursive: true });
  await sleep(400);
  assert.deepStrictEqual(seen, []);
});
