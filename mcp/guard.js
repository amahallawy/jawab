'use strict';
/*
 * Variable re-pointing guard. A saved request (or an MCP-sent history entry the user can re-open) names its target with {{variables}}:
 * "{{base}}/users", an OAuth2 token URL, a form-data file path. The app that later sends it has no allow-list, so an agent that could
 * change {{base}} could aim the user's secrets at its own host. Every writer of environments / globals / the active environment runs
 * assertVarChange(before, after) inside its read-modify-write; a change that moves a target to somewhere the allow-list does not
 * allow (or a file path out of allowFileUploadDirs) is refused, naming the variable and the request but never a value.
 */
const path = require('node:path');
const R = require('../lib/request');
const V = require('../lib/vars');
const A = require('../lib/allowlist');
const M = require('../lib/mask');
const MK = require('../lib/mcpmarks');
const { ToolError } = require('./model');

/** A refused change. variable / requestName / kind ('url' | 'tokenUrl' | 'file') let a caller word its own message. */
class GuardError extends ToolError {
  constructor(message, info) { super(message); Object.assign(this, info); }
}

const KIND_LABEL = { url: 'URL', tokenUrl: 'OAuth2 token URL', file: 'file upload path' };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const short = (s, n) => (String(s).length > n ? String(s).slice(0, n) + '…' : String(s));

/** Evaluation contexts of an environments document: globals alone, and globals + each environment. key -> {label, vars}. */
function contextsOf(doc) {
  const m = new Map();
  m.set('globals', { label: 'with no environment (globals only)', vars: V.buildVarMap(doc.globals) });
  for (const e of doc.envs) m.set('env:' + e.id, { label: `in environment "${short(e.name, 60)}"`, vars: V.buildVarMap(doc.globals, e.vars) });
  return m;
}
const activeKeyOf = (doc) => (doc.activeEnv && doc.envs.some((e) => e.id === doc.activeEnv) ? 'env:' + doc.activeEnv : 'globals');

/** Names whose value differs between two variable maps (null = no such context: every defined name counts as new). */
function changedNames(b, a) {
  const out = new Set();
  const bb = b || {};
  for (const n of Object.keys(a)) if (!has(bb, n) || bb[n] !== a[n]) out.add(n);
  for (const n of Object.keys(bb)) if (!has(a, n)) out.add(n);
  return out;
}

/** {url, key} for a URL template resolved with vars, or null when the result is not a sendable absolute URL. */
function resolveTarget(text, vars) {
  const url = R.normalizeUrl(V.resolveVars(text, vars));
  const key = MK.mcpOriginKey(url);
  return key ? { url, key } : null;
}

function createGuard({ data, getConfig, insideUploadDirs, shownConfig, hostLabel }) {
  /** Saved requests + MCP-sent history entries that have {{variables}} in a target: [{label, templates:[{kind, text, names}]}] and name -> items. */
  async function loadWatched() {
    const { doc: cols } = await data.read('collections');
    const { doc: hist } = await data.read('history');
    const items = [], index = new Map();
    const add = (req, label) => {
      const templates = MK.mcpTargetTemplates(req).filter((t) => t.text.indexOf('{{') >= 0).map((t) => ({ ...t, names: MK.mcpVarNames(t.text) })).filter((t) => t.names.length);
      if (!templates.length) return;
      const item = { label, templates };
      items.push(item);
      for (const t of templates) for (const n of t.names) { if (!index.has(n)) index.set(n, new Set()); index.get(n).add(item); }
    };
    (function walk(list) {
      for (const n of list) {
        if (n.type === 'request') add(n.request, `saved request "${short(n.name, 80)}"`);
        else if (Array.isArray(n.items)) walk(n.items);
      }
    })(cols.collections);
    for (const e of hist.entries) if (e.source === 'mcp') add(e.request, `MCP history entry "${short((e.request.method || 'GET') + ' ' + M.maskUrl(e.request.url), 80)}"`);
    return { items, index };
  }

  /**
   * before / after: environments documents ({envs, globals, activeEnv}) around one change. Throws a GuardError for the first request whose
   * target would move to a place the allow-list refuses. A target that was already off-list and does not move is left alone.
   * `memo` ({watched}) lets a caller that checks several changes in a row read collections / history once.
   */
  async function assertVarChange(before, after, memo) {
    const bc = contextsOf(before), ac = contextsOf(after);
    const pairs = [];
    for (const [k, c] of ac) {
      const b = bc.has(k) ? bc.get(k).vars : null;
      const changed = changedNames(b, c.vars);
      if (changed.size) pairs.push({ label: c.label, b, a: c.vars, changed });
    }
    const bk = activeKeyOf(before), ak = activeKeyOf(after);
    if (bk !== ak) {
      const b = bc.get(bk).vars, a = ac.get(ak).vars, changed = changedNames(b, a);
      if (changed.size) pairs.push({ label: 'once that environment is the active one', b, a, changed });
    }
    if (!pairs.length) return; // nothing a request could resolve differently: no need to look at the collections
    const memoed = memo || {};
    if (!memoed.watched) memoed.watched = await loadWatched();
    const { index } = memoed.watched;
    const union = new Set();
    for (const p of pairs) for (const n of p.changed) if (index.has(n)) union.add(n);
    if (!union.size) return; // the changed variables are not used in any target

    const candidates = new Set();
    for (const n of union) for (const item of index.get(n)) candidates.add(item);
    const config = getConfig();
    // Resolution depends only on the values of the template's own names, so equal (template, values) pairs - the same global seen from hundreds of
    // environments - are resolved and judged once per call.
    const rtCache = new Map(), verdictCache = new Map(), fileCache = new Map();
    const sig = (t, vars) => t.text + '\u0000' + t.names.map((n) => (has(vars, n) ? '=' + vars[n] : '?')).join('\u0000');
    const targetOf = (t, vars) => { const k = sig(t, vars); if (!rtCache.has(k)) rtCache.set(k, resolveTarget(t.text, vars)); return rtCache.get(k); };
    const insideCached = (f) => { if (!fileCache.has(f)) fileCache.set(f, insideUploadDirs(f, config)); return fileCache.get(f); };
    for (const item of candidates) {
      for (const t of item.templates) {
        for (const p of pairs) {
          const culprit = t.names.find((n) => p.changed.has(n));
          if (!culprit) continue;
          if (t.kind === 'file') {
            const fa = V.resolveVars(t.text, p.a), fb = p.b ? V.resolveVars(t.text, p.b) : null;
            if (fa === fb || /\{\{/.test(fa) || !path.isAbsolute(fa)) continue; // unchanged, or not a usable path at all
            if (!(await insideCached(fa))) {
              throw new GuardError(`Not changed: "${culprit}" is used as the file path of a form-data upload in ${item.label} (${p.label}); the new value points outside allowFileUploadDirs in ${shownConfig}. Uploads outside those directories are not permitted.`,
                { variable: culprit, requestName: item.label, kind: 'file' });
            }
            continue;
          }
          const ta = targetOf(t, p.a);
          if (!ta) continue; // not a sendable URL after the change
          const tb = p.b ? targetOf(t, p.b) : null;
          if (tb && tb.key === ta.key) continue; // same scheme, host and port as before
          const vk = t.kind + '\u0000' + ta.url + '\u0000' + t.text;
          if (!verdictCache.has(vk)) verdictCache.set(vk, A.checkUrl(ta.url, config.allowedHosts, { configPath: shownConfig, what: KIND_LABEL[t.kind], shownHost: hostLabel(t.text) }).ok);
          if (!verdictCache.get(vk)) {
            throw new GuardError(`Not changed: "${culprit}" is used in the ${KIND_LABEL[t.kind]} of ${item.label} (${p.label}) and the new value would send it to a different scheme / host / port that is not in the allow-list (the app that sends saved requests has no allow-list). Add that host to "allowedHosts" in ${shownConfig} first. The value is not shown.`,
              { variable: culprit, requestName: item.label, kind: t.kind });
          }
        }
      }
    }
  }

  /**
   * Save-time counterpart of assertVarChange: a request MCP is about to store (new, or an overwrite) must send its {{variable}} targets only
   * to allowed places in EVERY evaluation context (globals alone + each environment), not just the active one - otherwise an environment
   * created earlier with an off-list {{base}} turns the request into a trap the moment the user selects it in the app. A template that is
   * identical (same kind, same text) in `stored` is left alone, like the host-text exemption of checkSavedTargets. The refusal names the
   * environment and the variable, never a value. envDoc: the environments document ({envs, globals}).
   */
  async function assertSavedTargets(envDoc, model, stored) {
    const had = new Set(MK.mcpTargetTemplates(stored).map((t) => t.kind + '\u0000' + t.text));
    const templates = MK.mcpTargetTemplates(model)
      .map((t) => ({ ...t, names: MK.mcpVarNames(t.text) }))
      .filter((t) => t.names.length && !had.has(t.kind + '\u0000' + t.text));
    if (!templates.length) return;
    const config = getConfig();
    const contexts = contextsOf(envDoc);
    for (const t of templates) {
      for (const [, c] of contexts) {
        const culprit = t.names.find((n) => has(c.vars, n)) || t.names[0];
        if (t.kind === 'file') {
          const f = V.resolveVars(t.text, c.vars);
          if (/\{\{/.test(f) || !path.isAbsolute(f)) continue;
          if (!(await insideUploadDirs(f, config))) {
            throw new GuardError(`Not saved: "${culprit}" is used in the file path of a form-data upload and ${c.label} it points outside allowFileUploadDirs in ${shownConfig}. The saved request could be sent from the app with that environment selected. The value is not shown.`,
              { variable: culprit, kind: 'file' });
          }
          continue;
        }
        const target = resolveTarget(t.text, c.vars);
        if (!target) continue; // not a sendable URL in this context (variable undefined there): nothing to send
        const r = A.checkUrl(target.url, config.allowedHosts, { configPath: shownConfig, what: KIND_LABEL[t.kind], shownHost: hostLabel(t.text) });
        if (!r.ok) {
          throw new GuardError(`Not saved: "${culprit}" is used in the ${KIND_LABEL[t.kind]} and ${c.label} it resolves to a scheme / host / port that is not in the allow-list (the app that sends saved requests has no allow-list, so selecting that environment there would send it). Fix that variable or add the host to "allowedHosts" in ${shownConfig}. The value is not shown.`,
            { variable: culprit, kind: t.kind });
        }
      }
    }
  }

  return { assertVarChange, assertSavedTargets, loadWatched };
}

module.exports = { createGuard, GuardError, contextsOf };
