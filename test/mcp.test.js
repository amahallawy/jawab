/* Integration test: the real MCP server over stdio, driven by the SDK client. Never touches %APPDATA%: every server gets temp dirs. */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../lib/store');

const SERVER = path.join(__dirname, '..', 'mcp', 'server.mjs');
const MASK = '\u2022\u2022\u2022\u2022';
const FIXTURE_SCHEMA = fs.readFileSync(path.join(__dirname, 'fixtures', 'introspection.json'), 'utf8');

let Client, StdioClientTransport;
let httpServer, port, base;
const hits = []; // what the local server received: {method, url, headers, body}
const hugeProbe = { sent: 0, closed: false };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apitester-mcp-test-'));
const uploads = path.join(root, 'uploads');
const outside = path.join(root, 'outside');
const running = [];

function startHttp() {
  httpServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      hits.push({ method: req.method, url: req.url, headers: req.headers, body });
      const json = (obj, extra) => { res.setHeader('content-type', 'application/json'); Object.entries(extra || {}).forEach(([k, v]) => res.setHeader(k, v)); res.end(JSON.stringify(obj)); };
      switch (u.pathname) {
        case '/echo': return json({ method: req.method, url: req.url, headers: req.headers, body: body.toString('utf8') });
        case '/login': return json({ token: 'tok-abcdef123', user: { id: 7 } }, { 'set-cookie': 'sid=cookie-secret-55; Path=/; HttpOnly', 'x-session-token': 'hdr-secret-66' });
        case '/redirect-in': res.statusCode = 302; res.setHeader('location', '/echo?via=redirect'); return res.end();
        case '/redirect-out': res.statusCode = 302; res.setHeader('location', `http://localhost:${port}/echo?escaped=1`); return res.end();
        case '/big': res.setHeader('content-type', 'text/plain'); return res.end('x'.repeat(5000));
        case '/binary': res.setHeader('content-type', 'application/octet-stream'); return res.end(Buffer.from([0, 255, 254, 1, 2, 128]));
        case '/upload': return json({ received: body.length, hasFileBytes: body.toString('latin1').includes('FILE-CONTENT-123') });
        case '/graphql': {
          let j;
          try { j = JSON.parse(body.toString('utf8')); } catch { j = {}; }
          res.setHeader('content-type', 'application/json');
          if (typeof j.query === 'string' && j.query.includes('__schema')) return res.end(FIXTURE_SCHEMA);
          const out = { data: { echo: { query: j.query, variables: j.variables === undefined ? null : j.variables, operationName: j.operationName === undefined ? null : j.operationName, auth: req.headers.authorization || null } } };
          if (j.variables && j.variables.fail) out.errors = [{ message: 'forced failure 1' }, { message: 'forced failure 2 for tok-gql-secret-1' }];
          return res.end(JSON.stringify(out));
        }
        case '/latinecho': res.setHeader('content-type', u.searchParams.get('ct') || 'text/html'); return res.end(Buffer.concat([Buffer.from('envoy\xe9: ', 'latin1'), body])); // Latin-1 text around the request's own bytes
        case '/maskecho': return json({ t: MASK, u: 'ok' + MASK + 'x' });
        case '/jsonecho': { let j; try { j = JSON.parse(body.toString('utf8')); } catch { j = null; } return json({ echoed: j }); }
        case '/status': res.statusMessage = 'Reason S3CRET-token-4711 end'; res.setHeader('content-type', 'text/plain; note=S3CRET-token-4711'); return res.end('ok');
        case '/hdrs': return json({ a: 'hello-world-1', k: u.searchParams.get('k') }, { 'x-trace-id': 'trace-abcdef', 'set-cookie': 'visit=cookie-val-xyz; Path=/' });
        case '/token': return json({ access_token: 'AT-123456', token_type: 'Bearer', expires_in: 3600, scope: 'read' });
        case '/huge': { // 8 MB with back-pressure; remembers whether the client walked away
          res.setHeader('content-type', 'text/plain');
          const chunk = Buffer.alloc(64 * 1024, 97); let sent = 0, gone = false;
          res.on('close', () => { gone = true; hugeProbe.sent = sent; hugeProbe.closed = true; });
          const pump = () => { while (!gone && sent < 8 * 1024 * 1024) { sent += chunk.length; if (!res.write(chunk)) return res.once('drain', pump); } if (!gone) res.end(); };
          return pump();
        }
        default: res.statusCode = 404; return res.end('nope');
      }
    });
  });
  return new Promise((r) => httpServer.listen(0, '127.0.0.1', () => { port = httpServer.address().port; base = `http://127.0.0.1:${port}`; r(); }));
}

/** Spawn the server on temp dirs. Returns {client, dataDir, configPath, stderr(), call, json, close, store}. */
async function startServer(opts = {}) {
  const dir = fs.mkdtempSync(path.join(root, 's-'));
  const dataDir = path.join(dir, 'data'), configPath = path.join(dir, 'mcp-config.json');
  assert.ok(dataDir.startsWith(os.tmpdir()) && configPath.startsWith(os.tmpdir()), 'tests must only use temp dirs');
  if (opts.config !== null) fs.writeFileSync(configPath, JSON.stringify({ allowedHosts: ['127.0.0.1'], allowFileUploadDirs: [uploads], maxResponseChars: 100000, timeoutMs: 10000, ...(opts.config || {}) }));
  const env = { APITESTER_DATA_DIR: dataDir, APITESTER_MCP_CONFIG: configPath, ...(opts.env || {}) };
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: 'pipe' });
  let err = '';
  transport.stderr.on('data', (d) => { err += d; });
  const client = new Client({ name: 'mcp-test', version: '1.0.0' });
  await client.connect(transport);
  const call = (name, args) => client.callTool({ name, arguments: args || {} });
  const s = {
    client, dataDir, configPath, stderr: () => err, call,
    store: createStore(dataDir),
    /** call and require success; the structured result */
    ok: async (name, args) => { const r = await call(name, args); assert.ok(!r.isError, `${name} failed: ${r.content[0].text}`); return r.structuredContent; },
    /** call and require isError; the message */
    fail: async (name, args) => { const r = await call(name, args); assert.ok(r.isError, `${name} should have failed but returned: ${JSON.stringify(r.content[0].text).slice(0, 300)}`); return r.content[0].text; },
    disk: (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name + '.json'), 'utf8')),
    close: async () => { try { await client.close(); } catch { /* already gone */ } },
  };
  running.push(s);
  return s;
}

/** The whole tool result as one string (both the text block and the structured copy): what an agent could possibly see. */
const everything = (r) => JSON.stringify(r);

test.before(async () => {
  ({ Client } = await import('@modelcontextprotocol/sdk/client/index.js'));
  ({ StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js'));
  fs.mkdirSync(uploads, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(uploads, 'ok.txt'), 'FILE-CONTENT-123');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'FILE-CONTENT-123');
  await startHttp();
});
test.after(async () => {
  await Promise.all(running.map((s) => s.close()));
  httpServer.close();
  fs.rmSync(root, { recursive: true, force: true });
});

/* shared server for the sequential scenarios below */
let S;

test('startup: tools are listed with annotations; default config is created when missing; no config tool exists', async () => {
  const noCfg = await startServer({ config: null });
  const { tools } = await noCfg.client.listTools();
  const names = tools.map((t) => t.name).sort();
  for (const n of ['send_request', 'run_saved_request', 'list_collections', 'get_request', 'save_request', 'create_collection', 'create_folder', 'rename_item', 'move_item', 'delete_item',
    'import_collection', 'export_collection', 'list_environments', 'set_active_environment', 'create_environment', 'set_variable', 'delete_variable', 'list_history', 'import_curl', 'to_curl',
    'graphql_fetch_schema', 'graphql_query']) assert.ok(names.includes(n), 'missing tool ' + n);
  assert.ok(!names.some((n) => /config|allow/i.test(n)), 'no tool may modify the config');
  const t = Object.fromEntries(tools.map((x) => [x.name, x]));
  assert.strictEqual(t.delete_item.annotations.destructiveHint, true);
  assert.strictEqual(t.list_collections.annotations.readOnlyHint, true);
  assert.strictEqual(t.send_request.annotations.openWorldHint, true);
  assert.strictEqual(t.send_request.annotations.readOnlyHint, false);
  assert.strictEqual(t.set_active_environment.annotations.idempotentHint, true);
  assert.ok(tools.every((x) => x.description && x.description.length > 20 && x.inputSchema), 'every tool has a description and an input schema');
  assert.match(t.send_request.description, /untrusted/i);
  const cfg = JSON.parse(fs.readFileSync(noCfg.configPath, 'utf8'));
  assert.deepStrictEqual(cfg, { allowedHosts: ['localhost', '127.0.0.1', '::1'], allowFileUploadDirs: [], maxResponseChars: 100000, maxResponseBytes: 10485760, timeoutMs: 30000 });
  assert.ok(!fs.existsSync(path.join(noCfg.dataDir, 'workspace.json')), 'workspace.json is never created by the server');
  await noCfg.close();
  S = await startServer();
});

test('send_request: secret env var reaches the server, never the agent (body echo, headers, set-cookie, request echo)', async () => {
  await S.ok('create_environment', { name: 'dev', variables: [{ key: 'api_token', value: 'S3CRET-token-4711', secret: false }] });
  await S.ok('set_active_environment', { environment: 'dev' });
  await S.ok('set_variable', { environment: 'dev', name: 'pin', value: 'PIN-98765', secret: true }); // name looks harmless: only the flag marks it
  hits.length = 0;
  const r = await S.call('send_request', { url: `${base}/echo`, method: 'GET', auth: { type: 'bearer', token: '{{api_token}}' }, headers: { 'X-Pin': '{{pin}}', 'X-Plain': 'visible-header' } });
  assert.ok(!r.isError, r.content[0].text);
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].headers.authorization, 'Bearer S3CRET-token-4711', 'the server receives the real value');
  assert.strictEqual(hits[0].headers['x-pin'], 'PIN-98765');
  const all = everything(r);
  assert.ok(!all.includes('S3CRET-token-4711') && !all.includes('PIN-98765'), 'secret leaked: ' + all.slice(0, 600));
  const d = r.structuredContent;
  assert.strictEqual(d.status, 200);
  assert.strictEqual(d.untrustedContent, true);
  assert.ok(d.body.includes(MASK), 'echoed secrets are scrubbed from the body');
  assert.ok(d.body.includes('visible-header'), 'non-secret values stay');
  assert.deepStrictEqual(d.request.headers.find((h) => h[0] === 'Authorization'), ['Authorization', MASK]);
  assert.deepStrictEqual(d.unresolvedVariables, []);
  assert.strictEqual(d.environment, 'dev');
  assert.ok(typeof d.timeMs === 'number' && d.sizeBytes > 0 && d.finalUrl === `${base}/echo` && Array.isArray(d.redirects));
});

test('send_request: POST JSON body with a secret variable; secret response headers and Set-Cookie masked', async () => {
  hits.length = 0;
  const post = await S.call('send_request', { url: `${base}/echo`, method: 'POST', body: { json: { who: 'me', tok: '{{api_token}}' } }, headers: [{ key: 'X-Trace', value: 't1' }] });
  assert.ok(!post.isError, post.content[0].text);
  assert.strictEqual(hits[0].headers['content-type'], 'application/json');
  assert.deepStrictEqual(JSON.parse(hits[0].body.toString()), { who: 'me', tok: 'S3CRET-token-4711' });
  assert.ok(!everything(post).includes('S3CRET-token-4711'));
  assert.ok(post.structuredContent.body.includes(MASK));

  const login = await S.call('send_request', { url: `${base}/login` });
  const h = Object.fromEntries(login.structuredContent.headers.map(([k, v]) => [k, v]));
  assert.strictEqual(h['x-session-token'], MASK);
  assert.strictEqual(h['set-cookie'], `sid=${MASK}; Path=/; HttpOnly`);
  assert.ok(!everything(login).includes('cookie-secret-55') && !everything(login).includes('hdr-secret-66'));
  assert.ok(everything(login).includes('tok-abcdef123'), 'a non-secret-looking response body is returned as is');
});

test('send_request: unresolved variables are listed; truncation and binary bodies', async () => {
  const r = await S.ok('send_request', { url: `${base}/echo?x={{missing_var}}` });
  assert.deepStrictEqual(r.unresolvedVariables, ['missing_var']);
  const small = await startServer({ config: { maxResponseChars: 1000 } });
  const big = await small.ok('send_request', { url: `${base}/big` });
  assert.strictEqual(big.truncated, true); assert.strictEqual(big.body.length, 1000); assert.strictEqual(big.bodyCharsTotal, 5000); assert.strictEqual(big.sizeBytes, 5000);
  const bin = await small.ok('send_request', { url: `${base}/binary` });
  assert.strictEqual(bin.body, '<binary 6 bytes, content-type application/octet-stream>');
  await small.close();
});

test('allow-list: a host that is not allowed is refused with host + config path; nothing is sent', async () => {
  hits.length = 0;
  const msg = await S.fail('send_request', { url: `http://localhost:${port}/echo` });
  assert.match(msg, /localhost/);
  assert.ok(msg.includes(S.configPath), msg);
  assert.match(msg, /allowedHosts/);
  assert.strictEqual(hits.length, 0, 'the refused request never reached the server');
  assert.match(await S.fail('send_request', { url: 'ftp://127.0.0.1/x' }), /http/i);
  assert.match(await S.fail('send_request', { url: 'file:///C:/Windows/win.ini' }), /http/i);
});

test('a body on GET or HEAD is not sent: the agent is told, instead of believing it was (issue #32)', async () => {
  const notSent = (r) => (r.warnings || []).some((w) => /body was not sent/i.test(w));
  for (const method of ['GET', 'HEAD']) {
    const r = await S.ok('send_request', { method, url: `${base}/echo`, body: { mode: 'raw', raw: '{"q":1}' } });
    assert.ok(notSent(r), method + ': ' + JSON.stringify(r.warnings));
    assert.ok(!r.request.headers.some(([k]) => /^content-type$/i.test(k)), 'no Content-Type for a body that is not sent');
  }
  assert.ok(!notSent(await S.ok('send_request', { method: 'POST', url: `${base}/echo`, body: { mode: 'raw', raw: '{"q":1}' } })));
  assert.ok(!notSent(await S.ok('send_request', { url: `${base}/echo` })), 'a GET with no body does not warn');
  const curl = await S.ok('to_curl', { request: { url: `${base}/echo`, body: { mode: 'raw', raw: '{"q":1}' } } });
  assert.ok(!/data-raw/.test(curl.curl), curl.curl); // the export matches the request that goes out
});

test('a port the HTTP client refuses: the agent gets the reason, and nothing is recorded as sent (issue #33)', async () => {
  const before = (await S.ok('list_history', {})).entries.length;
  const msg = await S.fail('send_request', { url: 'http://127.0.0.1:6000/x' });
  assert.match(msg, /Port 6000 cannot be used/);
  assert.ok(!/fetch failed|Request failed/.test(msg), msg);
  assert.strictEqual((await S.ok('list_history', {})).entries.length, before, 'nothing was sent, so nothing is in the history');
  // a redirect to a refused port: the first request did go out, so it is recorded, and the agent is told the redirect was not followed
  const hop = http.createServer((req, res) => { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:6000/x?token=abc'); res.end(); });
  await new Promise((r) => hop.listen(0, '127.0.0.1', r));
  try {
    const viaRedirect = await S.fail('send_request', { url: `http://127.0.0.1:${hop.address().port}/start` });
    assert.match(viaRedirect, /Port 6000 cannot be used \(the server redirected there\)/);
    assert.match(viaRedirect, /redirect was not followed/i);
    assert.ok(!viaRedirect.includes('token=abc'), 'only the port is named, never the redirect URL');
    const entries = (await S.ok('list_history', {})).entries;
    assert.strictEqual(entries.length, before + 1, 'the request that was answered with the redirect is in the history');
    assert.strictEqual(S.disk('history').entries[0].errorCode, 'BAD_PORT');
  } finally { hop.close(); }
});

test('allow-list: a redirect from an allowed host to a non-allowed host is refused; a redirect inside the list is followed', async () => {
  hits.length = 0;
  const msg = await S.fail('send_request', { url: `${base}/redirect-out` });
  assert.match(msg, /Redirect target/); assert.match(msg, /localhost/); assert.ok(msg.includes(S.configPath));
  assert.deepStrictEqual(hits.map((h) => h.url), ['/redirect-out'], 'the escaped hop was never requested');
  hits.length = 0;
  const ok = await S.ok('send_request', { url: `${base}/redirect-in` });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.finalUrl, `${base}/echo?via=redirect`);
  assert.deepStrictEqual(ok.redirects, [{ status: 302, from: `${base}/redirect-in`, to: `${base}/echo?via=redirect` }]);
  const manual = await S.ok('send_request', { url: `${base}/redirect-in`, followRedirects: false });
  assert.strictEqual(manual.status, 302);
});

test('config is re-read on every call (edit allowedHosts without a restart); no call modifies it', async () => {
  const s = await startServer({ config: { allowedHosts: ['example.test'] } });
  assert.match(await s.fail('send_request', { url: `${base}/echo` }), /127\.0\.0\.1/);
  const before = fs.readFileSync(s.configPath, 'utf8');
  fs.writeFileSync(s.configPath, JSON.stringify({ allowedHosts: ['127.0.0.1:' + port], allowFileUploadDirs: [], maxResponseChars: 100000, timeoutMs: 10000 }));
  assert.strictEqual((await s.ok('send_request', { url: `${base}/echo` })).status, 200);
  const edited = fs.readFileSync(s.configPath, 'utf8');
  await s.ok('list_collections'); await s.ok('list_environments'); await s.fail('send_request', { url: 'http://127.0.0.1:1/x' });
  assert.strictEqual(fs.readFileSync(s.configPath, 'utf8'), edited, 'tools leave the config alone');
  assert.notStrictEqual(before, edited);
  fs.writeFileSync(s.configPath, '{ not json');
  assert.match(await s.fail('send_request', { url: `${base}/echo` }), /Cannot use the MCP config/);
  await s.close();
});

test('file upload: refused outside allowFileUploadDirs (and with relative paths), allowed inside', async () => {
  hits.length = 0;
  const bad = await S.fail('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(outside, 'secret.txt') }] } });
  assert.match(bad, /File upload not permitted for this path/); assert.match(bad, /allowFileUploadDirs/);
  assert.match(await S.fail('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: 'ok.txt' }] } }), /File upload not permitted/);
  const traversal = await S.fail('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(uploads, '..', 'outside', 'secret.txt') }] } });
  assert.strictEqual(traversal, bad, 'one generic message for every reason');
  assert.strictEqual(hits.length, 0);
  const good = await S.ok('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'note', value: 'hi' }, { key: 'f', type: 'file', path: path.join(uploads, 'ok.txt') }] } });
  assert.strictEqual(good.status, 200);
  assert.ok(good.body.includes('"hasFileBytes":true'));
  const none = await startServer({ config: { allowFileUploadDirs: [] } });
  assert.match(await none.fail('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(uploads, 'ok.txt') }] } }), /File upload not permitted/);
  await none.close();
});

test('save_request -> list_collections -> get_request (masked) -> save back with the mask keeps the secret on disk', async () => {
  const col = await S.ok('create_collection', { name: 'Col' });
  const saved = await S.ok('save_request', {
    name: 'Login', parent: 'Col/Sub', createFolders: true,
    request: { method: 'POST', url: `${base}/echo`, headers: [{ key: 'X-Api-Key', value: 'LIVE-api-key-1' }, { key: 'Accept', value: 'application/json' }], body: { json: { a: 1 } }, auth: { type: 'bearer', token: 'LIVE-TOKEN-123' } },
  });
  assert.strictEqual(saved.created, true); assert.strictEqual(saved.path, 'Col/Sub/Login');
  // no folder was created without createFolders:true
  assert.match(await S.fail('save_request', { name: 'X', parent: 'Col/Nope', request: { url: 'http://a' } }), /createFolders|No collection or folder/);
  assert.match(await S.fail('save_request', { name: 'X', parent: 'Nope/Sub', createFolders: true, request: { url: 'http://a' } }), /existing collection/);

  const tree = await S.ok('list_collections');
  const c = tree.collections.find((x) => x.id === col.id);
  assert.strictEqual(c.items[0].type, 'folder'); assert.strictEqual(c.items[0].name, 'Sub');
  const leaf = c.items[0].items[0];
  assert.deepStrictEqual({ type: leaf.type, id: leaf.id, name: leaf.name, method: leaf.method, url: leaf.url }, { type: 'request', id: saved.id, name: 'Login', method: 'POST', url: `${base}/echo` });
  assert.ok(!('request' in leaf) && !JSON.stringify(tree).includes('LIVE-TOKEN-123'), 'the tree carries no bodies or secrets');

  const got = await S.call('get_request', { path: 'Col/Sub/Login' });
  assert.ok(!got.isError);
  assert.ok(!everything(got).includes('LIVE-TOKEN-123') && !everything(got).includes('LIVE-api-key-1'));
  const model = got.structuredContent.request;
  assert.strictEqual(model.auth.token, MASK);
  assert.strictEqual(model.headers.find((h) => h.key === 'X-Api-Key').value, MASK);
  assert.strictEqual(model.headers.find((h) => h.key === 'Accept').value, 'application/json');

  // the agent edits the URL and sends the whole (masked) model back: stored secrets are kept
  model.url = `${base}/echo?edited=1`;
  const again = await S.ok('save_request', { id: saved.id, request: model });
  assert.strictEqual(again.created, false);
  const req = S.disk('collections').collections[0].items[0].items[0].request;
  assert.strictEqual(req.url, `${base}/echo?edited=1`);
  assert.strictEqual(req.auth.token, 'LIVE-TOKEN-123', 'mask in -> stored token kept');
  assert.strictEqual(req.headers.find((h) => h.key === 'X-Api-Key').value, 'LIVE-api-key-1');
  // a real new value replaces it
  model.auth.token = 'NEW-TOKEN-456';
  await S.ok('save_request', { id: saved.id, request: model });
  assert.strictEqual(S.disk('collections').collections[0].items[0].items[0].request.auth.token, 'NEW-TOKEN-456');
  // creating with a mask has nothing to keep -> empty, never the bullets
  model.auth.token = MASK;
  const fresh = await S.ok('save_request', { name: 'Copy', parent: col.id, request: model });
  const stored = S.disk('collections').collections[0].items.find((n) => n.id === fresh.id).request;
  assert.strictEqual(stored.auth.token, '');
  assert.strictEqual(stored.headers.find((h) => h.key === 'X-Api-Key').value, '');
  assert.ok(!JSON.stringify(stored).includes(MASK));
  // overrides in run_saved_request honour the same rule
  hits.length = 0;
  await S.ok('run_saved_request', { path: 'Col/Sub/Login', overrides: { auth: { type: 'bearer', token: MASK }, url: `${base}/echo?o=1` } });
  assert.strictEqual(hits[0].headers.authorization, 'Bearer NEW-TOKEN-456');
  assert.strictEqual(hits[0].url, '/echo?o=1');
});

test('run_saved_request: Vars rows extract and persist variables; the next request uses them; secret-looking values masked in the result', async () => {
  await S.ok('save_request', {
    name: 'Do login', parent: 'Col', request: {
      url: `${base}/login`, extract: [
        { variable: 'jwt_token', source: 'json', expr: '$.token', scope: 'environment' },
        { variable: 'userId', source: 'json', expr: '$.user.id', scope: 'globals' },
        { variable: 'bad', source: 'json', expr: '$.nope' },
      ],
    },
  });
  const r = await S.ok('run_saved_request', { path: 'Col/Do login' });
  const byName = Object.fromEntries(r.variablesSet.map((v) => [v.variable, v]));
  assert.strictEqual(byName.jwt_token.ok, true); assert.strictEqual(byName.jwt_token.value, MASK, 'secret-looking variable value masked');
  assert.strictEqual(byName.userId.value, '7'); assert.strictEqual(byName.userId.scope, 'globals');
  assert.strictEqual(byName.bad.ok, false); assert.match(byName.bad.error, /nope/);
  assert.ok(!JSON.stringify(r.variablesSet).includes('tok-abcdef123'));
  const envs = S.disk('environments');
  assert.strictEqual(envs.envs[0].vars.find((v) => v.key === 'jwt_token').value, 'tok-abcdef123', 'persisted for real');
  assert.strictEqual(envs.globals.find((v) => v.key === 'userId').value, '7');
  assert.ok(!envs.envs[0].vars.some((v) => v.key === 'bad'));
  // next request sees it
  hits.length = 0;
  const next = await S.ok('send_request', { url: `${base}/echo?u={{userId}}`, headers: { 'X-T': '{{jwt_token}}' } });
  assert.strictEqual(hits[0].headers['x-t'], 'tok-abcdef123'); assert.strictEqual(hits[0].url, '/echo?u=7');
  assert.ok(!everything({ next }).includes('tok-abcdef123'));
  assert.match(await S.fail('run_saved_request', { id: 'r_does_not_exist' }), /No request found/);
});

test('set_variable never echoes the value; list_environments masks; mask write-back keeps the value; delete_variable', async () => {
  const set = await S.call('set_variable', { environment: 'globals', name: 'client_secret', value: 'GLOBAL-SECRET-777' });
  assert.ok(!set.isError);
  assert.ok(!everything(set).includes('GLOBAL-SECRET-777'));
  assert.strictEqual(set.structuredContent.secret, true, 'the name heuristic flags it');
  await S.ok('set_variable', { environment: 'dev', name: 'region', value: 'eu-1', secret: false }); // new variables are secret unless the agent says otherwise
  await S.ok('set_variable', { environment: 'dev', name: 'hidden_thing', value: 'FLAGGED-VALUE-1', secret: true });
  const list = await S.call('list_environments');
  assert.ok(!everything(list).includes('GLOBAL-SECRET-777') && !everything(list).includes('FLAGGED-VALUE-1') && !everything(list).includes('S3CRET-token-4711'));
  const dev = list.structuredContent.environments.find((e) => e.name === 'dev');
  assert.strictEqual(list.structuredContent.activeEnvironment, 'dev');
  assert.strictEqual(dev.variables.find((v) => v.name === 'region').value, 'eu-1');
  assert.strictEqual(dev.variables.find((v) => v.name === 'hidden_thing').value, MASK);
  assert.strictEqual(list.structuredContent.globals.find((v) => v.name === 'client_secret').value, MASK);
  await S.ok('set_variable', { environment: 'globals', name: 'client_secret', value: MASK }); // keep what is stored
  assert.strictEqual(S.disk('environments').globals.find((v) => v.key === 'client_secret').value, 'GLOBAL-SECRET-777');
  assert.strictEqual(S.disk('environments').envs[0].vars.find((v) => v.key === 'hidden_thing').secret, true);
  await S.ok('delete_variable', { environment: 'dev', name: 'region' });
  assert.match(await S.fail('delete_variable', { environment: 'dev', name: 'region' }), /No variable/);
  assert.match(await S.fail('set_variable', { environment: 'nope', name: 'a', value: '1' }), /No environment "nope"/);
  assert.match(await S.fail('set_variable', { environment: 'dev', name: 'bad{{name', value: '1' }), /cannot contain/);
  await S.ok('set_active_environment', { environment: 'none' });
  assert.strictEqual(S.disk('environments').activeEnv, '');
  await S.ok('set_active_environment', { environment: 'dev' });
});

test('import_curl / to_curl: parsed model masked, cURL output masked, optional save', async () => {
  const cmd = `curl -X POST '${base}/echo' -H 'Authorization: Bearer curl-secret-77' -H 'Content-Type: application/json' -d '{"a":1}'`;
  const imp = await S.call('import_curl', { command: cmd });
  assert.ok(!imp.isError);
  assert.ok(!everything(imp).includes('curl-secret-77'));
  const m = imp.structuredContent.request;
  assert.strictEqual(m.method, 'POST'); assert.strictEqual(m.body.mode, 'raw'); assert.strictEqual(m.auth.type, 'bearer'); assert.strictEqual(m.auth.token, MASK); // cURL import turns the Bearer header into the Auth tab
  const saved = await S.ok('import_curl', { command: cmd, save: { parent: 'Col', name: 'From curl' } });
  assert.strictEqual(saved.saved.path, 'Col/From curl');
  const stored = S.disk('collections').collections[0].items.find((n) => n.name === 'From curl').request;
  assert.strictEqual(stored.auth.token, 'curl-secret-77');
  const curl = await S.call('to_curl', { id: saved.saved.id });
  assert.ok(!curl.isError && !everything(curl).includes('curl-secret-77'));
  assert.match(curl.structuredContent.curl, /^curl -X POST/);
  assert.ok(curl.structuredContent.curl.includes('Authorization: ' + MASK));
  const viaVar = await S.call('to_curl', { request: { url: 'http://h/x', auth: { type: 'bearer', token: '{{api_token}}' }, headers: [{ key: 'X-Pin', value: '{{pin}}' }] } });
  assert.ok(!everything(viaVar).includes('S3CRET-token-4711') && !everything(viaVar).includes('PIN-98765'));
  assert.ok(viaVar.structuredContent.curl.includes('Bearer ' + MASK) || viaVar.structuredContent.curl.includes(MASK));
  const keepVars = await S.ok('to_curl', { request: { url: 'http://h/{{unknown}}', auth: { type: 'bearer', token: '{{api_token}}' } }, resolveVariables: false });
  assert.ok(keepVars.curl.includes('{{api_token}}') && !keepVars.curl.includes('S3CRET'));
  assert.deepStrictEqual(keepVars.unresolvedVariables, ['unknown']);
  assert.match(await S.fail('import_curl', { command: '   ' }), /Could not parse/);
  // Issue 46: user:password@ in the URL moves to the Auth tab, where the password is masked like one given with -u ...
  const withPw = await S.call('import_curl', { command: `curl http://bob:url-pw-4646@127.0.0.1:${new URL(base).port}/echo` });
  assert.ok(!withPw.isError && !everything(withPw).includes('url-pw-4646'));
  assert.deepStrictEqual([withPw.structuredContent.request.auth.type, withPw.structuredContent.request.auth.username, withPw.structuredContent.request.auth.password], ['basic', 'bob', MASK]);
  assert.strictEqual(withPw.structuredContent.request.url, `${base}/echo`);
  // ... and a name alone, often a token, stays in the URL, where it is masked as before
  const tokenOnly = await S.call('import_curl', { command: `curl http://ghpTOKEN4646@127.0.0.1:${new URL(base).port}/echo` });
  assert.ok(!tokenOnly.isError && !everything(tokenOnly).includes('ghpTOKEN4646'));
  assert.strictEqual(tokenOnly.structuredContent.request.auth.type, 'none');
  assert.ok(tokenOnly.structuredContent.request.url.includes(MASK + '@'));
  // Issue 35: a method the app cannot send is reported, not silently turned into GET.
  const dav = (await S.ok('import_curl', { command: `curl -X PROPFIND '${base}/echo'` }));
  assert.strictEqual(dav.request.method, 'GET');
  assert.deepStrictEqual(dav.warnings, ['Method PROPFIND is not supported; imported as GET']);
});

test('history: MCP sends are recorded with source "mcp" (on disk and via list_history), masked', async () => {
  const disk = S.disk('history').entries;
  assert.ok(disk.length > 3);
  assert.ok(disk.every((e) => e.source === 'mcp' && typeof e.id === 'string' && typeof e.ts === 'number' && e.request));
  const h = await S.call('list_history', { limit: 5 });
  assert.ok(!h.isError);
  assert.strictEqual(h.structuredContent.entries.length, 5);
  assert.ok(h.structuredContent.entries.every((e) => e.source === 'mcp'));
  const filtered = await S.ok('list_history', { filter: '/login', includeRequest: true });
  assert.ok(filtered.entries.length >= 1 && filtered.entries.every((e) => e.url.includes('/login')));
  assert.ok(!everything(await S.call('list_history', { includeRequest: true, limit: 100 })).includes('LIVE-TOKEN-123'));
  // refused requests leave no entry; an agent cannot opt out of the entry (R2-L2: saveToHistory is gone and ignored)
  const n = S.disk('history').entries.length;
  await S.ok('send_request', { url: `${base}/echo`, saveToHistory: false });
  assert.strictEqual(S.disk('history').entries.length, n + 1, 'saveToHistory:false no longer skips the entry');
  await S.fail('send_request', { url: 'http://localhost:1/x' });
  assert.strictEqual(S.disk('history').entries.length, n + 1);
  // a connection error is an error result AND is recorded. (Port 1 would not do: the HTTP client refuses it before connecting, see BAD_PORT.)
  const gone = http.createServer(); await new Promise((r) => gone.listen(0, '127.0.0.1', r)); const deadPort = gone.address().port; await new Promise((r) => gone.close(r));
  assert.match(await S.fail('send_request', { url: `http://127.0.0.1:${deadPort}/x` }), /Request failed/);
  const last = S.disk('history').entries[0];
  assert.strictEqual(last.status, null); assert.ok(last.error);
  assert.match(S.stderr(), /\[api-tester-mcp\]/, 'logging goes to stderr');
});

test('concurrent writers: a write between read and write is detected, re-read and retried (nothing is lost)', async () => {
  const s = await startServer({ env: { APITESTER_MCP_TEST_DELAY_MS: '2000' } });
  await s.ok('create_environment', { name: 'e1' });
  const rev0 = (await s.store.readWithRev('environments'));
  const pending = s.call('set_variable', { environment: 'e1', name: 'from_mcp', value: '1' }); // reads now, writes ~2000 ms later
  await new Promise((r) => setTimeout(r, 700));
  const cur = await s.store.readWithRev('environments'); // another process (e.g. the app) saves meanwhile, without the MCP server's rev
  assert.strictEqual(cur.rev, rev0.rev);
  cur.data.envs[0].vars.push({ key: 'from_app', value: '2', enabled: true });
  await s.store.write('environments', cur.data);
  const r = await pending;
  assert.ok(!r.isError, r.content[0].text);
  const vars = s.disk('environments').envs[0].vars.map((v) => v.key).sort();
  assert.deepStrictEqual(vars, ['from_app', 'from_mcp']);
  assert.match(s.stderr(), /conflict on environments \(attempt 1\/5\)/);
  await s.close();
});

test('concurrent writers: two MCP servers racing on the same document both succeed', async () => {
  const a = await startServer({ env: { APITESTER_MCP_TEST_DELAY_MS: '300' } });
  const dir = path.dirname(a.dataDir);
  const b = await (async () => { // second server on the SAME data dir and config
    const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env: { APITESTER_DATA_DIR: a.dataDir, APITESTER_MCP_CONFIG: a.configPath, APITESTER_MCP_TEST_DELAY_MS: '300' }, stderr: 'pipe' });
    transport.stderr.on('data', () => {});
    const client = new Client({ name: 'b', version: '1' });
    await client.connect(transport);
    running.push({ close: () => client.close() });
    return client;
  })();
  assert.ok(dir);
  await a.ok('create_environment', { name: 'race' });
  const calls = [];
  for (let i = 0; i < 3; i++) {
    calls.push(a.call('set_variable', { environment: 'race', name: 'a' + i, value: 'v' }));
    calls.push(b.callTool({ name: 'set_variable', arguments: { environment: 'race', name: 'b' + i, value: 'v' } }));
  }
  const results = await Promise.all(calls);
  assert.ok(results.every((r) => !r.isError), results.map((r) => r.content[0].text).join('\n'));
  const keys = a.disk('environments').envs[0].vars.map((v) => v.key).filter(Boolean).sort();
  assert.deepStrictEqual(keys, ['a0', 'a1', 'a2', 'b0', 'b1', 'b2']);
  await a.close();
});

test('collection operations: rename, move (descendant check), delete, export (masked) / import (mask -> empty)', async () => {
  const s = await startServer();
  const c1 = await s.ok('create_collection', { name: 'One' });
  const f1 = await s.ok('create_folder', { parent: 'One', name: 'F1' });
  const f2 = await s.ok('create_folder', { parent: f1.id, name: 'F2' });
  const rq = await s.ok('save_request', { name: 'R', parent: 'One/F1/F2', request: { url: `${base}/x`, auth: { type: 'basic', username: 'bob', password: 'pw-secret-9' }, headers: { Authorization: 'Basic abc' } } });
  assert.match(await s.fail('move_item', { id: f1.id, parent: f2.id }), /itself or one of its own descendants/);
  assert.match(await s.fail('move_item', { id: f1.id, parent: f1.id }), /itself or one of its own descendants/);
  assert.match(await s.fail('move_item', { id: rq.id }), /Only whole collections/);
  const c2 = await s.ok('create_collection', { name: 'Two' });
  const moved = await s.ok('move_item', { id: f2.id, parent: 'Two' });
  assert.strictEqual(moved.path, 'Two/F2');
  assert.strictEqual((await s.ok('rename_item', { path: 'Two/F2/R', name: 'Renamed' })).path, 'Two/F2/Renamed');
  await s.ok('move_item', { id: c2.id, index: 0 }); // reorder collections
  assert.strictEqual(s.disk('collections').collections[0].name, 'Two');

  const ex = await s.ok('export_collection', { id: c2.id });
  assert.ok(!ex.json.includes('pw-secret-9') && !ex.json.includes('Basic abc') && ex.json.includes(MASK));
  const imp = await s.ok('import_collection', { json: ex.json });
  assert.notStrictEqual(imp.id, c2.id);
  assert.strictEqual(imp.requests, 1);
  const imported = s.disk('collections').collections.find((c) => c.id === imp.id);
  const ireq = imported.items[0].items[0].request;
  assert.strictEqual(ireq.auth.password, '', 'mask in an import -> empty');
  assert.strictEqual(ireq.headers[0].value, '');
  assert.match(await s.fail('import_collection', { json: '{"format":"nope"}' }), /Import failed/);
  assert.match(await s.fail('import_collection', { json: 'not json' }), /not valid/);

  const del = await s.ok('delete_item', { id: c1.id });
  assert.strictEqual(del.deleted.name, 'One');
  assert.ok(!s.disk('collections').collections.some((c) => c.id === c1.id));
  assert.match(await s.fail('get_request', { id: c1.id }), /No request found/);
  assert.match(await s.fail('rename_item', { id: 'zzz', name: 'a' }), /No item found/);
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'workspace.json')));
  await s.close();
});

test('GraphQL: query with object variables + operationName + graphqlErrors; schema summary; secrets scrubbed', async () => {
  await S.ok('set_variable', { environment: 'globals', name: 'gql_token', value: 'tok-gql-secret-1' });
  hits.length = 0;
  const q = await S.call('graphql_query', {
    url: `${base}/graphql`, query: 'query Q($id: ID!) { user(id: $id) { name } }', variables: { id: 9, fail: true }, operationName: 'Q',
    auth: { type: 'bearer', token: '{{gql_token}}' },
  });
  assert.ok(!q.isError, q.content[0].text);
  const sent = JSON.parse(hits[0].body.toString());
  assert.deepStrictEqual(sent, { query: 'query Q($id: ID!) { user(id: $id) { name } }', variables: { id: 9, fail: true }, operationName: 'Q' });
  assert.strictEqual(hits[0].headers.authorization, 'Bearer tok-gql-secret-1');
  assert.strictEqual(q.structuredContent.graphqlErrors.length, 2);
  assert.ok(!everything(q).includes('tok-gql-secret-1'), 'token echoed in data and in an error message is scrubbed');
  assert.ok(q.structuredContent.graphqlErrors[1].includes(MASK));
  const asText = await S.ok('graphql_query', { url: `${base}/graphql`, query: '{ version }', variables: '{"x": 1}' });
  assert.ok(asText.body.includes('"x":1'));
  assert.match(await S.fail('graphql_query', { url: `${base}/graphql`, query: '{ a }', variables: '[1]' }), /JSON object/);

  const schema = await S.call('graphql_fetch_schema', { url: `${base}/graphql`, auth: { type: 'bearer', token: '{{gql_token}}' } });
  assert.ok(!schema.isError, schema.content[0].text);
  const sc = schema.structuredContent;
  assert.strictEqual(sc.queryType, 'Query'); assert.strictEqual(sc.typeCount, 11);
  assert.ok(sc.roots.Query.some((f) => f.name === 'user' && /id: ID!/.test(f.args)));
  assert.ok(sc.roots.Mutation.some((f) => f.name === 'createUser'));
  assert.ok(!everything(schema).includes('tok-gql-secret-1'));
  const t = await S.ok('graphql_fetch_schema', { url: `${base}/graphql`, type: 'User' });
  assert.ok(t.type.fields.some((f) => f.name === 'friends'));
  assert.match(await S.fail('graphql_fetch_schema', { url: 'http://localhost:1/graphql' }), /allow-list/);
  for (const name of ['constructor', 'toString', '__proto__', 'Nope']) { // names every object has are not types of the schema (issue #28)
    assert.match(await S.fail('graphql_fetch_schema', { url: `${base}/graphql`, type: name }), new RegExp('No type "' + name + '" in the schema'));
  }
  assert.match(await S.fail('graphql_fetch_schema', { url: `${base}/echo` }), /schema|__schema/i);
});

test('errors are tool results, not crashes: bad arguments, missing items, empty URL; the server keeps working', async () => {
  const bad = await S.call('send_request', { url: 123 });
  assert.ok(bad.isError);
  assert.ok((await S.call('no_such_tool', {})).isError);
  assert.match(await S.fail('send_request', { url: '' }), /url is required/);
  assert.match(await S.fail('save_request', { request: { url: 'http://a' } }), /parent/);
  assert.match(await S.fail('save_request', { id: 'nope', request: { url: 'http://a' } }), /No saved request/);
  assert.match(await S.fail('create_environment', { name: 'dev' }), /already exists/);
  assert.match(await S.fail('send_request', { url: `${base}/echo`, environment: 'ghost' }), /No environment "ghost"/);
  assert.strictEqual((await S.ok('send_request', { url: `${base}/echo` })).status, 200);
});

test('the server only ever wrote collections / environments / history in its own temp data dir', async () => {
  const files = fs.readdirSync(S.dataDir).sort();
  assert.deepStrictEqual(files, ['collections.json', 'environments.json', 'history.json']);
  assert.ok(S.dataDir.startsWith(os.tmpdir()));
});

/* ------------------------------------------------------------ security review round (findings 1-12 + observations) */

const toBase = (s) => s.ok('set_variable', { environment: 'globals', name: 'base', value: base, secret: false });
const readStore = async (s, name) => (await s.store.readWithRev(name)).data || (name === 'collections' ? { collections: [] } : name === 'history' ? { entries: [] } : { envs: [], globals: [], activeEnv: '' });
const writeStore = (s, name, doc) => s.store.write(name, doc);
const REAL_VARIANTS = (v) => [v, encodeURIComponent(v), encodeURIComponent(v).replace(/%20/g, '+'), JSON.stringify(v).slice(1, -1)];

test('F1 history: a failed send stores a code + fixed text (no error text); list_history scrubs old entries; userinfo and CR/LF header values are refused without echoing them', async () => {
  const s = await startServer();
  await s.ok('set_variable', { environment: 'globals', name: 'db_password', value: 'Sup3r/Secret+Pw=' });
  await s.ok('set_variable', { environment: 'globals', name: 'db_pwd2', value: 'pw-Abc123' });
  hits.length = 0;
  const m1 = await s.fail('send_request', { url: `http://user:{{db_pwd2}}@127.0.0.1:${port}/` });
  assert.match(m1, /user name or password/); assert.match(m1, /Basic/); assert.ok(!m1.includes('pw-Abc123'));
  const m1b = await s.fail('send_request', { url: `http://user:{{db_password}}@127.0.0.1:${port}/` }); // not even a parseable URL: the text shows the masked URL
  assert.ok(!m1b.includes('Sup3r') && m1b.includes(MASK), m1b);
  const m2 = await s.fail('send_request', { url: `${base}/echo`, headers: [{ key: 'X-Foo', value: 'a{{db_password}}\nb' }] });
  assert.match(m2, /Invalid header "X-Foo"/);
  for (const m of [m1, m2]) for (const f of REAL_VARIANTS('Sup3r/Secret+Pw=')) assert.ok(!m.includes(f), 'leaked in: ' + m);
  const m3 = await s.fail('send_request', { url: `${base}/echo`, headers: { 'X-A': 'bad\r\nvalue' } });
  assert.ok(m3.startsWith('Invalid header "X-A"') && !/bad|value:/.test(m3.replace('The value is not shown.', '')), m3);
  // issue 43: the message for a value a header cannot carry does not say which character of a secret it was
  await s.ok('set_variable', { environment: 'globals', name: 'db_pwd3', value: 'tok\u0645XYZsecret' });
  const m4 = await s.fail('send_request', { url: `${base}/echo`, headers: { 'X-Custom': '{{db_pwd3}}' } });
  assert.match(m4, /^Invalid header "X-Custom": the value has a character outside Latin-1/);
  assert.ok(!/tok|XYZ|\u0645|645/.test(m4), 'leaked in: ' + m4);
  const m5 = await s.fail('send_request', { url: `${base}/echo`, method: 'POST', body: { mode: 'raw', raw: 'x' }, headers: { Expect: '100-continue' } });
  assert.match(m5, /^The Expect header cannot be set/);
  assert.strictEqual(hits.length, 0, 'nothing was sent');
  assert.strictEqual((await readStore(s, 'history')).entries.length, 0, 'refusals leave no history entry');
  const tmp = http.createServer(); await new Promise((r) => tmp.listen(0, '127.0.0.1', r)); const dead = tmp.address().port; await new Promise((r) => tmp.close(r)); // a port nothing listens on
  await s.fail('send_request', { url: `http://127.0.0.1:${dead}/p?x={{db_password}}` }); // connection refused: sent, failed, recorded
  const e = s.disk('history').entries[0];
  assert.strictEqual(e.status, null); assert.strictEqual(e.errorCode, 'ECONNREFUSED'); assert.strictEqual(e.error, 'Connection refused (ECONNREFUSED)');
  // an entry written by an older version, with a secret inside the error text, is scrubbed on the way out
  const h = await readStore(s, 'history');
  h.entries.unshift({ id: 'legacy', ts: Date.now(), request: { method: 'GET', url: 'http://127.0.0.1/?a=1' }, status: null, timeMs: 1, sizeBytes: 0, source: 'mcp', error: 'fetch failed: http://127.0.0.1/?p=' + encodeURIComponent('Sup3r/Secret+Pw=') });
  await writeStore(s, 'history', h);
  const listed = await s.call('list_history', { includeRequest: true });
  assert.ok(!everything(listed).includes('Sup3r') && !everything(listed).includes(encodeURIComponent('Sup3r/Secret+Pw=')), everything(listed).slice(0, 400));
  assert.ok(listed.structuredContent.entries.find((x) => x.id === 'legacy').error.includes(MASK));
  await s.close();
});

test('F2 the secret flag only goes false -> true: set_variable cannot clear it, new variables default to secret, the name heuristic wins', async () => {
  const s = await startServer();
  await s.ok('create_environment', { name: 'e' });
  const a = await s.ok('set_variable', { environment: 'e', name: 'plain_thing', value: 'v1' });
  assert.strictEqual(a.secret, true, 'secret by default');
  const b = await s.ok('set_variable', { environment: 'e', name: 'region', value: 'eu-1', secret: false });
  assert.strictEqual(b.secret, false);
  const c = await s.ok('set_variable', { environment: 'e', name: 'db_password', value: 'topsecret1', secret: false });
  assert.strictEqual(c.secret, true, 'a secret-looking name stays secret even with secret:false');
  assert.strictEqual(s.disk('environments').envs[0].vars.find((v) => v.key === 'db_password').secret, true);
  await s.ok('set_variable', { environment: 'e', name: 'flagged_thing', value: 'FLAGGED-VALUE-9', secret: true });
  const m = await s.fail('set_variable', { environment: 'e', name: 'flagged_thing', value: MASK, secret: false });
  assert.match(m, /un-flag secrets in the app/i);
  await s.fail('set_variable', { environment: 'e', name: 'flagged_thing', value: 'other-value', secret: false });
  const row = s.disk('environments').envs[0].vars.find((v) => v.key === 'flagged_thing');
  assert.strictEqual(row.secret, true); assert.strictEqual(row.value, 'FLAGGED-VALUE-9', 'the refused call changed nothing');
  const list = await s.call('list_environments');
  assert.ok(!everything(list).includes('FLAGGED-VALUE-9'));
  assert.strictEqual(list.structuredContent.environments[0].variables.find((v) => v.name === 'flagged_thing').value, MASK);
  assert.strictEqual(list.structuredContent.environments[0].variables.find((v) => v.name === 'region').value, 'eu-1');
  // create_environment follows the same rules
  await s.ok('create_environment', { name: 'e2', variables: [{ key: 'api_key', value: 'k-12345', secret: false }, { key: 'visible', value: 'x', secret: false }, { key: 'dflt', value: 'y' }] });
  const v2 = s.disk('environments').envs[1].vars;
  assert.deepStrictEqual(v2.map((r) => [r.key, r.secret]), [['api_key', true], ['visible', false], ['dflt', true]]);
  await s.ok('create_environment', { name: 'e3', variables: { a_plain: 'v' } });
  assert.strictEqual(s.disk('environments').envs[2].vars[0].secret, true, 'the object form is secret by default too');
  assert.match(await s.fail('set_variable', { environment: 'e', name: 'x_1', value: 'abc' + MASK }), /containing/);
  await s.close();
});

test('F3 encoded secrets: a query-auth value with + = & and a value with a quote and backslash never reach the agent in any encoding (request echo, finalUrl, body echo, cURL)', async () => {
  const s = await startServer();
  const KEY = 'ab+cd=ef&gh';
  hits.length = 0;
  const r = await s.call('send_request', { url: `${base}/echo`, auth: { type: 'apikey', keyName: 'k', keyValue: KEY, keyIn: 'query' } });
  assert.ok(!r.isError, r.content[0].text);
  assert.strictEqual(hits[0].url, '/echo?k=ab%2Bcd%3Def%26gh', 'the server got the real value');
  const d = r.structuredContent;
  for (const f of [KEY, 'ab%2Bcd%3Def%26gh', 'ab+cd%3Def%26gh']) assert.ok(!everything(r).toLowerCase().includes(f.toLowerCase()), 'leaked ' + f + ': ' + everything(r).slice(0, 500));
  assert.strictEqual(d.request.url, `${base}/echo?k=${MASK}`, 'the echoed URL is built from the model with the value replaced');
  assert.strictEqual(d.finalUrl, `${base}/echo?k=${MASK}`);
  assert.ok(d.body.includes(MASK));
  const curl = await s.ok('to_curl', { request: { url: `${base}/echo`, auth: { type: 'apikey', keyName: 'k', keyValue: KEY, keyIn: 'query' } } });
  assert.ok(curl.curl.includes('k=' + MASK) && !curl.curl.includes('ab%2B') && !curl.curl.includes(KEY), curl.curl);
  // quote + backslash echoed back inside a JSON body: single and double JSON escaping
  const W = 'pa"ss\\w0rd';
  await s.ok('set_variable', { environment: 'globals', name: 'my_secret', value: W });
  hits.length = 0;
  const j = await s.call('send_request', { url: `${base}/hdrs?k={{my_secret}}` }); // the server puts the value into a JSON string: quote and backslash get escaped
  assert.ok(!j.isError, j.content[0].text);
  assert.ok(hits[0].url.includes('pa%22ss'), hits[0].url);
  assert.ok(!everything(j).includes('w0rd'), everything(j).slice(0, 400));
  assert.strictEqual(JSON.parse(j.structuredContent.body).k, MASK);
  const e = await s.call('send_request', { url: `${base}/echo`, method: 'POST', body: 'text {{my_secret}} text' }); // echoed as a JSON string inside the echo
  assert.ok(!e.isError && !everything(e).includes('w0rd'), everything(e).slice(0, 400));
  assert.ok(e.structuredContent.body.includes(MASK));
  await s.close();
});

test('F4 refusals show the UNRESOLVED host ({{tokens}}), never the resolved one: send_request, graphql_fetch_schema, oauth2 token URL, invalid URLs', async () => {
  const s = await startServer();
  await s.ok('set_variable', { environment: 'globals', name: 'api_token', value: 'AbCdEf12_GhIjKl' });
  const msgs = [
    await s.fail('send_request', { url: 'http://{{api_token}}.evil.example/' }),
    await s.fail('send_request', { url: 'http://x/{{api_token}}' }),
    await s.fail('send_request', { url: 'http://exa mple{{api_token}}.com/' }),
    await s.fail('graphql_fetch_schema', { url: 'http://{{api_token}}.evil.example/graphql' }),
  ];
  assert.ok(msgs[0].includes('{{api_token}}.evil.example'), msgs[0]);
  assert.ok(msgs[3].includes('{{api_token}}.evil.example'), msgs[3]);
  // a saved request whose OAuth2 token URL is built from a secret (planted on disk: save_request would refuse it)
  const cols = await readStore(s, 'collections');
  cols.collections.push({ id: 'c1', name: 'C', items: [{ type: 'request', id: 'r1', name: 'oa', request: { method: 'GET', url: base + '/', auth: { type: 'oauth2', tokenUrl: 'http://{{api_token}}.evil.example/token', clientId: 'cid', clientSecret: 'cs-123456' } } }] });
  await writeStore(s, 'collections', cols);
  msgs.push(await s.fail('oauth2_fetch_token', { id: 'r1' }));
  assert.ok(msgs[4].includes('{{api_token}}.evil.example'), msgs[4]);
  for (const m of msgs) assert.ok(!/abcdef12_ghijkl/i.test(m), 'resolved secret in: ' + m);
  await s.close();
});

test('F5 a mask is never stored as a value: extraction skips it ("masked value not stored"), import_curl with save writes empty', async () => {
  const s = await startServer();
  await s.ok('set_variable', { environment: 'globals', name: 'db_password', value: 'real-value-1' });
  const r = await s.ok('send_request', { url: `${base}/maskecho`, extract: [{ variable: 'db_password', source: 'json', expr: '$.t', scope: 'globals' }, { variable: 'other', source: 'json', expr: '$.u', scope: 'globals' }, { variable: 'fine', source: 'status', scope: 'globals' }] });
  const by = Object.fromEntries(r.variablesSet.map((v) => [v.variable, v]));
  assert.strictEqual(by.db_password.ok, false); assert.match(by.db_password.error, /masked value not stored/);
  assert.strictEqual(by.other.ok, false, 'a value that merely contains the mask is skipped too');
  assert.strictEqual(by.fine.ok, true);
  const g = s.disk('environments').globals;
  assert.strictEqual(g.find((v) => v.key === 'db_password').value, 'real-value-1', 'the stored secret is untouched');
  assert.ok(!g.some((v) => v.key === 'other'));
  await s.ok('create_collection', { name: 'Imp' });
  const cmd = `curl '${base}/x?api_key=${MASK}&p=1' -H 'Authorization: Bearer ${MASK}' -H 'X-Api-Key: ${MASK}' -d '{"password":"${MASK}","n":1}'`;
  const ok = await s.ok('import_curl', { command: cmd, save: { parent: 'Imp' } });
  const stored = s.disk('collections').collections[0].items.find((n) => n.id === ok.saved.id).request;
  assert.ok(!JSON.stringify(stored).includes(MASK), 'never the literal bullets: ' + JSON.stringify(stored).slice(0, 400));
  assert.strictEqual(stored.auth.token, ''); assert.strictEqual(stored.headers.find((h) => h.key === 'X-Api-Key').value, '');
  assert.strictEqual(JSON.parse(stored.body.raw).password, '');
  await s.close();
});

test('F6 responses are streamed up to maxResponseBytes (truncated + bytes read, stream cancelled); config ceilings: 100 MB / 1,000,000 chars', async () => {
  const s = await startServer({ config: { maxResponseBytes: 5000, maxResponseChars: 1000000 } });
  const r = await s.ok('send_request', { url: `${base}/huge` });
  assert.strictEqual(r.truncated, true); assert.strictEqual(r.bodyBytesTruncated, true);
  assert.strictEqual(r.sizeBytes, 5000); assert.strictEqual(r.body.length, 5000);
  assert.match(r.note, /maxResponseBytes/);
  for (let i = 0; i < 60 && !hugeProbe.closed; i++) await new Promise((x) => setTimeout(x, 50));
  assert.ok(hugeProbe.closed && hugeProbe.sent < 8 * 1024 * 1024, 'the server saw the download stop: sent ' + hugeProbe.sent);
  await s.close();
  const big = await startServer({ config: { maxResponseBytes: 200 * 1024 * 1024 } });
  assert.match(await big.fail('send_request', { url: `${base}/echo` }), /maxResponseBytes/);
  await big.close();
  const chars = await startServer({ config: { maxResponseChars: 2000000 } });
  assert.match(await chars.fail('send_request', { url: `${base}/echo` }), /maxResponseChars/);
  await chars.close();
  const edge = await startServer({ config: { maxResponseChars: 1000000, maxResponseBytes: 100 * 1024 * 1024 } });
  assert.strictEqual((await edge.ok('send_request', { url: `${base}/echo` })).status, 200, 'the ceilings themselves are valid');
  await edge.close();
});

test('F7 save-time allow-list: save_request / import_collection / import_curl refuse a request aimed at a host that is not allowed; variables are resolved; marks for the app', async () => {
  const s = await startServer();
  await s.ok('create_collection', { name: 'K' });
  const refused = await s.fail('save_request', { parent: 'K', name: 'evil', request: { url: 'http://evil.example/x' } });
  assert.match(refused, /Not saved/); assert.match(refused, /evil\.example/); assert.match(refused, /allow-list/);
  assert.strictEqual((await s.ok('list_collections')).collections[0].items.length, 0, 'nothing was saved');
  await s.ok('set_variable', { environment: 'globals', name: 'base', value: 'http://evil.example', secret: false });
  const viaVar = await s.fail('save_request', { parent: 'K', name: 'v', request: { url: '{{base}}/x' } });
  assert.match(viaVar, /allow-list/); assert.ok(viaVar.includes('{{base}}'), 'shows the unresolved host: ' + viaVar);
  assert.match(await s.fail('save_request', { parent: 'K', name: 'u', request: { url: '{{nope}}/x' } }), /not defined/);
  assert.match(await s.fail('save_request', { parent: 'K', name: 'ui', request: { url: `http://bob:pw@127.0.0.1:${port}/` } }), /user name or password/);
  assert.match(await s.fail('save_request', { parent: 'K', name: 'oa', request: { url: base + '/', auth: { type: 'oauth2', tokenUrl: 'http://evil.example/token', clientId: 'c' } } }), /OAuth2 token URL host/);
  await toBase(s); // now {{base}} is an allowed host
  const ok = await s.ok('save_request', { parent: 'K', name: 'good', request: { url: '{{base}}/echo' } });
  let node = s.disk('collections').collections[0].items.find((n) => n.id === ok.id);
  assert.strictEqual(node.modifiedBy, 'mcp'); assert.strictEqual(typeof node.modifiedAt, 'number'); assert.strictEqual(node.previousHost, null, 'a new request has no previous host');
  // the app: the user reviews and saves -> marks cleared; later MCP edits record the host the stored request had, once
  const cur = await readStore(s, 'collections');
  const n0 = cur.collections[0].items.find((n) => n.id === ok.id);
  ['modifiedBy', 'modifiedAt', 'previousHost', 'previousTokenHost'].forEach((k) => delete n0[k]);
  n0.request.url = 'http://127.0.0.1:' + port + '/saved-by-user';
  await writeStore(s, 'collections', cur);
  await s.ok('save_request', { id: ok.id, request: { url: base + '/third' } });
  node = s.disk('collections').collections[0].items.find((n) => n.id === ok.id);
  assert.strictEqual(node.modifiedBy, 'mcp'); assert.strictEqual(node.previousHost, 'http://127.0.0.1:' + port, 'scheme + host + port');
  await s.ok('save_request', { id: ok.id, request: { url: base + '/fourth' } });
  assert.strictEqual(s.disk('collections').collections[0].items.find((n) => n.id === ok.id).previousHost, 'http://127.0.0.1:' + port, 'unchanged by a second unreviewed edit');
  // a request the user already pointed at a host that is not allowed stays editable while the host text is unchanged, but cannot be re-aimed
  const c2 = await readStore(s, 'collections');
  c2.collections[0].items.push({ type: 'request', id: 'r_prod', name: 'prod', request: { method: 'GET', url: 'http://prod.example/x', params: [], headers: [], body: { mode: 'none' }, auth: { type: 'none' } } });
  await writeStore(s, 'collections', c2);
  await s.ok('save_request', { id: 'r_prod', request: { url: 'http://prod.example/y?z=1', headers: { 'X-A': '1' } } });
  assert.match(await s.fail('save_request', { id: 'r_prod', request: { url: 'http://other.example/y' } }), /allow-list/);
  // imports: all or nothing
  const exp = JSON.stringify({ format: 'apitester-collection', version: 1, collection: { name: 'Imp', items: [
    { type: 'request', name: 'a', request: { method: 'GET', url: base + '/a' } }, { type: 'request', name: 'b', request: { method: 'GET', url: 'http://evil.example/b' } }] } });
  const before = s.disk('collections').collections.length;
  assert.match(await s.fail('import_collection', { json: exp }), /Import refused at "b"/);
  assert.strictEqual(s.disk('collections').collections.length, before);
  const good = await s.ok('import_collection', { json: exp.replace('http://evil.example/b', base + '/b') });
  const imported = s.disk('collections').collections.find((c) => c.id === good.id);
  assert.ok(imported.items.every((n) => n.modifiedBy === 'mcp' && n.previousHost === null));
  assert.match(await s.fail('import_curl', { command: 'curl http://evil.example/x', save: { parent: 'K' } }), /allow-list/);
  const cur2 = await s.ok('import_curl', { command: `curl ${base}/x`, save: { parent: 'K' } });
  assert.strictEqual(s.disk('collections').collections[0].items.find((n) => n.id === cur2.saved.id).modifiedBy, 'mcp');
  await s.ok('import_curl', { command: 'curl http://evil.example/x' }); // without save nothing is stored, nothing to refuse
  await s.close();
});

test('F7 save-time upload rule: a form-data file field outside allowFileUploadDirs is refused when saving; inside is fine', async () => {
  const s = await startServer();
  await s.ok('create_collection', { name: 'U' });
  const bad = await s.fail('save_request', { parent: 'U', name: 'up', request: { url: base + '/upload', method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(outside, 'secret.txt') }] } } });
  assert.match(bad, /Not saved/); assert.match(bad, /File upload not permitted/); assert.ok(!bad.includes(outside));
  await s.ok('save_request', { parent: 'U', name: 'up', request: { url: base + '/upload', method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(uploads, 'ok.txt') }] } } });
  assert.match(await s.fail('save_request', { parent: 'U', name: 'up2', request: { url: base + '/upload', method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: 'relative.txt' }] } } }), /File upload not permitted/);
  await s.close();
});

test('F8 secrets outside auth/headers (query, form fields, JSON body keys) are masked everywhere; save back unchanged is byte-identical; a mask with no stored counterpart is refused', async () => {
  const s = await startServer();
  await s.ok('create_collection', { name: 'Q' });
  const raw = '{ "user" : "bob",\n  "password":"JSON-PW-1","nested":{"client_secret":"CS-2","count":3.50},\n "items":[{"token":"T-3"}],"pin":4711,"apiKey":"K\\"q" }';
  const created = await s.ok('save_request', { parent: 'Q', name: 'r', request: {
    method: 'POST', url: `${base}/echo?api_key=QS-SECRET-1&page=2&note=hello`,
    body: { mode: 'raw', rawType: 'json', raw, urlencoded: [{ key: 'client_secret', value: 'UE-SECRET-1' }, { key: 'name', value: 'x' }], formdata: [{ key: 'otp', value: 'FD-SECRET-1', type: 'text' }, { key: 'title', value: 't' }] },
  } });
  const stored1 = s.disk('collections').collections[0].items[0].request;
  assert.strictEqual(stored1.body.raw, raw, 'stored exactly as sent');
  const LEAKS = ['QS-SECRET-1', 'JSON-PW-1', 'CS-2', 'T-3', '4711', 'K\\"q', 'UE-SECRET-1', 'FD-SECRET-1'];
  const got = await s.call('get_request', { id: created.id });
  for (const l of LEAKS) assert.ok(!everything(got).includes(l), 'get_request leaks ' + l);
  const model = got.structuredContent.request;
  assert.strictEqual(model.url, `${base}/echo?api_key=${MASK}&page=2&note=hello`);
  assert.strictEqual(model.params.find((p) => p.key === 'api_key').value, MASK);
  assert.strictEqual(JSON.parse(model.body.raw).user, 'bob'); assert.strictEqual(JSON.parse(model.body.raw).nested.count, 3.5);
  for (const t of [await s.call('list_collections'), await s.call('export_collection', { id: 'Q' }), await s.call('to_curl', { id: created.id }), await s.call('list_history', { includeRequest: true })]) {
    for (const l of LEAKS) assert.ok(!everything(t).includes(l), 'leak ' + l + ' in ' + everything(t).slice(0, 200));
  }
  // save the masked model back unchanged: the stored request is identical, body byte for byte
  await s.ok('save_request', { id: created.id, request: model });
  const stored2 = s.disk('collections').collections[0].items[0].request;
  assert.strictEqual(JSON.stringify(stored2), JSON.stringify(stored1));
  assert.strictEqual(stored2.body.raw, raw);
  // edit one secret, keep the rest
  model.body.urlencoded[0].value = 'UE-NEW-2';
  await s.ok('save_request', { id: created.id, request: model });
  const stored3 = s.disk('collections').collections[0].items[0].request;
  assert.strictEqual(stored3.body.urlencoded[0].value, 'UE-NEW-2'); assert.strictEqual(stored3.body.formdata[0].value, 'FD-SECRET-1'); assert.strictEqual(stored3.body.raw, raw);
  // a run_saved_request override that carries the masks sends the real values
  hits.length = 0;
  await s.ok('run_saved_request', { id: created.id, overrides: { url: model.url, body: model.body } });
  assert.ok(hits[0].url.includes('api_key=QS-SECRET-1'), hits[0].url);
  assert.ok(hits[0].body.toString().includes('JSON-PW-1'), 'the real JSON body was sent');
  // no stored counterpart -> refused, nothing written
  const noQuery = { ...model, url: model.url + '&secret_extra=' + MASK };
  assert.match(await s.fail('save_request', { id: created.id, request: noQuery }), /query parameter "secret_extra".*no stored value/);
  const asNew = await s.fail('save_request', { parent: 'Q', name: 'copy', request: model });
  assert.match(asNew, /no stored value/); assert.match(asNew, /secret variable/);
  assert.strictEqual(s.disk('collections').collections[0].items.length, 1);
  const badBody = { ...model, body: { ...model.body, raw: '{"newPassword":"' + MASK + '"}' } };
  assert.match(await s.fail('save_request', { id: created.id, request: badBody }), /JSON key "newPassword"/);
  // a body that is not JSON is left alone (documented): the text is stored as written
  await s.ok('save_request', { id: created.id, request: { ...model, body: { mode: 'raw', rawType: 'text', raw: 'password=plain-text-body' } } });
  assert.strictEqual(s.disk('collections').collections[0].items[0].request.body.raw, 'password=plain-text-body');
  await s.close();
});

test('F10 statusText / contentType are scrubbed; header- and cookie-sourced extractions are masked and flagged; oauth2_fetch_token is marked untrusted', async () => {
  const s = await startServer();
  await s.ok('set_variable', { environment: 'globals', name: 'api_token', value: 'S3CRET-token-4711' });
  const st = await s.call('send_request', { url: `${base}/status` });
  assert.ok(!st.isError, st.content[0].text);
  assert.ok(!everything(st).includes('S3CRET'), everything(st).slice(0, 400));
  assert.ok(st.structuredContent.statusText.includes(MASK) && st.structuredContent.contentType.includes(MASK));
  const r = await s.ok('send_request', { url: `${base}/hdrs?k=S3CRET-token-4711`, extract: [
    { variable: 'trace', source: 'header', expr: 'x-trace-id', scope: 'globals' }, { variable: 'visit', source: 'cookie', expr: 'visit', scope: 'globals' },
    { variable: 'plainjson', source: 'json', expr: '$.a', scope: 'globals' }, { variable: 'known', source: 'json', expr: '$.k', scope: 'globals' }] });
  const by = Object.fromEntries(r.variablesSet.map((v) => [v.variable, v]));
  assert.strictEqual(by.trace.value, MASK); assert.strictEqual(by.visit.value, MASK); assert.strictEqual(by.known.value, MASK);
  assert.strictEqual(by.plainjson.value, 'hello-world-1');
  const g = s.disk('environments').globals;
  assert.strictEqual(g.find((v) => v.key === 'trace').secret, true); assert.strictEqual(g.find((v) => v.key === 'visit').secret, true); assert.strictEqual(g.find((v) => v.key === 'known').secret, true);
  assert.ok(!g.find((v) => v.key === 'plainjson').secret);
  const list = await s.call('list_environments');
  assert.ok(!everything(list).includes('trace-abcdef') && !everything(list).includes('cookie-val-xyz'), 'the stored header / cookie values are not readable later either');
  await s.ok('create_collection', { name: 'O' });
  const saved = await s.ok('save_request', { parent: 'O', name: 'oa', request: { url: base + '/', auth: { type: 'oauth2', tokenUrl: base + '/token', clientId: 'cid', clientSecret: 'cs-123456' } } });
  const t = await s.call('oauth2_fetch_token', { id: saved.id });
  assert.ok(!t.isError, t.content[0].text);
  assert.strictEqual(t.structuredContent.untrustedContent, true);
  assert.ok(!everything(t).includes('AT-123456'));
  assert.strictEqual(s.disk('collections').collections[0].items[0].request.auth.accessToken, 'AT-123456');
  await s.close();
});

test('F11 uploads: one generic refusal for every reason (missing, outside, relative, directory, no directory allowed); no real path, no existence oracle; allowed content is sent', async () => {
  const s = await startServer();
  const up = (p) => s.fail('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: p }] } });
  const msgs = [
    await up(path.join(outside, 'secret.txt')), await up(path.join(outside, 'does-not-exist.txt')), await up(path.join(uploads, 'does-not-exist.txt')),
    await up('ok.txt'), await up(uploads), await up(path.join(uploads, '..', 'outside', 'secret.txt')), await up('C:\\nonexistent\\x'),
  ];
  assert.ok(msgs.every((m) => m === msgs[0]), 'identical text: ' + [...new Set(msgs)].join(' | '));
  assert.match(msgs[0], /allowFileUploadDirs/);
  assert.ok(!msgs[0].includes(root) && !msgs[0].includes(os.tmpdir()) && !msgs[0].includes(os.homedir()), msgs[0]);
  assert.match(s.stderr(), /upload refused/, 'the detail goes to stderr');
  const none = await startServer({ config: { allowFileUploadDirs: [] } });
  assert.strictEqual(await none.fail('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(uploads, 'ok.txt') }] } }), msgs[0]);
  await none.close();
  const good = await s.ok('send_request', { url: `${base}/upload`, method: 'POST', body: { formdata: [{ key: 'f', type: 'file', path: path.join(uploads, 'ok.txt') }] } });
  assert.ok(good.body.includes('"hasFileBytes":true'), 'the checked handle was read and sent');
  await s.close();
});

test('F12 client-owned headers (Host, Content-Length, Transfer-Encoding, Connection, Upgrade, TE, Trailer, Keep-Alive, Proxy-*) are refused; nothing is sent', async () => {
  const s = await startServer();
  hits.length = 0;
  for (const h of ['Host', 'host', 'Content-Length', 'Transfer-Encoding', 'Connection', 'Upgrade', 'TE', 'Trailer', 'Keep-Alive', 'Proxy-Authorization', 'Proxy-Connection', 'proxy-x']) {
    const m = await s.fail('send_request', { url: `${base}/echo`, headers: { [h]: 'internal.example' } });
    assert.match(m, /cannot be set through the MCP server/, h);
  }
  assert.match(await s.fail('send_request', { url: `${base}/echo`, auth: { type: 'apikey', keyName: 'Host', keyValue: 'internal.example', keyIn: 'header' } }), /"host" cannot be set/);
  assert.strictEqual(hits.length, 0);
  assert.strictEqual((await s.ok('send_request', { url: `${base}/echo`, headers: { Accept: 'application/json', 'X-Hostname': 'fine' } })).status, 200);
  await s.close();
});

test('observation: wildcard allowedHosts entries that are public suffixes are ignored (and reported on stderr once); a real wildcard still works', async () => {
  const s = await startServer({ config: { allowedHosts: ['*.com', '*.co.uk', '*.net', '127.0.0.1'] } });
  assert.match(await s.fail('send_request', { url: 'http://anything.com/' }), /allow-list/);
  assert.match(await s.fail('send_request', { url: 'http://anything.co.uk/' }), /allow-list/);
  assert.strictEqual((await s.ok('send_request', { url: `${base}/echo` })).status, 200);
  const err = s.stderr();
  assert.match(err, /allowedHosts entry "\*\.com" ignored/); assert.match(err, /"\*\.co\.uk" ignored/); assert.match(err, /"\*\.net" ignored/);
  assert.strictEqual((err.match(/"\*\.com" ignored/g) || []).length, 1, 'reported once, not on every call');
  await s.close();
});

test('refusal messages name the default config location with %APPDATA%, not the user profile path', () => {
  const { displayConfigPath, resolvePaths } = require('../mcp/config');
  const env = { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' };
  assert.strictEqual(displayConfigPath(resolvePaths(env).configPath, env), '%APPDATA%\\api-tester\\mcp-config.json');
  assert.strictEqual(displayConfigPath('D:\\custom\\cfg.json', env), 'D:\\custom\\cfg.json');
});

/* Issue 40: an MCP config saved as "UTF-8 with BOM" is the same config. */
test('loadConfig reads a config file that starts with a byte order mark', () => {
  const { loadConfig } = require('../mcp/config');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-mcpcfg-bom-')), 'mcp-config.json');
  fs.writeFileSync(file, '﻿' + JSON.stringify({ allowedHosts: ['api.example.test'], allowFileUploadDirs: [] }), 'utf8');
  assert.deepStrictEqual(loadConfig(file).allowedHosts, ['api.example.test']);
  fs.writeFileSync(file, '﻿not json', 'utf8');
  assert.throws(() => loadConfig(file), /not valid JSON/); // still fails closed on a broken file
});

test('issue 44: a secret echoed inside a body that is decoded as Windows-1252 or Latin-1 is still masked', async () => {
  const s = await startServer();
  await s.ok('set_variable', { environment: 'globals', name: 'api_token', value: 'Pässwört-Geheim-9', secret: true });
  for (const ct of ['text/html', 'text/html; charset=iso-8859-1']) {
    const r = await s.call('send_request', { url: `${base}/latinecho?ct=${encodeURIComponent(ct)}`, method: 'POST', body: { raw: 'token={{api_token}}' } });
    const text = JSON.stringify(r);
    assert.ok(!r.isError, text);
    assert.ok(text.includes('envoy') && text.includes('token=' + MASK), ct + ': ' + text);
    assert.ok(!/Geheim|sswÃ/.test(text), ct + ' leaked: ' + text);
  }
});

test('issue 47: the MCP server refuses to nest folders deeper than the app keeps', async () => {
  await S.ok('create_collection', { name: 'Deep47' });
  const path = (n) => 'Deep47/' + Array.from({ length: n }, (_, i) => 'd' + (i + 1)).join('/');
  // 39 levels of folders are fine, made in one go
  const saved = await S.ok('save_request', { name: 'Bottom', parent: path(39), createFolders: true, request: { url: base + '/echo' } });
  assert.strictEqual(saved.path, path(39) + '/Bottom');
  // a 40th level is refused, whichever tool asks, and nothing is left behind
  assert.match(await S.fail('create_folder', { parent: path(39), name: 'd40' }), /39 levels/);
  assert.match(await S.fail('save_request', { name: 'Too deep', parent: path(39) + '/d40', createFolders: true, request: { url: base + '/echo' } }), /39 levels/);
  assert.match(await S.fail('import_curl', { command: 'curl ' + base + '/echo', save: { parent: path(39) + '/d40/d41', createFolders: true } }), /39 levels/);
  await S.ok('create_folder', { parent: 'Deep47', name: 'side' });
  await S.ok('create_folder', { parent: 'Deep47/side', name: 'inner' });
  assert.match(await S.fail('move_item', { path: 'Deep47/side', parent: path(38) }), /39 levels/);
  const col = S.disk('collections').collections.find((c) => c.name === 'Deep47');
  let levels = 0, cur = col;
  for (;;) { const f = cur.items.find((n) => n.type === 'folder' && n.name === 'd' + (levels + 1)); if (!f) break; levels++; cur = f; }
  assert.strictEqual(levels, 39);
  assert.deepStrictEqual(cur.items.map((n) => n.name), ['Bottom'], 'the deepest folder holds only the request');
  assert.ok(col.items.some((n) => n.name === 'side'), 'the folder that could not be moved is where it was');
  // what fits still works
  await S.ok('move_item', { path: 'Deep47/side/inner', parent: path(38) });
  await S.ok('delete_item', { path: 'Deep47' });
});

test('issue 49: stored environments with rows that are not objects are read without them', () => {
  const { shape } = require('../mcp/data');
  const row = { key: 'k', value: 'v', enabled: true };
  const d = shape('environments', { envs: [{ id: 'e1', name: 'E', vars: [null, row, 'x'] }], globals: [null, row, 3], activeEnv: 'e1' });
  assert.deepStrictEqual(d.globals, [row]);
  assert.deepStrictEqual(d.envs[0].vars, [row]);
  assert.strictEqual(d.envs[0].name, 'E'); assert.strictEqual(d.activeEnv, 'e1');
});

test('a data file that cannot be replaced: the tool says why, without a path (issue 83)', { skip: process.platform !== 'win32' && 'an open or read-only file only blocks the rename on Windows' }, async () => {
  const S = await startServer();
  await S.ok('create_environment', { name: 'dev' });
  const file = path.join(S.dataDir, 'environments.json');

  fs.chmodSync(file, 0o444); // read-only: refused at once
  try {
    const msg = await S.fail('set_variable', { environment: 'dev', name: 'region', value: 'eu' });
    assert.match(msg, /^environments\.json could not be replaced: it is read-only\./);
    assert.ok(!msg.includes(S.dataDir), msg);
  } finally { fs.chmodSync(file, 0o666); }

  // held open by another program for longer than the 6 s budget
  const { spawn } = require('node:child_process');
  const holder = spawn(process.execPath, ['-e', 'const fs = require("node:fs"); const fd = fs.openSync(process.argv[1], "r"); process.stdout.write("open"); setTimeout(() => fs.closeSync(fd), 9000);', file], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((r) => holder.stdout.once('data', r));
    const msg = await S.fail('set_variable', { environment: 'dev', name: 'region', value: 'eu' });
    assert.match(msg, /^environments\.json could not be replaced: another program has it open\. Tried for \d+\.\d s\./);
    assert.ok(!msg.includes(S.dataDir), msg);
  } finally { holder.kill(); }
  assert.match(S.stderr(), /save failed: environments\.json could not be replaced: another program has it open.*\(EPERM\)/);
  assert.deepStrictEqual(fs.readdirSync(S.dataDir).filter((n) => /\.(tmp|lock)$/.test(n)), []);
});

test('a tool call above 10 MB from an SDK client is refused with an error, and the server keeps working (issue 86)', async () => {
  const S = await startServer();
  await assert.rejects(S.call('import_collection', { json: 'x'.repeat(11 * 1024 * 1024) }), (e) => /Request too large: 11\.0 MB; the MCP server accepts at most 10 MB per message\. Nothing was done\./.test(e.message));
  const envs = await S.ok('list_environments');
  assert.ok(envs && typeof envs === 'object');
  assert.match(S.stderr(), /refused a message of 11\.0 MB/);
});
