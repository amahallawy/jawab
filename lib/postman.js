/* Postman import: tells which kind of file was opened (converters are added alongside). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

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

  return { detectImport: detectImport };
});
