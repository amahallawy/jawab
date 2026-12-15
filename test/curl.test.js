const test = require('node:test');
const assert = require('node:assert');
const { parseCurl, toCurl } = require('../lib/curl');
const { normalizeRequest, resolveModel } = require('../lib/request');

const hdr = (m, name) => (m.headers.find(h => h.key.toLowerCase() === name.toLowerCase()) || {}).value;

test('simple GET, quotes and curl.exe', () => {
  const m = parseCurl("curl.exe 'https://a.com/x?y=1'");
  assert.strictEqual(m.method, 'GET'); assert.strictEqual(m.url, 'https://a.com/x?y=1');
});
test('-X, -H with single and double quotes, escapes', () => {
  const m = parseCurl(`curl -X PUT "https://a.com" -H 'X-A: one' --header "X-B: say \\"hi\\""`);
  assert.strictEqual(m.method, 'PUT');
  assert.strictEqual(hdr(m, 'X-A'), 'one'); assert.strictEqual(hdr(m, 'X-B'), 'say "hi"');
});
test('bash backslash continuation + JSON body -> POST raw json', () => {
  const m = parseCurl("curl https://a.com/api \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"a\":1}'");
  assert.strictEqual(m.method, 'POST'); assert.strictEqual(m.body.mode, 'raw');
  assert.strictEqual(m.body.rawType, 'json'); assert.strictEqual(m.body.raw, '{"a":1}');
  assert.strictEqual(hdr(m, 'content-type'), undefined); // auto from body type
});
test('Windows cmd ^ multi-line', () => {
  const cmd = 'curl ^"https://a.com/api?x=1^" ^\r\n  -H ^"accept: */*^" ^\r\n  -H ^"content-type: application/json^" ^\r\n  --data-raw ^"^{^\\^"name^\\^":^\\^"bob^\\^"^}^"';
  const m = parseCurl(cmd);
  assert.strictEqual(m.url, 'https://a.com/api?x=1');
  assert.strictEqual(hdr(m, 'accept'), '*/*');
  assert.strictEqual(m.body.raw, '{"name":"bob"}');
  assert.strictEqual(m.method, 'POST');
});
test('PowerShell backtick multi-line', () => {
  const m = parseCurl('curl.exe -X POST `\n  "https://a.com/p" `\n  -H "X-T: 1" `\n  -d "a=b"');
  assert.strictEqual(m.url, 'https://a.com/p'); assert.strictEqual(hdr(m, 'X-T'), '1');
  assert.strictEqual(m.body.mode, 'urlencoded'); assert.deepStrictEqual(m.body.urlencoded.map(r => [r.key, r.value]), [['a', 'b']]);
});
test('multiple -d joined with &; method inferred POST; urlencoded rows decoded', () => {
  const m = parseCurl("curl https://a.com -d 'a=1' --data 'b=x%20y' --data-raw 'c=3'");
  assert.strictEqual(m.method, 'POST');
  assert.deepStrictEqual(m.body.urlencoded.map(r => [r.key, r.value]), [['a', '1'], ['b', 'x y'], ['c', '3']]);
});
test('--data-urlencode', () => {
  const m = parseCurl("curl https://a.com --data-urlencode 'q=a b&c' --data-urlencode 'z=1'");
  assert.deepStrictEqual(m.body.urlencoded.map(r => [r.key, r.value]), [['q', 'a b&c'], ['z', '1']]);
});
test('-F text and file', () => {
  const m = parseCurl("curl https://a.com/up -F 'name=Bob' -F 'file=@/tmp/a b/photo.png;type=image/png'");
  assert.strictEqual(m.method, 'POST'); assert.strictEqual(m.body.mode, 'formdata');
  assert.deepStrictEqual(m.body.formdata.map(f => [f.key, f.type, f.value, f.path]),
    [['name', 'text', 'Bob', ''], ['file', 'file', 'photo.png', '/tmp/a b/photo.png']]);
});
test('-u -> basic auth; -u without password', () => {
  assert.deepStrictEqual(parseCurl('curl -u bob:s3:cret https://a.com').auth, { type: 'basic', username: 'bob', password: 's3:cret' });
  assert.strictEqual(parseCurl('curl --user bob https://a.com').auth.password, '');
});
test('-G moves data to the query; explicit GET', () => {
  const m = parseCurl("curl -G https://a.com/s?x=1 -d 'q=2' -d 'r=3'");
  assert.strictEqual(m.method, 'GET'); assert.strictEqual(m.url, 'https://a.com/s?x=1&q=2&r=3'); assert.strictEqual(m.body.mode, 'none');
});
test('-I -> HEAD; -X wins over inferred method', () => {
  assert.strictEqual(parseCurl('curl -I https://a.com').method, 'HEAD');
  assert.strictEqual(parseCurl("curl -X PATCH -d 'a=1' https://a.com").method, 'PATCH');
});
test('Bearer header -> bearer auth', () => {
  const m = parseCurl("curl https://a.com -H 'Authorization: Bearer tok123'");
  assert.deepStrictEqual(m.auth, { type: 'bearer', token: 'tok123' }); assert.strictEqual(m.headers.length, 0);
});
test('--url, -A, -b, -e', () => {
  const m = parseCurl("curl --url https://a.com -A 'UA/1' -b 'sid=9' -e https://ref.com");
  assert.strictEqual(m.url, 'https://a.com');
  assert.strictEqual(hdr(m, 'User-Agent'), 'UA/1'); assert.strictEqual(hdr(m, 'Cookie'), 'sid=9'); assert.strictEqual(hdr(m, 'Referer'), 'https://ref.com');
});
test('ignored flags do not swallow the next token', () => {
  const m = parseCurl("curl --compressed -k -L -s -v -sS https://a.com -H 'X: 1'");
  assert.strictEqual(m.url, 'https://a.com'); assert.strictEqual(hdr(m, 'X'), '1');
});
test('combined short flags and attached value', () => {
  const m = parseCurl("curl -sSXPOST https://a.com -H'X: 1'");
  assert.strictEqual(m.method, 'POST'); assert.strictEqual(hdr(m, 'X'), '1');
});
test('$\'...\' ANSI-C quoting (Chrome bash)', () => {
  const m = parseCurl("curl 'https://a.com' --data-raw $'{\"a\":\"line1\\nline2\"}'");
  assert.strictEqual(m.body.raw, '{"a":"line1\nline2"}');
});
test('errors: empty and missing URL', () => {
  assert.throws(() => parseCurl('  '));
  assert.throws(() => parseCurl('curl -X POST'));
});
test('toCurl -> parseCurl round trip (resolved model)', () => {
  const model = normalizeRequest({
    method: 'POST', url: 'https://a.com/api?x=1',
    headers: [{ key: 'X-Test', value: "it's", enabled: true }],
    body: { mode: 'raw', rawType: 'json', raw: '{"a":"b\'c"}' },
    auth: { type: 'bearer', token: 'tok' },
  });
  const cmd = toCurl(resolveModel(model, {}));
  assert.match(cmd, /^curl -X POST 'https:\/\/a\.com\/api\?x=1' \\\n/);
  const back = parseCurl(cmd);
  assert.strictEqual(back.method, 'POST'); assert.strictEqual(back.url, 'https://a.com/api?x=1');
  assert.strictEqual(hdr(back, 'X-Test'), "it's");
  assert.deepStrictEqual(back.auth, { type: 'bearer', token: 'tok' });
  assert.strictEqual(back.body.rawType, 'json'); assert.strictEqual(back.body.raw, '{"a":"b\'c"}');
});
test('toCurl round trip: urlencoded, form-data, basic auth, HEAD, plain GET one-liner', () => {
  const rt = (o) => parseCurl(toCurl(resolveModel(normalizeRequest(o), {})));
  const u = rt({ method: 'POST', url: 'h.com', body: { mode: 'urlencoded', urlencoded: [{ key: 'a', value: 'x y&z', enabled: true }] } });
  assert.deepStrictEqual(u.body.urlencoded.map(r => [r.key, r.value]), [['a', 'x y&z']]);
  const f = rt({ method: 'POST', url: 'h.com', body: { mode: 'formdata', formdata: [{ key: 't', value: 'v', type: 'text', enabled: true }, { key: 'f', type: 'file', path: 'C:\\x\\a.txt', enabled: true }] } });
  assert.deepStrictEqual(f.body.formdata.map(r => [r.key, r.type, r.path]), [['t', 'text', ''], ['f', 'file', 'C:\\x\\a.txt']]);
  assert.deepStrictEqual(rt({ url: 'h.com', auth: { type: 'basic', username: 'u', password: 'p:q' } }).auth, { type: 'basic', username: 'u', password: 'p:q' });
  assert.strictEqual(rt({ method: 'HEAD', url: 'h.com' }).method, 'HEAD');
  assert.strictEqual(toCurl(resolveModel(normalizeRequest({ url: 'http://h.com', settings: { followRedirects: false } }), {})), "curl 'http://h.com'");
});

/* ------------------------------------------------------------ GraphQL */
const gqlModel = (g, extra) => normalizeRequest(Object.assign({ method: 'POST', url: 'https://a.com/graphql', body: { mode: 'graphql', graphql: g } }, extra));

test('toCurl: GraphQL body is exported as a JSON body with a JSON Content-Type', () => {
  const cmd = toCurl(resolveModel(gqlModel({ query: 'query Q($id: ID!) { user(id: $id) { name } }', variables: '{ "id": "u1" }', operationName: 'Q' }), {}));
  assert.ok(cmd.startsWith("curl -X POST 'https://a.com/graphql' \\\n"));
  assert.match(cmd, /-H 'Content-Type: application\/json'/);
  const m = /--data-raw '(.*)'/.exec(cmd);
  assert.deepStrictEqual(JSON.parse(m[1]), { query: 'query Q($id: ID!) { user(id: $id) { name } }', variables: { id: 'u1' }, operationName: 'Q' });
});

test('parseCurl: JSON body with a string "query" field -> GraphQL mode', () => {
  const m = parseCurl(`curl 'https://a.com/graphql' -H 'Content-Type: application/json' --data-raw '{"query":"{ me { id } }","variables":{"a":[1,2]},"operationName":"Me"}'`);
  assert.strictEqual(m.method, 'POST'); assert.strictEqual(m.body.mode, 'graphql');
  assert.strictEqual(m.body.graphql.query, '{ me { id } }');
  assert.deepStrictEqual(JSON.parse(m.body.graphql.variables), { a: [1, 2] });
  assert.strictEqual(m.body.graphql.operationName, 'Me');
  assert.strictEqual(hdr(m, 'content-type'), undefined); // implied by the GraphQL mode
  const bare = parseCurl(`curl https://a.com/graphql -d '{"query":"{ a }"}'`); // no Content-Type header at all
  assert.strictEqual(bare.body.mode, 'graphql'); assert.strictEqual(bare.body.graphql.variables, ''); assert.strictEqual(bare.body.graphql.operationName, '');
  assert.strictEqual(parseCurl(`curl https://a.com/graphql -d '{"query":"{ a }","variables":null}'`).body.graphql.variables, '');
  assert.strictEqual(parseCurl(`curl https://a.com/graphql --json '{"query":"{ a }"}'`).body.mode, 'graphql');
});

test('parseCurl: JSON bodies that are not plain GraphQL requests stay raw', () => {
  const raw = (body) => parseCurl(`curl https://a.com/x -H 'Content-Type: application/json' -d '${body}'`).body;
  assert.strictEqual(raw('{"name":"x"}').mode, 'raw');
  assert.strictEqual(raw('{"query":5}').mode, 'raw');                       // query is not a string
  assert.strictEqual(raw('{"query":"{ a }","extensions":{"p":1}}').mode, 'raw'); // extra keys would be lost
  assert.strictEqual(raw('{"query":"{ a }","variables":[1]}').mode, 'raw');
  assert.strictEqual(raw('[{"query":"{ a }"}]').mode, 'raw');               // batch
  assert.strictEqual(raw('{"query":"{ a }"}').mode, 'graphql');
  const xml = parseCurl(`curl https://a.com/x -H 'Content-Type: application/xml' -d '{"query":"{ a }"}'`).body;
  assert.strictEqual(xml.mode, 'raw'); assert.strictEqual(xml.rawType, 'xml');
});

test('GraphQL round trip: export -> import keeps query, variables, operation name, auth and a manual Content-Type', () => {
  const g = { query: 'mutation Add($n: String!) {\n  add(name: $n) { id }\n}\n', variables: '{\n  "n": "it\'s"\n}', operationName: 'Add' };
  const back = parseCurl(toCurl(resolveModel(gqlModel(g, { auth: { type: 'bearer', token: 't' } }), {})));
  assert.strictEqual(back.body.mode, 'graphql');
  assert.strictEqual(back.body.graphql.query, g.query);
  assert.deepStrictEqual(JSON.parse(back.body.graphql.variables), { n: "it's" });
  assert.strictEqual(back.body.graphql.operationName, 'Add');
  assert.deepStrictEqual(back.auth, { type: 'bearer', token: 't' });
  const manual = parseCurl(toCurl(resolveModel(gqlModel({ query: '{ a }' }, { headers: [{ key: 'Content-Type', value: 'application/graphql+json', enabled: true }] }), {})));
  assert.strictEqual(hdr(manual, 'content-type'), 'application/graphql+json'); assert.strictEqual(manual.body.mode, 'graphql');
  // the imported model normalises into a complete request
  assert.deepStrictEqual(normalizeRequest(back).body.graphql.operationName, 'Add');
});

/* ---- a body on GET or HEAD is not sent: the model, the export and the note agree (issue #32) ---- */

const RQ = require('../lib/request');
const BODIES = {
  raw: { mode: 'raw', rawType: 'json', raw: '{"q":"{{term}}"}' },
  urlencoded: { mode: 'urlencoded', urlencoded: [{ key: 'a', value: '{{term}}', enabled: true }] },
  formdata: { mode: 'formdata', formdata: [{ key: 'a', value: '{{term}}', type: 'text', path: '', enabled: true }] },
  graphql: { mode: 'graphql', graphql: { query: '{ a }', variables: '{"v": "{{term}}"}', operationName: '' } },
};
const withBody = (method, mode, extra) => normalizeRequest(Object.assign({ method, url: 'http://h.test/s', body: BODIES[mode] }, extra));

test('bodyNotSent: true only for GET and HEAD with a body', () => {
  for (const mode of Object.keys(BODIES)) {
    for (const m of ['GET', 'HEAD']) assert.strictEqual(RQ.bodyNotSent(withBody(m, mode)), true, m + ' ' + mode);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.strictEqual(RQ.bodyNotSent(withBody(m, mode)), false, m + ' ' + mode);
  }
  assert.strictEqual(RQ.bodyNotSent(normalizeRequest({ method: 'GET', url: 'http://h.test' })), false);
  assert.strictEqual(RQ.bodyNotSent(null), false);
});

test('buildSpec: GET and HEAD carry no body and no automatic Content-Type; other methods are unchanged', () => {
  for (const mode of Object.keys(BODIES)) {
    for (const m of ['GET', 'HEAD']) {
      const spec = RQ.buildSpec(resolveModel(withBody(m, mode), { term: 'x' }));
      assert.deepStrictEqual([spec.body, spec.headers], [{ mode: 'none' }, []], m + ' ' + mode);
    }
    const post = RQ.buildSpec(resolveModel(withBody('POST', mode), { term: 'x' }));
    assert.notStrictEqual(post.body.mode, 'none', mode);
  }
  assert.deepStrictEqual(RQ.buildSpec(resolveModel(withBody('POST', 'raw'), {})).headers, [['Content-Type', 'application/json']]);
  // what the user typed, and the Auth tab's header, are still sent
  const kept = RQ.buildSpec(resolveModel(withBody('GET', 'raw', { headers: [{ key: 'Content-Type', value: 'text/x', enabled: true }], auth: { type: 'bearer', token: 't' } }), {}));
  assert.deepStrictEqual(kept.headers, [['Content-Type', 'text/x'], ['Authorization', 'Bearer t']]);
  assert.deepStrictEqual(RQ.autoHeaders(resolveModel(withBody('GET', 'formdata'), {})), []);
});

test('collectUnresolved and bodyError look at the body only when it is sent', () => {
  for (const mode of Object.keys(BODIES)) {
    assert.deepStrictEqual(RQ.collectUnresolved(withBody('GET', mode), {}), [], mode);
    assert.deepStrictEqual(RQ.collectUnresolved(withBody('POST', mode), {}), ['term'], mode);
  }
  const badVars = { mode: 'graphql', graphql: { query: '{ a }', variables: '{oops', operationName: '' } };
  assert.strictEqual(RQ.bodyError(resolveModel(normalizeRequest({ method: 'GET', url: 'http://h.test', body: badVars }), {})), '');
  assert.match(RQ.bodyError(resolveModel(normalizeRequest({ method: 'POST', url: 'http://h.test', body: badVars }), {})), /not valid JSON/);
});

test('toCurl: a GET or HEAD export has no data and no -X, like the request that is sent', () => {
  for (const mode of Object.keys(BODIES)) {
    assert.strictEqual(toCurl(resolveModel(withBody('GET', mode), { term: 'x' })), "curl 'http://h.test/s' \\\n  -L", mode);
    assert.strictEqual(toCurl(resolveModel(withBody('HEAD', mode), { term: 'x' })), "curl -I 'http://h.test/s' \\\n  -L", mode);
  }
  assert.match(toCurl(resolveModel(withBody('POST', 'raw'), { term: 'x' })), /-X POST[\s\S]*--data-raw '\{"q":"x"\}'/);
  assert.match(toCurl(resolveModel(withBody('DELETE', 'raw'), { term: 'x' })), /-X DELETE[\s\S]*--data-raw/);
});

/* Issue 34: a "^" inside a bash quote is data, not a Windows cmd escape. */
test('bash: ^ inside a single-quoted body is kept', () => {
  const m = parseCurl(`curl 'http://x.test/a' -H 'Content-Type: application/json' -d '{"re":"^abc$","b":"x^"}'`);
  assert.strictEqual(m.url, 'http://x.test/a');
  assert.strictEqual(m.body.raw, '{"re":"^abc$","b":"x^"}');
});
test('bash: ^ kept in double quotes, in $\'...\' and before a line break inside a quote', () => {
  assert.strictEqual(hdr(parseCurl(`curl http://x.test/a -H "X-Re: a^"`), 'X-Re'), 'a^');
  assert.strictEqual(hdr(parseCurl(`curl http://x.test/a -H "X-Re: say \\"^\\" now^"`), 'X-Re'), 'say "^" now^');
  assert.strictEqual(parseCurl(`curl http://x.test/a --data-raw $'it\\'s ^"quoted^"'`).body.raw, `it's ^"quoted^"`);
  assert.strictEqual(parseCurl(`curl http://x.test/a \\\n  --data-raw 'line one ^\nline two ^"x^"'`).body.raw, 'line one ^\nline two ^"x^"');
});
test('cmd: still recognised with ^ continuations only, and with apostrophes in the data', () => {
  const a = parseCurl('curl "https://a.com/p" ^\r\n  -H "X-T: it\'s" ^\r\n  -d "a=b"');
  assert.strictEqual(a.url, 'https://a.com/p'); assert.strictEqual(hdr(a, 'X-T'), "it's");
  assert.deepStrictEqual(a.body.urlencoded.map(r => [r.key, r.value]), [['a', 'b']]);
  const b = parseCurl('curl ^"https://a.com/o\'brien^" ^\r\n  -H ^"x-note: don\'t ^^ stop^" ^\r\n  --data-raw ^"^{^\\^"n^\\^":^\\^"it\'s^\\^"^}^"');
  assert.strictEqual(b.url, "https://a.com/o'brien");
  assert.strictEqual(hdr(b, 'x-note'), "don't ^ stop");
  assert.strictEqual(b.body.raw, '{"n":"it\'s"}');
});
test('cmd: an apostrophe or a \\" that leaves a bash quote open does not hide the ^', () => {
  // In cmd an apostrophe is an ordinary character and a backslash does not escape a quote,
  // so these are not bash commands; the ^ continuations must still be recognised.
  const cmds = [
    'curl https://a.com/o\'brien ^\r\n  -H "X: a" ^\r\n  -d "a=b"',
    'curl https://a.com/o\'b ^\r\n -H "X: it\'s" ^\r\n -d "a=b"',
    'curl https://a.com/it\'s ^"x^"',
    'curl "https://a.com" -d "@C:\\dir\\" ^\r\n -H "A: b"',
    'curl https://a.com -H "X: a\\" ^\r\n -H "Y: b"'
  ];
  for (const cmd of cmds) assert.doesNotMatch(JSON.stringify(parseCurl(cmd)), /\^|\\r|\\n/, cmd);
  assert.strictEqual(parseCurl(cmds[2]).url, 'https://a.com/its "x"');
});

/* Issue 35: a method the app cannot send must not turn into GET silently. */
test('an unsupported method is imported as GET with a note that names it', () => {
  for (const name of ['PROPFIND', 'TRACE', 'PURGE']) {
    const m = parseCurl(`curl -X ${name} https://x.test/dav`);
    assert.strictEqual(m.method, 'GET', name);
    assert.strictEqual(m.warnings.length, 1, name);
    assert.match(m.warnings[0], new RegExp('\\b' + name + '\\b'));
    assert.match(m.warnings[0], /GET/);
    assert.strictEqual(normalizeRequest(m).method, 'GET');
  }
  assert.match(parseCurl('curl --request propfind https://x.test/dav').warnings[0], /PROPFIND/);
  // The note stays short and on one line whatever the command says.
  const odd = parseCurl("curl -X $'A\\nB" + 'C'.repeat(500) + "' https://x.test/");
  assert.strictEqual(odd.method, 'GET');
  assert.ok(odd.warnings[0].length < 120 && !/[\r\n]/.test(odd.warnings[0]), odd.warnings[0]);
});
test('supported methods import without a method note, in any letter case', () => {
  for (const name of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'delete', 'Patch']) {
    const m = parseCurl(`curl -X ${name} https://x.test/a`);
    assert.strictEqual(m.method, name.toUpperCase()); assert.deepStrictEqual(m.warnings, []);
  }
  assert.deepStrictEqual(parseCurl("curl -X '' https://x.test/a").warnings, []);
});

/* Issue 36: options without a value must not swallow the URL, and an option's value must not become it. */
test('--tlsv1.x flags take no value', () => {
  for (const flag of ['--tlsv1', '--tlsv1.0', '--tlsv1.1', '--tlsv1.2', '--tlsv1.3']) {
    const m = parseCurl(`curl ${flag} https://x.test/a -H 'X-A: 1'`);
    assert.strictEqual(m.url, 'https://x.test/a', flag); assert.strictEqual(hdr(m, 'X-A'), '1'); assert.deepStrictEqual(m.warnings, []);
  }
});
test('value-taking options that are ignored do not turn their value into the URL', () => {
  for (const opt of ['--max-filesize 1000', '--speed-limit 10', '--speed-time 5', '--pinnedpubkey sha256//abc=', '--socks5 127.0.0.1:1080', '--tls-max 1.2', '--rate 2/s', '--max-filesize=1000']) {
    const m = parseCurl(`curl ${opt} https://x.test/a`);
    assert.strictEqual(m.url, 'https://x.test/a', opt); assert.deepStrictEqual(m.warnings, [], opt);
  }
});
test('an option the parser does not know: a later URL wins over the value after it, with a note', () => {
  const m = parseCurl('curl --some-new-option 1000 https://x.test/a');
  assert.strictEqual(m.url, 'https://x.test/a');
  assert.deepStrictEqual(m.warnings, ['Ignored "1000" after the unknown option --some-new-option']);
  // Without a scheme: the argument that does not follow an unknown option is the URL.
  const n = parseCurl('curl --some-new-option 1000 x.test/a');
  assert.strictEqual(n.url, 'x.test/a'); assert.strictEqual(n.warnings.length, 1);
  // The value can also come after the URL.
  const o = parseCurl('curl https://x.test/a --some-new-option 1000');
  assert.strictEqual(o.url, 'https://x.test/a'); assert.deepStrictEqual(o.warnings, []);
});
test('URL choice is unchanged where there is no doubt', () => {
  assert.strictEqual(parseCurl('curl --some-new-flag x.test/a').url, 'x.test/a'); // the only candidate
  assert.deepStrictEqual(parseCurl('curl --some-new-flag x.test/a').warnings, []);
  assert.strictEqual(parseCurl('curl https://a.test/1 https://b.test/2').url, 'https://a.test/1'); // first URL wins
  assert.strictEqual(parseCurl('curl a.test/1 https://b.test/2').url, 'a.test/1');
  assert.strictEqual(parseCurl('curl --compressed -L {{base}}/x other').url, '{{base}}/x');
  assert.strictEqual(parseCurl('curl --url https://u.test/ https://b.test/2').url, 'https://u.test/'); // --url wins
  assert.strictEqual(parseCurl('curl -s -- https://x.test/a').url, 'https://x.test/a');
  assert.strictEqual(parseCurl('curl --no-buffer --http2 localhost:3000/a').url, 'localhost:3000/a');
});
test('every bare word follows an unknown option: one with a scheme is the URL', () => {
  const m = parseCurl('curl --new-a 1000 --new-b https://x.test/a');
  assert.strictEqual(m.url, 'https://x.test/a');
  assert.deepStrictEqual(m.warnings, ['Ignored "1000" after the unknown option --new-a']);
  assert.throws(() => parseCurl('curl --tlsv1.3'), /No URL found/);
});
test('a bare word with a scheme is a URL even right after an option the parser does not know', () => {
  const m = parseCurl('curl --some-new-flag https://a.test/1 https://b.test/2');
  assert.strictEqual(m.url, 'https://a.test/1'); assert.deepStrictEqual(m.warnings, []);
  assert.strictEqual(parseCurl('curl --some-new-flag https://a.test/1 b.test/2').url, 'https://a.test/1');
  // Flags that are known take no part in this.
  const k = parseCurl('curl --ftp-pasv --tls-earlydata a.test/1 b.test/2');
  assert.strictEqual(k.url, 'a.test/1'); assert.deepStrictEqual(k.warnings, []);
});

/* Issue 37: -m / --max-time stays inside what the app can send. */
test('--max-time above one hour is limited, with a note; tiny values do not become "no timeout"', () => {
  const big = parseCurl('curl -m 99999999 https://x.test/a');
  assert.strictEqual(big.settings.timeoutMs, 3600000);
  assert.deepStrictEqual(big.warnings, ['--max-time 99999999 is above the limit; set to 3600 s (1 hour)']);
  assert.strictEqual(normalizeRequest(big).settings.timeoutMs, 3600000);
  const ok = parseCurl('curl --max-time 2.5 https://x.test/a');
  assert.strictEqual(ok.settings.timeoutMs, 2500); assert.deepStrictEqual(ok.warnings, []);
  assert.strictEqual(parseCurl('curl -m 3600 https://x.test/a').settings.timeoutMs, 3600000);
  assert.deepStrictEqual(parseCurl('curl -m 3600 https://x.test/a').warnings, []);
  assert.strictEqual(parseCurl('curl -m 0.0001 https://x.test/a').settings.timeoutMs, 1);
  assert.strictEqual(parseCurl('curl -m 0 https://x.test/a').settings, undefined); // curl: 0 means no limit given
  assert.strictEqual(parseCurl('curl -m 1e999 https://x.test/a').settings, undefined);
});

/* Issue 39: Copy as cURL must send the same form fields the app sends, whatever the field names hold. */
test('toCurl: form field names with =, &, spaces, @, + or non-ASCII survive a round trip', () => {
  const rows = [['k=1', 'z'], ['a&b', 'c&d=e'], ['sp ace', 'v v'], ['at@name', 'x'], ['plus+', '1+1'], ['ключ', 'значение ✓'], ['pct%41', '100%'], ['plain', 'a=b&c'], ['q?#', '~*!\'()'], ['', 'no name'], ['dup', '1'], ['dup', '2']];
  const model = normalizeRequest({ method: 'POST', url: 'http://h.test/f', body: { mode: 'urlencoded', urlencoded: rows.map(([key, value]) => ({ key, value, enabled: true })) } });
  const cmd = toCurl(resolveModel(model, {}));
  const sent = require('../lib/request').buildSpec(resolveModel(model, {})).body.fields.map((f) => [f.key, f.value]);
  const back = parseCurl(cmd);
  assert.strictEqual(back.body.mode, 'urlencoded');
  assert.deepStrictEqual(back.body.urlencoded.map((r) => [r.key, r.value]), sent);
  assert.deepStrictEqual(back.warnings, []);
  // What curl itself would put on the wire for each option, compared with what the app sends.
  const wire = [...cmd.matchAll(/--data-(urlencode|raw) '((?:[^']|'\\'')*)'/g)].map(([, kind, arg]) => {
    arg = arg.replace(/'\\''/g, "'");
    if (kind === 'raw') return arg;
    const i = arg.indexOf('='); // curl: the name is sent as written, the content is percent-encoded
    return arg.slice(0, i) + '=' + new URLSearchParams({ v: arg.slice(i + 1) }).toString().slice(2);
  }).join('&');
  assert.deepStrictEqual([...new URLSearchParams(wire)], sent);
});
test('toCurl: ordinary form field names keep the readable --data-urlencode form', () => {
  const model = normalizeRequest({ method: 'POST', url: 'http://h.test/f', body: { mode: 'urlencoded', urlencoded: [{ key: 'user_name', value: 'a b', enabled: true }, { key: 'x.y-z', value: '1', enabled: true }] } });
  const cmd = toCurl(resolveModel(model, {}));
  assert.match(cmd, /--data-urlencode 'user_name=a b'/); assert.match(cmd, /--data-urlencode 'x\.y-z=1'/); assert.doesNotMatch(cmd, /--data-raw/);
});
test('toCurl: a field name with half of a surrogate pair does not throw', () => {
  const model = normalizeRequest({ method: 'POST', url: 'http://h.test/f', body: { mode: 'urlencoded', urlencoded: [{ key: 'bad\ud83d', value: 'v', enabled: true }] } });
  const back = parseCurl(toCurl(resolveModel(model, {})));
  assert.deepStrictEqual(back.body.urlencoded.map((r) => [r.key, r.value]), [['bad\ufffd', 'v']]); // as the app sends it
});

test('issue 46: credentials in the URL move to the Auth tab', () => {
  let m = parseCurl('curl https://user:hunter2@x.test/a?b=1');
  assert.strictEqual(m.url, 'https://x.test/a?b=1');
  assert.deepStrictEqual(m.auth, { type: 'basic', username: 'user', password: 'hunter2' });
  assert.deepStrictEqual(m.warnings, []);
  m = parseCurl('curl user:p%40ss@x.test/a'); // no scheme, percent-encoded as curl reads it
  assert.strictEqual(m.url, 'x.test/a');
  assert.deepStrictEqual(m.auth, { type: 'basic', username: 'user', password: 'p@ss' });
  m = parseCurl('curl -u real:one https://user:hunter2@x.test/'); // -u wins in curl
  assert.strictEqual(m.url, 'https://x.test/');
  assert.deepStrictEqual(m.auth, { type: 'basic', username: 'real', password: 'one' });
  assert.strictEqual(m.warnings.length, 1); assert.match(m.warnings[0], /URL/); assert.ok(!m.warnings[0].includes('hunter2'));
  m = parseCurl("curl -H 'Authorization: Bearer T' https://user:hunter2@x.test/");
  assert.strictEqual(m.url, 'https://x.test/'); assert.strictEqual(m.auth.type, 'bearer');
  // a name alone stays in the URL (often a token: the MCP server masks it there); the app sends it as Basic auth all the same
  for (const cmd of ['curl https://ghp_token123@x.test/a', 'curl https://user:@x.test/a']) {
    m = parseCurl(cmd);
    assert.strictEqual(m.url, cmd.slice(5)); assert.strictEqual(m.auth.type, 'none'); assert.deepStrictEqual(m.warnings, []);
  }
  m = parseCurl('curl http://u:p@/evil.test/x'); // no host after the @: left alone, never turned into a request to evil.test
  assert.strictEqual(m.url, 'http://u:p@/evil.test/x'); assert.strictEqual(m.auth.type, 'none');
  m = parseCurl('curl https://x.test/a@b?c=d:e@f'); // an @ after the host is not credentials
  assert.strictEqual(m.url, 'https://x.test/a@b?c=d:e@f'); assert.strictEqual(m.auth.type, 'none');
  const out = toCurl(resolveModel(normalizeRequest(parseCurl('curl https://user:hunter2@x.test/a')), {}));
  assert.ok(out.includes("'https://x.test/a'"), out);
  assert.ok(out.includes('Authorization: Basic ' + Buffer.from('user:hunter2').toString('base64')), out);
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

test('-F file path: many ";type=" before a line break parse in linear time, path unchanged (issue 58)', () => {
  const p = 'a' + ';type='.repeat(80000) + '\nx';
  const m = within58(1000, () => parseCurl("curl http://h -F 'f=@" + p + "'"));
  assert.strictEqual(m.body.formdata[0].path, p);
});

test('-H Authorization: Bearer, many spaces then line breaks, parses in linear time and stays a header (issue 58)', () => {
  const v = 'Bearer' + ' '.repeat(40000) + '\nx\ny';
  const m = within58(1000, () => parseCurl("curl http://h -H 'Authorization: " + v + "'"));
  assert.strictEqual(m.auth.type, 'none');
  assert.strictEqual(hdr(m, 'Authorization'), v);
});

test('-F file path and Bearer token: same result as the old patterns on generated input (issue 58)', () => {
  const rnd = rng58(58);
  const parts = ['a', 'b', ' ', '\t', ';', '=', ';type=', ';TYPE=', ';filename=', ';headers=', ';Headers=x', 'type=', '\n', '\r', '\r\n', '\u2028', '\u2029', '\u00a0'];
  const gen = () => { let s = ''; const n = 1 + rnd(9); for (let i = 0; i < n; i++) s += parts[rnd(parts.length)]; return s; };
  for (let i = 0; i < 4000; i++) {
    const p = 'f' + gen();
    const m = parseCurl("curl http://h -F 'f=@" + p + "'");
    assert.strictEqual(m.body.formdata[0].path, p.replace(/;(type|filename|headers)=.*$/i, ''), JSON.stringify(p));

    const v = ['Bearer', 'bearer', 'BEARER', 'Bearerx'][rnd(4)] + gen() + 'z';
    const h = parseCurl("curl http://h -H 'Authorization: " + v + "'");
    const tv = v.trim();
    const old = /^Bearer\s+(.+)$/i.exec(tv);
    if (old) assert.deepStrictEqual(h.auth, { type: 'bearer', token: old[1] }, JSON.stringify(v));
    else assert.notStrictEqual(h.auth.type, 'bearer', JSON.stringify(v));
  }
});
