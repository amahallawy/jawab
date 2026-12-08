'use strict';
/* HTTP execution with Node's global fetch. Pure Node (no Electron) so it can be tested directly. */
const fs = require('node:fs');
const path = require('node:path');
const { isSecretHeaderName } = require('./mask');

const DEFAULT_MAX_RESPONSE_BYTES = 50 * 1024 * 1024; // the app's own cap; the MCP server passes its (smaller) configured one

const TEXTUAL = /^(text\/|application\/(json|xml|javascript|ecmascript|x-javascript|x-www-form-urlencoded|graphql|yaml|x-yaml|.*\+(json|xml))|.*[\/+](json|xml|javascript|html))/i;

class BadRequestError extends Error {
  constructor(message) { super(message); this.name = 'BadRequestError'; this.code = 'BAD_REQUEST'; }
}

function buildHeaders(pairs, dropContentType) {
  const h = new Headers();
  for (const [k, v] of pairs || []) {
    if (dropContentType && String(k).toLowerCase() === 'content-type') continue;
    try { h.append(k, v); } catch {
      // fetch's own message quotes the offending value: say which header, never what was in it
      throw new BadRequestError(`Invalid header "${String(k).replace(/[^!-~]/g, '?').slice(0, 60)}": the name or the value is not allowed (control characters such as line breaks are refused). The value is not shown.`);
    }
  }
  return h;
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

function decodeBody(buf, contentType, truncated) {
  const base = { body: '', isBinary: false };
  if (buf.byteLength === 0) return base;
  if (truncated) { // a cut can land inside a multi-byte character: try again without the dangling bytes
    for (let drop = 0; drop <= 3 && drop < buf.byteLength; drop++) {
      const r = decodeBody(buf.subarray(0, buf.byteLength - drop), contentType, false);
      if (!r.isBinary || drop === 3) return r;
    }
  }
  let label = 'utf-8';
  const cs = /charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType || '');
  if (cs) label = cs[1];
  let decoder;
  try { decoder = new TextDecoder(label, { fatal: true }); }
  catch { decoder = new TextDecoder('utf-8', { fatal: true }); label = 'utf-8'; }
  const textual = TEXTUAL.test(contentType || '');
  try {
    const text = decoder.decode(buf);
    if (textual || (!/^(image|audio|video)\//i.test(contentType || '') && !text.includes('\0'))) return { body: text, isBinary: false };
  } catch { /* not valid text in the declared charset */ }
  return { body: Buffer.from(buf).toString('base64'), isBinary: true };
}

const REDIRECT_STATUS = [301, 302, 303, 307, 308];
const BODY_HEADERS = ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location'];
const SENSITIVE_ON_CROSS_ORIGIN = ['authorization', 'proxy-authorization', 'cookie'];
const dropOnCrossOrigin = (k) => SENSITIVE_ON_CROSS_ORIGIN.includes(String(k).toLowerCase()) || isSecretHeaderName(k); // any secret-named header, not just the three

class PolicyError extends Error {
  constructor(message, code) { super(message); this.name = 'PolicyError'; this.code = code || 'POLICY'; }
}

/**
 * spec: { method, url, headers:[[k,v]], body:{mode,raw,fields}, timeoutMs, followRedirects }
 * opts: { signal } user-cancel signal. { maxResponseBytes } stop reading the body there (result.truncated = true, sizeBytes = bytes read).
 *       { redirects: { max, check(url, hop) } } follow redirects here instead of inside fetch (MCP server): check() runs before
 *       the first request and before EVERY hop and may throw a PolicyError to refuse it. Honours spec.followRedirects; 301/302
 *       (POST) and 303 switch to GET without a body like fetch does; credentials headers are dropped on a cross-origin hop.
 *       The result then also carries `redirects` [{status, from, to}].
 *       A failed result carries `sent: true` when a request had already gone out (e.g. a later redirect hop was refused).
 */
async function executeRequest(spec, { signal, redirects, maxResponseBytes } = {}) {
  const maxBytes = maxResponseBytes > 0 ? maxResponseBytes : DEFAULT_MAX_RESPONSE_BYTES;
  const t0 = performance.now();
  const elapsed = () => Math.round((performance.now() - t0) * 10) / 10;
  const timeoutSignal = spec.timeoutMs > 0 ? AbortSignal.timeout(spec.timeoutMs) : null;
  const signals = [signal, timeoutSignal].filter(Boolean);
  const combined = signals.length ? AbortSignal.any(signals) : undefined;
  let attempted = false; // set the moment a request goes out: a failure after that (a refused redirect hop, a reset) still reached a server
  try {
    const chain = [];
    let res, finalUrl = spec.url;
    if (redirects) {
      let cur = { ...spec };
      for (let hop = 0; ; hop++) {
        await redirects.check(cur.url, hop);
        const headers = buildHeaders(cur.headers);
        const body = await buildBody(cur, headers);
        attempted = true;
        res = await fetch(cur.url, { method: cur.method, headers, body, redirect: 'manual', signal: combined });
        finalUrl = cur.url;
        const loc = res.headers.get('location');
        if (spec.followRedirects === false || !REDIRECT_STATUS.includes(res.status) || !loc) break;
        if (hop >= (redirects.max === undefined ? 5 : redirects.max)) {
          await discard(res);
          throw new PolicyError('Too many redirects (limit ' + (redirects.max === undefined ? 5 : redirects.max) + ')', 'TOO_MANY_REDIRECTS');
        }
        let next;
        try { next = new URL(loc, cur.url).href; } catch { throw new PolicyError('Redirect to an invalid Location: ' + String(loc).slice(0, 200), 'BAD_REDIRECT'); }
        await discard(res); // a redirect's body is never read
        chain.push({ status: res.status, from: cur.url, to: next });
        const switchToGet = (res.status === 303 && cur.method !== 'GET' && cur.method !== 'HEAD') || ((res.status === 301 || res.status === 302) && cur.method === 'POST');
        let hdrs = cur.headers;
        if (new URL(next).origin !== new URL(cur.url).origin) hdrs = hdrs.filter(([k]) => !dropOnCrossOrigin(k));
        if (switchToGet) cur = { ...cur, url: next, method: 'GET', body: { mode: 'none' }, headers: hdrs.filter(([k]) => !BODY_HEADERS.includes(String(k).toLowerCase())) };
        else cur = { ...cur, url: next, headers: hdrs };
      }
    } else {
      const headers = buildHeaders(spec.headers);
      const body = await buildBody(spec, headers);
      attempted = true;
      res = await fetch(spec.url, {
        method: spec.method,
        headers,
        body,
        redirect: spec.followRedirects === false ? 'manual' : 'follow',
        signal: combined,
      });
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
      finalUrl: redirects ? finalUrl : (res.url || spec.url),
      redirected: redirects ? chain.length > 0 : res.redirected,
      ...(redirects ? { redirects: chain } : {}),
    };
  } catch (e) {
    const timeMs = elapsed();
    const sent = attempted ? { sent: true } : {};
    if (signal && signal.aborted) return { ok: false, error: 'Request cancelled', code: 'CANCELLED', timeMs, ...sent };
    if (timeoutSignal && timeoutSignal.aborted) return { ok: false, error: `Request timed out after ${spec.timeoutMs} ms`, code: 'TIMEOUT', timeMs, ...sent };
    if (e instanceof PolicyError) return { ok: false, error: e.message, code: e.code, timeMs, ...sent };
    if (e instanceof BadRequestError) return { ok: false, error: e.message, code: e.code, timeMs, ...sent };
    const cause = e && e.cause;
    const code = (cause && (cause.code || cause.name)) || e.code || e.name || 'ERROR';
    const detail = cause && cause.message && cause.message !== e.message ? `${e.message}: ${cause.message}` : e.message;
    return { ok: false, error: detail, code, timeMs, ...sent };
  }
}

module.exports = { executeRequest, PolicyError, DEFAULT_MAX_RESPONSE_BYTES };
