/*
 * Secret masking for everything the MCP server hands to an agent. Pure; UMD-lite.
 * Secret = auth secrets, secret-looking headers, secret-named query parameters / form fields / JSON body keys, and variables
 * that are flagged `secret` or have a secret-looking name.
 *
 * Two lines of defence: (1) STRUCTURAL - output is built from the model with secret values replaced by MASK at the source
 * (maskRequest, maskUrl, maskJsonText); (2) SCRUBBING - known secret values, in every encoded form, are removed from any text
 * that still reaches the agent (makeScrubber / scrubText).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  var MASK = '••••';
  var SECRET_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie)$/i;
  // Substrings that make a name secret anywhere inside it ...
  var SECRET_SUBSTR = /(token|secret|password|passwd|pwd|api[-_ ]?key|access[-_ ]?key|session|credential|bearer|jwt|private|signature|connection[-_ ]?string|conn[-_ ]?str|webhook|dbpass)/i;
  // ... and words that count only as a whole segment ("api_key", "x-auth-key", "key" - but not "keyboard" / "monkey").
  var SECRET_SEGMENT = /^(key|pass|auth|sig|otp|pin|pw|pat|dsn)$/;
  var AUTH_SECRET_FIELDS = ['token', 'password', 'keyValue', 'clientSecret', 'accessToken'];
  var MIN_SCRUB_LEN = 4;
  var VAR_REF = /^\s*\{\{[^{}]*\}\}\s*$/;

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function isPlain(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function str(v) { return v === undefined || v === null ? '' : String(v); }
  function isVarRef(v) { return VAR_REF.test(str(v)); }
  function dec(s) { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch (e) { return String(s); } }

  function isSecretName(name) {
    var n = str(name).trim();
    if (!n) return false;
    if (SECRET_SUBSTR.test(n)) return true;
    return n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[-_. /]+/).some(function (seg) { return SECRET_SEGMENT.test(seg); });
  }
  function isSecretHeaderName(name) { var n = str(name).trim(); return SECRET_HEADER.test(n) || isSecretName(n); }
  function isSecretVarName(name) { var n = str(name).trim(); return isSecretName(n) || SECRET_HEADER.test(n); } // a variable called "cookie" / "authorization" is just as secret
  function isSecretVarRow(row) { return !!row && (row.secret === true || isSecretVarName(row.key)); }

  /** `name=value; Path=/` -> `name=MASK; Path=/` (the cookie name and attributes stay readable). */
  function maskSetCookie(v) {
    var s = str(v), i = s.indexOf(';'), first = i < 0 ? s : s.slice(0, i), rest = i < 0 ? '' : s.slice(i);
    var eq = first.indexOf('=');
    return (eq < 0 ? MASK : first.slice(0, eq) + '=' + MASK) + rest;
  }

  /** [[name, value]] (response or request headers) -> copy with secret values masked. */
  function maskHeaderPairs(pairs) {
    return (pairs || []).map(function (p) {
      var k = str(p[0]), v = str(p[1]);
      if (!isSecretHeaderName(k) || v === '') return [k, v];
      return [k, /^set-cookie$/i.test(k.trim()) ? maskSetCookie(v) : MASK];
    });
  }

  /* ---------------- JSON text: mask / restore scalar values by key path, byte-for-byte outside the replaced tokens ---------------- */

  /** Scalar tokens of a valid JSON text: [{path:[seg], start, end, kind, value}] or null when the text is not JSON. seg = 'k:name' | 'i:3'. */
  function scanJson(text) {
    try { JSON.parse(text); } catch (e) { return null; }
    var i = 0, n = text.length, out = [];
    var NUM = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
    function ws() { while (i < n && ' \t\r\n'.indexOf(text.charAt(i)) >= 0) i++; }
    function strTok() { var s = i; i++; while (text.charAt(i) !== '"') { if (text.charAt(i) === '\\') i++; i++; } i++; return { start: s, end: i }; }
    function val(path) {
      ws();
      var c = text.charAt(i);
      if (c === '{') {
        i++; ws();
        if (text.charAt(i) === '}') { i++; return; }
        var seen = {};
        for (;;) {
          ws();
          var k = strTok(), key = JSON.parse(text.slice(k.start, k.end));
          ws(); i++; // ':'
          var base = 'k:' + key, cnt = seen[base] === undefined ? 0 : seen[base] + 1;
          seen[base] = cnt;
          val(path.concat(cnt ? base + '\u0000' + cnt : base));
          ws();
          if (text.charAt(i) === ',') { i++; continue; }
          i++; break; // '}'
        }
      } else if (c === '[') {
        i++; ws();
        if (text.charAt(i) === ']') { i++; return; }
        for (var idx = 0; ; idx++) {
          val(path.concat('i:' + idx));
          ws();
          if (text.charAt(i) === ',') { i++; continue; }
          i++; break; // ']'
        }
      } else if (c === '"') {
        var t = strTok();
        out.push({ path: path, start: t.start, end: t.end, kind: 'string', value: JSON.parse(text.slice(t.start, t.end)) });
      } else {
        NUM.lastIndex = i;
        var m = NUM.exec(text), tok = m[0];
        out.push({ path: path, start: i, end: i + tok.length, kind: /^-?\d/.test(tok) ? 'number' : 'literal', value: tok });
        i += tok.length;
      }
    }
    try { val([]); } catch (e) { return null; }
    return out;
  }
  function pathKey(p) { return p.join('\u0001'); }
  function pathLabel(p) { return p.map(function (s) { return s.charAt(0) === 'i' ? '[' + s.slice(2) + ']' : s.slice(2).split('\u0000')[0]; }).join('.').replace(/\.\[/g, '['); }
  function isSecretPath(p) { return p.some(function (s) { return s.charAt(0) === 'k' && isSecretVarName(s.slice(2).split('\u0000')[0]); }); }
  /**
   * The text with each span replaced. spans: [{start,end,text}], each at least one character long, inside the text, not
   * overlapping, in any order (what scanJson's tokens give; anything else is not defined). One pass (issue 48): the
   * pieces between the spans are collected and joined once. Rebuilding the whole text for every span took time that grew
   * with the square of the text, 20 seconds and more for a body of half a megabyte with a value under a secret-named key
   * every few characters, and the MCP server answers nothing else meanwhile.
   */
  function replaceSpans(text, spans) {
    spans.sort(function (a, b) { return a.start - b.start; });
    var parts = [], at = 0;
    for (var i = 0; i < spans.length; i++) {
      parts.push(text.slice(at, spans[i].start), spans[i].text);
      at = spans[i].end;
    }
    parts.push(text.slice(at));
    return parts.join('');
  }

  /** A JSON text with the values under secret-named keys (any depth) replaced by "MASK". Text that is not valid JSON is returned unchanged. */
  function maskJsonText(text) {
    if (typeof text !== 'string' || !text) return text;
    var toks = scanJson(text);
    if (!toks) return text;
    var spans = [];
    toks.forEach(function (t) {
      if (!isSecretPath(t.path)) return;
      if (t.kind === 'string' ? t.value === '' || t.value === MASK || isVarRef(t.value) : t.kind !== 'number') return;
      spans.push({ start: t.start, end: t.end, text: JSON.stringify(MASK) });
    });
    return spans.length ? replaceSpans(text, spans) : text;
  }

  /** Inverse: each "MASK" under a secret-named key is replaced by the stored token at the same key path. lenient: nothing stored -> "". */
  function unmaskJsonText(text, stored, problems, lenient) {
    if (typeof text !== 'string' || text.indexOf(MASK) < 0) return text;
    var toks = scanJson(text);
    if (!toks) return text;
    var st = typeof stored === 'string' ? scanJson(stored) : null, byPath = {};
    (st || []).forEach(function (t) { byPath[pathKey(t.path)] = stored.slice(t.start, t.end); });
    var spans = [];
    toks.forEach(function (t) {
      if (t.kind !== 'string' || t.value !== MASK || !isSecretPath(t.path)) return;
      var k = pathKey(t.path);
      if (byPath[k] !== undefined) spans.push({ start: t.start, end: t.end, text: byPath[k] });
      else if (lenient) spans.push({ start: t.start, end: t.end, text: '""' });
      else problems.push('JSON key "' + pathLabel(t.path) + '"');
    });
    return spans.length ? replaceSpans(text, spans) : text;
  }

  /** Raw secret values (strings, numbers as text) found under secret-named keys of a JSON text. */
  function jsonSecretValues(text) {
    var toks = typeof text === 'string' && text ? scanJson(text) : null;
    return (toks || []).filter(function (t) { return isSecretPath(t.path) && (t.kind === 'string' || t.kind === 'number'); }).map(function (t) { return str(t.value); });
  }

  /* ---------------- URL: secret-named query parameters and userinfo ---------------- */

  function splitHash(url) { var h = url.indexOf('#'); return h >= 0 ? { rest: url.slice(0, h), hash: url.slice(h) } : { rest: url, hash: '' }; }
  var USERINFO = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#@]*)@/i;

  function parseSegs(text) {
    return text.split('&').map(function (s) {
      var e = s.indexOf('=');
      return e < 0 ? { raw: s, key: dec(s), keyRaw: s, valueRaw: null } : { raw: s, key: dec(s.slice(0, e)), keyRaw: s.slice(0, e), valueRaw: s.slice(e + 1) };
    });
  }

  /** Query segments of a URL string: {head, segs:[{raw, key, valueRaw|null}], hash, hashSegs}. hashSegs: the #fragment read as name=value pairs (OAuth implicit flow: #access_token=...), or null. */
  function parseUrl(url) {
    var sh = splitHash(url), q = sh.rest.indexOf('?');
    var head = q >= 0 ? sh.rest.slice(0, q) : sh.rest, segs = null;
    if (q >= 0) segs = parseSegs(sh.rest.slice(q + 1));
    return { head: head, segs: segs, hash: sh.hash, hashSegs: sh.hash.indexOf('=') > 0 ? parseSegs(sh.hash.slice(1)) : null };
  }
  function buildUrlString(p) {
    return p.head + (p.segs ? '?' + p.segs.map(function (s) { return s.raw; }).join('&') : '') + (p.hashSegs ? '#' + p.hashSegs.map(function (s) { return s.raw; }).join('&') : p.hash);
  }

  /** Secret-named query / fragment values and userinfo replaced by MASK. keepRefs: a value that is just a {{variable}} stays readable. */
  function maskUrl(url) {
    url = str(url);
    if (!url) return url;
    var p = parseUrl(url), changed = false;
    [p.segs, p.hashSegs].forEach(function (list) {
      if (list) list.forEach(function (s) {
        if (s.valueRaw === null || s.valueRaw === '' || !isSecretVarName(s.key)) return;
        var v = dec(s.valueRaw);
        if (v === MASK || isVarRef(v)) return;
        s.raw = s.keyRaw + '=' + MASK; changed = true;
      });
    });
    var m = USERINFO.exec(p.head);
    if (m && m[2] !== '') {
      var ui = m[2], c = ui.indexOf(':'), user = c >= 0 ? ui.slice(0, c) : ui, pw = c >= 0 ? ui.slice(c + 1) : null;
      var nu = pw === null ? (isVarRef(user) || user === MASK ? user : MASK) : user + ':' + (pw === '' || isVarRef(pw) || pw === MASK ? pw : MASK);
      if (nu !== ui) { p.head = m[1] + nu + p.head.slice(m[0].length - 1); changed = true; }
    }
    return changed ? buildUrlString(p) : url;
  }

  function unmaskUrl(incoming, stored, problems, lenient) {
    incoming = str(incoming);
    if (incoming.indexOf(MASK) < 0 && incoming.indexOf(encodeURIComponent(MASK)) < 0) return incoming;
    var p = parseUrl(incoming), sp = parseUrl(str(stored)), changed = false;
    [['segs', 'query parameter'], ['hashSegs', 'URL fragment parameter']].forEach(function (pair) {
      var list = p[pair[0]], used = {};
      if (list) list.forEach(function (s) {
        if (s.valueRaw === null || !isSecretVarName(s.key) || dec(s.valueRaw) !== MASK) return;
        var n = used[s.key] = (used[s.key] === undefined ? 0 : used[s.key] + 1);
        var hit = (sp[pair[0]] || []).filter(function (x) { return x.valueRaw !== null && x.key === s.key; })[n];
        if (hit) s.raw = s.keyRaw + '=' + hit.valueRaw;
        else if (lenient) s.raw = s.keyRaw + '=';
        else problems.push(pair[1] + ' "' + s.key + '"');
        changed = true;
      });
    });
    var m = USERINFO.exec(p.head);
    if (m && m[2].indexOf(MASK) >= 0) {
      var sm = USERINFO.exec(sp.head);
      if (sm) p.head = m[1] + sm[2] + p.head.slice(m[0].length - 1);
      else if (lenient) p.head = m[1] + m[2].split(MASK).join('') + p.head.slice(m[0].length - 1);
      else problems.push('the user name / password in the URL');
      changed = true;
    }
    return changed ? buildUrlString(p) : incoming;
  }

  /** Raw secret values (decoded) in a URL: secret-named query values and the userinfo password. */
  function urlSecretValues(url) {
    var out = [], p = parseUrl(str(url));
    (p.segs || []).concat(p.hashSegs || []).forEach(function (s) { if (s.valueRaw && isSecretVarName(s.key)) out.push(dec(s.valueRaw)); });
    var m = USERINFO.exec(p.head);
    if (m) { var c = m[2].indexOf(':'); out.push(dec(c >= 0 ? m[2].slice(c + 1) : m[2])); }
    return out;
  }

  /* ---------------- request model ---------------- */

  function maskRows(rows, typed) {
    if (!Array.isArray(rows)) return;
    rows.forEach(function (r) {
      if (!r || (typed && r.type === 'file')) return;
      if (isSecretVarName(r.key) && str(r.value) !== '' && r.value !== MASK && !isVarRef(r.value)) r.value = MASK;
    });
  }

  /**
   * Copy of a request model with every secret masked: auth secrets, secret-looking headers, secret-named query parameters
   * (URL and params rows), userinfo, urlencoded / form-data text fields and secret-named keys of a JSON body (raw / GraphQL variables).
   * opts.keepRefs: values that are only a {{variable}} reference stay readable in auth and headers too.
   */
  function maskRequest(model, opts) {
    var keep = !!(opts && opts.keepRefs);
    var m = clone(model || {});
    function hide(v) { return typeof v === 'string' && v !== '' && !(keep && isVarRef(v)); }
    if (isPlain(m.auth)) {
      AUTH_SECRET_FIELDS.forEach(function (f) { if (hide(m.auth[f])) m.auth[f] = MASK; });
      if (typeof m.auth.tokenUrl === 'string') m.auth.tokenUrl = maskUrl(m.auth.tokenUrl); // the OAuth2 token URL can carry client_secret=... in its query / userinfo
    }
    if (Array.isArray(m.headers)) m.headers.forEach(function (r) { if (r && isSecretHeaderName(r.key) && hide(str(r.value))) r.value = MASK; });
    if (typeof m.url === 'string') m.url = maskUrl(m.url);
    maskRows(m.params);
    if (isPlain(m.body)) {
      maskRows(m.body.urlencoded); maskRows(m.body.formdata, true);
      if (typeof m.body.raw === 'string') m.body.raw = maskJsonText(m.body.raw);
      if (isPlain(m.body.graphql) && typeof m.body.graphql.variables === 'string') m.body.graphql.variables = maskJsonText(m.body.graphql.variables);
    }
    return m;
  }

  /** Variable rows [{key,value,enabled,secret?}] -> copy with secret values masked (empty values stay empty). */
  function maskVarRows(rows) {
    return (Array.isArray(rows) ? rows : []).map(function (r) {
      var c = clone(r || {});
      if (isSecretVarRow(c) && str(c.value) !== '') c.value = MASK;
      return c;
    });
  }

  function maskEnvironmentsDoc(doc) {
    var d = clone(doc || {});
    d.envs = (Array.isArray(d.envs) ? d.envs : []).map(function (e) { e.vars = maskVarRows(e.vars); return e; });
    d.globals = maskVarRows(d.globals);
    return d;
  }

  function maskHistoryEntry(entry) {
    var e = clone(entry || {});
    if (e.request) e.request = maskRequest(e.request);
    return e;
  }

  /** Deep copy of a collection / folder / request node (or array of them) with every request masked. */
  function maskNode(node) {
    if (Array.isArray(node)) return node.map(maskNode);
    var n = clone(node);
    if (n.request) n.request = maskRequest(n.request);
    if (Array.isArray(n.items)) n.items = n.items.map(maskNode);
    return n;
  }

  /* ---------------- write-back: MASK from an agent means "keep what is stored" ---------------- */

  function unmaskRows(rows, stored, typed, label, problems, lenient) {
    if (!Array.isArray(rows)) return;
    var ex = Array.isArray(stored) ? stored : [], used = {};
    rows.forEach(function (r) {
      if (!r || r.value !== MASK || (typed && r.type === 'file') || !isSecretVarName(r.key)) return;
      var key = str(r.key).trim(), n = used[key] = (used[key] === undefined ? 0 : used[key] + 1);
      var hit = ex.filter(function (e) { return e && str(e.key).trim() === key && !(typed && e.type === 'file'); })[n];
      if (hit) r.value = str(hit.value);
      else if (lenient) r.value = '';
      else problems.push(label + ' "' + key + '"');
    });
  }

  /**
   * Core of the write-back. incoming (normalised model, may carry MASK) + existing stored model or null ->
   * { model, problems }. A MASK in auth / secret headers with nothing stored becomes '' (never the bullets). A MASK in a
   * query parameter, form field or JSON body key with nothing stored at the same place is listed in `problems` (strict) or
   * becomes empty (lenient: import).
   */
  function unmaskCore(incoming, existing, lenient) {
    var m = clone(incoming || {}), ex = isPlain(existing) ? existing : {}, problems = [];
    if (isPlain(m.auth)) {
      AUTH_SECRET_FIELDS.forEach(function (f) {
        if (m.auth[f] === MASK) m.auth[f] = isPlain(ex.auth) && typeof ex.auth[f] === 'string' ? ex.auth[f] : '';
      });
      if (typeof m.auth.tokenUrl === 'string') m.auth.tokenUrl = unmaskUrl(m.auth.tokenUrl, isPlain(ex.auth) ? ex.auth.tokenUrl : '', problems, lenient);
    }
    if (Array.isArray(m.headers)) {
      var used = [];
      m.headers.forEach(function (r) {
        if (!r || r.value !== MASK || !isSecretHeaderName(r.key)) return;
        var want = str(r.key).trim().toLowerCase(), found = '';
        (Array.isArray(ex.headers) ? ex.headers : []).some(function (er, i) {
          if (used.indexOf(i) >= 0 || !er || str(er.key).trim().toLowerCase() !== want) return false;
          used.push(i); found = str(er.value); return true;
        });
        r.value = found;
      });
    }
    if (typeof m.url === 'string') {
      var before = m.url;
      m.url = unmaskUrl(m.url, ex.url, problems, lenient);
      if (Array.isArray(m.params)) {
        var disabled = m.params.filter(function (r) { return r && r.enabled === false; });
        unmaskRows(disabled, (Array.isArray(ex.params) ? ex.params : []).filter(function (r) { return r && r.enabled === false; }), false, 'query parameter', problems, lenient);
        if (m.url !== before) m.params = lib('urlparams').parseQuery(m.url).concat(disabled); // enabled rows are derived from the URL, like the editor does
      }
    }
    if (isPlain(m.body)) {
      var eb = isPlain(ex.body) ? ex.body : {};
      unmaskRows(m.body.urlencoded, eb.urlencoded, false, 'form field', problems, lenient);
      unmaskRows(m.body.formdata, eb.formdata, true, 'form-data field', problems, lenient);
      if (typeof m.body.raw === 'string') m.body.raw = unmaskJsonText(m.body.raw, eb.raw, problems, lenient);
      if (isPlain(m.body.graphql) && typeof m.body.graphql.variables === 'string') {
        m.body.graphql.variables = unmaskJsonText(m.body.graphql.variables, isPlain(eb.graphql) ? eb.graphql.variables : undefined, problems, lenient);
      }
    }
    return { model: m, problems: problems };
  }

  /** Lenient write-back (see unmaskCore): masks with nothing stored become empty values. */
  function unmaskRequest(incoming, existing) { return unmaskCore(incoming, existing, true).model; }
  /** Strict write-back: {model, problems}; problems lists masks that have no stored counterpart. */
  function unmaskRequestStrict(incoming, existing) { return unmaskCore(incoming, existing, false); }


  /* ---------------- a mask INSIDE a value ("Bearer ••••", "a••••b") is never a valid write-back ---------------- */

  function partialIn(v) { v = str(v); return v !== MASK && v.indexOf(MASK) >= 0; }

  /**
   * Places of a request model where a secret value CONTAINS the mask without being exactly the mask (an agent that
   * edited a masked value, or concatenated around it). Such a value would be stored literally, so writers refuse it.
   * -> ['auth.token', 'header "Authorization"', ...]
   */
  function partialMaskPlaces(model) {
    var out = [], m = isPlain(model) ? model : {};
    if (isPlain(m.auth)) AUTH_SECRET_FIELDS.forEach(function (f) { if (partialIn(m.auth[f])) out.push('auth.' + f); });
    function url(u, what) {
      var p = parseUrl(str(u));
      [p.segs, p.hashSegs].forEach(function (list) {
        (list || []).forEach(function (s) { if (s.valueRaw !== null && isSecretVarName(s.key) && partialIn(dec(s.valueRaw))) out.push(what + ' parameter "' + s.key + '"'); });
      });
    }
    url(m.url, 'URL');
    if (isPlain(m.auth)) url(m.auth.tokenUrl, 'token URL');
    (Array.isArray(m.headers) ? m.headers : []).forEach(function (r) { if (r && isSecretHeaderName(r.key) && partialIn(r.value)) out.push('header "' + str(r.key).trim() + '"'); });
    function rows(list, typed, what) {
      (Array.isArray(list) ? list : []).forEach(function (r) { if (r && !(typed && r.type === 'file') && isSecretVarName(r.key) && partialIn(r.value)) out.push(what + ' "' + str(r.key).trim() + '"'); });
    }
    rows(m.params, false, 'query parameter');
    if (isPlain(m.body)) {
      rows(m.body.urlencoded, false, 'form field'); rows(m.body.formdata, true, 'form-data field');
      [m.body.raw, isPlain(m.body.graphql) ? m.body.graphql.variables : undefined].forEach(function (text) {
        var toks = typeof text === 'string' && text.indexOf(MASK) >= 0 ? scanJson(text) : null;
        (toks || []).forEach(function (t) { if (t.kind === 'string' && isSecretPath(t.path) && partialIn(t.value)) out.push('JSON key "' + pathLabel(t.path) + '"'); });
      });
    }
    return out;
  }

  /** Same for variable rows, matched by key. A row that only says MASK for a secret keeps the stored value. */
  function unmaskVarRows(incoming, existing) {
    var ex = Array.isArray(existing) ? existing : [];
    return (Array.isArray(incoming) ? incoming : []).map(function (r) {
      var c = clone(r || {});
      if (c.value === MASK) {
        var hit = ex.filter(function (e) { return e && str(e.key).trim() === str(c.key).trim(); }).pop();
        c.value = hit ? str(hit.value) : '';
      }
      return c;
    });
  }

  /* ---------------- value scrubbing ---------------- */

  function b64(s) { return typeof Buffer !== 'undefined' ? Buffer.from(s, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(s))); }

  /**
   * The payload of a trimmed "Bearer x" / "Basic x" / "Token x" / "Digest x" / "Negotiate x" value, or null: what
   * /^(?:bearer|basic|token|digest|negotiate)\s+(.+)$/i captured. That pattern took time growing with the square of a
   * long run of spaces followed by a line break (issue 58); the payload must not hold a line break, as before.
   */
  function schemePayload(t) {
    var m = /^(?:bearer|basic|token|digest|negotiate)\s+/i.exec(t);
    if (!m || m[0].length === t.length) return null;
    var rest = t.slice(m[0].length);
    return /[\n\r\u2028\u2029]/.test(rest) ? null : rest;
  }

  /** Add a secret value (and its useful parts: a "Bearer " payload, cookie values) to `out` when long enough. */
  function addValue(out, v) {
    v = str(v);
    if (v.length >= MIN_SCRUB_LEN && out.indexOf(v) < 0) out.push(v);
  }
  function addHeaderValue(out, name, value) {
    value = str(value);
    addValue(out, value);
    var payload = schemePayload(value.trim());
    if (payload !== null) addValue(out, payload);
    if (/^(cookie|set-cookie)$/i.test(str(name).trim())) {
      value.split(';').forEach(function (part) { var i = part.indexOf('='); if (i >= 0) addValue(out, part.slice(i + 1).trim()); });
    }
  }

  /**
   * Every concrete secret value we know about, to be removed from output text.
   * src: { auth (resolved), headers ([[k,v]] as sent), varRows ([rows...] lists of variable rows), model (resolved request model:
   * secret-named query / form / JSON values and URL userinfo are collected too) }
   */
  function collectSecretValues(src) {
    var out = [];
    src = src || {};
    if (isPlain(src.auth)) {
      AUTH_SECRET_FIELDS.forEach(function (f) { addValue(out, src.auth[f]); });
      urlSecretValues(src.auth.tokenUrl).forEach(function (v) { addValue(out, v); });
      if (src.auth.type === 'basic' && (src.auth.username || src.auth.password)) addValue(out, b64(str(src.auth.username) + ':' + str(src.auth.password)));
    }
    (src.headers || []).forEach(function (p) { if (isSecretHeaderName(p[0])) addHeaderValue(out, p[0], p[1]); });
    (src.varRows || []).forEach(function (rows) {
      (Array.isArray(rows) ? rows : []).forEach(function (r) { if (r && r.enabled !== false && isSecretVarRow(r)) addValue(out, r.value); });
    });
    if (isPlain(src.model)) {
      var mdl = src.model;
      urlSecretValues(mdl.url).forEach(function (v) { addValue(out, v); });
      var b = isPlain(mdl.body) ? mdl.body : {};
      [b.urlencoded, b.formdata].forEach(function (rows, i) {
        (Array.isArray(rows) ? rows : []).forEach(function (r) {
          if (r && r.enabled !== false && !(i === 1 && r.type === 'file') && isSecretVarName(r.key)) addValue(out, r.value);
        });
      });
      if (b.mode === 'raw') jsonSecretValues(b.raw).forEach(function (v) { addValue(out, v); });
      if (b.mode === 'graphql' && isPlain(b.graphql)) jsonSecretValues(b.graphql.variables).forEach(function (v) { addValue(out, v); });
    }
    return out;
  }

  var QUERY_KEEP = /%(3A|2F|40|21|24|27|28|29|2A|2C|3B)/g;
  /** All the shapes a secret value takes inside URLs, bodies and JSON: raw, percent-encoded, the app's query encoding, form-urlencoded (+), JSON-escaped. */
  function secretVariants(v) {
    v = str(v);
    var out = [];
    function add(x) { if (x && x.length >= MIN_SCRUB_LEN && out.indexOf(x) < 0) out.push(x); }
    add(v);
    var enc = encodeURIComponent(v);
    add(enc);
    add(enc.replace(QUERY_KEEP, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })); // lib/urlparams.js encodeQueryPart
    add(enc.replace(/%20/g, '+'));
    try { add(new URLSearchParams([['a', v]]).toString().slice(2)); } catch (e) { /* no URLSearchParams */ }
    try { add(encodeURI(v)); } catch (e) { /* lone surrogate */ }
    var js = JSON.stringify(v).slice(1, -1);
    add(js);
    add(js.replace(/\//g, '\\/'));
    add(JSON.stringify(js).slice(1, -1)); // JSON text inside a JSON string: an API that echoes the request body back
    add(js.replace(/[\u007f-￿]/g, function (c) { return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4); }));
    // The secret's UTF-8 bytes read as Windows-1252 ("ä" shows as "Ã¤"): how an echoed secret looks in a response that is
    // decoded as Latin-1 or Windows-1252, because the server said so or because the body was not valid UTF-8 (issue 44).
    if (/[\u0080-\uffff]/.test(v)) {
      try {
        var garbled = new TextDecoder('windows-1252').decode(new TextEncoder().encode(v));
        add(garbled);
        add(JSON.stringify(garbled).slice(1, -1));
      } catch (e) { /* no TextDecoder for that label here */ }
    }
    return out;
  }

  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&'); }

  /** Compile a list of raw secret values into text -> text (every variant removed, case-insensitively, longest first). */
  function makeScrubber(secrets) {
    var all = [];
    (secrets || []).forEach(function (s) { if (s && str(s).length >= MIN_SCRUB_LEN) secretVariants(s).forEach(function (x) { if (all.indexOf(x) < 0) all.push(x); }); });
    if (!all.length) { var same = function (t) { return typeof t === 'string' ? t : str(t); }; same.maxLen = 0; return same; }
    all.sort(function (a, b) { return b.length - a.length; });
    var re = new RegExp(all.map(escRe).join('|'), 'gi');
    var scrub = function (text) {
      var t = typeof text === 'string' ? text : str(text);
      return t ? t.replace(re, MASK) : t;
    };
    scrub.maxLen = all[0].length; // longest variant: a text cut inside it leaves up to maxLen - 1 characters of a secret that no pattern can match
    return scrub;
  }

  /** Replace every occurrence of each secret value (in any of its encoded forms, any letter case) in text with MASK. */
  function scrubText(text, secrets) { return makeScrubber(secrets)(text); }

  return {
    MASK: MASK, AUTH_SECRET_FIELDS: AUTH_SECRET_FIELDS, MIN_SCRUB_LEN: MIN_SCRUB_LEN,
    isSecretHeaderName: isSecretHeaderName, isSecretVarName: isSecretVarName, isSecretVarRow: isSecretVarRow, isVarRef: isVarRef,
    maskSetCookie: maskSetCookie, maskHeaderPairs: maskHeaderPairs, maskRequest: maskRequest, maskVarRows: maskVarRows,
    maskEnvironmentsDoc: maskEnvironmentsDoc, maskHistoryEntry: maskHistoryEntry, maskNode: maskNode, maskUrl: maskUrl, maskJsonText: maskJsonText, _replaceSpans: replaceSpans,
    unmaskRequest: unmaskRequest, unmaskRequestStrict: unmaskRequestStrict, unmaskVarRows: unmaskVarRows, unmaskJsonText: unmaskJsonText,
    partialMaskPlaces: partialMaskPlaces,
    collectSecretValues: collectSecretValues, secretVariants: secretVariants, makeScrubber: makeScrubber, scrubText: scrubText, b64: b64
  };
});
