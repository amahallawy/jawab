const test = require('node:test');
const assert = require('node:assert');
const { parseQuery, buildUrl, stripQuery } = require('../lib/urlparams');

test('round-trip', () => {
  const url = 'https://x.com/p?a=1&b=hello%20world&c=%26%3D';
  const rows = parseQuery(url);
  assert.deepStrictEqual(rows.map(r => [r.key, r.value]), [['a', '1'], ['b', 'hello world'], ['c', '&=']]);
  assert.strictEqual(buildUrl('https://x.com/p', rows), url);
});
test('{{var}} tokens preserved unencoded', () => {
  const rows = parseQuery('{{base}}/x?id={{userId}}&q=a b');
  assert.strictEqual(rows[0].value, '{{userId}}');
  assert.strictEqual(buildUrl('{{base}}/x', rows), '{{base}}/x?id={{userId}}&q=a%20b');
});
test('hash preserved', () => {
  assert.strictEqual(buildUrl('http://x/a#frag', [{ key: 'k', value: 'v', enabled: true }]), 'http://x/a?k=v#frag');
  assert.strictEqual(stripQuery('http://x/a?k=v#frag'), 'http://x/a#frag');
  assert.deepStrictEqual(parseQuery('http://x/#/route?a=1'), []); // ? belongs to the hash
  assert.strictEqual(parseQuery('http://x/a?k=v#h?z=1').length, 1);
});
test('URL without scheme still typing', () => {
  assert.deepStrictEqual(parseQuery('localhost:3000/x?a=1').map(r => r.key), ['a']);
  assert.strictEqual(buildUrl('loc', [{ key: 'a', value: '1' }]), 'loc?a=1');
  assert.strictEqual(buildUrl('', [{ key: 'a', value: '1' }]), '?a=1');
});
test('key without value / empty value', () => {
  const rows = parseQuery('http://x?flag&e=&k=v');
  assert.deepStrictEqual(rows.map(r => [r.key, r.value]), [['flag', ''], ['e', ''], ['k', 'v']]);
  assert.strictEqual(buildUrl('http://x', rows), 'http://x?flag&e=&k=v');
});
test('disabled and empty rows excluded; old query replaced', () => {
  const rows = [{ key: 'a', value: '1', enabled: true }, { key: 'b', value: '2', enabled: false }, { key: '', value: '', enabled: true }];
  assert.strictEqual(buildUrl('http://x?old=1', rows), 'http://x?a=1');
  assert.strictEqual(buildUrl('http://x?old=1', []), 'http://x');
});
test('plus is space, %2B is plus, both rebuild to equivalent URLs', () => {
  const rows = parseQuery('http://x?a=b+c&d=1%2B2');
  assert.deepStrictEqual(rows.map(r => r.value), ['b c', '1+2']);
  assert.strictEqual(buildUrl('http://x', rows), 'http://x?a=b%20c&d=1%2B2');
});
