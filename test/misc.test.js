const test = require('node:test');
const assert = require('node:assert');
const { parseSetCookie, cookiesFromHeaders } = require('../lib/cookies');
const { formatJson, formatXml, tokenizeJson, formatSize } = require('../lib/format');
const R = require('../lib/request');

test('parseSetCookie', () => {
  const c = parseSetCookie('sid=abc=1; Domain=a.com; Path=/x; Expires=Wed, 01 Jan 2031 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax');
  assert.deepStrictEqual([c.name, c.value, c.domain, c.path, c.httpOnly, c.secure, c.sameSite], ['sid', 'abc=1', 'a.com', '/x', true, true, 'Lax']);
  assert.match(c.expires, /2031/);
  assert.strictEqual(cookiesFromHeaders([['x', 'y'], ['set-cookie', 'a=1'], ['set-cookie', 'b=2']]).length, 2);
});
test('formatJson keeps big numbers, handles {{var}}, rejects invalid', () => {
  assert.strictEqual(formatJson('{"id":12345678901234567890}').text, '{\n  "id": 12345678901234567890\n}');
  assert.strictEqual(formatJson('{"a":{{x}}}').ok, true);
  assert.strictEqual(formatJson('{"a":').ok, false);
  assert.ok(tokenizeJson('{"k": "v", "n": 1}').some(t => t.t === 'key' && t.v === '"k"'));
});
test('formatXml', () => {
  assert.strictEqual(formatXml('<a><b>1</b><c/></a>'), '<a>\n  <b>1</b>\n  <c/>\n</a>');
});
test('formatSize', () => { assert.strictEqual(formatSize(512), '512 B'); assert.strictEqual(formatSize(2048), '2.00 KB'); });
test('buildSpec: auto Content-Type, user override, auth header/query, no content-type for formdata', () => {
  let m = R.normalizeRequest({ method: 'POST', url: 'h.com/p?x=1', body: { mode: 'raw', rawType: 'xml', raw: '<a/>' }, auth: { type: 'basic', username: 'u', password: 'p' } });
  let s = R.buildSpec(m);
  assert.strictEqual(s.url, 'http://h.com/p?x=1');
  assert.deepStrictEqual(s.headers, [['Content-Type', 'application/xml'], ['Authorization', 'Basic dTpw']]);
  m.headers = [{ key: 'content-type', value: 'text/x-custom', enabled: true }];
  assert.deepStrictEqual(R.buildSpec(m).headers[0], ['content-type', 'text/x-custom']);
  m = R.normalizeRequest({ url: 'http://h.com/p?x=1#f', auth: { type: 'apikey', keyName: 'k', keyValue: 'a b', keyIn: 'query' } });
  assert.strictEqual(R.buildSpec(m).url, 'http://h.com/p?x=1&k=a%20b#f');
  m = R.normalizeRequest({ method: 'POST', url: 'http://h', body: { mode: 'formdata', formdata: [{ key: 'a', value: 'b', type: 'text' }] } });
  assert.strictEqual(R.buildSpec(m).headers.length, 0);
});
test('collectUnresolved only scans what is sent', () => {
  const m = R.normalizeRequest({ url: '{{a}}/x', headers: [{ key: 'H', value: '{{b}}', enabled: true }, { key: 'D', value: '{{off}}', enabled: false }], body: { mode: 'none', raw: '{{hidden}}' } });
  assert.deepStrictEqual(R.collectUnresolved(m, { a: '1' }), ['b']);
});

/* ---- requests that do not have the expected shape (issue #28) ---- */

const tree = require('../lib/tree');
const { toCurl } = require('../lib/curl');

const BROKEN = {
  method: 'POST', url: 'http://h.test/echo?a=1',
  params: [null, { key: null, value: 3 }],
  headers: [null, 5, 'str', [], { key: { a: 1 }, value: [1, 2], enabled: 'no' }, { key: 'X-Ok', value: '1' }, { key: 'X-Num', value: 7 }, { key: 'X-Off', value: 'v', enabled: false }],
  body: { mode: 'formdata', rawType: 'nope', raw: 'x', urlencoded: [[], null, { key: 'u', value: null }], formdata: [{ key: 9, value: {}, type: 'file', path: {} }, null, { key: 'f', type: 'weird', value: 'v' }] },
  auth: { type: 'constructor', keyIn: 'cookie' },
  extract: [null, 3, { variable: 5, expr: {}, source: 'weird', scope: 'x' }, { variable: 'v', source: 'status', expr: '' }],
};

test('normalizeRequest: rows that are not objects are dropped, keys and values become strings', () => {
  const m = R.normalizeRequest(JSON.parse(JSON.stringify(BROKEN)));
  assert.deepStrictEqual(m.headers, [
    { key: '', value: '', enabled: true }, { key: 'X-Ok', value: '1', enabled: true }, { key: 'X-Num', value: '7', enabled: true }, { key: 'X-Off', value: 'v', enabled: false },
  ]);
  assert.deepStrictEqual(m.params, [{ key: '', value: '3', enabled: true }]);
  assert.deepStrictEqual(m.body.urlencoded, [{ key: 'u', value: '', enabled: true }]);
  assert.deepStrictEqual(m.body.formdata, [{ key: '9', value: '', enabled: true, type: 'file', path: '' }, { key: 'f', value: 'v', enabled: true, type: 'text', path: '' }]);
  assert.deepStrictEqual(m.extract, [
    { enabled: true, variable: '5', source: 'json', expr: '', scope: 'environment' }, { enabled: true, variable: 'v', source: 'status', expr: '', scope: 'environment' },
  ]);
  assert.deepStrictEqual([m.auth.type, m.auth.keyIn, m.body.mode, m.body.rawType], ['none', 'header', 'formdata', 'json']);
});

test('normalizeRequest: an unknown auth type or body mode falls back to none', () => {
  for (const t of ['__proto__', 'constructor', 'toString', 'digest', '']) {
    const m = R.normalizeRequest({ url: 'http://h.test', auth: { type: t }, body: { mode: t } });
    assert.deepStrictEqual([m.auth.type, m.body.mode], ['none', 'none'], t);
  }
  for (const t of ['none', 'bearer', 'basic', 'apikey', 'oauth2']) assert.strictEqual(R.normalizeRequest({ auth: { type: t } }).auth.type, t);
  for (const t of ['none', 'raw', 'urlencoded', 'formdata', 'graphql']) assert.strictEqual(R.normalizeRequest({ body: { mode: t } }).body.mode, t);
});

test('normalizeRequest: well-formed rows are kept as they are (same objects, extra fields included)', () => {
  const src = { url: 'http://h.test?x', params: [{ key: 'x', value: '', enabled: true, bare: true }], headers: [{ key: 'A', value: 'b', enabled: true }], body: { mode: 'formdata', formdata: [{ key: 'f', value: '', type: 'file', path: 'C:\\a.txt', enabled: true }] } };
  const m = R.normalizeRequest(src);
  assert.strictEqual(m.headers, src.headers);
  assert.strictEqual(m.params[0], src.params[0]);
  assert.strictEqual(m.params[0].bare, true);
  assert.strictEqual(m.body.formdata[0].path, 'C:\\a.txt');
});

test('a request with malformed rows can be resolved, checked, built and exported without an error', () => {
  const m = R.normalizeRequest(JSON.parse(JSON.stringify(BROKEN)));
  const resolved = R.resolveModel(m, {});
  assert.deepStrictEqual(R.collectUnresolved(m, {}), []);
  assert.strictEqual(R.bodyError(resolved), '');
  const spec = R.buildSpec(resolved);
  assert.deepStrictEqual(spec.headers, [['X-Ok', '1'], ['X-Num', '7']]);
  assert.deepStrictEqual(spec.body.fields.map((f) => [f.key, f.type]), [['9', 'file'], ['f', 'text']]);
  assert.doesNotThrow(() => toCurl(resolved));
  assert.doesNotThrow(() => R.requestFingerprint(m));
  // the lookups themselves do not trust the type name either
  const raw = R.defaultRequest(); raw.auth.type = '__proto__';
  assert.deepStrictEqual(R.collectUnresolved(raw, {}), []);
});

test('importDoc: a collection file with malformed rows imports as a clean request', () => {
  const r = tree.importDoc({ format: tree.FORMAT, version: tree.VERSION, collection: { name: 'c', items: [{ type: 'request', name: 'r', request: JSON.parse(JSON.stringify(BROKEN)) }] } });
  assert.ok(r.ok, r.error);
  const req = r.collection.items[0].request;
  assert.ok(req.headers.concat(req.params, req.extract, req.body.formdata, req.body.urlencoded).every((row) => row && typeof row === 'object'));
  assert.strictEqual(req.auth.type, 'none');
});
