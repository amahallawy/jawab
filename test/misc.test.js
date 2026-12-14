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

/* ---- formatters on hostile or very large input (issue #30) ---- */

const { MAX_FORMATTED_CHARS } = require('../lib/format');
/** Run fn, fail when it takes longer than ms. The bodies below took seconds to minutes (or threw) before the fix. */
function within(ms, fn) {
  const t0 = Date.now(); const out = fn(); const took = Date.now() - t0;
  assert.ok(took < ms, 'took ' + took + ' ms (limit ' + ms + ')');
  return out;
}

test('formatJson: deep nesting is returned unformatted instead of freezing or throwing', () => {
  for (const depth of [6000, 20000, 200000]) {
    const src = '['.repeat(depth) + ']'.repeat(depth);
    const r = within(1500, () => formatJson(src));
    assert.deepStrictEqual([r.ok, r.text === src], [false, true], 'depth ' + depth);
    assert.match(r.error, /too large to format/i);
  }
  const open = '['.repeat(200000); // never closed
  assert.strictEqual(within(1500, () => formatJson(open)).ok, false);
  const wide = '['.repeat(300) + '1,'.repeat(200000) + '1' + ']'.repeat(300); // every line 600 spaces deep
  assert.strictEqual(within(1500, () => formatJson(wide)).ok, false);
});

test('formatJson: ordinary documents still format, large ones included', () => {
  const nested = '{"a":'.repeat(60) + '1' + '}'.repeat(60);
  const r = formatJson(nested);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.text.split('\n').length, 121);
  assert.ok(r.text.includes('\n' + '  '.repeat(60) + '"a": 1\n'));
  const big = JSON.stringify(Array.from({ length: 20000 }, (_, i) => ({ id: i, name: 'item ' + i, tags: ['a', 'b'], nested: { ok: true, v: null } })));
  assert.ok(big.length > 1000000);
  const rb = within(3000, () => formatJson(big));
  assert.strictEqual(rb.ok, true);
  assert.ok(rb.text.length < MAX_FORMATTED_CHARS);
  assert.deepStrictEqual(JSON.parse(rb.text), JSON.parse(big));
});

test('formatXml: unclosed comments, CDATA and "<" runs take linear time', () => {
  for (const [name, src] of [
    ['comments', '<!--'.repeat(60000)], ['cdata', '<![CDATA['.repeat(60000)], ['lt', '<'.repeat(300000)],
    ['comments in a doc', '<r>' + '<!--'.repeat(60000) + '</r>'], ['lt then one gt', '<'.repeat(150000) + '>'],
    ['closers only', '-->'.repeat(60000) + ']]>'.repeat(60000)], ['empty tags', '<>'.repeat(100000)],
  ]) {
    const out = within(1500, () => formatXml(src));
    assert.strictEqual(typeof out, 'string', name);
  }
});

test('formatXml: long whitespace runs in text and in <pre> take linear time', () => {
  const run = ' '.repeat(200000);
  assert.strictEqual(within(1500, () => formatXml('<a>x' + run + 'y</a>')), '<a>x' + run + 'y</a>');
  assert.strictEqual(within(1500, () => formatXml('<pre>\nx' + run + '\ny' + run + '\n</pre>')), '<pre>\nx' + run + '\ny\n</pre>'); // kept verbatim, end trimmed
  assert.strictEqual(within(1500, () => formatXml('<a>x' + run + '\n' + run + 'y</a>')), '<a>\n  x y\n</a>');
});

test('formatXml: deep nesting is returned as it came instead of throwing', () => {
  for (const n of [50000, 400000]) {
    const src = '<a>'.repeat(n);
    assert.strictEqual(within(1500, () => formatXml(src)), src, 'depth ' + n);
  }
  const ok = '<a>'.repeat(40) + 'x' + '</a>'.repeat(40);
  assert.strictEqual(formatXml(ok).split('\n').length, 79); // 39 opening lines, the innermost <a>x</a> on one, 39 closing
});

test('formatXml: output for ordinary documents is unchanged, and a stray "<" is no longer dropped', () => {
  const same = [
    ['<?xml version="1.0"?><!DOCTYPE x><r><!-- c --><a id="1">t</a><b><![CDATA[x < y]]></b><e/></r>', '<?xml version="1.0"?>\n<!DOCTYPE x>\n<r>\n  <!-- c -->\n  <a id="1">t</a>\n  <b>\n    <![CDATA[x < y]]>\n  </b>\n  <e/>\n</r>'],
    ['plain text only', 'plain text only'],
    ['<a><b></b></a>', '<a>\n  <b>\n  </b>\n</a>'],
    ['<a>\n\n  text  \n</a>', '<a>text</a>'],
    ['<r><!-- unclosed <a>x</a></r>', '<r>\n  <!-- unclosed <a>\n  x\n</a>\n</r>'],
    ['<r><![CDATA[ never closed <a>y</a></r>', '<r>\n  <![CDATA[ never closed <a>\n  y\n</a>\n</r>'],
    ['<a>x\n\n\n  y   z\n</a><b>  </b>', '<a>\n  x y   z\n</a>\n<b>\n</b>'],
    ['<ul><li>1</li><li>2<i>x</i></li></ul>\n', '<ul>\n  <li>1</li>\n  <li>\n    2\n    <i>x</i>\n  </li>\n</ul>'],
    ['<textarea>\n\n raw   \n</textarea><script>\n\nvar a;\n</script>', '<textarea>raw</textarea>\n<script>var a;</script>'],
    ['a < b and c > d', 'a\n< b and c >\n  d'],
  ];
  for (const [src, want] of same) assert.strictEqual(formatXml(src), want, src);
  assert.strictEqual(formatXml('<a><b>x</b'), '<a>\n  <b>\n    x\n    </b'); // was: "/b" with the "<" gone
  assert.strictEqual(formatXml('x <'), 'x\n<');
  assert.strictEqual(formatXml('<>x</>'), '<>x\n</>'); // was: ">x\n</>" with the "<" gone
});

test('formatXml: "<>" is text, not a tag: nothing after it is indented deeper', () => {
  assert.strictEqual(formatXml('<><'), '<>\n<');
  assert.strictEqual(formatXml('<><a>'), '<>\n<a>');
  assert.strictEqual(formatXml('<r><><b>1</b></r>'), '<r>\n  <>\n  <b>1</b>\n</r>');
  assert.strictEqual(formatXml('<a><>x</a>'), '<a><>x</a>'); // text that starts with a stray "<" still sits on one line with its tags
  assert.strictEqual(formatXml('<a><>y></a>'), '<a><>y></a>');
});

test('formatJson: many "{" with no "}}" anywhere take linear time', () => {
  for (const src of ['{'.repeat(1000000), '[' + '{{'.repeat(300000), '{{'.repeat(200000) + '"a"']) {
    const r = within(1500, () => formatJson(src));
    assert.strictEqual(r.ok, false);
  }
  assert.strictEqual(formatJson('[{{a}},{{b}}]').text, '[\n  {{a}},\n  {{b}}\n]'); // variables still pass through
  assert.strictEqual(formatJson('{"a":{{x}},"b":{"c":{}}}').ok, true);
});

test('tokenizeJson: strings that never close take linear time and stay plain text', () => {
  const join = (toks) => toks.map((t) => t.v).join('');
  for (const src of ['{{"' + '\\"'.repeat(200000) + '}}', '[{{"' + '\\"'.repeat(200000) + '}},1]', '"'.repeat(1) + '\\"'.repeat(300000), '"' + '\\"'.repeat(200000) + '\\\n' + '"x"']) {
    const toks = within(1500, () => tokenizeJson(src));
    assert.strictEqual(join(toks), src); // nothing lost or reordered
  }
  // a string cut by a backslash before a line break does not close; the next one still does
  const cut = tokenizeJson('"a\\\n" "b": 1');
  assert.deepStrictEqual(cut.filter((t) => t.t !== 'text').map((t) => [t.t, t.v]), [['string', '" "'], ['punct', ':'], ['number', '1']]); // the quote before b opens nothing and stays text
  // ordinary text is tokenised as before
  assert.deepStrictEqual(tokenizeJson('{"k": "v\\"q", "n": -1.5e3, "t": true, "z": null}').map((t) => t.t + ':' + t.v), [
    'punct:{', 'key:"k"', 'punct::', 'text: ', 'string:"v\\"q"', 'punct:,', 'text: ', 'key:"n"', 'punct::', 'text: ', 'number:-1.5e3', 'punct:,', 'text: ',
    'key:"t"', 'punct::', 'text: ', 'bool:true', 'punct:,', 'text: ', 'key:"z"', 'punct::', 'text: ', 'null:null', 'punct:}',
  ]);
});

test('the output limit grows with the input: a long ordinary body still formats, the result says when it did not', () => {
  const big = JSON.stringify(Array.from({ length: 45000 }, (_, i) => ({ id: i, name: 'item number ' + i, tags: ['alpha', 'beta', 'gamma'], nested: { ok: true, v: null, list: [1, 2, 3] } })));
  const r = within(6000, () => formatJson(big));
  assert.strictEqual(r.ok, true);
  assert.ok(r.text.length > MAX_FORMATTED_CHARS, 'this body formats to more than the fixed limit: ' + r.text.length);
  const deep = formatJson('['.repeat(6000) + ']'.repeat(6000));
  assert.deepStrictEqual([deep.ok, deep.tooLarge], [false, true]);
  assert.strictEqual(formatJson('{"a":').tooLarge, undefined); // invalid JSON is not "too large"
  assert.strictEqual(formatJson('[1]', 2).text, '[\n21\n]'); // an indent that is not a string is used as text, as before
});

/* Issue 37: timeout values. */
test('readTimeout: numbers in any notation are rounded; anything else is refused; the maximum is one hour', () => {
  const R = require('../lib/request');
  assert.strictEqual(R.MAX_TIMEOUT_MS, 3600000);
  const ok = (v, ms) => assert.deepStrictEqual(R.readTimeout(v), { ok: true, ms, clamped: false }, JSON.stringify(v));
  ok('1e3', 1000); ok('1500.4', 1500); ok('0.6', 1); ok(' 250 ', 250); ok(0, 0); ok('0', 0); ok(30000, 30000); ok(3600000, 3600000); ok(12.5, 13);
  for (const v of ['99999999999', 3600001, 1e300, '1e12']) assert.deepStrictEqual(R.readTimeout(v), { ok: true, ms: 3600000, clamped: true }, String(v));
  for (const v of ['', '   ', '-1', -5, 'abc', '12abc', NaN, Infinity, -Infinity, null, undefined, true, [5], {}]) {
    assert.deepStrictEqual(R.readTimeout(v), { ok: false, ms: 30000, clamped: false }, JSON.stringify(v));
  }
});
test('normalizeRequest repairs a stored timeout, so buildSpec always hands the bridge a value it accepts', () => {
  const R = require('../lib/request');
  const { validateSpec } = require('../lib/host');
  const cases = [[undefined, 30000], [5000, 5000], [0, 0], ['1e3', 30000] /* a stored string is not a number: default */, [12.7, 13], [99999999999, 3600000], [-1, 30000], ['', 30000], [null, 30000], ['x', 30000], [Infinity, 30000]];
  for (const [stored, want] of cases) {
    const m = R.normalizeRequest({ url: 'http://127.0.0.1:1/x', settings: { timeoutMs: stored } });
    assert.strictEqual(m.settings.timeoutMs, want, JSON.stringify(stored));
    assert.strictEqual(validateSpec(R.buildSpec(R.resolveModel(m, {}))).timeoutMs, want);
  }
  assert.strictEqual(R.normalizeRequest({ settings: { followRedirects: false } }).settings.followRedirects, false);
});

/* Issue 38: JSON numbers a double cannot hold keep the text they were written with. */
test('parseJsonExact / stringifyJsonExact: numbers a double cannot hold survive a round trip', () => {
  const F = require('../lib/format');
  const same = (text) => assert.strictEqual(F.stringifyJsonExact(F.parseJsonExact(text)), text, text);
  same('{"id":12345678901234567890}');
  same('{"a":[9007199254740993,-9007199254740993,1],"b":{"c":0.12345678901234567890}}');
  same('{"big":1e400,"small":-1E-400,"money":123456789012345.6789}');
  same('12345678901234567890');
  same('{"s":"12345678901234567890 stays a string","n":null,"t":true,"u":"\\u00e9 \\" \\\\"}'.replace('\\u00e9', 'é'));
  // Ordinary numbers are ordinary numbers: same values and types as JSON.parse.
  const text = '{"a":1,"b":-2.5,"c":1e3,"d":9007199254740991,"e":[0.1,100000000000000000000],"f":"x"}';
  assert.deepStrictEqual(F.parseJsonExact(text), JSON.parse(text));
  assert.strictEqual(F.stringifyJsonExact(F.parseJsonExact(text)), JSON.stringify(JSON.parse(text)));
  // Exact numbers are marked, not strings.
  const v = F.parseJsonExact('{"id":12345678901234567890}');
  assert.strictEqual(F.isExactNumber(v.id), true); assert.strictEqual(String(v.id), '12345678901234567890');
  assert.strictEqual(F.isExactNumber(v), false); assert.strictEqual(F.isExactNumber('12345678901234567890'), false);
  // Indentation works like JSON.stringify's.
  assert.strictEqual(F.stringifyJsonExact(v, 2), '{\n  "id": 12345678901234567890\n}');
  assert.strictEqual(F.stringifyJsonExact({ a: 1 }, 2), JSON.stringify({ a: 1 }, null, 2));
});
test('parseJsonExact: invalid JSON fails with the same message as JSON.parse, and a string that looks like the marker is safe', () => {
  const F = require('../lib/format');
  for (const bad of ['{"id":12345678901234567890', '{"a":12345678901234567890x}', '[01234567890123456789]', '{"a":1.}', '', '{"a":+12345678901234567890}', '[12345678901234567890 12345678901234567890]',
    '{12345678901234567890:1}', '{"a":1,12345678901234567890 : 2}', '{1e400:1}', '{-12345678901234567890:"x"}', '[{9007199254740993\n:[]}]']) {
    let want; try { JSON.parse(bad); } catch (e) { want = e.message; }
    assert.throws(() => F.parseJsonExact(bad), (e) => e instanceof SyntaxError && e.message === want, bad);
  }
  // Strings that contain digits, escapes and quotes are left alone.
  const tricky = '{"a":"\\"12345678901234567890\\"","b":"\\\\","c":12345678901234567890,"d":"\\\\\\"99999999999999999999"}';
  assert.strictEqual(F.stringifyJsonExact(F.parseJsonExact(tricky)), tricky);
  // Numbers too small for 15 digits of precision, and other spellings of one value.
  for (const t of ['[1.23456789e-320]', '[2.2250738585072011e-308]', '[5e-324]', '[123456789012345678e-5]', '[1.0000000000000001]']) assert.strictEqual(F.stringifyJsonExact(F.parseJsonExact(t)), t);
  for (const t of ['[1.50]', '[15e-1]', '[0.15E1]', '[1e21]', '[100e-2]', '[0e400]', '[0.0]', '[1.5e300]']) assert.strictEqual(F.isExactNumber(F.parseJsonExact(t)[0]), false, t);
  // Nested too deeply for the careful path: still parsed, as JSON.parse would.
  const deep = '{"deep":' + '['.repeat(3000) + ']'.repeat(3000) + ',"big":12345678901234567890,"id":7}';
  assert.strictEqual(F.parseJsonExact(deep).id, 7);
  // Large inputs stay fast.
  const big = '[' + Array.from({ length: 200000 }, (_, i) => '{"id":' + (10n ** 19n + BigInt(i)) + ',"s":"x\\"y"}').join(',') + ']';
  const t0 = Date.now();
  assert.ok(F.stringifyJsonExact(F.parseJsonExact(big)) === big, 'a 200,000-item list of big ids changed'); // no diff of 8 MB on failure
  assert.ok(Date.now() - t0 < 10000, 'took ' + (Date.now() - t0) + ' ms');
});
