/* Response -> variable extraction ("chaining"). Pure; the JSON path is parsed by hand (no eval). UMD-lite. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  var SOURCES = ['json', 'header', 'status', 'cookie'];
  var SCOPES = ['environment', 'globals'];
  var hasOwn = Object.prototype.hasOwnProperty;

  /**
   * JSON path subset: `$`, `.key`, `['key']`, `["key"]`, `[0]`, `[-1]`, `.length`. The leading `$` is optional
   * (`json.token` and `.token` work too). Returns {ok, steps:[{key}|{index}], error}.
   */
  function parsePath(expr) {
    var s = String(expr == null ? '' : expr).trim();
    if (!s) return { ok: false, error: 'JSON path is empty (use $ for the whole body)' };
    var steps = [], i = 0, n = s.length;
    function fail(msg) { return { ok: false, error: msg }; }
    if (s[0] === '$') i = 1;
    else if (s[0] !== '.' && s[0] !== '[') { // bare leading key: "json.token"
      var m0 = /^[^.[\]]+/.exec(s);
      if (!m0) return fail('Unexpected character "' + s[0] + '" at position 0');
      steps.push({ key: m0[0] });
      i = m0[0].length;
    }
    while (i < n) {
      var c = s[i];
      if (c === '.') {
        var m = /^[^.[\]]+/.exec(s.slice(i + 1));
        if (!m) return fail('Expected a key after "." at position ' + (i + 1));
        steps.push({ key: m[0] });
        i += 1 + m[0].length;
      } else if (c === '[') {
        var q = s[i + 1];
        if (q === '"' || q === "'") {
          var j = i + 2, key = '';
          while (j < n && s[j] !== q) {
            if (s[j] === '\\' && j + 1 < n) { key += s[j + 1]; j += 2; } else key += s[j++];
          }
          if (j >= n) return fail('Unterminated quoted key starting at position ' + i);
          if (s[j + 1] !== ']') return fail('Expected "]" after quoted key at position ' + (j + 1));
          steps.push({ key: key });
          i = j + 2;
        } else {
          var end = s.indexOf(']', i);
          if (end < 0) return fail('Missing "]" for the "[" at position ' + i);
          var inner = s.slice(i + 1, end).trim();
          if (!/^-?\d+$/.test(inner)) return fail('Unsupported bracket expression [' + inner + '] (use [0], [-1] or [\'key\'])');
          steps.push({ index: parseInt(inner, 10) });
          i = end + 1;
        }
      } else return fail('Unexpected character "' + c + '" at position ' + i);
    }
    return { ok: true, steps: steps };
  }

  function isExact(v) { return lib('format').isExactNumber(v); } // a number too big or too long for a double (see lib/format.js)
  function typeName(v) { return v === null ? 'null' : Array.isArray(v) ? 'an array' : isExact(v) ? 'a number' : typeof v === 'object' ? 'an object' : 'a ' + typeof v; }

  function walk(value, steps, expr) {
    for (var k = 0; k < steps.length; k++) {
      var st = steps[k];
      if ('index' in st) {
        if (!Array.isArray(value)) return { ok: false, error: expr + ': cannot use [' + st.index + '] on ' + typeName(value) };
        var idx = st.index < 0 ? value.length + st.index : st.index;
        if (idx < 0 || idx >= value.length) return { ok: false, error: expr + ': index ' + st.index + ' is out of range (array length ' + value.length + ')' };
        value = value[idx];
      } else if (value !== null && typeof value === 'object' && !Array.isArray(value) && !isExact(value)) {
        if (!hasOwn.call(value, st.key)) return { ok: false, error: expr + ': key "' + st.key + '" not found' };
        value = value[st.key];
      } else if (st.key === 'length' && (Array.isArray(value) || typeof value === 'string')) {
        value = value.length;
      } else return { ok: false, error: expr + ': cannot read "' + st.key + '" of ' + typeName(value) };
    }
    return { ok: true, value: value };
  }

  /** Non-strings (numbers, booleans, null, arrays, objects) are stored as JSON text, numbers with the digits the server wrote. */
  function toText(v) { return typeof v === 'string' ? v : lib('format').stringifyJsonExact(v); }

  function extractWith(ctx, row) {
    var variable = String(row.variable == null ? '' : row.variable).trim();
    var scope = row.scope === 'globals' ? 'globals' : 'environment';
    var expr = String(row.expr == null ? '' : row.expr).trim();
    function bad(msg) { return { variable: variable, scope: scope, value: '', ok: false, error: msg }; }
    if (!variable) return bad('Variable name is empty');
    if (/[{}]/.test(variable)) return bad('Variable name cannot contain { or }');
    var res = ctx.response || {}, source = SOURCES.indexOf(row.source) >= 0 ? row.source : 'json';
    var value;
    if (source === 'status') {
      value = String(res.status);
    } else if (source === 'header') {
      if (!expr) return bad('Header name is empty');
      var want = expr.toLowerCase();
      var hit = (res.headers || []).filter(function (h) { return String(h[0]).toLowerCase() === want; })[0];
      if (!hit) return bad('Header "' + expr + '" is not in the response');
      value = String(hit[1]);
    } else if (source === 'cookie') {
      if (!expr) return bad('Cookie name is empty');
      var cookie = lib('cookies').cookiesFromHeaders(res.headers).filter(function (c) { return c.name === expr; })[0];
      if (!cookie) return bad('Cookie "' + expr + '" was not set by the response');
      value = cookie.value;
    } else {
      var p = parsePath(expr);
      if (!p.ok) return bad(p.error);
      if (ctx.parsed === undefined) {
        if (res.isBinary) ctx.parsed = { ok: false, error: 'Response body is binary, not JSON' };
        else {
          try { ctx.parsed = { ok: true, value: lib('format').parseJsonExact(res.body) }; }
          catch (e) { ctx.parsed = { ok: false, error: 'Response body is not valid JSON' + (String(res.body || '').trim() === '' ? ' (it is empty)' : '') }; }
        }
      }
      if (!ctx.parsed.ok) return bad(ctx.parsed.error);
      var w = walk(ctx.parsed.value, p.steps, expr);
      if (!w.ok) return bad(w.error);
      value = toText(w.value);
    }
    return { variable: variable, scope: scope, value: value, ok: true, error: '' };
  }

  /** response: {status, headers:[[k,v]], body, isBinary}; row: {variable, source, expr, scope}. */
  function extractValue(response, row) { return extractWith({ response: response }, row || {}); }

  /** Enabled, non-empty rows only; the body is parsed once for all of them. -> [{variable, scope, value, ok, error}] */
  function applyExtractions(response, rows) {
    var ctx = { response: response };
    return (rows || []).filter(function (r) {
      return r && r.enabled !== false && (String(r.variable || '').trim() !== '' || String(r.expr || '').trim() !== '');
    }).map(function (r) { return extractWith(ctx, r); });
  }

  function isEmptyVarRow(r) { return !String(r.key || '').trim() && !r.value; }

  /** Set (or add) a variable in a {key,value,enabled} row list; the last row with that key is the effective one. */
  function setVar(rows, name, value) {
    for (var i = rows.length - 1; i >= 0; i--) {
      if (rows[i] && String(rows[i].key || '').trim() === name) { rows[i].value = value; rows[i].enabled = true; return; }
    }
    var row = { key: name, value: value, enabled: true };
    if (rows.length && isEmptyVarRow(rows[rows.length - 1])) rows.splice(rows.length - 1, 0, row); else rows.push(row);
  }

  /**
   * Write successful results into the given variable row lists (mutated in place). envRows = null when there is no
   * active environment: environment-scoped results then turn into errors and nothing is written for them.
   */
  function writeExtractions(results, envRows, globalRows) {
    return results.map(function (r) {
      if (!r.ok) return r;
      var target = r.scope === 'globals' ? globalRows : envRows;
      if (!target) return { variable: r.variable, scope: r.scope, value: '', ok: false, error: 'No active environment (pick one, or use the globals scope)' };
      setVar(target, r.variable, r.value);
      return r;
    });
  }

  return {
    EXTRACT_SOURCES: SOURCES, EXTRACT_SCOPES: SCOPES,
    parseJsonPath: parsePath, extractValue: extractValue, applyExtractions: applyExtractions, writeExtractions: writeExtractions, setVarRow: setVar
  };
});
