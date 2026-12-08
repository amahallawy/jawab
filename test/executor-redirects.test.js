const test = require('node:test');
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

const spec = (over) => ({ method: 'GET', url: base + '/', headers: [], body: { mode: 'none' }, timeoutMs: 5000, followRedirects: true, ...over });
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

test('without the option the executor behaves as before (fetch follows)', async () => {
  const r = await executeRequest(spec({ url: base + '/r301' }));
  assert.strictEqual(r.status, 200); assert.strictEqual(r.redirects, undefined);
});

test('F6 a redirect response body is cancelled, not drained (an endless body cannot stall the request)', async () => {
  const t0 = Date.now();
  const r = await executeRequest(spec({ url: base + '/r-endless', timeoutMs: 8000 }), { redirects: allowAll });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.body, 'final');
  assert.ok(Date.now() - t0 < 3000, 'took ' + (Date.now() - t0) + ' ms');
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
