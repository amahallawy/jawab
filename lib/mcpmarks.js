/*
 * "Changed by MCP" helpers shared by the app (renderer) and the MCP server. Pure. UMD-lite.
 *
 * A target is where a request sends something: its URL, the OAuth2 token URL and the file paths of form-data file fields.
 * The MCP server marks what it changed (collections nodes, environment / global variable rows: modifiedBy 'mcp', modifiedAt,
 * previousValue for non-secret rows); the app asks the user to confirm before a request whose target depends on such a mark is sent.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var TOKEN = /\{\{([^{}]*)\}\}/g; // as in lib/vars.js: the name is trimmed in code (a pattern that trims it is very slow on "{{" before a long run of spaces)

  /** Distinct variable names referenced as {{name}} in a text. */
  function mcpVarNames(text) {
    var out = [], seen = new Set(); // not out.indexOf: that took time growing with the square of the names (issue 58)
    if (text === null || text === undefined) return out;
    String(text).replace(TOKEN, function (m, inner) { var name = inner.trim(); if (name && !seen.has(name)) { seen.add(name); out.push(name); } return m; });
    return out;
  }

  /** 'scheme://host:port' (effective port, lower case) of a URL, '' when it is not a valid absolute URL. A missing scheme counts as http, like the app. */
  function mcpOriginKey(url) {
    var s = String(url === undefined || url === null ? '' : url).trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
    var u;
    try { u = new URL(s); } catch (e) { return ''; }
    if (/[{}]/.test(u.hostname)) return ''; // a host that still holds an unresolved {{variable}} cannot be sent to
    var port = u.port || (u.protocol === 'https:' ? '443' : u.protocol === 'http:' ? '80' : '');
    return u.protocol + '//' + u.hostname.toLowerCase() + (port ? ':' + port : '');
  }

  /**
   * Is `key` (from mcpOriginKey) the target a mark remembered? Marks written by older versions hold only host[:port] (no scheme):
   * those compare on the host part alone.
   */
  function mcpSameTarget(previous, key) {
    if (!previous || !key) return false;
    if (String(previous).indexOf('://') > 0) return previous === key;
    try { return new URL(key).host.toLowerCase() === String(previous).toLowerCase(); } catch (e) { return false; }
  }

  /** [{kind:'url'|'tokenUrl'|'file', text}] : every place of a request model that decides where something is sent. */
  function mcpTargetTemplates(req) {
    var out = [], r = req && typeof req === 'object' ? req : {};
    if (typeof r.url === 'string' && r.url) out.push({ kind: 'url', text: r.url });
    if (r.auth && typeof r.auth.tokenUrl === 'string' && r.auth.tokenUrl) out.push({ kind: 'tokenUrl', text: r.auth.tokenUrl });
    var fd = r.body && Array.isArray(r.body.formdata) ? r.body.formdata : [];
    fd.forEach(function (f) { if (f && f.type === 'file' && typeof f.path === 'string' && f.path) out.push({ kind: 'file', text: f.path }); });
    return out;
  }

  /** The variable row that supplies `name`: the last enabled row of the active environment, else of the globals (as buildVarMap decides). */
  function mcpVarRow(name, globals, envVars) {
    function last(rows) {
      var hit = null;
      (Array.isArray(rows) ? rows : []).forEach(function (r) { if (r && r.enabled !== false && r.key && String(r.key).trim() === name) hit = r; });
      return hit;
    }
    return last(envVars) || last(globals);
  }

  /** Variables marked as changed by MCP that the request's targets use: [{name, modifiedAt, previousValue?}]. */
  function mcpMarkedVarsUsed(req, globals, envVars) {
    var names = [], seen = new Set();
    mcpTargetTemplates(req).forEach(function (t) { mcpVarNames(t.text).forEach(function (n) { if (!seen.has(n)) { seen.add(n); names.push(n); } }); });
    // The row of each name, as mcpVarRow finds it, from one pass over each list: mcpVarRow per name scanned every row
    // for every name, which grew with names x rows (issue 58).
    function lastRows(rows) {
      var m = new Map();
      (Array.isArray(rows) ? rows : []).forEach(function (r) { if (r && r.enabled !== false && r.key) m.set(String(r.key).trim(), r); });
      return m;
    }
    var envRows = lastRows(envVars), globalRows = lastRows(globals);
    var out = [];
    names.forEach(function (n) {
      var row = envRows.get(n) || globalRows.get(n) || null;
      if (row && row.modifiedBy === 'mcp') {
        var o = { name: n, modifiedAt: typeof row.modifiedAt === 'number' ? row.modifiedAt : 0 };
        if (typeof row.previousValue === 'string' && row.secret !== true) o.previousValue = row.previousValue;
        out.push(o);
      }
    });
    return out;
  }

  /**
   * Mark a variable row as written by MCP. `previous` = the row as it was before (null for a new row). The previous value is kept
   * only for non-secret rows, and only from before the first unreviewed MCP change.
   */
  function mcpMarkVarRow(row, previous, isSecret) {
    var first = row.modifiedBy !== 'mcp';
    if (first) {
      if (previous && !isSecret(previous) && !isSecret(row)) row.previousValue = previous.value === undefined || previous.value === null ? '' : String(previous.value);
      else delete row.previousValue;
    } else if (isSecret(row)) delete row.previousValue;
    row.modifiedBy = 'mcp';
    row.modifiedAt = Date.now();
    return row;
  }

  /** Editing a row in the app is the review: the marks go away. */
  function mcpClearVarMark(row) {
    if (row) { delete row.modifiedBy; delete row.modifiedAt; delete row.previousValue; }
    return row;
  }

  return {
    mcpVarNames: mcpVarNames, mcpOriginKey: mcpOriginKey, mcpSameTarget: mcpSameTarget, mcpTargetTemplates: mcpTargetTemplates,
    mcpVarRow: mcpVarRow, mcpMarkedVarsUsed: mcpMarkedVarsUsed, mcpMarkVarRow: mcpMarkVarRow, mcpClearVarMark: mcpClearVarMark
  };
});
