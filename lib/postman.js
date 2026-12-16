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
  var MAX_PPB_KEYS = 50; // most protocolProfileBehavior keys read from one object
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

  /* ------------------------------------------------------------ variables */

  var MAX_VARS = 20000;       // most variable rows one file may bring in
  var ENV_NAME = 200;         // longest environment name kept
  var NOT_POSTMAN = 'Not a Jawab or Postman file.';

  /** Postman variable rows as Jawab rows. Keys come from key, else id; blank keys are dropped; at most MAX_VARS rows are kept. */
  function variableRows(list, fieldText) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && out.length < MAX_VARS; i++) {
      var r = list[i];
      if (!isObject(r)) continue;
      var key = fieldText(r.key).trim() || fieldText(r.id).trim();
      if (!key) continue;
      var row = { key: key, value: fieldText(r.value), enabled: r.disabled !== true && r.enabled !== false };
      if (r.type === 'secret') row.secret = true;
      out.push(row);
    }
    return out;
  }

  /** A description counts when it is a non-empty string or an object whose content is one. */
  function hasDescription(d) {
    return typeof d === 'string' ? d !== '' : isObject(d) && typeof d.content === 'string' && d.content !== '';
  }
  /** An event list counts when it holds a prerequest or test entry. */
  function hasScript(events) {
    return Array.isArray(events) && events.some(function (e) { return isObject(e) && (e.listen === 'prerequest' || e.listen === 'test'); });
  }

  /** Adds each distinct {{$name}} found in text to `seen`, calling onNew(name) the first time. One pass over the text. */
  function scanDynamic(text, seen, onNew) {
    if (typeof text !== 'string' || text.indexOf('{{') < 0) return;
    var re = /\{\{\s*(\$[A-Za-z]\w*)\s*\}\}/g, m;
    while ((m = re.exec(text)) !== null) {
      if (!seen.has(m[1])) { seen.add(m[1]); onNew(m[1]); }
    }
  }

  /** The strings of a converted request that can carry a {{$name}}, in reading order. */
  function requestTexts(req) {
    var out = [req.url];
    (req.headers || []).forEach(function (r) { out.push(r.value); });
    (req.params || []).forEach(function (r) { out.push(r.value); });
    var b = req.body || {};
    if (b.mode === 'raw') out.push(b.raw);
    else if (b.mode === 'urlencoded') (b.urlencoded || []).forEach(function (r) { out.push(r.value); });
    else if (b.mode === 'formdata') (b.formdata || []).forEach(function (r) { out.push(r.value); });
    else if (b.mode === 'graphql' && b.graphql) out.push(b.graphql.query, b.graphql.variables);
    return out;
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
    // the scheme is the leading letters of the protocol ('https:' or 'https://' give https); a start-anchored match cannot backtrack
    var scheme = typeof u.protocol === 'string' ? /^[a-z][a-z0-9+.-]*/i.exec(u.protocol) : null;
    if (host) out = (scheme ? scheme[0] + '://' : '') + host + (port ? ':' + port : '');
    if (path) out += '/' + path;
    var q = (Array.isArray(u.query) ? u.query : []).filter(function (r) { return isObject(r) && r.disabled !== true; }).map(function (r) {
      return r.value === null || r.value === undefined ? fieldText(r.key) : fieldText(r.key) + '=' + fieldText(r.value);
    });
    return q.length ? out + '?' + q.join('&') : out;
  }

  /**
   * The host in a URL text: between :// (or the start) and the next / \ ? or #, lower-cased, without user@ and :port. A backslash ends
   * it as a slash does, because the URL parser a request is sent with reads "https://a.example\@b.example/" as the host a.example.
   */
  function hostOf(text) {
    var at = text.indexOf('://'), start = 0;
    if (at > 0 && /^[a-z][a-z0-9+.-]*$/i.test(text.slice(0, at))) start = at + 3;
    var rest = text.slice(start), end = rest.search(/[/\\?#]/);
    var auth = end < 0 ? rest : rest.slice(0, end);
    auth = auth.slice(auth.lastIndexOf('@') + 1);
    var colon = auth.lastIndexOf(':');
    if (colon >= 0 && /^\d*$/.test(auth.slice(colon + 1))) auth = auth.slice(0, colon);
    return auth.toLowerCase();
  }
  /** True when url.raw (which is used) and the host parts name different hosts. Not checked when either holds a {{variable}}. */
  function hostsDisagree(raw, parts) {
    if (!raw || !parts || raw.indexOf('{{') >= 0 || parts.indexOf('{{') >= 0) return false;
    return hostOf(raw) !== parts.toLowerCase();
  }

  /**
   * Writes url.variable values over `:key` path segments. Only the path part is searched (after the scheme and
   * authority, before ? or #), so a port or a scheme is never touched. A value is written as text (a number or boolean counts);
   * ? and # in it are percent-encoded so the value cannot cut the path or start a query (a / stays, as in Postman).
   * Returns the new URL; keys left unresolved (no value, or an empty one) go to onKept.
   */
  function fillPathVars(url, rows, fieldText, onKept) {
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
      var v = fieldText(values.get(seg.slice(1)));
      if (v !== '') return v.replace(/[?#]/g, function (c) { return c === '?' ? '%3F' : '%23'; });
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

    /** Header rows. v2.0 may give them as one string, "Key: value" per line; a line without a colon or with an empty key is skipped. */
    function headerRows(list) {
      if (typeof list !== 'string') return textRows(list);
      var out = [], lines = list.split('\n');
      for (var i = 0; i < lines.length; i++) {
        var l = lines[i], at = l.indexOf(':');
        if (at < 0) continue;
        var key = l.slice(0, at).trim();
        if (key) out.push({ key: key, value: l.slice(at + 1).trim(), enabled: true });
      }
      return out;
    }
    function textRows(list) {
      return (Array.isArray(list) ? list : []).filter(isObject).map(function (r) {
        return { key: fieldText(r.key), value: fieldText(r.value), enabled: !r.disabled };
      });
    }
    function formRows(list, name) {
      return (Array.isArray(list) ? list : []).filter(isObject).map(function (r) {
        var row = { key: fieldText(r.key), value: fieldText(r.value), enabled: !r.disabled, type: 'text', path: '' };
        // a file row keeps its key but never its path: the file is untrusted, and on Send Jawab would upload whatever is at that path
        if (r.type === 'file') { row.type = 'file'; row.value = ''; note('file-row', name, row.key); }
        if (fieldText(r.contentType) !== '') note('setting', name, 'contentType');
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
        var vars = fieldText(v);
        if (isObject(v) || Array.isArray(v)) {
          try { vars = JSON.stringify(v, null, 2); } catch (e) { vars = ''; } // nested too deeply to write out
        }
        out.graphql = { query: fieldText(g.query), variables: vars };
      } else if (b.mode === 'file') {
        note('body-file', name);
      } else if (typeof b.mode === 'string' && b.mode && b.mode !== 'none') {
        note('body-file', name, b.mode); // a mode this converter does not know (binary, say): the body is dropped
      }
      if (out.mode !== 'none' && (method === 'GET' || method === 'HEAD')) note('body-on-get', name);
      return out;
    }
    /**
     * One node's protocolProfileBehavior (the collection's, a folder's or a request's). followRedirects is the only key Jawab has:
     * the value returned is the node's own boolean, else its parent's, so the nearest wins and it is what gets passed down the tree.
     * Every other key is noted once, against the node that declares it, never again for each request below it: a few folders with
     * many keys above thousands of requests would otherwise make millions of notes out of a small file. Only the first MAX_PPB_KEYS
     * keys of one object are read (real files hold a handful). Keys are only ever used as names, so __proto__ is harmless here.
     */
    function redirectsOf(own, parent, name) {
      if (!isObject(own)) return parent;
      var keys = Object.keys(own), follow = parent;
      for (var i = 0; i < keys.length && i < MAX_PPB_KEYS; i++) {
        if (keys[i] !== 'followRedirects') note('setting', name, keys[i]);
        else if (typeof own[keys[i]] === 'boolean') follow = own[keys[i]];
      }
      return follow;
    }
    /** Jawab follows redirects unless told not to, so only an inherited or own false is carried over. */
    function buildSettings(follow) { return follow === false ? { followRedirects: false } : {}; }

    /** An auth block that can be used: an object whose type is a non-empty string other than inherit. Anything else counts as absent. */
    function authSource(a) { return isObject(a) && typeof a.type === 'string' && a.type && a.type.toLowerCase() !== 'inherit' ? a : null; }
    /** The settings of auth[auth.type] (a list of {key, value} in v2.1, an object in v2.0) as a reader that returns repaired text. */
    function authReader(a) {
      var section = Object.prototype.hasOwnProperty.call(a, a.type) ? a[a.type] : null, values = new Map();
      if (Array.isArray(section)) { // a repeated key: the first one wins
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
          var addTo = get('addTokenTo').trim(), prefix = get('headerPrefix').trim();
          if (addTo && addTo !== 'header') note('setting', name, 'addTokenTo');
          if (prefix && prefix !== 'Bearer') note('setting', name, 'headerPrefix');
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
    function buildRequest(src, name, behavior, follow, inherited) {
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
      if (isObject(spec.url) && typeof spec.url.raw === 'string' && hostsDisagree(spec.url.raw, joinParts(spec.url.host, '.', fieldText))) note('setting', name, 'url.raw');
      if (isObject(spec.url)) url = fillPathVars(url, spec.url.variable, fieldText, function (key) { note('path-var', name, key); });
      return R.normalizeRequest({
        method: method, url: url, params: disabledQueryRows(spec.url), headers: headerRows(spec.header),
        body: buildBody(spec.body, method, name), auth: buildAuth(authSource(spec.auth) || inherited, name), settings: buildSettings(redirectsOf(behavior, follow, name))
      });
    }

    /** Notes for what a folder, request or the collection carries that Jawab drops: scripts, descriptions and scoped variables. */
    function noteExtras(name, events, descriptions, scoped) {
      if (hasScript(events)) note('script', name);
      if (descriptions.some(hasDescription)) note('description', name);
      if (Array.isArray(scoped) && scoped.length) note('scoped-var', name);
    }
    /** One 'dynamic-var' note per distinct {{$name}} in the converted request's text. */
    function noteDynamicVars(request, name) {
      var names = new Set();
      requestTexts(request).forEach(function (text) { scanDynamic(text, names, function (n) { note('dynamic-var', name, n); }); });
    }

    /** inherited is the nearest folder's (else the collection's) usable auth block, or null; behavior is the merged protocolProfileBehavior above. */
    function items(list, depth, inherited, follow) {
      if (depth > T.MAX_DEPTH) bad('folders are nested too deeply');
      var out = [];
      list.forEach(function (it) {
        if (++seen > T.MAX_NODES) bad('too many items');
        if (!isObject(it)) return;
        if (Array.isArray(it.item)) {
          var folder = { type: 'folder', id: T.newId('f'), name: nameOf(it.name, 'Untitled folder'), items: null };
          counts.folders++;
          noteExtras(folder.name, it.event, [it.description], it.variable);
          folder.items = items(it.item, depth + 1, authSource(it.auth) || inherited, redirectsOf(it.protocolProfileBehavior, follow, folder.name));
          out.push(folder);
        } else if (typeof it.request === 'string' || isObject(it.request)) {
          var name = nameOf(it.name, 'Untitled request'), request = buildRequest(it.request, name, it.protocolProfileBehavior, follow, inherited);
          if (!request) return;
          counts.requests++;
          noteExtras(name, it.event, [it.description, isObject(it.request) ? it.request.description : null], it.variable);
          if (Array.isArray(it.response)) it.response.forEach(function () { note('response', name); });
          noteDynamicVars(request, name);
          out.push({ type: 'request', id: T.newId('r'), name: name, request: request });
        }
      });
      return out;
    }

    try {
      if (!isObject(doc) || !isObject(doc.info) || !Array.isArray(doc.item)) bad('not a Postman collection');
      var name = nameOf(doc.info.name, 'Untitled collection');
      noteExtras('', doc.event, [doc.info.description], null);
      if (Array.isArray(doc.variable) && doc.variable.length > MAX_VARS) bad('too many variables');
      var tree = items(doc.item, 1, authSource(doc.auth), redirectsOf(doc.protocolProfileBehavior, undefined, name)), vars = variableRows(doc.variable, fieldText);
      return {
        ok: true, collection: { id: T.newId('c'), name: name, items: tree },
        environment: vars.length ? { id: T.newId('env'), name: name, vars: vars } : null, counts: counts, notes: notes
      };
    } catch (e) {
      if (e.isImport) return { ok: false, error: e.message };
      throw e;
    }
  }

  /**
   * doc is parsed JSON of a Postman environment or globals file. Returns {ok:false, error} or
   * {ok:true, scope:'environment'|'globals', environment:{id, name, vars}, emptyValues, notes}.
   */
  function convertPostmanEnvironment(doc) {
    var T = lib('tree'), fieldText = lib('request').fieldText;
    if (!isObject(doc) || !Array.isArray(doc.values)) return { ok: false, error: NOT_POSTMAN };
    if (doc.values.length > MAX_VARS) return { ok: false, error: 'too many variables' };
    var vars = variableRows(doc.values, fieldText);
    var name = typeof doc.name === 'string' && doc.name.trim() ? doc.name.slice(0, ENV_NAME) : 'Imported environment';
    return {
      ok: true, scope: doc._postman_variable_scope === 'globals' ? 'globals' : 'environment',
      environment: { id: T.newId('env'), name: name, vars: vars },
      emptyValues: vars.filter(function (r) { return r.enabled && r.value === ''; }).length, notes: []
    };
  }

  /**
   * Adds incoming rows to the existing globals without touching what is there. A key already present (or repeated in
   * incoming) is skipped and listed in `kept`. Returns {rows, added, kept}; `existing` is not changed.
   */
  function mergeGlobals(existing, incoming) {
    var rows = Array.isArray(existing) ? existing.slice() : [], names = new Set(), kept = [], added = 0;
    rows.forEach(function (r) { if (isObject(r) && typeof r.key === 'string') names.add(r.key.trim()); });
    (Array.isArray(incoming) ? incoming : []).forEach(function (r) {
      if (!isObject(r) || typeof r.key !== 'string') return;
      var key = r.key.trim();
      if (!key) return;
      if (names.has(key)) { kept.push(key); return; }
      names.add(key); rows.push(Object.assign({}, r, { key: key })); added++;
    });
    return { rows: rows, added: added, kept: kept };
  }

  /**
   * The keys (trimmed, once each, in incoming order) that an enabled row of `vars` shares with an enabled row of `globals`.
   * Jawab reads Globals first and the active environment on top, so these are the Globals an activated environment overrides.
   */
  function overriddenGlobals(globals, vars) {
    var have = new Set(), out = [], done = new Set();
    function usable(r) { return isObject(r) && typeof r.key === 'string' && r.enabled !== false && r.key.trim() !== ''; }
    (Array.isArray(globals) ? globals : []).forEach(function (r) { if (usable(r)) have.add(r.key.trim()); });
    (Array.isArray(vars) ? vars : []).forEach(function (r) {
      if (!usable(r)) return;
      var key = r.key.trim();
      if (have.has(key) && !done.has(key)) { done.add(key); out.push(key); }
    });
    return out;
  }

  /* ------------------------------------------------------------ summary */

  var SHOWN_TEXT = 60;  // longest name or detail put into a summary line
  var DEFAULT_CAP = 12; // most summary lines shown

  /** Text as a summary shows it: non-strings are empty, and a text over SHOWN_TEXT becomes its first 59 characters plus an ellipsis. */
  function shown(v) {
    var s = typeof v === 'string' ? v : '';
    return s.length > SHOWN_TEXT ? s.slice(0, SHOWN_TEXT - 1) + '…' : s;
  }

  /** Kinds listed one line per note, in output order. */
  var LISTED = [
    ['method', function (n, d) { return '"' + n + '" uses the method ' + d + ': skipped'; }],
    ['auth', function (n, d) { return '"' + n + '" used ' + d + ' auth: set to No auth'; }],
    ['oauth-grant', function (n, d) { return '"' + n + '" used the OAuth 2 grant ' + d + ': Jawab only does client credentials'; }],
    ['body-file', function (n) { return '"' + n + '" had a binary file body: body removed'; }],
    ['body-disabled', function (n) { return '"' + n + '" had a disabled body: body removed'; }],
    ['body-on-get', function (n) { return '"' + n + '" has a body, which Jawab does not send on GET or HEAD'; }],
    ['setting', function (n, d) { return '"' + n + '" used the setting ' + d + ', which Jawab does not have'; }],
    ['path-var', function (n, d) { return '"' + n + '" has the path variable :' + d + ' with no value: left in the URL'; }]
  ];
  /** Kinds that become one line holding their count (dynamic-var gets one such line per distinct detail), in output order. */
  var COUNTED = [
    ['file-row', function (c) { return 'File uploads: ' + (c === 1 ? '1 form field needs its file chosen again' : c + ' form fields need their files chosen again'); }],
    ['dynamic-var', null],
    ['script', function (c) { return 'Scripts: ' + c + (c === 1 ? ' item' : ' items') + ' had pre-request or test scripts'; }],
    ['response', function (c) { return 'Saved responses: ' + c; }],
    ['description', function (c) { return 'Descriptions: ' + c; }],
    ['scoped-var', function (c) { return 'Folder or request variables: ' + c + (c === 1 ? ' item' : ' items'); }],
    ['name-cut', function (c) { return 'Names cut to 200 characters: ' + c; }]
  ];

  /**
   * Notes from a convert function as the lines a person reads, grouped by kind. Past `cap` lines the first cap - 1 are kept
   * and the last line is 'and N more'. One pass; only the lines that can be shown are kept, but every line is counted.
   */
  function summarizeNotes(notes, cap) {
    if (!Array.isArray(notes)) return [];
    if (!Number.isInteger(cap) || cap < 2) cap = DEFAULT_CAP;
    var listed = new Map(), counts = new Map(), dynamic = new Map();
    LISTED.forEach(function (k) { listed.set(k[0], { count: 0, first: [] }); });
    COUNTED.forEach(function (k) { counts.set(k[0], 0); });
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (!isObject(n) || typeof n.kind !== 'string') continue;
      var slot = listed.get(n.kind);
      if (slot) {
        slot.count++;
        if (slot.first.length < cap) slot.first.push(n);
      } else if (n.kind === 'dynamic-var') {
        var detail = shown(n.detail);
        dynamic.set(detail, (dynamic.get(detail) || 0) + 1);
      } else if (counts.has(n.kind)) {
        counts.set(n.kind, counts.get(n.kind) + 1);
      }
    }
    var lines = [], total = 0;
    LISTED.forEach(function (k) {
      var slot = listed.get(k[0]);
      total += slot.count;
      slot.first.forEach(function (n) { lines.push(k[1](shown(n.name), shown(n.detail))); });
    });
    COUNTED.forEach(function (k) {
      if (k[0] === 'dynamic-var') {
        total += dynamic.size;
        var shownSoFar = 0;
        dynamic.forEach(function (c, detail) {
          if (shownSoFar++ < cap) lines.push('{{' + detail + '}} is a Postman built-in: used in ' + c + (c === 1 ? ' request' : ' requests'));
        });
      } else if (counts.get(k[0]) > 0) {
        total++;
        lines.push(k[1](counts.get(k[0])));
      }
    });
    if (total <= cap) return lines;
    return lines.slice(0, cap - 1).concat('and ' + (total - (cap - 1)) + ' more');
  }

  return {
    detectImport: detectImport, convertPostmanCollection: convertPostmanCollection, convertPostmanEnvironment: convertPostmanEnvironment,
    mergeGlobals: mergeGlobals, overriddenGlobals: overriddenGlobals, summarizeNotes: summarizeNotes, shown: shown
  };
});
