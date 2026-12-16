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
