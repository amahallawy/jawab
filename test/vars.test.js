const test = require('node:test');
const assert = require('node:assert');
const { resolveVars, findUnresolved, buildVarMap } = require('../lib/vars');

test('resolves simple variables', () => {
  assert.strictEqual(resolveVars('{{host}}/api/{{v}}', { host: 'http://x', v: '2' }), 'http://x/api/2');
});
test('trims whitespace inside braces', () => {
  assert.strictEqual(resolveVars('{{  a }}-{{b  }}', { a: '1', b: '2' }), '1-2');
});
test('unknown variables are left as-is', () => {
  assert.strictEqual(resolveVars('{{a}} {{nope}}', { a: 'x' }), 'x {{nope}}');
  assert.strictEqual(resolveVars('{{ nope }}', {}), '{{ nope }}');
});
test('empty-string value is a defined value; non-strings handled', () => {
  assert.strictEqual(resolveVars('a{{e}}b', { e: '' }), 'ab');
  assert.strictEqual(resolveVars(undefined, {}), '');
});
test('values are not re-expanded', () => {
  assert.strictEqual(resolveVars('{{a}}', { a: '{{b}}', b: 'x' }), '{{b}}');
});
test('findUnresolved returns unique unknown names', () => {
  assert.deepStrictEqual(findUnresolved('{{a}}{{b}}{{ b }}{{c}}', { a: '1' }), ['b', 'c']);
  assert.deepStrictEqual(findUnresolved('none', {}), []);
});
test('buildVarMap: later sets override, disabled rows skipped', () => {
  const m = buildVarMap([{ key: 'a', value: '1' }, { key: 'b', value: '2' }], [{ key: 'a', value: '9' }, { key: 'b', value: 'x', enabled: false }, { key: '', value: 'z' }]);
  assert.deepStrictEqual(m, { a: '9', b: '2' });
});
