'use strict';
/* Access to the app's shared documents with optimistic concurrency: read -> modify -> write(expectedRev), retried on CONFLICT. */
const { createStore } = require('../lib/store');
const T = require('../lib/tree');
const V = require('../lib/vars');

const MCP_NAMES = ['collections', 'environments', 'history']; // the MCP server never touches "workspace"
const MAX_ATTEMPTS = 5;

function clone(v) { return JSON.parse(JSON.stringify(v)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A document as the app would load it: always an object of the right shape (lenient repair like the app's own loader). */
function shape(name, doc) {
  const d = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
  if (name === 'collections') return { ...d, collections: T.sanitizeCollections(d.collections) };
  if (name === 'environments') {
    // rows that are not objects (a hand-edited file) are left out, as in the app: set_variable threw on a null row (issue 49)
    const envs = (Array.isArray(d.envs) ? d.envs : []).filter((e) => e && typeof e.id === 'string' && Array.isArray(e.vars))
      .map((e) => (V.cleanVarRows(e.vars) === e.vars ? e : { ...e, vars: V.cleanVarRows(e.vars) }));
    return { ...d, envs, globals: V.cleanVarRows(d.globals), activeEnv: envs.some((e) => e.id === d.activeEnv) ? d.activeEnv : '' };
  }
  return { ...d, entries: (Array.isArray(d.entries) ? d.entries : []).filter((e) => e && typeof e.id === 'string' && typeof e.ts === 'number' && e.request && typeof e.request === 'object') };
}

function createData(dir, { log = () => {}, testDelayMs = 0 } = {}) {
  const store = createStore(dir);
  const chains = new Map(); // document name -> promise chain of this process's mutations
  function guard(name) { if (!MCP_NAMES.includes(name)) throw new Error('The MCP server may not access document: ' + name); }

  async function read(name) {
    guard(name);
    const { data, rev } = await store.readWithRev(name);
    return { doc: shape(name, data), rev };
  }

  /**
   * fn(draft) mutates a deep copy of the document and returns a value (it may run again after a conflict, so it must only
   * depend on the draft). Throwing aborts without writing. Resolves fn's value.
   */
  async function mutate(name, fn) {
    guard(name);
    // One read-modify-write per document at a time inside this process, so concurrent tool calls never conflict with each other;
    // only other processes (the app, another MCP server) can, and those are retried below.
    const prev = chains.get(name) || Promise.resolve();
    const run = prev.then(() => attemptLoop(name, fn));
    chains.set(name, run.catch(() => {}));
    return run;
  }

  async function attemptLoop(name, fn) {
    for (let attempt = 1; ; attempt++) {
      const { data, rev } = await store.readWithRev(name);
      const draft = clone(shape(name, data));
      const result = await fn(draft);
      if (testDelayMs > 0) await sleep(testDelayMs); // test hook (APITESTER_MCP_TEST_DELAY_MS): widen the read -> write window
      try {
        await store.write(name, draft, { expectedRev: rev });
        return result;
      } catch (e) {
        if (e.code !== 'CONFLICT') throw e;
        if (attempt >= MAX_ATTEMPTS) {
          const err = new Error(`"${name}" kept changing while saving (${MAX_ATTEMPTS} attempts). Try again.`);
          err.code = 'CONFLICT';
          throw err;
        }
        log(`conflict on ${name} (attempt ${attempt}/${MAX_ATTEMPTS}), re-reading and retrying`);
        await sleep(10 + Math.floor(Math.random() * 30) * attempt); // jitter so two processes do not retry in lock-step
      }
    }
  }

  return { read, mutate, dir, MAX_ATTEMPTS };
}

module.exports = { createData, shape, MCP_NAMES };
