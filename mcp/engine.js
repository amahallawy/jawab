'use strict';
/*
 * Tool implementations for the Jawab MCP server. Each tool is `async (args) => plain JSON-able object` and throws ToolError
 * for anything the agent should read as an error. No MCP / zod code here: see server.mjs. Secrets are masked on the way out,
 * outbound hosts are checked against the allow-list (config re-read on every call), the app's data files are changed only
 * through read -> modify -> write(expectedRev).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const R = require('../lib/request');
const V = require('../lib/vars');
const X = require('../lib/extract');
const G = require('../lib/graphql');
const H = require('../lib/history');
const C = require('../lib/curl');
const T = require('../lib/tree');
const M = require('../lib/mask');
const A = require('../lib/allowlist');
const { executeRequest, PolicyError } = require('../lib/executor');
const U = require('../lib/urlparams');
const MK = require('../lib/mcpmarks');
const { loadConfig, displayConfigPath, ConfigError } = require('./config');
const { createData } = require('./data');
const { createGuard, GuardError } = require('./guard');
const { ToolError, requestFromInput, findItem, resolveParent, rowsFrom } = require('./model');

const MASK = M.MASK;
const MAX_REDIRECTS = 5;
const NOT_SENT = new Set(['HOST_NOT_ALLOWED', 'BAD_URL', 'BAD_SCHEME', 'USERINFO', 'BAD_REQUEST', 'BAD_REDIRECT', 'BAD_PORT']); // refused before (or instead of) sending: not history
const UPLOAD_REFUSED = 'File upload not permitted for this path - see allowFileUploadDirs in the MCP config.';
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
// Headers owned by the HTTP client: an agent must not set them (Host would send to another virtual host than the one that was allow-listed).
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'keep-alive']);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/; // RFC 9110 token
// Fixed texts for history: what the remote end or the network layer said may quote secrets, so it is never stored.
const ERROR_TEXT = { TIMEOUT: 'Request timed out', CANCELLED: 'Request cancelled', ECONNREFUSED: 'Connection refused', ENOTFOUND: 'Host not found', ECONNRESET: 'Connection reset',
  EAI_AGAIN: 'DNS lookup failed', ETIMEDOUT: 'Connection timed out', TOO_MANY_REDIRECTS: 'Too many redirects', UND_ERR_CONNECT_TIMEOUT: 'Connection timed out', BAD_PORT: 'Port refused by the HTTP client' };
const clone = (v) => JSON.parse(JSON.stringify(v));
const trunc = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

// Format and control characters, but not the two joiners that spelling needs (Persian, Indic scripts).
const INVISIBLE = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/u;
const INVISIBLE_NAME = 'A variable name cannot contain invisible control characters';
/** For a variable name that is about to be created: what the user reads must be what is there. */
function refuseInvisible(name) {
  if (INVISIBLE.test(name)) throw new ToolError(INVISIBLE_NAME);
}

/** A name to show, of an environment, collection, folder or request: without controls of text direction. */
function cleanName(v, what) {
  const n = String(v === undefined || v === null ? '' : v).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!n) throw new ToolError(`${what} needs a non-empty name`);
  return n.slice(0, 200);
}

function createEngine({ dataDir, configPath, log = () => {}, testDelayMs = 0 }) {
  const data = createData(dataDir, { log, testDelayMs });
  const warned = new Set();
  const shownConfig = displayConfigPath(configPath); // what an agent is told: the default location without the profile name
  const getConfig = () => { // each ignored allowedHosts entry is reported once; a broken file is a ToolError with the shown path only (the parser's detail may quote file content: stderr)
    try { return loadConfig(configPath, (m) => { if (!warned.has(m)) { warned.add(m); log(m); } }); } catch (e) {
      if (e instanceof ConfigError) { log(`config problem: ${e.detail || e.message}`); throw new ToolError(e.message); }
      throw e;
    }
  };

  const guard = createGuard({ data, getConfig, insideUploadDirs: (p, config) => insideUploadDirs(p, config), shownConfig, hostLabel: (t) => hostLabel(t) });
  /** Run inside an environments read-modify-write: refuse a change that would re-point a saved request's target (see mcp/guard.js). */
  const assertVars = (before, after, memo) => guard.assertVarChange(before, after, memo);

  /* ------------------------------------------------------------ shared helpers */

  function pickEnv(doc, ref) {
    if (ref === undefined || ref === null || String(ref).trim() === '') return doc.envs.find((e) => e.id === doc.activeEnv) || null;
    const r = String(ref).trim();
    const byId = doc.envs.find((e) => e.id === r);
    if (byId) return byId;
    const hits = doc.envs.filter((e) => String(e.name).toLowerCase() === r.toLowerCase());
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw new ToolError(`Several environments are named "${r}"; use an id (list_environments).`);
    throw new ToolError(`No environment "${r}". Available: ${doc.envs.map((e) => e.name).join(', ') || '(none)'}`);
  }

  function pathOf(collections, id) {
    const names = [];
    let f = T.findNode(collections, id);
    while (f) { names.unshift(f.node.name); f = f.parent ? T.findNode(collections, f.parent.id) : null; }
    return names.join('/');
  }

  function safeHost(u) { try { return new URL(u).host; } catch { return '?'; } }

  /** The part of a (possibly {{variable}}) URL that names the host, exactly as written; undefined when no variable is involved. */
  function hostLabel(rawUrl) {
    const t = String(rawUrl === undefined || rawUrl === null ? '' : rawUrl).trim();
    if (!/\{\{/.test(t)) return undefined;
    let h = t.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#][\s\S]*$/, '');
    const at = h.lastIndexOf('@');
    if (at >= 0) h = h.slice(at + 1);
    return h.slice(0, 120);
  }
  const authorityOf = (url) => String(url === undefined || url === null ? '' : url).trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#][\s\S]*$/, '').toLowerCase();
  const originOf = (url, vars) => MK.mcpOriginKey(R.normalizeUrl(V.resolveVars(url, vars))) || null; // scheme://host:port, as the app's confirm step compares it
  const schemeOf = (url) => { const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(String(url === undefined || url === null ? '' : url).trim()); return m ? m[1].toLowerCase() : 'http'; };

  /** Variable map where secret variables read as ${MASK}: used to build every agent-facing URL / header / cURL from the model. */
  function maskedVarMap(envDoc, env) {
    const hide = (rows) => (Array.isArray(rows) ? rows : []).map((r) => (r && M.isSecretVarRow(r) && String(r.value === undefined || r.value === null ? '' : r.value) !== '' ? { ...r, value: MASK } : r));
    return V.buildVarMap(hide(envDoc.globals), hide(env ? env.vars : []));
  }

  /**
   * The Auth tab folded into a header row / query parameter whose value is MASK, so U.buildSpec / toCurl of the result show where the
   * secret goes without containing it. d must already be masked. literal (unresolved cURL): keep what the masked auth fields say ("Bearer {{token}}").
   */
  function foldAuth(d, literal) {
    const out = clone(d), a = out.auth || {};
    const ap = R.authParts(a);
    out.auth = { ...a, type: 'none' };
    if (ap.header) {
      const own = (out.headers || []).some((r) => r && r.enabled !== false && String(r.key || '').trim().toLowerCase() === ap.header[0].toLowerCase());
      if (!own) {
        const value = a.type === 'apikey' && !a.keyValue ? '' : literal && a.type !== 'basic' ? ap.header[1] : MASK;
        out.headers = (out.headers || []).concat([{ key: ap.header[0], value, enabled: true }]);
      }
    }
    if (ap.query && out.url) {
      const sp = U.splitUrl(R.normalizeUrl(out.url));
      const base = sp.base + (sp.hasQuery ? '?' + sp.query : '');
      out.url = base + (base.indexOf('?') < 0 ? '?' : /[?&]$/.test(base) ? '' : '&') + U.encodeQueryPart(ap.query[0]) + '=' + MASK + sp.hash;
    }
    return out;
  }

  /** {url, headers:[[k,v]]} for the request echo, built from the model with secret variables and secret fields masked at the source. */
  function displayOf(m, envDoc, env) {
    const d = foldAuth(M.maskRequest(R.resolveModel(m, maskedVarMap(envDoc, env))), false);
    const sp = R.buildSpec(d);
    return { url: sp.url, headers: M.maskHeaderPairs(sp.headers) };
  }

  /** Every secret value of every environment (flag or name): scrubs text that is not tied to one request (history). */
  function allSecretValues(envDoc) {
    return M.collectSecretValues({ varRows: [envDoc.globals].concat(envDoc.envs.map((e) => e.vars)) });
  }

  /** Real path of p when it lies inside one of allowFileUploadDirs, else null. */
  async function insideUploadDirs(p, config) {
    if (!p || !path.isAbsolute(p) || /^[\\/]{2}/.test(p) || !config.allowFileUploadDirs.length) return null; // UNC / WebDAV paths (two leading backslashes or slashes, which includes the extended-length prefix): refused before any fs call can reach out
    let real;
    try { real = await fs.promises.realpath(p); } catch { return null; }
    for (const d of config.allowFileUploadDirs) {
      let dr;
      try { dr = await fs.promises.realpath(d); } catch { continue; } // a configured directory that does not exist allows nothing
      const rel = path.relative(dr, real);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return real;
    }
    return null;
  }

  /**
   * Check every file field and read its content from ONE open handle: realpath + inside check, open, re-check the path still leads to the
   * handle's file, read. One generic refusal text for every reason (no existence oracle, no real path, no profile path); detail goes to stderr.
   */
  async function checkUploads(spec, config) {
    if (spec.body.mode !== 'formdata') return;
    for (const f of spec.body.fields) {
      if (f.type !== 'file') continue;
      if (!f.path) throw new ToolError('A form-data file field has no file path.');
      const deny = (why) => { log(`upload refused (${why}): ${f.path}`); return new ToolError(UPLOAD_REFUSED); };
      const real = await insideUploadDirs(f.path, config);
      if (!real) throw deny('not inside allowFileUploadDirs, missing or relative');
      let fh;
      try {
        fh = await fs.promises.open(real, 'r');
        const hs = await fh.stat({ bigint: true });
        const again = await insideUploadDirs(real, config); // a swap between the check and the open shows up here
        const ps = again ? await fs.promises.stat(again, { bigint: true }) : null;
        if (!hs.isFile() || !ps || again !== real || ps.ino !== hs.ino || ps.size !== hs.size) throw deny('path changed while opening'); // (dev is not comparable between a handle and a path on Windows)
        if (hs.size > BigInt(MAX_UPLOAD_BYTES)) throw deny('file larger than ' + MAX_UPLOAD_BYTES + ' bytes');
        f.blob = new Blob([await fh.readFile()]);
      } catch (e) {
        if (e instanceof ToolError) throw e;
        throw deny(e.code || e.message);
      } finally { if (fh) await fh.close().catch(() => {}); }
      f.path = real; // the multipart filename is the checked file's own name
    }
  }

  /** Save-time version of the upload rule: a form-data file field may only point inside allowFileUploadDirs (unless the stored request already had that path). */
  async function checkSavedUploads(model, config, vars, stored) {
    const b = model.body;
    if (!b || !Array.isArray(b.formdata)) return;
    const had = new Set(((stored && stored.body && stored.body.formdata) || []).filter((r) => r && r.type === 'file').map((r) => String(r.path || '')));
    for (const r of b.formdata) {
      if (!r || r.type !== 'file' || !r.path || had.has(String(r.path))) continue;
      if (!(await insideUploadDirs(V.resolveVars(r.path, vars), config))) { log(`save refused (upload path): ${r.path}`); throw new ToolError('Not saved: ' + UPLOAD_REFUSED); }
    }
  }

  /**
   * Save-time allow-list rule (a saved request can later be sent from the app, which has no allow-list): the host of the URL and of the OAuth2
   * token URL must be allowed - resolved with the current environments when it contains {{variables}} - unless the stored request already
   * had the same host text. userinfo (user:pass@host) is refused like at send time.
   */
  function checkSavedTargets(model, config, vars, stored) {
    [['Request URL', model.url, stored && stored.url], ['OAuth2 token URL', model.auth && model.auth.tokenUrl, stored && stored.auth && stored.auth.tokenUrl]].forEach(([what, raw, was]) => {
      const url = String(raw === undefined || raw === null ? '' : raw).trim();
      if (!url || (was !== undefined && was !== null && String(was).trim() !== '' && authorityOf(was) === authorityOf(url) && schemeOf(was) === schemeOf(url))) return;
      const resolved = R.normalizeUrl(V.resolveVars(url, vars));
      if (/\{\{/.test(authorityOf(resolved))) {
        throw new ToolError(`Not saved: the host of the ${what} ("${hostLabel(url) || authorityOf(url)}") depends on a variable that is not defined, so it cannot be checked against the allow-list. Define the variable (or write the host out) first.`);
      }
      const r = A.checkUrl(resolved, config.allowedHosts, { configPath: shownConfig, what, shownUrl: M.maskUrl(url), shownHost: hostLabel(url) });
      if (!r.ok) throw new ToolError(`Not saved: ${r.message} (The saved request can be sent from the app, which has no allow-list.)`);
    });
  }

  /** Mark a request node as created / changed by the MCP server. previousHost is set once, before the first unreviewed edit. */
  function markMcp(node, previous, vars) {
    if (node.modifiedBy !== 'mcp') {
      node.previousHost = previous && previous.url ? originOf(previous.url, vars) : null;
      const tu = previous && previous.auth && previous.auth.tokenUrl;
      node.previousTokenHost = tu ? originOf(tu, vars) : null;
    }
    node.modifiedBy = 'mcp';
    node.modifiedAt = Date.now();
  }

  /** Strict write-back for save_request / run_saved_request: a mask with nothing stored in a query / form / JSON body field is refused. */
  /** A secret place holding the mask INSIDE a longer value would be stored literally: refused on every write path. */
  function refusePartialMasks(model) {
    const places = M.partialMaskPlaces(model);
    if (places.length) throw new ToolError(`A value containing "${MASK}" is refused in ${places.slice(0, 5).join(', ')}: send the real value, or exactly "${MASK}" to keep the stored one.`);
  }

  function unmaskOrRefuse(incoming, existing) {
    refusePartialMasks(incoming);
    const r = M.unmaskRequestStrict(incoming, existing);
    if (r.problems.length) {
      throw new ToolError(`${r.problems.slice(0, 5).join(', ')} ${r.problems.length === 1 ? 'is' : 'are'} "${MASK}" but there is no stored value at that place to keep. Send the real value, or put the secret in a secret variable and use {{name}}.`);
    }
    return r.model;
  }

  /** A variable row written through MCP is marked, so the app can warn before a request whose target uses it is sent. */
  const markVarRow = (row, previous) => MK.mcpMarkVarRow(row, previous, M.isSecretVarRow);

  function envVarsOf(envDoc) { const env = pickEnv(envDoc, undefined); return V.buildVarMap(envDoc.globals, env ? env.vars : []); }

  function checkHeaders(spec, scrub) {
    for (const [k, v] of spec.headers) {
      const lower = String(k).trim().toLowerCase();
      if (FORBIDDEN_HEADERS.has(lower) || lower.startsWith('proxy-')) throw new ToolError(`The header "${lower}" cannot be set through the MCP server: it is controlled by the HTTP client.`);
      if (!HEADER_NAME.test(String(k)) || /[\r\n\0]/.test(String(v))) {
        throw new ToolError(`Invalid header "${scrub(String(k)).replace(/[^\x21-\x7e]/g, '?').slice(0, 60)}": its name or value is not allowed (line breaks and control characters are refused). The value is not shown.`);
      }
    }
  }

  /** Allow-list hook for the executor: runs before the first request and before every redirect hop. ctx.shownUrl / shownHost / scrub keep the refusal text free of resolved secrets. */
  function makeCheck(config, what, ctx = {}) {
    const scrub = ctx.scrub || ((t) => t);
    return async (url, hop) => {
      const r = A.checkUrl(url, config.allowedHosts, {
        configPath: shownConfig, what: hop === 0 ? what : 'Redirect target',
        shownUrl: hop === 0 ? ctx.shownUrl : undefined, shownHost: hop === 0 ? ctx.shownHost : undefined,
      });
      if (!r.ok) throw new PolicyError(scrub(r.message), r.code === 'NOT_ALLOWED' ? 'HOST_NOT_ALLOWED' : r.code);
    };
  }

  /** Resolve variables, enforce policy and send. Returns everything the callers need to format / record. */
  async function execute({ model, environment, timeoutMs, followRedirects, what = 'Request URL' }) {
    const config = getConfig();
    const { doc: envDoc } = await data.read('environments');
    const env = pickEnv(envDoc, environment);
    const vars = V.buildVarMap(envDoc.globals, env ? env.vars : []);
    const m = clone(model);
    if (timeoutMs !== undefined) m.settings.timeoutMs = timeoutMs;
    if (followRedirects !== undefined) m.settings.followRedirects = followRedirects;
    const unresolved = R.collectUnresolved(m, vars);
    const resolved = R.resolveModel(m, vars);
    if (!resolved.url) throw new ToolError('The request has no URL');
    const problem = R.bodyError(resolved);
    if (problem) throw new ToolError(problem);
    const spec = R.buildSpec(resolved);
    const wanted = Number(m.settings.timeoutMs);
    spec.timeoutMs = wanted > 0 ? Math.min(wanted, config.timeoutMs) : config.timeoutMs; // config.timeoutMs is also the ceiling
    const secrets = M.collectSecretValues({ auth: resolved.auth, headers: spec.headers, varRows: [envDoc.globals, env && env.vars], model: resolved });
    const scrub = M.makeScrubber(secrets);
    const display = displayOf(m, envDoc, env); // url + headers for the agent, built from the model: secrets are masked at the source
    checkHeaders(spec, scrub);
    await checkUploads(spec, config);
    const ctx = { shownUrl: display.url, shownHost: hostLabel(m.url), scrub };
    const res = await executeRequest(spec, { maxResponseBytes: config.maxResponseBytes, redirects: { max: MAX_REDIRECTS, check: makeCheck(config, what, ctx) } });
    log(`${spec.method} ${safeHost(spec.url)} -> ${res.ok ? res.status : res.code}`);
    return { config, envDoc, env, m, resolved, spec, secrets, scrub, display, unresolved, res };
  }

  function historyError(code) {
    const c = String(code || 'ERROR').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'ERROR';
    return { errorCode: c, error: ERROR_TEXT[c] ? `${ERROR_TEXT[c]} (${c})` : `Request failed (${c})` };
  }

  async function recordHistory(run) {
    const { res, m } = run;
    const entry = {
      id: crypto.randomUUID(), ts: Date.now(), request: clone(m),
      status: res.ok ? res.status : null, timeMs: Math.round(res.timeMs || 0), sizeBytes: res.ok ? res.sizeBytes || 0 : 0, source: 'mcp',
    };
    if (!res.ok) Object.assign(entry, historyError(res.code)); // never the message itself: it can quote a URL or header that held a secret
    await data.mutate('history', (d) => { d.entries = H.addEntry(d.entries, entry, H.HISTORY_CAP); });
  }

  /** Apply the request's Vars rows to the response and persist them into the environment / globals. -> [{variable, scope, ok, value?, error?}] */
  async function applyExtraction(run, rows) {
    const active = rows.filter((r) => r && r.enabled !== false && (String(r.variable || '').trim() !== '' || String(r.expr || '').trim() !== ''));
    let results = X.applyExtractions(run.res, rows).map((r, i) => {
      const source = (active[i] && active[i].source) || 'json';
      // a value that holds the mask (an API that echoes what get_request showed) must never be stored as the real value
      if (r.ok && String(r.value).includes(MASK)) return { variable: r.variable, scope: r.scope, value: '', ok: false, error: 'masked value not stored', source };
      return { ...r, source };
    });
    if (!results.length) return undefined;
    const envId = run.env ? run.env.id : null;
    const sensitive = (r) => r.source === 'header' || r.source === 'cookie' || run.scrub(r.value) !== r.value; // a header / cookie, or a value we know is a secret
    let final = results.map((r) => ({ ...r, secret: M.isSecretVarName(r.variable) || (r.ok && sensitive(r)) }));
    if (results.some((r) => r.ok)) {
      final = await data.mutate('environments', async (doc) => {
        const memo = {}; // collections / history are read once for all variables of this response
        const out = [];
        for (const r of results) { // one variable at a time: a write the guard refuses is reported for that variable only, the others still go through
          const e = envId ? doc.envs.find((x) => x.id === envId) : null;
          const target = r.scope === 'globals' ? doc.globals : e ? e.vars : [];
          if (r.ok && INVISIBLE.test(r.variable) && !target.some((x) => x && String(x.key || '').trim() === r.variable)) { // as set_variable: only an existing one
            out.push({ variable: r.variable, scope: r.scope, value: '', ok: false, secret: false, error: INVISIBLE_NAME });
            continue;
          }
          const snap = clone({ envs: doc.envs, globals: doc.globals, activeEnv: doc.activeEnv });
          const [w] = X.writeExtractions([r], e ? e.vars : null, doc.globals);
          const list = w.scope === 'globals' ? doc.globals : e ? e.vars : [];
          const row = w.ok ? list.filter((x) => x && String(x.key || '').trim() === w.variable).pop() : null;
          if (row && sensitive(w)) row.secret = true; // a created / updated variable that holds a header, cookie or known secret is flagged
          if (row) {
            const wasRows = w.scope === 'globals' ? snap.globals : (snap.envs.find((x) => x.id === envId) || { vars: [] }).vars;
            const was = wasRows.filter((x) => x && String(x.key || '').trim() === w.variable).pop();
            if (!was || String(was.value) !== String(row.value) || was.enabled === false) markVarRow(row, was || null);
            try { await assertVars(snap, doc, memo); } catch (err) {
              if (!(err instanceof GuardError)) throw err;
              doc.envs = snap.envs; doc.globals = snap.globals; // undo this one write
              log(`extraction refused: ${w.variable} (${err.requestName})`);
              out.push({ variable: w.variable, scope: w.scope, value: '', ok: false, secret: false, error: `would redirect ${err.requestName} to a non-allowed host` });
              continue;
            }
          }
          out.push({ ...w, secret: M.isSecretVarName(w.variable) || !!(row && row.secret) });
        }
        return out;
      });
    }
    return final.map((w) => (w.ok
      ? { variable: w.variable, scope: w.scope, ok: true, value: w.secret ? MASK : trunc(run.scrub(w.value), 200) }
      : { variable: w.variable, scope: w.scope, ok: false, error: run.scrub(w.error) }));
  }

  function formatResult(run, variablesSet, warnings) {
    const { res, config, scrub, display } = run;
    const max = config.maxResponseChars;
    let body, charCut = false, total, withheld = 0;
    if (res.isBinary) body = `<binary ${res.sizeBytes} bytes, content-type ${scrub(res.contentType || 'unknown')}>`;
    else {
      let t = scrub(res.body);
      if (res.truncated && scrub.maxLen > 1) { // the download stopped mid-text: a secret may begin right before the cut, and its start matches no pattern. Withhold the tail it could occupy.
        withheld = Math.min(t.length, scrub.maxLen - 1);
        t = t.slice(0, t.length - withheld);
      }
      total = t.length;
      charCut = t.length > max;
      body = charCut ? t.slice(0, max) : t; // scrub first, then cut: a secret can never be left half-visible
    }
    const gqlErrors = res.isBinary ? [] : G.graphqlErrorMessages(res.body).map(scrub);
    const out = {
      status: res.status, statusText: scrub(res.statusText || ''), timeMs: res.timeMs, sizeBytes: res.sizeBytes,
      contentType: scrub(res.contentType || ''),
      headers: M.maskHeaderPairs(res.headers).map(([k, v]) => [k, scrub(v)]),
      body, truncated: charCut || !!res.truncated,
    };
    if (charCut) out.bodyCharsTotal = total;
    if (res.truncated) { out.bodyBytesTruncated = true; out.note = `The response was cut after ${res.sizeBytes} bytes (maxResponseBytes in the MCP config); the rest was not downloaded.`; }
    if (withheld) out.truncatedNote = `The last ${withheld} characters of the downloaded text were withheld because the cut could have split a secret value.`;
    if (gqlErrors.length) out.graphqlErrors = gqlErrors;
    if (variablesSet) out.variablesSet = variablesSet;
    out.unresolvedVariables = run.unresolved;
    const show = (u) => (u === run.spec.url ? display.url : scrub(u)); // the URL we sent is shown from the model (masked); later hops come from the server
    out.finalUrl = show(res.finalUrl);
    out.redirects = (res.redirects || []).map((r) => ({ status: r.status, from: show(r.from), to: show(r.to) }));
    out.request = { method: run.spec.method, url: display.url, headers: display.headers.map(([k, v]) => [k, scrub(v)]) };
    out.environment = run.env ? run.env.name : null;
    if (warnings && warnings.length) out.warnings = warnings;
    out.untrustedContent = true; // status line, headers and body come from the remote server
    return out;
  }

  /** The send pipeline shared by send_request / run_saved_request / graphql_query. */
  async function sendFlow(model, opts) {
    const run = await execute({ model, environment: opts.environment, timeoutMs: opts.timeoutMs, followRedirects: opts.followRedirects });
    const warnings = [];
    if (R.bodyNotSent(run.resolved)) warnings.push(`The body was not sent: ${run.resolved.method} requests carry no body. Use POST (or another method) to send it.`);
    // A refusal at the first hop sent nothing; a refusal of a later redirect hop (res.sent) happened after the first request had gone out and is recorded.
    // The agent has no way to skip the history entry (an old saveToHistory argument is ignored).
    const sent = run.res.ok || run.res.sent === true || !NOT_SENT.has(run.res.code);
    if (sent) {
      try { await recordHistory(run); } catch (e) { warnings.push('Could not record the history entry.'); log('history write failed: ' + e.message); }
    }
    if (!run.res.ok) {
      const code = run.res.code;
      const policy = NOT_SENT.has(code) || code === 'TOO_MANY_REDIRECTS';
      throw new ToolError(policy ? run.scrub(run.res.error) : `Request failed (${code}): ${run.scrub(run.res.error)}`);
    }
    let variablesSet;
    const rows = opts.applyExtract === false ? [] : run.m.extract;
    if (rows && rows.length) {
      try { variablesSet = await applyExtraction(run, rows); } catch (e) { warnings.push('Could not persist the extracted variables.'); log('extracted variables not saved: ' + (e && e.message)); }
    }
    return formatResult(run, variablesSet, warnings);
  }

  /* ------------------------------------------------------------ requests */

  async function send_request(a) {
    if (!a.url) throw new ToolError('url is required');
    const model = requestFromInput({ method: a.method, url: a.url, params: a.params, headers: a.headers, body: a.body, auth: a.auth, extract: a.extract });
    return sendFlow(model, a);
  }

  async function run_saved_request(a) {
    const { doc } = await data.read('collections');
    const node = findItem(doc.collections, a.id || a.path, 'request');
    let input = clone(node.request);
    const hasOverrides = a.overrides && Object.keys(a.overrides).length > 0;
    if (hasOverrides) {
      const ov = { ...a.overrides };
      if (ov.url !== undefined && ov.params === undefined) input.params = (input.params || []).filter((p) => p.enabled === false); // the old URL's query rows must not be re-added
      input = { ...input, ...ov };
    }
    let model = requestFromInput(input);
    if (hasOverrides) model = unmaskOrRefuse(model, node.request); // an override copied from get_request keeps the stored secret (the send below enforces the allow-list on the resolved host)
    const out = await sendFlow(model, a);
    out.savedRequest = { id: node.id, name: node.name };
    return out;
  }

  async function graphql_query(a) {
    const model = requestFromInput({
      method: 'POST', url: a.url, headers: a.headers, auth: a.auth,
      body: { mode: 'graphql', graphql: { query: a.query, variables: a.variables, operationName: a.operationName } },
    });
    return sendFlow(model, a);
  }

  /* ------------------------------------------------------------ GraphQL schema */

  function fieldLine(f) { return { name: f.name, args: f.args.map((x) => `${x.name}: ${x.type}`).join(', '), returns: f.type, ...(f.deprecated ? { deprecated: true } : {}) }; }

  async function graphql_fetch_schema(a) {
    let base = { url: a.url, headers: a.headers, auth: a.auth };
    if (a.id || a.path) {
      const { doc } = await data.read('collections');
      const node = findItem(doc.collections, a.id || a.path, 'request');
      base = { url: a.url || node.request.url, headers: a.headers || node.request.headers, auth: a.auth || node.request.auth };
    }
    if (!base.url) throw new ToolError('Give a url, or the id/path of a saved GraphQL request');
    const model = requestFromInput({ method: 'POST', ...base, body: { mode: 'graphql', graphql: { query: G.GRAPHQL_INTROSPECTION_QUERY } } });
    const run = await execute({ model, environment: a.environment, what: 'GraphQL schema URL' });
    if (!run.res.ok) throw new ToolError(`Schema request failed (${run.res.code}): ${run.scrub(run.res.error)}`);
    const parsed = G.parseIntrospection(run.res.isBinary ? '' : run.res.body);
    if (!parsed.ok) throw new ToolError(`${run.scrub(parsed.error)} (HTTP ${run.res.status})`);
    const s = parsed.schema;
    const out = { url: run.display.url, queryType: s.queryType, mutationType: s.mutationType, subscriptionType: s.subscriptionType, typeCount: s.typeCount, untrustedContent: true };
    if (a.type) {
      const t = G.schemaType(s, a.type); // the schema's own types only: "constructor" is not one
      if (!t) throw new ToolError(`No type "${a.type}" in the schema`);
      out.type = {
        name: t.name, kind: t.kind, description: t.description, fields: t.fields.map(fieldLine),
        inputFields: t.inputFields.map((f) => ({ name: f.name, type: f.type, required: f.required })), enumValues: t.enumValues.map((v) => v.name), possibleTypes: t.possibleTypes,
      };
    } else {
      out.roots = {};
      for (const r of G.rootTypes(s)) out.roots[r.label] = r.type.fields.slice(0, 300).map(fieldLine);
      const rootNames = [s.queryType, s.mutationType, s.subscriptionType];
      out.otherTypes = Object.keys(s.types).filter((n) => !rootNames.includes(n)).slice(0, 300);
      out.hint = 'Pass type:"<Name>" to list the fields of one type.';
    }
    return out;
  }

  /* ------------------------------------------------------------ OAuth 2 (client credentials) for a saved request */

  async function oauth2_fetch_token(a) {
    const { doc } = await data.read('collections');
    const node = findItem(doc.collections, a.id || a.path, 'request');
    const config = getConfig();
    const { doc: envDoc } = await data.read('environments');
    const env = pickEnv(envDoc, a.environment);
    const vars = V.buildVarMap(envDoc.globals, env ? env.vars : []);
    const au = R.resolveModel(R.normalizeRequest({ auth: node.request.auth }), vars).auth;
    if (!au.tokenUrl) throw new ToolError('The request has no OAuth2 access token URL');
    if (!au.clientId) throw new ToolError('The request has no OAuth2 client ID');
    const secrets = M.collectSecretValues({ auth: au, varRows: [envDoc.globals, env && env.vars] });
    let scrub = M.makeScrubber(secrets);
    const fields = [{ key: 'grant_type', value: 'client_credentials' }];
    if (au.scope) fields.push({ key: 'scope', value: au.scope });
    const headers = [['Content-Type', R.URLENCODED], ['Accept', 'application/json']];
    if (au.clientAuth === 'basic') headers.push(['Authorization', 'Basic ' + R.b64(au.clientId + ':' + au.clientSecret)]);
    else { fields.push({ key: 'client_id', value: au.clientId }); fields.push({ key: 'client_secret', value: au.clientSecret }); }
    const wanted = Number(node.request.settings && node.request.settings.timeoutMs) || config.timeoutMs;
    const rawTokenUrl = node.request.auth.tokenUrl;
    const spec = { method: 'POST', url: R.normalizeUrl(au.tokenUrl), headers, body: { mode: 'urlencoded', fields }, timeoutMs: Math.min(config.timeoutMs, wanted), followRedirects: true };
    const ctx = { shownUrl: M.maskUrl(rawTokenUrl), shownHost: hostLabel(rawTokenUrl), scrub };
    const res = await executeRequest(spec, { maxResponseBytes: config.maxResponseBytes, redirects: { max: MAX_REDIRECTS, check: makeCheck(config, 'OAuth2 token URL', ctx) } });
    if (!res.ok) throw new ToolError(`Token request failed (${res.code}): ${scrub(res.error)}`);
    let json;
    try { json = JSON.parse(res.body); } catch { json = null; }
    if (json && json.access_token) scrub = M.makeScrubber(secrets.concat([String(json.access_token)])); // the new token must not come back in any text either
    if (res.status >= 400 || !json || !json.access_token) {
      const detail = json && (json.error_description || json.error) ? json.error_description || json.error : String(res.body).slice(0, 200);
      throw new ToolError(scrub(`HTTP ${res.status} - no access_token. ${detail}`));
    }
    const bits = [`Token received (HTTP ${res.status})`];
    if (json.token_type) bits.push(String(json.token_type));
    if (json.expires_in) bits.push('expires in ' + json.expires_in + ' s');
    if (json.scope) bits.push('scope: ' + json.scope);
    const message = scrub(bits.join(' · '));
    const token = String(json.access_token);
    await data.mutate('collections', (d) => {
      const f = T.findNode(d.collections, node.id);
      if (!f || f.node.type !== 'request') throw new ToolError('The request was deleted while the token was being fetched');
      markMcp(f.node, f.node.request, vars); // the token changed: the app shows the "edited by MCP" notice like after any other MCP write
      f.node.request.auth.accessToken = token;
      f.node.request.auth.tokenInfo = message;
    });
    return { ok: true, message, savedTo: { id: node.id, name: node.name }, note: 'The token is stored in the request (auth.accessToken) and is never shown here.', untrustedContent: true }; // message quotes token_type / scope / expires_in from the remote server
  }

  /* ------------------------------------------------------------ collections */

  function summarize(n) {
    if (n.type === 'request') return { type: 'request', id: n.id, name: n.name, method: n.request.method, url: M.maskUrl(n.request.url) };
    return { type: n.type || 'collection', id: n.id, name: n.name, requestCount: T.countRequests(n), items: n.items.map(summarize) };
  }

  async function list_collections() {
    const { doc } = await data.read('collections');
    return { collections: doc.collections.map(summarize) };
  }

  async function get_request(a) {
    const { doc } = await data.read('collections');
    const node = findItem(doc.collections, a.id || a.path, 'request');
    return { id: node.id, name: node.name, path: pathOf(doc.collections, node.id), request: M.maskRequest(node.request), ...(node.modifiedBy === 'mcp' ? { editedByMcp: true } : {}), note: `Secrets show as ${MASK}; send ${MASK} back unchanged to keep the stored value.` };
  }

  async function save_request(a) {
    const config = getConfig();
    const { doc: envDoc } = await data.read('environments');
    const vars = envVarsOf(envDoc);
    return data.mutate('collections', async (doc) => {
      const cols = doc.collections;
      let node, created = false;
      if (a.id) {
        const f = T.findNode(cols, a.id);
        if (!f || f.node.type !== 'request') throw new ToolError(`No saved request with id "${a.id}". Omit id to create a new one.`);
        if (a.parent) throw new ToolError('To move an existing request use move_item; save_request with an id only overwrites it.');
        node = f.node;
        if (a.request !== undefined) {
          const model = unmaskOrRefuse(requestFromInput(a.request), node.request);
          checkSavedTargets(model, config, vars, node.request);
          await guard.assertSavedTargets(envDoc, model, node.request);
          await checkSavedUploads(model, config, vars, node.request);
          markMcp(node, node.request, vars);
          node.request = model;
        }
        if (a.name !== undefined) node.name = cleanName(a.name, 'request');
      } else {
        if (a.request === undefined) throw new ToolError('request is required when creating');
        if (!a.parent) throw new ToolError('parent (collection/folder id or path) is required when creating a request');
        const parent = resolveParent(cols, a.parent, a.createFolders === true);
        const model = unmaskOrRefuse(requestFromInput(a.request), null);
        checkSavedTargets(model, config, vars, null);
        await guard.assertSavedTargets(envDoc, model, null);
        await checkSavedUploads(model, config, vars, null);
        node = { type: 'request', id: T.newId('r'), name: cleanName(a.name === undefined ? R.requestTitle(model) : a.name, 'request'), request: model };
        markMcp(node, null, vars);
        if (!T.insertNode(cols, parent.id, node)) throw new ToolError(T.tooDeep(cols, parent.id, node) ? T.TOO_DEEP : 'Could not insert the request there');
        created = true;
      }
      return { id: node.id, name: node.name, path: pathOf(cols, node.id), created };
    });
  }

  async function create_collection(a) {
    const name = cleanName(a.name, 'collection');
    return data.mutate('collections', (doc) => {
      const c = { id: T.newId('c'), name, items: [] };
      doc.collections.push(c);
      return { id: c.id, name, path: name };
    });
  }

  async function create_folder(a) {
    const name = cleanName(a.name, 'folder');
    return data.mutate('collections', (doc) => {
      const parent = resolveParent(doc.collections, a.parent, false);
      const f = { type: 'folder', id: T.newId('f'), name, items: [] };
      if (!T.insertNode(doc.collections, parent.id, f)) throw new ToolError(T.tooDeep(doc.collections, parent.id, f) ? T.TOO_DEEP : 'Could not create the folder there');
      return { id: f.id, name, path: pathOf(doc.collections, f.id) };
    });
  }

  async function rename_item(a) {
    const name = cleanName(a.name, 'item');
    return data.mutate('collections', (doc) => {
      const node = findItem(doc.collections, a.id || a.path);
      const old = node.name;
      node.name = name;
      return { id: node.id, oldName: old, name, path: pathOf(doc.collections, node.id) };
    });
  }

  async function move_item(a) {
    return data.mutate('collections', (doc) => {
      const cols = doc.collections;
      const node = findItem(cols, a.id || a.path);
      const target = a.parent === undefined || a.parent === null || a.parent === '' ? null : resolveParent(cols, a.parent, false);
      const parentId = target ? target.id : null;
      if (!T.canMove(cols, node.id, parentId)) {
        let why = 'Collections cannot be moved into another collection or folder.';
        if (parentId === null) why = 'Only whole collections can be placed at the top level; give a parent collection/folder for this item.';
        else if (target.id === node.id || T.isDescendant(cols, node.id, target.id)) why = 'Cannot move an item into itself or one of its own descendants.';
        else if (T.tooDeep(cols, parentId, node)) why = T.TOO_DEEP;
        throw new ToolError(why);
      }
      if (!T.moveNode(cols, node.id, parentId, a.index)) throw new ToolError('The move was not possible');
      return { id: node.id, name: node.name, path: pathOf(cols, node.id) };
    });
  }

  async function delete_item(a) {
    return data.mutate('collections', (doc) => {
      const node = findItem(doc.collections, a.id || a.path);
      const removedPath = pathOf(doc.collections, node.id);
      const requests = T.countRequests(node);
      T.removeNode(doc.collections, node.id);
      return { deleted: { id: node.id, name: node.name, path: removedPath, type: node.type || 'collection' }, requestsRemoved: requests };
    });
  }

  async function import_collection(a) {
    let parsed;
    try { parsed = JSON.parse(a.json); } catch (e) { log('import_collection: JSON.parse failed: ' + e.message); throw new ToolError('The JSON is not valid.'); }
    const r = T.importDoc(parsed);
    if (!r.ok) throw new ToolError('Import failed: ' + r.error);
    const config = getConfig();
    const { doc: envDoc } = await data.read('environments');
    const vars = envVarsOf(envDoc);
    const reqs = [];
    (function fix(items) { items.forEach((n) => { if (n.type === 'request') { try { refusePartialMasks(n.request); } catch (e) { throw new ToolError(`Import refused at "${n.name}". ${e.message}`); } n.request = M.unmaskRequest(n.request, null); reqs.push(n); } else fix(n.items); }); })(r.collection.items);
    for (const n of reqs) { // all or nothing: one request aimed at a host that is not allowed refuses the whole import
      try { checkSavedTargets(n.request, config, vars, null); await guard.assertSavedTargets(envDoc, n.request, null); await checkSavedUploads(n.request, config, vars, null); } catch (e) { if (e instanceof ToolError) throw new ToolError(`Import refused at "${n.name}". ${e.message}`); throw e; }
      markMcp(n, null, vars);
    }
    await data.mutate('collections', (doc) => { doc.collections.push(clone(r.collection)); });
    return { id: r.collection.id, name: r.collection.name, requests: T.countRequests(r.collection), note: `${MASK} secrets in the import became empty values. The requests are marked "edited by MCP" in the app until you save them there.` };
  }

  async function export_collection(a) {
    const { doc } = await data.read('collections');
    const node = findItem(doc.collections, a.id || a.path, 'container');
    if (doc.collections.indexOf(node) < 0) throw new ToolError('Only whole collections can be exported; give a collection id or name.');
    const ex = T.exportDoc(node);
    ex.collection = M.maskNode(ex.collection);
    return { name: node.name, requests: T.countRequests(node), json: JSON.stringify(ex, null, 2) };
  }

  /* ------------------------------------------------------------ environments */

  function presentVars(rows) {
    return M.maskVarRows(rows).filter((r) => r && String(r.key || '').trim() !== '').map((r) => ({ name: r.key, value: r.value, enabled: r.enabled !== false, secret: M.isSecretVarRow(r) }));
  }

  async function list_environments() {
    const { doc } = await data.read('environments');
    const active = doc.envs.find((e) => e.id === doc.activeEnv);
    return {
      activeEnvironment: active ? active.name : null,
      environments: doc.envs.map((e) => ({ id: e.id, name: e.name, active: e.id === doc.activeEnv, variables: presentVars(e.vars) })),
      globals: presentVars(doc.globals),
      note: `Secret values show as ${MASK}.`,
    };
  }

  async function set_active_environment(a) {
    return data.mutate('environments', async (doc) => {
      const before = clone(doc), ref = a.environment;
      if (ref === null || ref === undefined || String(ref).trim() === '' || String(ref).trim().toLowerCase() === 'none') {
        doc.activeEnv = '';
        await assertVars(before, doc);
        return { activeEnvironment: null };
      }
      const env = pickEnv({ ...doc, activeEnv: '' }, ref);
      doc.activeEnv = env.id;
      await assertVars(before, doc); // a saved request that resolves to another host in the new environment is refused
      return { activeEnvironment: env.name };
    });
  }

  function newEnvId() { return 'env_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); }

  // A variable written through MCP is secret unless the agent says secret:false AND the name does not look secret. The flag can only go false -> true.
  const newRowSecret = (key, flag) => !(flag === false && !M.isSecretVarName(key));
  const refuseMaskInside = (v) => { if (v !== MASK && v.includes(MASK)) throw new ToolError(`A value containing "${MASK}" is refused: send the real value, or exactly "${MASK}" to keep the stored one.`); };

  async function create_environment(a) {
    const name = cleanName(a.name, 'environment');
    const given = Array.isArray(a.variables) ? a.variables : null;
    const vars = (a.variables === undefined ? [] : rowsFrom(a.variables)).map((r, i) => {
      const row = { ...r };
      refuseMaskInside(String(row.value));
      row.secret = newRowSecret(row.key, given && given[i] ? given[i].secret : undefined);
      if (row.value === MASK) row.value = ''; // nothing stored to keep for a brand-new environment
      return row;
    }).filter((r) => r.key.trim());
    vars.forEach((r) => { r.key = r.key.trim(); refuseInvisible(r.key); });
    return data.mutate('environments', async (doc) => {
      if (doc.envs.some((e) => String(e.name).toLowerCase() === name.toLowerCase())) throw new ToolError(`An environment named "${name}" already exists`);
      const before = clone(doc);
      const env = { id: newEnvId(), name, vars: clone(vars) };
      env.vars.forEach((r) => markVarRow(r, null));
      doc.envs.push(env);
      await assertVars(before, doc);
      return { id: env.id, name, variableCount: env.vars.length };
    });
  }

  function varRowsOf(doc, ref) {
    if (String(ref).trim().toLowerCase() === 'globals') return { rows: doc.globals, label: 'globals' };
    const env = pickEnv({ ...doc, activeEnv: '' }, ref);
    if (!env) throw new ToolError('Name an environment, or "globals"');
    return { rows: env.vars, label: env.name };
  }

  function checkVarName(name) {
    const n = String(name === undefined || name === null ? '' : name).trim();
    if (!n) throw new ToolError('name is required');
    if (/[{}]/.test(n)) throw new ToolError('A variable name cannot contain { or }');
    return n;
  }

  async function set_variable(a) {
    const name = checkVarName(a.name);
    const value = a.value === undefined || a.value === null ? '' : String(a.value);
    refuseMaskInside(value);
    return data.mutate('environments', async (doc) => {
      const before = clone(doc);
      const { rows, label } = varRowsOf(doc, a.environment);
      const find = () => rows.filter((r) => r && String(r.key || '').trim() === name).pop();
      const existing = find();
      if (!existing) refuseInvisible(name);
      const was = existing ? clone(existing) : null;
      if (existing && existing.secret === true && a.secret === false) {
        throw new ToolError(`"${name}" is flagged secret in ${label}; the MCP server cannot clear that flag. Un-flag secrets in the app.`);
      }
      if (existing && value === MASK) existing.enabled = true; // "keep what is stored"
      else X.setVarRow(rows, name, value === MASK ? '' : value);
      const row = find();
      if (!existing) row.secret = newRowSecret(name, a.secret); // new variables are secret by default
      else if (a.secret === true) row.secret = true;           // existing ones: false -> true only
      if (!was || value !== MASK && String(was.value === undefined || was.value === null ? '' : was.value) !== value || was.enabled === false) markVarRow(row, was);
      await assertVars(before, doc); // the new value must not move a saved request's host / token URL / upload path off the allow-list
      return { ok: true, environment: label, name, created: !existing, secret: M.isSecretVarRow(row) }; // the value is never echoed
    });
  }

  async function delete_variable(a) {
    const name = checkVarName(a.name);
    return data.mutate('environments', async (doc) => {
      const beforeDoc = clone(doc);
      const { rows, label } = varRowsOf(doc, a.environment);
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i] && String(rows[i].key || '').trim() === name) rows.splice(i, 1);
      if (rows.length === before) throw new ToolError(`No variable "${name}" in ${label}`);
      await assertVars(beforeDoc, doc); // a global of the same name may now show through
      return { ok: true, environment: label, name, rowsRemoved: before - rows.length };
    });
  }

  /* ------------------------------------------------------------ history */

  async function list_history(a) {
    const { doc } = await data.read('history');
    const { doc: envDoc } = await data.read('environments');
    const scrub = M.makeScrubber(allSecretValues(envDoc)); // second line of defence for text stored by older versions
    const limit = Math.max(1, Math.min(100, a.limit || 20));
    // The filter is matched against what the agent is shown (masked + scrubbed), never against the raw entry: otherwise
    // `filter: "api_key=abc"` would confirm a guessed secret one character at a time.
    const shown = doc.entries.map((e) => {
      const mk = M.maskHistoryEntry(e);
      const o = {
        id: mk.id, time: H.isoTime(mk.ts), source: mk.source || 'app', method: mk.request.method, url: scrub(String(mk.request.url === undefined ? '' : mk.request.url)),
        status: mk.status === undefined ? null : mk.status, timeMs: mk.timeMs, sizeBytes: mk.sizeBytes,
      };
      if (mk.error) o.error = scrub(String(mk.error));
      if (mk.errorCode) o.errorCode = String(mk.errorCode).replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
      if (a.includeRequest) o.request = mk.request;
      return o;
    });
    const list = shown.filter((o) => H.historyMatches({ request: { method: o.method, url: o.url }, status: o.status }, a.filter)).slice(0, limit);
    return { total: doc.entries.length, returned: list.length, entries: list };
  }

  /* ------------------------------------------------------------ cURL */

  async function import_curl(a) {
    let parsed;
    try { parsed = C.parseCurl(a.command); } catch (e) { throw new ToolError('Could not parse the cURL command: ' + e.message); }
    const warnings = parsed.warnings || [];
    const model = requestFromInput(parsed);
    const out = { request: M.maskRequest(model), warnings };
    if (a.save) {
      const config = getConfig();
      const { doc: envDoc } = await data.read('environments');
      const vars = envVarsOf(envDoc);
      refusePartialMasks(model);
      const stored = M.unmaskRequest(model, null); // same write-back rule as save_request: a mask with nothing stored becomes empty, never the literal
      checkSavedTargets(stored, config, vars, null);
      await guard.assertSavedTargets(envDoc, stored, null);
      await checkSavedUploads(stored, config, vars, null);
      out.saved = await data.mutate('collections', (doc) => {
        const parent = resolveParent(doc.collections, a.save.parent, a.save.createFolders === true);
        const node = { type: 'request', id: T.newId('r'), name: cleanName(a.save.name === undefined ? R.requestTitle(stored) : a.save.name, 'request'), request: clone(stored) };
        markMcp(node, null, vars);
        if (!T.insertNode(doc.collections, parent.id, node)) throw new ToolError(T.tooDeep(doc.collections, parent.id, node) ? T.TOO_DEEP : 'Could not insert the request there');
        return { id: node.id, name: node.name, path: pathOf(doc.collections, node.id) };
      });
    }
    return out;
  }

  async function to_curl(a) {
    let model;
    if (a.id || a.path) {
      const { doc } = await data.read('collections');
      model = clone(findItem(doc.collections, a.id || a.path, 'request').request);
    } else if (a.request) model = requestFromInput(a.request);
    else throw new ToolError('Give id/path of a saved request, or a request object');
    model = R.normalizeRequest(model);
    const { doc: envDoc } = await data.read('environments');
    const env = pickEnv(envDoc, a.environment);
    const vars = V.buildVarMap(envDoc.globals, env ? env.vars : []);
    const resolved = R.resolveModel(model, vars);
    if (!resolved.url) throw new ToolError('The request has no URL');
    const problem = R.bodyError(resolved);
    if (problem) throw new ToolError(problem);
    const spec = R.buildSpec(resolved);
    const scrub = M.makeScrubber(M.collectSecretValues({ auth: resolved.auth, headers: spec.headers, varRows: [envDoc.globals, env && env.vars], model: resolved }));
    // the cURL text is built from the model with secrets masked at the source; scrubbing is the second line of defence
    const shown = a.resolveVariables === false
      ? foldAuth(M.maskRequest(model, { keepRefs: true }), true)
      : foldAuth(M.maskRequest(R.resolveModel(model, maskedVarMap(envDoc, env))), false);
    return { curl: scrub(C.toCurl(shown)), unresolvedVariables: R.collectUnresolved(model, vars), note: `Secret values are replaced by ${MASK}.` };
  }

  return {
    tools: {
      send_request, run_saved_request, list_collections, get_request, save_request, create_collection, create_folder, rename_item, move_item,
      delete_item, import_collection, export_collection, list_environments, set_active_environment, create_environment, set_variable,
      delete_variable, list_history, import_curl, to_curl, graphql_fetch_schema, graphql_query, oauth2_fetch_token,
    },
    getConfig,
  };
}

module.exports = { createEngine, ToolError };
