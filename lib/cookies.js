/* Parse Set-Cookie header values into table rows. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  function parseSetCookie(header) {
    var parts = String(header).split(';');
    var first = parts.shift();
    var i = first.indexOf('=');
    var c = {
      name: (i < 0 ? '' : first.slice(0, i)).trim(), value: (i < 0 ? first : first.slice(i + 1)).trim(),
      domain: '', path: '', expires: '', maxAge: '', httpOnly: false, secure: false, sameSite: ''
    };
    parts.forEach(function (p) {
      var j = p.indexOf('=');
      var k = (j < 0 ? p : p.slice(0, j)).trim().toLowerCase();
      var v = j < 0 ? '' : p.slice(j + 1).trim();
      if (k === 'domain') c.domain = v;
      else if (k === 'path') c.path = v;
      else if (k === 'expires') c.expires = v;
      else if (k === 'max-age') c.maxAge = v;
      else if (k === 'httponly') c.httpOnly = true;
      else if (k === 'secure') c.secure = true;
      else if (k === 'samesite') c.sameSite = v;
    });
    return c;
  }
  /** headers: [[name, value]] -> cookies from every set-cookie entry. */
  function cookiesFromHeaders(headers) {
    return (headers || []).filter(function (h) { return String(h[0]).toLowerCase() === 'set-cookie'; })
      .map(function (h) { return parseSetCookie(h[1]); });
  }
  return { parseSetCookie: parseSetCookie, cookiesFromHeaders: cookiesFromHeaders };
});
