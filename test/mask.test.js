const test = require('node:test');
const assert = require('node:assert');
const M = require('../lib/mask');
const { normalizeRequest } = require('../lib/request');
const { MASK } = M;

test('MASK is four bullets', () => assert.strictEqual(MASK, '\u2022\u2022\u2022\u2022'));

test('header name heuristic', () => {
  for (const n of ['Authorization', 'proxy-authorization', 'Cookie', 'SET-COOKIE', 'X-Auth-Token', 'X-API-Key', 'x_api_key', 'apikey', 'X-Client-Secret', 'X-Password', 'X-Passwd', 'X-Session-Id', 'My-Session']) {
    assert.ok(M.isSecretHeaderName(n), n);
  }
  for (const n of ['Content-Type', 'Accept', 'X-Request-Id', 'User-Agent', 'X-Trace']) assert.ok(!M.isSecretHeaderName(n), n);
});

test('variable heuristic and the secret flag', () => {
  assert.ok(M.isSecretVarName('accessToken') && M.isSecretVarName('DB_PASSWORD') && M.isSecretVarName('api-key') && M.isSecretVarName('sessionId'));
  assert.ok(M.isSecretVarName('Authorization') && M.isSecretVarName('cookie'));
  assert.ok(!M.isSecretVarName('baseUrl') && !M.isSecretVarName('userId'));
  assert.ok(M.isSecretVarRow({ key: 'baseUrl', value: 'x', secret: true }));
  assert.ok(M.isSecretVarRow({ key: 'jwtToken', value: 'x' }), 'old row without the flag still masked by name');
  assert.ok(!M.isSecretVarRow({ key: 'baseUrl', value: 'x', secret: false }));
});

test('maskRequest masks auth secrets and secret headers, nothing else; input untouched', () => {
  const req = normalizeRequest({
    url: 'http://h/x', headers: [{ key: 'Authorization', value: 'Bearer abc', enabled: true }, { key: 'Accept', value: 'a/b', enabled: true }, { key: 'X-Api-Key', value: '', enabled: true }],
    auth: { type: 'bearer', token: 'tok-123', username: 'bob', password: 'pw-1234', keyName: 'X-K', keyValue: 'kv-1234', clientId: 'cid', clientSecret: 'cs-1234', accessToken: 'at-1234', tokenUrl: 'http://t' }
  });
  const before = JSON.stringify(req);
  const m = M.maskRequest(req);
  assert.strictEqual(JSON.stringify(req), before);
  assert.deepStrictEqual([m.auth.token, m.auth.password, m.auth.keyValue, m.auth.clientSecret, m.auth.accessToken], Array(5).fill(MASK));
  assert.deepStrictEqual([m.auth.username, m.auth.clientId, m.auth.keyName, m.auth.tokenUrl], ['bob', 'cid', 'X-K', 'http://t']);
  assert.strictEqual(m.headers[0].value, MASK);
  assert.strictEqual(m.headers[1].value, 'a/b');
  assert.strictEqual(m.headers[2].value, '', 'empty values are not turned into a mask');
  assert.strictEqual(M.maskRequest(normalizeRequest({})).auth.token, '');
});

test('env / globals: flag or name masks; non-secret rows and empty values untouched', () => {
  const doc = { activeEnv: 'e1', globals: [{ key: 'api_key', value: 'g-secret-1', enabled: true }], envs: [{ id: 'e1', name: 'dev', vars: [
    { key: 'host', value: 'http://x', enabled: true }, { key: 'pin', value: '4711', enabled: true, secret: true }, { key: 'refresh_token', value: 'r-1234', enabled: true }, { key: 'password', value: '', enabled: true }] }] };
  const m = M.maskEnvironmentsDoc(doc);
  assert.deepStrictEqual(m.envs[0].vars.map((v) => v.value), ['http://x', MASK, MASK, '']);
  assert.strictEqual(m.globals[0].value, MASK);
  assert.strictEqual(m.envs[0].vars[1].secret, true, 'flag survives');
  assert.strictEqual(doc.envs[0].vars[1].value, '4711');
});

test('response headers: secret names masked, Set-Cookie keeps name and attributes only', () => {
  const m = M.maskHeaderPairs([['content-type', 'application/json'], ['set-cookie', 'sid=abcdef; Path=/; HttpOnly'], ['set-cookie', 'b=2'], ['x-auth-token', 'zzz'], ['www-authenticate', 'Bearer realm="x"']]);
  assert.deepStrictEqual(m, [['content-type', 'application/json'], ['set-cookie', 'sid=' + MASK + '; Path=/; HttpOnly'], ['set-cookie', 'b=' + MASK], ['x-auth-token', MASK], ['www-authenticate', 'Bearer realm="x"']]);
});

test('collectSecretValues + scrubText: values removed from body, headers, urls; >= 4 chars only', () => {
  const secrets = M.collectSecretValues({
    auth: { type: 'basic', username: 'bob', password: 'hunter22', token: 'T0k3n-value' },
    headers: [['Authorization', 'Bearer T0k3n-value'], ['Authorization', 'Basic Ym9iOmh1bnRlcjIy'], ['Cookie', 'sid=cookie-val; theme=dark'], ['Accept', 'text/plain']],
    varRows: [[{ key: 'k', value: 'flagged-secret', secret: true, enabled: true }, { key: 'pass', value: 'abc', enabled: true }, { key: 'plain', value: 'visible-value', enabled: true }, { key: 'api_key', value: 'off-row-secret', enabled: false }]]
  });
  for (const v of ['hunter22', 'T0k3n-value', 'Ym9iOmh1bnRlcjIy', 'cookie-val', 'flagged-secret']) assert.ok(secrets.includes(v), v);
  for (const v of ['abc', 'visible-value', 'text/plain', 'bob', 'off-row-secret']) assert.ok(!secrets.includes(v), 'must not include ' + v);
  const body = JSON.stringify({ echoed: 'Bearer T0k3n-value', basic: 'Basic Ym9iOmh1bnRlcjIy', again: 'T0k3n-value', note: 'visible-value', url: 'http://h/?k=flagged-secret' });
  const out = M.scrubText(body, secrets);
  assert.ok(!/T0k3n-value|Ym9iOmh1bnRlcjIy|flagged-secret/.test(out), out);
  assert.ok(out.includes('visible-value'));
  assert.strictEqual((out.match(new RegExp(MASK, 'g')) || []).length, 4);
  assert.strictEqual(M.scrubText('xx abc xx', ['abc']), 'xx abc xx', 'values shorter than 4 chars are never scrubbed');
  assert.strictEqual(M.scrubText('prefix-secret1234 and secret1234', ['secret1234', 'prefix-secret1234']), MASK + ' and ' + MASK, 'longest first');
});

test('write-back: a field that is exactly the mask keeps the stored value (auth + headers)', () => {
  const stored = normalizeRequest({
    url: 'http://h', headers: [{ key: 'Authorization', value: 'Bearer old-1', enabled: true }, { key: 'X-Api-Key', value: 'old-key', enabled: true }, { key: 'Accept', value: 'x', enabled: true }],
    auth: { type: 'bearer', token: 'stored-token', password: 'stored-pw', clientSecret: 'stored-cs' }
  });
  const fromAgent = normalizeRequest({
    url: 'http://h/changed', headers: [{ key: 'authorization', value: MASK, enabled: true }, { key: 'X-Api-Key', value: 'brand-new', enabled: true }, { key: 'Accept', value: MASK, enabled: true }],
    auth: { type: 'bearer', token: MASK, password: 'typed-pw', clientSecret: MASK, accessToken: MASK }
  });
  const merged = M.unmaskRequest(fromAgent, stored);
  assert.strictEqual(merged.auth.token, 'stored-token');
  assert.strictEqual(merged.auth.password, 'typed-pw', 'a real new value wins');
  assert.strictEqual(merged.auth.clientSecret, 'stored-cs');
  assert.strictEqual(merged.auth.accessToken, '', 'mask with nothing stored -> empty');
  assert.strictEqual(merged.headers[0].value, 'Bearer old-1', 'matched by header name, case-insensitively');
  assert.strictEqual(merged.headers[1].value, 'brand-new');
  assert.strictEqual(merged.headers[2].value, MASK, 'a non-secret field that happens to read as the mask is left alone');
  assert.strictEqual(merged.url, 'http://h/changed');
  // brand-new request: nothing stored -> empty, never the literal bullets
  const created = M.unmaskRequest(fromAgent, null);
  assert.strictEqual(created.auth.token, '');
  assert.strictEqual(created.headers[0].value, '');
});

test('write-back for variable rows: mask keeps stored value by key; new -> empty; real values replace', () => {
  const stored = [{ key: 'token', value: 'real-token', enabled: true, secret: true }, { key: 'host', value: 'h', enabled: true }];
  const incoming = [{ key: 'token', value: MASK, enabled: true, secret: true }, { key: 'host', value: 'h2', enabled: true }, { key: 'fresh_secret', value: MASK, enabled: true }];
  const out = M.unmaskVarRows(incoming, stored);
  assert.deepStrictEqual(out.map((r) => r.value), ['real-token', 'h2', '']);
  assert.strictEqual(out[0].secret, true);
});

test('maskNode masks every request in a tree; export-shaped input stays intact', () => {
  const tree = [{ id: 'c', name: 'C', items: [{ type: 'folder', id: 'f', name: 'F', items: [{ type: 'request', id: 'r', name: 'R', request: normalizeRequest({ url: 'u', auth: { type: 'bearer', token: 'zzzz-1' } }) }] }] }];
  const m = M.maskNode(tree);
  assert.strictEqual(m[0].items[0].items[0].request.auth.token, MASK);
  assert.strictEqual(tree[0].items[0].items[0].request.auth.token, 'zzzz-1');
});

/* ------------------------------------------------------------ security review round: heuristic, structural masking, encoded scrubbing */

test('F9 name heuristic: pwd/pass/key/credential/bearer/jwt/auth/private/signature/sig/otp/pin/connection string match; keyboard/monkey do not', () => {
  for (const n of ['pwd', 'db_pwd', 'pass', 'x-pass', 'key', 'api_key', 'x-auth-key', 'X-Key', 'accessKey', 'credential', 'user_credentials', 'bearer', 'jwt', 'auth', 'x-auth', 'private', 'privateKey',
    'signature', 'sig', 'x-sig', 'otp', 'pin', 'connection_string', 'ConnectionString', 'conn-str', 'connStr', 'Authorization', 'access_token', 'client_secret']) {
    assert.ok(M.isSecretVarName(n), 'var ' + n);
    assert.ok(M.isSecretHeaderName(n), 'header ' + n);
  }
  for (const n of ['keyboard', 'monkey', 'passenger', 'author', 'pinned', 'signal', 'authority', 'keys', 'baseUrl', 'userId', 'www-authenticate', 'Content-Type', 'X-Request-Id', 'compass']) {
    assert.ok(!M.isSecretVarName(n), 'var ' + n);
  }
});

test('F3 scrubbing covers encoded forms: raw, percent, app query encoding, form (+), JSON escapes, any letter case, basic base64', () => {
  const v = 'ab+cd=ef&gh /"x\\y';
  const forms = M.secretVariants(v);
  assert.ok(forms.includes(v));
  assert.ok(forms.includes(encodeURIComponent(v)), 'encodeURIComponent');
  assert.ok(forms.includes('ab%2Bcd%3Def%26gh%20/%22x%5Cy'), 'the app query encoding (keeps / readable)');
  assert.ok(forms.includes('ab%2Bcd%3Def%26gh+%2F%22x%5Cy'), 'form-urlencoded: + for the space');
  assert.ok(forms.includes('ab+cd=ef&gh /\\"x\\\\y'), 'JSON string escape');
  const scrub = M.makeScrubber([v]);
  for (const f of forms) assert.ok(!scrub('prefix ' + f + ' suffix').includes(f.slice(0, 6) + f.slice(6)), f);
  assert.strictEqual(scrub('x ' + encodeURIComponent(v).toLowerCase() + ' y'), 'x ' + MASK + ' y', 'percent hex in lower case');
  assert.strictEqual(scrub('x ' + v.toUpperCase() + ' y'), 'x ' + MASK + ' y', 'upper case');
  assert.strictEqual(scrub('a "' + JSON.stringify(JSON.stringify(v).slice(1, -1)).slice(1, -1) + '" b'), 'a "' + MASK + '" b', 'JSON inside a JSON string (an API echoing a body)');
  const secrets = M.collectSecretValues({ auth: { type: 'basic', username: 'bob', password: 'pw12345' } });
  assert.ok(secrets.includes(Buffer.from('bob:pw12345').toString('base64')), 'base64 of user:pass');
  assert.strictEqual(M.scrubText('x 1234 y', ['1234']), 'x ' + MASK + ' y');
  assert.strictEqual(M.scrubText('x 123 y', ['123']), 'x 123 y', 'shorter than 4 is never scrubbed');
});

test('F8 maskUrl: secret-named query values and userinfo; mask / unmask round trip is byte-identical', () => {
  const url = 'http://h/p?api_key=a%2Bb%3D1&page=2&token={{t}}&Pwd=x#frag';
  const masked = M.maskUrl(url);
  assert.strictEqual(masked, 'http://h/p?api_key=' + MASK + '&page=2&token={{t}}&Pwd=' + MASK + '#frag', 'variable references stay readable');
  assert.strictEqual(M.maskUrl('http://bob:hunter22@h/x'), 'http://bob:' + MASK + '@h/x');
  assert.strictEqual(M.maskUrl('http://ghp_abcdef@h/x'), 'http://' + MASK + '@h/x');
  assert.strictEqual(M.maskUrl('http://h/x?plain=1'), 'http://h/x?plain=1');
  const back = M.unmaskRequestStrict({ url: masked, params: [] }, { url });
  assert.deepStrictEqual(back.problems, []);
  assert.strictEqual(back.model.url, url);
  const dup = M.unmaskRequestStrict({ url: 'http://h/?token=' + MASK + '&token=' + MASK }, { url: 'http://h/?token=one&token=two' });
  assert.strictEqual(dup.model.url, 'http://h/?token=one&token=two', 'matched by key and occurrence');
  const noCounterpart = M.unmaskRequestStrict({ url: 'http://h/?secret_x=' + MASK }, { url: 'http://h/' });
  assert.deepStrictEqual(noCounterpart.problems, ['query parameter "secret_x"']);
  assert.strictEqual(M.unmaskRequest({ url: 'http://h/?secret_x=' + MASK }, null).url, 'http://h/?secret_x=', 'lenient (import): empty, never the mask');
});

test('F8 JSON bodies: secret-named keys at any depth are masked; the unchanged round trip is byte-identical; numbers survive; invalid JSON is left alone', () => {
  const raw = '{ "user" : "bob",\n  "password":"JSON-PW-1","nested":{"client_secret":"CS-2","count":3.50,"big":1E3,"apiKey":"K\\"q\\u0041"},\n "items":[{"token":"T-3"},{"x":1}],"pin":4711,"auth":{"a":["p",2],"b":null},"empty":"","password2":"" }';
  const masked = M.maskJsonText(raw);
  for (const leak of ['JSON-PW-1', 'CS-2', 'T-3', '4711', 'K\\"q']) assert.ok(!masked.includes(leak), leak);
  assert.ok(masked.includes('"user" : "bob"') && masked.includes('"count":3.50') && masked.includes('"big":1E3'), 'everything else keeps its exact text');
  assert.strictEqual(JSON.parse(masked).nested.client_secret, MASK);
  assert.strictEqual(JSON.parse(masked).pin, MASK);
  assert.deepStrictEqual(JSON.parse(masked).auth, { a: [MASK, MASK], b: null });
  assert.strictEqual(JSON.parse(masked).empty, '');
  const problems = [];
  assert.strictEqual(M.unmaskJsonText(masked, raw, problems, false), raw, 'masked -> saved back unchanged -> byte-identical');
  assert.deepStrictEqual(problems, []);
  // a real new value wins; one mask next to it is still restored
  const edited = masked.replace('"password":"' + MASK + '"', '"password":"new-pw"');
  assert.ok(M.unmaskJsonText(edited, raw, [], false).includes('"password":"new-pw"'));
  // nothing stored at that path
  const p2 = [];
  M.unmaskJsonText('{"token":"' + MASK + '"}', '{"other":1}', p2, false);
  assert.deepStrictEqual(p2, ['JSON key "token"']);
  assert.strictEqual(M.unmaskJsonText('{"token":"' + MASK + '"}', null, [], true), '{"token":""}');
  assert.strictEqual(M.maskJsonText('{"password": "x1234", oops}'), '{"password": "x1234", oops}', 'not JSON: left as is');
  assert.strictEqual(M.maskJsonText('{"password":"{{pw}}"}'), '{"password":"{{pw}}"}', 'a bare variable reference is not a secret value');
  assert.strictEqual(M.maskJsonText('{"a":{"b":{"key":"deep-secret-1"}}}'), '{"a":{"b":{"key":"' + MASK + '"}}}');
});

test('F8 maskRequest: query rows, urlencoded / form-data text fields and JSON bodies (raw + GraphQL variables); write-back by location; round trip identical', () => {
  const stored = normalizeRequest({
    method: 'POST', url: 'http://h/x?api_key=QS-1&page=2',
    params: [{ key: 'api_key', value: 'QS-1', enabled: true }, { key: 'page', value: '2', enabled: true }, { key: 'sig', value: 'DISABLED-SIG', enabled: false }],
    body: {
      mode: 'raw', rawType: 'json', raw: '{"password":"P-1","n":1}',
      urlencoded: [{ key: 'client_secret', value: 'UE-1', enabled: true }, { key: 'name', value: 'x', enabled: true }],
      formdata: [{ key: 'otp', value: 'FD-1', enabled: true, type: 'text', path: '' }, { key: 'file', value: '', enabled: true, type: 'file', path: 'C:\\x\\pin.txt' }],
      graphql: { query: '{ a }', variables: '{"credentials":{"user":"u","pass":"G-1"}}', operationName: '' },
    },
  });
  const m = M.maskRequest(stored);
  const text = JSON.stringify(m);
  for (const leak of ['QS-1', 'DISABLED-SIG', 'P-1', 'UE-1', 'FD-1', 'G-1']) assert.ok(!text.includes(leak), leak);
  assert.strictEqual(m.url, 'http://h/x?api_key=' + MASK + '&page=2');
  assert.strictEqual(m.params[0].value, MASK); assert.strictEqual(m.params[1].value, '2'); assert.strictEqual(m.params[2].value, MASK);
  assert.strictEqual(m.body.urlencoded[0].value, MASK); assert.strictEqual(m.body.urlencoded[1].value, 'x');
  assert.strictEqual(m.body.formdata[0].value, MASK); assert.strictEqual(m.body.formdata[1].path, 'C:\\x\\pin.txt', 'a file path is not a secret value');
  assert.strictEqual(JSON.parse(m.body.graphql.variables).credentials.pass, MASK);
  assert.strictEqual(JSON.stringify(stored).includes('QS-1'), true, 'input untouched');
  const r = M.unmaskRequestStrict(m, stored);
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(JSON.stringify(r.model), JSON.stringify(stored), 'mask -> save back unchanged -> identical model');
  assert.strictEqual(r.model.body.raw, stored.body.raw, 'byte-identical body');
  // no counterpart anywhere: every place is reported, nothing is written
  const fresh = M.unmaskRequestStrict(m, null);
  assert.deepStrictEqual(fresh.problems.sort(), ['JSON key "credentials.pass"', 'JSON key "credentials.user"', 'JSON key "password"', 'form field "client_secret"', 'form-data field "otp"', 'query parameter "api_key"', 'query parameter "sig"'].sort());
  const lenient = M.unmaskRequest(m, null);
  assert.ok(!JSON.stringify(lenient).includes(MASK), 'lenient write-back (import) never keeps the literal');
});

test('issue 44: a non-ASCII secret is also scrubbed in the form its UTF-8 bytes take when read as Windows-1252', () => {
  const v = 'Pässwört-Geheim-9';
  const garbled = new TextDecoder('windows-1252').decode(new TextEncoder().encode(v));
  assert.strictEqual(garbled, 'PÃ¤sswÃ¶rt-Geheim-9');
  assert.ok(M.secretVariants(v).includes(garbled));
  assert.strictEqual(M.scrubText('envoy\u00e9: token=' + garbled + '</p>', [v]), 'envoy\u00e9: token=' + MASK + '</p>');
  const ar = new TextDecoder('windows-1252').decode(new TextEncoder().encode('كلمة-سرية'));
  assert.strictEqual(M.scrubText('x ' + ar + ' y', ['كلمة-سرية']), 'x ' + MASK + ' y');
  assert.strictEqual(M.secretVariants('plain-ascii-1234').some((x) => /[\u0080-\uffff]/.test(x)), false, 'nothing is added for an ASCII secret');
});

/* ---------------------------------------------------------- issue 48: masking time grows with the text, not with its square */
test('issue 48: a large body with many values under a secret-named key is masked and restored in well under a second per pass', () => {
  const raw = JSON.stringify({ token: Array.from({ length: 80000 }, (_, i) => 100000 + i), note: 'kept' }); // about 560 KB, 80,000 spans
  const timed = (fn) => { const t = process.hrtime.bigint(); const out = fn(); return [out, Number(process.hrtime.bigint() - t) / 1e6]; };
  const [masked, maskMs] = timed(() => M.maskJsonText(raw));
  const [back, unmaskMs] = timed(() => M.unmaskJsonText(masked, raw, [], false));
  assert.strictEqual(masked, '{"token":[' + Array(80000).fill('"' + MASK + '"').join(',') + '],"note":"kept"}');
  assert.strictEqual(back, raw, 'restored byte for byte');
  // one pass takes tens of milliseconds; rebuilding the text once per span took over 20 seconds each way
  assert.ok(maskMs < 3000, 'maskJsonText took ' + Math.round(maskMs) + ' ms');
  assert.ok(unmaskMs < 3000, 'unmaskJsonText took ' + Math.round(unmaskMs) + ' ms');
});

test('issue 48: the one-pass replacement gives what replacing span by span gave', () => {
  const spanBySpan = (text, spans) => { spans.slice().sort((a, b) => b.start - a.start).forEach((s) => { text = text.slice(0, s.start) + s.text + text.slice(s.end); }); return text; };
  // the high bits: the low ones of this kind of generator repeat every few calls
  let seed = 48; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  let touching = 0, atStart = 0, atEnd = 0, total = 0;
  for (let round = 0; round < 300; round++) {
    const text = Array.from({ length: rnd(60) }, () => 'abcdef"{}[],: '[rnd(14)]).join('');
    const spans = []; let at = 0;
    while (spans.length < 12) { // what the callers give: at least one character each, inside the text, not overlapping
      const start = at + rnd(4), end = start + 1 + rnd(4);
      if (end > text.length) break;
      if (spans.length && start === at) touching++;
      if (start === 0) atStart++;
      if (end === text.length) atEnd++;
      spans.push({ start, end, text: ['', 'X', '"' + MASK + '"', 'longer replacement'][rnd(4)] });
      at = end; total++;
    }
    const shuffled = spans.slice().sort(() => rnd(3) - 1);
    assert.strictEqual(M._replaceSpans(text, shuffled.map((s) => ({ ...s }))), spanBySpan(text, spans), JSON.stringify({ text, spans }));
  }
  assert.ok(total > 1000 && touching > 100 && atStart > 20 && atEnd > 20, 'the generator covers touching spans and both ends: ' + JSON.stringify({ total, touching, atStart, atEnd }));
  assert.strictEqual(M._replaceSpans('abc', []), 'abc');
});

/* ---- inputs that took quadratic time (issue 58) ---- */

/** Run fn, fail when it takes longer than ms (issue 58: these inputs took seconds before the fix). */
function within58(ms, fn) {
  const t0 = Date.now(); const out = fn(); const took = Date.now() - t0;
  assert.ok(took < ms, 'took ' + took + ' ms (limit ' + ms + ')');
  return out;
}
/** A small seeded generator, so a failing case can be replayed. */
function rng58(seed) { return (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 12) % n; }; }

test('collectSecretValues: "Bearer", many spaces, then line breaks takes linear time (issue 58)', () => {
  const v = 'Bearer' + ' '.repeat(40000) + '\nx\ny';
  const out = within58(1000, () => M.collectSecretValues({ headers: [['Authorization', v]] }));
  assert.deepStrictEqual(out, [v]);
});

test('collectSecretValues: the scheme payload is the same as the old pattern on generated input (issue 58)', () => {
  const rnd = rng58(5858);
  const schemes = ['Bearer', 'basic', 'TOKEN', 'Digest', 'negotiate', 'Tokens', 'Bearerx', 'x'];
  const parts = ['abcd', 'e', ' ', '  ', '\t', '\n', '\r', '\r\n', '\u2028', '\u2029', '\u00a0', '\ufeff', '='];
  for (let i = 0; i < 4000; i++) {
    let v = (rnd(3) ? '' : ' ') + schemes[rnd(schemes.length)];
    const n = rnd(8); for (let j = 0; j < n; j++) v += parts[rnd(parts.length)];
    const expected = [];
    const add = (x) => { if (x.length >= 4 && expected.indexOf(x) < 0) expected.push(x); };
    add(v);
    const old = /^(?:bearer|basic|token|digest|negotiate)\s+(.+)$/i.exec(v.trim());
    if (old) add(old[1]);
    assert.deepStrictEqual(M.collectSecretValues({ headers: [['Authorization', v]] }), expected, JSON.stringify(v));
  }
});
