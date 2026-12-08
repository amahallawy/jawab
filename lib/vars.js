/* {{variable}} resolution. UMD-lite: browser <script> globals or CommonJS. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;

  function has(vars, name) {
    return !!vars && Object.prototype.hasOwnProperty.call(vars, name);
  }

  /** Replace {{name}} with vars[name]. Unknown / empty names are left as-is. */
  function resolveVars(str, vars) {
    if (str === null || str === undefined) return '';
    return String(str).replace(TOKEN, function (match, name) {
      return name && has(vars, name) ? String(vars[name]) : match;
    });
  }

  /** Unique names referenced in str that are not defined in vars (in order of appearance). */
  function findUnresolved(str, vars) {
    var out = [];
    if (str === null || str === undefined) return out;
    String(str).replace(TOKEN, function (match, name) {
      if (name && !has(vars, name) && out.indexOf(name) === -1) out.push(name);
      return match;
    });
    return out;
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

  return { resolveVars: resolveVars, findUnresolved: findUnresolved, buildVarMap: buildVarMap };
});
