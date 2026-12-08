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
