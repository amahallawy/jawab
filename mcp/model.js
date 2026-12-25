'use strict';
/* Agent input -> app request model, and collection lookup by id / "Collection/Folder/Request" path. Pure. */
const R = require('../lib/request');
const U = require('../lib/urlparams');
const T = require('../lib/tree');

class ToolError extends Error {
  constructor(message) { super(message); this.name = 'ToolError'; }
}

const str = (v) => (v === undefined || v === null ? '' : String(v));

/** [{key,value,enabled,...}] or a {name: value} map -> row array. typed keeps type/path (form-data). */
function rowsFrom(v, typed) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    return v.filter((r) => r && typeof r === 'object').map((r) => {
      const o = { key: str(r.key), value: str(r.value), enabled: r.enabled !== false };
      if (typed) { o.type = r.type === 'file' ? 'file' : 'text'; o.path = str(r.path); }
      return o;
    });
  }
  if (typeof v === 'object') return Object.keys(v).map((k) => ({ key: k, value: typeof v[k] === 'string' ? v[k] : JSON.stringify(v[k]), enabled: true, ...(typed ? { type: 'text', path: '' } : {}) }));
  throw new ToolError('Expected a list of {key, value} rows or an object of name: value pairs');
}

function extractRows(v) {
  return (Array.isArray(v) ? v : []).filter((r) => r && typeof r === 'object').map((r) => ({
    enabled: r.enabled !== false, variable: str(r.variable), source: str(r.source) || 'json', expr: str(r.expr), scope: r.scope === 'globals' ? 'globals' : 'environment',
  }));
}

function bodyFrom(b) {
  if (b === undefined || b === null) return undefined;
  if (typeof b === 'string') { let t = 'text'; try { JSON.parse(b); t = 'json'; } catch { /* plain text */ } return { mode: 'raw', rawType: t, raw: b }; }
  if (typeof b !== 'object') throw new ToolError('body must be an object (or a string for a raw body)');
  const out = {};
  if (b.json !== undefined) { out.raw = JSON.stringify(b.json); out.rawType = 'json'; out.mode = 'raw'; }
  if (b.raw !== undefined && b.json === undefined) out.raw = typeof b.raw === 'string' ? b.raw : JSON.stringify(b.raw);
  if (b.rawType) out.rawType = b.rawType;
  if (b.urlencoded !== undefined) out.urlencoded = rowsFrom(b.urlencoded);
  if (b.formdata !== undefined) out.formdata = rowsFrom(b.formdata, true);
  if (b.graphql !== undefined && b.graphql !== null) {
    const g = b.graphql;
    out.graphql = { query: str(g.query), variables: g.variables === undefined || g.variables === null ? '' : typeof g.variables === 'string' ? g.variables : JSON.stringify(g.variables), operationName: str(g.operationName) };
  }
  if (b.mode) out.mode = b.mode;
  else if (!out.mode) out.mode = out.graphql ? 'graphql' : out.formdata && out.formdata.length ? 'formdata' : out.urlencoded && out.urlencoded.length ? 'urlencoded' : out.raw !== undefined ? 'raw' : 'none';
  return out;
}

/** Partial agent input (friendly shapes) -> complete, normalised request model with the URL and params table in sync, like the app's editor. */
function requestFromInput(input) {
  const i = input && typeof input === 'object' ? input : {};
  const partial = {};
  if (i.method !== undefined) partial.method = str(i.method).toUpperCase();
  if (i.url !== undefined) partial.url = str(i.url);
  if (i.headers !== undefined) partial.headers = rowsFrom(i.headers);
  const body = bodyFrom(i.body);
  if (body) partial.body = body;
  if (i.auth && typeof i.auth === 'object') partial.auth = Object.fromEntries(Object.keys(i.auth).filter((k) => i.auth[k] !== undefined && i.auth[k] !== null).map((k) => [k, str(i.auth[k])]));
  const settings = {};
  if (i.settings && typeof i.settings === 'object') {
    if (Number.isFinite(i.settings.timeoutMs)) settings.timeoutMs = i.settings.timeoutMs;
    if (typeof i.settings.followRedirects === 'boolean') settings.followRedirects = i.settings.followRedirects;
  }
  if (Object.keys(settings).length) partial.settings = settings;
  if (i.extract !== undefined) partial.extract = extractRows(i.extract);
  const m = R.normalizeRequest(partial);
  const given = i.params === undefined ? [] : rowsFrom(i.params);
  const urlRows = U.parseQuery(m.url);
  const extra = given.filter((p) => p.enabled && (p.key || p.value) && !urlRows.some((r) => r.key === p.key && r.value === p.value));
  if (extra.length) m.url = U.buildUrl(U.stripQuery(m.url), urlRows.concat(extra));
  m.params = U.parseQuery(m.url).concat(given.filter((p) => !p.enabled));
  return m;
}

/* ------------------------------------------------------------ collection lookup */

const isContainer = T.isContainer;

function describe(n) { return `${n.type || 'collection'} "${n.name}" (${n.id})`; }

/** A name to show, of an environment, collection, folder or request: without controls of text direction. */
const plainName = (v) => str(v).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
/** The name a folder made for one part of a path gets. */
const folderName = (part) => plainName(part).slice(0, 200).trim();

/**
 * All nodes whose "A/B/C" path equals `p`; names may themselves contain "/". Tries exact, then case-insensitive, then, with
 * asCreated, by the names folders made for this path would have.
 */
function nodesAtPath(collections, p, asCreated) {
  const want = String(p).replace(/^\/+|\/+$/g, '').trim();
  if (!want) return [];
  function walk(children, rest, key) {
    const out = [];
    for (const c of children) {
      const name = key(c.name);
      if (rest === name) out.push(c);
      else if (isContainer(c) && rest.startsWith(name + '/')) out.push(...walk(c.items, rest.slice(name.length + 1), key));
    }
    return out;
  }
  const lower = (s) => s.toLowerCase(), created = (s) => folderName(s).toLowerCase();
  let hits = walk(collections, want, (s) => s);
  if (!hits.length) hits = walk(collections, lower(want), lower);
  const parts = want.split('/').map(created);
  if (!hits.length && asCreated && parts.every(Boolean)) hits = walk(collections, parts.join('/'), created); // no folder is made with an empty name
  return hits;
}

/** Node by id, else by path. kinds: 'request' | 'container' | undefined (any). Throws ToolError when missing or ambiguous. */
function findItem(collections, ref, kinds) {
  const r = str(ref).trim();
  if (!r) throw new ToolError('An id or a path is required');
  const byId = T.findNode(collections, r);
  let hits = byId ? [byId.node] : nodesAtPath(collections, r);
  if (kinds === 'request') hits = hits.filter((n) => n.type === 'request');
  else if (kinds === 'container') hits = hits.filter(isContainer);
  if (!hits.length) throw new ToolError(`No ${kinds === 'request' ? 'request' : kinds === 'container' ? 'collection or folder' : 'item'} found for "${r}". Use list_collections to see ids and paths.`);
  if (hits.length > 1) throw ambiguous(r, hits);
  return hits[0];
}
function ambiguous(ref, hits) { return new ToolError(`"${ref}" is ambiguous: ${hits.map(describe).join('; ')}. Use an id.`); }

/** Collection/folder for `ref` (id or path). With createFolders, missing trailing folders are created (the collection itself must exist). */
function resolveParent(collections, ref, createFolders) {
  const r = str(ref).trim();
  if (!r) throw new ToolError('A target collection/folder (id or path) is required');
  try { return findItem(collections, r, 'container'); } catch (e) {
    if (!createFolders || !(e instanceof ToolError) || /ambiguous/.test(e.message)) throw e;
  }
  const parts = r.replace(/^\/+|\/+$/g, '').split('/').map((s) => s.trim()).filter(Boolean);
  for (let k = parts.length; k >= 1; k--) {
    const hits = nodesAtPath(collections, parts.slice(0, k).join('/'), true).filter(isContainer);
    if (hits.length > 1) throw ambiguous(parts.slice(0, k).join('/'), hits);
    if (hits.length) {
      if (k === parts.length) return hits[0]; // an earlier call made it
      // built as one chain and inserted in one step, so a path that would nest too deeply (issue 47) creates nothing
      let top = null, cur = null;
      for (const name of parts.slice(k)) {
        const shown = folderName(name);
        if (!shown) throw new ToolError('folder needs a non-empty name');
        const f = { type: 'folder', id: T.newId('f'), name: shown, items: [] };
        if (cur) cur.items.push(f); else top = f;
        cur = f;
      }
      if (!T.insertNode(collections, hits[0].id, top)) throw new ToolError(T.tooDeep(collections, hits[0].id, top) ? `Cannot create folders for "${r}": ${T.TOO_DEEP}` : `Cannot create folders for "${r}"`);
      return cur;
    }
  }
  throw new ToolError(`Cannot create folders for "${r}": its first part must be an existing collection (use create_collection).`);
}

module.exports = { ToolError, rowsFrom, requestFromInput, nodesAtPath, findItem, resolveParent, plainName, describe };
