/* Request model: defaults, variable resolution, auto headers and conversion to an executor spec. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  var METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
  var DEFAULT_TIMEOUT_MS = 30000;
  var MAX_TIMEOUT_MS = 3600000; // one hour: the most the request bridge accepts (lib/host.js)

  /**
   * Read a request timeout that a person typed or a file held: whole milliseconds from 0 (no timeout) to
   * MAX_TIMEOUT_MS. A number in any notation ("1e3", "1500.4") is rounded, and a positive one never rounds down
   * to 0. Above the maximum it is clamped. Anything else (empty, negative, not a number) is refused:
   * { ok: false } with the default in `ms`, so a caller that must have a value still gets a usable one.
   */
  function readTimeout(value) {
    var n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!isFinite(n) || n < 0) return { ok: false, ms: DEFAULT_TIMEOUT_MS, clamped: false };
    if (n > MAX_TIMEOUT_MS) return { ok: true, ms: MAX_TIMEOUT_MS, clamped: true };
    return { ok: true, ms: n > 0 ? Math.max(1, Math.round(n)) : 0, clamped: false };
  }
  var RAW_TYPES = {
    json: 'application/json', xml: 'application/xml', text: 'text/plain',
    html: 'text/html', javascript: 'application/javascript'
  };
  var URLENCODED = 'application/x-www-form-urlencoded';

  function defaultRequest() {
    return {
      method: 'GET',
      url: '',
      params: [],
      headers: [],
      body: { mode: 'none', rawType: 'json', raw: '', urlencoded: [], formdata: [], graphql: { query: '', variables: '', operationName: '' } },
      auth: {
        type: 'none', token: '', username: '', password: '', keyName: '', keyValue: '', keyIn: 'header',
        tokenUrl: '', clientId: '', clientSecret: '', scope: '', clientAuth: 'body', accessToken: '', tokenInfo: ''
      },
      settings: { timeoutMs: DEFAULT_TIMEOUT_MS, followRedirects: true },
      extract: [] // rows {enabled, variable, source, expr, scope}: variables set from the response (see lib/extract.js)
    };
  }

  function isPlain(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function mergeInto(def, src) {
    if (!isPlain(src)) return def;
    Object.keys(def).forEach(function (k) {
      if (!(k in src) || src[k] === undefined || src[k] === null) return;
      if (isPlain(def[k])) def[k] = mergeInto(def[k], src[k]);
      else if (Array.isArray(def[k])) { if (Array.isArray(src[k])) def[k] = src[k]; }
      else if (typeof def[k] === typeof src[k]) def[k] = src[k];
    });
    return def;
  }
  var AUTH_TYPES = ['none', 'bearer', 'basic', 'apikey', 'oauth2'];
  var BODY_MODES = ['none', 'raw', 'urlencoded', 'formdata', 'graphql'];

  /** Text of a row field: strings as they are, numbers and booleans as text, anything else (null, objects, lists) empty. */
  function fieldText(v) { return typeof v === 'string' ? v : (typeof v === 'number' || typeof v === 'boolean') ? String(v) : ''; }

  /**
   * Row lists come from files (the stored draft, a collection, an import) and the editors read row.key, row.value and
   * so on without looking again. Entries that are not objects are dropped and a row with a field of the wrong type is
   * replaced by a repaired copy. A list that is already fine is returned as it is, rows untouched.
   */
  function cleanRows(list, isFine, repair) {
    if (!Array.isArray(list)) return [];
    return list.every(isFine) ? list : list.filter(isPlain).map(function (r) { return isFine(r) ? r : repair(r); });
  }
  function kvFine(typed) {
    return function (r) {
      return isPlain(r) && typeof r.key === 'string' && typeof r.value === 'string' && typeof r.enabled === 'boolean' &&
        (!typed || ((r.type === 'text' || r.type === 'file') && typeof r.path === 'string'));
    };
  }
  function kvRepair(typed) {
    return function (r) {
      var o = Object.assign({}, r, { key: fieldText(r.key), value: fieldText(r.value), enabled: r.enabled !== false });
      if (typed) { o.type = r.type === 'file' ? 'file' : 'text'; o.path = fieldText(r.path); }
      return o;
    };
  }
  function knownSource(s) { return lib('extract').EXTRACT_SOURCES.indexOf(s) >= 0; }
  function extractFine(r) {
    return isPlain(r) && typeof r.variable === 'string' && typeof r.expr === 'string' && typeof r.enabled === 'boolean' &&
      knownSource(r.source) && (r.scope === 'environment' || r.scope === 'globals');
  }
  function extractRepair(r) {
    return Object.assign({}, r, {
      enabled: r.enabled !== false, variable: fieldText(r.variable), expr: fieldText(r.expr),
      source: knownSource(r.source) ? r.source : 'json', scope: r.scope === 'globals' ? 'globals' : 'environment'
    });
  }

  /**
   * Fill a partial/legacy object (the stored draft, a collection or import file, parseCurl) up to a complete request model.
   * What comes back is safe for the editors and for buildSpec whatever the file held: known method, auth type and body
   * mode, and row lists that hold only well-formed rows.
   */
  function normalizeRequest(partial) {
    var m = mergeInto(defaultRequest(), partial);
    if (METHODS.indexOf(m.method) < 0) m.method = 'GET';
    if (AUTH_TYPES.indexOf(m.auth.type) < 0) m.auth.type = 'none';
    if (m.auth.keyIn !== 'query') m.auth.keyIn = 'header';
    if (BODY_MODES.indexOf(m.body.mode) < 0) m.body.mode = 'none';
    if (!Object.prototype.hasOwnProperty.call(RAW_TYPES, m.body.rawType)) m.body.rawType = 'json';
    m.params = cleanRows(m.params, kvFine(false), kvRepair(false));
    m.headers = cleanRows(m.headers, kvFine(false), kvRepair(false));
    m.body.urlencoded = cleanRows(m.body.urlencoded, kvFine(false), kvRepair(false));
    m.body.formdata = cleanRows(m.body.formdata, kvFine(true), kvRepair(true));
    m.extract = cleanRows(m.extract, extractFine, extractRepair);
    m.settings.timeoutMs = readTimeout(m.settings.timeoutMs).ms;
    return m;
  }

  function mapStrings(v, fn) {
    if (typeof v === 'string') return fn(v);
    if (Array.isArray(v)) return v.map(function (x) { return mapStrings(x, fn); });
    if (isPlain(v)) { var o = {}; Object.keys(v).forEach(function (k) { o[k] = mapStrings(v[k], fn); }); return o; }
    return v;
  }

  function normalizeUrl(url) {
    url = String(url || '').trim();
    if (url === '') return '';
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : 'http://' + url;
  }

  /** Deep copy with {{vars}} resolved in every string; URL gets a default http:// scheme when missing. */
  function resolveModel(model, vars) {
    var r = mapStrings(model, function (s) { return lib('vars').resolveVars(s, vars); });
    r.url = normalizeUrl(r.url);
    return r;
  }

  /**
   * Does this request have a body that will not go out? GET and HEAD are sent without one (the network layer refuses a
   * body on them), whatever the Body tab holds. Everything that describes what is sent asks here, so the request, the
   * automatic headers, the unresolved-variable warning and the cURL export agree.
   */
  function bodyNotSent(model) {
    return !!model && (model.method === 'GET' || model.method === 'HEAD') && !!model.body && model.body.mode !== 'none';
  }
  var NO_BODY = { mode: 'none' };

  function activeRows(rows) {
    return (rows || []).filter(function (r) { return r && r.enabled !== false && String(r.key || '').trim() !== ''; });
  }

  /** Distinct unresolved variable names across every part of the request that will actually be sent. */
  function collectUnresolved(model, vars) {
    var V = lib('vars'), out = [], seen = new Set(); // a Set, not out.indexOf: quadratic in the number of names (issue 58)
    function scan(s) { V.findUnresolved(s, vars).forEach(function (n) { if (!seen.has(n)) { seen.add(n); out.push(n); } }); }
    scan(model.url);
    activeRows(model.headers).forEach(function (r) { scan(r.key); scan(r.value); });
    var b = bodyNotSent(model) ? NO_BODY : model.body; // variables in a body that is not sent are not "missing"
    if (b.mode === 'raw') scan(b.raw);
    if (b.mode === 'graphql') { scan(b.graphql.query); scan(b.graphql.variables); scan(b.graphql.operationName); }
    if (b.mode === 'urlencoded') activeRows(b.urlencoded).forEach(function (r) { scan(r.key); scan(r.value); });
    if (b.mode === 'formdata') activeRows(b.formdata).forEach(function (r) { scan(r.key); scan(r.type === 'file' ? r.path : r.value); });
    var a = model.auth;
    var byType = { bearer: ['token'], basic: ['username', 'password'], apikey: ['keyName', 'keyValue'], oauth2: ['accessToken'] };
    var fields = Object.prototype.hasOwnProperty.call(byType, a.type) ? byType[a.type] : []; // not byType[a.type] alone: "constructor" would find a function
    fields.forEach(function (f) { scan(a[f]); });
    return out;
  }

  function b64(s) {
    return typeof Buffer !== 'undefined' ? Buffer.from(s, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(s)));
  }

  /** {header:[k,v]|null, query:[k,v]|null} produced by the Auth tab (model must be resolved). */
  function authParts(auth) {
    var out = { header: null, query: null };
    if (auth.type === 'bearer' && auth.token) out.header = ['Authorization', 'Bearer ' + auth.token];
    else if (auth.type === 'oauth2' && auth.accessToken) out.header = ['Authorization', 'Bearer ' + auth.accessToken];
    else if (auth.type === 'basic' && (auth.username || auth.password)) out.header = ['Authorization', 'Basic ' + b64(auth.username + ':' + auth.password)];
    else if (auth.type === 'apikey' && auth.keyName) {
      if (auth.keyIn === 'query') out.query = [auth.keyName, auth.keyValue];
      else out.header = [auth.keyName, auth.keyValue];
    }
    return out;
  }

  /**
   * Headers added automatically (greyed in the UI). sent:false = display only (multipart boundary
   * is generated by fetch). A header the user set manually always wins.
   */
  function autoHeaders(model) {
    var list = [];
    var user = {};
    activeRows(model.headers).forEach(function (r) { user[String(r.key).trim().toLowerCase()] = true; });
    var b = bodyNotSent(model) ? NO_BODY : model.body; // no body, so no Content-Type for it
    if (!user['content-type']) {
      if (b.mode === 'raw') list.push({ key: 'Content-Type', value: RAW_TYPES[b.rawType] || 'text/plain', sent: true });
      else if (b.mode === 'graphql') list.push({ key: 'Content-Type', value: RAW_TYPES.json, sent: true });
      else if (b.mode === 'urlencoded') list.push({ key: 'Content-Type', value: URLENCODED, sent: true });
      else if (b.mode === 'formdata') list.push({ key: 'Content-Type', value: 'multipart/form-data; boundary=<calculated>', sent: false });
    }
    var a = authParts(model.auth).header;
    if (a && !user[a[0].toLowerCase()]) list.push({ key: a[0], value: a[1], sent: true });
    return list;
  }

  /** The User-Agent the app sends when a request sets none: "Jawab/0.5.3" (just "Jawab" when the version is not known). */
  function userAgent(version) {
    var v = typeof version === 'string' ? version.trim().replace(/^v/, '') : '';
    return /^[0-9A-Za-z.+-]{1,40}$/.test(v) ? 'Jawab/' + v : 'Jawab';
  }

  /**
   * Headers every request carries without a row or a tab asking for them (issue 45): the app's User-Agent, and what the
   * network layer (fetch) adds. Shown greyed in the Headers tab, never part of the spec or of a cURL export. A row of the
   * user's with the same name replaces the default and is left out here. fixed:true = fetch sets it whatever the request
   * says. Host, Connection and Content-Length are added as well and depend on the request, so they are not listed.
   * Accept-Encoding depends on the scheme: fetch offers Brotli over https only. Not covered: a Range row makes fetch send
   * "identity" there, and a conditional row (If-None-Match and the like) makes it add Cache-Control and Pragma: no-cache.
   * The model must be resolved (resolveModel).
   */
  function networkHeaders(model, version) {
    var user = {};
    activeRows(model.headers).forEach(function (r) { user[String(r.key).trim().toLowerCase()] = true; });
    var auth = authParts(model.auth).header; // an API key or token sent under one of these names replaces the default too
    if (auth) user[String(auth[0]).trim().toLowerCase()] = true;
    var https = /^https:/i.test(normalizeUrl(model.url) || '');
    var defaults = [['Accept', '*/*'], ['Accept-Language', '*'], ['Accept-Encoding', https ? 'br, gzip, deflate' : 'gzip, deflate'], ['Sec-Fetch-Mode', 'cors', true]];
    var list = [];
    [['User-Agent', userAgent(version)]].concat(defaults).forEach(function (d) {
      if (d[2]) list.push({ key: d[0], value: d[1], fixed: true });
      else if (!user[d[0].toLowerCase()]) list.push({ key: d[0], value: d[1] });
    });
    return list;
  }

  /**
   * "user:password@" in front of the host (issue 46). The network layer (fetch) refuses a URL that has it, and its error
   * repeats the whole URL, so callers take it out first. Returns null when there is none, otherwise the URL without it
   * (everything else as written) and the two parts percent-decoded, as curl reads them. The credentials end at the last
   * "@" of the authority; an "@" in the path, the query or the fragment is not one. Read from the text, not with
   * new URL(), so a URL the parser would rewrite or refuse keeps its spelling; the few forms only the parser sees as
   * credentials ("http:///user@host") are refused by the executor instead.
   */
  var URL_CREDENTIALS = /^(\s*(?:[a-z][a-z0-9+.-]*:\/\/)?)([^/?#\\]*)@/i;
  function pctDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  function splitUrlCredentials(url) {
    url = typeof url === 'string' ? url : '';
    var m = URL_CREDENTIALS.exec(url);
    if (!m) return null;
    var i = m[2].indexOf(':');
    var user = i < 0 ? m[2] : m[2].slice(0, i), pass = i < 0 ? '' : m[2].slice(i + 1);
    if (user === '' && pass === '') return null; // "http://@host/" names nobody: fetch takes it as it is
    var rest = url.slice(m[0].length);
    // No host after the "@" ("http://u:p@/evil.test/x"): not a URL anyone can send. Taking the credentials out would make it
    // one ("http:///evil.test/x" is read as the host evil.test), so it is left alone and stays refused.
    if (rest === '' || /^[/\\?#]/.test(rest)) return null;
    return { url: m[1] + rest, username: pctDecode(user), password: pctDecode(pass) };
  }

  /**
   * What the app does with credentials in the URL before it sends, shows the automatic headers or copies a cURL command
   * (issue 46): they leave the URL and go out as Basic auth, as curl sends them. Something that already puts an
   * Authorization header on the request wins, as -u does in curl: an Authorization row, or an Auth tab that sends one.
   * An Auth tab that sends nothing becomes Basic (so the header is named in spec.authHeaders); with an API key under
   * another name or in the query both go out, the credentials as a header row. The model must be resolved; it is not
   * changed, and comes back itself when the URL has no credentials. The MCP server does not call this: it refuses
   * such URLs (lib/allowlist.js).
   */
  /** Does the URL parser agree: the first URL has credentials, the second has none, and both name the same scheme and host? */
  function sameTargetWithout(before, after) {
    try {
      var a = new URL(before), b = new URL(after);
      return !!(a.username || a.password) && !b.username && !b.password && a.protocol === b.protocol && a.host === b.host;
    } catch (e) { return false; } // one of them is not a URL: nothing is taken out, and the send is refused as before
  }

  function liftUrlCredentials(model) {
    var c = splitUrlCredentials(model && model.url);
    // Only when the request then goes to the very host the URL named. Anything else (a URL that is not valid as written,
    // credentials only the parser sees) comes back untouched: the bridge or the executor refuses it.
    if (!c || !sameTargetWithout(model.url, c.url)) return model;
    var out = Object.assign({}, model, { url: c.url });
    var isAuthz = function (name) { return String(name).trim().toLowerCase() === 'authorization'; };
    var parts = authParts(model.auth);
    if (activeRows(model.headers).some(function (r) { return isAuthz(r.key); }) || (parts.header && isAuthz(parts.header[0]))) return out;
    if (!parts.header && !parts.query) out.auth = Object.assign({}, model.auth, { type: 'basic', username: c.username, password: c.password });
    else out.headers = (model.headers || []).concat([{ key: 'Authorization', value: 'Basic ' + b64(c.username + ':' + c.password), enabled: true }]);
    return out;
  }

  /** Problem that must stop a send / cURL export (GraphQL variables that are not a JSON object), or '' when fine. Model must be resolved. */
  function bodyError(model) {
    var b = model && model.body;
    if (bodyNotSent(model)) return '';
    if (b && b.mode === 'graphql') return lib('graphql').buildGraphqlPayload(b.graphql).error || '';
    return '';
  }

  /** Executor spec from a RESOLVED model (see resolveModel). */
  function buildSpec(model) {
    var U = lib('urlparams');
    var url = normalizeUrl(model.url);
    var q = authParts(model.auth).query;
    if (q && url) {
      var s = U.splitUrl(url);
      var base = s.base + (s.hasQuery ? '?' + s.query : '');
      var sep = base.indexOf('?') < 0 ? '?' : (/[?&]$/.test(base) ? '' : '&');
      url = base + sep + U.encodeQueryPart(q[0]) + '=' + U.encodeQueryPart(q[1]) + s.hash;
    }
    var headers = activeRows(model.headers).map(function (r) { return [String(r.key).trim(), String(r.value)]; });
    autoHeaders(model).forEach(function (h) { if (h.sent) headers.push([h.key, h.value]); });
    // The header the Auth tab defines, by name: the executor leaves it behind when a redirect leads to another origin, even when the name gives
    // nothing away ("X-Tenant-Ref"). Named also when a row of the Headers tab with the same name replaced it: that row carries a credential too.
    var authHeader = authParts(model.auth).header;
    var authHeaders = authHeader ? [authHeader[0]] : [];
    var b = bodyNotSent(model) ? NO_BODY : model.body, body = { mode: 'none' };
    if (b.mode === 'raw') body = { mode: 'raw', raw: b.raw };
    else if (b.mode === 'graphql') body = { mode: 'raw', raw: lib('graphql').buildGraphqlPayload(b.graphql).text }; // invalid variables: see bodyError (callers block the send)
    else if (b.mode === 'urlencoded') body = { mode: 'urlencoded', fields: activeRows(b.urlencoded).map(function (r) { return { key: r.key, value: r.value }; }) };
    else if (b.mode === 'formdata') body = {
      mode: 'formdata',
      fields: activeRows(b.formdata).map(function (r) {
        return r.type === 'file' ? { key: r.key, type: 'file', path: r.path || '', value: r.value || '' } : { key: r.key, type: 'text', value: r.value };
      })
    };
    return {
      method: model.method, url: url, headers: headers, body: body,
      timeoutMs: model.settings.timeoutMs, followRedirects: model.settings.followRedirects, authHeaders: authHeaders
    };
  }

  function canonRows(rows, typed) {
    return (rows || []).filter(function (r) { return r && (r.key || r.value || r.path); }).map(function (r) {
      var o = { key: r.key || '', value: r.value || '', enabled: r.enabled !== false };
      if (typed) { o.type = r.type === 'file' ? 'file' : 'text'; o.path = r.path || ''; }
      return o;
    });
  }

  function canonExtract(rows) {
    return (rows || []).filter(function (r) { return r && (r.variable || r.expr); }).map(function (r) {
      return {
        enabled: r.enabled !== false, variable: r.variable || '', source: r.source || 'json', expr: r.expr || '',
        scope: r.scope === 'globals' ? 'globals' : 'environment'
      };
    });
  }

  /**
   * Stable JSON for dirty-checking: normalised, with the trailing empty editor rows dropped and
   * enabled params omitted (they are derived from the URL; only disabled ones carry extra data).
   */
  function requestFingerprint(model) {
    var m = normalizeRequest(JSON.parse(JSON.stringify(model || {})));
    return JSON.stringify({
      method: m.method, url: m.url,
      params: canonRows((m.params || []).filter(function (r) { return r.enabled === false; })),
      headers: canonRows(m.headers),
      body: { mode: m.body.mode, rawType: m.body.rawType, raw: m.body.raw, graphql: m.body.graphql, urlencoded: canonRows(m.body.urlencoded), formdata: canonRows(m.body.formdata, true) },
      auth: m.auth, settings: m.settings, extract: canonExtract(m.extract)
    });
  }

  /** Default name for a saved request: "METHOD /path" (scheme, host and a leading {{var}} dropped). */
  function requestTitle(model) {
    var u = String((model && model.url) || '').trim();
    u = u.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').replace(/^\{\{[^{}]*\}\}(?=[/?#]|$)/, '').split(/[?#]/)[0];
    return ((model && model.method) || 'GET') + ' ' + (u || String((model && model.url) || '').trim() || 'New request');
  }

  return {
    requestFingerprint: requestFingerprint, requestTitle: requestTitle,
    METHODS: METHODS, RAW_TYPES: RAW_TYPES, URLENCODED: URLENCODED, fieldText: fieldText,
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS: MAX_TIMEOUT_MS, readTimeout: readTimeout,
    defaultRequest: defaultRequest, normalizeRequest: normalizeRequest, resolveModel: resolveModel,
    collectUnresolved: collectUnresolved, autoHeaders: autoHeaders, networkHeaders: networkHeaders, userAgent: userAgent, buildSpec: buildSpec, bodyError: bodyError,
    splitUrlCredentials: splitUrlCredentials, liftUrlCredentials: liftUrlCredentials,
    normalizeUrl: normalizeUrl, activeRows: activeRows, bodyNotSent: bodyNotSent, authParts: authParts, b64: b64
  };
});
