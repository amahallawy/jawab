/* {{variable}} resolution. UMD-lite: browser <script> globals or CommonJS. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  // The name is trimmed in code, not by the pattern: with \s* on both sides of a lazy group, "{{" followed by a long run of
  // spaces and no "}}" made the engine try every split of that run (2,000 spaces took seconds, per keystroke).
  var TOKEN = /\{\{([^{}]*)\}\}/g;

  function has(vars, name) {
    return !!vars && Object.prototype.hasOwnProperty.call(vars, name);
  }

  /** Replace {{name}} with vars[name]. Unknown / empty names are left as-is. */
  function resolveVars(str, vars) {
    if (str === null || str === undefined) return '';
    return String(str).replace(TOKEN, function (match, inner) {
      var name = inner.trim();
      return name && has(vars, name) ? String(vars[name]) : match;
    });
  }

  /** Unique names referenced in str that are not defined in vars (in order of appearance). */
  function findUnresolved(str, vars) {
    var out = [], seen = new Set(); // a Set, not out.indexOf: that took time growing with the square of the names (issue 58)
    if (str === null || str === undefined) return out;
    String(str).replace(TOKEN, function (match, inner) {
      var name = inner.trim();
      if (name && !has(vars, name) && !seen.has(name)) { seen.add(name); out.push(name); }
      return match;
    });
    return out;
  }

  /**
   * Variable rows as a file held them (environments.json): only the entries that are objects, the rows themselves
   * untouched. A null or a bare string in the list made the editors and the MCP server throw (issue 49). A list that
   * is already fine comes back as it is; anything that is not a list is an empty one.
   */
  function cleanVarRows(rows) {
    if (!Array.isArray(rows)) return [];
    function isRow(r) { return !!r && typeof r === 'object' && !Array.isArray(r); }
    return rows.every(isRow) ? rows : rows.filter(isRow);
  }

  /** Build a {name: value} map from row sets ({key,value,enabled}); later sets override earlier ones. */
  function buildVarMap() {
    var map = {};
    for (var i = 0; i < arguments.length; i++) {
      (arguments[i] || []).forEach(function (r) {
        if (r && r.enabled !== false && r.key && String(r.key).trim() !== '') {
          map[String(r.key).trim()] = r.value === undefined || r.value === null ? '' : String(r.value);
        }
      });
    }
    return map;
  }

  return { resolveVars: resolveVars, findUnresolved: findUnresolved, buildVarMap: buildVarMap, cleanVarRows: cleanVarRows };
});
