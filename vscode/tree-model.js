/* global module -- loaded with require() by extension.js and by the tests */
/*
 * The Collections view's data: the collections document (as stored in collections.json) turned into plain tree nodes.
 * No vscode module here, so it runs under plain Node in the tests.
 */
'use strict';

const MAX_DEPTH = 40; // same bound as lib/tree.js: a document nested deeper than this is not shown further down

function text(v, fallback) { return typeof v === 'string' && v.trim() ? v : fallback; }

function requestNode(n) {
  const r = n.request && typeof n.request === 'object' ? n.request : {};
  const method = text(r.method, 'GET').toUpperCase().slice(0, 10);
  return { kind: 'request', id: n.id, label: text(n.name, text(r.url, 'Untitled request')), method, url: text(r.url, ''), children: [] };
}

function itemNodes(items, depth) {
  if (!Array.isArray(items) || depth > MAX_DEPTH) return [];
  const out = [];
  for (const n of items) {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string') continue; // a node without an id cannot be opened: leave it out
    if (n.type === 'folder') out.push({ kind: 'folder', id: n.id, label: text(n.name, 'Untitled folder'), children: itemNodes(n.items, depth + 1) });
    else if (n.type === 'request') out.push(requestNode(n));
  }
  return out;
}

/** @param {object|null} doc  the collections document: { collections: [{ id, name, items }] }, or null when there is no file yet */
function toTree(doc) {
  const list = doc && Array.isArray(doc.collections) ? doc.collections : [];
  return list
    .filter((c) => c && typeof c === 'object' && typeof c.id === 'string')
    .map((c) => ({ kind: 'collection', id: c.id, label: text(c.name, 'Untitled collection'), children: itemNodes(c.items, 1) }));
}

/** How many requests sit under a node, at any depth (shown next to a collection or folder). */
function countRequests(node) {
  if (node.kind === 'request') return 1;
  return node.children.reduce((sum, c) => sum + countRequests(c), 0);
}

module.exports = { toTree, countRequests };
