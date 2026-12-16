/* Postman import: tells which kind of file was opened and converts a Postman collection (more converters are added alongside). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  var NOTE_TEXT = 200; // longest name or detail a note keeps
  var RAW_LANGUAGES = ['json', 'xml', 'text', 'html', 'javascript'];

  /** doc is parsed JSON. Returns 'jawab' | 'postman-collection' | 'postman-environment' | 'postman-globals' | 'postman-v1' | 'unknown'. */
  function detectImport(doc) {
    if (!isObject(doc)) return 'unknown';
    if (doc.format === 'apitester-collection') return 'jawab';
    if (isObject(doc.info) && Array.isArray(doc.item)) return 'postman-collection';
    if (Array.isArray(doc.values) && (typeof doc.name === 'string' || doc._postman_variable_scope)) {
      return doc._postman_variable_scope === 'globals' ? 'postman-globals' : 'postman-environment';
    }
    if (Array.isArray(doc.requests) && 'order' in doc) return 'postman-v1';
    return 'unknown';
  }

  /* ------------------------------------------------------------ collection */

  /** A URL piece that Postman writes as a string or as a list of strings (list entries may also be {value}). */
  function joinParts(v, sep, fieldText) {
    if (typeof v === 'string') return v;
    if (!Array.isArray(v)) return '';
    return v.map(function (p) { return fieldText(isObject(p) ? p.value : p); }).join(sep);
  }

  /** The URL text: a string, else url.raw, else rebuilt as protocol://host[:port]/path[?enabled query]. */
  function urlText(u, fieldText) {
    if (typeof u === 'string') return u;
    if (!isObject(u)) return '';
    if (typeof u.raw === 'string' && u.raw) return u.raw;
    var host = joinParts(u.host, '.', fieldText), port = fieldText(u.port);
    var path = joinParts(u.path, '/', fieldText).replace(/^\/+/, '');
    var out = '';
    if (host) out = (typeof u.protocol === 'string' && u.protocol ? u.protocol.replace(/:?\/*$/, '') + '://' : '') + host + (port ? ':' + port : '');
    if (path) out += '/' + path;
    var q = (Array.isArray(u.query) ? u.query : []).filter(function (r) { return isObject(r) && r.disabled !== true; }).map(function (r) {
      return r.value === null || r.value === undefined ? fieldText(r.key) : fieldText(r.key) + '=' + fieldText(r.value);
    });
    return q.length ? out + '?' + q.join('&') : out;
  }

  /**
   * Writes url.variable values over `:key` path segments. Only the path part is searched (after the scheme and
   * authority, before ? or #), so a port or a scheme is never touched. Returns the new URL; keys left unresolved go to onKept.
   */
  function fillPathVars(url, rows, onKept) {
    var values = new Map();
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (isObject(r) && typeof r.key === 'string' && r.key && !values.has(r.key)) values.set(r.key, r.value);
    });
    if (!values.size) return url;
    var head = /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#]*/i.exec(url)[0];
    var rest = url.slice(head.length), end = rest.search(/[?#]/);
    var pathPart = end < 0 ? rest : rest.slice(0, end), tail = rest.slice(pathPart.length), kept = new Set();
    var filled = pathPart.split('/').map(function (seg) {
      if (seg.charAt(0) !== ':' || !values.has(seg.slice(1))) return seg;
      var v = values.get(seg.slice(1));
      if (typeof v === 'string' && v !== '') return v;
      if (!kept.has(seg)) { kept.add(seg); onKept(seg.slice(1)); }
      return seg;
    }).join('/');
    return head + filled + tail;
  }

  /**
   * doc is parsed JSON that detectImport called 'postman-collection'. Nothing in it is executed and it is not mutated.
   * Returns {ok:false, error} or {ok:true, collection, environment, counts:{requests, folders}, notes}.
   */
  function convertPostmanCollection(doc) {
    var T = lib('tree'), R = lib('request'), fieldText = R.fieldText;
    var notes = [], counts = { requests: 0, folders: 0 }, seen = 0;
    function bad(msg) { var e = new Error(msg); e.isImport = true; throw e; }
    /** The one place a note is made. Text taken from the file is cut to NOTE_TEXT so a note stays short. */
    function note(kind, name, detail) {
      notes.push({ kind: kind, name: String(name).slice(0, NOTE_TEXT), detail: String(detail || '').slice(0, NOTE_TEXT) });
    }

    /** The name as imported: defaulted when empty, cut to MAX_NAME (and noted) when too long. */
    function nameOf(v, fallback) {
      if (typeof v !== 'string' || !v.trim()) return fallback;
      if (v.length <= T.MAX_NAME) return v;
      var cut = v.slice(0, T.MAX_NAME);
      note('name-cut', cut);
      return cut;
    }

    function disabledQueryRows(u) {
      if (!isObject(u) || !Array.isArray(u.query)) return [];
      return u.query.filter(function (r) { return isObject(r) && r.disabled === true; }).map(function (r) {
        return { key: fieldText(r.key), value: fieldText(r.value), enabled: false };
      });
    }

    function textRows(list) {
      return (Array.isArray(list) ? list : []).filter(isObject).map(function (r) {
        return { key: fieldText(r.key), value: fieldText(r.value), enabled: !r.disabled };
      });
    }
    function formRows(list, name) {
      return (Array.isArray(list) ? list : []).filter(isObject).map(function (r) {
        var row = { key: fieldText(r.key), value: fieldText(r.value), enabled: !r.disabled, type: 'text', path: '' };
        if (r.type === 'file') {
          var src = Array.isArray(r.src) ? r.src.filter(function (s) { return typeof s === 'string'; })[0] : r.src;
          row.type = 'file'; row.value = ''; row.path = typeof src === 'string' ? src : '';
          note('file-row', name, row.key);
        }
        return row;
      });
    }
    /** A Postman body to the Jawab body fields; binary and disabled bodies come across as none, with a note. */
    function buildBody(b, method, name) {
      var out = { mode: 'none' };
      if (!isObject(b)) return out;
      if (b.disabled === true) { note('body-disabled', name); return out; }
      if (b.mode === 'raw') {
        var lang = isObject(b.options) && isObject(b.options.raw) ? b.options.raw.language : '';
        out.mode = 'raw'; out.raw = fieldText(b.raw);
        out.rawType = RAW_LANGUAGES.indexOf(lang) >= 0 ? lang : 'text';
      } else if (b.mode === 'urlencoded') {
        out.mode = 'urlencoded'; out.urlencoded = textRows(b.urlencoded);
      } else if (b.mode === 'formdata') {
        out.mode = 'formdata'; out.formdata = formRows(b.formdata, name);
      } else if (b.mode === 'graphql') {
        var g = isObject(b.graphql) ? b.graphql : {}, v = g.variables;
        out.mode = 'graphql';
        out.graphql = { query: fieldText(g.query), variables: isObject(v) || Array.isArray(v) ? JSON.stringify(v, null, 2) : fieldText(v) };
      } else if (b.mode === 'file') {
        note('body-file', name);
      }
      if (out.mode !== 'none' && (method === 'GET' || method === 'HEAD')) note('body-on-get', name);
      return out;
    }
    /** protocolProfileBehavior (on the item): followRedirects false carries over, every other key is noted by name. */
    function buildSettings(ppb, name) {
      var out = {};
      if (!isObject(ppb)) return out;
      Object.keys(ppb).forEach(function (key) {
        if (key !== 'followRedirects') note('setting', name, key);
        else if (ppb[key] === false) out.followRedirects = false;
      });
      return out;
    }

    /** An auth block that can be used: an object whose type is a non-empty string. Anything else counts as absent. */
    function authSource(a) { return isObject(a) && typeof a.type === 'string' && a.type ? a : null; }
    /** The settings of auth[auth.type] (a list of {key, value} in v2.1, an object in v2.0) as a reader that returns repaired text. */
    function authReader(a) {
      var section = Object.prototype.hasOwnProperty.call(a, a.type) ? a[a.type] : null, values = new Map();
      if (Array.isArray(section)) {
        section.forEach(function (e) { if (isObject(e) && typeof e.key === 'string' && !values.has(e.key)) values.set(e.key, e.value); });
      } else if (isObject(section)) {
        Object.keys(section).forEach(function (k) { values.set(k, section[k]); });
      }
      return function (key) { return fieldText(values.get(key)); };
    }
    /** A Postman auth block to the Jawab auth fields. Types Jawab lacks, and grants other than client credentials, are noted. */
    function buildAuth(a, name) {
      if (!a) return { type: 'none' };
      var get = authReader(a);
      switch (a.type) {
        case 'noauth': return { type: 'none' };
        case 'bearer': return { type: 'bearer', token: get('token') };
        case 'basic': return { type: 'basic', username: get('username'), password: get('password') };
        case 'apikey': return { type: 'apikey', keyName: get('key'), keyValue: get('value'), keyIn: get('in') === 'query' ? 'query' : 'header' };
        case 'oauth2':
          var grant = get('grant_type');
          if (grant && grant !== 'client_credentials') note('oauth-grant', name, grant);
          return {
            type: 'oauth2', accessToken: get('accessToken'), tokenUrl: get('accessTokenUrl'), clientId: get('clientId'),
            clientSecret: get('clientSecret'), scope: get('scope'), clientAuth: get('client_authentication') === 'header' ? 'basic' : 'body'
          };
        default:
          note('auth', name, a.type.slice(0, 30));
          return { type: 'none' };
      }
    }

    /** One request item's `request` to a request model, or null when it cannot be imported (the reason is noted). */
    function buildRequest(src, name, behavior, inherited) {
      var spec = typeof src === 'string' ? { url: src } : src;
      var method = 'GET';
      if (spec.method !== undefined && spec.method !== null && spec.method !== '') {
        method = typeof spec.method === 'string' ? spec.method.toUpperCase() : null;
        if (method === null || R.METHODS.indexOf(method) < 0) {
          note('method', name, typeof spec.method === 'string' ? method : fieldText(spec.method));
          return null;
        }
      }
      var url = urlText(spec.url, fieldText);
      if (isObject(spec.url)) url = fillPathVars(url, spec.url.variable, function (key) { note('path-var', name, key); });
      return R.normalizeRequest({
        method: method, url: url, params: disabledQueryRows(spec.url), headers: textRows(spec.header),
        body: buildBody(spec.body, method, name), auth: buildAuth(authSource(spec.auth) || inherited, name), settings: buildSettings(behavior, name)
      });
    }

    /** inherited is the nearest folder's (else the collection's) usable auth block, or null. */
    function items(list, depth, inherited) {
      if (depth > T.MAX_DEPTH) bad('folders are nested too deeply');
      var out = [];
      list.forEach(function (it) {
        if (++seen > T.MAX_NODES) bad('too many items');
        if (!isObject(it)) return;
        if (Array.isArray(it.item)) {
          var folder = { type: 'folder', id: T.newId('f'), name: nameOf(it.name, 'Untitled folder'), items: null };
          counts.folders++;
          folder.items = items(it.item, depth + 1, authSource(it.auth) || inherited);
          out.push(folder);
        } else if (typeof it.request === 'string' || isObject(it.request)) {
          var name = nameOf(it.name, 'Untitled request'), request = buildRequest(it.request, name, it.protocolProfileBehavior, inherited);
          if (!request) return;
          counts.requests++;
          out.push({ type: 'request', id: T.newId('r'), name: name, request: request });
        }
      });
      return out;
    }

    try {
      if (!isObject(doc) || !isObject(doc.info) || !Array.isArray(doc.item)) bad('not a Postman collection');
      var name = nameOf(doc.info.name, 'Untitled collection');
      return {
        ok: true, collection: { id: T.newId('c'), name: name, items: items(doc.item, 1, authSource(doc.auth)) },
        environment: null, counts: counts, notes: notes
      };
    } catch (e) {
      if (e.isImport) return { ok: false, error: e.message };
      throw e;
    }
  }

  return { detectImport: detectImport, convertPostmanCollection: convertPostmanCollection };
});
