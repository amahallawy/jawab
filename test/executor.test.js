const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { executeRequest } = require('../lib/executor');

let server, base;
const streamProbe = { sent: 0, finished: false, closed: false };

test.before(async () => {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/echo') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ method: req.method, query: Object.fromEntries(u.searchParams), headers: req.headers, body: body.toString('utf8') }));
      }
      if (u.pathname === '/multipart') {
        res.setHeader('content-type', 'application/json');
        const raw = body.toString('latin1');
        return res.end(JSON.stringify({ contentType: req.headers['content-type'], raw }));
      }
      if (u.pathname === '/bytes') { // ?ct=<content type>&hex=<body bytes>
        if (u.searchParams.get('ct')) res.setHeader('content-type', u.searchParams.get('ct'));
        return res.end(Buffer.from(u.searchParams.get('hex'), 'hex'));
      }
      if (u.pathname === '/cookies') {
        res.setHeader('set-cookie', ['a=1; Path=/; HttpOnly', 'b=2; Secure', 'c=3']);
        return res.end('ok');
      }
      if (u.pathname === '/goto') { res.statusCode = 302; res.setHeader('location', u.searchParams.get('to')); return res.end(); }
      if (u.pathname === '/redirect') { res.statusCode = 302; res.setHeader('location', '/echo?from=redirect'); return res.end(); }
      if (u.pathname === '/slow') return; // never answers
      if (u.pathname === '/stream') { // 3 MB, written in 64 KB chunks with back-pressure; remembers whether the client walked away early
        res.setHeader('content-type', 'text/plain');
        const chunk = Buffer.alloc(64 * 1024, 97); let sent = 0, gone = false;
        res.on('close', () => { gone = true; streamProbe.sent = sent; streamProbe.finished = sent >= 3 * 1024 * 1024; streamProbe.closed = true; });
        const pump = () => { while (!gone && sent < 3 * 1024 * 1024) { sent += chunk.length; if (!res.write(chunk)) return res.once('drain', pump); } if (!gone) res.end(); };
        return pump();
      }
      if (u.pathname === '/utf8') { res.setHeader('content-type', 'text/plain; charset=utf-8'); return res.end('é'.repeat(1000)); }
      if (u.pathname === '/binary') { res.setHeader('content-type', 'application/octet-stream'); return res.end(Buffer.from([0, 255, 254, 1, 2, 128])); }
      res.statusCode = 404; res.end('nope');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.closeAllConnections(); server.close(); });

const spec = (o) => ({ method: 'GET', headers: [], body: { mode: 'none' }, timeoutMs: 30000, followRedirects: true, ...o });

test('GET with query and custom headers', async () => {
  const r = await executeRequest(spec({ url: `${base}/echo?a=1&b=two`, headers: [['X-Custom', 'hello'], ['Accept', 'application/json']] }));
  assert.strictEqual(r.ok, true); assert.strictEqual(r.status, 200); assert.strictEqual(r.isBinary, false);
  const j = JSON.parse(r.body);
  assert.deepStrictEqual(j.query, { a: '1', b: 'two' });
  assert.strictEqual(j.headers['x-custom'], 'hello');
  assert.ok(r.timeMs >= 0 && r.sizeBytes === Buffer.byteLength(r.body));
  assert.ok(r.finalUrl.endsWith('/echo?a=1&b=two')); assert.strictEqual(r.redirected, false);
});
test('POST raw JSON', async () => {
  const r = await executeRequest(spec({ method: 'POST', url: `${base}/echo`, headers: [['Content-Type', 'application/json']], body: { mode: 'raw', raw: '{"a":1}' } }));
  const j = JSON.parse(r.body);
  assert.strictEqual(j.method, 'POST'); assert.strictEqual(j.body, '{"a":1}'); assert.strictEqual(j.headers['content-type'], 'application/json');
});
test('urlencoded body', async () => {
  const r = await executeRequest(spec({ method: 'POST', url: `${base}/echo`, body: { mode: 'urlencoded', fields: [{ key: 'a', value: 'x y' }, { key: 'b', value: '&=' }] } }));
  const j = JSON.parse(r.body);
  assert.strictEqual(j.body, 'a=x+y&b=%26%3D');
  assert.match(j.headers['content-type'], /application\/x-www-form-urlencoded/);
});
test('multipart form-data with text field and file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apit-'));
  const file = path.join(dir, 'hello world.txt');
  fs.writeFileSync(file, 'FILE-CONTENT-123');
  try {
    const r = await executeRequest(spec({
      method: 'POST', url: `${base}/multipart`,
      headers: [['Content-Type', 'multipart/form-data']], // must be dropped so the boundary is generated
      body: { mode: 'formdata', fields: [{ key: 'title', type: 'text', value: 'My Title' }, { key: 'upload', type: 'file', path: file }] },
    }));
    const j = JSON.parse(r.body);
    assert.match(j.contentType, /^multipart\/form-data; boundary=/);
    assert.match(j.raw, /name="title"\r\n\r\nMy Title\r\n/);
    assert.match(j.raw, /name="upload"; filename="hello world\.txt"\r\n/);
    assert.match(j.raw, /\r\n\r\nFILE-CONTENT-123\r\n--/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('missing form-data file gives a clear error', async () => {
  const r = await executeRequest(spec({ method: 'POST', url: `${base}/multipart`, body: { mode: 'formdata', fields: [{ key: 'f', type: 'file', path: path.join(os.tmpdir(), 'does-not-exist-xyz.bin') }] } }));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'BAD_REQUEST'); assert.match(r.error, /cannot read file/);
});
test('multiple Set-Cookie headers preserved', async () => {
  const r = await executeRequest(spec({ url: `${base}/cookies` }));
  const sc = r.headers.filter(([k]) => k === 'set-cookie').map(([, v]) => v);
  assert.deepStrictEqual(sc, ['a=1; Path=/; HttpOnly', 'b=2; Secure', 'c=3']);
});
test('redirect followed', async () => {
  const r = await executeRequest(spec({ url: `${base}/redirect` }));
  assert.strictEqual(r.status, 200); assert.strictEqual(r.redirected, true); assert.ok(r.finalUrl.endsWith('/echo?from=redirect'));
});
test('redirect not followed -> 302', async () => {
  const r = await executeRequest(spec({ url: `${base}/redirect`, followRedirects: false }));
  assert.strictEqual(r.ok, true); assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.find(([k]) => k === 'location')[1], '/echo?from=redirect');
});
test('timeout error is distinct from cancel', async () => {
  const r = await executeRequest(spec({ url: `${base}/slow`, timeoutMs: 200 }));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'TIMEOUT'); assert.match(r.error, /timed out/);
});
test('user cancel -> CANCELLED', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 100);
  const r = await executeRequest(spec({ url: `${base}/slow`, timeoutMs: 5000 }), { signal: ac.signal });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'CANCELLED');
});
test('binary body returned as base64', async () => {
  const r = await executeRequest(spec({ url: `${base}/binary` }));
  assert.strictEqual(r.isBinary, true); assert.strictEqual(r.body, Buffer.from([0, 255, 254, 1, 2, 128]).toString('base64')); assert.strictEqual(r.sizeBytes, 6);
});
test('connection refused -> error with code', async () => {
  const tmp = http.createServer(); await new Promise((res) => tmp.listen(0, '127.0.0.1', res));
  const port = tmp.address().port; await new Promise((res) => tmp.close(res)); // now nothing listens there
  const r = await executeRequest(spec({ url: `http://127.0.0.1:${port}/` }));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'ECONNREFUSED');
});
test('a port the network layer refuses gives a clear BAD_PORT error, and nothing is marked as sent (issue #33)', async () => {
  for (const port of [6000, 6666, 10080]) {
    const r = await executeRequest(spec({ url: 'http://127.0.0.1:' + port + '/x' }));
    assert.deepStrictEqual([r.ok, r.code, r.sent], [false, 'BAD_PORT', undefined], JSON.stringify(r));
    assert.match(r.error, new RegExp('^Port ' + port + ' cannot be used'));
    assert.match(r.error, /no request was made/i);
    assert.ok(!/fetch failed|bad port/.test(r.error), r.error);
  }
  const tls = await executeRequest(spec({ url: 'https://localhost:6000/' }));
  assert.deepStrictEqual([tls.code, /^Port 6000 /.test(tls.error)], ['BAD_PORT', true]);
  assert.strictEqual((await executeRequest(spec({ url: 'http://127.0.0.1:1/' }))).code, 'BAD_PORT'); // port 1 is on the list too
  // a port that is merely closed is still a connection error, counted as an attempt, as before
  const gone = http.createServer(); await new Promise((r) => gone.listen(0, '127.0.0.1', r)); const deadPort = gone.address().port; await new Promise((r) => gone.close(r));
  const closed = await executeRequest(spec({ url: 'http://127.0.0.1:' + deadPort + '/' }));
  assert.deepStrictEqual([closed.code, closed.sent], ['ECONNREFUSED', true]);
});

test('a redirect to a refused port: BAD_PORT names the port of the hop, and the request before it counts as sent', async () => {
  const s2 = http.createServer((req, res) => { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:6000/next'); res.end(); });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  try {
    const r = await executeRequest(spec({ url: 'http://127.0.0.1:' + s2.address().port + '/start' }));
    assert.deepStrictEqual([r.ok, r.code, r.sent], [false, 'BAD_PORT', true], JSON.stringify(r));
    assert.match(r.error, /^Port 6000 cannot be used/);
    assert.ok(!/no request was made/i.test(r.error), 'a request did go out before the redirect: ' + r.error);
  } finally { s2.close(); }
});

test('GET ignores a body instead of throwing', async () => {
  const r = await executeRequest(spec({ url: `${base}/echo`, body: { mode: 'raw', raw: 'x' } }));
  assert.strictEqual(r.status, 200);
});

test('a GET built from a model with a body reaches the server with no body and no Content-Type (issue #32)', async () => {
  const R = require('../lib/request');
  const seen = [];
  const s2 = http.createServer((req, res) => { let n = 0; req.on('data', (c) => { n += c.length; }); req.on('end', () => { seen.push([req.method, n, req.headers['content-type'] || null]); res.end('ok'); }); });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  try {
    const url = 'http://127.0.0.1:' + s2.address().port + '/';
    for (const method of ['GET', 'POST']) {
      const model = R.normalizeRequest({ method, url, body: { mode: 'raw', rawType: 'json', raw: '{"q":1}' } });
      const r = await executeRequest(R.buildSpec(R.resolveModel(model, {})));
      assert.strictEqual(r.status, 200, r.error);
    }
    assert.deepStrictEqual(seen, [['GET', 0, null], ['POST', 7, 'application/json']]);
  } finally { s2.close(); }
});

test('F6 maxResponseBytes: the body is streamed up to the cap, then the stream is cancelled (truncated + bytes read)', async () => {
  const r = await executeRequest(spec({ url: base + '/stream' }), { maxResponseBytes: 100000 });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.truncated, true);
  assert.strictEqual(r.sizeBytes, 100000, 'the bytes that were read');
  assert.strictEqual(r.body.length, 100000);
  for (let i = 0; i < 50 && !streamProbe.closed; i++) await new Promise((x) => setTimeout(x, 50));
  assert.ok(streamProbe.closed && !streamProbe.finished && streamProbe.sent < 3 * 1024 * 1024, 'the server saw the client cancel: sent ' + streamProbe.sent);
  const full = await executeRequest(spec({ url: base + '/echo' }), { maxResponseBytes: 100000 });
  assert.strictEqual(full.truncated, undefined, 'not truncated when the body fits');
});

test('F6 a cut inside a multi-byte character still decodes as text; the default cap is large (50 MB)', async () => {
  const r = await executeRequest(spec({ url: base + '/utf8' }), { maxResponseBytes: 1001 });
  assert.strictEqual(r.truncated, true); assert.strictEqual(r.isBinary, false); assert.strictEqual(r.body, 'é'.repeat(500));
  assert.strictEqual(require('../lib/executor').DEFAULT_MAX_RESPONSE_BYTES, 50 * 1024 * 1024);
});

test('F1 an invalid header value (line break) is refused before sending, naming the header but not its value', async () => {
  const r = await executeRequest(spec({ url: base + '/echo', headers: [['X-Foo', 'visible\r\nX-Injected: yes']] }));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'BAD_REQUEST');
  assert.match(r.error, /Invalid header "X-Foo"/); assert.ok(!/visible|Injected/.test(r.error), r.error);
});

/* Issue 37: the executor never throws on a timeout value, and never times out at once because the value was too large. */
test('timeout values: fractions and numeric strings time out; huge, infinite and junk values do not break a fast request', async () => {
  for (const t of [200.5, '250', 0.4]) {
    const r = await executeRequest(spec({ url: `${base}/slow`, timeoutMs: t }));
    assert.strictEqual(r.code, 'TIMEOUT', String(t)); assert.match(r.error, /timed out after \d+ ms/);
  }
  for (const t of [1e12, 2 ** 31, Infinity, NaN, -5, 'abc', null, undefined, {}, 0]) {
    const r = await executeRequest(spec({ url: `${base}/echo`, timeoutMs: t }));
    assert.strictEqual(r.ok, true, String(t) + ': ' + (r.error || ''));
  }
});

/* Issue 43: headers the network layer cannot send as written are refused before sending, with a message that names the header. */
const post = (headers, body) => spec({ method: 'POST', url: base + '/echo', headers, body: body || { mode: 'raw', raw: 'hello' } });
const refused = async (headers, body) => {
  const r = await executeRequest(post(headers, body));
  assert.deepStrictEqual([r.ok, r.code, r.sent], [false, 'BAD_REQUEST', undefined], JSON.stringify(r));
  assert.match(r.error, /No request was made\./);
  return r.error;
};

test('issue 43: a Host header that differs from the URL is refused, naming the host that would be sent; the same host passes', async () => {
  const urlHost = new URL(base).host;
  const m = await refused([['Host', 'other.test']]);
  assert.match(m, /^The Host header cannot be set/); assert.ok(m.includes('"' + urlHost + '"'), m);
  assert.ok(!m.includes('other.test'), 'the value is not shown: ' + m);
  for (const same of [urlHost, ' ' + urlHost.toUpperCase() + ' ']) {
    const r = await executeRequest(post([['hOsT', same]]));
    assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.strictEqual(JSON.parse(r.body).headers.host, urlHost);
  }
});

test('issue 43: Keep-Alive, Expect, Upgrade and Transfer-Encoding are refused by name, and nothing is marked as sent', async () => {
  for (const [k, v] of [['Keep-Alive', 'timeout=5'], ['Expect', '100-continue'], ['Upgrade', 'websocket'], ['Transfer-Encoding', 'chunked'], ['keep-alive', ''], ['TRANSFER-ENCODING', 'identity']]) {
    const m = await refused([['X-Ok', '1'], [k, v]]);
    assert.ok(m.startsWith('The ' + k + ' header cannot be set'), m);
    assert.ok(!/fetch failed|invalid/i.test(m), m);
  }
});

test('issue 43: Connection passes as close or keep-alive, and is refused with any other value', async () => {
  for (const v of ['close', 'Keep-Alive', ' keep-alive ']) {
    const r = await executeRequest(post([['Connection', v]]));
    assert.strictEqual(r.ok, true, v + ': ' + JSON.stringify(r)); assert.strictEqual(JSON.parse(r.body).headers.connection, v.trim().toLowerCase());
  }
  for (const v of ['upgrade', 'close, x', '']) assert.match(await refused([['Connection', v]]), /^The Connection header can only be "close" or "keep-alive"/);
});

test('issue 43: a Content-Length that does not match the body is refused with both numbers; a matching one is sent', async () => {
  assert.match(await refused([['Content-Length', '3']]), /^The Content-Length header says 3, but the body is 5 bytes/);
  assert.match(await refused([['Content-Length', '9']]), /says 9, but the body is 5 bytes/);
  assert.match(await refused([['Content-Length', '1']], { mode: 'raw', raw: 'م' }), /says 1, but the body is 2 bytes/); // bytes, not characters
  assert.match(await refused([['Content-Length', 'abc']]), /^The Content-Length header is not a whole number/);
  assert.match(await refused([['Content-Length', '']]), /is not a whole number/);
  assert.match(await refused([['Content-Length', '7']], { mode: 'urlencoded', fields: [{ key: 'a', value: 'م' }] }), /says 7, but the body is 8 bytes/);
  assert.match(await refused([['Content-Length', '5']], { mode: 'formdata', fields: [{ key: 'a', value: 'b' }] }), /^The Content-Length header cannot be set for a multipart body/);
  for (const [v, body, len] of [['5', undefined, '5'], [' 05 ', undefined, '5'], ['2', { mode: 'raw', raw: 'م' }, '2'], ['8', { mode: 'urlencoded', fields: [{ key: 'a', value: 'م' }] }, '8']]) {
    const r = await executeRequest(post([['Content-Length', v]], body));
    assert.strictEqual(r.ok, true, v + ': ' + JSON.stringify(r)); assert.strictEqual(JSON.parse(r.body).headers['content-length'], len);
  }
});

test('issue 43: a Content-Length on a request without a body is left to the network layer, as before', async () => {
  for (const s of [spec({ url: base + '/echo', headers: [['Content-Length', '5']] }), spec({ url: base + '/echo', headers: [['Content-Length', '5']], body: { mode: 'raw', raw: 'hello' } }), post([['Content-Length', '5']], { mode: 'none' })]) {
    const r = await executeRequest(s);
    assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.strictEqual(JSON.parse(r.body).body, '');
  }
});

test('issue 43: the message for a header that cannot be sent says what is wrong, and never shows the value', async () => {
  const high = await refused([['X-A', 'secret-م']]);
  assert.match(high, /^Invalid header "X-A": the value has a character outside Latin-1/);
  assert.ok(!/secret|control|line break|م|645/.test(high), 'not even which character: ' + high);
  assert.match(await refused([['X-A', 'a😀']]), /outside Latin-1/);
  for (const v of ['a\u0001b', 'a\u007f', '\u000b5']) assert.match(await refused([['X-A', v]]), /^Invalid header "X-A": the value has a line break or another control character/); // fetch fails on these after Headers took them
  const tab = await executeRequest(post([['X-A', 'a\tb']]));
  assert.strictEqual(tab.ok, true, JSON.stringify(tab));
  const brk = await refused([['X-Foo', 'visible\r\nX-Injected: yes']]);
  assert.match(brk, /^Invalid header "X-Foo": the value has a line break or another control character/); assert.ok(!/visible|Injected/.test(brk), brk);
  const name = await refused([['Bad Name', 'x']]);
  assert.match(name, /^Invalid header "Bad\?Name": the name has a character that is not allowed in a header name/);
  assert.match(await refused([['', 'x']]), /^Invalid header "": the name is empty/);
  const latin = await executeRequest(post([['X-A', 'café']])); // Latin-1 is sent, as before
  assert.strictEqual(latin.ok, true); assert.strictEqual(JSON.parse(latin.body).headers['x-a'], 'café');
});

test('issue 43: a redirect that switches to GET still goes through when the request carried a matching Content-Length', async () => {
  const r = await executeRequest(spec({ method: 'POST', url: base + '/redirect', headers: [['Content-Length', '5']], body: { mode: 'raw', raw: 'hello' } }));
  assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.strictEqual(JSON.parse(r.body).method, 'GET');
});

test('issue 43: a Host that names the URL\'s host in another form passes; an empty one is refused', async () => {
  const u = new URL(base);
  const plain = await executeRequest(spec({ url: 'http://127.0.0.1:' + u.port + '/echo', headers: [['Host', '127.0.0.1:0' + u.port]] })); // same port, written differently
  assert.strictEqual(plain.ok, true, JSON.stringify(plain));

  const s80 = (h) => { try { return new URL('http://' + h).host; } catch { return null; } };
  assert.strictEqual(s80('a.test:80'), 'a.test'); // the form the check relies on: a default port written out is the same host
  for (const v of ['', 'other.test:' + u.port, u.hostname, u.host + '/x', 'user@' + u.host]) assert.match(await refused([['Host', v]]), /^The Host header cannot be set/, JSON.stringify(v));

});

test('issue 43: a redirect to another host is followed when the request carried a Host header for the first one', async () => {
  const other = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ host: req.headers.host })); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  const hop = http.createServer((req, res) => { res.statusCode = 307; res.setHeader('location', 'http://127.0.0.1:' + other.address().port + '/'); res.end(); });
  await new Promise((r) => hop.listen(0, '127.0.0.1', r));
  try {
    const first = '127.0.0.1:' + hop.address().port;
    const r = await executeRequest(spec({ method: 'POST', url: 'http://' + first + '/', headers: [['Host', first], ['Content-Length', '5']], body: { mode: 'raw', raw: 'hello' } }));
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(JSON.parse(r.body).host, '127.0.0.1:' + other.address().port);
  } finally { other.close(); hop.close(); }
});

test('issue 43: Connection or Content-Length set twice is refused; a Content-Length that is not a number is refused without a body too', async () => {
  assert.match(await refused([['Connection', 'close'], ['connection', 'close']]), /^The Connection header is set more than once/);
  assert.match(await refused([['Content-Length', '5'], ['Content-Length', '5']]), /^The Content-Length header is set more than once/);
  const r = await executeRequest(spec({ url: base + '/echo', headers: [['Content-Length', 'abc']] }));
  assert.deepStrictEqual([r.ok, r.code, r.sent], [false, 'BAD_REQUEST', undefined], JSON.stringify(r));
  assert.match(r.error, /is not a whole number/);
  assert.match(await refused([['Content-Length', '9'.repeat(26)]]), /says 99999999999999999999\.\.\., but the body is 5 bytes/);
});

/* Issue 44: a textual response that is not valid in its charset is shown as text (Windows-1252), not as base64. */
const bytes = (ct, hex, opts) => executeRequest(spec({ url: base + '/bytes?hex=' + hex + (ct ? '&ct=' + encodeURIComponent(ct) : '') }), opts);

test('issue 44: Latin-1 text without a charset is decoded as Windows-1252, not shown as base64', async () => {
  const html = await bytes('text/html', '636166e9');
  assert.deepStrictEqual([html.ok, html.isBinary, html.body, html.sizeBytes], [true, false, 'café', 4]);
  const euro = await bytes('text/plain', '80203130'); // 0x80 is the euro sign in Windows-1252, a control character in ISO-8859-1
  assert.deepStrictEqual([euro.isBinary, euro.body], [false, '€ 10']);
  for (const ct of ['application/json', 'application/xml', 'application/problem+json', 'text/csv', 'text/plain; charset=nonsense']) {
    const r = await bytes(ct, '7b2261223a2263e9227d');
    assert.deepStrictEqual([r.isBinary, r.body], [false, '{"a":"cé"}'], ct);
  }
});

test('issue 44: valid UTF-8 and a declared charset are decoded as before', async () => {
  assert.strictEqual((await bytes('text/html', '636166c3a9')).body, 'café');
  assert.strictEqual((await bytes('text/plain; charset=iso-8859-2', 'b3')).body, 'ł');
  assert.strictEqual((await bytes('', '636166c3a9')).body, 'café'); // no content type at all: text when it is valid UTF-8
});

test('issue 44: real binary content is still shown as binary', async () => {
  const b64 = (hex) => Buffer.from(hex, 'hex').toString('base64');
  for (const [ct, hex] of [['application/octet-stream', '636166e9'], ['image/png', '89504e470d0a1a0a'], ['', '636166e9'], ['application/pdf', '255044462dff'],
    ['text/plain', '6361006600e9'], ['text/html', '00e9'], // a textual type with NUL bytes that is not valid UTF-8 is not text
    ['text/plain; charset=utf-8', '636166e9'], ['application/json; charset=UTF-8', '7b2261223a22d985ff227d'], // a named charset is not second-guessed
    ['text/plain', 'fffe45063106'], ['text/plain', 'feff06450631']]) { // UTF-16 with a byte order mark and no NUL bytes
    const r = await bytes(ct, hex);
    assert.deepStrictEqual([r.isBinary, r.body], [true, b64(hex)], ct + ' ' + hex);
  }
});

test('issue 44: a response cut by the size cap keeps its decoding (UTF-8 stays UTF-8, Latin-1 falls back)', async () => {
  const utf8 = await bytes('text/plain', 'c3a9'.repeat(10), { maxResponseBytes: 5 }); // cut inside the third character
  assert.deepStrictEqual([utf8.truncated, utf8.isBinary, utf8.body], [true, false, 'éé']);
  const latin = await bytes('text/plain', 'e9'.repeat(10), { maxResponseBytes: 5 });
  assert.deepStrictEqual([latin.truncated, latin.isBinary, latin.body], [true, false, 'ééééé']);
  for (let cap = 3; cap <= 10; cap++) { // a four-byte character cut after one, two or three bytes
    const r = await bytes('text/plain', '6162f09f9880f09f9880', { maxResponseBytes: cap });
    assert.deepStrictEqual([r.isBinary, r.body], [false, 'ab' + '😀'.repeat(Math.floor((cap - 2) / 4))], 'cap ' + cap);
  }
  const bin = await bytes('application/octet-stream', 'ff'.repeat(10), { maxResponseBytes: 6 }); // all the bytes read, not three fewer
  assert.deepStrictEqual([bin.truncated, bin.isBinary, bin.body, bin.sizeBytes], [true, true, Buffer.from('ff'.repeat(6), 'hex').toString('base64'), 6]);
});

/* Issue 45: what every request carries without being asked, and that the app's User-Agent can be replaced. */
test('issue 45: the default headers are the app\'s User-Agent plus the ones the Headers tab lists as sent with every request', async () => {
  const R = require('../lib/request');
  const { USER_AGENT } = require('../lib/executor');
  assert.strictEqual(USER_AGENT, 'Jawab/' + require('../package.json').version);
  const r = await executeRequest(spec({ url: base + '/echo' }));
  const got = JSON.parse(r.body).headers;
  const listed = R.networkHeaders(R.normalizeRequest({}), require('../package.json').version);
  assert.deepStrictEqual(listed.map((x) => x.key), ['User-Agent', 'Accept', 'Accept-Language', 'Accept-Encoding', 'Sec-Fetch-Mode']);
  for (const x of listed) assert.strictEqual(got[x.key.toLowerCase()], x.value, x.key);
  // nothing else goes out: a header the network layer starts adding has to be listed too
  assert.deepStrictEqual(Object.keys(got).sort(), listed.map((x) => x.key.toLowerCase()).concat(['host', 'connection']).sort());
});

test('issue 45: a User-Agent row replaces the default, also an empty one, and the default goes along on a redirect', async () => {
  const own = await executeRequest(spec({ url: base + '/echo', headers: [['user-agent', 'mine/1'], ['Accept', 'text/x'], ['Accept-Language', 'ar'], ['Accept-Encoding', 'identity']] }));
  const h = JSON.parse(own.body).headers;
  assert.deepStrictEqual([h['user-agent'], h.accept, h['accept-language'], h['accept-encoding']], ['mine/1', 'text/x', 'ar', 'identity']);
  const empty = await executeRequest(spec({ url: base + '/echo', headers: [['User-Agent', '']] }));
  assert.strictEqual(JSON.parse(empty.body).headers['user-agent'], '');
  const hop = await executeRequest(spec({ url: base + '/redirect' }));
  assert.strictEqual(JSON.parse(hop.body).headers['user-agent'], require('../lib/executor').USER_AGENT);
});

test('issue 45: networkHeaders leaves out what the user set, keeps the fixed one, and userAgent takes only a plain version', () => {
  const R = require('../lib/request');
  const m = R.normalizeRequest({ headers: [{ key: ' user-AGENT ', value: 'x', enabled: true }, { key: 'Accept', value: 'a', enabled: false }, { key: 'Sec-Fetch-Mode', value: 'navigate', enabled: true }, { key: 'accept-encoding', value: 'br', enabled: true }] });
  assert.deepStrictEqual(R.networkHeaders(m, '1.2.3'), [{ key: 'Accept', value: '*/*' }, { key: 'Accept-Language', value: '*' }, { key: 'Sec-Fetch-Mode', value: 'cors', fixed: true }]);
  assert.strictEqual(R.networkHeaders(R.normalizeRequest({}), '1.2.3')[0].value, 'Jawab/1.2.3');
  // fetch offers Brotli over https only
  const enc = (url) => R.networkHeaders(R.resolveModel(R.normalizeRequest({ url }), {}), '').find((x) => x.key === 'Accept-Encoding').value;
  assert.deepStrictEqual(['https://a.test/', 'HTTPS://a.test', 'http://a.test/', 'a.test', ''].map(enc), ['br, gzip, deflate', 'br, gzip, deflate', 'gzip, deflate', 'gzip, deflate', 'gzip, deflate']);
  // a header the Auth tab sends under one of these names replaces the default as well
  const viaAuth = R.networkHeaders(R.resolveModel(R.normalizeRequest({ auth: { type: 'apikey', keyName: 'User-Agent', keyValue: 'from-auth', addTo: 'header' } }), {}), '1.2.3');
  assert.ok(R.authParts(R.normalizeRequest({ auth: { type: 'apikey', keyName: 'User-Agent', keyValue: 'from-auth', addTo: 'header' } }).auth).header, 'the fixture sends a header');
  assert.deepStrictEqual(viaAuth.map((x) => x.key), ['Accept', 'Accept-Language', 'Accept-Encoding', 'Sec-Fetch-Mode']);
  assert.deepStrictEqual(['0.5.3', ' v1.0.0-beta.1 ', '', undefined, 7, 'a b', '1\r\nX: y', 'x'.repeat(41)].map(R.userAgent), ['Jawab/0.5.3', 'Jawab/1.0.0-beta.1', 'Jawab', 'Jawab', 'Jawab', 'Jawab', 'Jawab', 'Jawab']);
  const spec1 = R.buildSpec(R.resolveModel(R.normalizeRequest({ url: 'http://a.test/' }), {}));
  assert.deepStrictEqual(spec1.headers, [], 'the defaults are not part of the spec, so not of a cURL export either');
});

/* ---------------------------------------------------------- issue 46: user:password@ in the URL */
const R46 = require('../lib/request');
const lift = (o, vars) => R46.liftUrlCredentials(R46.resolveModel(R46.normalizeRequest(o), vars || {}));
const basic = (s) => 'Basic ' + Buffer.from(s).toString('base64');
const authOf = (m) => [m.auth.type, m.auth.username, m.auth.password];

test('issue 46: credentials in the URL are sent as Basic auth and leave the URL', async () => {
  const m = lift({ url: `http://user:hunter2@${base.slice(7)}/echo?a=1` });
  assert.strictEqual(m.url, `${base}/echo?a=1`);
  const sp = R46.buildSpec(m);
  assert.deepStrictEqual(sp.authHeaders, ['Authorization'], 'left behind on a redirect to another origin, like the Auth tab\'s header');
  const r = await executeRequest(sp);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(JSON.parse(r.body).headers.authorization, basic('user:hunter2'));
  assert.strictEqual(r.finalUrl, `${base}/echo?a=1`);
  assert.ok(!JSON.stringify(r).includes('hunter2'));
});

test('issue 46: liftUrlCredentials decodes them and keeps the rest of the URL as written', () => {
  let m = lift({ url: 'https://us%40er:p%3Aw%2F@h.test:8443/a@b?x=1#f' });
  assert.strictEqual(m.url, 'https://h.test:8443/a@b?x=1#f');
  assert.deepStrictEqual(authOf(m), ['basic', 'us@er', 'p:w/']);
  m = lift({ url: 'http://a@b:c@h.test/' }); // the last @ of the authority ends the credentials
  assert.strictEqual(m.url, 'http://h.test/'); assert.deepStrictEqual(authOf(m), ['basic', 'a@b', 'c']);
  m = lift({ url: 'tok@h.test/x' }); // a name alone, no scheme typed
  assert.strictEqual(m.url, 'http://h.test/x'); assert.deepStrictEqual(authOf(m), ['basic', 'tok', '']);
  m = lift({ url: 'http://u:100%@h.test/' }); // not valid percent-encoding: taken as written
  assert.deepStrictEqual(authOf(m), ['basic', 'u', '100%']);
  m = lift({ url: 'http://{{u}}:{{p}}@h.test/' }, { u: 'bob', p: 's3cret' });
  assert.strictEqual(m.url, 'http://h.test/'); assert.deepStrictEqual(authOf(m), ['basic', 'bob', 's3cret']);
  for (const url of ['http://h.test/a@b', 'http://h.test/?q=a:b@c', 'http://@h.test/', 'http://h.test/#u:p@x', '',
    // review of PR 79: without a host after the "@" the URL is not valid, and taking the credentials out would make it a request to evil.test
    'http://u:p@/evil.test/x', 'http://x@/evil.test/api', 'https://u:p@', 'http://u:p@?q=1', 'http://u:p@#f', 'http://u:p@\\evil.test/',
    'http://u:p@h.test:99999/', 'http://\n@h.test/']) { // not a URL at all / credentials the parser does not see: left for the refusal
    const before = R46.resolveModel(R46.normalizeRequest({ url }), {});
    assert.strictEqual(R46.liftUrlCredentials(before), before, url + ' has no credentials: the model comes back untouched');
  }
  const input = R46.resolveModel(R46.normalizeRequest({ url: 'http://u:p@h.test/' }), {});
  R46.liftUrlCredentials(input);
  assert.strictEqual(input.url, 'http://u:p@h.test/'); assert.strictEqual(input.auth.type, 'none');
});

test('issue 46: the Auth tab or an Authorization row wins over credentials in the URL, as -u does in curl', () => {
  const hdrs = (m) => R46.buildSpec(m).headers;
  let m = lift({ url: 'http://u:p@h.test/', auth: { type: 'bearer', token: 'T' } });
  assert.strictEqual(m.url, 'http://h.test/'); assert.deepStrictEqual(hdrs(m), [['Authorization', 'Bearer T']]);
  m = lift({ url: 'http://u:p@h.test/', auth: { type: 'basic', username: 'real', password: 'one' } });
  assert.deepStrictEqual(hdrs(m), [['Authorization', basic('real:one')]]);
  m = lift({ url: 'http://u:p@h.test/', headers: [{ key: 'authorization', value: 'Digest x', enabled: true }] });
  assert.strictEqual(m.url, 'http://h.test/'); assert.deepStrictEqual(hdrs(m), [['authorization', 'Digest x']]);
  m = lift({ url: 'http://u:p@h.test/', headers: [{ key: 'Authorization', value: 'off', enabled: false }] }); // a switched-off row does not count
  assert.deepStrictEqual(hdrs(m), [['Authorization', basic('u:p')]]);
  m = lift({ url: 'http://u:p@h.test/', auth: { type: 'bearer', token: '' } }); // an Auth tab that sends nothing does not count either
  assert.deepStrictEqual(hdrs(m), [['Authorization', basic('u:p')]]);
  // an API key under another name or in the query does not replace them: both go out
  m = lift({ url: 'http://u:p@h.test/', auth: { type: 'apikey', keyName: 'X-Key', keyValue: 'k' } });
  assert.deepStrictEqual(hdrs(m), [['Authorization', basic('u:p')], ['X-Key', 'k']]);
  m = lift({ url: 'http://u:p@h.test/', auth: { type: 'apikey', keyName: 'key', keyValue: 'k', keyIn: 'query' } });
  const sp = R46.buildSpec(m);
  assert.strictEqual(sp.url, 'http://h.test/?key=k'); assert.deepStrictEqual(sp.headers, [['Authorization', basic('u:p')]]);
});

test('issue 46: a URL with credentials that still reaches the network layer is refused without repeating them', async () => {
  for (const url of [`http://user:hunter2@${base.slice(7)}/echo`, `http:///user:hunter2@${base.slice(7)}/echo`, `http://hunter2@${base.slice(7)}/echo`]) {
    const r = await executeRequest(spec({ url }));
    assert.strictEqual(r.ok, false, url); assert.strictEqual(r.code, 'BAD_REQUEST'); assert.strictEqual(r.sent, undefined);
    assert.ok(!r.error.includes('hunter2'), r.error);
    assert.match(r.error, /user name or password/); assert.match(r.error, /No request was made/);
  }
});

test('issue 46: a redirect to an address with credentials is refused without repeating them', async () => {
  const to = `http://user:hunter2@${base.slice(7)}/echo`;
  const r = await executeRequest(spec({ url: `${base}/goto?to=${encodeURIComponent(to)}` }));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'BAD_REDIRECT'); assert.strictEqual(r.sent, true);
  assert.ok(!r.error.includes('hunter2'), r.error);
  assert.match(r.error, /user name or password/);
});

test('issue 46 (review): whatever liftUrlCredentials changes still goes to the host the URL named', () => {
  const parts = ['u', 'p', ':', '@', '/', '\\', '?', '#', 'h.test', 'evil.test', '%40', '%2F', '[::1]', ':8080', '', ' ', '{{v}}'];
  let seed = 46; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let lifted = 0;
  for (let i = 0; i < 20000; i++) {
    let url = rnd(2) ? 'http://' : 'https://';
    for (let k = rnd(7) + 1; k > 0; k--) url += parts[rnd(parts.length)];
    const before = R46.resolveModel(R46.normalizeRequest({ url }), {});
    const after = R46.liftUrlCredentials(before);
    if (after === before) continue;
    lifted++;
    const a = new URL(before.url), b = new URL(after.url);
    assert.strictEqual(b.host, a.host, url); assert.strictEqual(b.protocol, a.protocol, url);
    assert.strictEqual(b.username + b.password, '', url);
    assert.strictEqual(b.pathname + b.search + b.hash, a.pathname + a.search + a.hash, url);
  }
  assert.ok(lifted > 200, 'the generator does produce URLs with credentials (' + lifted + ')');
});
