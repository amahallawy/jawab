'use strict';
/* HTTP execution with Node's global fetch. Pure Node (no Electron) so it can be tested directly. */
const fs = require('node:fs');
const path = require('node:path');
const { isSecretHeaderName } = require('./mask');
const { userAgent } = require('./request');

// Sent when the request names no User-Agent of its own; fetch would otherwise say "node" (issue 45).
// package.json sits beside lib/ in the installed app, in the VS Code extension and in a checkout.
let appVersion = '';
try { appVersion = String(require('../package.json').version || ''); } catch { /* no version: the name alone */ }
const USER_AGENT = userAgent(appVersion);

const DEFAULT_MAX_RESPONSE_BYTES = 50 * 1024 * 1024; // the app's own cap; the MCP server passes its (smaller) configured one

const TEXTUAL = /^(text\/|application\/(json|xml|javascript|ecmascript|x-javascript|x-www-form-urlencoded|graphql|yaml|x-yaml|.*\+(json|xml))|.*[/+](json|xml|javascript|html))/i;

class BadRequestError extends Error {
  constructor(message) { super(message); this.name = 'BadRequestError'; this.code = 'BAD_REQUEST'; }
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/; // RFC 9110 token
const NOT_MADE = ' No request was made.';
/** A header name as it may appear in a message: printable ASCII only, cut to 60 characters. */
const shownName = (k) => String(k).replace(/[^!-~]/g, '?').slice(0, 60);

/** Why fetch refused this header. fetch's own message quotes the offending value: say which header and what is wrong, never what was in it. */
function invalidHeaderReason(k, v) {
  const name = String(k), value = String(v);
  if (name === '') return 'the name is empty.';
  if (!HEADER_NAME.test(name)) return 'the name has a character that is not allowed in a header name (letters, digits and - _ . are safe).';
  // Which character it was is not said: the value may be a secret, and one character of it is still part of it.
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) > 0xff) return 'the value has a character outside Latin-1 (Arabic or an emoji, for example), which a header cannot carry. Encode the value, for example with percent-encoding.';
  if (hasControlChar(value)) return 'the value has a line break or another control character.';
  return 'the name or the value is not allowed.';
}

/** A character the network layer refuses in a header value: anything below a space except a tab, and DEL. Headers itself only stops NUL, CR and LF; the rest fails later, inside fetch. */
function hasControlChar(value) {
  for (let i = 0; i < value.length; i++) { const c = value.charCodeAt(i); if ((c < 0x20 && c !== 0x09) || c === 0x7f) return true; }
  return false;
}

function buildHeaders(pairs, dropContentType) {
  const h = new Headers();
  for (const [k, v] of pairs || []) {
    if (dropContentType && String(k).toLowerCase() === 'content-type') continue;
    try { h.append(k, v); if (hasControlChar(String(v).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, ''))) throw new TypeError('control character'); } catch {
      throw new BadRequestError(`Invalid header "${shownName(k)}": ${invalidHeaderReason(k, v)} The value is not shown.${NOT_MADE}`);
    }
  }
  if (!h.has('user-agent')) h.set('User-Agent', USER_AGENT); // an empty User-Agent row counts: it is sent empty
  return h;
}

// Headers the network layer owns. It refuses them with a bare "invalid ... header" after the request was counted as sent.
const UNSETTABLE = {
  'keep-alive': 'the network layer manages connections itself and refuses this header',
  upgrade: 'the network layer cannot switch to another protocol',
  'transfer-encoding': 'the network layer decides how the body is transferred',
  expect: 'the network layer does not support "Expect: 100-continue"',
};
const REMOVE_IT = NOT_MADE + ' Remove the header to send the request.';
/** The surrounding whitespace fetch strips from a header value (not everything String.trim does). */
const httpTrim = (v) => String(v).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
/** Is this Host value the host the URL already names? Case, and a default port written out, make no difference. */
function sameHost(value, url) {
  if (value.toLowerCase() === url.host.toLowerCase()) return true;
  try { const u = new URL(url.protocol + '//' + value); return u.host === url.host && u.pathname === '/' && !u.username && !u.search && !u.hash; } catch { return false; }
}

const shownLength = (digits) => { const d = digits.replace(/^0+(?=[0-9])/, ''); return d.length > 20 ? d.slice(0, 20) + '...' : d; };
/**
 * Refuse, before anything goes out, the headers fetch cannot send as written (issue 43): it replaces Host without a word,
 * fails on the UNSETTABLE ones and on an unusual Connection, and with a Content-Length that is too small it sends a
 * request the server waits on until the timeout. `body` is what buildBody returned (undefined: no body is sent, and a
 * Content-Length is then left to fetch, which drops or zeroes it).
 */
function checkTransportHeaders(pairs, url, body) {
  const rows = {};
  for (const [k] of pairs || []) { const n = String(k).toLowerCase(); rows[n] = (rows[n] || 0) + 1; }
  for (const [k, v] of pairs || []) {
    const lower = String(k).toLowerCase(), value = httpTrim(v);
    // fetch joins repeated rows into one value ("close, close"), which it then refuses
    if ((lower === 'connection' || lower === 'content-length') && rows[lower] > 1) throw new BadRequestError(`The ${shownName(k)} header is set more than once.${NOT_MADE} Keep one row at most.`);
    if (UNSETTABLE[lower]) throw new BadRequestError(`The ${shownName(k)} header cannot be set: ${UNSETTABLE[lower]}.${REMOVE_IT}`);
    if (lower === 'host') {
      let u;
      try { u = new URL(url); } catch { continue; } // not a URL: fetch reports that
      if (!sameHost(value, u)) throw new BadRequestError(`The Host header cannot be set: the network layer always sends the host of the URL ("${u.host}").${REMOVE_IT}`);
    } else if (lower === 'connection') {
      if (!/^(close|keep-alive)$/i.test(value)) throw new BadRequestError(`The Connection header can only be "close" or "keep-alive".${NOT_MADE}`);
    } else if (lower === 'content-length') {
      if (body instanceof FormData) throw new BadRequestError(`The Content-Length header cannot be set for a multipart body: its length is only known when it is sent.${REMOVE_IT}`);
      const hint = ' Remove the header: the right length is sent automatically.';
      if (!/^[0-9]+$/.test(value)) throw new BadRequestError(`The Content-Length header is not a whole number.${NOT_MADE}${hint}`);
      if (body === undefined) continue; // no body is sent: fetch drops the header or sends 0
      const actual = Buffer.byteLength(String(body), 'utf8'); // a string or URLSearchParams
      if (Number(value) !== actual) throw new BadRequestError(`The Content-Length header says ${shownLength(value)}, but the body is ${actual} bytes.${NOT_MADE}${hint}`);
    }
  }
}

async function buildBody(spec, headers) {
  const body = spec.body || { mode: 'none' };
  const noBodyMethod = spec.method === 'GET' || spec.method === 'HEAD';
  if (body.mode === 'none' || noBodyMethod) return undefined;
  if (body.mode === 'raw') return body.raw == null ? '' : String(body.raw);
  if (body.mode === 'urlencoded') {
    const p = new URLSearchParams();
    for (const f of body.fields || []) p.append(f.key, f.value == null ? '' : String(f.value));
    return p;
  }
  if (body.mode === 'formdata') {
    const fd = new FormData();
    for (const f of body.fields || []) {
      if (f.type === 'file') {
        if (!f.path) throw new BadRequestError(`Form field "${f.key}": no file selected`);
        let blob = f.blob; // the MCP server hands over the content it already read from a checked handle
        if (!blob) {
          try { blob = await fs.openAsBlob(f.path); }
          catch (e) { throw new BadRequestError(`Form field "${f.key}": cannot read file "${f.path}" (${e.code || e.message})`); }
        }
        fd.append(f.key, blob, path.basename(f.path));
      } else fd.append(f.key, f.value == null ? '' : String(f.value));
    }
    headers.delete('content-type'); // fetch must generate the multipart boundary itself
    return fd;
  }
  throw new BadRequestError(`Unknown body mode "${body.mode}"`);
}

/** Read the body up to maxBytes; past the cap the stream is cancelled (nothing more is downloaded). -> {buf, truncated} */
async function readCapped(res, maxBytes) {
  if (!res.body) return { buf: new Uint8Array(0), truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0, truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      const take = maxBytes - total;
      if (take > 0) { chunks.push(value.subarray(0, take)); total += take; }
      truncated = true;
      try { await reader.cancel(); } catch { /* ignore */ }
      break;
    }
    chunks.push(value); total += value.byteLength;
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { buf.set(c, at); at += c.byteLength; }
  return { buf, truncated };
}

async function discard(res) { try { await res.body?.cancel(); } catch { /* ignore */ } }

/** The charset a Content-Type names, when this runtime can decode it; otherwise null (none named, or an unknown one). */
function declaredCharset(contentType) {
  const cs = /charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType || '');
  if (!cs) return null;
  try { new TextDecoder(cs[1]); return cs[1]; } catch { return null; }
}

/** The body as text in its declared charset (UTF-8 when none, or an unknown one, is named), or null when it is not valid text there. */
function decodeStrict(buf, contentType) {
  const decoder = new TextDecoder(declaredCharset(contentType) || 'utf-8', { fatal: true });
  const textual = TEXTUAL.test(contentType || '');
  try {
    const text = decoder.decode(buf);
    if (textual || (!/^(image|audio|video)\//i.test(contentType || '') && !text.includes('\0'))) return text;
  } catch { /* not valid text in the declared charset */ }
  return null;
}

const utf16Mark = (buf) => buf.byteLength >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff));

function decodeBody(buf, contentType, truncated) {
  if (buf.byteLength === 0) return { body: '', isBinary: false };
  // a cut can land inside a multi-byte character: try again without the dangling bytes
  for (let drop = 0; drop <= (truncated ? 3 : 0) && drop < buf.byteLength; drop++) {
    const text = decodeStrict(buf.subarray(0, buf.byteLength - drop), contentType);
    if (text !== null) return { body: text, isBinary: false };
  }
  // A textual type that names no charset and is not valid UTF-8 is most often Latin-1 or Windows-1252 text from an older
  // server (issue 44). Windows-1252 decodes any bytes, so this is a guess, kept narrow: not when the server named a
  // charset (its text would come out garbled where only a byte or two is wrong), and not when NUL bytes or a UTF-16
  // byte order mark say the body is something else.
  if (TEXTUAL.test(contentType || '') && !declaredCharset(contentType) && !buf.includes(0) && !utf16Mark(buf)) {
    return { body: new TextDecoder('windows-1252').decode(buf), isBinary: false };
  }
  return { body: Buffer.from(buf).toString('base64'), isBinary: true };
}

const REDIRECT_STATUS = [301, 302, 303, 307, 308];
const BODY_HEADERS = ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location'];
const SENSITIVE_ON_CROSS_ORIGIN = ['authorization', 'proxy-authorization', 'cookie'];
/** Does this header stay behind when a redirect leads to another origin? Any secret-named header, plus the ones the caller names (spec.authHeaders: what the Auth tab added, whatever it is called). */
const dropOnCrossOrigin = (k, named) => {
  const n = String(k).toLowerCase();
  return SENSITIVE_ON_CROSS_ORIGIN.includes(n) || isSecretHeaderName(k) || named.includes(n);
};

/** Does the URL carry "user:password@", as the network layer reads it? fetch refuses such a URL, and its error repeats the whole of it. */
function hasCredentials(url) {
  try { const u = new URL(url); return !!(u.username || u.password); } catch { return false; } // not a URL: fetch reports that
}

class PolicyError extends Error {
  constructor(message, code) { super(message); this.name = 'PolicyError'; this.code = code || 'POLICY'; }
}

/** How redirects are followed when the caller sets no policy of its own (the desktop app, the VS Code extension): as many hops as fetch allows, http and https only. */
const DEFAULT_REDIRECTS = Object.freeze({
  max: 20,
  check(url, hop) {
    if (hop === 0) return; // the first URL is the caller's own business (lib/host.js validates it)
    const p = new URL(url).protocol;
    if (p !== 'http:' && p !== 'https:') throw new PolicyError('Redirect refused: only http and https addresses are followed (the server sent a "' + p + '" address)', 'BAD_REDIRECT');
  },
});

/**
 * spec: { method, url, headers:[[k,v]], body:{mode,raw,fields}, timeoutMs, followRedirects, authHeaders? }
 * opts: { signal } user-cancel signal. { maxResponseBytes } stop reading the body there (result.truncated = true, sizeBytes = bytes read).
 *       { redirects: { max, check(url, hop) } } the caller's redirect policy (MCP server): check() runs before the first request
 *       and before EVERY hop and may throw a PolicyError to refuse it. The result then also carries `redirects` [{status, from, to}].
 *
 * Redirects are always followed here, one request per hop, never inside fetch: fetch would carry every header except
 * Authorization, Cookie and Proxy-Authorization to another origin. Honours spec.followRedirects; 301/302 (POST) and 303
 * switch to GET without a body like fetch does; on a hop to another origin the secret-named headers and the ones listed
 * in spec.authHeaders are dropped. Without opts.redirects the policy is DEFAULT_REDIRECTS.
 *       A failed result carries `sent: true` when a request had already gone out (e.g. a later redirect hop was refused).
 */
/**
 * A timeout a timer can take: 0 (none) for anything that is not a positive number, otherwise whole milliseconds
 * from 1 to the longest delay a timer holds. Past that a timer fires at once, and a fraction makes
 * AbortSignal.timeout throw.
 */
const MAX_TIMER_MS = 0x7fffffff;
function timerMs(value) {
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!(n > 0)) return 0;
  return Math.min(Math.max(1, Math.round(n)), MAX_TIMER_MS);
}

async function executeRequest(spec, { signal, redirects, maxResponseBytes } = {}) {
  const maxBytes = maxResponseBytes > 0 ? maxResponseBytes : DEFAULT_MAX_RESPONSE_BYTES;
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 10) / 10;
  const timeoutMs = timerMs(spec.timeoutMs);
  const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
  const signals = [signal, timeoutSignal].filter(Boolean);
  const combined = signals.length ? AbortSignal.any(signals) : undefined;
  let attempted = false; // set the moment a request goes out: a failure after that (a refused redirect hop, a reset) still reached a server
  let answered = 0;      // requests of this chain that got a response
  let lastUrl = spec.url; // the URL of the request in flight, for an error that has to name it
  const policy = redirects || DEFAULT_REDIRECTS;
  const maxHops = policy.max === undefined ? 5 : policy.max;
  const named = (Array.isArray(spec.authHeaders) ? spec.authHeaders : []).map((n) => String(n).toLowerCase());
  try {
    const chain = [];
    let res, finalUrl = spec.url;
    let cur = { ...spec };
    for (let hop = 0; ; hop++) {
      await policy.check(cur.url, hop);
      // Issue 46. The app moves credentials in the URL to a Basic header before it gets here (lib/request.js liftUrlCredentials),
      // and the MCP server's policy refuses them just above; what is left is a form only the URL parser reads as credentials, or a redirect.
      if (hasCredentials(cur.url)) {
        if (hop > 0) throw new PolicyError('Redirect refused: the server sent an address with a user name or password in it (host "' + new URL(cur.url).host + '")', 'BAD_REDIRECT');
        throw new BadRequestError('The URL has a user name or password in front of the host (user:password@host), which the network layer does not send.' + NOT_MADE + ' Use Basic in the Auth tab instead.');
      }
      const headers = buildHeaders(cur.headers);
      const body = await buildBody(cur, headers);
      checkTransportHeaders(cur.headers, cur.url, body);
      attempted = true;
      lastUrl = cur.url;
      res = await fetch(cur.url, { method: cur.method, headers, body, redirect: 'manual', signal: combined });
      answered++;
      finalUrl = cur.url;
      const loc = res.headers.get('location');
      if (spec.followRedirects === false || !REDIRECT_STATUS.includes(res.status) || !loc) break;
      if (hop >= maxHops) {
        await discard(res);
        throw new PolicyError('Too many redirects (limit ' + maxHops + ')', 'TOO_MANY_REDIRECTS');
      }
      let next;
      try { next = new URL(loc, cur.url).href; } catch { await discard(res); throw new PolicyError('Redirect to an invalid Location: ' + String(loc).slice(0, 200), 'BAD_REDIRECT'); }
      await discard(res); // a redirect's body is never read
      chain.push({ status: res.status, from: cur.url, to: next });
      const switchToGet = (res.status === 303 && cur.method !== 'GET' && cur.method !== 'HEAD') || ((res.status === 301 || res.status === 302) && cur.method === 'POST');
      let hdrs = cur.headers.filter(([k]) => String(k).toLowerCase() !== 'host'); // a Host row named the first URL; fetch sends each hop's own host anyway
      if (new URL(next).origin !== new URL(cur.url).origin) hdrs = hdrs.filter(([k]) => !dropOnCrossOrigin(k, named));
      if (switchToGet) cur = { ...cur, url: next, method: 'GET', body: { mode: 'none' }, headers: hdrs.filter(([k]) => !BODY_HEADERS.includes(String(k).toLowerCase())) };
      else cur = { ...cur, url: next, headers: hdrs };
    }
    const { buf, truncated } = await readCapped(res, maxBytes);
    const timeMs = elapsed();
    const respHeaders = [];
    for (const [k, v] of res.headers) if (k.toLowerCase() !== 'set-cookie') respHeaders.push([k, v]);
    for (const c of res.headers.getSetCookie()) respHeaders.push(['set-cookie', c]);
    const ct = res.headers.get('content-type') || '';
    const decoded = decodeBody(buf, ct, truncated);
    return {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      headers: respHeaders,
      body: decoded.body,
      isBinary: decoded.isBinary,
      contentType: ct,
      sizeBytes: buf.byteLength,
      ...(truncated ? { truncated: true } : {}),
      timeMs,
      finalUrl,
      redirected: chain.length > 0,
      ...(redirects ? { redirects: chain } : {}),
    };
  } catch (e) {
    const timeMs = elapsed();
    const sent = attempted ? { sent: true } : {};
    if (signal && signal.aborted) return { ok: false, error: 'Request cancelled', code: 'CANCELLED', timeMs, ...sent };
    if (timeoutSignal && timeoutSignal.aborted) return { ok: false, error: `Request timed out after ${timeoutMs} ms`, code: 'TIMEOUT', timeMs, ...sent };
    if (e instanceof PolicyError) return { ok: false, error: e.message, code: e.code, timeMs, ...sent };
    if (e instanceof BadRequestError) return { ok: false, error: e.message, code: e.code, timeMs, ...sent };
    const cause = e && e.cause;
    if (cause && cause.message === 'bad port') {
      // fetch refuses a fixed list of ports (the ones browsers block) before it connects: nothing went to this address.
      // "sent" is true only when an earlier request of the chain was answered, that is, when a redirect led here.
      let port = '';
      try { port = new URL(lastUrl).port; } catch { /* not a URL: the message does without the number */ }
      const first = answered === 0;
      return {
        ok: false, code: 'BAD_PORT', timeMs,
        error: 'Port ' + port + ' cannot be used' + (first ? '' : ' (the server redirected there)') + ': the network layer refuses a fixed list of ports, the ones browsers block too, ' +
          'such as 6000, 6666 and 10080.' + (first ? ' No request was made. Run the service on another port to test it.' : ' The redirect was not followed.'),
        ...(first ? {} : { sent: true }),
      };
    }
    const code = (cause && (cause.code || cause.name)) || e.code || e.name || 'ERROR';
    const detail = cause && cause.message && cause.message !== e.message ? `${e.message}: ${cause.message}` : e.message;
    return { ok: false, error: detail, code, timeMs, ...sent };
  }
}

module.exports = { executeRequest, PolicyError, DEFAULT_MAX_RESPONSE_BYTES, USER_AGENT };
