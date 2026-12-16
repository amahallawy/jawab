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
test('20,000 requests convert in linear time', () => {
  const big = col(Array.from({ length: 20000 }, (_, i) => rq('r' + i, { method: 'GET', url: 'http://h/' + i, header: [{ key: 'A', value: 'b' }] })));
  const t = Date.now(); assert.strictEqual(P.convertPostmanCollection(big).ok, true);
  assert.ok(Date.now() - t < 3000);
});
