const test = require('node:test');
const { assertUnder } = require('./slow');
const assert = require('node:assert');
const http = require('node:http');
const { executeRequest, PolicyError } = require('../lib/executor');

let server, base;
const seen = [];
test.before(async () => {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      seen.push({ method: req.method, path: u.pathname, auth: req.headers.authorization || null, ct: req.headers['content-type'] || null, body: Buffer.concat(chunks).toString() });
      const redirect = (code, to) => { res.statusCode = code; res.setHeader('location', to); res.end(); };
      if (u.pathname === '/r301') return redirect(301, '/final');
      if (u.pathname === '/r303') return redirect(303, '/final');
      if (u.pathname === '/r307') return redirect(307, '/final');
      if (u.pathname === '/loop') return redirect(302, '/loop?n=' + (Number(u.searchParams.get('n') || 0) + 1));
      if (u.pathname === '/r-endless') { // a redirect whose body never ends: reading it would hang until the timeout
        res.statusCode = 302; res.setHeader('location', '/final'); res.write('x'.repeat(1024));
        const t = setInterval(() => { if (!res.writableEnded) res.write('x'.repeat(1024)); }, 20);
        res.on('close', () => clearInterval(t));
        return;
      }
      if (u.pathname === '/other') return redirect(302, 'http://localhost:' + server.address().port + '/final');
      res.setHeader('content-type', 'text/plain'); res.end('final');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => server.close());

const spec = (over) => ({ method: 'GET', url: base + '/', headers: [], body: { mode: 'none' }, timeoutMs: 30000, followRedirects: true, ...over });
const allowAll = { max: 5, check: async () => {} };

test('manual mode follows redirects, reports the chain and the final URL', async () => {
  seen.length = 0;
  const r = await executeRequest(spec({ url: base + '/r301' }), { redirects: allowAll });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body, 'final');
  assert.strictEqual(r.finalUrl, base + '/final');
  assert.deepStrictEqual(r.redirects, [{ status: 301, from: base + '/r301', to: base + '/final' }]);
});

test('POST: 301/303 become GET without body or content-type, 307 keeps method and body', async () => {
  const post = (p) => spec({ method: 'POST', url: base + p, headers: [['Content-Type', 'application/json']], body: { mode: 'raw', raw: '{"a":1}' } });
  seen.length = 0;
  await executeRequest(post('/r301'), { redirects: allowAll });
  assert.deepStrictEqual(seen.map((s) => [s.method, s.path, s.body, s.ct]), [['POST', '/r301', '{"a":1}', 'application/json'], ['GET', '/final', '', null]]);
  seen.length = 0;
  await executeRequest(post('/r303'), { redirects: allowAll });
  assert.deepStrictEqual(seen.map((s) => [s.method, s.path]), [['POST', '/r303'], ['GET', '/final']]);
  seen.length = 0;
  await executeRequest(post('/r307'), { redirects: allowAll });
  assert.deepStrictEqual(seen.map((s) => [s.method, s.path, s.body]), [['POST', '/r307', '{"a":1}'], ['POST', '/final', '{"a":1}']]);
});

test('check() runs for the first URL and every hop; a refusal stops before that hop is requested', async () => {
  const checked = [];
  const check = async (url, hop) => { checked.push(hop + ' ' + url); if (hop === 1) throw new PolicyError('hop refused: ' + url, 'HOST_NOT_ALLOWED'); };
  seen.length = 0;
  const r = await executeRequest(spec({ url: base + '/r301' }), { redirects: { max: 5, check } });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'HOST_NOT_ALLOWED'); assert.match(r.error, /hop refused/);
  assert.deepStrictEqual(checked, ['0 ' + base + '/r301', '1 ' + base + '/final']);
  assert.deepStrictEqual(seen.map((s) => s.path), ['/r301'], 'the refused hop was never requested');
});

test('max hops, followRedirects:false, and credentials dropped on a cross-origin hop', async () => {
  const loop = await executeRequest(spec({ url: base + '/loop' }), { redirects: { max: 3, check: async () => {} } });
  assert.strictEqual(loop.ok, false); assert.strictEqual(loop.code, 'TOO_MANY_REDIRECTS'); assert.match(loop.error, /limit 3/);
  const manual = await executeRequest(spec({ url: base + '/r301', followRedirects: false }), { redirects: allowAll });
  assert.strictEqual(manual.status, 301); assert.deepStrictEqual(manual.redirects, []);
  seen.length = 0; // 127.0.0.1 -> localhost is a different origin
  await executeRequest(spec({ url: base + '/other', headers: [['Authorization', 'Bearer abc'], ['X-Keep', '1']] }), { redirects: allowAll });
  assert.deepStrictEqual(seen.map((s) => [s.path, s.auth]), [['/other', 'Bearer abc'], ['/final', null]]);
});

test('without the option redirects are still followed, and the result has no chain', async () => {
  const r = await executeRequest(spec({ url: base + '/r301' }));
  assert.strictEqual(r.status, 200); assert.strictEqual(r.redirects, undefined);
  assert.strictEqual(r.redirected, true); assert.strictEqual(r.finalUrl, base + '/final');
});

test('F6 a redirect response body is cancelled, not drained (an endless body cannot stall the request)', async () => {
  const t0 = Date.now();
  const r = await executeRequest(spec({ url: base + '/r-endless', timeoutMs: 30000 }), { redirects: allowAll });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.body, 'final');
  assertUnder(Date.now() - t0, 3000);
});

test('cross-origin redirect drops every secret-named header (X-Api-Key, X-Auth-Token, Cookie ...), keeps the rest', async () => {
  const seenHeaders = [];
  const s2 = http.createServer((req, res) => { seenHeaders.push({ path: req.url, h: req.headers }); if (req.url === '/hop') { res.statusCode = 302; res.setHeader('location', 'http://localhost:' + s2.address().port + '/dest'); return res.end(); } res.end('ok'); });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  try {
    const url = 'http://127.0.0.1:' + s2.address().port + '/hop';
    await executeRequest(spec({ url, headers: [['X-Api-Key', 'k1'], ['x-auth-token', 't1'], ['Cookie', 'a=b'], ['My-Session', 's1'], ['X-Signature', 'sig1'], ['X-Keep', 'visible']] }), { redirects: allowAll });
    const first = seenHeaders[0].h, last = seenHeaders[1].h;
    assert.ok(first['x-api-key'] && first['x-auth-token'] && first['cookie'] && first['my-session'] && first['x-signature'], 'sent to the first origin');
    assert.deepStrictEqual(['x-api-key', 'x-auth-token', 'cookie', 'my-session', 'x-signature'].filter((k) => last[k] !== undefined), [], 'none of them cross the origin');
    assert.strictEqual(last['x-keep'], 'visible');
  } finally { s2.closeAllConnections(); s2.close(); }
});

/* ---- one redirect path for every caller (issue #50) ---- */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createHost, validateSpec } = require('../lib/host');
const R = require('../lib/request');

/** A server on 127.0.0.1 whose /hop redirects to the same port on "localhost" (another origin), /same to its own /dest. */
async function twoOrigins(fn) {
  const got = [];
  const s2 = http.createServer((req, res) => {
    got.push({ path: req.url, h: req.headers });
    const to = (loc, code) => { res.statusCode = code || 302; res.setHeader('location', loc); res.end(); };
    if (req.url === '/hop') return to('http://localhost:' + s2.address().port + '/dest');
    if (req.url === '/same') return to('/dest', 307);
    if (req.url === '/to-file') return to('file:///C:/Windows/win.ini');
    if (req.url.startsWith('/loop')) return to('/loop?n=' + got.length);
    res.end('ok');
  });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  try { return await fn('http://127.0.0.1:' + s2.address().port, got); } finally { s2.closeAllConnections(); s2.close(); }
}
const SECRET_HEADERS = [['Authorization', 'Bearer abc'], ['X-Api-Key', 'k1'], ['Cookie', 'a=b'], ['X-Keep', 'visible']];

test('no option: a hop to another origin drops the credential headers, keeps the rest', async () => {
  await twoOrigins(async (b, got) => {
    const r = await executeRequest(spec({ url: b + '/hop', headers: SECRET_HEADERS }));
    assert.strictEqual(r.ok, true, r.error); assert.strictEqual(r.redirected, true);
    assert.match(r.finalUrl, /^http:\/\/localhost:\d+\/dest$/);
    const first = got[0].h, last = got[1].h;
    assert.deepStrictEqual([first.authorization, first['x-api-key'], first.cookie, first['x-keep']], ['Bearer abc', 'k1', 'a=b', 'visible']);
    assert.deepStrictEqual([last.authorization, last['x-api-key'], last.cookie, last['x-keep']], [undefined, undefined, undefined, 'visible']);
  });
});

test('no option: a hop on the same origin keeps every header', async () => {
  await twoOrigins(async (b, got) => {
    await executeRequest(spec({ url: b + '/same', headers: SECRET_HEADERS }));
    const last = got[1].h;
    assert.deepStrictEqual([got[1].path, last.authorization, last['x-api-key'], last.cookie, last['x-keep']], ['/dest', 'Bearer abc', 'k1', 'a=b', 'visible']);
  });
});

test('spec.authHeaders: the header the Auth tab added is dropped on another origin whatever its name', async () => {
  await twoOrigins(async (b, got) => {
    const headers = [['X-Tenant-Ref', 'value-from-auth-tab'], ['X-Keep', 'visible']];
    await executeRequest(spec({ url: b + '/hop', headers, authHeaders: ['x-tenant-ref'] }));
    assert.deepStrictEqual([got[0].h['x-tenant-ref'], got[1].h['x-tenant-ref'], got[1].h['x-keep']], ['value-from-auth-tab', undefined, 'visible']);
    got.length = 0;
    await executeRequest(spec({ url: b + '/hop', headers }), { redirects: allowAll }); // not named: an ordinary header, in either mode
    assert.strictEqual(got[1].h['x-tenant-ref'], 'value-from-auth-tab');
    got.length = 0;
    await executeRequest(spec({ url: b + '/same', headers, authHeaders: ['X-Tenant-Ref'] }));
    assert.strictEqual(got[1].h['x-tenant-ref'], 'value-from-auth-tab');
  });
});

test('no option: 20 hops at most, and a redirect to a non-HTTP address is refused', async () => {
  await twoOrigins(async (b, got) => {
    const loop = await executeRequest(spec({ url: b + '/loop' }));
    assert.deepStrictEqual([loop.ok, loop.code], [false, 'TOO_MANY_REDIRECTS']); assert.match(loop.error, /limit 20/);
    assert.strictEqual(got.length, 21);
    const file = await executeRequest(spec({ url: b + '/to-file' }));
    assert.deepStrictEqual([file.ok, file.code, file.sent], [false, 'BAD_REDIRECT', true]);
    assert.match(file.error, /only http and https/i);
    const off = await executeRequest(spec({ url: b + '/to-file', followRedirects: false }));
    assert.strictEqual(off.status, 302);
  });
});

test('buildSpec names the header the Auth tab adds', () => {
  const build = (o) => R.buildSpec(R.resolveModel(R.normalizeRequest(Object.assign({ url: 'http://h.test' }, o)), {}));
  assert.deepStrictEqual(build({ auth: { type: 'apikey', keyName: 'X-Tenant-Ref', keyValue: 'v', keyIn: 'header' } }).authHeaders, ['X-Tenant-Ref']);
  assert.deepStrictEqual(build({ auth: { type: 'bearer', token: 't' } }).authHeaders, ['Authorization']);
  assert.deepStrictEqual(build({ auth: { type: 'basic', username: 'u', password: 'p' } }).authHeaders, ['Authorization']);
  assert.deepStrictEqual(build({ auth: { type: 'apikey', keyName: 'k', keyValue: 'v', keyIn: 'query' } }).authHeaders, []);
  assert.deepStrictEqual(build({}).authHeaders, []);
  // a row of the Headers tab with the same name wins over the Auth tab's header; it is a credential all the same
  const key = { type: 'apikey', keyName: 'X-Tenant-Ref', keyValue: 'v', keyIn: 'header' };
  for (const row of [{ key: 'X-Tenant-Ref', value: 'typed' }, { key: 'x-tenant-ref', value: 'v' }]) {
    const s = build({ auth: key, headers: [Object.assign({ enabled: true }, row)] });
    assert.deepStrictEqual([s.headers, s.authHeaders], [[[row.key, row.value]], ['X-Tenant-Ref']]);
  }
});

test('a Headers-tab row that replaces the Auth tab header is dropped on another origin too (through lib/host.js)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-redir-'));
  const host = createHost({ dataDir, dialogs: {} });
  try {
    await twoOrigins(async (b, got) => {
      const model = R.normalizeRequest({ url: b + '/hop', headers: [{ key: 'x-tenant-ref', value: 'typed-credential', enabled: true }], auth: { type: 'apikey', keyName: 'X-Tenant-Ref', keyValue: 'from-auth-tab', keyIn: 'header' } });
      await host.call('sendRequest', { requestId: 'r2', spec: R.buildSpec(R.resolveModel(model, {})) });
      assert.deepStrictEqual([got[0].h['x-tenant-ref'], got[1].h['x-tenant-ref']], ['typed-credential', undefined]);
    });
  } finally { host.dispose(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('headers dropped on the way out are not sent again: not on a later same-origin hop, not back on the first origin', async () => {
  const got = [];
  const mk = (name) => http.createServer((req, res) => {
    got.push([name, req.url, req.headers.authorization || null, req.headers['x-api-key'] || null, req.headers['x-keep'] || null]);
    const to = (loc) => { res.statusCode = 302; res.setHeader('location', loc); res.end(); };
    if (req.url === '/start') return to('http://127.0.0.1:' + sb.address().port + '/back'); // same host, other port: another origin
    if (req.url === '/back') return to('/mid'); // a same-origin hop after the cross-origin one: nothing may come back here
    if (req.url === '/mid') return to('http://127.0.0.1:' + sa.address().port + '/end');
    res.end('ok');
  });
  const sa = mk('A'), sb = mk('B');
  await new Promise((r) => sa.listen(0, '127.0.0.1', r));
  await new Promise((r) => sb.listen(0, '127.0.0.1', r));
  try {
    const r = await executeRequest(spec({ url: 'http://127.0.0.1:' + sa.address().port + '/start', headers: [['Authorization', 'Bearer abc'], ['X-Api-Key', 'k1'], ['X-Keep', 'visible']] }));
    assert.strictEqual(r.ok, true, r.error);
    assert.deepStrictEqual(got, [['A', '/start', 'Bearer abc', 'k1', 'visible'], ['B', '/back', null, null, 'visible'], ['B', '/mid', null, null, 'visible'], ['A', '/end', null, null, 'visible']]);
  } finally { sa.closeAllConnections(); sb.closeAllConnections(); sa.close(); sb.close(); }
});

test('the app path (lib/host.js) carries authHeaders and applies the same rule', async () => {
  assert.deepStrictEqual(validateSpec(spec({ authHeaders: ['X-Tenant-Ref'] })).authHeaders, ['X-Tenant-Ref']);
  assert.deepStrictEqual(validateSpec(spec()).authHeaders, []);
  for (const bad of ['x', [5], [null], ['a'.repeat(300)], Array.from({ length: 30 }, () => 'h')]) assert.throws(() => validateSpec(spec({ authHeaders: bad })), /authHeaders/);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-redir-'));
  const host = createHost({ dataDir, dialogs: {} });
  try {
    await twoOrigins(async (b, got) => {
      const model = R.normalizeRequest({ url: b + '/hop', headers: [{ key: 'X-Keep', value: 'visible', enabled: true }], auth: { type: 'apikey', keyName: 'X-Tenant-Ref', keyValue: 'from-auth-tab', keyIn: 'header' } });
      const r = await host.call('sendRequest', { requestId: 'r1', spec: R.buildSpec(R.resolveModel(model, {})) });
      assert.strictEqual(r.ok, true, r.error); assert.strictEqual(r.redirected, true);
      assert.deepStrictEqual([got[0].h['x-tenant-ref'], got[1].h['x-tenant-ref'], got[1].h['x-keep']], ['from-auth-tab', undefined, 'visible']);
    });
  } finally { host.dispose(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
