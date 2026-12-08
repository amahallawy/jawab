/* Query-string <-> key/value rows. Preserves {{var}} tokens and #hash. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var TOKEN_SPLIT = /(\{\{[^{}]*\}\})/; // capturing: odd indexes are tokens

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  // '+' means space in query strings; %2B decodes to a real '+', which is re-encoded as %2B on build.
  function decodePart(s) {
    return s.split(TOKEN_SPLIT).map(function (p, i) {
      return i % 2 ? p : safeDecode(p.replace(/\+/g, ' '));
    }).join('');
  }
  // Encode, then restore characters that are legal and more readable unencoded in a query.
  function encodeQueryPart(s) {
    return String(s).split(TOKEN_SPLIT).map(function (p, i) {
      if (i % 2) return p;
      return encodeURIComponent(p).replace(/%(3A|2F|40|21|24|27|28|29|2A|2C|3B)/g, function (m, h) {
        return String.fromCharCode(parseInt(h, 16));
      });
    }).join('');
  }

  /** Split a URL into base (no query/hash), query (no '?'), hash (with '#'). A '?' after '#' belongs to the hash. */
  function splitUrl(url) {
    url = url == null ? '' : String(url);
    var h = url.indexOf('#');
    var hash = h >= 0 ? url.slice(h) : '';
    var rest = h >= 0 ? url.slice(0, h) : url;
    var q = rest.indexOf('?');
    return q >= 0
      ? { base: rest.slice(0, q), query: rest.slice(q + 1), hash: hash, hasQuery: true }
      : { base: rest, query: '', hash: hash, hasQuery: false };
  }

  /** URL with its query removed but hash kept. */
  function stripQuery(url) {
    var s = splitUrl(url);
    return s.base + s.hash;
  }

  function parseQuery(url) {
    var q = splitUrl(url).query;
    if (q === '') return [];
    var rows = [];
    q.split('&').forEach(function (seg) {
      if (seg === '') return;
      var i = seg.indexOf('=');
      if (i < 0) rows.push({ key: decodePart(seg), value: '', enabled: true, bare: true });
      else rows.push({ key: decodePart(seg.slice(0, i)), value: decodePart(seg.slice(i + 1)), enabled: true });
    });
    return rows;
  }

  /** base may contain a hash and/or an old query; the old query is replaced. Disabled/empty rows are skipped. */
  function buildUrl(urlWithoutQuery, rows) {
    var s = splitUrl(urlWithoutQuery);
    var parts = [];
    (rows || []).forEach(function (r) {
      if (!r || r.enabled === false) return;
      var k = r.key == null ? '' : String(r.key), v = r.value == null ? '' : String(r.value);
      if (k === '' && v === '') return;
      parts.push(encodeQueryPart(k) + (r.bare && v === '' ? '' : '=' + encodeQueryPart(v)));
    });
    return s.base + (parts.length ? '?' + parts.join('&') : '') + s.hash;
  }

  return { parseQuery: parseQuery, buildUrl: buildUrl, splitUrl: splitUrl, stripQuery: stripQuery, encodeQueryPart: encodeQueryPart };
});
