/*
 * Collection tree operations (pure; mutate the passed `collections` array in place unless stated).
 * collections = [{id, name, items: [node]}]; node = {type:'folder', id, name, items} | {type:'request', id, name, request}.
 * A collection behaves as a root folder. UMD-lite.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  var FORMAT = 'apitester-collection', VERSION = 1;
  var MAX_DEPTH = 40, MAX_NODES = 20000, MAX_NAME = 200;
  // MAX_DEPTH counts item lists: a collection's own list is 1, and loading (sanitizeCollections) and importing (importDoc) take
  // nothing from a list past 40. A folder's list is one deeper than the list the folder is in, so a collection holds at most
  // 39 levels of folders, with requests in the deepest. Every operation that places a node keeps to that (issue 47): what
  // the app lets you build is what it still has after a restart.
  var MAX_FOLDER_LEVELS = MAX_DEPTH - 1;
  var TOO_DEEP = 'Folders can be nested ' + MAX_FOLDER_LEVELS + ' levels deep at most, and this would go deeper.';

  function newId(prefix) {
    var c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    var rnd = c && c.randomUUID ? c.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    return (prefix || 'n') + '_' + rnd;
  }
  function isContainer(n) { return !!n && Array.isArray(n.items); } // collection or folder
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  /** {node, list, index, collection, parent (container node, null for a collection)} for the collection/folder/request with this id, or null. */
  function findNode(collections, id) {
    for (var i = 0; i < collections.length; i++) {
      if (collections[i].id === id) return { node: collections[i], list: collections, index: i, collection: collections[i], parent: null };
      var r = findIn(collections[i].items, id, collections[i], collections[i]);
      if (r) return r;
    }
    return null;
  }
  function findIn(items, id, collection, parent) {
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === id) return { node: items[i], list: items, index: i, collection: collection, parent: parent };
      if (items[i].type === 'folder') { var r = findIn(items[i].items, id, collection, items[i]); if (r) return r; }
    }
    return null;
  }

  /** True when `id` is strictly inside the subtree of `ancestorId`. */
  function isDescendant(collections, ancestorId, id) {
    var a = findNode(collections, ancestorId);
    if (!a || !isContainer(a.node)) return false;
    return !!findIn(a.node.items, id, a.collection, a.node);
  }

  /** Folder levels a node takes up from the list it sits in: 0 for a request, 1 for a folder with no folder inside, and so on. */
  function folderLevels(node) {
    if (!node || node.type !== 'folder' || !Array.isArray(node.items)) return 0;
    return 1 + node.items.reduce(function (d, n) { return Math.max(d, folderLevels(n)); }, 0);
  }
  /** Folder levels above the items of the container with this id: 0 for a collection, 1 for a folder directly in one. -1 when there is none. */
  function levelOf(collections, id) {
    function walk(list, level) {
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (!n || n.type !== 'folder' || !Array.isArray(n.items)) continue;
        if (n.id === id) return level;
        var r = walk(n.items, level + 1);
        if (r >= 0) return r;
      }
      return -1;
    }
    for (var c = 0; c < collections.length; c++) {
      if (collections[c].id === id) return 0;
      var r = walk(collections[c].items || [], 1);
      if (r >= 0) return r;
    }
    return -1;
  }
  /**
   * Would this node, placed in the container parentId, nest folders deeper than MAX_FOLDER_LEVELS? insertNode and canMove
   * refuse when it would; callers ask here to say why (TOO_DEEP). A request never does; the top level (null) never does.
   */
  function tooDeep(collections, parentId, node) {
    if (parentId === null || parentId === undefined) return false;
    var level = levelOf(collections, parentId);
    return level >= 0 && level + folderLevels(node) > MAX_FOLDER_LEVELS;
  }

  /** Insert node into the container parentId (null = top-level collections list). Returns false if impossible, also when it would nest too deeply (tooDeep). */
  function insertNode(collections, parentId, node, index) {
    var list;
    if (parentId === null) {
      if (!isContainer(node) || node.type === 'folder') return false;
      list = collections;
    } else {
      var p = findNode(collections, parentId);
      if (!p || !isContainer(p.node) || !node || (node.type !== 'folder' && node.type !== 'request')) return false;
      if (tooDeep(collections, parentId, node)) return false;
      list = p.node.items;
    }
    var at = index === undefined || index === null || index > list.length ? list.length : Math.max(0, index);
    list.splice(at, 0, node);
    return true;
  }

  /** Remove and return the node with this id, or null. */
  function removeNode(collections, id) {
    var f = findNode(collections, id);
    if (!f) return null;
    f.list.splice(f.index, 1);
    return f.node;
  }

  /** Can node `id` be moved to parentId (null = top level) at all? Not into itself, and not where it would nest too deeply (tooDeep). */
  function canMove(collections, id, parentId) {
    var f = findNode(collections, id);
    if (!f) return false;
    var isCollection = f.list === collections;
    if (isCollection) return parentId === null;
    if (parentId === null || parentId === id) return false;
    var p = findNode(collections, parentId);
    if (!p || !isContainer(p.node)) return false;
    return !isDescendant(collections, id, parentId) && !tooDeep(collections, parentId, f.node);
  }

  /** Move node to (parentId, index). index is relative to the target list BEFORE removal. Returns success. */
  function moveNode(collections, id, parentId, index) {
    if (!canMove(collections, id, parentId)) return false;
    var f = findNode(collections, id);
    var target = parentId === null ? collections : findNode(collections, parentId).node.items;
    var at = index === undefined || index === null || index > target.length ? target.length : Math.max(0, index);
    if (target === f.list && f.index < at) at--;
    f.list.splice(f.index, 1);
    target.splice(at, 0, f.node);
    return true;
  }

  /** Deep copy with every id regenerated (collection, folders and requests). */
  function cloneWithNewIds(node) {
    var c = clone(node);
    (function walk(n) {
      n.id = newId(n.type === 'folder' ? 'f' : n.type === 'request' ? 'r' : 'c');
      if (Array.isArray(n.items)) n.items.forEach(walk);
    })(c);
    return c;
  }

  /** Insert a renamed deep copy right after the original; returns the copy or null. suffix is added to the name. */
  function duplicateNode(collections, id, suffix) {
    var f = findNode(collections, id);
    if (!f) return null;
    var c = cloneWithNewIds(f.node);
    c.name = f.node.name + (suffix === undefined ? ' copy' : suffix);
    f.list.splice(f.index + 1, 0, c);
    return c;
  }

  function countRequests(node) {
    if (node.type === 'request') return 1;
    return (node.items || []).reduce(function (n, x) { return n + countRequests(x); }, 0);
  }

  /* ---- search ---- */
  function nodeMatches(n, q) {
    var hay = [n.name];
    if (n.type === 'request' && n.request) hay.push(n.request.method, n.request.url);
    return hay.some(function (s) { return String(s || '').toLowerCase().indexOf(q) >= 0; });
  }
  /** New (shallow-pruned) item list containing only matches; a matching folder keeps its whole subtree. */
  function filterItems(items, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return items;
    var out = [];
    items.forEach(function (n) {
      if (n.type === 'request') { if (nodeMatches(n, q)) out.push(n); return; }
      if (nodeMatches(n, q)) { out.push(n); return; }
      var kids = filterItems(n.items, q);
      if (kids.length) out.push({ type: 'folder', id: n.id, name: n.name, items: kids });
    });
    return out;
  }

  /**
   * A request created / changed through the MCP server is marked: modifiedBy 'mcp', modifiedAt, and the target
   * its URL / OAuth2 token URL had before the first unreviewed MCP edit, as scheme://host:port, resolved (older marks: host[:port]; null for a new
   * request). The app shows a banner and asks for a confirm click before sending to a different scheme / host / port; saving the request in the app clears the marks.
   */
  function withMcpMarks(dst, src) {
    if (src.modifiedBy !== 'mcp') return dst;
    dst.modifiedBy = 'mcp';
    if (typeof src.modifiedAt === 'number') dst.modifiedAt = src.modifiedAt;
    dst.previousHost = typeof src.previousHost === 'string' ? src.previousHost : null;
    dst.previousTokenHost = typeof src.previousTokenHost === 'string' ? src.previousTokenHost : null;
    return dst;
  }
  function clearMcpMarks(node) { delete node.modifiedBy; delete node.modifiedAt; delete node.previousHost; delete node.previousTokenHost; return node; }

  /** Lenient repair of a persisted collections array: drops malformed nodes, keeps ids/names as stored. */
  function sanitizeCollections(arr) {
    var seen = Object.create(null); // no prototype: an id such as "constructor" or "__proto__" is a key like any other (issue 49)
    function ok(n) { return n && typeof n === 'object' && typeof n.id === 'string' && typeof n.name === 'string' && !seen[n.id] && (seen[n.id] = true); }
    function items(list, depth) {
      if (!Array.isArray(list) || depth > MAX_DEPTH) return [];
      var out = [];
      list.forEach(function (n) {
        if (!ok(n)) return;
        if (n.type === 'folder') out.push({ type: 'folder', id: n.id, name: n.name, items: items(n.items, depth + 1) });
        else if (n.type === 'request' && n.request && typeof n.request === 'object') out.push(withMcpMarks({ type: 'request', id: n.id, name: n.name, request: n.request }, n));
      });
      return out;
    }
    return (Array.isArray(arr) ? arr : []).filter(ok).map(function (c) { return { id: c.id, name: c.name, items: items(c.items, 1) }; });
  }

  /* ---- export / import ---- */
  function exportDoc(collection) { return { format: FORMAT, version: VERSION, collection: clone(collection) }; }

  /**
   * Strict validation + rebuild with fresh ids and normalised requests. Only known fields survive.
   * Returns {ok:true, collection} or {ok:false, error}. Nothing is mutated.
   */
  function importDoc(doc) {
    var R = lib('request'), count = 0;
    function bad(msg) { var e = new Error(msg); e.isImport = true; throw e; }
    function name(v, where) {
      if (typeof v !== 'string' || !v.trim()) bad(where + ' needs a non-empty name');
      if (v.length > MAX_NAME) bad(where + ' name is too long');
      return v;
    }
    function items(arr, depth, where) {
      if (!Array.isArray(arr)) bad(where + ' items must be a list');
      if (depth > MAX_DEPTH) bad('folders are nested too deeply');
      return arr.map(function (n) {
        if (++count > MAX_NODES) bad('too many items');
        if (!n || typeof n !== 'object' || Array.isArray(n)) bad('an item is not an object');
        if (n.type === 'folder') return { type: 'folder', id: newId('f'), name: name(n.name, 'folder'), items: items(n.items, depth + 1, 'folder "' + n.name + '"') };
        if (n.type === 'request') {
          var req = n.request;
          if (!req || typeof req !== 'object' || Array.isArray(req)) bad('request "' + n.name + '" has no request data');
          if (typeof req.url !== 'string') bad('request "' + n.name + '" has no URL string');
          if (R.METHODS.indexOf(req.method) < 0) bad('request "' + n.name + '" has an unsupported method');
          return { type: 'request', id: newId('r'), name: name(n.name, 'request'), request: R.normalizeRequest(clone(req)) };
        }
        return bad('unknown item type "' + String(n.type).slice(0, 30) + '"');
      });
    }
    try {
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) bad('not a collection file');
      if (doc.format !== FORMAT) bad('not a Jawab collection (format mismatch)');
      if (doc.version !== VERSION) bad('unsupported version ' + String(doc.version).slice(0, 20));
      var c = doc.collection;
      if (!c || typeof c !== 'object' || Array.isArray(c)) bad('collection is missing');
      return { ok: true, collection: { id: newId('c'), name: name(c.name, 'collection'), items: items(c.items, 1, 'collection') } };
    } catch (e) {
      if (e.isImport) return { ok: false, error: e.message };
      throw e;
    }
  }

  return {
    FORMAT: FORMAT, VERSION: VERSION, MAX_DEPTH: MAX_DEPTH, MAX_NODES: MAX_NODES, MAX_NAME: MAX_NAME, MAX_FOLDER_LEVELS: MAX_FOLDER_LEVELS, TOO_DEEP: TOO_DEEP, tooDeep: tooDeep, newId: newId, findNode: findNode, isDescendant: isDescendant, isContainer: isContainer,
    insertNode: insertNode, removeNode: removeNode, canMove: canMove, moveNode: moveNode,
    cloneWithNewIds: cloneWithNewIds, duplicateNode: duplicateNode, countRequests: countRequests,
    filterItems: filterItems, sanitizeCollections: sanitizeCollections, clearMcpMarks: clearMcpMarks, exportDoc: exportDoc, importDoc: importDoc
  };
});
