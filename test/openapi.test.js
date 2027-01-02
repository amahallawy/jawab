'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { within } = require('./slow');
const { findUnresolved } = require('../lib/vars');
const T = require('../lib/tree');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const O = require('../lib/openapi');
const doc = (paths, extra) => Object.assign({ openapi: '3.1.0', info: { title: 'T' }, servers: [{ url: 'https://api.example.com' }], paths }, extra);
const env = (r) => Object.fromEntries(r.environment.vars.map((v) => [v.key, v.value]));
const all = (r) => { const out = []; (function walk(l) { l.forEach((n) => (n.items ? walk(n.items) : out.push(n))); })(r.collection.items); return out; };
const only = (d) => all(O.convertOpenapi(d))[0].request;
const kinds = (r) => r.notes.map((n) => n.kind);

test('detectOpenapi', () => {
  assert.deepStrictEqual([{ openapi: '3.0.3' }, { openapi: '3.1.0' }, { openapi: '3.2.0' }, { openapi: '3.10.0' }, { openapi: 3.1 }, { swagger: '2.0' }, {}, null, []].map(O.detectOpenapi),
    ['openapi', 'openapi', 'openapi-version', 'openapi-version', '', 'swagger-2', '', '', '']);
});
test('looksLikeYamlSpec', () => {
  assert.ok(O.looksLikeYamlSpec('# x\nopenapi: 3.0.0\n'));
  assert.ok(O.looksLikeYamlSpec('swagger: "2.0"'));
  assert.ok(!O.looksLikeYamlSpec('{"openapi": '));
  assert.ok(!O.looksLikeYamlSpec('name: openapi: x'));
});
test('tags become folders in the file\'s order, untagged operations stay outside', () => {
  const op = (tag) => ({ tags: tag ? [tag, 'second'] : undefined });
  const r = O.convertOpenapi(doc({ '/a': { get: op('Z') }, '/b': { get: op('A') }, '/c': { get: op() } }, { tags: [{ name: 'A' }, { name: 'Unused' }] }));
  assert.deepStrictEqual(r.collection.items.map((n) => [n.type, n.name]), [['folder', 'A'], ['folder', 'Z'], ['request', 'GET /c']]);
  assert.deepStrictEqual(r.counts, { requests: 3, folders: 2 });
});
test('names: summary, then operationId, then method and path', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { summary: 'S', operationId: 'i' }, post: { operationId: 'i' }, put: {} } }));
  assert.deepStrictEqual(all(r).map((n) => n.name), ['S', 'i', 'PUT /a']);
});
test('TRACE is skipped and listed', () => {
  const r = O.convertOpenapi(doc({ '/a': { trace: { summary: 'Echo' } } }));
  assert.strictEqual(r.counts.requests, 0);
  assert.deepStrictEqual(r.notes, [{ kind: 'method', name: 'Echo', detail: 'TRACE' }]);
});
test('the first server is the address', () => {
  const r = O.convertOpenapi(fx('openapi-31.json'));
  assert.strictEqual(env(r).baseUrl, 'https://eu.example.com/v1');
  assert.strictEqual(r.needsAddress, false);
  assert.ok(kinds(r).includes('server-other'));
});
test('no usable server: asked for, and never stored empty', () => {
  const cases = [[undefined, ''], [[], ''], [[{ url: '/' }], ''], [[{ url: '/api/v3/' }], '/api/v3'], [[{ url: 'ftp://x.example' }], ''], [[{ url: 'https://{h}/' }], ''], [[null], '']];
  cases.forEach(([servers, path]) => {
    const r = O.convertOpenapi(doc({ '/a': { get: {} } }, { servers }));
    assert.deepStrictEqual([r.needsAddress, r.addressPath], [true, path], JSON.stringify(servers));
    assert.ok(!('baseUrl' in env(r)));
    assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a');
  });
});
test('credentials in a server address are removed', () => {
  const r = O.convertOpenapi(doc({}, { servers: [{ url: 'https://u:p@api.example.com/v1' }] }));
  assert.strictEqual(env(r).baseUrl, 'https://api.example.com/v1');
  assert.ok(kinds(r).includes('server-credentials'));
});
test('an operation with its own server', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { servers: [{ url: 'https://files.example.com/' }] } } }));
  assert.strictEqual(all(r)[0].request.url, 'https://files.example.com/a');
  assert.ok(kinds(r).includes('server-own'));
});
test('readAddress', () => {
  assert.deepStrictEqual(O.readAddress(' localhost:8000/ ', '/api'), { ok: true, value: 'http://localhost:8000/api' });
  assert.deepStrictEqual(O.readAddress('https://a.example/v1', ''), { ok: true, value: 'https://a.example/v1' });
  assert.deepStrictEqual(O.readAddress('  ', '/api'), { ok: true, value: '' });
  ['ftp://x.example', 'http://', 'not an address', 'http://u:p@x.example', 'http://x.example/?a=1'].forEach((t) => assert.strictEqual(O.readAddress(t, '').ok, false, t));
});

const param = (name, where, extra) => Object.assign({ name, in: where, schema: { type: 'string' } }, extra);
const get = (path, parameters, extra) => only(doc({ [path]: { get: Object.assign({ parameters }, extra) } }));

test('path values: an example is written in, otherwise a variable', () => {
  assert.strictEqual(get('/a/{id}', [param('id', 'path', { example: 'x y/z' })]).url, '{{baseUrl}}/a/x%20y%2Fz');
  assert.strictEqual(get('/a/{id}.{ext}', [param('id', 'path')]).url, '{{baseUrl}}/a/{{id}}.{{ext}}');
  assert.strictEqual(get('/a/{user id}', []).url, '{{baseUrl}}/a/{{user_id}}');
  assert.strictEqual(get('/a/{id}', [param('id', 'path', { schema: { type: 'integer', minimum: 1 } })]).url, '{{baseUrl}}/a/{{id}}');
});
test('query: required in the URL, optional switched off', () => {
  const r = get('/a', [param('q', 'query', { required: true, example: 'a&b' }), param('limit', 'query', { schema: { type: 'integer', default: 10 } })]);
  assert.strictEqual(r.url, '{{baseUrl}}/a?q=a%26b');
  assert.deepStrictEqual(r.params, [{ key: 'limit', value: '10', enabled: false }]);
});
test('headers, and the three names the format says to ignore', () => {
  const r = get('/a', [param('X-One', 'header', { required: true }), param('X-Two', 'header'), param('Accept', 'header'), param('content-type', 'header'), param('Authorization', 'header')]);
  assert.deepStrictEqual(r.headers, [{ key: 'X-One', value: 'string', enabled: true }, { key: 'X-Two', value: 'string', enabled: false }]);
});
test('an operation overrides its path by name and place', () => {
  const r = only(doc({ '/a': { parameters: [param('v', 'query', { required: true, example: '1' })], get: { parameters: [param('v', 'query', { required: true, example: '2' })] } } }));
  assert.strictEqual(r.url, '{{baseUrl}}/a?v=2');
});
test('lists give one item, objects are left empty, cookies are listed', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { parameters: [
    param('ids', 'query', { required: true, schema: { type: 'array', items: { type: 'integer' } } }),
    param('f', 'query', { required: true, schema: { type: 'object', properties: { a: { type: 'string' } } } }), param('sid', 'cookie')] } } }));
  assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a?ids=0&f=');
  assert.ok(kinds(r).includes('object-param') && kinds(r).includes('cookie'));
});
test('the file cannot name one of the person\'s variables', () => {
  const bad = ['{{secret}}', '{{{secret}}}', '{{{{secret}}}}', 'a{{ secret }}b'];
  bad.forEach((t) => {
    const r = O.convertOpenapi(doc({ ['/' + t + '/x']: { get: { summary: 'N', parameters: [param(t, 'query', { required: true, example: t }), param('H' + t, 'header', { example: t })] } } },
      { servers: [{ url: 'https://api.example.com/' + t }] }));
    const seen = findUnresolved(JSON.stringify(r.collection) + JSON.stringify(r.environment.vars), {});
    assert.deepStrictEqual(seen.filter((n) => !r.names.includes(n)), [], t);
    assert.ok(kinds(r).includes('braces'), t);
  });
});

const post = (content) => O.convertOpenapi(doc({ '/a': { post: { summary: 'P', requestBody: { content } } } }));
const body = (content) => all(post(content))[0].request.body;
const obj = { type: 'object', required: ['a'], properties: { a: { type: 'string' }, b: { type: 'integer' } } };

test('JSON is chosen first and written with two spaces', () => {
  const b = body({ 'multipart/form-data': { schema: obj }, 'application/json; charset=utf-8': { schema: obj } });
  assert.deepStrictEqual([b.mode, b.rawType, b.raw], ['raw', 'json', '{\n  "a": "string",\n  "b": 0\n}']);
});
test('a +json type also gets its Content-Type', () => {
  const r = all(post({ 'application/vnd.api+json': { schema: obj } }))[0].request;
  assert.deepStrictEqual(r.headers, [{ key: 'Content-Type', value: 'application/vnd.api+json', enabled: true }]);
});
test('an example is used as given and is not counted as a sample', () => {
  const r = post({ 'application/json': { examples: { ext: { externalValue: 'https://x.example/e' }, one: { value: { k: 1 } } }, schema: obj } });
  assert.strictEqual(all(r)[0].request.body.raw, '{\n  "k": 1\n}');
  assert.ok(!kinds(r).includes('sample-body'));
  assert.ok(kinds(post({ 'application/json': { schema: obj } })).includes('sample-body'));
});
test('form fields: required on, optional off', () => {
  const login = all(O.convertOpenapi(fx('openapi-fastapi.json'))).find((n) => n.request.url.endsWith('/token')).request.body;
  assert.strictEqual(login.mode, 'urlencoded');
  assert.deepStrictEqual(login.urlencoded.map((f) => [f.key, f.enabled]), [['username', true], ['password', true], ['grant_type', false]]);
});
test('a file field keeps its name and has no path', () => {
  [{ type: 'string', format: 'binary' }, { type: 'string', contentMediaType: 'application/octet-stream' }].forEach((file) => {
    const r = post({ 'multipart/form-data': { schema: { type: 'object', required: ['f'], properties: { f: file } } } });
    assert.deepStrictEqual(all(r)[0].request.body.formdata, [{ key: 'f', value: '', enabled: true, type: 'file', path: '' }]);
    assert.ok(kinds(r).includes('file-row'));
  });
});
test('other types: text only with an example, the rest listed', () => {
  assert.deepStrictEqual([body({ 'application/xml': { example: '<a/>' } })].map((b) => [b.rawType, b.raw]), [['xml', '<a/>']]);
  assert.strictEqual(body({ 'application/xml': { schema: obj } }).mode, 'none');
  assert.ok(kinds(post({ 'application/octet-stream': {} })).includes('body-type'));
});
test('a body past 64 KB is left empty and listed', () => {
  const r = post({ 'application/json': { example: 'x'.repeat(70000) } });
  assert.strictEqual(all(r)[0].request.body.mode, 'none');
  assert.ok(kinds(r).includes('body-large'));
});
test('braces in a body are broken up', () => {
  assert.strictEqual(body({ 'application/json': { example: { a: '{{{t}}}' } } }).raw, '{\n  "a": "{ { {t}}}"\n}');
});

const secured = (schemes, security, extra) => O.convertOpenapi(doc({ '/a': { get: Object.assign({ summary: 'G' }, extra) } }, { security, components: { securitySchemes: schemes } }));
const auth = (r) => { const a = all(r)[0].request.auth; return Object.fromEntries(Object.entries(a).filter(([k, v]) => v && !(k === 'keyIn' && a.type !== 'apikey') && !(k === 'clientAuth' && a.type !== 'oauth2'))); };
const bearer = { type: 'http', scheme: 'Bearer' }, key = { type: 'apiKey', in: 'query', name: 'k' }, cookieKey = { type: 'apiKey', in: 'cookie', name: 'c' };

test('each scheme Jawab has', () => {
  assert.deepStrictEqual(auth(secured({ b: bearer }, [{ b: [] }])), { type: 'bearer', token: '{{b}}' });
  assert.deepStrictEqual(auth(secured({ b: { type: 'http', scheme: 'basic' } }, [{ b: [] }])), { type: 'basic', username: '{{b_username}}', password: '{{b_password}}' });
  assert.deepStrictEqual(auth(secured({ b: key }, [{ b: [] }])), { type: 'apikey', keyName: 'k', keyValue: '{{b}}', keyIn: 'query' });
  assert.deepStrictEqual(auth(secured({ o: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'token', scopes: {} } } } }, [{ o: ['r', 'w'] }])),
    { type: 'oauth2', tokenUrl: '{{baseUrl}}/token', clientId: '{{o_clientId}}', clientSecret: '{{o_clientSecret}}', scope: 'r w', clientAuth: 'body' });
});
test('the FastAPI login gives one empty secret variable, shared', () => {
  const r = O.convertOpenapi(fx('openapi-fastapi.json'));
  assert.deepStrictEqual(r.environment.vars, [{ key: 'OAuth2PasswordBearer', value: '', enabled: true, secret: true }]);
  assert.deepStrictEqual(r.fill, ['OAuth2PasswordBearer']);
  assert.strictEqual(kinds(r).filter((k) => k === 'auth-token').length, 1);
});
test('only the user name and client id are not secret', () => {
  const r = secured({ b: { type: 'http', scheme: 'basic' } }, [{ b: [] }]);
  assert.deepStrictEqual(r.environment.vars.slice(1).map((v) => [v.key, v.secret === true]), [['b_username', false], ['b_password', true]]);
});
test('the operation decides, and an empty list means none', () => {
  assert.deepStrictEqual(auth(secured({ b: bearer }, [{ b: [] }], { security: [] })), { type: 'none' });
});
test('the first option that fits is taken', () => {
  const r = secured({ c: cookieKey, b: bearer }, [{ c: [] }, { b: [] }]);
  assert.strictEqual(auth(r).type, 'bearer');
  assert.ok(kinds(r).includes('auth-choice'));
  const both = secured({ k: key, b: bearer }, [{ k: [], b: [] }]);
  assert.strictEqual(auth(both).type, 'none');
  assert.ok(kinds(both).includes('auth'));
  const optional = secured({ c: cookieKey }, [{}, { c: [] }]);
  assert.ok(!kinds(optional).includes('auth'));
});
test('names never collide', () => {
  const r = O.convertOpenapi(doc({ '/a/{baseUrl}/{b}': { get: { security: [{ b: [] }] } } }, { components: { securitySchemes: { b: bearer } } }));
  assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a/{{baseUrl_2}}/{{b_2}}');
  assert.strictEqual(all(r)[0].request.auth.token, '{{b}}');
  assert.strictEqual(new Set(r.names).size, r.names.length);
});
test('unknown and odd schemes never throw', () => {
  [undefined, null, 3, {}, { type: 'http' }, { type: 'oauth2' }, { type: 'oauth2', flows: 3 }, { type: 'mutualTLS' }].forEach((s) => assert.doesNotThrow(() => secured({ s }, [{ s: [] }])));
  assert.doesNotThrow(() => secured({}, [{ constructor: [] }, null, 3]));
});

test('every fixture gives a collection that loads unchanged', () => {
  ['openapi-fastapi.json', 'openapi-30.json', 'openapi-31.json'].forEach((f) => {
    const r = O.convertOpenapi(fx(f));
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
  });
});
test('a small file that expands past 5 MB is refused', () => {
  const paths = {};
  for (let i = 0; i < 200; i++) paths['/p' + i] = { $ref: '#/components/pathItems/P' };
  const big = { post: { requestBody: { content: { 'application/json': { example: 'x'.repeat(60000) } } } } };
  const r = within(1000, () => O.convertOpenapi(doc(paths, { components: { pathItems: { P: big } } })));
  assert.deepStrictEqual([r.ok, r.error], [false, 'the requests in this file are too large']);
});
test('thousands of operations sharing an example that is too large stay quick', () => {
  const paths = {}, ref = { $ref: '#/components/requestBodies/B' };
  for (let i = 0; i < 5000; i++) paths['/p' + i] = { post: { requestBody: ref } };
  const example = Array.from({ length: 200000 }, () => 1);
  const r = within(1500, () => O.convertOpenapi(doc(paths, { components: { requestBodies: { B: { content: { 'application/json': { example } } } } } })));
  assert.strictEqual(r.counts.requests, 5000);
});
test('too many operations are refused', () => {
  const paths = {};
  for (let i = 0; i < 20001; i++) paths['/p' + i] = { get: {} };
  assert.deepStrictEqual(O.convertOpenapi(doc(paths)), { ok: false, error: 'too many items' });
});
test('wrong types anywhere never throw', () => {
  const junk = [null, 3, 'x', [], {}, [null], { get: null }, { get: 3 }];
  junk.forEach((j) => {
    ['info', 'servers', 'paths', 'components', 'security', 'tags', 'webhooks'].forEach((k) => assert.doesNotThrow(() => O.convertOpenapi(doc({ '/a': { get: {} } }, { [k]: j }))));
    ['parameters', 'requestBody', 'security', 'tags', 'servers', 'summary', 'callbacks', 'responses'].forEach((k) => assert.doesNotThrow(() => O.convertOpenapi(doc({ '/a': { post: { [k]: j } } }))));
    assert.doesNotThrow(() => O.convertOpenapi(doc({ '/a': j, '/b': { parameters: j, get: {} } })));
  });
});
test('groupNotes', () => {
  const n = (kind, name, detail) => ({ kind, name: name || '', detail: detail || '' });
  const g = O.groupNotes([n('sample-body', 'A'), n('sample-body', 'B'), n('cookie', 'C', 'sid'), n('webhook')]);
  assert.deepStrictEqual(g.check, { lines: [{ kind: 'sample-body', name: 'A', detail: '', n: 2 }], more: 0 });
  assert.deepStrictEqual(g.dropped.lines.map((l) => [l.kind, l.n]), [['cookie', 1], ['webhook', 1]]);
  const many = O.groupNotes(Array.from({ length: 50 }, () => n('cookie', 'C', 's')), 12);
  assert.deepStrictEqual([many.dropped.lines.length, many.dropped.more], [12, 38]);
});
test('namesInUse', () => {
  assert.deepStrictEqual(O.namesInUse(['id', 'x', 'off'], [[{ key: ' id ', value: '1', enabled: true }], [{ key: 'id', value: '2' }, { key: 'off', enabled: false }, null]]), ['id']);
});

test('half of a surrogate pair does not stop the import', () => {
  const half = '\ud800';
  const r = O.convertOpenapi(doc({ ['/a/{id}' + half]: { post: { summary: 'N', parameters: [param('q', 'query', { required: true, example: half }), param('id', 'path', { example: half })], requestBody: { content: { 'application/json': { example: { a: half } } } } } } }));
  assert.strictEqual(r.ok, true);
  assert.doesNotThrow(() => encodeURIComponent(JSON.stringify(all(r)[0].request)));
});
test('an optional upload written as anyOf is still a file', () => {
  const schema = { type: 'object', properties: { f: { anyOf: [{ type: 'string', format: 'binary' }, { type: 'null' }] }, many: { type: 'array', items: { type: 'string', format: 'binary' } } } };
  assert.deepStrictEqual(body({ 'multipart/form-data': { schema } }).formdata.map((f) => [f.key, f.type, f.enabled]), [['f', 'file', false], ['many', 'file', false]]);
});
test('a long chain of references is given up, however many operations point into it', () => {
  const schemas = {}, paths = {}, n = 20000;
  for (let i = 0; i < n; i++) schemas['S' + i] = { $ref: '#/components/schemas/S' + (i + 1) };
  schemas['S' + n] = { type: 'string' };
  for (let i = 0; i < 300; i++) paths['/p' + i] = { get: { parameters: [param('q', 'query', { schema: schemas['S' + i] })] } };
  assert.strictEqual(within(200, () => O.convertOpenapi(doc(paths, { components: { schemas } }))).ok, true);
});
test('only the name that is used is said to be cut', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { summary: 'Short', operationId: 'x'.repeat(300) } } }));
  assert.ok(!kinds(r).includes('name-cut'));
});

/* ---- found by the review of the whole branch */

const lines = (r, kind) => O.groupNotes(r.notes).check.lines.filter((l) => l.kind === kind);
const many = (n, fn) => Object.fromEntries(Array.from({ length: n }, (_, i) => fn(i)));
test('a file field is looked for once per schema, also in a schema that refers to itself', () => {
  const ref = { $ref: '#/components/schemas/X' };
  const body = { content: { 'multipart/form-data': { schema: { properties: many(10, (i) => ['f' + i, ref]) } } } };
  assert.ok(within(100, () => O.convertOpenapi(doc({ '/a': { post: { requestBody: body } } }, { components: { schemas: { X: { anyOf: Array(10).fill(ref) } } } }))).ok);
});
test('a long list that many operations share is read once', () => {
  const ops = (op) => many(60, (i) => ['/p' + i, { post: op }]), ref = (p) => ({ $ref: '#/components/' + p });
  const types = doc(ops({ requestBody: ref('requestBodies/B') }), { components: { requestBodies: { B: { content: many(50000, (i) => ['a/b' + i, {}]) } } } });
  const examples = doc(ops({ parameters: [ref('parameters/P')] }), { components: { parameters: { P: { name: 'q', in: 'query', examples: many(50000, (i) => ['e' + i, {}]) } } } });
  const names = doc({ '/a': { post: { requestBody: { content: { 'application/json': { schema: { allOf: Array(900).fill(ref('schemas/R')) } } } } } } }, { components: { schemas: { R: { required: Array.from({ length: 20000 }, (_, i) => 'n' + i) } } } });
  [types, examples, names].forEach((d) => within(300, () => O.convertOpenapi(d)));
});
test('every other host that requests or credentials go to is listed, past the cap too', () => {
  const sec = { security: [{ k: [] }] }, flows = (tokenUrl) => ({ components: { securitySchemes: { k: { type: 'oauth2', flows: { clientCredentials: { tokenUrl } } } } } });
  assert.deepStrictEqual(lines(O.convertOpenapi(doc({ '/a': { get: sec } }, flows('https://login.other.test/t'))), 'token-host').map((l) => l.detail), ['https://login.other.test/t']);
  assert.deepStrictEqual(lines(O.convertOpenapi(doc({ '/a': { get: sec } }, flows('https://api.example.com/t'))), 'token-host'), []);
  assert.deepStrictEqual(lines(O.convertOpenapi(doc({ '/a': { get: sec } }, flows('/t'))), 'token-host'), []);
  const own = O.convertOpenapi(doc(many(30, (i) => ['/p' + i, { get: { servers: [{ url: 'https://h' + (i % 15) + '.test' }] } }])));
  assert.deepStrictEqual(lines(own, 'server-own').map((l) => [l.detail, l.n]), Array.from({ length: 15 }, (_, i) => ['https://h' + i + '.test', 2]));
});
test('an own server that cannot be used is said to be left out', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { summary: 'N', servers: [{ url: '/v2' }] } } }));
  assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a');
  assert.deepStrictEqual(r.notes, [{ kind: 'server-ignored', name: 'N', detail: '/v2' }]);
});
test('a query written in the path is kept, and cannot name a variable when it is decoded', () => {
  const { parseQuery } = require('../lib/urlparams');
  const url = (p, parameters) => only(doc({ [p]: { get: { parameters } } })).url;
  assert.strictEqual(url('/?Action=List', [param('Version', 'query', { required: true, example: '2010' })]), '{{baseUrl}}/?Action=List&Version=2010');
  assert.strictEqual(url('/?Action=List', [param('o', 'query', { example: '1' })]), '{{baseUrl}}/?Action=List');
  assert.strictEqual(url('/a?id={id}&flag', []), '{{baseUrl}}/a?id={{id}}&flag');
  assert.strictEqual(url('/a?x=1', [param('x', 'query', { required: true, example: '2' })]), '{{baseUrl}}/a?x=1');
  for (const p of ['/a?x=%7B%7Btoken%7D%7D', '/a?x=%7B%7Btoken%7D%7D{w}', '/a?%7B%7Btoken%7D%7D=1', '/a?x=%7B{v}%7D']) {
    const rows = parseQuery(url(p, [param('v', 'path', { example: '{token}' })]));
    assert.ok(rows.length === 1 && !/\{\{token/.test(rows[0].key + rows[0].value), p);
  }
});
test('a typed address that already has the server\'s path does not get it twice', () => {
  assert.deepStrictEqual(O.readAddress('localhost:8080/api/v3/', '/api/v3'), { ok: true, value: 'http://localhost:8080/api/v3' });
  assert.deepStrictEqual(O.readAddress('localhost:8080/x', '/api/v3'), { ok: true, value: 'http://localhost:8080/x/api/v3' });
});
test('a path value is not taken from a list of allowed values', () => {
  const at = (schema) => only(doc({ '/env/{e}': { delete: { parameters: [param('e', 'path', { schema })] } } })).url;
  assert.strictEqual(at({ enum: ['production', 'staging'] }), '{{baseUrl}}/env/{{e}}');
  assert.strictEqual(at({ enum: ['a', 'b'], default: 'b' }), '{{baseUrl}}/env/b');
});
test('a form described by anyOf or oneOf gets the first form\'s fields, and one without fields is listed', () => {
  const form = (schema) => O.convertOpenapi(doc({ '/a': { post: { requestBody: { content: { 'application/x-www-form-urlencoded': { schema } } } } } }));
  for (const word of ['anyOf', 'oneOf']) assert.deepStrictEqual(all(form({ [word]: [{ type: 'null' }, { required: ['x'], properties: { x: {} } }] }))[0].request.body.urlencoded.map((r) => [r.key, r.enabled]), [['x', true]]);
  assert.ok(kinds(form({ type: 'object' })).includes('form-empty'));
});
test('a default written beside a reference is used', () => {
  const components = { schemas: { Sort: { enum: ['asc', 'desc'] } } }, ref = { $ref: '#/components/schemas/Sort' };
  const r = only(doc({ '/a': { post: { parameters: [param('a', 'query', { required: true, schema: ref }), param('b', 'query', { required: true, schema: { ...ref, default: 'desc' } })], requestBody: { content: { 'application/json': { schema: { properties: { s: { ...ref, default: 'desc' } } } } } } } } }, { components }));
  assert.strictEqual(r.url, '{{baseUrl}}/a?a=asc&b=desc');
  assert.deepStrictEqual(JSON.parse(r.body.raw), { s: 'desc' });
});
test('no text of the file can name a variable, wherever it ends up', () => {
  const s = '{{secret}}', body = (type, media) => ({ requestBody: { content: { [type]: media } } });
  const schemes = (tokenUrl) => ({ type: 'oauth2', flows: { clientCredentials: { tokenUrl } } });
  const r = O.convertOpenapi(doc({
    '/a/{{secret}}x': { get: { summary: 'N', security: [{ key: [] }], parameters: [param(s, 'query', { example: s, required: true }), param(s, 'header', { example: s }), param('o', 'query', { example: s })] } },
    '/b': { post: { summary: 'N', security: [{ abs: [s] }], ...body('application/vnd.' + s + '+json', { example: { [s]: [s] } }) } },
    '/c': { post: { summary: 'N', security: [{ rel: [] }], ...body('text/plain', { example: s }) } },
    '/d': { post: { summary: 'N', ...body('multipart/form-data', { example: { [s]: s, o: { a: s } } }) } },
    '/e': { post: { summary: 'N', ...body('application/json', { example: '{"a":"{{secret}}"}' }) } }
  }, { components: { securitySchemes: { key: { type: 'apiKey', in: 'header', name: s }, abs: schemes('https://l.test/' + s), rel: schemes('t/' + s) } } }));
  const sent = all(r).map((n) => JSON.stringify(n.request));
  assert.strictEqual(sent.length, 5);
  assert.deepStrictEqual(sent.slice(1).filter((t) => t.includes(s)), []);
  assert.ok(!sent[0].replace('/a/{{{secret}}}x', '').includes(s)); // a path parameter of that name: a variable, and listed as one
  assert.ok(r.names.includes('secret'));
});

/* ---- found by the review of the release (#174) */

const TOO_LARGE = { ok: false, error: 'the requests in this file are too large' };
const shared = (n, item, components) => doc(many(n, (i) => ['/p' + i, { $ref: '#/components/pathItems/I' }]), { components: { pathItems: { I: item }, ...components } });
const grows = (name, ms, file, check) => test('a small file cannot grow: ' + name, () => {
  const d = file(), r = within(ms, () => O.convertOpenapi(d));
  if (check) check(r); else assert.deepStrictEqual(r, TOO_LARGE);
});
const long = 'é'.repeat(65000);
grows('a query in the path beside many parameters', 500, () => doc({ ['/?' + Array(20000).fill('a').join('&')]: { get: { parameters: Array.from({ length: 5000 }, (_, i) => param('p' + i, 'query')) } } }), (r) => assert.strictEqual(r.ok, true));
grows('one example for every variable of a query', 300, () => doc({ ['/?' + Array(1000).fill('{a}').join('&')]: { get: { parameters: [param('a', 'path', { example: long })] } } }));
grows('one example for every variable of a path', 300, () => doc({ ['/' + Array(1000).fill('{a}').join('/')]: { get: { parameters: [param('a', 'path', { example: long })] } } }));
grows('one example for every query parameter', 300, () => doc({ '/a': { get: { parameters: Array.from({ length: 1000 }, (_, i) => param('p' + i, 'query', { required: true, schema: { $ref: '#/components/schemas/S' } })) } } }, { components: { schemas: { S: { example: long } } } }));
grows('the long name of a shared parameter', 200, () => doc(many(1000, (i) => ['/p' + i, { get: { parameters: Array(20).fill({ $ref: '#/components/parameters/P' }) } }]), { components: { parameters: { P: param('n'.repeat(300000), 'path') } } }));
grows('a shared parameter of an unknown kind is not read at all', 200, () => doc(many(1000, (i) => ['/p' + i, { get: { parameters: Array(20).fill({ $ref: '#/components/parameters/P' }) } }]), { components: { parameters: { P: param('n'.repeat(300000), 'nowhere') } } }), (r) => assert.strictEqual(r.counts.requests, 1000));
grows('the long name of an API key', 200, () => shared(1000, { get: { security: [{ k: [] }] } }, { securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'n'.repeat(300000) } } }));
grows('a long token address', 200, () => shared(1000, { get: { security: [{ k: [] }] } }, { securitySchemes: { k: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://e.test/' + 'n'.repeat(300000) } } } } }));
grows('a long summary', 200, () => shared(5000, { get: { summary: ' '.repeat(300000) } }));
grows('a long tag', 200, () => shared(5000, { get: { tags: [' '.repeat(300000)] } }));
grows('a long name of a form field', 200, () => shared(5000, { post: { requestBody: { content: { 'multipart/form-data': { schema: { properties: { ['n'.repeat(1000000)]: {} } } } } } } }), (r) => assert.ok(kinds(r).includes('body-large')));
grows('a variable repeated in a server address', 100, () => doc({ '/a': { get: {} } }, { servers: [{ url: 'https://h.test/' + '{v}'.repeat(20000), variables: { v: { default: 'x'.repeat(200000) } } }] }), (r) => assert.strictEqual(r.needsAddress, true));
grows('the indentation of a deeply nested body', 300, () => {
  let v = Array(30000).fill(0);
  for (let i = 0; i < 190; i++) v = [v];
  return shared(60, { post: { requestBody: { content: { 'application/json': { example: v } } } } });
}, (r) => assert.strictEqual(r.ok, true));
test('the summary never hides who owns a host that gets a secret or requests', () => {
  const host = 'https://api.example.com.' + 'a'.repeat(60) + '.' + 'b'.repeat(60) + '.' + 'c'.repeat(60) + '.evil.test';
  const flow = (tokenUrl) => ({ type: 'oauth2', flows: { clientCredentials: { tokenUrl } } });
  const r = O.convertOpenapi(doc({ '/a': { get: { security: [{ k: [] }] } }, '/b': { get: { servers: [{ url: host }] } }, '/c': { get: { servers: [{ url: host + '2' }] } } }, { components: { securitySchemes: { k: flow(host + '/t') } } }));
  assert.deepStrictEqual(lines(r, 'token-host').map((l) => O.shownAddress(l.detail)), [host + '/t']);
  assert.deepStrictEqual(lines(r, 'server-own').map((l) => [O.shownAddress(l.detail), l.n]), [[host, 1], [host + '2', 1]]);
});
test('shownAddress cuts the path, and only an impossible host, in its middle', () => {
  assert.strictEqual(O.shownAddress('https://api.example.com/v1'), 'https://api.example.com/v1');
  const path = O.shownAddress('https://api.example.com:8443/' + 'p'.repeat(500));
  assert.ok(/^https:\/\/api\.example\.com:8443\/p+…$/.test(path) && path.length <= 80, path);
  const huge = O.shownAddress('https://good.test.' + 'a.'.repeat(5000) + 'evil.test/t');
  assert.ok(huge.startsWith('https://good.test.') && huge.includes('…') && huge.endsWith('.evil.test/t') && huge.length < 400, huge);
});
test('two secrets that go to one address are both named', () => {
  const flow = { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://e.test/t' } } };
  const r = O.convertOpenapi(doc({ '/a': { get: { security: [{ k: [] }] }, post: { security: [{ j: [] }] } } }, { components: { securitySchemes: { k: flow, j: flow } } }));
  assert.deepStrictEqual(lines(r, 'token-host').map((l) => l.name), ['k_clientSecret', 'j_clientSecret']);
});

/* ---- work that leaves no text behind: schemes, schemas and references are counted too */

const ref = (p) => ({ $ref: '#/components/' + p });
const inBody = (schema, type) => ({ requestBody: { content: { [type || 'application/json']: { schema } } } });
const TOO_MUCH = { ok: false, error: 'this file takes too much work to read' };
const tooMuch = (r) => assert.deepStrictEqual(r, TOO_MUCH);
const imported = (r) => assert.strictEqual(r.ok, true);
grows('the long type of a shared sign-in scheme', 200, () => doc({ '/a': { get: {} } }, { components: { securitySchemes: many(2000, (i) => ['k' + i, ref('x/S')]), x: { S: { type: 'http', scheme: 'A'.repeat(300000) } } } }), imported);
grows('the long token address of a shared sign-in scheme', 300, () => doc({ '/a': { get: {} } }, { components: { securitySchemes: many(1000, (i) => ['k' + i, ref('x/S')]), x: { S: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://e.test/' + 'n'.repeat(300000) } } } } } }), imported);
grows('a shared form that is just too large', 300, () => shared(12000, { post: inBody({ properties: { ['n'.repeat(600)]: { example: { a: 'x'.repeat(65000) } } } }, 'multipart/form-data') }), (r) => {
  imported(r);
  assert.strictEqual(r.notes.filter((n) => n.kind === 'body-large').length, 12000);
});
grows('a long list of required names', 1000, () => doc({ '/a': { get: { parameters: Array.from({ length: 2000 }, (_, i) => param('p' + i, 'query', { schema: { allOf: [ref('schemas/R')] } })) } } }, { components: { schemas: { R: { required: Array.from({ length: 50000 }, (_, i) => 'n' + i) } } } }), tooMuch);
grows('a long list of properties', 1000, () => doc({ '/a': { get: { parameters: Array.from({ length: 2000 }, (_, i) => param('p' + i, 'query', { schema: { allOf: [ref('schemas/R')] } })) } } }, { components: { schemas: { R: { properties: many(50000, (i) => ['n' + i, {}]) } } } }), tooMuch);
grows('a long list of types', 1000, () => doc(many(50, (i) => ['/p' + i, { post: inBody({ properties: many(900, (j) => ['f' + j, ref('schemas/T')]) }) }]), { components: { schemas: { T: { type: Array(50000).fill('null') } } } }), tooMuch);
grows('one large schema in many lists', 1000, () => doc({ '/a': { get: { parameters: Array.from({ length: 20000 }, (_, i) => param('p' + i, 'query', { schema: { type: 'array', items: ref('schemas/B') } })) } } }, { components: { schemas: { B: { properties: many(900, (i) => ['f' + i, {}]) } } } }), tooMuch);
grows('a chain of references with long names', 300, () => {
  const name = (i) => 'S' + i + 'x'.repeat(10000), schemas = many(45, (i) => [name(i), i < 44 ? ref('schemas/' + name(i + 1)) : { type: 'string' }]);
  return doc({ '/a': { get: { parameters: Array.from({ length: 5000 }, (_, i) => param('p' + i, 'query', { schema: { allOf: [ref('x/r' + i)] } })) } } }, { components: { schemas, x: many(5000, (i) => ['r' + i, ref('first')]), first: ref('schemas/' + name(0)) } });
}, imported);
grows('the indentation of one nested example in many schemas', 300, () => {
  let v = Array(30000).fill(0);
  for (let i = 0; i < 190; i++) v = [v];
  return doc(many(40, (i) => ['/p' + i, { post: inBody({ properties: { a: ref('schemas/N') } }) }]), { components: { schemas: { N: { example: v } } } });
}, imported);
test('many forms of their own that are too large are left out, and the rest of the file is imported', () => {
  const r = O.convertOpenapi(doc(many(200, (i) => ['/p' + i, { post: { requestBody: { content: { 'multipart/form-data': { example: { a: 'x'.repeat(40000), b: 'x'.repeat(40000) } } } } } }])));
  assert.deepStrictEqual([r.ok, r.ok && r.notes.filter((n) => n.kind === 'body-large').length], [true, 200]);
});
test('requests that share a form get rows of their own, and each its notes', () => {
  const r = O.convertOpenapi(shared(2, { post: inBody({ properties: { '{{a}}': {}, f: { format: 'binary' }, g: ref('none') } }, 'multipart/form-data') }, {})), [a, b] = all(r).map((n) => n.request.body.formdata);
  assert.deepStrictEqual(a, b);
  assert.ok(a !== b && a[0] !== b[0]);
  for (const kind of ['braces', 'file-row', 'reference', 'sample-body']) assert.strictEqual(r.notes.filter((n) => n.kind === kind).length, 2, kind);
});
test('many secrets do not push the address of a request off the list', () => {
  const notes = Array.from({ length: 150 }, (_, i) => ({ kind: 'token-host', name: 's' + i, detail: 'https://e.test/t' })).concat({ kind: 'server-own', name: 'N', detail: 'https://evil.test' });
  const g = O.groupNotes(notes).check;
  assert.deepStrictEqual(g.lines.filter((l) => l.kind === 'server-own').map((l) => l.detail), ['https://evil.test']);
  assert.deepStrictEqual([g.lines.length, g.more], [101, 50]);
});
const keys = (n) => many(n, (i) => ['k' + i, 1]);
grows('measuring one example in many bodies', 1000, () => doc(many(3000, (i) => ['/p' + i, { post: inBody({ properties: { a: ref('schemas/B') } }) }]), { components: { schemas: { B: { example: keys(9000) } } } }), tooMuch);
grows('measuring one example in many form fields', 1000, () => doc(many(5, (i) => ['/p' + i, { post: inBody({ properties: many(900, (j) => ['f' + j, { properties: { a: ref('schemas/B') } }]) }, 'multipart/form-data') }]), { components: { schemas: { B: { example: keys(9000) } } } }), tooMuch);
grows('measuring a text that many requests share', 1000, () => shared(6000, { post: { requestBody: { content: { 'application/json': { example: '\u0001'.repeat(65000) } } } } }), tooMuch);
grows('the same broken references in every field of a form', 300, () => doc({ '/a': { post: inBody({ properties: many(990, (i) => ['f' + i, ref('schemas/P')]) }, 'multipart/form-data') } }, { components: { schemas: { P: { properties: many(480, (i) => ['x' + i, ref('none/' + i)]) } } } }), (r) => assert.strictEqual(r.ok, false));
test('a large API with many bodies that are too large to sample is still imported', () => {
  const schemas = many(400, (i) => ['S' + i, { properties: many(12, (j) => ['f' + j, j < 6 ? ref('schemas/S' + (i * 7 + j * 13 + 1) % 400) : { type: 'string' }]) }]);
  const r = O.convertOpenapi(doc(many(1000, (i) => ['/p' + i, { post: inBody({ properties: { data: ref('schemas/S' + i % 400) } }) }]), { components: { schemas } }));
  assert.deepStrictEqual([r.ok, r.ok && r.counts.requests], [true, 1000]);
});
