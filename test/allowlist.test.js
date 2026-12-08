const test = require('node:test');
const assert = require('node:assert');
const { parseEntry, checkUrl, wildcardProblem } = require('../lib/allowlist');

const ok = (url, entries) => checkUrl(url, entries).ok;

test('exact host, case-insensitive, any port when no port given', () => {
  const e = ['API.Example.com'];
  assert.ok(ok('https://api.example.com/x', e));
  assert.ok(ok('http://API.EXAMPLE.COM:8080/x', e));
  assert.ok(!ok('https://example.com/', e));
  assert.ok(!ok('https://evil-api.example.com/', e));
  assert.ok(!ok('https://api.example.com.evil.com/', e));
  assert.ok(ok('https://api.example.com./x', e), 'trailing dot is the same host');
});

test('wildcard matches subdomains at any depth but not the apex or look-alikes', () => {
  const e = ['*.example.com'];
  assert.ok(ok('https://a.example.com/', e));
  assert.ok(ok('https://a.b.example.com/', e));
  assert.ok(!ok('https://example.com/', e), 'apex is not a subdomain');
  assert.ok(!ok('https://badexample.com/', e));
  assert.ok(!ok('https://example.com.evil.com/', e));
  assert.ok(ok('https://example.com/', ['*.example.com', 'example.com']), 'apex needs its own entry');
});

test('port restriction; default ports are implied by the scheme', () => {
  assert.ok(ok('http://localhost:5001/', ['localhost:5001']));
  assert.ok(!ok('http://localhost:5002/', ['localhost:5001']));
  assert.ok(!ok('http://localhost/', ['localhost:5001']));
  assert.ok(ok('http://localhost/', ['localhost:80']));
  assert.ok(ok('https://localhost/', ['localhost:443']));
  assert.ok(!ok('https://localhost/', ['localhost:80']));
  assert.ok(ok('http://x.example.com:9000/', ['*.example.com:9000']));
  assert.ok(!ok('http://x.example.com:9001/', ['*.example.com:9000']));
  assert.ok(ok('http://localhost:1234/', ['localhost']));
});

test('IPv6 literals: ::1 and [::1] entries both work, with ports', () => {
  assert.ok(ok('http://[::1]:3000/', ['::1']));
  assert.ok(ok('http://[::1]/', ['[::1]']));
  assert.ok(ok('http://[::1]:3000/', ['[::1]:3000']));
  assert.ok(!ok('http://[::1]:3001/', ['[::1]:3000']));
  assert.ok(ok('http://[0:0:0:0:0:0:0:1]/', ['::1']), 'non-canonical literal is canonicalised');
  assert.ok(!ok('http://[::2]/', ['::1']));
  assert.ok(ok('http://127.0.0.1:8080/', ['127.0.0.1']));
  assert.ok(ok('http://2130706433/', ['127.0.0.1']), 'integer IPv4 is normalised by the URL parser');
});

test('only http and https; bad URLs refused with a message naming the host and the config file', () => {
  const e = ['localhost'];
  for (const u of ['ftp://localhost/x', 'file:///c:/x', 'ws://localhost/', 'javascript:alert(1)']) {
    const r = checkUrl(u, e);
    assert.strictEqual(r.ok, false); assert.ok(/BAD_SCHEME/.test(r.code), u);
  }
  assert.strictEqual(checkUrl('not a url', e).code, 'BAD_URL');
  const r = checkUrl('https://evil.test:8443/a', e, { configPath: 'C:\\cfg\\mcp-config.json', what: 'Redirect target' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'NOT_ALLOWED');
  assert.match(r.message, /evil\.test/);
  assert.match(r.message, /Redirect target/);
  assert.ok(r.message.includes('C:\\cfg\\mcp-config.json'));
});

test('userinfo tricks do not fool the host check', () => {
  assert.ok(!ok('http://localhost@evil.com/', ['localhost']));
  assert.ok(!ok('http://localhost:80@evil.com/', ['localhost']));
  assert.ok(!ok('http://user:pw@localhost/', ['localhost']), 'userinfo is refused even for an allowed host');
});

test('unusable entries never allow anything (including a bare *)', () => {
  for (const bad of ['*', '*.', '', '  ', 'a*b.com', 'localhost:abc', 'localhost:0', 'localhost:99999', '[::1', null, 42, undefined]) {
    assert.strictEqual(parseEntry(bad), null, String(bad));
  }
  assert.ok(!ok('http://anything.com/', ['*', '']));
  assert.ok(!ok('http://localhost/', []));
  assert.ok(!ok('http://localhost/', undefined));
});

test('parseEntry shapes; scheme and path in an entry are tolerated', () => {
  assert.deepStrictEqual(parseEntry('*.Example.com:8443'), { host: 'example.com', wildcard: true, port: 8443 });
  assert.deepStrictEqual(parseEntry('[::1]:5001'), { host: '::1', wildcard: false, port: 5001 });
  assert.deepStrictEqual(parseEntry('::1'), { host: '::1', wildcard: false, port: null });
  assert.deepStrictEqual(parseEntry('https://api.example.com/v1'), { host: 'api.example.com', wildcard: false, port: null });
});

test('F1 userinfo is refused with a hint to use Basic auth, whatever the host', () => {
  const r = checkUrl('http://bob:pw@localhost:3000/x', ['localhost']);
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'USERINFO');
  assert.match(r.message, /Basic/); assert.ok(!r.message.includes('pw') && !r.message.includes('bob'), 'the message does not echo the credentials');
  assert.strictEqual(checkUrl('http://token@localhost/', ['localhost']).code, 'USERINFO');
});

test('F4 refusals can show a caller-supplied host label / url instead of the resolved one', () => {
  const r = checkUrl('http://abcdef-secret.evil.example/', ['localhost'], { what: 'Request URL', configPath: 'C:\\cfg.json', shownHost: '{{api_token}}.evil.example' });
  assert.strictEqual(r.code, 'NOT_ALLOWED');
  assert.ok(r.message.includes('{{api_token}}.evil.example') && !/abcdef-secret/.test(r.message), r.message);
  assert.ok(!/port/.test(r.message), 'no resolved port either');
  const bad = checkUrl('http://exa mple-secret.com/', ['localhost'], { shownUrl: 'http://exa mple-' + '\u2022\u2022\u2022\u2022' + '.com/' });
  assert.strictEqual(bad.code, 'BAD_URL'); assert.ok(!/secret/.test(bad.message), bad.message);
  assert.match(checkUrl('https://evil.test:8443/a', ['localhost']).message, /"evil\.test" \(port 8443\)/, 'without a label the message is as before');
});

test('wildcards need two labels after "*." and must not be a public suffix (*.com, *.co.uk, *.net, *.github.io are ignored)', () => {
  for (const bad of ['*.com', '*.net', '*.co.uk', '*.com.au', '*.gov.uk', '*.github.io', '*.azurewebsites.net', '*.COM', '*.com:443']) {
    assert.strictEqual(parseEntry(bad), null, bad);
    assert.ok(!ok('https://anything.' + bad.slice(2).replace(/:\d+$/, '') + '/', [bad]), bad);
    assert.match(wildcardProblem(bad), /ignored/, bad);
  }
  for (const good of ['*.example.com', '*.example.co.uk', '*.api.example.com', '*.example.net']) {
    assert.ok(parseEntry(good), good); assert.strictEqual(wildcardProblem(good), null, good);
  }
  assert.ok(ok('https://a.example.co.uk/', ['*.example.co.uk']));
  assert.ok(!ok('https://evil.co.uk/', ['*.co.uk']));
  assert.strictEqual(wildcardProblem('example.com'), null, 'only wildcards are reported');
});
