'use strict';
// vscode/tree-model.js: the collections document turned into the Collections view's nodes.
const test = require('node:test');
const assert = require('node:assert');
const { toTree, countRequests } = require('../vscode/tree-model');

const req = (id, name, method, url) => ({ type: 'request', id, name, request: { method, url } });

test('collections, folders and requests keep their order, names and ids', () => {
  const tree = toTree({ collections: [
    { id: 'c1', name: 'Shop', items: [req('r1', 'List', 'get', 'https://x/items'), { type: 'folder', id: 'f1', name: 'Admin', items: [req('r2', 'Delete', 'DELETE', 'https://x/items/1')] }] },
    { id: 'c2', name: 'Empty', items: [] },
  ] });
  assert.deepStrictEqual(tree.map((c) => [c.kind, c.id, c.label]), [['collection', 'c1', 'Shop'], ['collection', 'c2', 'Empty']]);
  const [list, admin] = tree[0].children;
  assert.deepStrictEqual(list, { kind: 'request', id: 'r1', label: 'List', method: 'GET', url: 'https://x/items', children: [] });
  assert.strictEqual(admin.kind, 'folder');
  assert.deepStrictEqual(admin.children.map((n) => [n.id, n.method]), [['r2', 'DELETE']]);
  assert.strictEqual(countRequests(tree[0]), 2);
  assert.strictEqual(countRequests(admin), 1);
  assert.strictEqual(countRequests(tree[1]), 0);
});

test('a missing or malformed document gives an empty tree, and broken nodes are left out', () => {
  for (const doc of [null, undefined, {}, { collections: 'nope' }, []]) assert.deepStrictEqual(toTree(doc), []);
  const tree = toTree({ collections: [null, { name: 'no id' }, { id: 'c', items: [null, 'x', { type: 'request', name: 'no id' }, { type: 'mystery', id: 'm' }, { type: 'request', id: 'r', request: null }, { type: 'folder', id: 'f', items: 'nope' }] }] });
  assert.strictEqual(tree.length, 1);
  assert.strictEqual(tree[0].label, 'Untitled collection');
  assert.deepStrictEqual(tree[0].children.map((n) => [n.kind, n.id, n.label]), [['request', 'r', 'Untitled request'], ['folder', 'f', 'Untitled folder']]);
  assert.strictEqual(tree[0].children[0].method, 'GET');
  assert.deepStrictEqual(tree[0].children[1].children, []);
});

test('a request with no name falls back to its URL, and nesting stops at the depth limit', () => {
  assert.strictEqual(toTree({ collections: [{ id: 'c', name: 'C', items: [{ type: 'request', id: 'r', name: '  ', request: { method: 'POST', url: 'https://x/y' } }] }] })[0].children[0].label, 'https://x/y');
  let node = { type: 'folder', id: 'deep', name: 'deep', items: [req('bottom', 'Bottom', 'GET', 'https://x')] };
  for (let i = 0; i < 60; i++) node = { type: 'folder', id: 'f' + i, name: 'f' + i, items: [node] };
  let n = toTree({ collections: [{ id: 'c', name: 'C', items: [node] }] })[0];
  let depth = 0;
  while (n.children.length) { n = n.children[0]; depth++; }
  assert.ok(depth <= 41, 'depth ' + depth);
  assert.notStrictEqual(n.id, 'bottom', 'nodes below the limit are not listed');
});
