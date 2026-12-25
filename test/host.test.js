'use strict';
// lib/host.js: the bridge both the desktop app and the VS Code extension run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createHost, validateSpec, API, FEEDBACK_URL } = require('../lib/host');
const { createStore } = require('../lib/store');
const { createUpdates } = require('../lib/updates');
const { createPractice, PRACTICE_ORIGIN } = require('../lib/practice');
const { LESSON, lessonRequest, checkStep } = require('../lib/lessons');
const { normalizeRequest, buildSpec } = require('../lib/request');

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-host-'));
const spec = (over) => Object.assign({ method: 'GET', url: 'http://127.0.0.1:1/x', headers: [], body: { mode: 'none' }, timeoutMs: 30000, followRedirects: true }, over);
const noDialogs = { pickFile: async () => null, openTextFile: async () => null, saveFile: async () => null };
function hostIn(dir, over) { return createHost(Object.assign({ dataDir: dir, dialogs: noDialogs }, over)); }

test('validateSpec keeps only the known fields and refuses bad input', () => {
  const clean = validateSpec(spec({ extra: 'dropped' }));
  assert.deepStrictEqual(Object.keys(clean).sort(), ['authHeaders', 'body', 'followRedirects', 'headers', 'method', 'timeoutMs', 'url']);
  assert.throws(() => validateSpec(spec({ method: 'TRACE' })), /method not allowed/);
  assert.throws(() => validateSpec(spec({ url: 'file:///c:/secret.txt' })), /only http and https/);
  assert.throws(() => validateSpec(spec({ url: 'not a url' })), /URL is not valid/);
  assert.throws(() => validateSpec(spec({ headers: [['a']] })), /headers/);
  assert.throws(() => validateSpec(spec({ timeoutMs: -1 })), /timeoutMs/);
  assert.throws(() => validateSpec(spec({ followRedirects: 'yes' })), /followRedirects/);
  assert.throws(() => validateSpec(spec({ body: { mode: 'formdata', fields: [{ key: 'f', type: 'file', path: 'relative.txt' }] } })), /file path must be absolute/);
});

test('call() refuses anything that is not a bridge call', async () => {
  const h = hostIn(tmpDir());
  for (const name of ['dispose', 'startWatcher', 'constructor', '__proto__', 'toString', '']) {
    await assert.rejects(h.call(name), /Unknown bridge call/, name);
  }
  assert.deepStrictEqual([...API].sort(), ['appInfo', 'cancelRequest', 'openFeedback', 'openTextFile', 'pickFile', 'practiceStart', 'saveFile', 'sendRequest', 'setLanguage', 'storeRead', 'storeWrite', 'updateCheck', 'updateDownload', 'updateInstall']);
  h.dispose();
});

test('setLanguage tells the host app en or ar, and nothing else gets through', async () => {
  const told = [];
  const h = hostIn(tmpDir(), { onLanguage: (lang) => told.push(lang) });
  await h.call('setLanguage', 'ar');
  assert.deepStrictEqual(told, ['ar']);
  await h.call('setLanguage', 'en');
  assert.deepStrictEqual(told, ['ar', 'en']);
  for (const bad of ['fr', '', 'AR', 'ar ', null, undefined, 1, { lang: 'ar' }, ['ar'], Object('ar')]) {
    await assert.rejects(h.call('setLanguage', bad), /Invalid language/, String(bad));
  }
  await assert.rejects(h.call('setLanguage'), /Invalid language/);
  assert.deepStrictEqual(told, ['ar', 'en']);
  h.dispose();
  const plainHost = hostIn(tmpDir()); // a host with no menu to change (VS Code) accepts it and does nothing
  await plainHost.call('setLanguage', 'ar');
  plainHost.dispose();
});

test('every bridge call is offered by the desktop preload and channels, and by the VS Code bridge', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const preload = read('preload.js'), bridge = read('vscode/bridge.js'), main = read('main.js');
  const updatesOnly = ['updateCheck', 'updateDownload', 'updateInstall']; // VS Code updates the extension itself
  for (const name of API) {
    assert.match(preload, new RegExp('\\b' + name + ': '), 'preload.js ' + name);
    assert.match(main, new RegExp("'[a-z-]+': '" + name + "'"), 'main.js channel ' + name);
    if (!updatesOnly.includes(name)) assert.match(bridge, new RegExp('\\b' + name + ': '), 'vscode/bridge.js ' + name);
  }
});

test('sendRequest answers an invalid spec with an INVALID result and sends a valid one', async () => {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ path: req.url })); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const h = hostIn(tmpDir());
  try {
    const bad = await h.call('sendRequest', { requestId: 'a', spec: spec({ url: 'ftp://x/y' }) });
    assert.strictEqual(bad.ok, false); assert.strictEqual(bad.code, 'INVALID');
    await assert.rejects(h.call('sendRequest', { requestId: 'x'.repeat(101), spec: spec() }), /requestId/);
    const ok = await h.call('sendRequest', { requestId: 'b', spec: spec({ url: 'http://127.0.0.1:' + server.address().port + '/hello' }) });
    assert.strictEqual(ok.ok, true); assert.strictEqual(ok.status, 200); assert.match(ok.body, /\/hello/);
    assert.strictEqual(await h.call('cancelRequest', { requestId: 'nothing-in-flight' }), false);
  } finally { h.dispose(); server.close(); }
});

test('storeRead / storeWrite: unknown names refused, round trip, and a conflict when another writer got in first', async () => {
  const dir = tmpDir();
  const h = hostIn(dir);
  await assert.rejects(h.call('storeRead', '../secrets'), /Unknown document/);
  await assert.rejects(h.call('storeWrite', { name: 'collections', data: 'text' }), /object or array/);
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [{ id: 'c1' }] } }), { ok: true });
  assert.deepStrictEqual(await h.call('storeRead', 'collections'), { collections: [{ id: 'c1' }] });
  // another process (the MCP server, the desktop app) writes the file after our read
  await createStore(dir).write('collections', { collections: [{ id: 'other' }] });
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [] } }), { ok: false, conflict: true });
  assert.deepStrictEqual(await h.call('storeRead', 'collections'), { collections: [{ id: 'other' }] }); // the other writer's data survived
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [] } }), { ok: true }); // after re-reading, the write goes through
  h.dispose();
});

test('an external change is reported once the watcher runs, our own writes are not', async () => {
  const dir = tmpDir();
  const seen = [];
  const h = hostIn(dir, { onStoreChanged: (name) => seen.push(name) });
  await h.call('storeWrite', { name: 'environments', data: { envs: [], globals: [], activeEnv: '' } });
  await h.call('storeRead', 'environments');
  h.startWatcher();
  await h.call('storeWrite', { name: 'environments', data: { envs: [], globals: [{ key: 'own' }], activeEnv: '' } });
  await new Promise((r) => setTimeout(r, 500));
  assert.deepStrictEqual(seen, [], 'our own write must not be reported');
  await createStore(dir).write('environments', { envs: [], globals: [{ key: 'theirs' }], activeEnv: '' });
  for (let i = 0; i < 60 && !seen.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(seen, ['environments']);
  h.dispose();
});

test('dialogs: pickFile, openTextFile and saveFile use the paths the caller supplies', async () => {
  const dir = tmpDir();
  const src = path.join(dir, 'in.json'); fs.writeFileSync(src, '{"a":1}');
  const dest = path.join(dir, 'out.bin');
  let asked = null;
  const h = hostIn(tmpDir(), { dialogs: { pickFile: async () => src, openTextFile: async () => src, saveFile: async (name) => { asked = name; return dest; } } });
  assert.deepStrictEqual(await h.call('pickFile'), { path: src, name: 'in.json', size: 7 });
  assert.deepStrictEqual(await h.call('openTextFile'), { name: 'in.json', text: '{"a":1}' });
  const saved = await h.call('saveFile', { defaultName: '..\\..\\evil\\name.bin', data: Buffer.from([1, 2, 255]).toString('base64'), encoding: 'base64' });
  assert.deepStrictEqual(saved, { saved: true, path: dest });
  assert.strictEqual(asked, 'name.bin', 'only the file name is offered to the dialog, never a path');
  assert.deepStrictEqual([...fs.readFileSync(dest)], [1, 2, 255]);
  await assert.rejects(h.call('saveFile', { data: 'x', encoding: 'utf16' }), /Invalid save request/);
  h.dispose();
  const cancelled = hostIn(tmpDir());
  assert.strictEqual(await cancelled.call('pickFile'), null);
  assert.strictEqual(await cancelled.call('openTextFile'), null);
  assert.deepStrictEqual(await cancelled.call('saveFile', { data: 'x', encoding: 'utf8' }), { saved: false });
  cancelled.dispose();
});

test('openFeedback opens one fixed address, whatever the interface sends with the call', async () => {
  const opened = [];
  const h = hostIn(tmpDir(), { openExternal: async (url) => { opened.push(url); } });
  for (const arg of [undefined, 'https://evil.example/phish', { url: 'file:///c:/windows/system32/calc.exe' }, ['javascript:alert(1)']]) {
    assert.deepStrictEqual(await h.call('openFeedback', arg), { opened: true });
  }
  assert.deepStrictEqual(opened, [FEEDBACK_URL, FEEDBACK_URL, FEEDBACK_URL, FEEDBACK_URL]);
  assert.strictEqual(FEEDBACK_URL, 'https://github.com/amahallawy/jawab/issues/new/choose');
  h.dispose();
  const none = hostIn(tmpDir());
  assert.deepStrictEqual(await none.call('openFeedback'), { opened: false }, 'a host with no way to open a browser says so');
  none.dispose();
});

test('appInfo: a host that cannot update itself reports its version, and the update calls do nothing', async () => {
  const h = hostIn(tmpDir(), { version: '0.4.1' });
  const idle = { version: '0.4.1', canUpdate: false, auto: false, status: 'idle', latest: null, percent: 0, error: null, manual: false };
  assert.deepStrictEqual(await h.call('appInfo'), idle);
  assert.deepStrictEqual(await h.call('updateCheck'), idle);
  assert.deepStrictEqual(await h.call('updateDownload'), idle);
  assert.deepStrictEqual(await h.call('updateInstall'), { installing: false });
  h.dispose();
  const unknown = hostIn(tmpDir());
  assert.strictEqual((await unknown.call('appInfo')).version, '', 'no version given: nothing to show');
  unknown.dispose();
});

test('the update calls drive lib/updates.js and take nothing from the interface', async () => {
  const calls = [];
  const updater = {
    check: async (...args) => { calls.push(['check', args]); return { version: '9.9.9' }; },
    download: async (onPercent, ...rest) => { calls.push(['download', rest]); onPercent(50); },
    install: (...args) => { calls.push(['install', args]); },
  };
  const states = [];
  const updates = createUpdates({ version: '0.4.1', updater, onState: (s) => states.push(s.status) });
  const h = hostIn(tmpDir(), { updates });
  const hostile = { url: 'https://evil.example/update.exe', version: '99.0.0', feed: 'file:///c:/x' };

  assert.strictEqual((await h.call('appInfo', hostile)).canUpdate, true);
  const found = await h.call('updateCheck', hostile);
  assert.deepStrictEqual([found.status, found.latest, found.manual], ['available', '9.9.9', true], 'the version comes from the updater, not from the interface');
  assert.strictEqual((await h.call('updateInstall', hostile)).installing, false, 'nothing is installed before it was downloaded');

  const started = await h.call('updateDownload', hostile);
  assert.strictEqual(started.status, 'downloading', 'the call answers at once');
  await new Promise((r) => setImmediate(r));
  assert.strictEqual((await h.call('appInfo')).status, 'ready');
  assert.deepStrictEqual(await h.call('updateInstall', hostile), { installing: true });

  assert.deepStrictEqual(calls, [['check', []], ['download', []], ['install', []]], 'nothing the interface sent reached the updater');
  assert.deepStrictEqual(states, ['checking', 'available', 'downloading', 'downloading', 'ready']);
  h.dispose();
});

/* Issue 40: an import file saved as "UTF-8 with BOM" reaches the interface without the mark. */
test('openTextFile drops a leading byte order mark, and only that', async () => {
  const dir = tmpDir();
  const src = path.join(dir, 'bom.json'); fs.writeFileSync(src, '﻿{"name":"﻿inner stays"}', 'utf8');
  const h = hostIn(tmpDir(), { dialogs: Object.assign({}, noDialogs, { openTextFile: async () => src }) });
  const r = await h.call('openTextFile');
  assert.deepStrictEqual(r, { name: 'bom.json', text: '{"name":"﻿inner stays"}' });
  assert.deepStrictEqual(JSON.parse(r.text), { name: '﻿inner stays' });
});

/* Issue 41: after the first read, the host never moves a data file aside, and a failed reload cannot lead to an overwrite. */
test('storeRead: a reload of a file that became unreadable fails, renames nothing, and the next write is refused', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'collections.json');
  fs.writeFileSync(file, JSON.stringify({ collections: [{ id: 'a' }] }));
  const h = hostIn(dir);
  assert.deepStrictEqual(await h.call('storeRead', 'collections'), { collections: [{ id: 'a' }] });
  fs.writeFileSync(file, '{"collections":[{"id":"a"},'); // another program left it half-written
  await assert.rejects(() => h.call('storeRead', 'collections'), /collections\.json could not be read/);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.includes('.corrupt-')), []);
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [] } }), { ok: false, conflict: true });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"collections":[{"id":"a"},'); // nothing overwritten
  // Once the other program finishes, the reload works again.
  fs.writeFileSync(file, JSON.stringify({ collections: [{ id: 'a' }, { id: 'b' }] }));
  assert.strictEqual((await h.call('storeRead', 'collections')).collections.length, 2);
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [] } }), { ok: true });
});
test('storeRead: the first read of an unreadable file still moves it aside, so the app can start', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'history.json'), 'not json');
  const h = hostIn(dir);
  assert.strictEqual(await h.call('storeRead', 'history'), null);
  assert.strictEqual(fs.readdirSync(dir).filter((n) => n.includes('.corrupt-')).length, 1);
});
test('storeRead: when the first read fails, a later read still renames nothing and a write is refused', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'collections.json');
  fs.writeFileSync(file, '{"collections":[');
  const h = hostIn(dir);
  const originalRead = fs.promises.readFile;
  fs.promises.readFile = async (p, ...rest) => { // the first read cannot open the file at all
    if (String(p) === file) { const e = new Error('EISDIR: simulated'); e.code = 'EISDIR'; throw e; }
    return originalRead.call(fs.promises, p, ...rest);
  };
  try { await assert.rejects(() => h.call('storeRead', 'collections'), /EISDIR/); } finally { fs.promises.readFile = originalRead; }
  // The file is still half-written when the interface asks again: not the first read any more.
  await assert.rejects(() => h.call('storeRead', 'collections'), /collections\.json could not be read/);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.includes('.corrupt-')), []);
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [] } }), { ok: false, conflict: true });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"collections":[');
  // When the file is whole again it is read, and then it can be saved.
  fs.writeFileSync(file, JSON.stringify({ collections: [{ id: 'a' }] }));
  assert.strictEqual((await h.call('storeRead', 'collections')).collections.length, 1);
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'collections', data: { collections: [] } }), { ok: true });
});

/* Issue 42: the host measures a document in bytes, like the store that writes it. */
test('storeWrite: the size limit is in UTF-8 bytes, and the refusal is the plain "too large" one', async () => {
  const h = hostIn(tmpDir());
  const arabic = 'ع'.repeat(6 * 1024 * 1024); // 6 million characters, 12 MB
  assert.deepStrictEqual(await h.call('storeWrite', { name: 'history', data: { entries: [arabic] } }), { ok: true });
  await assert.rejects(() => h.call('storeWrite', { name: 'history', data: { entries: [arabic, arabic] } }), /^Error: Document too large$/); // 24 MB in 12 million characters
});

test('issue 49: storeWrite refuses a document that is not saved as a JSON object or list', async () => {
  const dir = tmpDir(), h = hostIn(dir);
  try {
    await h.call('storeRead', 'history');
    for (const data of [new Date(), { toJSON() { return 'text'; } }, { toJSON() { return 5; } }, new String('x'), { toJSON() { return null; } }]) {
      await assert.rejects(h.call('storeWrite', { name: 'history', data }), /object or array/);
    }
    assert.strictEqual(fs.existsSync(path.join(dir, 'history.json')), false, 'nothing was written');
    assert.deepStrictEqual(await h.call('storeWrite', { name: 'history', data: { entries: [] } }), { ok: true });
    assert.deepStrictEqual(await h.call('storeRead', 'history'), { entries: [] });
    assert.strictEqual(fs.readdirSync(dir).some((n) => /corrupt/i.test(n)), false, 'and the next read does not set the file aside');
  } finally { h.dispose(); }
});

test('issue 49: a request id that is still in flight is refused, so the first request stays cancellable', async () => {
  const server = http.createServer(() => { /* never answers */ });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const h = hostIn(tmpDir()), url = 'http://127.0.0.1:' + server.address().port + '/slow';
  try {
    const first = h.call('sendRequest', { requestId: 'dup', spec: spec({ url }) });
    await new Promise((r) => setTimeout(r, 50));
    await assert.rejects(h.call('sendRequest', { requestId: 'dup', spec: spec({ url }) }), /requestId is already in use/);
    assert.strictEqual(await h.call('cancelRequest', { requestId: 'dup' }), true, 'the first request can still be cancelled');
    assert.strictEqual((await first).code, 'CANCELLED');
    // once it is over, the id is free again
    const again = h.call('sendRequest', { requestId: 'dup', spec: spec({ url }) });
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(await h.call('cancelRequest', { requestId: 'dup' }), true);
    assert.strictEqual((await again).code, 'CANCELLED');
  } finally { h.dispose(); server.closeAllConnections(); server.close(); }
});

test('live reload works again after the data folder is deleted and created again (issue 84)', async () => {
  const dir = path.join(tmpDir(), 'data');
  const seen = [];
  const h = hostIn(dir, { onStoreChanged: (name) => seen.push(name) });
  try {
    await h.call('storeWrite', { name: 'collections', data: [] });
    await h.call('storeRead', 'collections');
    h.startWatcher();
    fs.rmSync(dir, { recursive: true });
    await new Promise((r) => setTimeout(r, 300));
    await createStore(dir).write('collections', [{ id: 'theirs' }]); // another writer creates the folder again
    for (let i = 0; i < 80 && !seen.includes('collections'); i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(seen, ['collections']);
    seen.length = 0;
    await createStore(dir).write('collections', [{ id: 'theirs again' }]);
    for (let i = 0; i < 80 && !seen.includes('collections'); i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(seen, ['collections']);
  } finally { h.dispose(); }
});

/* The practice server (lib/practice.js), as the interface reaches it. */
// Stands in for the server: it listens on nothing, and start() answers when and how the test says.
function fakePractice(start = async () => ({ origin: PRACTICE_ORIGIN })) {
  const fake = { starts: 0, stops: 0, asked: [], start: (options) => { fake.starts++; fake.asked.push(options); return start(); }, stop: () => { fake.stops++; } };
  return fake;
}
// A timeout this short: another program may or may not be listening on the usual port.
const toPractice = () => spec({ url: PRACTICE_ORIGIN + '/books', timeoutMs: 1000 });
const tick = () => new Promise((r) => setTimeout(r, 100));

test('practiceStart takes nothing and is repeatable', async () => {
  const h = hostIn(tmpDir());
  try {
    const first = await h.call('practiceStart', { port: 1 });
    assert.match(first.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.notStrictEqual(first.origin, 'http://127.0.0.1:1', 'what the interface sent was dropped');
    assert.deepStrictEqual(await h.call('practiceStart'), first);
  } finally { h.dispose(); }
});

test('nothing listens until it is needed', async () => {
  const server = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const practice = fakePractice();
  const h = hostIn(tmpDir(), { practice });
  try {
    const res = await h.call('sendRequest', { requestId: 'other', spec: spec({ url: 'http://127.0.0.1:' + server.address().port + '/books' }) });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(practice.starts, 0);
  } finally { h.dispose(); server.close(); }
});

test('a send to the usual address starts it first', async () => {
  let failStart;
  const practice = fakePractice(() => new Promise((resolve, reject) => { failStart = reject; }));
  const h = hostIn(tmpDir(), { practice });
  try {
    let finished = false;
    const sent = h.call('sendRequest', { requestId: 'p', spec: toPractice() }).finally(() => { finished = true; });
    await tick();
    assert.strictEqual(practice.starts, 1);
    assert.strictEqual(finished, false, 'the request waits for the server');
    failStart(new Error('could not listen'));
    const res = await sent;
    assert.strictEqual(typeof res.ok, 'boolean', 'the send reports for itself');
    assert.strictEqual(practice.starts, 1);
  } finally { h.dispose(); }
});

test('while the server starts, the request can be cancelled and its id is taken', async () => {
  let started;
  const practice = fakePractice(() => new Promise((resolve) => { started = resolve; }));
  const h = hostIn(tmpDir(), { practice });
  try {
    const sent = h.call('sendRequest', { requestId: 'p', spec: toPractice() });
    await tick();
    await assert.rejects(h.call('sendRequest', { requestId: 'p', spec: toPractice() }), /requestId is already in use/);
    assert.strictEqual(await h.call('cancelRequest', { requestId: 'p' }), true);
    started({ origin: PRACTICE_ORIGIN });
    assert.strictEqual((await sent).code, 'CANCELLED');
  } finally { h.dispose(); }
});

test('a send asks for the usual port only, practiceStart does not, and neither takes input', async () => {
  const practice = fakePractice(async () => { throw new Error('could not listen'); });
  const h = hostIn(tmpDir(), { practice });
  try {
    await h.call('sendRequest', { requestId: 'p', spec: Object.assign(toPractice(), { usualPortOnly: false }), usualPortOnly: false });
    await assert.rejects(h.call('practiceStart', { usualPortOnly: true }), /could not listen/);
    assert.deepStrictEqual(practice.asked, [{ usualPortOnly: true }, undefined]);
  } finally { h.dispose(); }
});

test('dispose while the server starts cancels the send and leaves it stopped', { timeout: 30000 }, async () => {
  let release;
  let server;
  const gate = new Promise((resolve) => { release = resolve; });
  const practice = createPractice({
    port: 0,
    listen: async (made) => {
      server = made;
      await gate;
      await new Promise((resolve) => made.listen(0, '127.0.0.1', resolve));
      return made.address().port;
    },
  });
  const h = hostIn(tmpDir(), { practice });
  const sent = h.call('sendRequest', { requestId: 'p', spec: toPractice() });
  await tick();
  h.dispose();
  release();
  assert.strictEqual((await sent).code, 'CANCELLED');
  assert.strictEqual(server.listening, false);
});

test('dispose stops it', async () => {
  const h = hostIn(tmpDir());
  const { origin } = await h.call('practiceStart');
  const connect = () => new Promise((resolve, reject) => {
    const socket = net.connect(Number(new URL(origin).port), '127.0.0.1', () => { socket.destroy(); resolve(); });
    socket.on('error', reject);
  });
  try { await connect(); } finally { h.dispose(); }
  await assert.rejects(connect(), /ECONNREFUSED/);
});

test('after dispose nothing starts the server again', async () => {
  const practice = fakePractice();
  const h = hostIn(tmpDir(), { practice });
  h.dispose();
  assert.strictEqual(practice.stops, 1);
  await assert.rejects(h.call('practiceStart'), /closing/);
  await h.call('sendRequest', { requestId: 'late', spec: toPractice() });
  assert.strictEqual(practice.starts, 0);
});

test('every step end to end', async (t) => {
  const h = hostIn(tmpDir());
  t.after(() => h.dispose());
  const { origin } = await h.call('practiceStart');
  const run = async (step, solved) => {
    const sent = buildSpec(normalizeRequest(lessonRequest(step, origin, solved)));
    const res = await h.call('sendRequest', { requestId: step.id + solved, spec: sent });
    return checkStep(step, sent, res, origin);
  };
  for (const step of LESSON.steps) {
    await t.test(step.id, async () => {
      assert.strictEqual(await run(step, true), 'done');
      if (step.solution) assert.strictEqual(await run(step, false), 'hint', 'unchanged, it is not done');
    });
  }
});
