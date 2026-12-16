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
    [{ key: 'n', value: 'v', enabled: true, type: 'text', path: '' }, { key: 'f', value: '', enabled: true, type: 'file', path: 'C:/a.png' }]);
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
