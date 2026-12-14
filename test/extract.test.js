const test = require('node:test');
const assert = require('node:assert');
const { extractValue, applyExtractions, writeExtractions, parseJsonPath } = require('../lib/extract');
const { normalizeRequest, requestFingerprint } = require('../lib/request');

const BODY = {
  token: 'abc.def', n: 42, ok: true, nothing: null, 'with space': 'sp', 'a.b': 'dotted',
  user: { id: 7, tags: ['x', 'y', 'z'], name: 'Bob' },
  list: [{ id: 1 }, { id: 2 }], length: 'own-length-key', quote: 'it\'s "q"'
};
const res = (over) => Object.assign({
  status: 201, isBinary: false, body: JSON.stringify(BODY),
  headers: [['content-type', 'application/json'], ['X-Request-Id', 'rid-9'], ['set-cookie', 'sid=s1; Path=/; HttpOnly'], ['set-cookie', 'theme=dark']]
}, over);
const j = (expr, over) => extractValue(res(over), { variable: 'v', source: 'json', expr, scope: 'environment' });

test('json path: $, dotted keys, nesting, bracket keys (quoted both ways), index, negative index', () => {
  assert.strictEqual(j('$.token').value, 'abc.def');
  assert.strictEqual(j('token').value, 'abc.def');            // $ is optional
  assert.strictEqual(j('.token').value, 'abc.def');
  assert.strictEqual(j('$.user.name').value, 'Bob');
  assert.strictEqual(j("$['with space']").value, 'sp');
  assert.strictEqual(j('$["with space"]').value, 'sp');
  assert.strictEqual(j("$['a.b']").value, 'dotted');
  assert.strictEqual(j("$.user['name']").value, 'Bob');
  assert.strictEqual(j('$.user.tags[0]').value, 'x');
  assert.strictEqual(j('$.user.tags[-1]').value, 'z');
  assert.strictEqual(j('$.list[1].id').value, '2');
  assert.strictEqual(j("$['quote']").value, 'it\'s "q"');
  assert.strictEqual(j("$['it\\'s']", { body: '{"it\'s":"esc"}' }).value, 'esc');
});

test('json path: .length on arrays and strings; own "length" key on objects wins', () => {
  assert.strictEqual(j('$.user.tags.length').value, '3');
  assert.strictEqual(j('$.token.length').value, '7');
  assert.strictEqual(j('$.list.length').value, '2');
  assert.strictEqual(j('$.length').value, 'own-length-key');
  assert.strictEqual(j('$.n.length').ok, false);
});

test('non-string results are stored as JSON text', () => {
  assert.strictEqual(j('$.n').value, '42');
  assert.strictEqual(j('$.ok').value, 'true');
  assert.strictEqual(j('$.nothing').value, 'null');
  assert.strictEqual(j('$.user.tags').value, '["x","y","z"]');
  assert.strictEqual(j('$.list[0]').value, '{"id":1}');
  assert.strictEqual(j('$').value, JSON.stringify(BODY));
  assert.strictEqual(j('$', { body: '"just a string"' }).value, 'just a string');
  assert.strictEqual(j('$', { body: '12' }).value, '12');
});

test('json path: missing key / index / wrong type give a clear error and no value', () => {
  [['$.nope', /key "nope" not found/], ['$.user.nope.deeper', /key "nope" not found/], ['$.user.tags[9]', /index 9 is out of range \(array length 3\)/],
    ['$.user.tags[-4]', /out of range/], ['$.token[0]', /cannot use \[0\] on a string/], ['$.user[0]', /cannot use \[0\] on an object/],
    ['$.n.x', /cannot read "x" of a number/], ['$.nothing.x', /cannot read "x" of null/], ['$.user.tags.foo', /cannot read "foo" of an array/],
    ['$.__proto__', /not found/], ['$.constructor', /not found/]
  ].forEach(([p, re]) => { const r = j(p); assert.strictEqual(r.ok, false, p); assert.strictEqual(r.value, ''); assert.match(r.error, re, p); });
});

test('json path: syntax errors', () => {
  ['', '   ', '$.', '$..a', '$[', "$['x", "$['x'", '$[abc]', '$[1.5]', '$.a b[', '$ x', ']'].forEach((p) => {
    const r = parseJsonPath(p);
    if (p.trim() === '$ x') { assert.strictEqual(r.ok, false, p); return; }
    assert.strictEqual(r.ok, false, JSON.stringify(p)); assert.ok(r.error);
  });
  assert.strictEqual(parseJsonPath('$').ok, true);
  assert.deepStrictEqual(parseJsonPath('$').steps, []);
});

test('non-JSON, empty and binary bodies -> ok:false, "not valid JSON"', () => {
  assert.match(j('$.a', { body: '<html>nope</html>' }).error, /not valid JSON/);
  assert.match(j('$.a', { body: '' }).error, /empty/);
  assert.match(j('$.a', { isBinary: true, body: 'AAEC' }).error, /binary/);
});

test('header source is case-insensitive, first match; missing header errors', () => {
  const h = (expr) => extractValue(res(), { variable: 'rid', source: 'header', expr, scope: 'globals' });
  assert.deepStrictEqual(h('x-request-id'), { variable: 'rid', scope: 'globals', value: 'rid-9', ok: true, error: '' });
  assert.strictEqual(h('X-REQUEST-ID').value, 'rid-9');
  assert.strictEqual(h('Content-Type').value, 'application/json');
  assert.match(h('x-missing').error, /Header "x-missing" is not in the response/);
  assert.match(h('').error, /Header name is empty/);
});

test('cookie source: by exact name, value only; missing cookie errors', () => {
  const c = (expr) => extractValue(res(), { variable: 'c', source: 'cookie', expr });
  assert.strictEqual(c('sid').value, 's1');
  assert.strictEqual(c('theme').value, 'dark');
  assert.match(c('nope').error, /Cookie "nope" was not set/);
  assert.strictEqual(c('SID').ok, false); // cookie names are case-sensitive
});

test('status source ignores expr; any HTTP status works', () => {
  assert.strictEqual(extractValue(res(), { variable: 's', source: 'status', expr: 'ignored' }).value, '201');
  assert.strictEqual(extractValue(res({ status: 500 }), { variable: 's', source: 'status' }).value, '500');
});

test('variable name validation; defaults for unknown source/scope', () => {
  assert.match(extractValue(res(), { variable: '', source: 'status' }).error, /empty/);
  assert.match(extractValue(res(), { variable: 'a{b', source: 'status' }).error, /cannot contain/);
  const r = extractValue(res(), { variable: ' v ', source: 'bogus', expr: '$.n', scope: 'bogus' });
  assert.deepStrictEqual(r, { variable: 'v', scope: 'environment', value: '42', ok: true, error: '' });
});

test('applyExtractions: skips disabled and fully empty rows, keeps order, one bad row does not stop the rest', () => {
  const out = applyExtractions(res(), [
    { enabled: true, variable: 'tok', source: 'json', expr: '$.token', scope: 'environment' },
    { enabled: false, variable: 'off', source: 'status', expr: '' },
    { enabled: true, variable: '', source: 'json', expr: '' },
    { enabled: true, variable: 'bad', source: 'json', expr: '$.zzz', scope: 'globals' },
    { variable: 'st', source: 'status', scope: 'globals' }
  ]);
  assert.deepStrictEqual(out.map((r) => [r.variable, r.ok, r.scope]), [['tok', true, 'environment'], ['bad', false, 'globals'], ['st', true, 'globals']]);
  assert.deepStrictEqual(applyExtractions(res(), []), []);
  assert.deepStrictEqual(applyExtractions(res(), null), []);
});

test('writeExtractions: env + globals, update in place, insert before trailing empty row, no active env -> error and no write', () => {
  const env = [{ key: 'keep', value: '1', enabled: true }, { key: 'tok', value: 'old', enabled: false }, { key: '', value: '', enabled: true }];
  const globals = [];
  const results = [
    { variable: 'tok', scope: 'environment', value: 'NEW', ok: true, error: '' },
    { variable: 'fresh', scope: 'environment', value: 'F', ok: true, error: '' },
    { variable: 'g', scope: 'globals', value: 'G', ok: true, error: '' },
    { variable: 'e', scope: 'environment', value: '', ok: false, error: 'boom' }
  ];
  const out = writeExtractions(results, env, globals);
  assert.deepStrictEqual(env.map((r) => [r.key, r.value, r.enabled]), [['keep', '1', true], ['tok', 'NEW', true], ['fresh', 'F', true], ['', '', true]]);
  assert.deepStrictEqual(globals, [{ key: 'g', value: 'G', enabled: true }]);
  assert.strictEqual(out[3].error, 'boom');

  const g2 = [];
  const out2 = writeExtractions(results.slice(0, 3), null, g2);
  assert.strictEqual(out2[0].ok, false); assert.match(out2[0].error, /No active environment/); assert.strictEqual(out2[0].value, '');
  assert.strictEqual(out2[1].ok, false); assert.strictEqual(out2[2].ok, true);
  assert.deepStrictEqual(g2, [{ key: 'g', value: 'G', enabled: true }]);
  // duplicate keys: the last row (the effective one) is updated
  const dup = [{ key: 'k', value: '1', enabled: true }, { key: 'k', value: '2', enabled: true }];
  writeExtractions([{ variable: 'k', scope: 'globals', value: '9', ok: true, error: '' }], null, dup);
  assert.deepStrictEqual(dup.map((r) => r.value), ['1', '9']);
});

test('request model: extract defaults for old requests, normalised, and part of the dirty fingerprint', () => {
  assert.deepStrictEqual(normalizeRequest({ method: 'GET', url: 'x' }).extract, []);
  assert.deepStrictEqual(normalizeRequest(null).extract, []);
  const base = normalizeRequest({ url: 'http://a' });
  const withRow = normalizeRequest({ url: 'http://a', extract: [{ enabled: true, variable: 't', source: 'json', expr: '$.t', scope: 'environment' }] });
  assert.notStrictEqual(requestFingerprint(base), requestFingerprint(withRow));
  // trailing empty editor row does not make a request dirty
  const withBlank = normalizeRequest({ url: 'http://a', extract: [{ enabled: true, variable: '', source: 'json', expr: '', scope: 'environment' }] });
  assert.strictEqual(requestFingerprint(base), requestFingerprint(withBlank));
  // a legacy saved request (no field) fingerprints the same as a fresh one
  assert.strictEqual(requestFingerprint({ method: 'GET', url: 'http://a' }), requestFingerprint(base));
  const edited = JSON.parse(JSON.stringify(withRow)); edited.extract[0].scope = 'globals';
  assert.notStrictEqual(requestFingerprint(withRow), requestFingerprint(edited));
});

/* Issue 38: an extracted number keeps the digits the server wrote. */
test('extraction keeps numbers a double cannot hold', () => {
  const { extractValue, applyExtractions } = require('../lib/extract');
  const res = { status: 200, headers: [], body: '{"big":12345678901234567890,"list":[{"id":9007199254740993}],"ok":7,"price":0.12345678901234567890,"name":"n"}' };
  const get = (expr) => extractValue(res, { variable: 'v', source: 'json', expr });
  assert.strictEqual(get('$.big').value, '12345678901234567890');
  assert.strictEqual(get('$.list[0].id').value, '9007199254740993');
  assert.strictEqual(get('$.price').value, '0.12345678901234567890');
  assert.strictEqual(get('$.list').value, '[{"id":9007199254740993}]');
  assert.strictEqual(get('$').value, res.body);
  assert.strictEqual(get('$.ok').value, '7');
  // A big number is still a number to the path: it has no keys and no length.
  assert.deepStrictEqual([get('$.big.raw').ok, get('$.big.length').ok, get('$.big[0]').ok], [false, false, false]);
  assert.match(get('$.big.raw').error, /cannot read "raw" of a number/);
  assert.match(get('$.big[0]').error, /cannot use \[0\] on a number/);
  assert.deepStrictEqual(applyExtractions(res, [{ variable: 'a', source: 'json', expr: '$.big' }, { variable: 'b', source: 'json', expr: '$.name' }]).map((r) => r.value), ['12345678901234567890', 'n']);
});
