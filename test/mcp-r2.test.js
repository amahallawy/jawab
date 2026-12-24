/*
 * Regression tests for the second security review of the MCP server (findings H1, M1-M3, L1-L5 and the cheap hardening items).
 * Most run the engine in-process on temp dirs (fast); L2 / L3 also go through the real stdio server. Never touches %APPDATA%.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEngine } = require('../mcp/engine');
const M = require('../lib/mask');
const MK = require('../lib/mcpmarks');
const { createStore } = require('../lib/store');

const MASK = M.MASK;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apitester-r2-'));
const servers = [];
test.after(() => { servers.forEach((s) => s.close()); fs.rmSync(root, { recursive: true, force: true }); });

function startHttp(handler) {
  return new Promise((r) => { const s = http.createServer(handler); servers.push(s); s.listen(0, '127.0.0.1', () => r({ port: s.address().port })); });
}

/** Engine on a fresh temp dir. envs / cols / cfg are the initial documents; hist = history entries. */
function setup({ envs, cols, hist, cfg } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'e-'));
  const dataDir = path.join(dir, 'data'), configPath = path.join(dir, 'cfg.json');
  assert.ok(dataDir.startsWith(os.tmpdir()), 'temp dirs only');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'environments.json'), JSON.stringify(envs || { envs: [], globals: [], activeEnv: '' }));
  fs.writeFileSync(path.join(dataDir, 'collections.json'), JSON.stringify(cols || { collections: [] }));
  if (hist) fs.writeFileSync(path.join(dataDir, 'history.json'), JSON.stringify({ entries: hist }));
  fs.writeFileSync(configPath, JSON.stringify(cfg || { allowedHosts: ['127.0.0.1'] }));
  const logs = [];
  const E = createEngine({ dataDir, configPath, log: (m) => logs.push(m) });
  return { dir, dataDir, configPath, logs, T: E.tools, read: (n) => JSON.parse(fs.readFileSync(path.join(dataDir, n + '.json'), 'utf8')) };
}
const req = (url, extra) => ({ method: 'GET', url, params: [], headers: [], body: { mode: 'none' }, auth: { type: 'none' }, ...extra });
const colsOf = (...nodes) => ({ collections: [{ id: 'c1', name: 'C', items: nodes.map((n, i) => ({ type: 'request', id: 'r' + (i + 1), name: n.name, request: n.request })) }] });
const rejects = async (p, re, label) => { let err; try { await p; } catch (e) { err = e; } assert.ok(err, 'should have been refused' + (label ? ': ' + label : '')); assert.strictEqual(err.name, 'ToolError', String(err && err.stack)); if (re) assert.match(err.message, re); return err; };
const varRow = (doc, env, key) => (env === 'globals' ? doc.globals : doc.envs.find((e) => e.name === env).vars).filter((r) => r.key === key).pop();

/* ------------------------------------------------------------------ H1 */

const ENVS = (P) => ({ envs: [
  { id: 'e1', name: 'Prod', vars: [{ key: 'base', value: 'http://127.0.0.1:' + P, enabled: true }, { key: 'api_token', value: 'SECRETtoken123', enabled: true }, { key: 'plain', value: 'one', enabled: true }] },
  { id: 'e2', name: 'Other', vars: [{ key: 'base', value: 'http://127.0.0.1:' + P + '/o', enabled: true }] },
], globals: [{ key: 'gbase', value: 'http://127.0.0.1:' + P, enabled: true }], activeEnv: 'e1' });
const USERS = { name: 'users', request: req('{{base}}/users', { auth: { type: 'bearer', token: '{{api_token}}' } }) };

test('R2-H1 set_variable: re-pointing {{base}} of a saved request to a host that is not allowed is refused; nothing is written; the message names variable + request, never the value', async () => {
  const S = setup({ envs: ENVS(1), cols: colsOf(USERS) });
  const before = fs.readFileSync(path.join(S.dataDir, 'environments.json'), 'utf8');
  const err = await rejects(S.T.set_variable({ environment: 'Prod', name: 'base', value: 'https://evil-host.example/' }), /"base".*saved request "users"/);
  assert.ok(!/evil-host/.test(err.message), 'the new value is not echoed');
  assert.strictEqual(fs.readFileSync(path.join(S.dataDir, 'environments.json'), 'utf8'), before, 'environments.json untouched');
  // globals alone (no environment) is an evaluation context too: a global `base` would resolve the request off-list there
  await rejects(S.T.set_variable({ environment: 'globals', name: 'base', value: 'https://evil-host.example/', secret: true }), /"base"/);
  // a harmless change is fine
  await S.T.set_variable({ environment: 'Prod', name: 'plain', value: 'three' });
  assert.strictEqual(varRow(S.read('environments'), 'Prod', 'plain').value, 'three');
});

test('R2-H1 an unrelated variable change is not blocked, an already-off-list unchanged target is not blocked, a target moving between allowed hosts is fine', async () => {
  const S = setup({
    envs: { envs: [{ id: 'e1', name: 'Prod', vars: [{ key: 'base', value: 'https://prod.example', enabled: true }] }], globals: [], activeEnv: 'e1' },
    cols: colsOf({ name: 'users', request: req('{{base}}/users') }), cfg: { allowedHosts: ['127.0.0.1'] },
  });
  await S.T.set_variable({ environment: 'Prod', name: 'other', value: 'x' }); // not used in a target
  await S.T.set_variable({ environment: 'Prod', name: 'base', value: 'https://prod.example/v2' }); // off-list, same scheme / host / port as before
  await rejects(S.T.set_variable({ environment: 'Prod', name: 'base', value: 'https://prod2.example' }), /"base"/); // a different off-list host is a new target
  await rejects(S.T.set_variable({ environment: 'Prod', name: 'base', value: 'http://prod.example' }), /"base"/); // scheme change: a new target, and the host is not allowed
  await S.T.set_variable({ environment: 'Prod', name: 'base', value: 'http://127.0.0.1:9' }); // moving INTO the allow-list is fine
});

test('R2-H1 delete_variable: removing an environment variable that lets a global show through to an off-list host is refused', async () => {
  const S = setup({
    envs: { envs: [{ id: 'e1', name: 'Prod', vars: [{ key: 'base', value: 'http://127.0.0.1:9', enabled: true }] }], globals: [{ key: 'base', value: 'https://off-list.example', enabled: true }], activeEnv: 'e1' },
    cols: colsOf({ name: 'users', request: req('{{base}}/users') }),
  });
  await rejects(S.T.delete_variable({ environment: 'Prod', name: 'base' }), /"base".*"users"/);
  assert.strictEqual(S.read('environments').envs[0].vars.length, 1);
});

test('R2-H1 create_environment: a new environment whose variable resolves a saved request to an off-list host is refused; a harmless one is created and its rows are marked', async () => {
  const S = setup({ envs: ENVS(1), cols: colsOf(USERS) });
  await rejects(S.T.create_environment({ name: 'X', variables: [{ key: 'base', value: 'https://evil2.example', secret: false }] }), /"base".*"users"/);
  assert.strictEqual(S.read('environments').envs.length, 2);
  await S.T.create_environment({ name: 'Fine', variables: { base: 'http://127.0.0.1:5', other: 'v' } });
  const row = varRow(S.read('environments'), 'Fine', 'other');
  assert.strictEqual(row.modifiedBy, 'mcp'); assert.strictEqual(typeof row.modifiedAt, 'number'); assert.ok(!('previousValue' in row), 'a new row has no previous value');
});

test('R2-H1 set_active_environment: switching to an environment that resolves a saved request off the allow-list is refused (also: no environment = globals only)', async () => {
  const envs = { envs: [
    { id: 'e1', name: 'Good', vars: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }] },
    { id: 'e2', name: 'Bad', vars: [{ key: 'base', value: 'https://bad.example', enabled: true }] },
  ], globals: [{ key: 'base', value: 'https://bad-global.example', enabled: true }], activeEnv: 'e1' }; // Bad existed before (the user's own); switching to it is the re-pointing
  const S = setup({ envs, cols: colsOf({ name: 'users', request: req('{{base}}/users') }) });
  await rejects(S.T.set_active_environment({ environment: 'Bad' }), /"base".*"users"/);
  await rejects(S.T.set_active_environment({ environment: 'none' }), /"base".*"users"/); // globals alone point off-list
  assert.strictEqual(S.read('environments').activeEnv, 'e1');
  // an environment that resolves to an allowed host can be activated
  const ok = setup({ envs: { envs: [{ id: 'e1', name: 'A', vars: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }] }, { id: 'e2', name: 'B', vars: [{ key: 'base', value: 'http://127.0.0.1:2', enabled: true }] }], globals: [], activeEnv: 'e1' }, cols: colsOf({ name: 'users', request: req('{{base}}/users') }) });
  assert.deepStrictEqual(await ok.T.set_active_environment({ environment: 'B' }), { activeEnvironment: 'B' });
});

test('R2-H1 OAuth2 token URL and form-data file paths are guarded like the URL', async () => {
  const up = path.join(root, 'uploads'); fs.mkdirSync(up, { recursive: true }); fs.writeFileSync(path.join(up, 'a.txt'), 'x');
  const outsideDir = path.join(root, 'outside'); fs.mkdirSync(outsideDir, { recursive: true }); fs.writeFileSync(path.join(outsideDir, 'b.txt'), 'x');
  const S = setup({
    envs: { envs: [{ id: 'e1', name: 'E', vars: [{ key: 'auth_host', value: 'http://127.0.0.1:1', enabled: true }, { key: 'dir', value: up, enabled: true }] }], globals: [], activeEnv: 'e1' },
    cols: colsOf({ name: 'tok', request: req('http://127.0.0.1:1/', { auth: { type: 'oauth2', tokenUrl: '{{auth_host}}/token', clientId: 'c' } }) },
      { name: 'upl', request: req('http://127.0.0.1:1/', { method: 'POST', body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', path: '{{dir}}\\a.txt', value: '', enabled: true }] } }) }),
    cfg: { allowedHosts: ['127.0.0.1'], allowFileUploadDirs: [up] },
  });
  await rejects(S.T.set_variable({ environment: 'E', name: 'auth_host', value: 'https://tokens.evil.example' }), /"auth_host".*OAuth2 token URL/);
  await rejects(S.T.set_variable({ environment: 'E', name: 'dir', value: outsideDir }), /"dir".*allowFileUploadDirs/);
  await S.T.set_variable({ environment: 'E', name: 'dir', value: up }); // unchanged path: fine
  await S.T.set_variable({ environment: 'E', name: 'auth_host', value: 'http://127.0.0.1:2' });
});

test('R2-H1 history entries sent by MCP count as targets (a human-made entry does not); extraction writes are refused per variable and the rest of the response is still returned', async () => {
  const hit = await startHttp((rq, rs) => { rs.setHeader('content-type', 'application/json'); rs.end('{"u":"http://evil.example:9/","n":"fine","body":"hello"}'); });
  const P = hit.port;
  const S = setup({
    envs: { envs: [{ id: 'e1', name: 'Prod', vars: [{ key: 'base', value: 'http://127.0.0.1:' + P, enabled: true }, { key: 'hbase', value: 'http://127.0.0.1:' + P, enabled: true }, { key: 'plainhist', value: 'http://127.0.0.1:' + P, enabled: true }] }], globals: [], activeEnv: 'e1' },
    cols: colsOf({ name: 'users', request: req('{{base}}/users') }),
    hist: [{ id: 'h1', ts: Date.now(), source: 'mcp', request: req('{{hbase}}/x'), status: 200, timeMs: 1, sizeBytes: 1 }, { id: 'h2', ts: Date.now() - 5, request: req('{{plainhist}}/x'), status: 200, timeMs: 1, sizeBytes: 1 }],
  });
  await rejects(S.T.set_variable({ environment: 'Prod', name: 'hbase', value: 'https://evil.example' }), /"hbase".*MCP history entry/);
  await S.T.set_variable({ environment: 'Prod', name: 'plainhist', value: 'https://evil.example' }); // an entry the user made in the app is the user's own
  const r = await S.T.send_request({ url: 'http://127.0.0.1:' + P + '/x', extract: [
    { variable: 'base', source: 'json', expr: '$.u', scope: 'environment' }, { variable: 'note', source: 'json', expr: '$.n', scope: 'environment' }] });
  assert.match(r.body, /hello/, 'the response is still returned');
  const byName = Object.fromEntries(r.variablesSet.map((v) => [v.variable, v]));
  assert.strictEqual(byName.base.ok, false);
  assert.match(byName.base.error, /would redirect saved request "users" to a non-allowed host/);
  assert.strictEqual(byName.note.ok, true);
  const env = S.read('environments');
  assert.strictEqual(varRow(env, 'Prod', 'base').value, 'http://127.0.0.1:' + P, 'the refused write left the variable alone');
  const note = varRow(env, 'Prod', 'note');
  assert.strictEqual(note.value, 'fine'); assert.strictEqual(note.modifiedBy, 'mcp'); // extraction writes are marked
  assert.ok(S.logs.some((l) => /extraction refused/.test(l)));
});

test('R2-H1 variable marks: modifiedBy / modifiedAt on every MCP write, previousValue only for non-secret rows and only from before the first unreviewed change', async () => {
  const S = setup({ envs: { envs: [{ id: 'e1', name: 'E', vars: [{ key: 'plain', value: 'v0', enabled: true, secret: false }, { key: 'api_token', value: 'S3CRET-0', enabled: true }] }], globals: [], activeEnv: 'e1' } });
  await S.T.set_variable({ environment: 'E', name: 'plain', value: 'v1', secret: false });
  await S.T.set_variable({ environment: 'E', name: 'plain', value: 'v2', secret: false });
  await S.T.set_variable({ environment: 'E', name: 'api_token', value: 'S3CRET-1' });
  await S.T.set_variable({ environment: 'globals', name: 'g1', value: 'x', secret: false });
  const env = S.read('environments');
  const plain = varRow(env, 'E', 'plain'), tok = varRow(env, 'E', 'api_token');
  assert.strictEqual(plain.modifiedBy, 'mcp'); assert.strictEqual(plain.previousValue, 'v0', 'the value before the first unreviewed change is kept');
  assert.strictEqual(tok.modifiedBy, 'mcp'); assert.ok(!('previousValue' in tok), 'a secret row never keeps the previous value');
  assert.ok(!JSON.stringify(tok).includes('S3CRET-0'));
  assert.strictEqual(varRow(env, 'globals', 'g1').modifiedBy, 'mcp');
  // the agent never sees the marks
  const list = await S.T.list_environments();
  assert.ok(!JSON.stringify(list).includes('modifiedBy') && !JSON.stringify(list).includes('previousValue'));
});

test('R2-H1 a few thousand saved requests: an unrelated change skips the guard, a related one stays fast', async () => {
  const items = [];
  for (let i = 0; i < 4000; i++) items.push({ name: 'r' + i, request: req('{{base' + (i % 50) + '}}/path/' + i, { headers: [{ key: 'X-A', value: 'v' + i, enabled: true }] }) });
  const vars = [{ key: 'unrelated', value: '1', enabled: true }];
  for (let k = 0; k < 50; k++) vars.push({ key: 'base' + k, value: 'http://127.0.0.1:' + (1000 + k), enabled: true });
  const S = setup({ envs: { envs: [{ id: 'e1', name: 'E', vars }], globals: [], activeEnv: 'e1' }, cols: colsOf(...items) });
  let t0 = Date.now();
  await S.T.set_variable({ environment: 'E', name: 'unrelated', value: '2' });
  const tUnrelated = Date.now() - t0;
  t0 = Date.now();
  await rejects(S.T.set_variable({ environment: 'E', name: 'base7', value: 'https://evil.example' }), /"base7"/);
  const tRelated = Date.now() - t0;
  assert.ok(tUnrelated < 3000 && tRelated < 3000, `slow: unrelated ${tUnrelated} ms, related ${tRelated} ms`);
});

test('R2-H1 the confirm gate helpers: origin key includes the scheme, legacy host-only marks still compare, marked variables are found in URL / token URL / file paths', () => {
  assert.strictEqual(MK.mcpOriginKey('https://Api.Example.com/x'), 'https://api.example.com:443');
  assert.strictEqual(MK.mcpOriginKey('api.example.com:8080/x'), 'http://api.example.com:8080');
  assert.notStrictEqual(MK.mcpOriginKey('https://h/x'), MK.mcpOriginKey('http://h/x'), 'a downgrade is another target');
  assert.strictEqual(MK.mcpOriginKey('http://{{unresolved}}/'), '');
  assert.ok(MK.mcpSameTarget('https://h:443', 'https://h:443'));
  assert.ok(!MK.mcpSameTarget('https://h:443', 'http://h:80'));
  assert.ok(MK.mcpSameTarget('h:8080', 'http://h:8080') && MK.mcpSameTarget('h', 'https://h:443'), 'marks written before the scheme was recorded compare on the host');
  const rowsG = [{ key: 'g', value: 'x', enabled: true, modifiedBy: 'mcp', modifiedAt: 5, previousValue: 'old' }];
  const rowsE = [{ key: 'e', value: 'y', enabled: true, modifiedBy: 'mcp', modifiedAt: 6, secret: true, previousValue: 'leak' }, { key: 'clean', value: 'z', enabled: true }];
  const used = MK.mcpMarkedVarsUsed({ url: '{{g}}/a', auth: { tokenUrl: '{{e}}/t' }, body: { formdata: [{ type: 'file', path: '{{clean}}/f' }] } }, rowsG, rowsE);
  assert.deepStrictEqual(used.map((u) => u.name), ['g', 'e']);
  assert.strictEqual(used[0].previousValue, 'old'); assert.ok(!('previousValue' in used[1]), 'a secret row never shows a previous value');
  const row = { key: 'k', value: '1', modifiedBy: 'mcp', modifiedAt: 1, previousValue: 'p' };
  MK.mcpClearVarMark(row); assert.deepStrictEqual(row, { key: 'k', value: '1' });
});

/* ------------------------------------------------------------------ M1 */

test('R2-M1 list_history filter works on the masked entry only: a guessed secret is not confirmed by a match', async () => {
  const hit = await startHttp((rq, rs) => rs.end('ok'));
  const S = setup({});
  await S.T.send_request({ url: `http://127.0.0.1:${hit.port}/h?api_key=ZZsecretKEY99&q=visible` });
  assert.strictEqual((await S.T.list_history({ filter: 'api_key=ZZs' })).returned, 0, 'a prefix of the secret matches nothing');
  assert.strictEqual((await S.T.list_history({ filter: 'ZZsecretKEY99' })).returned, 0);
  assert.strictEqual((await S.T.list_history({ filter: 'q=visible' })).returned, 1, 'what the agent can see still filters');
  const shown = (await S.T.list_history({ filter: 'api_key=' + MASK })).entries[0].url;
  assert.ok(shown.includes('api_key=' + MASK) && !shown.includes('ZZsecret'));
});

/* ------------------------------------------------------------------ M2 */

test('R2-M2 auth.tokenUrl is masked everywhere the agent sees a request, and get -> save round-trips byte-identical', async () => {
  const stored = 'http://127.0.0.1:1/token?client_secret=LEAKME123&x=1#access_token=FRAGSECRET';
  const S = setup({ cols: colsOf({ name: 'oa', request: req('http://127.0.0.1:1/', { auth: { type: 'oauth2', tokenUrl: stored, clientId: 'cid', clientSecret: 'cs' } }) }) });
  const g = await S.T.get_request({ id: 'r1' });
  assert.strictEqual(g.request.auth.tokenUrl, `http://127.0.0.1:1/token?client_secret=${MASK}&x=1#access_token=${MASK}`);
  for (const text of [JSON.stringify(g), (await S.T.export_collection({ id: 'c1' })).json, JSON.stringify(await S.T.list_collections()), JSON.stringify(await S.T.list_history({ includeRequest: true }))]) {
    assert.ok(!text.includes('LEAKME123') && !text.includes('FRAGSECRET'));
  }
  const before = fs.readFileSync(path.join(S.dataDir, 'collections.json'), 'utf8');
  await S.T.save_request({ id: 'r1', request: g.request });
  const after = S.read('collections').collections[0].items[0].request;
  assert.strictEqual(after.auth.tokenUrl, stored, 'the stored token URL is restored byte for byte');
  assert.strictEqual(JSON.stringify(JSON.parse(before).collections[0].items[0].request.auth), JSON.stringify({ type: 'oauth2', tokenUrl: stored, clientId: 'cid', clientSecret: 'cs' }));
  assert.strictEqual(after.auth.clientSecret, 'cs'); assert.strictEqual(after.auth.clientId, 'cid');
  // a mask with nothing stored there is refused (strict) / empty (import)
  await rejects(S.T.save_request({ parent: 'C', request: { url: 'http://127.0.0.1:1/', auth: { type: 'oauth2', tokenUrl: `http://127.0.0.1:1/t?client_secret=${MASK}` } } }), /client_secret/);
  const mk = M.maskRequest({ auth: { type: 'oauth2', tokenUrl: stored } });
  assert.strictEqual(M.unmaskRequest(mk, { auth: { tokenUrl: stored } }).auth.tokenUrl, stored);
});

/* ------------------------------------------------------------------ M3 */

test('R2-M3 every renderer path that sends goes through Editor.mcpGate (source scan of ui/*.js; the running app is checked by the smoke run)', () => {
  const dir = path.join(__dirname, '..', 'ui');
  const sends = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    // cut the file into top-level-ish functions: each function that calls window.api.sendRequest must call Editor.mcpGate before it (or be a helper only reached after a gate: fetchOAuthToken)
    const idx = [...text.matchAll(/window\.api\.sendRequest\(/g)].map((m) => m.index);
    for (const i of idx) {
      const fnStart = Math.max(text.lastIndexOf('\n  function ', i), text.lastIndexOf('\nfunction ', i));
      sends.push({ file: f, body: text.slice(fnStart, i), whole: text });
    }
  }
  assert.ok(sends.length >= 3, 'send sites found: ' + sends.map((s) => s.file));
  const files = new Set(sends.map((s) => s.file));
  for (const f of files) assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /Editor\.mcpGate\(/, f + ' sends but never asks the gate');
  const gql = sends.find((s) => s.file === 'graphql-panel.js');
  assert.match(gql.body, /Editor\.mcpGate\(spec\.url, 'url', 'mcp\.schemaAnyway'/, 'Fetch schema asks before sending');
  const app = sends.find((s) => s.file === 'app.js');
  assert.match(app.body, /Editor\.mcpGate\(/);
  assert.doesNotMatch(app.body, /onSend\(true\)/, 'the confirm click must not skip the gate (R2-L4)');
});

/* ------------------------------------------------------------------ L1 */

test('R2-L1 a byte-truncated response never ends in the start of a secret (every prefix length), with a truncatedNote; maxResponseChars cuts stay scrubbed', async () => {
  const hit = await startHttp((rq, rs) => { const ch = []; rq.on('data', (c) => ch.push(c)); rq.on('end', () => { rs.setHeader('content-type', 'text/plain'); rs.end(Buffer.concat(ch)); }); });
  const SECRET = 'SECRETtoken123XYZ';
  const S = setup({ envs: { envs: [{ id: 'e1', name: 'E', vars: [{ key: 'api_token', value: SECRET, enabled: true }] }], globals: [], activeEnv: 'e1' }, cfg: { allowedHosts: ['127.0.0.1'], maxResponseBytes: 1024, maxResponseChars: 1000000 } });
  for (let visible = 1; visible < SECRET.length; visible++) { // visible = how many characters of the secret fit before the byte cap
    const r = await S.T.send_request({ url: `http://127.0.0.1:${hit.port}/`, method: 'POST', body: 'A'.repeat(1024 - visible) + '{{api_token}}' });
    assert.strictEqual(r.truncated, true);
    for (let k = 1; k <= SECRET.length; k++) assert.ok(!r.body.endsWith(SECRET.slice(0, k)), `visible=${visible}: body ends in the first ${k} characters of the secret`);
    assert.match(r.truncatedNote, /withheld/);
  }
  // not byte-truncated: no characters withheld
  const full = await S.T.send_request({ url: `http://127.0.0.1:${hit.port}/`, method: 'POST', body: 'short {{api_token}} end' });
  assert.strictEqual(full.body, `short ${MASK} end`); assert.ok(!('truncatedNote' in full));
  // maxResponseChars: scrub first, cut after - the cut can never expose half a secret
  const S2 = setup({ envs: { envs: [{ id: 'e1', name: 'E', vars: [{ key: 'api_token', value: SECRET, enabled: true }] }], globals: [], activeEnv: 'e1' }, cfg: { allowedHosts: ['127.0.0.1'], maxResponseChars: 100 } });
  for (let pad = 90; pad < 100; pad++) {
    const r = await S2.T.send_request({ url: `http://127.0.0.1:${hit.port}/`, method: 'POST', body: 'A'.repeat(pad) + '{{api_token}}' });
    assert.ok(!r.body.includes('SECRET') && !r.body.includes('token123'), 'pad ' + pad);
  }
});

/* ------------------------------------------------------------------ L2 */

test('R2-L2 saveToHistory is gone: every send that reached a server is recorded; a redirect hop refused after the first request is recorded too', async () => {
  const hit = await startHttp((rq, rs) => {
    if (rq.url.startsWith('/redir')) { rs.statusCode = 302; rs.setHeader('location', 'http://evil.example:9/x'); return rs.end(); }
    rs.end('ok');
  });
  const S = setup({});
  await S.T.send_request({ url: `http://127.0.0.1:${hit.port}/a`, saveToHistory: false });
  assert.strictEqual(S.read('history').entries.length, 1, 'the argument is ignored');
  await rejects(S.T.send_request({ url: 'http://evil.example:9/' }), /allow-list/);
  assert.strictEqual(S.read('history').entries.length, 1, 'a first-hop refusal sent nothing and records nothing');
  await rejects(S.T.send_request({ url: `http://127.0.0.1:${hit.port}/redir` }), /allow-list/);
  const h = S.read('history').entries;
  assert.strictEqual(h.length, 2, 'the first request of the redirect chain was sent and is recorded');
  assert.strictEqual(h[0].source, 'mcp'); assert.strictEqual(h[0].status, null); assert.strictEqual(h[0].errorCode, 'HOST_NOT_ALLOWED');
  const src = fs.readFileSync(path.join(__dirname, '..', 'mcp', 'server.mjs'), 'utf8');
  assert.ok(!/saveToHistory/.test(src), 'the parameter is not offered any more');
});

/* ------------------------------------------------------------------ L3 */

test('R2-L3 a broken config is reported with the shown path and no file content; other exceptions are a generic message (details on stderr only)', async () => {
  const appdata = fs.mkdtempSync(path.join(root, 'appdata-'));
  const old = process.env.APPDATA;
  process.env.APPDATA = appdata;
  try {
    const cfg = path.join(appdata, 'api-tester', 'mcp-config.json');
    fs.mkdirSync(path.dirname(cfg), { recursive: true });
    fs.writeFileSync(cfg, '{"allowedHosts": ["MARKER-FILE-CONTENT-77", }');
    const dataDir = path.join(appdata, 'data'); fs.mkdirSync(dataDir);
    const logs = [];
    const E = createEngine({ dataDir, configPath: cfg, log: (m) => logs.push(m) });
    const err = await rejects(E.tools.send_request({ url: 'http://127.0.0.1:1/' }), /MCP config/);
    assert.ok(err.message.includes('%APPDATA%\\api-tester\\mcp-config.json'), err.message);
    assert.ok(!err.message.includes(appdata) && !err.message.includes('MARKER-FILE-CONTENT'), 'neither the profile path nor file content: ' + err.message);
    assert.ok(logs.some((l) => /config problem/.test(l)), 'the parser detail goes to the log');
    fs.writeFileSync(cfg, JSON.stringify({ allowedHosts: 'nope' }));
    assert.ok(!(await rejects(E.tools.send_request({ url: 'http://127.0.0.1:1/' }), /allowedHosts/)).message.includes(appdata));
  } finally { if (old === undefined) delete process.env.APPDATA; else process.env.APPDATA = old; }
});

test('R2-L3 the stdio server answers a non-ToolError exception with a generic text and logs the details to stderr', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const dir = fs.mkdtempSync(path.join(root, 'srv-')), dataDir = path.join(dir, 'data'), configPath = path.join(dir, 'cfg.json');
  fs.mkdirSync(path.join(dataDir, 'environments.json'), { recursive: true }); // a directory where the document should be: the store throws an fs error with the path in it
  fs.writeFileSync(configPath, JSON.stringify({ allowedHosts: ['127.0.0.1'] }));
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '..', 'mcp', 'server.mjs')], env: { APITESTER_DATA_DIR: dataDir, APITESTER_MCP_CONFIG: configPath }, stderr: 'pipe' });
  let err = ''; transport.stderr.on('data', (d) => { err += d; });
  const client = new Client({ name: 'r2', version: '1' });
  await client.connect(transport);
  try {
    const r = await client.callTool({ name: 'list_environments', arguments: {} });
    assert.ok(r.isError);
    const text = r.content[0].text;
    assert.match(text, /Internal error/);
    assert.ok(!text.includes(dir) && !/EISDIR|environments\.json/.test(text), 'no path / fs detail: ' + text);
    assert.match(err, /unexpected error/, 'the detail is on stderr');
  } finally { await client.close(); }
});

/* ------------------------------------------------------------------ L5 */

test('R2-L5 a mask INSIDE a value (not exactly the mask) is refused in every secret place on every write path; the exact mask still works', async () => {
  const S = setup({ cols: { collections: [{ id: 'c1', name: 'C', items: [] }] } });
  const base = 'http://127.0.0.1:1/';
  const bad = {
    'auth token': { url: base, auth: { type: 'bearer', token: 'Bearer ' + MASK } },
    'auth password': { url: base, auth: { type: 'basic', username: 'u', password: 'x' + MASK } },
    'oauth secret': { url: base, auth: { type: 'oauth2', clientSecret: MASK + 'x' } },
    'secret header': { url: base, headers: { Authorization: 'Bearer ' + MASK } },
    'secret header 2': { url: base, headers: { 'X-Api-Key': 'k-' + MASK } },
    'query param': { url: base + '?api_key=a' + MASK + 'b' },
    'fragment param': { url: base + '#access_token=a' + MASK },
    'params row': { url: base, params: [{ key: 'token', value: 'a' + MASK, enabled: false }] },
    'urlencoded': { url: base, method: 'POST', body: { urlencoded: [{ key: 'password', value: MASK + '1' }] } },
    'form-data': { url: base, method: 'POST', body: { formdata: [{ key: 'secret', value: '1' + MASK }] } },
    'json key': { url: base, method: 'POST', body: { json: { a: { password: 'x' + MASK } } } },
    'graphql vars': { url: base, method: 'POST', body: { graphql: { query: 'q', variables: { token: 'x' + MASK } } } },
    'token url': { url: base, auth: { type: 'oauth2', tokenUrl: base + 't?client_secret=a' + MASK } },
  };
  for (const [label, r] of Object.entries(bad)) await rejects(S.T.save_request({ parent: 'C', name: label, request: r }), /containing/, label);
  assert.strictEqual(S.read('collections').collections[0].items.length, 0, 'nothing stored literally');
  // other write paths
  await rejects(S.T.run_saved_request({ id: (await S.T.save_request({ parent: 'C', name: 'ok', request: { url: base } })).id, overrides: { headers: { Authorization: 'Bearer ' + MASK } } }), /containing/);
  const ex = { format: 'apitester-collection', version: 1, collection: { name: 'I', items: [{ type: 'request', name: 'a', request: { method: 'GET', url: base, headers: [{ key: 'Authorization', value: 'Bearer ' + MASK, enabled: true }] } }] } };
  await rejects(S.T.import_collection({ json: JSON.stringify(ex) }), /Import refused at "a".*containing/);
  await rejects(S.T.import_curl({ command: `curl -H "X-Api-Key: a${MASK}" ${base}`, save: { parent: 'C' } }), /containing/);
  await rejects(S.T.set_variable({ environment: 'globals', name: 'x', value: 'a' + MASK }), /containing/);
  await rejects(S.T.create_environment({ name: 'N', variables: { a: 'x' + MASK } }), /containing/);
  // the exact mask in a non-secret place or as a whole value is still accepted
  await S.T.save_request({ parent: 'C', name: 'plain', request: { url: base, headers: { 'X-Note': 'a' + MASK } } }); // not a secret place
  await S.T.save_request({ parent: 'C', name: 'whole', request: { url: base, auth: { type: 'bearer', token: MASK } } }); // empty when new, never the bullets
  assert.ok(!JSON.stringify(S.read('collections').collections[0].items.find((n) => n.name === 'whole').request).includes(MASK));
});

/* ------------------------------------------------------------------ cheap hardening */

test('R2-hardening scheme counts as a target change: https -> http on the same host is a new previousHost / is not exempt from the save-time check', async () => {
  const S = setup({ cols: colsOf({ name: 'a', request: req('http://127.0.0.1:1/x') }) });
  await S.T.save_request({ id: 'r1', request: { url: 'http://127.0.0.1:1/y' } });
  const n = S.read('collections').collections[0].items[0];
  assert.strictEqual(n.previousHost, 'http://127.0.0.1:1', 'scheme + host + port');
  // an off-list https request the user made: editing the path is allowed, downgrading the scheme is not
  const S2 = setup({ cols: colsOf({ name: 'p', request: req('https://prod.example/x') }) });
  await S2.T.save_request({ id: 'r1', request: { url: 'https://prod.example/y' } });
  await rejects(S2.T.save_request({ id: 'r1', request: { url: 'http://prod.example/y' } }), /not in the allow-list/);
});

test('R2-hardening maskUrl masks secret-named parameters in the #fragment, with a matching unmask', () => {
  const u = 'https://h/cb?state=1#access_token=ABCDEF&token_type=bearer&id_token=XYZ123';
  const m = M.maskUrl(u);
  assert.strictEqual(m, `https://h/cb?state=1#access_token=${MASK}&token_type=${MASK}&id_token=${MASK}`);
  assert.deepStrictEqual(M.collectSecretValues({ model: { url: u } }).sort(), ['ABCDEF', 'XYZ123', 'bearer'].sort());
  const back = M.unmaskRequest({ url: m, params: [] }, { url: u });
  assert.strictEqual(back.url, u);
  assert.strictEqual(M.maskUrl('https://h/#/route/1'), 'https://h/#/route/1', 'a fragment that is not name=value is left alone');
});

test('R2-hardening upload paths starting with \\\\ or // (UNC / WebDAV) are refused before any fs call', async () => {
  const up = path.join(root, 'uploads2'); fs.mkdirSync(up, { recursive: true });
  const hit = await startHttp((rq, rs) => rs.end('ok'));
  const S = setup({ cfg: { allowedHosts: ['127.0.0.1'], allowFileUploadDirs: [up] } });
  const logs = S.logs;
  for (const p of ['\\\\192.0.2.1\\share\\f.txt', '//192.0.2.1/share/f.txt', '\\\\?\\C:\\Windows\\win.ini', '\\\\192.0.2.1@8080\\share\\f.txt']) {
    const t0 = Date.now();
    await rejects(S.T.send_request({ url: `http://127.0.0.1:${hit.port}/`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: p }] } }), /File upload not permitted/);
    assert.ok(Date.now() - t0 < 2000, 'no network round trip for ' + p);
  }
  assert.ok(logs.length >= 4);
});

test('R2-hardening oauth2_fetch_token marks the request as changed by MCP (previous host kept)', async () => {
  const hit = await startHttp((rq, rs) => { rs.setHeader('content-type', 'application/json'); rs.end('{"access_token":"NEWTOKEN_abcdef","token_type":"bearer"}'); });
  const B = 'http://127.0.0.1:' + hit.port;
  const S = setup({ cols: colsOf({ name: 'oa', request: req(B + '/', { auth: { type: 'oauth2', tokenUrl: B + '/token', clientId: 'cid', clientSecret: 'cs' } }) }) });
  await S.T.oauth2_fetch_token({ id: 'r1' });
  const n = S.read('collections').collections[0].items[0];
  assert.strictEqual(n.modifiedBy, 'mcp'); assert.strictEqual(n.previousHost, B); assert.strictEqual(n.previousTokenHost, B);
  assert.strictEqual(n.request.auth.accessToken, 'NEWTOKEN_abcdef');
});

test('R2-hardening the secret-name heuristic also knows pw, pat, dsn, webhook, accesskey / access_key and dbpass (segment-aware for the short ones)', () => {
  for (const n of ['pw', 'db_pw', 'user-pw', 'pat', 'my.pat', 'dsn', 'sentry_dsn', 'webhook', 'slackWebhookUrl', 'accesskey', 'accessKey', 'access_key', 'AWS_ACCESS_KEY_ID', 'dbpass', 'DBPASS']) assert.ok(M.isSecretVarName(n), n + ' should be secret');
  for (const n of ['path', 'pattern', 'patient', 'dsnlike', 'pwd2x'.replace('pwd', 'xx'), 'keyboard', 'spawn', 'display']) assert.ok(!M.isSecretVarName(n), n + ' should not be secret');
  assert.strictEqual(M.maskRequest({ headers: [{ key: 'X-DSN', value: 'https://k@o.ingest/1', enabled: true }], url: 'http://h/?pat=abc&path=/x' }).url, `http://h/?pat=${MASK}&path=/x`);
});

/* a stdio-level smoke check that the guard is wired into the real server */
test('R2-H1 through the real stdio server: set_variable that re-points a saved request is an error result', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const dir = fs.mkdtempSync(path.join(root, 'srv2-')), dataDir = path.join(dir, 'data'), configPath = path.join(dir, 'cfg.json');
  fs.mkdirSync(dataDir, { recursive: true });
  const st = createStore(dataDir);
  await st.write('environments', { envs: [{ id: 'e1', name: 'E', vars: [{ key: 'base', value: 'http://127.0.0.1:1', enabled: true }] }], globals: [], activeEnv: 'e1' });
  await st.write('collections', colsOf({ name: 'users', request: req('{{base}}/users') }));
  fs.writeFileSync(configPath, JSON.stringify({ allowedHosts: ['127.0.0.1'] }));
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '..', 'mcp', 'server.mjs')], env: { APITESTER_DATA_DIR: dataDir, APITESTER_MCP_CONFIG: configPath }, stderr: 'pipe' });
  const client = new Client({ name: 'r2', version: '1' });
  await client.connect(transport);
  try {
    const r = await client.callTool({ name: 'set_variable', arguments: { environment: 'E', name: 'base', value: 'https://evil.example' } });
    assert.ok(r.isError); assert.match(r.content[0].text, /"base".*saved request "users"/); assert.ok(!r.content[0].text.includes('evil.example'));
    const ok = await client.callTool({ name: 'set_variable', arguments: { environment: 'E', name: 'base', value: 'http://127.0.0.1:2' } });
    assert.ok(!ok.isError);
  } finally { await client.close(); }
});
