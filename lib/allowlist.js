'use strict';
/*
 * Outbound host allow-list for the MCP server. Pure.
 * Entry forms (case-insensitive): "api.example.com" (exact host), "*.example.com" (any subdomain, NOT the apex),
 * optional ":port" ("localhost:5001" only that port; without a port any port), IPv6 as "::1" or "[::1]" / "[::1]:5001".
 * Only http: and https: URLs can ever be allowed.
 */

function stripBrackets(h) { return h.charAt(0) === '[' && h.charAt(h.length - 1) === ']' ? h.slice(1, -1) : h; }

function canonHost(h) {
  h = stripBrackets(String(h).toLowerCase()).replace(/\.$/, '');
  if (h.indexOf(':') >= 0) { // IPv6: let the URL parser canonicalise (0:0:0:0:0:0:0:1 -> ::1)
    try { return stripBrackets(new URL('http://[' + h + ']/').hostname); } catch (e) { return null; }
  }
  return h;
}

// A wildcard needs at least two labels after "*." AND must not be a registry suffix. There is no full public-suffix list here
// (no dependency): single labels, "<co|com|org|net|gov|edu|ac|...>.<2-letter ccTLD>" and a few shared-hosting suffixes are refused.
var SECOND_LEVEL = { co: 1, com: 1, org: 1, net: 1, gov: 1, edu: 1, ac: 1, or: 1, ne: 1, go: 1, gob: 1, mil: 1, nom: 1, ltd: 1, plc: 1, sch: 1, gv: 1 };
var SHARED_SUFFIXES = ['github.io', 'gitlab.io', 'herokuapp.com', 'blogspot.com', 'azurewebsites.net', 'cloudfront.net', 'appspot.com', 'vercel.app', 'netlify.app',
  'web.app', 'firebaseapp.com', 'pages.dev', 'workers.dev', 'amazonaws.com', 'onrender.com', 'fly.dev', 'ngrok.io', 'trycloudflare.com'];
function isPublicSuffix(host) {
  var labels = String(host).split('.');
  if (labels.length < 2) return true;
  if (labels.length === 2 && labels[1].length === 2 && SECOND_LEVEL[labels[0]]) return true;
  return SHARED_SUFFIXES.indexOf(host) >= 0;
}

/** Why a wildcard entry is ignored ("*.com"), or null. Used to warn on stderr; parseEntry already refuses it. */
function wildcardProblem(raw) {
  if (typeof raw !== 'string') return null;
  var s = raw.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[\/?#].*$/, '').replace(/:\d{1,5}$/, '');
  if (s.slice(0, 2) !== '*.' || s.length < 3) return null;
  var h = s.slice(2).replace(/\.$/, '');
  return h.indexOf('*') < 0 && h.indexOf(':') < 0 && isPublicSuffix(h)
    ? 'allowedHosts entry "' + raw + '" ignored: a wildcard needs at least two labels after "*." and cannot be a public suffix (e.g. "*.example.com")' : null;
}

/** {host, wildcard, port|null} or null for an unusable entry (an unusable entry never allows anything). */
function parseEntry(raw) {
  if (typeof raw !== 'string') return null;
  var s = raw.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[\/?#].*$/, '');
  if (!s) return null;
  var host, port = null, m;
  if (s.charAt(0) === '[') {
    m = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(s);
    if (!m) return null;
    host = '[' + m[1] + ']'; port = m[2] || null;
  } else if ((s.match(/:/g) || []).length > 1) {
    host = s; // bare IPv6, no port possible
  } else {
    var i = s.lastIndexOf(':');
    if (i >= 0) { host = s.slice(0, i); port = s.slice(i + 1); if (!/^\d{1,5}$/.test(port)) return null; } else host = s;
  }
  var wildcard = false;
  if (host.slice(0, 2) === '*.') { wildcard = true; host = host.slice(2); }
  if (!host || host.indexOf('*') >= 0) return null; // a bare "*" is deliberately not supported
  host = canonHost(host);
  if (!host || (wildcard && host.indexOf(':') >= 0)) return null;
  if (wildcard && isPublicSuffix(host)) return null; // "*.com" / "*.co.uk" would allow a whole registry
  if (port !== null) { port = parseInt(port, 10); if (port < 1 || port > 65535) return null; }
  return { host: host, wildcard: wildcard, port: port };
}

function effectivePort(u) { return u.port ? parseInt(u.port, 10) : (u.protocol === 'https:' ? 443 : 80); }

function entryMatches(e, host, port) {
  if (e.port !== null && e.port !== port) return false;
  if (e.wildcard) return host.length > e.host.length + 1 && host.slice(-(e.host.length + 1)) === '.' + e.host;
  return host === e.host;
}

/**
 * Check an absolute URL string against the entries. -> {ok:true, host, port} | {ok:false, code, message, host?, port?}.
 * opts.configPath / opts.what only shape the message ("Request URL", "OAuth2 token URL", "Redirect to" ...).
 * A URL with a user name or password (user:pass@host) is refused whatever its host: use Basic auth instead.
 * Messages never echo the URL when opts.shownUrl is given, and show opts.shownHost instead of the (possibly variable-derived)
 * host when given - callers pass the UNRESOLVED host there so a resolved secret can never end up in a refusal.
 */
function checkUrl(urlString, entries, opts) {
  opts = opts || {};
  var what = opts.what || 'URL';
  var where = opts.configPath ? ' Add it to "allowedHosts" in ' + opts.configPath + ' to allow it.' : '';
  var u;
  try { u = new URL(String(urlString)); } catch (e) {
    return { ok: false, code: 'BAD_URL', message: what + ' is not a valid absolute URL: ' + String(opts.shownUrl !== undefined ? opts.shownUrl : urlString).slice(0, 200) };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, code: 'BAD_SCHEME', message: what + ' uses "' + u.protocol + '" - only http and https are allowed.' };
  }
  if (u.username || u.password) {
    return { ok: false, code: 'USERINFO', message: what + ' must not contain a user name or password (user:password@host). Use the Basic option of the Auth settings instead.' };
  }
  var host = canonHost(u.hostname), port = effectivePort(u);
  var parsed = (Array.isArray(entries) ? entries : []).map(parseEntry).filter(Boolean);
  if (host && parsed.some(function (e) { return entryMatches(e, host, port); })) return { ok: true, host: host, port: port };
  var shown = opts.shownHost !== undefined && opts.shownHost !== null ? '"' + opts.shownHost + '"' : '"' + host + '" (port ' + port + ')';
  return { ok: false, code: 'NOT_ALLOWED', host: host, port: port, message: what + ' host ' + shown + ' is not in the allow-list.' + where };
}

module.exports = { parseEntry: parseEntry, checkUrl: checkUrl, canonHost: canonHost, wildcardProblem: wildcardProblem, isPublicSuffix: isPublicSuffix };
