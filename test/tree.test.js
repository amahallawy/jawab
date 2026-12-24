const test = require('node:test');
const assert = require('node:assert');
const T = require('../lib/tree');
const R = require('../lib/request');

const req = (method, url) => R.normalizeRequest({ method, url });
function sample() {
  return [
    { id: 'c1', name: 'Col 1', items: [
      { type: 'request', id: 'r1', name: 'Get users', request: req('GET', 'http://h/users') },
      { type: 'folder', id: 'f1', name: 'Admin', items: [
        { type: 'request', id: 'r2', name: 'Del user', request: req('DELETE', 'http://h/users/1') },
        { type: 'folder', id: 'f2', name: 'Deep', items: [] }
      ] }
    ] },
    { id: 'c2', name: 'Col 2', items: [] }
  ];
}
const ids = (n, out = []) => { out.push(n.id); (n.items || []).forEach((x) => ids(x, out)); return out; };

test('findNode returns parent and position', () => {
  const c = sample();
  const f = T.findNode(c, 'r2');
  assert.strictEqual(f.parent.id, 'f1'); assert.strictEqual(f.index, 0); assert.strictEqual(f.collection.id, 'c1');
  assert.strictEqual(T.findNode(c, 'c2').parent, null);
  assert.strictEqual(T.findNode(c, 'zzz'), null);
});

test('insert: into folder at index, rejects bad parents, collections only top level', () => {
  const c = sample();
  assert.ok(T.insertNode(c, 'f1', { type: 'request', id: 'n', name: 'n', request: req('GET', 'u') }, 0));
  assert.deepStrictEqual(T.findNode(c, 'f1').node.items.map((x) => x.id), ['n', 'r2', 'f2']);
  assert.ok(!T.insertNode(c, 'r1', { type: 'folder', id: 'x', name: 'x', items: [] })); // request is not a container
  assert.ok(!T.insertNode(c, 'nope', { type: 'folder', id: 'x', name: 'x', items: [] }));
  assert.ok(!T.insertNode(c, null, { type: 'folder', id: 'x', name: 'x', items: [] })); // folder at top level
  assert.ok(T.insertNode(c, null, { id: 'c3', name: 'Col 3', items: [] }));
  assert.strictEqual(c.length, 3);
});

test('duplicate: the copy takes the suffix given, else " copy"', () => {
  assert.strictEqual(T.duplicateNode(sample(), 'f1', ' (نسخة)').name, 'Admin (نسخة)');
  assert.strictEqual(T.duplicateNode(sample(), 'f1').name, 'Admin copy');
});

test('remove', () => {
  const c = sample();
  assert.strictEqual(T.removeNode(c, 'f1').id, 'f1');
  assert.strictEqual(T.findNode(c, 'r2'), null); // subtree gone with it
  assert.strictEqual(T.removeNode(c, 'f1'), null);
  assert.strictEqual(T.removeNode(c, 'c2').id, 'c2');
  assert.strictEqual(c.length, 1);
});

test('isDescendant is strict and works through nesting', () => {
  const c = sample();
  assert.ok(T.isDescendant(c, 'c1', 'f2'));
  assert.ok(T.isDescendant(c, 'f1', 'f2'));
  assert.ok(!T.isDescendant(c, 'f2', 'f1'));
  assert.ok(!T.isDescendant(c, 'f1', 'f1'));
  assert.ok(!T.isDescendant(c, 'r1', 'f1'));
  assert.ok(!T.isDescendant(c, 'c2', 'r1'));
});

test('move: between folders, reorder with index adjustment, across collections', () => {
  const c = sample();
  assert.ok(T.moveNode(c, 'r1', 'f2', undefined));
  assert.deepStrictEqual(T.findNode(c, 'f2').node.items.map((x) => x.id), ['r1']);
  assert.deepStrictEqual(c[0].items.map((x) => x.id), ['f1']);
  // reorder inside one list: move r2 after f2 (index 2 measured before removal)
  assert.ok(T.moveNode(c, 'r2', 'f1', 2));
  assert.deepStrictEqual(T.findNode(c, 'f1').node.items.map((x) => x.id), ['f2', 'r2']);
  assert.ok(T.moveNode(c, 'f1', 'c2', 0));
  assert.deepStrictEqual(c[1].items.map((x) => x.id), ['f1']);
  assert.strictEqual(T.findNode(c, 'r1').collection.id, 'c2');
  // reorder collections
  assert.ok(T.moveNode(c, 'c2', null, 0));
  assert.deepStrictEqual(c.map((x) => x.id), ['c2', 'c1']);
});

test('move refuses: folder into itself / own descendant, request as target, bad top level', () => {
  const c = sample();
  const before = JSON.stringify(c);
  assert.ok(!T.moveNode(c, 'f1', 'f1'));
  assert.ok(!T.moveNode(c, 'f1', 'f2'));
  assert.ok(!T.moveNode(c, 'c1', 'f2'));
  assert.ok(!T.moveNode(c, 'r2', 'r1'));
  assert.ok(!T.moveNode(c, 'r2', null));
  assert.ok(!T.moveNode(c, 'c1', 'c2'));
  assert.ok(!T.moveNode(c, 'nope', 'c2'));
  assert.ok(!T.moveNode(c, 'r1', 'nope'));
  assert.strictEqual(JSON.stringify(c), before); // refusals never mutate
});

test('duplicate regenerates every id deeply and inserts after the original', () => {
  const c = sample();
  const copy = T.duplicateNode(c, 'f1');
  assert.strictEqual(copy.name, 'Admin copy');
  assert.deepStrictEqual(c[0].items.map((x) => x.id), ['r1', 'f1', copy.id]);
  const orig = ids(T.findNode(c, 'f1').node), dup = ids(copy);
  assert.strictEqual(dup.length, orig.length);
  assert.ok(dup.every((i) => !orig.includes(i)));
  assert.strictEqual(new Set(dup).size, dup.length);
  copy.items[0].request.url = 'changed'; // deep copy, not shared
  assert.strictEqual(T.findNode(c, 'r2').node.request.url, 'http://h/users/1');
  const col = T.duplicateNode(c, 'c1');
  assert.strictEqual(c.length, 3); assert.strictEqual(c[1].id, col.id);
  assert.ok(ids(col).every((i) => !ids(c[0]).includes(i)));
});

test('filterItems matches name, URL and method; keeps folder context', () => {
  const c = sample();
  assert.deepStrictEqual(ids({ id: 'x', items: T.filterItems(c[0].items, 'users/1') }), ['x', 'f1', 'r2']);
  assert.deepStrictEqual(ids({ id: 'x', items: T.filterItems(c[0].items, 'delete') }), ['x', 'f1', 'r2']);
  assert.deepStrictEqual(ids({ id: 'x', items: T.filterItems(c[0].items, 'admin') }), ['x', 'f1', 'r2', 'f2']); // folder match keeps subtree
  assert.deepStrictEqual(T.filterItems(c[0].items, 'zzz'), []);
  assert.strictEqual(T.filterItems(c[0].items, '  '), c[0].items);
});

test('export -> import round-trip regenerates ids and normalises requests', () => {
  const c = sample();
  const doc = T.exportDoc(c[0]);
  assert.deepStrictEqual([doc.format, doc.version], ['apitester-collection', 1]);
  const r = T.importDoc(JSON.parse(JSON.stringify(doc)));
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.collection.name, 'Col 1');
  const a = ids(c[0]), b = ids(r.collection);
  assert.strictEqual(b.length, a.length);
  assert.ok(b.every((i) => !a.includes(i)));
  assert.strictEqual(r.collection.items[1].items[0].request.method, 'DELETE');
  // a partial request is filled up to a full model
  const partial = { format: 'apitester-collection', version: 1, collection: { name: 'P', items: [{ type: 'request', name: 'x', request: { method: 'POST', url: 'http://a' } }] } };
  const p = T.importDoc(partial);
  assert.ok(p.ok); assert.deepStrictEqual(Object.keys(p.collection.items[0].request).sort(), Object.keys(R.defaultRequest()).sort());
});

test('invalid imports are rejected with a readable error', () => {
  const good = () => ({ format: 'apitester-collection', version: 1, collection: { name: 'C', items: [{ type: 'request', name: 'r', request: { method: 'GET', url: 'http://a' } }] } });
  const bad = (mutate, re) => {
    const d = good(); mutate(d);
    const r = T.importDoc(d);
    assert.strictEqual(r.ok, false); assert.match(r.error, re);
  };
  for (const v of [null, 'x', 5, [], undefined]) assert.strictEqual(T.importDoc(v).ok, false);
  bad((d) => { d.format = 'postman'; }, /format/);
  bad((d) => { d.version = 2; }, /version/);
  bad((d) => { delete d.collection; }, /collection/);
  bad((d) => { d.collection.name = '  '; }, /name/);
  bad((d) => { d.collection.items = 'nope'; }, /list/);
  bad((d) => { d.collection.items[0].type = 'script'; }, /unknown item type/);
  bad((d) => { d.collection.items[0].request.method = 'TRACE'; }, /method/);
  bad((d) => { d.collection.items[0].request.url = 5; }, /URL/);
  bad((d) => { delete d.collection.items[0].request; }, /request data/);
  bad((d) => { d.collection.items[0].name = ''; }, /name/);
  bad((d) => { d.collection.items.push({ type: 'folder', name: 'f', items: [{ type: 'folder', name: 'g', items: [null] }] }); }, /not an object/);
  // too deep
  bad((d) => { let n = d.collection; for (let i = 0; i < 60; i++) { const f = { type: 'folder', name: 'f', items: [] }; n.items.push(f); n = f; } }, /deeply/);
});

test('sanitizeCollections drops malformed nodes and duplicate ids', () => {
  const out = T.sanitizeCollections([
    { id: 'c', name: 'C', items: [{ type: 'request', id: 'r', name: 'r', request: {} }, { type: 'request', id: 'r', name: 'dup', request: {} }, { type: 'weird', id: 'w', name: 'w' }, null, { type: 'folder', id: 'f', name: 'f' }] },
    { id: 5 }, 'x'
  ]);
  assert.deepStrictEqual(out, [{ id: 'c', name: 'C', items: [{ type: 'request', id: 'r', name: 'r', request: {} }, { type: 'folder', id: 'f', name: 'f', items: [] }] }]);
  assert.deepStrictEqual(T.sanitizeCollections(undefined), []);
});

test('F7 MCP marks (modifiedBy / modifiedAt / previousHost) survive sanitizeCollections and duplication; clearMcpMarks removes them; other nodes get none', () => {
  const T = require('../lib/tree');
  const cols = T.sanitizeCollections([{ id: 'c1', name: 'C', items: [
    { type: 'request', id: 'r1', name: 'a', request: { url: 'u' }, modifiedBy: 'mcp', modifiedAt: 5, previousHost: 'h:1', previousTokenHost: 7, junk: 1 },
    { type: 'request', id: 'r2', name: 'b', request: { url: 'u' }, modifiedBy: 'someone', previousHost: 'x' }] }]);
  const [a, b] = cols[0].items;
  assert.deepStrictEqual({ by: a.modifiedBy, at: a.modifiedAt, ph: a.previousHost, pt: a.previousTokenHost, junk: a.junk }, { by: 'mcp', at: 5, ph: 'h:1', pt: null, junk: undefined });
  assert.strictEqual(b.modifiedBy, undefined); assert.strictEqual(b.previousHost, undefined);
  const copy = T.duplicateNode(cols, 'r1');
  assert.strictEqual(copy.modifiedBy, 'mcp', 'a duplicate of an unreviewed request is still unreviewed');
  T.clearMcpMarks(a);
  assert.deepStrictEqual(Object.keys(a).sort(), ['id', 'name', 'request', 'type']);
});

/* ---------------------------------------------------------- issue 47: the nesting limit */
// A collection with `n` folders nested inside each other (ids p1..pn with the prefix) and one request in the deepest.
function chain(n, prefix = 'p') {
  const col = { id: prefix + 'col', name: 'Chain ' + prefix, items: [] };
  let cur = col;
  for (let i = 1; i <= n; i++) { const f = { type: 'folder', id: prefix + i, name: 'F' + i, items: [] }; cur.items.push(f); cur = f; }
  cur.items.push({ type: 'request', id: prefix + 'req', name: 'Bottom', request: req('GET', 'http://h/bottom') });
  return col;
}
const folderLevels = (n) => (n.items || []).reduce((d, x) => Math.max(d, x.type === 'folder' ? 1 + folderLevels(x) : 0), 0);

test('issue 47: a tree at exactly the limit survives load, export and import', () => {
  assert.strictEqual(T.MAX_FOLDER_LEVELS, 39);
  const c = [chain(T.MAX_FOLDER_LEVELS)];
  const loaded = T.sanitizeCollections(JSON.parse(JSON.stringify(c)));
  assert.deepStrictEqual(loaded, c, 'nothing is dropped when collections load');
  const imp = T.importDoc(JSON.parse(JSON.stringify(T.exportDoc(loaded[0]))));
  assert.strictEqual(imp.ok, true, imp.error);
  assert.strictEqual(folderLevels(imp.collection), 39); assert.strictEqual(T.countRequests(imp.collection), 1);
});

test('issue 47: nothing can be put deeper than the limit', () => {
  const c = [chain(39)];
  const before = JSON.stringify(c);
  const folder = () => ({ type: 'folder', id: T.newId('f'), name: 'One more', items: [] });
  assert.strictEqual(T.tooDeep(c, 'p39', folder()), true);
  assert.strictEqual(T.insertNode(c, 'p39', folder()), false, 'a 40th folder level is refused');
  assert.strictEqual(T.insertNode(c, 'p38', { type: 'folder', id: 'x', name: 'X', items: [folder()] }), false, 'so is a folder that holds one, a level higher');
  assert.strictEqual(JSON.stringify(c), before);
  assert.strictEqual(T.tooDeep(c, 'p39', { type: 'request', id: 'r', name: 'R', request: req('GET', 'http://h/') }), false);
  assert.strictEqual(T.insertNode(c, 'p39', { type: 'request', id: 'r', name: 'R', request: req('GET', 'http://h/') }), true, 'a request still fits in the deepest folder');
  assert.strictEqual(T.insertNode(c, 'p38', folder()), true, 'and a folder one level higher');
  assert.deepStrictEqual(T.sanitizeCollections(JSON.parse(JSON.stringify(c))), c);
  assert.match(T.TOO_DEEP, /39/);
});

test('issue 47: a move that would nest too deeply is refused, so nothing disappears at the next load', () => {
  // the steps of the issue: 25 nested folders, duplicate the top one, move the copy into the deepest
  const c = [chain(25)];
  const copy = T.duplicateNode(c, 'p1');
  assert.strictEqual(T.countRequests(c[0]), 2);
  const before = JSON.stringify(c);
  assert.strictEqual(T.canMove(c, copy.id, 'p25'), false);
  assert.strictEqual(T.tooDeep(c, 'p25', copy), true);
  assert.strictEqual(T.moveNode(c, copy.id, 'p25'), false);
  assert.strictEqual(JSON.stringify(c), before, 'a refused move changes nothing');
  assert.strictEqual(T.countRequests(T.sanitizeCollections(JSON.parse(before))[0]), 2, 'both requests are still there after a load');
  // the copy is 25 levels high: it fits under 14 levels (14 + 25 = 39) and not under 15
  assert.strictEqual(T.canMove(c, copy.id, 'p15'), false);
  assert.strictEqual(T.canMove(c, copy.id, 'p14'), true);
  assert.strictEqual(T.moveNode(c, copy.id, 'p14'), true);
  const after = T.sanitizeCollections(JSON.parse(JSON.stringify(c)));
  assert.deepStrictEqual(after, c); assert.strictEqual(T.countRequests(after[0]), 2); assert.strictEqual(folderLevels(after[0]), 39);
  const imp = T.importDoc(JSON.parse(JSON.stringify(T.exportDoc(c[0]))));
  assert.strictEqual(imp.ok, true, imp.error);
});

test('issue 47: moves that do not go deeper stay possible, also inside a tree at the limit', () => {
  const c = [chain(39), chain(3, 'q')];
  assert.strictEqual(T.moveNode(c, 'preq', 'p10'), true, 'a request moves anywhere');
  assert.strictEqual(T.moveNode(c, 'p39', 'p38', 0), true, 'reordering inside the same folder');
  assert.strictEqual(T.moveNode(c, 'p30', 'p10'), true, 'moving up');
  assert.strictEqual(T.moveNode(c, 'q1', 'qcol', 0), true);
  assert.strictEqual(T.canMove(c, 'qcol', null), true, 'collections reorder at the top level whatever they hold');
  assert.strictEqual(T.tooDeep(c, null, c[0]), false);
});

test('issue 49: a collection, folder or request whose id is an Object.prototype name is kept on load', () => {
  const names = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'];
  const raw = names.map((id) => ({ id, name: 'C ' + id, items: [
    { type: 'folder', id: id + '2', name: 'F', items: [] },
    { type: 'request', id: 'r-' + id, name: 'R', request: req('GET', 'http://h/') }
  ] }));
  raw[0].items.push({ type: 'request', id: 'isPrototypeOf', name: 'Odd id', request: req('GET', 'http://h/') });
  const out = T.sanitizeCollections(JSON.parse(JSON.stringify(raw)));
  assert.deepStrictEqual(out.map((c) => c.id), names);
  assert.deepStrictEqual(out[0].items.map((n) => n.id), ['constructor2', 'r-constructor', 'isPrototypeOf']);
  // a repeated id is still dropped, also when it is one of these names
  const twice = T.sanitizeCollections([{ id: 'constructor', name: 'A', items: [] }, { id: 'constructor', name: 'B', items: [] }]);
  assert.deepStrictEqual(twice.map((c) => c.name), ['A']);
});
