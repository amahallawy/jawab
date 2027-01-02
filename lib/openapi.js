/*
 * OpenAPI import (3.0 and 3.1, JSON): recognises the file and converts it to a collection and an environment. It changes no
 * state: ui/collections.js applies the result. The file is untrusted. Nothing in it is run, fetched or opened, and every
 * text of it that ends up in a request passes through fileText(), so that it cannot name one of the person's variables.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  var OPERATIONS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
  var IGNORED_HEADERS = ['accept', 'content-type', 'authorization']; // the format says a parameter with these names is ignored
  var MAX_TOTAL = 5 * 1024 * 1024; // most characters all requests together may hold: references let a small file grow
  var MAX_TEXT = 64 * 1024;        // most characters of one body or value
  var MAX_STEPS = 3 * 1000 * 1000; // most schemas, names, values and references read for the whole file
  var MAX_HOST = 300;              // most characters of a host the summary shows whole: a real name has at most 253
  var ITEM_COST = 20;              // what reading one parameter or callback counts for, also when nothing comes of it
  var PLACES = ['path', 'query', 'header', 'cookie']; // where a parameter can be
  var NOTE_TEXT = 200;
  var VAR_NAME = 100;
  var DEFAULT_CAP = 12;
  var HOST_CAP = 100;              // the same for each kind in HOSTS

  /** The kinds of note, by section, in the order they are shown. COUNTED ones become one line with their number. */
  var SECTIONS = {
    check: ['token-host', 'server-own', 'sample-body', 'path-value', 'auth-token', 'server-ignored', 'server-other', 'server-credentials', 'object-param', 'form-empty', 'body-on-get', 'file-row', 'auth-choice', 'braces', 'name-cut'],
    dropped: ['method', 'auth', 'cookie', 'body-type', 'body-large', 'reference', 'webhook', 'callback', 'docs']
  };
  var COUNTED = ['sample-body', 'path-value', 'server-credentials', 'file-row', 'auth-choice', 'braces', 'name-cut', 'webhook', 'callback', 'docs'];
  /** Where requests and credentials go besides the main address: one line for each address, and never left out because of other notes. */
  var HOSTS = ['token-host', 'server-own'];

  function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function own(o, key) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined; }
  function listOf(v) { return Array.isArray(v) ? v : []; }
  function hasOwn(o, key) { return own(o, key) !== undefined; }

  /* ------------------------------------------------------------ recognising the file */

  /** doc is parsed JSON. Returns 'openapi' | 'openapi-version' | 'swagger-2' | ''. */
  function detectOpenapi(doc) {
    var version = own(doc, 'openapi');
    if (typeof version === 'string') return /^3\.[01](?:\.|$)/.test(version) ? 'openapi' : 'openapi-version';
    return typeof own(doc, 'swagger') === 'string' ? 'swagger-2' : '';
  }

  /** Is a text that is not JSON an OpenAPI file in YAML? */
  function looksLikeYamlSpec(text) { return /^(?:openapi|swagger)[ \t]*:/m.test(String(text)); }

  /* ------------------------------------------------------------ addresses */

  function withoutEndSlashes(s) {
    var end = s.length;
    while (end > 0 && s.charAt(end - 1) === '/') end--;
    return s.slice(0, end);
  }
  function parseHttpUrl(text) {
    try {
      var u = new URL(text);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
    } catch (e) { return null; }
  }

  /** The address a person typed for the API, with the path of a relative server after it. value is '' when nothing was typed. */
  function readAddress(text, path) {
    text = String(text || '').trim();
    if (text === '') return { ok: true, value: '' };
    var u = /[\s?#\\]/.test(text) ? null : parseHttpUrl(lib('request').normalizeUrl(text));
    if (!u || u.username || u.password) return { ok: false };
    var typed = withoutEndSlashes(u.origin + u.pathname), has = path && withoutEndSlashes(u.pathname).endsWith(path);
    return { ok: true, value: typed + (has ? '' : path || '') };
  }

  /** A server entry as {url, credentials} (absolute), {path} (relative), or null when it cannot be used. */
  function readServer(server) {
    var raw = own(server, 'url'), usable = true, filled = 0;
    if (typeof raw !== 'string') return null;
    var text = raw.replace(/\{([^{}]*)\}/g, function (all, name) {
      var value = lib('request').fieldText(own(own(own(server, 'variables'), name), 'default'));
      filled += value.length;
      if (value === '' || filled > MAX_TEXT) usable = false;
      return usable ? value : '';
    }).trim();
    if (!usable || text.indexOf('{') >= 0) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
      var u = parseHttpUrl(text);
      return u && { url: withoutEndSlashes(u.origin + u.pathname), credentials: !!(u.username || u.password) };
    }
    if (text.slice(0, 2) === '//') return null; // a host without a scheme
    var path = withoutEndSlashes(text.split(/[?#]/)[0]);
    return { path: path === '' || path.charAt(0) === '/' ? path : '/' + path };
  }

  /**
   * An absolute address of the file as the summary shows it. The end of a host name says who owns it, so the host is shown
   * whole and only the path is cut. A host too long to be real is cut in its middle.
   */
  function shownAddress(url) {
    var u = parseHttpUrl(url), host = u ? u.origin : '', path = u ? u.pathname.replace(/^\/$/, '') : '';
    if (!u) return '';
    if (host.length > MAX_HOST) host = host.slice(0, 60) + '…' + host.slice(-200);
    return host + (path.length > 40 ? path.slice(0, 39) + '…' : path);
  }

  /* ------------------------------------------------------------ conversion */

  /**
   * doc is parsed JSON that detectOpenapi called 'openapi'. It is not changed. Returns {ok: false, error} or
   * {ok: true, collection, environment, counts: {requests, folders}, notes: [{kind, name, detail}], needsAddress, addressPath,
   * names, fill}: names are all variables the requests use, fill the credentials among them. When needsAddress is true the
   * environment has no baseUrl at all: an empty one would make "{{baseUrl}}/books" a request to the host "books".
   */
  function convertOpenapi(doc) {
    var T = lib('tree'), R = lib('request'), S = lib('schema-sample'), fieldText = R.fieldText;
    var steps = 0, refs = S.createRefs(doc, step), sampler = S.createSampler(refs, step);
    var notes = [], counts = { requests: 0, folders: 0 }, total = 0, read = 0, nodes = 0, braced = false;

    function bad(msg) { var e = new Error(msg); e.isImport = true; throw e; }
    function note(kind, name, detail) {
      notes.push({ kind: kind, name: String(name || '').slice(0, NOTE_TEXT), detail: HOSTS.indexOf(kind) >= 0 ? detail : String(detail || '').slice(0, NOTE_TEXT) });
    }
    /** Work that may leave no text behind, such as looking through a schema. */
    function step(n) { steps += n; if (steps > MAX_STEPS) bad('this file takes too much work to read'); }
    function charge(n) { total += n; if (total > MAX_TOTAL) bad('the requests in this file are too large'); }
    /**
     * The same limit for what goes into a request, counted before it is put together: a text that the file holds once can be
     * used many times in one request, or be read for thousands of them and come to nothing.
     */
    function reading(n) { read += n; if (read > MAX_TOTAL) bad('the requests in this file are too large'); }
    /** fn(key), once for each object: what many operations share is read once. Another store for another fn. */
    function once(store, key, fn) {
      if (key === null || typeof key !== 'object') return fn(key);
      if (!store.has(key)) store.set(key, fn(key));
      return store.get(key);
    }
    var serversRead = new Map(), examplesRead = new Map(), schemasRead = new Map(), contentRead = new Map(), textsRead = new Map(), formsRead = new Map(), schemesRead = new Map(), filesRead = new Map();
    function addNode() { if (++nodes > T.MAX_NODES) bad('too many items'); }

    /**
     * A text from the file as it goes into a request. "{{name}}" means nothing in OpenAPI, but Jawab would replace it with the
     * person's own variable, so a space goes between every two neighbouring "{". Half a surrogate pair cannot be put in a URL.
     */
    function fileText(v) {
      var s = fieldText(v).replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
      if (s.indexOf('{{') < 0) return s;
      braced = true;
      return s.replace(/\{(?=\{)/g, '{ ');
    }
    /** The same for every text inside a value that goes into a body. */
    function fileValue(v) {
      if (typeof v === 'string') return fileText(v);
      if (Array.isArray(v)) return v.map(fileValue);
      if (!isObject(v)) return v;
      var out = Object.create(null);
      Object.keys(v).forEach(function (k) { out[fileText(k)] = fileValue(v[k]); });
      return out;
    }
    /** fn() and whether its texts had braces, for a result that many operations use. */
    function apart(fn) {
      var before = braced, out = {};
      braced = false;
      out.value = fn(); out.braced = braced;
      braced = before;
      return out;
    }
    function noteBraces(name) { if (braced) note('braces', name); braced = false; }

    function nameOf(v, fallback) {
      var s = typeof v === 'string' && v.trim() ? v.trim() : fallback;
      if (s.length <= T.MAX_NAME) return s;
      note('name-cut', s);
      return s.slice(0, T.MAX_NAME);
    }
    /** The node itself or what it refers to; undefined, with a note, when that cannot be followed. */
    function follow(node, name) {
      var r = refs.resolve(node);
      if (!r.problem) return r.value;
      note('reference', name, r.ref);
      return undefined;
    }

    /* ---- variable names: baseUrl first, then the credentials of every scheme, then path values */

    var taken = new Set(), nextNumber = new Map(), pathVars = new Map(), names = ['baseUrl'], fill = [], credentials = [];
    function newName(raw) {
      var base = raw.slice(0, VAR_NAME).replace(/[^A-Za-z0-9_.-]/g, '_') || 'value', name = base, n = nextNumber.get(base) || 2;
      while (taken.has(name)) name = base + '_' + n++;
      nextNumber.set(base, n);
      taken.add(name);
      return name;
    }
    function pathVar(raw) {
      if (!pathVars.has(raw)) { pathVars.set(raw, newName(raw)); names.push(pathVars.get(raw)); }
      return pathVars.get(raw);
    }

    /* ---- servers */

    var mainAddress = '', needsAddress = true, addressPath = '';
    function readServers() {
      var list = listOf(own(doc, 'servers')), first = readServer(list[0]);
      if (first && first.url) {
        mainAddress = first.url; needsAddress = false;
        if (first.credentials) note('server-credentials');
      } else if (first) addressPath = fileText(first.path);
      list.slice(1).forEach(function (s) { charge(ITEM_COST); if (typeof own(s, 'url') === 'string') note('server-other', '', s.url); });
    }
    /** What a request's URL starts with: {{baseUrl}}, or the address of the operation's or path's own server. */
    function baseFor(op, item, name) {
      var list = listOf(own(op, 'servers')).length ? op.servers : listOf(own(item, 'servers'));
      if (!list.length) return '{{baseUrl}}';
      var s = once(serversRead, list[0], readServer);
      if (s && s.url && s.url === mainAddress) return '{{baseUrl}}';
      if (!s || !s.url) { note('server-ignored', name, fieldText(own(list[0], 'url'))); return '{{baseUrl}}'; }
      note('server-own', name, s.url);
      if (s.credentials) note('server-credentials', name);
      return fileText(s.url);
    }

    /* ---- values */

    /** A value the file gives for a parameter or a body: its example, else the first of its examples that holds one. */
    function exampleOf(holder) {
      if (hasOwn(holder, 'example')) return { given: true, value: holder.example };
      return once(examplesRead, own(holder, 'examples'), firstExample);
    }
    function firstExample(all) {
      if (isObject(all)) {
        for (var key in all) {
          var e = hasOwn(all, key) ? refs.resolve(all[key]).value : undefined;
          if (hasOwn(e, 'value')) return { given: true, value: e.value };
        }
      }
      return { given: false };
    }
    function sampleOf(schema, name) {
      var s = sampler.sample(schema);
      if (!s.ok) return undefined;
      s.problems.forEach(function (ref) { charge(ITEM_COST); note('reference', name, ref); });
      return s.value;
    }
    /** One value as the text of a row. undefined when it is an object or too long: a row cannot show it. */
    function rowText(v) {
      if (Array.isArray(v)) v = v.length ? v[0] : '';
      if (v !== null && typeof v === 'object') return undefined;
      var s = fieldText(v);
      return s.length > MAX_TEXT ? undefined : s;
    }

    /* ---- parameters */

    function parametersOf(item, op, name) {
      var out = new Map();
      [own(item, 'parameters'), own(op, 'parameters')].forEach(function (list) {
        listOf(list).forEach(function (node) {
          charge(ITEM_COST);
          var p = follow(node, name), key = own(p, 'name'), where = own(p, 'in');
          if (typeof key !== 'string' || !key || PLACES.indexOf(where) < 0) return;
          reading(key.length);
          out.set(where + '\n' + key, p);
        });
      });
      return out;
    }
    function parameterSchema(p) {
      var content = own(p, 'content');
      return hasOwn(p, 'schema') || !isObject(content) ? own(p, 'schema') : once(schemasRead, content, firstSchema);
    }
    function firstSchema(content) {
      for (var type in content) if (hasOwn(content, type)) return own(content[type], 'schema');
      return undefined;
    }
    /** A path value the file gives. Never an invented one: it chooses which record a DELETE acts on. */
    function givenPathText(p) {
      var e = exampleOf(p), schema = parameterSchema(p);
      if (!e.given) e = S.givenValue(schema, true);
      if (!e.given) e = S.givenValue(refs.resolve(schema).value, true);
      return (e.given && rowText(e.value)) || '';
    }
    /**
     * The path as it goes into the URL, and the rows of a query written in it ("/?Action=List"). That query is decoded first:
     * the Params table shows it decoded, and "%7B%7Btoken%7D%7D" would name a variable there.
     */
    function readPath(path, params, name) {
      var U = lib('urlparams'), parts = U.splitUrl(path), missing = '';
      function fill(text, decode, encode) { // variables are found before decoding: an encoded "{" is only a character
        var out = '', run = '', last = 0, re = /\{([^{}]*)\}/g, m; // run: the file's text since the last variable, made safe as a whole
        while ((m = re.exec(text)) !== null) {
          var given = givenPathText(params.get('path\n' + m[1]));
          reading(given.length);
          run += decode(text.slice(last, m.index));
          if (given) run += encode(fileText(given));
          else { var v = pathVar(m[1]); out += fileText(run) + '{{' + v + '}}'; run = ''; missing = missing || v; }
          last = m.index + m[0].length;
        }
        return out + fileText(run + decode(text.slice(last)));
      }
      function asIs(s) { return s; }
      function decoded(s) {
        s = s.replace(/\+/g, ' ');
        try { return decodeURIComponent(s); } catch (e) { return s; } // a stray "%"
      }
      var out = {
        text: fill(parts.base + parts.hash, asIs, encodeURIComponent),
        query: parts.query.split('&').filter(Boolean).map(function (pair) {
          var at = pair.indexOf('='), bare = at < 0;
          reading(ITEM_COST);
          return { key: fill(bare ? pair : pair.slice(0, at), decoded, asIs), value: bare ? '' : fill(pair.slice(at + 1), decoded, asIs), enabled: true, bare: bare };
        })
      };
      if (missing) note('path-value', name, missing);
      return out;
    }
    function rowsOf(params, where, name) {
      var rows = [];
      params.forEach(function (p) {
        if (p.in !== where) return;
        if (where === 'header' && IGNORED_HEADERS.indexOf(p.name.toLowerCase()) >= 0) return;
        var e = exampleOf(p), text = rowText(e.given ? e.value : sampleOf(parameterSchema(p), name));
        if (text === undefined) note('object-param', name, p.name);
        else reading(text.length);
        rows.push({ key: fileText(p.name), value: fileText(text), enabled: p.required === true });
      });
      return rows;
    }

    /* ---- bodies */

    var NO_BODY = { mode: 'none' };
    function baseType(type) { return type.split(';')[0].trim().toLowerCase(); }
    function rank(type) {
      if (type === 'application/json') return 0;
      if (/\+json$/.test(type)) return 1;
      if (type === R.URLENCODED) return 2;
      if (type === 'multipart/form-data') return 3;
      return /^text\/|[/+]xml$|\/javascript$/.test(type) ? 4 : 5;
    }
    function isFile(schema, depth) {
      var s = refs.resolve(schema).value;
      if (!isObject(s) || depth > 5) return false;
      if (!filesRead.has(s)) {
        filesRead.set(s, false); // for a schema that refers to itself
        filesRead.set(s, looksLikeFile(s, depth));
      }
      return filesRead.get(s);
    }
    function looksLikeFile(s, depth) {
      var media = own(s, 'contentMediaType');
      if (own(s, 'format') === 'binary' || (typeof media === 'string' && !/json/i.test(media))) return true;
      if (hasOwn(s, 'items')) return isFile(s.items, depth + 1);
      return listOf(own(s, 'anyOf')).concat(listOf(own(s, 'oneOf'))).slice(0, 10).some(function (o) { return isFile(o, depth + 1); });
    }

    /** The text of a body, written once for each value: many operations can share one. */
    function jsonText(value) {
      var t = once(textsRead, value, function () { return apart(function () { return writeJson(value); }); });
      braced = braced || t.braced;
      return t.value;
    }
    function writeJson(value) {
      if (typeof value === 'string') { // an example may be written as the JSON text itself
        try { if (typeof JSON.parse(value) === 'object') return fileText(value); } catch (e) { /* an ordinary text */ }
      }
      var clean = fileValue(value), text = indented(clean) ? JSON.stringify(clean, null, 2) : '';
      return text && text.length <= MAX_TEXT ? text : JSON.stringify(clean);
    }
    /** Is there room to write a value on indented lines? Nesting can make the spaces hundreds of times longer than the value. */
    function indented(value) {
      var spaces = 0;
      (function walk(v, level) {
        if (v === null || typeof v !== 'object') return;
        for (var key in v) {
          spaces += 1 + 2 * level;
          if (spaces > MAX_TEXT) return;
          walk(v[key], level + 1);
        }
      })(value, 1);
      return spaces <= MAX_TEXT;
    }
    function jsonBody(media, name) {
      var e = exampleOf(media), value = e.given ? e.value : undefined;
      if (!e.given) {
        if (!hasOwn(media, 'schema')) return NO_BODY;
        value = sampleOf(media.schema, name);
      }
      if (value === undefined || sampler.measure(value) === Infinity) { note('body-large', name); return NO_BODY; }
      if (!e.given) note('sample-body', name);
      return { mode: 'raw', rawType: 'json', raw: jsonText(value) };
    }
    /**
     * Form rows. Optional fields come switched off: a sample in one can make the server refuse the request (FastAPI's
     * grant_type). The form is read once, since many operations can share it; each gets rows and notes of its own.
     */
    function formBody(media, type, name) {
      var form = once(formsRead, media, function () { return readForm(media, type !== R.URLENCODED); });
      form.problems.forEach(function (p) { charge(ITEM_COST); note('reference', name, p); });
      form.files.forEach(function (f) { charge(ITEM_COST); note('file-row', name, f); });
      if (!form.rows) { note('body-large', name); return NO_BODY; }
      if (!form.rows.length) note('form-empty', name);
      else if (!form.given) note('sample-body', name);
      braced = braced || form.braced;
      charge(form.rows.length);
      var rows = form.rows.map(function (r) { return Object.assign({}, r); });
      return type === R.URLENCODED ? { mode: 'urlencoded', urlencoded: rows } : { mode: 'formdata', formdata: rows };
    }
    /** A form as {rows, given, braced, problems, files}; without rows when it is too large. Its size is known before any text is read. */
    function readForm(media, multipart) {
      var example = exampleOf(media), given = isObject(example.value) ? example.value : null, fields = sampler.fields(own(media, 'schema'));
      var form = { rows: null, given: given !== null, braced: false, problems: [], files: [] }, size = 0;
      if (!fields.ok || (given && sampler.measure(given) === Infinity)) return form;
      form.problems = fields.problems.slice(); // the sampler keeps its list
      var list = fields.list, listed = new Set(list.map(function (f) { return f.name; }));
      if (given) list = list.concat(Object.keys(given).filter(function (k) { return !listed.has(k); }).map(function (k) { return { name: k, schema: null }; }));
      var read = list.map(function (f) {
        charge(ITEM_COST);
        var has = given !== null && hasOwn(given, f.name), v = '', file = multipart && isFile(f.schema, 0);
        if (file) form.files.push(f.name);
        else {
          v = given !== null && has ? given[f.name] : sampleFor(f.schema);
          if (Array.isArray(v)) v = v.length ? v[0] : '';
          if (!isObject(v)) v = fieldText(v);
          else if (sampler.measure(v) === Infinity) v = '';
        }
        size += f.name.length + (isObject(v) ? sampler.measure(v) : v.length);
        return { name: f.name, value: v, file: file, enabled: f.required === true || has };
      });
      function sampleFor(schema) {
        var s = sampler.sample(schema);
        if (s.ok) s.problems.forEach(function (p) { charge(ITEM_COST); form.problems.push(p); });
        return s.value;
      }
      if (size > MAX_TEXT) return form;
      var made = apart(function () {
        return read.map(function (f) {
          var row = { key: fileText(f.name), value: isObject(f.value) ? JSON.stringify(fileValue(f.value)) : fileText(f.value), enabled: f.enabled };
          if (multipart) { row.type = f.file ? 'file' : 'text'; row.path = ''; }
          return row;
        });
      });
      form.rows = made.value; form.braced = made.braced;
      return form;
    }
    function textBody(media, type, name) {
      var e = exampleOf(media);
      if (!e.given || typeof e.value !== 'string') { note('body-type', name, type); return NO_BODY; }
      if (e.value.length > MAX_TEXT) { note('body-large', name); return NO_BODY; }
      return { mode: 'raw', rawType: /xml$/.test(type) ? 'xml' : type === 'text/html' ? 'html' : /javascript$/.test(type) ? 'javascript' : 'text', raw: fileText(e.value) };
    }

    /** The media type to import: the one Jawab can show best. */
    function bestType(content) {
      var best = null;
      Object.keys(content).forEach(function (key) {
        var type = baseType(key), r = rank(type);
        if (!best || r < best.rank) best = { rank: r, type: type, media: content[key] };
      });
      return best;
    }
    /** The body, and in contentType the exact type when Jawab would send another one by itself. */
    function bodyOf(op, method, name) {
      var content = own(hasOwn(op, 'requestBody') ? follow(op.requestBody, name) : undefined, 'content'), best = isObject(content) ? once(contentRead, content, bestType) : null;
      if (!best) return { body: NO_BODY };
      var body = best.rank < 2 ? jsonBody(best.media, name) : best.rank < 4 ? formBody(best.media, best.type, name) : NO_BODY;
      if (best.rank === 4) body = textBody(best.media, best.type, name);
      if (best.rank === 5) note('body-type', name, best.type);
      if (body.mode !== 'none' && (method === 'GET' || method === 'HEAD')) note('body-on-get', name);
      return { body: body, contentType: body.mode === 'raw' && R.RAW_TYPES[body.rawType] !== best.type ? best.type : '' };
    }

    /* ---- authentication */

    var schemes = new Map(), choices = new Map();
    /** The address when it is on another host than the API: the client's secret goes there. */
    function otherHost(address) {
      var u = address.indexOf('{{') === 0 ? null : parseHttpUrl(address);
      return u && (!mainAddress || u.origin !== new URL(mainAddress).origin) ? u.origin + u.pathname : '';
    }
    /** A token address of the file: an http(s) one as it is, a relative one after {{baseUrl}}, anything else empty. */
    function tokenAddress(v) {
      var text = fieldText(v).trim();
      if (/^[a-z][a-z0-9+.-]*:/i.test(text)) { var u = parseHttpUrl(text); return u && !u.username && !u.password ? fileText(text) : ''; }
      text = text.replace(/^\.?\/+/, '');
      return text ? '{{baseUrl}}/' + fileText(text) : '';
    }
    /** What the file says of a scheme: read once, since many names can refer to one. Its words are short, or mean nothing. */
    function schemeFacts(s) {
      function word(v) { return fieldText(v).slice(0, 100); }
      var flow = own(own(s, 'flows'), 'clientCredentials'), address = isObject(flow) ? tokenAddress(own(flow, 'tokenUrl')) : '';
      return {
        type: word(own(s, 'type')), http: word(own(s, 'scheme')).toLowerCase(), where: own(s, 'in'), keyName: own(s, 'name'),
        flows: isObject(own(s, 'flows')), client: isObject(flow), address: address, host: otherHost(address)
      };
    }
    /** A security scheme as {vars: [{key, secret}], token, auth(scopes)}, or {unsupported: its type}. */
    function readScheme(name, node) {
      var s = once(schemesRead, refs.resolve(node).value, schemeFacts), type = s.type, http = s.http, where = s.where;
      function variable(suffix, secret) { return { key: newName(name.slice(0, VAR_NAME - 20) + suffix), secret: secret }; }
      function use(v) { return '{{' + v.key + '}}'; }
      function bearer(token) {
        var v = variable('', true);
        return { vars: [v], token: token, auth: function () { return { type: 'bearer', token: use(v) }; } };
      }
      if (type === 'http' && http === 'bearer') return bearer(false);
      if (type === 'openIdConnect') return bearer(true);
      if (type === 'http' && http === 'basic') {
        var user = variable('_username', false), pass = variable('_password', true);
        return { vars: [user, pass], auth: function () { return { type: 'basic', username: use(user), password: use(pass) }; } };
      }
      if (type === 'apiKey' && (where === 'header' || where === 'query') && typeof s.keyName === 'string') {
        var key = variable('', true);
        return { vars: [key], size: s.keyName.length, auth: function () { return { type: 'apikey', keyName: fileText(s.keyName), keyValue: use(key), keyIn: where }; } };
      }
      if (type === 'oauth2' && s.flows) {
        if (!s.client) return bearer(true);
        var id = variable('_clientId', false), secret = variable('_clientSecret', true);
        return {
          vars: [id, secret], host: s.host, auth: function (scopes) {
            return { type: 'oauth2', tokenUrl: s.address, clientId: use(id), clientSecret: use(secret), scope: fileText(scopes), clientAuth: 'body' };
          }
        };
      }
      return { unsupported: (type || '?') + (http ? ' ' + http : '') + (type === 'apiKey' && where === 'cookie' ? ' cookie' : '') };
    }
    function readSchemes() {
      var all = own(own(doc, 'components'), 'securitySchemes');
      if (isObject(all)) Object.keys(all).forEach(function (name) { schemes.set(name, readScheme(name, all[name])); });
    }
    /** The first option of a security list that Jawab can represent. Remembered by list: a file-wide one serves every operation. */
    function choose(list) {
      var refused = '', optional = false;
      for (var i = 0; i < list.length; i++) {
        if (!isObject(list[i])) continue;
        var keys = Object.keys(list[i]), scheme = schemes.get(keys[0]);
        if (!keys.length) optional = true;
        else if (keys.length === 1 && scheme && !scheme.unsupported) {
          return { scheme: scheme, scopes: listOf(list[i][keys[0]]).map(fieldText).filter(Boolean).join(' '), later: refused !== '' };
        } else if (!refused) refused = keys.length > 1 ? keys.slice(0, 5).join(' + ') : scheme ? scheme.unsupported : keys[0];
      }
      return { refused: optional ? '' : refused };
    }
    function authOf(op, name) {
      var list = hasOwn(op, 'security') ? op.security : own(doc, 'security');
      if (!Array.isArray(list)) return { type: 'none' };
      if (!choices.has(list)) choices.set(list, choose(list));
      var c = choices.get(list);
      if (!c.scheme) { if (c.refused) note('auth', name, c.refused); return { type: 'none' }; }
      if (c.later) note('auth-choice', name);
      if (!c.scheme.used) {
        c.scheme.used = true;
        c.scheme.vars.forEach(function (v) {
          var row = { key: v.key, value: '', enabled: true };
          if (v.secret) row.secret = true;
          credentials.push(row); fill.push(v.key); names.push(v.key);
        });
        if (c.scheme.host) note('token-host', c.scheme.vars[1].key, c.scheme.host);
        if (c.scheme.token) note('auth-token', c.scheme.vars[0].key);
      }
      reading(c.scopes.length + (c.scheme.size || 0));
      return c.scheme.auth(c.scopes);
    }

    /* ---- operations */

    /** Operations can share one long text, and looking for a letter in it takes time. */
    function hasText(t) {
      if (typeof t !== 'string') return false;
      reading(t.length);
      return t.trim() !== '';
    }
    function convertOperation(path, item, method, op) {
      var title = [own(op, 'summary'), own(op, 'operationId')].filter(hasText)[0];
      var name = nameOf(title, method + ' ' + path);
      if (R.METHODS.indexOf(method) < 0) { note('method', name, method); return null; }
      braced = false;
      var params = parametersOf(item, op, name), written = readPath(path, params, name), headers = rowsOf(params, 'header', name);
      var inPath = new Set(written.query.map(function (w) { return w.key; }));
      var query = written.query.concat(rowsOf(params, 'query', name).filter(function (r) { return !inPath.has(r.key); }));
      var url = baseFor(op, item, name) + written.text, sent = bodyOf(op, method, name);
      if (query.length) url = lib('urlparams').buildUrl(url, query);
      if (sent.contentType) headers.push({ key: 'Content-Type', value: fileText(sent.contentType), enabled: true });
      params.forEach(function (p) { if (p.in === 'cookie') note('cookie', name, p.name); });
      if (isObject(own(op, 'callbacks'))) Object.keys(op.callbacks).forEach(function () { charge(ITEM_COST); note('callback', name); });
      var request = R.normalizeRequest({
        method: method, url: url, params: query.filter(function (r) { return !r.enabled; }), headers: headers, body: sent.body, auth: authOf(op, name)
      });
      noteBraces(name);
      charge(name.length + JSON.stringify([request.url, request.params, request.headers, request.body, request.auth.scope, request.auth.keyName, request.auth.tokenUrl]).length);
      counts.requests++;
      return { type: 'request', id: T.newId('r'), name: name, request: request };
    }

    function buildTree() {
      var folders = new Map(), loose = [], documented = false, paths = own(doc, 'paths');
      function folderFor(tag) {
        if (!folders.has(tag)) folders.set(tag, []);
        return folders.get(tag);
      }
      listOf(own(doc, 'tags')).forEach(function (t) { if (typeof own(t, 'name') === 'string' && t.name.trim()) folderFor(t.name.trim()); });
      if (isObject(paths)) Object.keys(paths).forEach(function (path) {
        if (path.charAt(0) !== '/') return; // an extension ("x-...")
        var item = follow(paths[path], path);
        if (!isObject(item)) return;
        var words = Object.keys(item);
        charge(words.length); // paths can share one item
        words.forEach(function (word) {
          if (OPERATIONS.indexOf(word) < 0 || !isObject(item[word])) return;
          addNode();
          charge(path.length);
          var op = item[word], node = convertOperation(path, item, word.toUpperCase(), op), tag = listOf(own(op, 'tags'))[0];
          documented = documented || !!own(op, 'description') || isObject(own(op, 'responses'));
          if (node) (hasText(tag) ? folderFor(tag.trim()) : loose).push(node);
        });
      });
      var hooks = own(doc, 'webhooks'), out = [];
      if (isObject(hooks)) Object.keys(hooks).forEach(function (h) { note('webhook', h); });
      if (documented) note('docs');
      folders.forEach(function (items, tag) {
        if (!items.length) return;
        addNode(); counts.folders++;
        out.push({ type: 'folder', id: T.newId('f'), name: nameOf(tag, 'Untitled folder'), items: items });
      });
      return out.concat(loose);
    }

    try {
      var title = nameOf(own(own(doc, 'info'), 'title'), 'Untitled API');
      taken.add('baseUrl');
      readServers();
      noteBraces('');
      readSchemes();
      var items = buildTree(), vars = (needsAddress ? [] : [{ key: 'baseUrl', value: mainAddress, enabled: true }]).concat(credentials);
      return {
        ok: true, collection: { id: T.newId('c'), name: title, items: items }, environment: { id: T.newId('env'), name: title, vars: vars },
        counts: counts, notes: notes, needsAddress: needsAddress, addressPath: addressPath, names: names, fill: fill
      };
    } catch (e) {
      if (e.isImport) return { ok: false, error: e.message };
      throw e;
    }
  }

  /* ------------------------------------------------------------ summary */

  /**
   * Notes as the lines of a summary: {check: {lines, more}, dropped: {lines, more}}, a line being {kind, name, detail, n}. A
   * counted kind is one line with its number and its first detail. A kind in HOSTS is one for each address, which is whole:
   * shownAddress() makes it fit. more says how many lines were left out past cap.
   */
  function groupNotes(notes, cap) {
    if (!Number.isInteger(cap) || cap < 1) cap = DEFAULT_CAP;
    var byKind = new Map(), out = {};
    notes.forEach(function (n) {
      if (!byKind.has(n.kind)) byKind.set(n.kind, []);
      byKind.get(n.kind).push(n);
    });
    Object.keys(SECTIONS).forEach(function (section) {
      var lines = [], hostLines = [], count = 0, more = 0;
      function hosts(kind, found) {
        var byAddress = new Map();
        found.forEach(function (n) {
          var key = kind === 'token-host' ? n.name + '\n' + n.detail : n.detail; // every secret is named
          if (byAddress.has(key)) byAddress.get(key).n++;
          else byAddress.set(key, { kind: kind, name: n.name, detail: n.detail, n: 1 });
        });
        var all = Array.from(byAddress.values()); // each kind has a cap of its own: many secrets must not hide a request's address
        hostLines = hostLines.concat(all.slice(0, HOST_CAP));
        more += Math.max(0, all.length - HOST_CAP);
      }
      SECTIONS[section].forEach(function (kind) {
        var found = byKind.get(kind) || [], counted = COUNTED.indexOf(kind) >= 0;
        if (HOSTS.indexOf(kind) >= 0) { hosts(kind, found); return; }
        (counted ? found.slice(0, 1) : found).forEach(function (n) {
          if (count++ < cap) lines.push({ kind: kind, name: n.name, detail: n.detail, n: counted ? found.length : 1 });
        });
      });
      out[section] = { lines: hostLines.concat(lines), more: count - lines.length + more };
    });
    return out;
  }

  /** The names that an enabled row of any of the lists already has, once each, in the order given. */
  function namesInUse(names, rowLists) {
    var have = new Set();
    rowLists.forEach(function (rows) {
      listOf(rows).forEach(function (r) { if (isObject(r) && typeof r.key === 'string' && r.enabled !== false) have.add(r.key.trim()); });
    });
    return names.filter(function (n) { return have.has(n); });
  }

  return {
    detectOpenapi: detectOpenapi, looksLikeYamlSpec: looksLikeYamlSpec, convertOpenapi: convertOpenapi, readAddress: readAddress,
    shownAddress: shownAddress, groupNotes: groupNotes, namesInUse: namesInUse
  };
});
