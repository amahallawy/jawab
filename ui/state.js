/*
 * App state. Documents (workspace, environments, history, collections) live in files in the main process
 * (see Data); localStorage is only kept for small per-viewer UI conveniences (Store: tab, split/sidebar sizes).
 */
var Store = {
  get: function (key, fallback) {
    try {
      var raw = localStorage.getItem('apitester.' + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  },
  set: function (key, value) {
    try { localStorage.setItem('apitester.' + key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
  },
  remove: function (key) {
    try { localStorage.removeItem('apitester.' + key); } catch (e) { /* storage unavailable */ }
  }
};

/** Debounced file persistence through window.api.storeRead/storeWrite. */
var Data = (function () {
  var NAMES = ['workspace', 'environments', 'history', 'collections'];
  var LEGACY = ['draft', 'envs', 'globals', 'activeEnv'];
  var docs = {}, getters = {}, timers = {}, pending = {}, blocked = {};

  function writeNow(name) {
    clearTimeout(timers[name]); delete timers[name]; delete pending[name];
    if (blocked[name] || !getters[name]) return Promise.resolve(false); // never overwrite a document we failed to read
    return window.api.storeWrite(name, getters[name]()).then(function (r) {
      if (r && r.conflict) { if (api.onConflict) api.onConflict(name); return false; } // someone else changed the file since we read it
      return true;
    }, function (e) {
      toast(T('data.saveFailed', { name: T('data.' + name), why: asDetail((e && e.message) || e) }), 'error');
      return false;
    });
  }

  /** Read all documents; on a first run with nothing on disk, migrate the old localStorage data into files. */
  function load() {
    return Promise.all(NAMES.map(function (n) {
      return window.api.storeRead(n).then(function (v) { return v; }, function (e) {
        blocked[n] = true;
        toast(T('data.readFailed', { name: T('data.' + n), why: asDetail((e && e.message) || e) }), 'error');
        return null;
      });
    })).then(function (vals) {
      NAMES.forEach(function (n, i) { docs[n] = vals[i]; });
      var anyFile = vals.some(function (v) { return v !== null; }) || Object.keys(blocked).length > 0;
      var legacy = {};
      LEGACY.forEach(function (k) { legacy[k] = Store.get(k, undefined); });
      if (anyFile || LEGACY.every(function (k) { return legacy[k] === undefined; })) return null;
      docs.workspace = { draft: legacy.draft || null, linkedItemId: null, expanded: {} };
      docs.environments = { envs: legacy.envs || [], globals: legacy.globals || [], activeEnv: legacy.activeEnv || '' };
      return Promise.all([
        window.api.storeWrite('workspace', docs.workspace),
        window.api.storeWrite('environments', docs.environments)
      ]).then(function () { LEGACY.forEach(function (k) { Store.remove(k); }); }, function (e) {
        toast(T('data.migrationFailed', { why: asDetail((e && e.message) || e) }), 'error');
      });
    });
  }

  var api = {
    docs: docs,
    load: load,
    onConflict: null, // set by App: (name) => reload that document from disk and tell the user
    hasPending: function (name) { return !!pending[name]; },
    /** True while a document could not be read: what it holds is not known, and it is not written. */
    isBlocked: function (name) { return !!blocked[name]; },
    /** Drop any queued local write of `name` and read the document again from disk (main then expects its new rev). */
    reload: function (name) {
      clearTimeout(timers[name]); delete timers[name]; delete pending[name];
      // A document that could not be read at start is readable now: it may be saved again (the host refuses a write
      // that does not match what was read, so this cannot replace a file we never saw).
      return window.api.storeRead(name).then(function (v) { docs[name] = v; delete blocked[name]; return v; });
    },
    /** Register how to serialise a document, then call schedule(name) after every change. */
    register: function (name, getter) { getters[name] = getter; },
    schedule: function (name) {
      pending[name] = true;
      clearTimeout(timers[name]);
      timers[name] = setTimeout(function () { writeNow(name); }, 400);
    },
    flush: function () { return Promise.all(Object.keys(pending).map(writeNow)); }
  };
  return api;
})();

var SCHEMA_CAP = 5, SCHEMA_MAX_BYTES = 5 * 1024 * 1024; // GraphQL schemas kept in workspace.json

var App = {
  req: normalizeRequest(null),
  linkedItemId: null,
  mcpFromHistory: null, // id of the MCP-sent history entry currently in the editor (not yet saved in the app), else null
  expanded: {},
  collections: [],
  history: [],
  envs: [],
  globals: [],
  activeEnv: '',
  schemas: {}, // GraphQL schemas by origin+path: {fetchedAt, size, schema}; persisted (capped) in workspace.json
  lang: null, // the interface language chosen with the top bar's menu, 'en' or 'ar'; null: never chosen
  learn: null, // the lesson's language and finished steps, see cleanLearn in lib/lessons.js
  listeners: [],

  /** Build state from the loaded documents (call after Data.load()). */
  init: function () {
    var ws = Data.docs.workspace || {};
    App.req = normalizeRequest(ws.draft);
    App.req.params = parseQuery(App.req.url).concat(App.req.params.filter(function (r) { return r.enabled === false; }));
    App.linkedItemId = typeof ws.linkedItemId === 'string' ? ws.linkedItemId : null;
    App.mcpFromHistory = typeof ws.mcpFromHistory === 'string' ? ws.mcpFromHistory : null;
    App.expanded = ws.expanded && typeof ws.expanded === 'object' && !Array.isArray(ws.expanded) ? ws.expanded : {};
    var sch = {};
    if (ws.schemas && typeof ws.schemas === 'object' && !Array.isArray(ws.schemas)) {
      Object.keys(ws.schemas).forEach(function (k) {
        var e = ws.schemas[k];
        if (e && typeof e.fetchedAt === 'number' && isUsableSchema(e.schema)) sch[k] = e; // anything else is dropped: the explorer would fail on it at every start
      });
    }
    App.schemas = pruneSchemas(sch, SCHEMA_CAP, SCHEMA_MAX_BYTES);

    App.lang = ws.lang === 'en' || ws.lang === 'ar' ? ws.lang : null; // anything else counts as never chosen
    // The copy read before the data (ui/i18n.js) follows the file, so that a choice made in the other host is in place at
    // the next start. A file that could not be read says nothing about the choice: the copy stays, and is used.
    if (!Data.isBlocked('workspace')) {
      if (App.lang) Store.set('lang', App.lang); else Store.remove('lang');
    }
    I18n.set(UIText.pickLang(App.lang || Store.get('lang'), navigator.language));

    App.learn = cleanLearn(ws.learn, /^ar\b/i.test(navigator.language) ? 'ar' : 'en');

    App.setEnvironments(Data.docs.environments);
    App.history = App.parseHistory(Data.docs.history);
    App.collections = sanitizeCollections((Data.docs.collections || {}).collections);
    if (App.linkedItemId && !findNode(App.collections, App.linkedItemId)) App.linkedItemId = null;

    Data.register('workspace', function () { return { draft: App.req, linkedItemId: App.linkedItemId, mcpFromHistory: App.mcpFromHistory, expanded: App.expanded, schemas: pruneSchemas(App.schemas, SCHEMA_CAP, SCHEMA_MAX_BYTES), learn: App.learn, lang: App.lang || undefined }; }); // JSON leaves an undefined lang out: a detected language is never saved
    Data.register('environments', function () { return { envs: App.envs, globals: App.globals, activeEnv: App.activeEnv }; });
    Data.register('history', function () { return { entries: App.history }; });
    Data.register('collections', function () { return { collections: App.collections }; });
  },
  /** The person's choice of language ('en' or 'ar'): applied where it is, and saved. */
  setLang: function (lang) {
    if (lang !== 'en' && lang !== 'ar') return;
    App.lang = lang;
    Store.set('lang', lang);
    I18n.set(lang);
    App.saveWorkspace();
  },
  setEnvironments: function (ed) {
    ed = ed || {};
    App.envs = Array.isArray(ed.envs) ? ed.envs.filter(function (e) { return e && typeof e.id === 'string' && Array.isArray(e.vars); }) : [];
    // rows that are not objects (a hand-edited file) are left out: the variable editor threw on a null row (issue 49)
    App.envs.forEach(function (e) { e.vars = cleanVarRows(e.vars); });
    App.globals = cleanVarRows(ed.globals);
    App.activeEnv = App.envs.some(function (e) { return e.id === ed.activeEnv; }) ? ed.activeEnv : '';
  },
  parseHistory: function (hd) {
    hd = hd || {};
    // Trimmed by count and by size on the way in, so whatever is loaded can be saved again.
    return trimHistory((Array.isArray(hd.entries) ? hd.entries : []).filter(function (e) {
      return e && typeof e.id === 'string' && typeof e.ts === 'number' && e.request && typeof e.request === 'object';
    }), HISTORY_CAP);
  },
  env: function () {
    return App.envs.filter(function (e) { return e.id === App.activeEnv; })[0] || null;
  },
  /** Globals first, then the active environment on top. */
  vars: function () {
    var e = App.env();
    return buildVarMap(App.globals, e ? e.vars : []);
  },
  /** Call after any request edit: refreshes derived UI and schedules a draft save. */
  touch: function () {
    App.listeners.forEach(function (fn) { fn(); });
    App.saveWorkspace();
  },
  /**
   * A document changed on disk behind our back (another process wrote it), or one of our own writes was refused because
   * of that (conflict = true). Reload it and refresh the UI; the editor draft and expanded folders are kept.
   * Unsaved local changes to collections / environments are lost (the user is told); history is merged by entry id.
   */
  unsavedAfterFailedReload: {}, // name -> a change was refused while the file could not be read
  applyExternal: function (name, conflict) {
    if (name !== 'collections' && name !== 'environments' && name !== 'history') return Promise.resolve();
    if (name !== 'history') Editor.clearPrompt(); // a confirm / discard prompt was built from state that is about to change: it must not be answered with a stale click
    var lostLocal = !!conflict || Data.hasPending(name) || !!App.unsavedAfterFailedReload[name];
    var localHistory = App.history;
    return Data.reload(name).then(function (doc) {
      delete App.unsavedAfterFailedReload[name];
      if (name === 'collections') App.applyCollectionsDoc(doc);
      else if (name === 'environments') App.applyEnvironmentsDoc(doc);
      else {
        var disk = App.parseHistory(doc);
        if (lostLocal) { // merge: the union of both lists by id, newest first
          var seen = {};
          disk.forEach(function (e) { seen[e.id] = true; });
          App.history = disk.concat(localHistory.filter(function (e) { return !seen[e.id]; }))
            .sort(function (a, b) { return b.ts - a.ts; });
          App.history = trimHistory(App.history, HISTORY_CAP); // the merged list obeys the same count and size limits
          App.saveHistory();
        } else App.history = disk;
        HistoryUI.render();
      }
      if (lostLocal && name !== 'history') toast(T('data.changedOutside', { name: T('data.' + name) }), 'error');
      else toast(T('data.updated'), 'subtle');
    }, function (e) {
      if (lostLocal) App.unsavedAfterFailedReload[name] = true; // say so again when the file can be read and replaces what is shown
      var values = { name: T('data.' + name), why: asDetail((e && e.message) || e) };
      toast(lostLocal ? T('data.reloadFailedLost', values) : T('data.reloadFailed', values), 'error');
    });
  },
  applyCollectionsDoc: function (doc) {
    var linkedClean = !!App.linkedItemId && !Editor.isDirty(); // judged against the OLD tree, before it is replaced
    App.collections = sanitizeCollections((doc || {}).collections);
    var l = App.linkedItemId ? findNode(App.collections, App.linkedItemId) : null;
    if (linkedClean && l && requestFingerprint(App.req) !== requestFingerprint(l.node.request)) Editor.load(l.node.request, l.node.id); // linked request changed outside and the editor is clean: show it
    Collections.render();
    Editor.refresh(); // a dirty editor keeps the user's edits (and its dirty dot); a vanished link becomes "Unsaved request"
  },
  applyEnvironmentsDoc: function (doc) {
    App.setEnvironments(doc);
    Envs.reload();
    ReqUI.refreshUrlTooltip();
    App.touch();
  },
  saveWorkspace: function () { Data.schedule('workspace'); },
  saveEnvs: function () { Data.schedule('environments'); },
  saveHistory: function () { Data.schedule('history'); },
  saveCollections: function () { Data.schedule('collections'); },
  onTouch: function (fn) { App.listeners.push(fn); }
};

Data.onConflict = function (name) { App.applyExternal(name, true); };
