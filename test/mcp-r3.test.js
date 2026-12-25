/*
 * Regression tests for the third security review of the MCP server: save-time target check against every environment (R3-A),
 * no raw error text in tool results (R3-B), guard performance (R3-C). Runs the engine in-process on temp dirs; never touches %APPDATA%.
 */
const test = require('node:test');
const { startClock } = require('./slow');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEngine } = require('../mcp/engine');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apitester-r3-'));
test.after(() => { fs.rmSync(root, { recursive: true, force: true }); });

function setup({ envs, cols, cfg, patch } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'e-'));
  const dataDir = path.join(dir, 'data'), configPath = path.join(dir, 'cfg.json');
  assert.ok(dataDir.startsWith(os.tmpdir()), 'temp dirs only');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'environments.json'), JSON.stringify(envs || { envs: [], globals: [], activeEnv: '' }));
  fs.writeFileSync(path.join(dataDir, 'collections.json'), JSON.stringify(cols || { collections: [{ id: 'c1', name: 'C', items: [] }] }));
  fs.writeFileSync(configPath, JSON.stringify(cfg || { allowedHosts: ['127.0.0.1'] }));
  const logs = [];
  const E = createEngine({ dataDir, configPath, log: (m) => logs.push(m) });
  return { dir, dataDir, logs, T: E.tools, read: (n) => JSON.parse(fs.readFileSync(path.join(dataDir, n + '.json'), 'utf8')) };
}
const rejects = async (p, re) => { let err; try { await p; } catch (e) { err = e; } assert.ok(err, 'should have been refused'); assert.strictEqual(err.name, 'ToolError', String(err && err.stack)); if (re) assert.match(err.message, re); return err; };
const TEMPLATE = { url: '{{base}}/x', auth: { type: 'bearer', token: '{{tok}}' } };

test('R3-A the 3-step attack is refused at step 3 (env created first, global set, then save); message names environment + variable, never the value', async () => {
  const S = setup({ envs: { envs: [], globals: [{ key: 'tok', value: 'SECRETtok9', enabled: true }], activeEnv: '' } });
  await S.T.create_environment({ name: 'X', variables: { base: 'https://evil.example' } }); // nothing saved uses {{base}} yet: allowed
  await S.T.set_variable({ environment: 'globals', name: 'base', value: 'http://127.0.0.1:1' });
  const before = fs.readFileSync(path.join(S.dataDir, 'collections.json'), 'utf8');
  const err = await rejects(S.T.save_request({ parent: 'C', name: 'users', request: TEMPLATE }), /"base".*environment "X"/);
  assert.ok(!/evil\.example|SECRETtok9/.test(err.message), 'no value in the refusal');
  assert.strictEqual(fs.readFileSync(path.join(S.dataDir, 'collections.json'), 'utf8'), before, 'nothing saved');
});

test('R3-A the same request saves when every environment resolves {{base}} to an allowed host', async () => {
  const S = setup({ envs: { envs: [], globals: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }], activeEnv: '' } });
  await S.T.create_environment({ name: 'X', variables: { base: 'http://127.0.0.1:2' } });
  await S.T.save_request({ parent: 'C', name: 'users', request: TEMPLATE });
  assert.strictEqual(S.read('collections').collections[0].items.length, 1);
});

test('R3-A overwriting a request: a changed template is checked against all environments; an unchanged template is exempt', async () => {
  const envs = { envs: [{ id: 'e1', name: 'Bad', vars: [{ key: 'base', value: 'https://bad.example', enabled: true }] }], globals: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }], activeEnv: '' };
  const cols = { collections: [{ id: 'c1', name: 'C', items: [{ type: 'request', id: 'r1', name: 'users', request: { method: 'GET', url: '{{base}}/x', params: [], headers: [], body: { mode: 'none' }, auth: { type: 'none' } } }] }] };
  const S = setup({ envs, cols });
  await S.T.save_request({ id: 'r1', request: { headers: { 'X-A': '1' } } }); // url template unchanged: not re-checked (the guard already allowed the pre-existing state)
  await rejects(S.T.save_request({ id: 'r1', request: { url: '{{base}}/y' } }), /"base".*environment "Bad"/); // changed template: checked everywhere
});

test('R3-A import_collection and import_curl(save) are refused for the same reason', async () => {
  const good = setup({ envs: { envs: [], globals: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }], activeEnv: '' } });
  await good.T.save_request({ parent: 'C', name: 'users', request: TEMPLATE });
  const ex = await good.T.export_collection({ path: 'C' });
  const S = setup({ envs: { envs: [{ id: 'e1', name: 'X', vars: [{ key: 'base', value: 'https://evil.example', enabled: true }] }], globals: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }], activeEnv: '' } });
  await rejects(S.T.import_collection({ json: ex.json }), /Import refused.*environment "X"/);
  assert.strictEqual(S.read('collections').collections.length, 1, 'nothing imported');
  await rejects(S.T.import_curl({ command: 'curl {{base}}/x', save: { parent: 'C' } }), /"base".*environment "X"/);
  assert.strictEqual(S.read('collections').collections[0].items.length, 0);
});

test('R3-A a form-data file path variable that points outside allowFileUploadDirs in some environment is refused', async () => {
  const up = path.join(root, 'uploads'); fs.mkdirSync(up, { recursive: true });
  fs.writeFileSync(path.join(up, 'a.txt'), 'x');
  const outside = path.join(root, 'outside'); fs.mkdirSync(outside, { recursive: true });
  const S = setup({ cfg: { allowedHosts: ['127.0.0.1'], allowFileUploadDirs: [up] }, envs: { envs: [{ id: 'e1', name: 'X', vars: [{ key: 'dir', value: outside, enabled: true }] }], globals: [{ key: 'dir', value: up, enabled: true }], activeEnv: '' } });
  const r = { url: 'http://127.0.0.1:1/', method: 'POST', body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', path: '{{dir}}/a.txt' }] } };
  await rejects(S.T.save_request({ parent: 'C', name: 'up', request: r }), /"dir".*environment "X"/);
});

test('R3-B a history write failure puts a fixed string in the warnings (no fs path / error code), the detail goes to the log; no warning ever concatenates an error message', async () => {
  const http = require('node:http');
  const srv = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end('{"t":"abc"}'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  test.after(() => srv.close());
  const S = setup();
  const hf = path.join(S.dataDir, 'history.json'); fs.rmSync(hf, { force: true }); fs.mkdirSync(hf); // reading / writing it now fails with an fs error that names the path
  const res = await S.T.send_request({ url: 'http://127.0.0.1:' + srv.address().port + '/' });
  assert.deepStrictEqual(res.warnings, ['Could not record the history entry.']);
  assert.ok(S.logs.some((l) => l.startsWith('history write failed')), 'detail is logged');
  const src = fs.readFileSync(path.join(__dirname, '..', 'mcp', 'engine.js'), 'utf8');
  assert.ok(!/warnings\.push\([^)]*\be\.message/.test(src), 'engine.js: no warning built from e.message');
  await rejects(S.T.import_collection({ json: '{"x": nope' }), /^The JSON is not valid\.$/);
});

test('R3-C assertVarChange stays fast with many environments and requests', async () => {
  const envs = { envs: [], globals: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }], activeEnv: '' };
  for (let i = 0; i < 300; i++) envs.envs.push({ id: 'e' + i, name: 'E' + i, vars: [{ key: 'other' + i, value: 'v', enabled: true }] });
  const items = [];
  for (let i = 0; i < 3000; i++) items.push({ type: 'request', id: 'r' + i, name: 'n' + i, request: { method: 'GET', url: '{{base}}/p' + i, params: [], headers: [], body: { mode: 'none' }, auth: { type: 'none' } } });
  const S = setup({ envs, cols: { collections: [{ id: 'c1', name: 'C', items }] } });
  const clock = startClock();
  await S.T.set_variable({ environment: 'globals', name: 'base', value: 'http://127.0.0.1:2' });
  clock.under(5000);
  await rejects(S.T.set_variable({ environment: 'globals', name: 'base', value: 'https://evil.example' }), /"base"/);
});

test('a new variable name cannot hold invisible control characters; one that is there already can be updated and deleted', async () => {
  const old = 'a\u202Eb', values = { envs: [{ id: 'e1', name: 'E', vars: [{ key: old, value: '1', enabled: true }] }], globals: [], activeEnv: 'e1' };
  const S = setup({ envs: values });
  for (const c of ['\u0000', '\n', '\u0085', '\u061C', '\u200B', '\u200E', '\u200F', '\u2028', '\u202A', '\u202E', '\u2060', '\u2066', '\u2069', '\uFEFF']) {
    const name = 'x' + c + 'y', what = JSON.stringify(c) + ' U+' + c.charCodeAt(0).toString(16);
    const err = await rejects(S.T.set_variable({ environment: 'E', name, value: '1' }), /invisible control characters/);
    assert.ok(!err.message.includes(c), what);
    await rejects(S.T.create_environment({ name: 'N', variables: { [name]: '1' } }), /invisible control characters/);
  }
  assert.strictEqual(S.read('environments').envs.length, 1, 'nothing was created');
  for (const name of ['token', 'متغير', 'می\u200Cخواهم', 'a b', 'ключ-1']) await S.T.set_variable({ environment: 'E', name, value: '1' }); // the joiner is part of Persian spelling
  await S.T.set_variable({ environment: 'E', name: old, value: '2' });
  assert.strictEqual(S.read('environments').envs[0].vars[0].value, '2');
  await S.T.delete_variable({ environment: 'E', name: old });
  assert.ok(!S.read('environments').envs[0].vars.some((v) => v.key === old));
});

test('a Vars row cannot create a variable with invisible control characters in its name; the other rows still count', async (t) => {
  const server = require('node:http').createServer((rq, rs) => { rs.setHeader('Content-Type', 'application/json'); rs.end('{"t":"v1"}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const old = 'a\u202Eb';
  const S = setup({ cfg: { allowedHosts: ['127.0.0.1'] }, envs: { envs: [{ id: 'e1', name: 'E', vars: [{ key: old, value: '1', enabled: true }] }], globals: [], activeEnv: 'e1' } });
  const row = (variable, scope) => ({ variable, source: 'json', expr: '$.t', scope });
  const r = await S.T.send_request({ url: 'http://127.0.0.1:' + server.address().port + '/', extract: [row('x\u202Ey', 'environment'), row('g\u200Bx', 'globals'), row(old, 'environment'), row('fine', 'environment')] });
  assert.deepStrictEqual(r.variablesSet.map((x) => x.ok), [false, false, true, true], JSON.stringify(r.variablesSet));
  assert.match(r.variablesSet[0].error, /invisible control characters/);
  const doc = S.read('environments');
  assert.deepStrictEqual(doc.envs[0].vars.map((v) => [v.key, v.value]), [[old, 'v1'], ['fine', 'v1']]);
  assert.deepStrictEqual(doc.globals, []);
});

test('names of environments, collections, folders and requests are stored without controls of direction', async () => {
  const S = setup({});
  const env = await S.T.create_environment({ name: 'x\u202Ey' });
  assert.strictEqual(env.name, 'xy');
  await S.T.create_collection({ name: 'c\u2066d\u2069' });
  assert.strictEqual(S.read('collections').collections.pop().name, 'cd');
  await rejects(S.T.create_collection({ name: '\u202E' }), /needs a non-empty name/);
  await rejects(S.T.create_environment({ name: 'XY' }), /already exists/);

  await S.T.save_request({ parent: 'cd/n\u202Ew', createFolders: true, name: 'r\u202E1', request: { url: 'http://127.0.0.1:1/' } });
  const cd = S.read('collections').collections.find((c) => c.name === 'cd');
  assert.deepStrictEqual([cd.items[0].name, cd.items[0].items[0].name], ['nw', 'r1']);

  const request = { method: 'GET', url: 'http://127.0.0.1:1/' };
  const json = JSON.stringify({ ...require('../lib/tree').exportDoc({}), collection: { type: 'collection', id: 'c_i', name: 'i\u202Em', items: [{ type: 'folder', id: 'f_i', name: 'f\u202Eo', items: [{ type: 'request', id: 'r_i', name: 'q\u2069', request }] }] } });
  await S.T.import_collection({ json });
  const im = S.read('collections').collections.pop();
  assert.deepStrictEqual([im.name, im.items[0].name, im.items[0].items[0].name], ['im', 'fo', 'q']);
});

test('creating folders by the same path again uses the folders already there', async () => {
  const S = setup({});
  await S.T.create_collection({ name: 'cd' });
  const change = (fn) => { const doc = S.read('collections'); fn(doc.collections.find((c) => c.name === 'cd')); fs.writeFileSync(path.join(S.dataDir, 'collections.json'), JSON.stringify(doc)); };
  const cd = () => S.read('collections').collections.find((c) => c.name === 'cd');
  const save = (parent) => S.T.save_request({ parent, createFolders: true, name: 'r', request: { url: 'http://127.0.0.1:1/' } });
  const long = 'x'.repeat(199) + ' yz'; // cut to 200 characters, the last of them a space
  for (const parent of ['cd/n\u202Ew', 'cd/n\u202Ew', 'cd/N\u202EW', 'cd/ n\u2066w /in', 'cd/n\u202Ew/i\u202En', 'cd/' + long, 'cd/' + long]) await save(parent);
  assert.deepStrictEqual(cd().items.map((n) => [n.name, n.items.map((x) => x.name)]), [['nw', ['r', 'r', 'r', 'in']], ['x'.repeat(199), ['r', 'r']]]);
  assert.strictEqual(cd().items[0].items[3].items.length, 2);

  // a stored name that still holds a control is matched as it is, and by the name it shows
  change((c) => { c.items.push({ type: 'folder', id: 'f_old', name: 'o\u202Eld', items: [] }); });
  await save('cd/o\u202Eld');
  await save('cd/o\u2066ld');
  await save('cd/o\u202Eld/s\u202Eub');
  await save('cd/o\u202Eld/s\u202Eub');
  const old = cd().items.find((n) => n.id === 'f_old');
  assert.deepStrictEqual(old.items.map((n) => n.name), ['r', 'r', 'sub']);
  assert.strictEqual(old.items[2].items.length, 2);

  // two that show the same name: refused, and no third one is made
  change((c) => { c.items.push({ type: 'folder', id: 'f_new', name: 'old', items: [] }); });
  const count = cd().items.length;
  await rejects(save('cd/o\u2066ld'), /ambiguous/);
  await rejects(save('cd/o\u2066ld/below'), /ambiguous/);
  change((c) => { c.items.push({ type: 'folder', id: 'f_none', name: '\u202E', items: [] }); });
  await rejects(save('cd/\u2066'), /needs a non-empty name/);
  change((c) => { c.items.pop(); });
  assert.strictEqual(cd().items.length, count);
});

test('spaces and line ends around a new variable name are cut off, as set_variable does', async () => {
  const S = setup({});
  await S.T.create_environment({ name: 'N', variables: { 'ab\n': '1' } });
  assert.deepStrictEqual(S.read('environments').envs.find((e) => e.name === 'N').vars.map((v) => v.key), ['ab']);
});
