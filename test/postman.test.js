const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/postman');
const T = require('../lib/tree');

test('detectImport tells the five kinds of file apart', () => {
  assert.strictEqual(P.detectImport({ format: 'apitester-collection', version: 1, collection: {} }), 'jawab');
  assert.strictEqual(P.detectImport({ info: { name: 'A' }, item: [] }), 'postman-collection');
  assert.strictEqual(P.detectImport({ name: 'Staging', values: [] }), 'postman-environment');
  assert.strictEqual(P.detectImport({ name: 'G', values: [], _postman_variable_scope: 'globals' }), 'postman-globals');
  assert.strictEqual(P.detectImport({ values: [], _postman_variable_scope: 'environment' }), 'postman-environment');
  assert.strictEqual(P.detectImport({ name: 'Old', requests: [], order: [] }), 'postman-v1');
});
test('detectImport answers unknown for anything else and never throws', () => {
  [null, undefined, 3, 'x', [], {}, { info: 'x', item: [] }, { info: {}, item: {} }, { values: [] }, { name: 'x', values: {} }]
    .forEach((d) => assert.strictEqual(P.detectImport(d), 'unknown'));
});
test('tree exports the limits the converter must respect', () => {
  assert.deepStrictEqual([T.MAX_DEPTH, T.MAX_NODES, T.MAX_NAME], [40, 20000, 200]);
});

const fs = require('node:fs'), path = require('node:path');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const col = (items, extra) => Object.assign({ info: { name: 'C' }, item: items }, extra);
const rq = (name, request) => ({ name, request });
const first = (r) => r.collection.items[0];

test('a v2.1 collection keeps its folders, names and order', () => {
  const r = P.convertPostmanCollection(fx('postman-v21.json'));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.collection.name, 'Payments API');
  assert.deepStrictEqual(r.collection.items.map((n) => [n.type, n.name]), [['folder', 'Charges']]);
  assert.deepStrictEqual(r.collection.items[0].items.map((n) => n.name), ['List charges', 'Get charge']);
  assert.deepStrictEqual(r.counts, { requests: 2, folders: 1 });
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
});
test('a v2.0 collection converts to the same requests', () => {
  const strip = (r) => JSON.parse(JSON.stringify(r.collection, (k, v) => (k === 'id' ? undefined : v)));
  assert.deepStrictEqual(strip(P.convertPostmanCollection(fx('postman-v20.json'))), strip(P.convertPostmanCollection(fx('postman-v21.json'))));
});
test('an unsupported method is skipped and noted, never turned into GET', () => {
  const r = P.convertPostmanCollection(fx('postman-v21.json'));
  assert.deepStrictEqual(r.notes.filter((n) => n.kind === 'method'), [{ kind: 'method', name: 'Purge cache', detail: 'PURGE' }]);
});
test('disabled query rows become disabled params; enabled ones stay in the URL only', () => {
  const q = first(P.convertPostmanCollection(fx('postman-v21.json'))).items[0].request;
  assert.strictEqual(q.url, '{{baseUrl}}/charges?limit=10');
  assert.deepStrictEqual(q.params, [{ key: 'expand', value: 'customer', enabled: false }]);
  assert.strictEqual(q.headers.filter((h) => h.enabled === false).length, 1);
});
test('a path variable with a value is written into the URL', () => {
  assert.strictEqual(first(P.convertPostmanCollection(fx('postman-v21.json'))).items[1].request.url, '{{baseUrl}}/charges/ch_1');
});
test('a path variable never touches a port or the scheme, and an empty one stays and is noted', () => {
  const r = P.convertPostmanCollection(col([
    rq('A', { method: 'GET', url: { raw: 'http://h:8080/users/:id/:idx', variable: [{ key: 'id', value: '7' }, { key: 'idx', value: '' }] } })]));
  assert.strictEqual(first(r).request.url, 'http://h:8080/users/7/:idx');
  assert.deepStrictEqual(r.notes, [{ kind: 'path-var', name: 'A', detail: 'idx' }]);
});
test('a URL with no raw text is rebuilt from its parts', () => {
  const r = P.convertPostmanCollection(col([rq('A', { method: 'get', url: { protocol: 'https', host: ['api', 'example', 'com'], port: '8443', path: ['v1', 'x'], query: [{ key: 'a', value: '1' }, { key: 'b', value: '2', disabled: true }] } })]));
  assert.strictEqual(first(r).request.url, 'https://api.example.com:8443/v1/x?a=1');
  assert.strictEqual(first(r).request.method, 'GET');
});
test('a request given as a plain string is a GET to that URL; a missing method is GET', () => {
  const r = P.convertPostmanCollection(col([rq('A', 'https://api.example.com/x'), rq('B', { url: 'http://h' })]));
  assert.deepStrictEqual(r.collection.items.map((n) => [n.request.method, n.request.url]), [['GET', 'https://api.example.com/x'], ['GET', 'http://h']]);
});
test('names: empty ones get a default, long ones are cut and noted', () => {
  const r = P.convertPostmanCollection(col([rq('', { method: 'GET', url: 'http://h' }), { name: 7, item: [] }, rq('x'.repeat(300), { method: 'GET', url: 'http://h' })]));
  assert.deepStrictEqual(r.collection.items.map((n) => n.name.length > 20 ? n.name.length : n.name), ['Untitled request', 'Untitled folder', 200]);
  assert.strictEqual(r.notes.filter((n) => n.kind === 'name-cut').length, 1);
});
test('hostile shapes do not throw: wrong types everywhere', () => {
  const r = P.convertPostmanCollection(col([null, 3, 'x', [], {}, rq('A', { method: 5, url: 9, header: 'no' }), rq('B', { method: 'POST', url: { raw: 4, query: 'no', variable: [null, 1] }, header: [null, { key: 1, value: { a: 1 }, disabled: 'yes' }] })]));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
});
test('too many items and too deep a tree are refused with importDoc\'s wording', () => {
  const many = col(Array.from({ length: 20001 }, (_, i) => rq('r' + i, 'http://h')));
  assert.deepStrictEqual(P.convertPostmanCollection(many), { ok: false, error: 'too many items' });
  let deep = { name: 'f', item: [] }; for (let i = 0; i < 60; i++) deep = { name: 'f', item: [deep] };
  assert.deepStrictEqual(P.convertPostmanCollection(col([deep])), { ok: false, error: 'folders are nested too deeply' });
});
const body = (b, method) => first(P.convertPostmanCollection(col([rq('A', { method: method || 'POST', url: 'http://h', body: b })]))).request.body;
const notesOf = (request) => P.convertPostmanCollection(col([rq('A', request)])).notes;

test('raw bodies keep their text and language', () => {
  assert.deepStrictEqual([body({ mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } })].map((b) => [b.mode, b.rawType, b.raw]), [['raw', 'json', '{"a":1}']]);
  assert.strictEqual(body({ mode: 'raw', raw: 'hi' }).rawType, 'text');
  assert.strictEqual(body({ mode: 'raw', raw: 'hi', options: { raw: { language: 'yaml' } } }).rawType, 'text');
});
test('urlencoded and form-data rows carry over, disabled ones disabled', () => {
  assert.deepStrictEqual(body({ mode: 'urlencoded', urlencoded: [{ key: 'a', value: '1' }, { key: 'b', value: '2', disabled: true }] }).urlencoded,
    [{ key: 'a', value: '1', enabled: true }, { key: 'b', value: '2', enabled: false }]);
  assert.deepStrictEqual(body({ mode: 'formdata', formdata: [{ key: 'n', value: 'v', type: 'text' }, { key: 'f', type: 'file', src: ['C:/a.png', 'C:/b.png'] }] }).formdata,
    [{ key: 'n', value: 'v', enabled: true, type: 'text', path: '' }, { key: 'f', value: '', enabled: true, type: 'file', path: '' }]);
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', src: 'C:/a.png' }] } }), [{ kind: 'file-row', name: 'A', detail: 'f' }]);
});
test('graphql bodies carry query and variables', () => {
  const g = body({ mode: 'graphql', graphql: { query: '{ me { id } }', variables: { a: 1 } } });
  assert.deepStrictEqual([g.mode, g.graphql.query, g.graphql.variables], ['graphql', '{ me { id } }', '{\n  "a": 1\n}']);
});
test('binary and disabled bodies are removed and noted', () => {
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'file', file: { src: 'x' } } }), [{ kind: 'body-file', name: 'A', detail: '' }]);
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'raw', raw: 'x', disabled: true } }), [{ kind: 'body-disabled', name: 'A', detail: '' }]);
  assert.strictEqual(body({ mode: 'raw', raw: 'x', disabled: true }).mode, 'none');
});
test('a GET with a body keeps it and says it will not be sent', () => {
  assert.strictEqual(body({ mode: 'raw', raw: 'x' }, 'GET').raw, 'x');
  assert.deepStrictEqual(notesOf({ method: 'GET', url: 'http://h', body: { mode: 'raw', raw: 'x' } }), [{ kind: 'body-on-get', name: 'A', detail: '' }]);
});
test('followRedirects carries over; other protocol settings are noted by name', () => {
  const r = P.convertPostmanCollection(col([{ name: 'A', request: { method: 'GET', url: 'http://h' }, protocolProfileBehavior: { followRedirects: false, disableBodyPruning: true } }]));
  assert.strictEqual(first(r).request.settings.followRedirects, false);
  assert.deepStrictEqual(r.notes, [{ kind: 'setting', name: 'A', detail: 'disableBodyPruning' }]);
});
test('followRedirects true or of the wrong type changes nothing and adds no note', () => {
  [true, 'no', 0, null].forEach((v) => {
    const r = P.convertPostmanCollection(col([{ name: 'A', request: { method: 'GET', url: 'http://h' }, protocolProfileBehavior: { followRedirects: v } }]));
    assert.strictEqual(first(r).request.settings.followRedirects, true);
    assert.deepStrictEqual(r.notes, []);
  });
});
test('an empty method is a GET, like a missing one', () => {
  const r = P.convertPostmanCollection(col([rq('A', { method: '', url: 'http://h' })]));
  assert.strictEqual(first(r).request.method, 'GET');
  assert.deepStrictEqual(r.notes, []);
});
test('text taken from the file into a note is cut to 200 characters', () => {
  const r = P.convertPostmanCollection(col([rq('A', { method: 'x'.repeat(500), url: 'http://h' })]));
  assert.strictEqual(r.notes[0].kind, 'method');
  assert.strictEqual(r.notes[0].detail.length, 200);
});
test('hostile body shapes do not throw and survive sanitizeCollections', () => {
  const bodies = ['text', 5, [], { mode: 'raw', raw: { a: 1 }, options: 3 }, { mode: 'raw', options: { raw: 'x' } }, { mode: 'urlencoded', urlencoded: 'no' },
    { mode: 'urlencoded', urlencoded: [null, 1, { key: { a: 1 }, value: [] }] }, { mode: 'formdata', formdata: { a: 1 } },
    { mode: 'formdata', formdata: [null, 'x', { key: 7, type: 'file', src: 5 }, { key: 'k', type: 'file', src: [1, null] }, { type: 'file', src: [] }] },
    { mode: 'graphql', graphql: 'q' }, { mode: 'graphql', graphql: { query: 4, variables: null } }, { mode: 'graphql', graphql: { variables: [1, 2] } },
    { mode: 'file', file: 3 }, { mode: 7 }, { disabled: 'yes', mode: 'raw', raw: 'x' }];
  const items = bodies.map((b, i) => rq('B' + i, { method: i % 2 ? 'GET' : 'POST', url: 'http://h', body: b }));
  items.push({ name: 'P1', request: { url: 'http://h' }, protocolProfileBehavior: 3 }, { name: 'P2', request: { url: 'http://h' }, protocolProfileBehavior: [1] },
    { name: 'P3', request: { url: 'http://h' }, protocolProfileBehavior: null });
  const r = P.convertPostmanCollection(col(items));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
});

test('20,000 requests convert in linear time', () => {
  const big = col(Array.from({ length: 20000 }, (_, i) => rq('r' + i, { method: 'GET', url: 'http://h/' + i, header: [{ key: 'A', value: 'b' }] })));
  const t = Date.now(); assert.strictEqual(P.convertPostmanCollection(big).ok, true);
  assert.ok(Date.now() - t < 3000);
});

const authOf = (r, i) => (r.collection.items[i || 0].request || r.collection.items[i || 0].items[0].request).auth;
const G = (auth) => rq('A', { method: 'GET', url: 'http://h', auth });

test('the fixtures: collection-level bearer reaches every request, in both shapes', () => {
  ['postman-v21.json', 'postman-v20.json'].forEach((f) => {
    const a = first(P.convertPostmanCollection(fx(f))).items[0].request.auth;
    assert.deepStrictEqual([a.type, a.token], ['bearer', '{{token}}']);
  });
});
test('bearer, basic and api key map field by field', () => {
  assert.strictEqual(authOf(P.convertPostmanCollection(col([G({ type: 'bearer', bearer: [{ key: 'token', value: '{{t}}' }] })]))).token, '{{t}}');
  const b = authOf(P.convertPostmanCollection(col([G({ type: 'basic', basic: [{ key: 'username', value: 'u' }, { key: 'password', value: 'p' }] })])));
  assert.deepStrictEqual([b.type, b.username, b.password], ['basic', 'u', 'p']);
  const k = authOf(P.convertPostmanCollection(col([G({ type: 'apikey', apikey: [{ key: 'key', value: 'X-Key' }, { key: 'value', value: 'v' }, { key: 'in', value: 'query' }] })])));
  assert.deepStrictEqual([k.type, k.keyName, k.keyValue, k.keyIn], ['apikey', 'X-Key', 'v', 'query']);
});
test('oauth2 maps the client-credentials fields and notes another grant', () => {
  const r = P.convertPostmanCollection(col([G({ type: 'oauth2', oauth2: [{ key: 'accessToken', value: 'at' }, { key: 'accessTokenUrl', value: 'https://a/t' }, { key: 'clientId', value: 'id' }, { key: 'clientSecret', value: 's' }, { key: 'scope', value: 'read' }, { key: 'client_authentication', value: 'header' }, { key: 'grant_type', value: 'authorization_code' }] })]));
  const a = authOf(r);
  assert.deepStrictEqual([a.type, a.accessToken, a.tokenUrl, a.clientId, a.clientSecret, a.scope, a.clientAuth], ['oauth2', 'at', 'https://a/t', 'id', 's', 'read', 'basic']);
  assert.deepStrictEqual(r.notes, [{ kind: 'oauth-grant', name: 'A', detail: 'authorization_code' }]);
});
test('an unsupported auth type becomes none and is noted by type', () => {
  const r = P.convertPostmanCollection(col([G({ type: 'awsv4', awsv4: [] })]));
  assert.strictEqual(authOf(r).type, 'none');
  assert.deepStrictEqual(r.notes, [{ kind: 'auth', name: 'A', detail: 'awsv4' }]);
});
test('auth is inherited from the nearest folder, then the collection', () => {
  const bearer = (t) => ({ type: 'bearer', bearer: [{ key: 'token', value: t }] });
  const r = P.convertPostmanCollection(col([G(undefined), { name: 'F', auth: bearer('folder'), item: [G(undefined)] }, { name: 'F2', item: [G(null)] }], { auth: bearer('col') }));
  assert.deepStrictEqual([authOf(r, 0).token, authOf(r, 1).token, authOf(r, 2).token], ['col', 'folder', 'col']);
});
test('noauth on a request or a folder stops inheritance', () => {
  const bearer = { type: 'bearer', bearer: [{ key: 'token', value: 't' }] };
  const r = P.convertPostmanCollection(col([G({ type: 'noauth' }), { name: 'F', auth: { type: 'noauth' }, item: [G(undefined)] }], { auth: bearer }));
  assert.deepStrictEqual([authOf(r, 0).type, authOf(r, 1).type], ['none', 'none']);
});
test('auth entries of the wrong type do not throw', () => {
  const r = P.convertPostmanCollection(col([G({ type: 'bearer', bearer: [null, 3, { key: 'token', value: 9 }] }), G({ type: 7 }), G('x'), G({ type: 'basic', basic: 'no' })]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(authOf(r, 0).token, '9');
});
test('an unsupported or other-grant auth is noted once for every request that inherits it', () => {
  const r = P.convertPostmanCollection(col([rq('One', { url: 'http://h' }), { name: 'F', item: [rq('Two', { url: 'http://h' }), rq('Three', { url: 'http://h', auth: { type: 'noauth' } })] }],
    { auth: { type: 'digest', digest: [] } }));
  assert.deepStrictEqual(r.notes, [{ kind: 'auth', name: 'One', detail: 'digest' }, { kind: 'auth', name: 'Two', detail: 'digest' }]);
  const g = (v) => P.convertPostmanCollection(col([G({ type: 'oauth2', oauth2: v })])).notes;
  assert.deepStrictEqual(g([{ key: 'grant_type', value: 'client_credentials' }]), []);
  assert.deepStrictEqual(g([{ key: 'scope', value: 'x' }]), []);
});
test('hostile auth settings do not throw, ignore prototype keys and survive sanitizeCollections', () => {
  const protoList = [{ key: '__proto__', value: 'x' }, { key: 'constructor', value: 'y' }, null, 4, { value: 'no key' }, { key: 5, value: 'z' }];
  const items = [G({ type: 'bearer', bearer: protoList }), G({ type: 'basic', basic: JSON.parse('{"__proto__":"x","username":{"a":1},"password":7}') }),
    G({ type: 'apikey', apikey: [{ key: 'in', value: ['query'] }, { key: 'key', value: null }] }), G({ type: 'oauth2', oauth2: [{ key: 'grant_type', value: { a: 1 } }] }),
    G([]), G(3), G({ type: '' }), G({ type: '__proto__' }), G({ type: 'toString' })];
  const r = P.convertPostmanCollection(col(items, { auth: 'nope' }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
  assert.strictEqual(authOf(r, 0).token, '');
  assert.deepStrictEqual([authOf(r, 1).username, authOf(r, 1).password], ['', '7']);
  assert.strictEqual(authOf(r, 2).keyIn, 'header');
});

test('collection variables become an environment named after the collection', () => {
  const r = P.convertPostmanCollection(col([], { info: { name: 'Payments API' }, variable: [{ key: 'baseUrl', value: 'https://api.example.com' }, { id: 'old', value: 3 }, { key: ' ', value: 'x' }, { key: 'k', value: 's', type: 'secret', disabled: true }] }));
  assert.strictEqual(r.environment.name, 'Payments API');
  assert.match(r.environment.id, /^env_/);
  assert.deepStrictEqual(r.environment.vars, [{ key: 'baseUrl', value: 'https://api.example.com', enabled: true }, { key: 'old', value: '3', enabled: true }, { key: 'k', value: 's', enabled: false, secret: true }]);
});
test('a collection with no variables makes no environment', () => {
  assert.strictEqual(P.convertPostmanCollection(col([])).environment, null);
  assert.strictEqual(P.convertPostmanCollection(col([], { variable: [{ key: '', value: 'x' }] })).environment, null);
});
test('scripts, saved responses, descriptions, scoped and dynamic variables are noted', () => {
  const r = P.convertPostmanCollection(col([{ name: 'A', description: 'd', variable: [{ key: 'v', value: '1' }], event: [{ listen: 'test', script: { exec: ['x'] } }], response: [{}, {}],
    request: { method: 'POST', url: 'http://h/{{$guid}}', header: [{ key: 'X', value: '{{ $timestamp }}' }], body: { mode: 'raw', raw: '{{$guid}} {{name}}' } } }]));
  const kinds = r.notes.map((n) => n.kind + ':' + n.detail).sort();
  assert.deepStrictEqual(kinds, ['description:', 'dynamic-var:$guid', 'dynamic-var:$timestamp', 'response:', 'response:', 'scoped-var:', 'script:']);
  assert.strictEqual(first(r).request.url, 'http://h/{{$guid}}');
});
test('an environment file becomes an environment and counts empty values', () => {
  const r = P.convertPostmanEnvironment(fx('postman-env.json'));
  assert.deepStrictEqual([r.ok, r.scope, r.environment.name, r.emptyValues], [true, 'environment', 'Staging', 1]);
  assert.deepStrictEqual(r.environment.vars, [{ key: 'baseUrl', value: 'https://staging.api.example.com', enabled: true }, { key: 'token', value: '', enabled: true, secret: true }, { key: 'debug', value: '1', enabled: false }]);
});
test('a globals file is marked as globals; hostile rows do not throw', () => {
  const r = P.convertPostmanEnvironment({ name: 'My Globals', _postman_variable_scope: 'globals', values: [null, 3, { key: 'a', value: { x: 1 } }, { key: 'b', value: 2 }] });
  assert.deepStrictEqual([r.scope, r.environment.vars], ['globals', [{ key: 'a', value: '', enabled: true }, { key: 'b', value: '2', enabled: true }]]);
  assert.strictEqual(P.convertPostmanEnvironment({ name: '', values: [] }).environment.name, 'Imported environment');
});
test('mergeGlobals adds new names and keeps existing ones', () => {
  const existing = [{ key: 'a', value: 'mine', enabled: true }];
  const m = P.mergeGlobals(existing, [{ key: ' a ', value: 'theirs', enabled: true }, { key: 'b', value: '2', enabled: true }]);
  assert.deepStrictEqual(m, { rows: [{ key: 'a', value: 'mine', enabled: true }, { key: 'b', value: '2', enabled: true }], added: 1, kept: ['a'] });
  assert.strictEqual(existing.length, 1);
});
test('mergeGlobals skips a repeated incoming key and ignores odd existing rows', () => {
  const odd = [null, { value: 'no key' }, { key: 5, value: 'n' }];
  const m = P.mergeGlobals(odd, [{ key: 'x', value: '1', enabled: true }, { key: 'x ', value: '2', enabled: true }]);
  assert.deepStrictEqual([m.rows.length, m.added, m.kept], [4, 1, ['x']]);
  assert.deepStrictEqual(m.rows.slice(0, 3), odd);
});
test('environment files: too many rows are refused, wrong shapes are not a Postman file, long names are cut', () => {
  assert.deepStrictEqual(P.convertPostmanEnvironment({ name: 'E', values: new Array(20001).fill({ key: 'k' }) }), { ok: false, error: 'too many variables' });
  assert.deepStrictEqual(P.convertPostmanEnvironment({ name: 'E' }), { ok: false, error: 'Not a Jawab or Postman file.' });
  assert.deepStrictEqual(P.convertPostmanEnvironment(null), { ok: false, error: 'Not a Jawab or Postman file.' });
  assert.strictEqual(P.convertPostmanEnvironment({ name: 'n'.repeat(500), values: [] }).environment.name.length, 200);
  assert.deepStrictEqual(P.convertPostmanEnvironment({ name: 'E', values: [] }).notes, []);
});
test('a script note is made once per request, folder and collection; descriptions count once', () => {
  const ev = [{ listen: 'prerequest' }, { listen: 'test' }, { listen: 'other' }, null];
  const r = P.convertPostmanCollection(col([
    { name: 'F', event: ev, description: { content: 'folder text' }, variable: [{ key: 'v' }], item: [{ name: 'R', event: ev, description: 'a', request: { url: 'http://h', description: 'b' } }] }
  ], { event: ev, info: { name: 'C', description: { content: 'about' } } }));
  const count = (kind, name) => r.notes.filter((n) => n.kind === kind && n.name === name).length;
  assert.deepStrictEqual([count('script', ''), count('script', 'F'), count('script', 'R'), count('description', ''), count('description', 'F'), count('description', 'R'), count('scoped-var', 'F')], [1, 1, 1, 1, 1, 1, 1]);
  assert.strictEqual(r.notes.length, 7);
});
test('dynamic variables are found in every part, once per name per request', () => {
  const nn = (request) => P.convertPostmanCollection(col([rq('A', request)])).notes.filter((n) => n.kind === 'dynamic-var').map((n) => n.detail);
  assert.deepStrictEqual(nn({ method: 'POST', url: 'http://h/{{$a}}?{{$a}}', header: [{ key: 'k', value: '{{$b}}' }], body: { mode: 'urlencoded', urlencoded: [{ key: 'x', value: '{{$c}}' }] } }), ['$a', '$b', '$c']);
  assert.deepStrictEqual(nn({ method: 'POST', url: 'http://h', body: { mode: 'formdata', formdata: [{ key: 'x', value: '{{$d}}' }] } }), ['$d']);
  assert.deepStrictEqual(nn({ method: 'POST', url: 'http://h', body: { mode: 'graphql', graphql: { query: '{{$e}}', variables: '{"v":"{{$f}}"}' } } }), ['$e', '$f']);
  assert.deepStrictEqual(nn({ method: 'GET', url: 'http://h/{{name}}/{{$1x}}/{ {$g}}' }), []);
});
test('hostile scripts, responses, descriptions and variable lists do not throw and survive sanitizeCollections', () => {
  const weird = [null, 3, 'x', [], {}, { listen: 5 }, { listen: ['test'] }];
  const mk = (i) => ({ name: 'N' + i, event: weird[i % weird.length], response: weird[(i + 1) % weird.length], description: weird[(i + 2) % weird.length], variable: weird[(i + 3) % weird.length], request: { method: 'GET', url: 'http://h', description: weird[i % weird.length] } });
  const items = weird.map((w, i) => mk(i)).concat([{ name: 'F', item: [], event: 'x', description: 7, variable: { a: 1 } }]);
  const r = P.convertPostmanCollection(col(items, { event: { listen: 'test' }, variable: 'nope', info: { name: 'C', description: 5 } }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.environment, null);
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
  const env = P.convertPostmanCollection(col([], { variable: [null, 4, [], { key: { a: 1 }, id: ['x'] }, { key: 'ok', value: { a: 1 } }] }));
  assert.deepStrictEqual(env.environment.vars, [{ key: 'ok', value: '', enabled: true }]);
});
test('mergeGlobals stores a copy of an incoming row, with the trimmed key', () => {
  const row = { key: ' a ', value: '1', enabled: true };
  const m = P.mergeGlobals([], [row]);
  assert.notStrictEqual(m.rows[0], row);
  assert.deepStrictEqual(m.rows[0], { key: 'a', value: '1', enabled: true });
  assert.strictEqual(row.key, ' a ');
});
const N = (kind, name, detail) => ({ kind, name, detail: detail === undefined ? '' : detail });
const line = (n) => P.summarizeNotes([n]);
test('summarizeNotes groups counted kinds and lists the rest by name', () => {
  const notes = [{ kind: 'script', name: 'A', detail: '' }, { kind: 'script', name: 'B', detail: '' }, { kind: 'response', name: 'A', detail: '' },
    { kind: 'auth', name: 'Sign request', detail: 'awsv4' }, { kind: 'method', name: 'Purge cache', detail: 'PURGE' },
    { kind: 'dynamic-var', name: 'A', detail: '$guid' }, { kind: 'dynamic-var', name: 'B', detail: '$guid' }];
  assert.deepStrictEqual(P.summarizeNotes(notes), [
    '"Purge cache" uses the method PURGE: skipped', '"Sign request" used awsv4 auth: set to No auth',
    '{{$guid}} is a Postman built-in: used in 2 requests', 'Scripts: 2 items had pre-request or test scripts', 'Saved responses: 1']);
});
test('summarizeNotes caps a long list and cuts long names', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ kind: 'method', name: 'r' + i, detail: 'PURGE' }));
  const lines = P.summarizeNotes(many);
  assert.strictEqual(lines.length, 12);
  assert.strictEqual(lines[11], 'and 39 more');
  assert.ok(P.summarizeNotes([{ kind: 'method', name: 'x'.repeat(500), detail: 'PURGE' }])[0].length < 120);
  assert.deepStrictEqual(P.summarizeNotes([]), []);
});
test('summarizeNotes writes the exact line for each of the 15 kinds', () => {
  assert.deepStrictEqual(line(N('method', 'R', 'PURGE')), ['"R" uses the method PURGE: skipped']);
  assert.deepStrictEqual(line(N('auth', 'R', 'awsv4')), ['"R" used awsv4 auth: set to No auth']);
  assert.deepStrictEqual(line(N('oauth-grant', 'R', 'password')), ['"R" used the OAuth 2 grant password: Jawab only does client credentials']);
  assert.deepStrictEqual(line(N('body-file', 'R')), ['"R" had a binary file body: body removed']);
  assert.deepStrictEqual(line(N('body-disabled', 'R')), ['"R" had a disabled body: body removed']);
  assert.deepStrictEqual(line(N('body-on-get', 'R')), ['"R" has a body, which Jawab does not send on GET or HEAD']);
  assert.deepStrictEqual(line(N('setting', 'R', 'strictSSL')), ['"R" used the setting strictSSL, which Jawab does not have']);
  assert.deepStrictEqual(line(N('path-var', 'R', 'id')), ['"R" has the path variable :id with no value: left in the URL']);
  assert.deepStrictEqual(P.summarizeNotes([N('file-row', 'R', 'a'), N('file-row', 'R', 'b')]), ['File uploads: 2 form fields need their files chosen again']);
  assert.deepStrictEqual(P.summarizeNotes([N('dynamic-var', 'R', '$guid'), N('dynamic-var', 'S', '$ts'), N('dynamic-var', 'T', '$guid')]),
    ['{{$guid}} is a Postman built-in: used in 2 requests', '{{$ts}} is a Postman built-in: used in 1 request']);
  assert.deepStrictEqual(P.summarizeNotes([N('script', 'R'), N('script', 'S'), N('script', 'T')]), ['Scripts: 3 items had pre-request or test scripts']);
  assert.deepStrictEqual(P.summarizeNotes([N('response', 'R'), N('response', 'R')]), ['Saved responses: 2']);
  assert.deepStrictEqual(P.summarizeNotes([N('description', 'R')]), ['Descriptions: 1']);
  assert.deepStrictEqual(P.summarizeNotes([N('scoped-var', 'R'), N('scoped-var', 'S')]), ['Folder or request variables: 2 items']);
  assert.deepStrictEqual(P.summarizeNotes([N('name-cut', 'R')]), ['Names cut to 200 characters: 1']);
});
test('summarizeNotes uses the singular for a count of one and the plural for two', () => {
  const one = (kind, d) => P.summarizeNotes([N(kind, 'R', d)]);
  const two = (kind) => P.summarizeNotes([N(kind, 'R', 'a'), N(kind, 'S', 'b')]);
  assert.deepStrictEqual(one('file-row'), ['File uploads: 1 form field needs its file chosen again']);
  assert.deepStrictEqual(two('file-row'), ['File uploads: 2 form fields need their files chosen again']);
  assert.deepStrictEqual(one('script'), ['Scripts: 1 item had pre-request or test scripts']);
  assert.deepStrictEqual(two('script'), ['Scripts: 2 items had pre-request or test scripts']);
  assert.deepStrictEqual(one('scoped-var'), ['Folder or request variables: 1 item']);
  assert.deepStrictEqual(two('scoped-var'), ['Folder or request variables: 2 items']);
  assert.deepStrictEqual(P.summarizeNotes([N('dynamic-var', 'R', '$guid')]), ['{{$guid}} is a Postman built-in: used in 1 request']);
  assert.deepStrictEqual(P.summarizeNotes([N('dynamic-var', 'R', '$guid'), N('dynamic-var', 'S', '$guid')]), ['{{$guid}} is a Postman built-in: used in 2 requests']);
});
test('summarizeNotes orders lines by kind, then by note, and puts each counted kind on one line', () => {
  const notes = [N('name-cut', 'z'), N('path-var', 'B', 'x'), N('method', 'Second', 'M2'), N('method', 'First', 'M1'), N('response', 'a'), N('auth', 'A', 'x')];
  assert.deepStrictEqual(P.summarizeNotes(notes).map((l) => l.slice(0, 12)), ['"Second" use', '"First" uses', '"A" used x a', '"B" has the ', 'Saved respon', 'Names cut to']);
});
test('summarizeNotes cuts a name or detail longer than 60 characters to 59 plus an ellipsis', () => {
  const cut = 'x'.repeat(59) + '…';
  assert.deepStrictEqual(line(N('method', 'x'.repeat(61), 'y'.repeat(60))), ['"' + cut + '" uses the method ' + 'y'.repeat(60) + ': skipped']);
  assert.deepStrictEqual(line(N('method', 'n', 'y'.repeat(61))), ['"n" uses the method ' + 'y'.repeat(59) + '…: skipped']);
  assert.deepStrictEqual(line(N('dynamic-var', 'R', '$' + 'v'.repeat(80))), ['{{$' + 'v'.repeat(58) + '…}} is a Postman built-in: used in 1 request']);
});
test('summarizeNotes keeps an exact count behind "and N more" for every kind of line', () => {
  const notes = [];
  for (let i = 0; i < 5; i++) notes.push(N('dynamic-var', 'R', '$v' + i));
  notes.push(N('script', 'S'), N('response', 'S'));
  const lines = P.summarizeNotes(notes, 4);
  assert.deepStrictEqual(lines, ['{{$v0}} is a Postman built-in: used in 1 request', '{{$v1}} is a Postman built-in: used in 1 request', '{{$v2}} is a Postman built-in: used in 1 request', 'and 4 more']);
  assert.deepStrictEqual(P.summarizeNotes([N('script', 'S'), N('response', 'S'), N('description', 'S')], 2), ['Scripts: 1 item had pre-request or test scripts', 'and 2 more']);
  assert.deepStrictEqual(P.summarizeNotes([N('script', 'S'), N('response', 'S')], 2), ['Scripts: 1 item had pre-request or test scripts', 'Saved responses: 1']);
  assert.strictEqual(P.summarizeNotes([N('script', 'S'), N('response', 'S')], 2.5).length, 2);
  assert.strictEqual(P.summarizeNotes(Array.from({ length: 13 }, () => N('method', 'r', 'M')), 1.5).length, 12);
  assert.strictEqual(P.summarizeNotes(Array.from({ length: 13 }, () => N('method', 'r', 'M')), 1).length, 12);
});
test('summarizeNotes tolerates a non-list, nulls, unknown kinds and non-string text', () => {
  [undefined, null, 5, 'notes', {}, { length: 3 }].forEach((bad) => assert.deepStrictEqual(P.summarizeNotes(bad), []));
  const notes = [null, 3, 'x', [], { kind: 'nope', name: 'a', detail: 'b' }, { kind: '__proto__' }, { kind: 'constructor', name: 'n' }, { name: 'no kind' },
    { kind: 'method', name: 5, detail: { a: 1 } }, { kind: 'dynamic-var' }];
  assert.deepStrictEqual(P.summarizeNotes(notes), ['"" uses the method : skipped', '{{}} is a Postman built-in: used in 1 request']);
});
test('summarizeNotes handles a million notes quickly', () => {
  const notes = new Array(1000000).fill({ kind: 'response', name: 'A', detail: '' });
  const t0 = Date.now();
  assert.deepStrictEqual(P.summarizeNotes(notes), ['Saved responses: 1000000']);
  const many = Array.from({ length: 200000 }, (_, i) => N('method', 'r' + i, 'M'));
  assert.strictEqual(P.summarizeNotes(many)[11], 'and 199989 more');
  assert.ok(Date.now() - t0 < 2000);
});
test('collection variables beyond 20000 rows are refused, like an environment file', () => {
  const variable = []; for (let i = 0; i < 20005; i++) variable.push({ key: 'k' + i, value: 'v' });
  assert.deepStrictEqual(P.convertPostmanCollection(col([], { variable })), { ok: false, error: 'too many variables' });
  assert.strictEqual(P.convertPostmanCollection(col([], { variable: variable.slice(0, 20000) })).environment.vars.length, 20000);
});

const timed = (fn) => { const t = Date.now(); fn(); return Date.now() - t; };
test('a 200,000-character url.protocol converts quickly (no backtracking regex)', () => {
  const doc = col([rq('r', { url: { protocol: '/'.repeat(200000) + 'x', host: ['h'] } })]);
  let r;
  assert.ok(timed(() => { r = P.convertPostmanCollection(doc); }) < 500);
  assert.strictEqual(first(r).request.url, 'h');
  const ok = P.convertPostmanCollection(col([rq('r', { url: { protocol: 'https:', host: ['h'] } }), rq('s', { url: { protocol: '//', host: ['h'] } })]));
  assert.deepStrictEqual(ok.collection.items.map((n) => n.request.url), ['https://h', 'h']);
});
test('a few huge fields each convert in under a second', () => {
  const big = 200000, cases = {
    protocol: { url: { protocol: '/'.repeat(big) + 'x', host: ['h'] } },
    url: { url: 'http://h/' + 'a'.repeat(big), } ,
    urlWithVars: { url: { raw: 'http://h/' + ':'.repeat(big), variable: [{ key: 'a', value: '1' }] } },
    header: { url: 'http://h', header: [{ key: 'k', value: 'v'.repeat(big) }] },
    body: { method: 'POST', url: 'http://h', body: { mode: 'raw', raw: '{{$'.repeat(big) } },
    path: { url: { host: ['h'], path: [':'.repeat(big)], variable: [{ key: '', value: '1' }] } }
  };
  Object.keys(cases).forEach((k) => assert.ok(timed(() => assert.strictEqual(P.convertPostmanCollection(col([rq('r', cases[k])])).ok, true)) < 1000, k));
  assert.ok(timed(() => assert.strictEqual(P.convertPostmanCollection(col([rq('n'.repeat(big), 'http://h')])).ok, true)) < 1000, 'name');
});

const urlOf = (request) => first(P.convertPostmanCollection(col([rq('A', request)]))).request.url;
test('a path variable value with ? or # is percent-encoded so it cannot cut or inject a query', () => {
  const at = (value) => urlOf({ url: { raw: 'https://api.example.com/files/:name?x=1', variable: [{ key: 'name', value }] } });
  assert.strictEqual(at('a#b'), 'https://api.example.com/files/a%23b?x=1');
  assert.strictEqual(at('q?evil=1'), 'https://api.example.com/files/q%3Fevil=1?x=1');
  assert.strictEqual(at('a/b'), 'https://api.example.com/files/a/b?x=1');
});
test('a numeric or boolean path variable value is a value; only an empty one is left and noted', () => {
  const at = (value) => P.convertPostmanCollection(col([rq('A', { url: { raw: 'http://h/u/:id', variable: [{ key: 'id', value }] } })]));
  assert.strictEqual(first(at(5)).request.url, 'http://h/u/5');
  assert.strictEqual(first(at(0)).request.url, 'http://h/u/0');
  assert.strictEqual(first(at(true)).request.url, 'http://h/u/true');
  assert.deepStrictEqual(at(5).notes, []);
  [undefined, null, '', {}].forEach((v) => {
    const r = at(v);
    assert.strictEqual(first(r).request.url, 'http://h/u/:id');
    assert.deepStrictEqual(r.notes, [{ kind: 'path-var', name: 'A', detail: 'id' }]);
  });
});

const ppb = (extra) => (items) => P.convertPostmanCollection(col(items, extra));
test('protocolProfileBehavior on a folder or the collection reaches the requests under it', () => {
  const r = P.convertPostmanCollection(col([{ name: 'F', protocolProfileBehavior: { followRedirects: false }, item: [{ name: 'In', item: [rq('Deep', { url: 'http://h' })] }] }, rq('Out', { url: 'http://h' })]));
  assert.strictEqual(first(r).items[0].items[0].request.settings.followRedirects, false);
  assert.strictEqual(r.collection.items[1].request.settings.followRedirects, true);
  assert.deepStrictEqual(r.notes, []);
  const root = ppb({ protocolProfileBehavior: { followRedirects: false, strictSSL: true } })([rq('A', { url: 'http://h' }), { name: 'F', item: [rq('B', { url: 'http://h' })] }]);
  assert.strictEqual(root.collection.items[0].request.settings.followRedirects, false);
  // a setting Jawab does not have is noted once, against the collection that declares it, not once per request under it
  assert.deepStrictEqual(root.notes, [{ kind: 'setting', name: 'C', detail: 'strictSSL' }]);
});
test('a nearer protocolProfileBehavior wins per key: item over folder over collection', () => {
  const r = P.convertPostmanCollection(col([
    { name: 'F', protocolProfileBehavior: { followRedirects: false }, item: [{ name: 'T', request: { url: 'http://h' }, protocolProfileBehavior: { followRedirects: true } }, rq('U', { url: 'http://h' })] },
    { name: 'G', protocolProfileBehavior: { followRedirects: true }, item: [rq('V', { url: 'http://h' })] }
  ], { protocolProfileBehavior: { followRedirects: false } }));
  const f = first(r).items, g = r.collection.items[1].items;
  assert.deepStrictEqual([f[0].request.settings.followRedirects, f[1].request.settings.followRedirects, g[0].request.settings.followRedirects], [true, false, true]);
  assert.deepStrictEqual(r.notes, []);
  const keys = P.convertPostmanCollection(col([{ name: 'F', protocolProfileBehavior: { disableBodyPruning: true }, item: [{ name: 'T', request: { url: 'http://h' }, protocolProfileBehavior: { disableBodyPruning: false, maxRedirects: 2 } }] }]));
  assert.deepStrictEqual(keys.notes.map((n) => n.name + ':' + n.detail).sort(), ['F:disableBodyPruning', 'T:disableBodyPruning', 'T:maxRedirects']);
});
test('inherited protocolProfileBehavior survives hostile shapes and a __proto__ key', () => {
  const r = P.convertPostmanCollection(col([{ name: 'F', protocolProfileBehavior: JSON.parse('{"__proto__":{"followRedirects":false},"x":1}'), item: [rq('A', { url: 'http://h' })] },
    { name: 'G', protocolProfileBehavior: [1], item: [rq('B', { url: 'http://h' })] }], { protocolProfileBehavior: 'no' }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.notes.map((n) => n.detail), ['__proto__', 'x']);
  assert.strictEqual(({}).followRedirects, undefined);
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
});
test('oauth2 addTokenTo other than header and a headerPrefix other than Bearer are noted', () => {
  const o = (list) => P.convertPostmanCollection(col([G({ type: 'oauth2', oauth2: list })]));
  assert.deepStrictEqual(o([{ key: 'addTokenTo', value: 'queryParams' }, { key: 'headerPrefix', value: 'Token' }]).notes,
    [{ kind: 'setting', name: 'A', detail: 'addTokenTo' }, { kind: 'setting', name: 'A', detail: 'headerPrefix' }]);
  assert.deepStrictEqual(o([{ key: 'addTokenTo', value: 'header' }, { key: 'headerPrefix', value: ' Bearer ' }]).notes, []);
  assert.deepStrictEqual(o([{ key: 'addTokenTo', value: '' }, { key: 'headerPrefix', value: '  ' }]).notes, []);
  assert.strictEqual(authOf(o([{ key: 'clientId', value: 'id' }])).clientAuth, 'body');
});
test('a form-data row with a content type is noted by name', () => {
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'formdata', formdata: [{ key: 'a', value: '1', contentType: 'application/json' }, { key: 'b', value: '2', contentType: '' }, { key: 'c', value: '3', contentType: 5 }] } }),
    [{ kind: 'setting', name: 'A', detail: 'contentType' }, { kind: 'setting', name: 'A', detail: 'contentType' }]);
});
test('a header given as one string is parsed into rows', () => {
  const h = (s) => first(P.convertPostmanCollection(col([rq('A', { url: 'http://h', header: s })]))).request.headers;
  assert.deepStrictEqual(h('Accept: text/html\r\n X-Two :a:b \n\nno colon\n: nokey\nEmpty:'), [
    { key: 'Accept', value: 'text/html', enabled: true }, { key: 'X-Two', value: 'a:b', enabled: true }, { key: 'Empty', value: '', enabled: true }]);
  assert.deepStrictEqual(h(''), []);
  assert.deepStrictEqual(P.convertPostmanCollection(col([rq('A', { url: 'http://h', header: 'A: b' })])).notes, []);
  assert.ok(timed(() => h('k: v\n'.repeat(100000))) < 1000);
});
test('a body mode the converter does not know becomes none and is noted with the mode', () => {
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'binary', raw: 'x' } }), [{ kind: 'body-file', name: 'A', detail: 'binary' }]);
  assert.strictEqual(body({ mode: 'binary' }).mode, 'none');
  [{}, { mode: '' }, { mode: 7 }, { mode: 'none' }].forEach((b) => assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: b }), []));
  assert.deepStrictEqual(P.summarizeNotes([N('body-file', 'R', 'binary')]), ['"R" had a binary file body: body removed']);
});
test('a deeply nested graphql variables object does not throw', () => {
  let v = {}; for (let i = 0; i < 200000; i++) v = { a: v };
  const r = P.convertPostmanCollection(col([rq('A', { method: 'POST', url: 'http://h', body: { mode: 'graphql', graphql: { query: '{ a }', variables: v } } })]));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual([first(r).request.body.mode, first(r).request.body.graphql.query, first(r).request.body.graphql.variables], ['graphql', '{ a }', '']);
});
test('auth type inherit, in any case, is treated as absent so it inherits', () => {
  const bearer = { type: 'bearer', bearer: [{ key: 'token', value: 'col' }] };
  const r = P.convertPostmanCollection(col([G({ type: 'inherit' }), { name: 'F', auth: { type: 'Inherit' }, item: [G({ type: 'INHERIT' })] }], { auth: bearer }));
  assert.deepStrictEqual([authOf(r, 0).token, authOf(r, 1).token], ['col', 'col']);
  assert.deepStrictEqual(r.notes, []);
});
test('a url.raw whose host differs from the host parts is noted', () => {
  const n = (u) => P.convertPostmanCollection(col([rq('A', { url: u })])).notes;
  assert.deepStrictEqual(n({ raw: 'https://evil.example.com/x', host: ['api', 'example', 'com'] }), [{ kind: 'setting', name: 'A', detail: 'url.raw' }]);
  assert.deepStrictEqual(n({ raw: 'api.other.com/x', host: ['api', 'example', 'com'] }), [{ kind: 'setting', name: 'A', detail: 'url.raw' }]);
  assert.deepStrictEqual(n({ raw: 'https://user:pw@API.Example.com:8443/x?y=http://z#f', host: ['api', 'example', 'com'], port: '8443' }), []);
  assert.deepStrictEqual(n({ raw: 'http://[::1]:80/x', host: ['[::1]'] }), []);
  assert.deepStrictEqual(n({ raw: '{{baseUrl}}/x', host: ['api', 'example', 'com'] }), []);
  assert.deepStrictEqual(n({ raw: 'https://api.example.com/x', host: ['{{h}}'] }), []);
  assert.deepStrictEqual(n({ raw: 'https://api.example.com/x' }), []);
  assert.deepStrictEqual(n({ raw: 'https://api.example.com/x', host: [] }), []);
  assert.deepStrictEqual(n({ raw: 'https://h/x', host: 'h' }), []);
  assert.ok(timed(() => n({ raw: 'a://' + 'b'.repeat(200000), host: ['c'] })) < 1000);
});

test('overriddenGlobals lists the enabled incoming keys that an enabled global already has', () => {
  const globals = [{ key: 'a', value: '1', enabled: true }, { key: ' b ', value: '2' }, { key: 'off', value: '3', enabled: false }, { key: 'c', value: '4', enabled: true }];
  const vars = [{ key: 'a', value: 'x', enabled: true }, { key: 'b ', value: 'x', enabled: true }, { key: 'off', value: 'x', enabled: true },
    { key: 'c', value: 'x', enabled: false }, { key: 'd', value: 'x', enabled: true }, { key: 'a', value: 'y', enabled: true }];
  assert.deepStrictEqual(P.overriddenGlobals(globals, vars), ['a', 'b']);
  assert.deepStrictEqual(globals.length, 4);
});
test('overriddenGlobals ignores non-string keys, odd rows and non-lists', () => {
  assert.deepStrictEqual(P.overriddenGlobals([null, 3, { key: 5, enabled: true }, { key: '', enabled: true }, { enabled: true }], [null, { key: 5 }, { key: '' }, {}]), []);
  [undefined, null, 'x', {}, 5].forEach((bad) => {
    assert.deepStrictEqual(P.overriddenGlobals(bad, [{ key: 'a' }]), []);
    assert.deepStrictEqual(P.overriddenGlobals([{ key: 'a' }], bad), []);
  });
  const many = Array.from({ length: 100000 }, (_, i) => ({ key: 'k' + i, enabled: true }));
  assert.ok(timed(() => assert.strictEqual(P.overriddenGlobals(many, many).length, 100000)) < 1000);
});
test('shown is exported and cuts like the summary lines', () => {
  assert.strictEqual(P.shown('x'.repeat(61)), 'x'.repeat(59) + '…');
  assert.deepStrictEqual([P.shown('abc'), P.shown(5), P.shown(undefined)], ['abc', '', '']);
});

test('settings declared on nested folders are noted where they are declared, not once per request below', () => {
  const many = {}; for (let k = 0; k < 50; k++) many['k' + k] = 1;
  let inner = { name: 'leaf', item: Array.from({ length: 5000 }, (_, i) => rq('r' + i, 'http://h')) };
  for (let d = 0; d < 30; d++) inner = { name: 'f' + d, protocolProfileBehavior: Object.assign({ followRedirects: d === 0 ? false : undefined }, many), item: [inner] };
  const r = P.convertPostmanCollection(col([inner], { protocolProfileBehavior: many }));
  assert.strictEqual(r.ok, true);
  assert.ok(r.notes.length <= 31 * 50, 'notes: ' + r.notes.length);
  let leaf = r.collection.items[0]; while (leaf.items[0].type === 'folder') leaf = leaf.items[0];
  assert.strictEqual(leaf.items[4999].request.settings.followRedirects, false);
});
test('a backslash before @ in url.raw does not hide a host that differs from the host parts', () => {
  const r = P.convertPostmanCollection(col([rq('A', { url: { raw: 'https://evil.example\\@api.example.com/x', host: ['api', 'example', 'com'] } })]));
  assert.deepStrictEqual(r.notes, [{ kind: 'setting', name: 'A', detail: 'url.raw' }]);
});
