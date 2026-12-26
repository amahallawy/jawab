/* Wiring: send/cancel, cURL import/export, split resizing, shortcuts. */
(function () {
  var inflight = null;
  var sendBtn = document.getElementById('send-btn');

  function setSending(on) {
    setText(sendBtn, on ? T('common.cancel') : T('request.send'));
    sendBtn.classList.toggle('danger', on);
    sendBtn.classList.toggle('primary', !on);
  }

  function onSend() {
    if (inflight) { window.api.cancelRequest(inflight); return; }
    var vars = App.vars();
    var unresolved = collectUnresolved(App.req, vars);
    var resolved = liftUrlCredentials(resolveModel(App.req, vars)); // user:password@ in the URL goes out as Basic auth
    if (!resolved.url) { toast(T('request.enterUrlFirst'), 'error'); document.getElementById('url-input').focus(); return; }
    var problem = bodyError(resolved); // e.g. GraphQL variables that are not valid JSON
    if (problem) { ReqUI.selectTab('Body'); GqlUI.refreshError(); toast(T('request.bodyProblem', { detail: asDetail(problem) }), 'error'); return; }
    var spec = buildSpec(resolved);
    if (Editor.mcpGate(spec.url, 'url', 'mcp.sendAnyway', onSend)) return; // something MCP changed decides the target: ask first (the click re-runs this whole function, so what is sent is what was confirmed)
    var snapshot = JSON.parse(JSON.stringify(App.req)); // as stored in the draft (variables unresolved)
    var fromMcp = Editor.isMcpSourced(); // of the request sent, not of the one in the editor when the answer comes
    var id = crypto.randomUUID();
    var lesson = Learn.current(), lessonLoad = Learn.loadNumber(); // the step this send belongs to, whatever is open when the answer comes
    var screen = Resp.resets(); // the pane this answer is for
    inflight = id;
    setSending(true);
    Resp.setWarnings(unresolved);
    Resp.showLoading();
    window.api.sendRequest(id, spec).then(function (r) { return r; }, function (e) {
      return { ok: false, error: String((e && e.message) || e), code: 'IPC', timeMs: 0 };
    }).then(function (res) {
      if (inflight === id) inflight = null;
      setSending(false);
      if (res.code !== 'CANCELLED' && res.code !== 'INVALID') {
        HistoryUI.add(snapshot, res);
        if (lesson) Learn.onResult(lesson, spec, res, lessonLoad);
      }
      var here = Resp.resets() === screen; // false once a lesson step has emptied the pane
      if (res.ok) { if (here) Resp.showResult(res); applyChaining(res, snapshot, here, fromMcp); } else if (here) Resp.showError(res);
    });
  }

  /** Vars tab: copy values from this response into the active environment / globals, then show what happened. */
  function applyChaining(res, snapshot, show, fromMcp) {
    var results = applyExtractions(res, snapshot.extract);
    if (!results.length) return;
    var env = App.env();
    results = writeExtractions(results, env ? env.vars : null, App.globals);
    if (fromMcp) markWritten(results, env); // a request an MCP client planted must not move variables unnoticed
    if (results.some(function (r) { return r.ok; })) { App.saveEnvs(); ReqUI.refreshUrlTooltip(); App.touch(); }
    if (show) Resp.setExtractions(results);
  }

  /** Rows an MCP-sourced request just wrote get the same "changed by MCP" mark the MCP server sets (no previous value kept). */
  function markWritten(results, env) {
    results.forEach(function (r) {
      var rows = r.scope === 'globals' ? App.globals : env ? env.vars : null;
      var row = r.ok && rows ? rows.filter(function (x) { return x && String(x.key || '').trim() === r.variable; }).pop() : null;
      if (row) mcpMarkVarRow(row, null, function () { return true; });
    });
  }

  function onImportCurl() {
    var ta = h('textarea', { id: 'curl-input', dir: 'ltr', class: 'editor', rows: 12, spellcheck: false, placeholder: T('curl.example') });
    var err = h('div', { class: 'form-error', id: 'curl-error' });
    var dlg = openModal({
      title: T('topbar.importCurl'), wide: true,
      content: h('div', {}, h('div', { class: 'muted', text: T('curl.paste') }), ta, err),
      actions: [{ label: T('common.cancel') }, {
        label: T('common.import'), primary: true, onClick: function () {
          try {
            var parsed = parseCurl(ta.value);
            var model = normalizeRequest(parsed);
            model.params = parseQuery(model.url);
            App.req = model;
            Learn.leave();
            Editor.clearPrompt(); // a pending Replace must not overwrite what was just imported
            Editor.clearHistoryMark(); // pasted by the user: no longer the MCP-sent request
            ReqUI.refreshAll();
            App.touch();
            var notes = { items: parsed.warnings.map(asDetail), separator: 'curl.noteSeparator' };
            toast(parsed.warnings.length ? T('curl.importedNotes', { notes: notes }) : T('curl.imported'), parsed.warnings.length ? 'error' : '');
          } catch (e) {
            setText(err, T('common.detail', { detail: asDetail(e.message) }));
            return false;
          }
        }
      }]
    });
    ta.focus();
    return dlg;
  }

  function onCopyCurl() {
    var resolved = liftUrlCredentials(resolveModel(App.req, App.vars()));
    if (!resolved.url) { toast(T('request.enterUrlFirst'), 'error'); return; }
    var problem = bodyError(resolved);
    if (problem) { toast(T('request.bodyProblem', { detail: asDetail(problem) }), 'error'); return; }
    copyText(toCurl(resolved)).then(function (ok) { toast(ok ? T('curl.copied') : T('common.copyFailed'), ok ? '' : 'error'); });
  }

  function initSplitter() {
    var split = document.getElementById('split'), req = document.getElementById('req-pane'), bar = document.getElementById('splitter');
    var saved = Store.get('splitPx', null);
    if (typeof saved === 'number' && saved > 120) req.style.flexBasis = saved + 'px';
    bar.addEventListener('mousedown', function (e) {
      e.preventDefault();
      var top = split.getBoundingClientRect().top;
      document.body.classList.add('dragging');
      function move(ev) {
        var max = split.clientHeight - 140;
        var px = Math.max(120, Math.min(max, ev.clientY - top));
        req.style.flexBasis = px + 'px';
      }
      function up() {
        document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
        document.body.classList.remove('dragging');
        Store.set('splitPx', parseInt(req.style.flexBasis, 10) || null);
      }
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  }

  /** The desktop menu is not on the page: the host is told the language. A host that cannot be told changes nothing here. */
  function tellHost(lang) {
    var failed = function (e) { console.warn('The host was not told the language:', (e && e.message) || e); };
    try { window.api.setLanguage(lang).catch(failed); } catch (e) { failed(e); }
  }

  /** The language menu shows the language in use, chosen or not. */
  function initLanguage() {
    var menu = document.getElementById('lang-select');
    function follow(lang) { menu.value = lang; tellHost(lang); }
    follow(I18n.lang());
    I18n.onChange(follow);
    menu.addEventListener('change', function () { App.setLang(menu.value); });
  }

  function start() {
    App.init();
    initLanguage();
    ReqUI.init();
    Resp.init();
    Envs.init();
    Editor.init();
    Sidebar.init();
    initSplitter();
    window.UpdateUI.init();
    sendBtn.addEventListener('click', function () { onSend(); });
    document.getElementById('import-curl').addEventListener('click', onImportCurl);
    document.getElementById('copy-curl').addEventListener('click', onCopyCurl);
    document.getElementById('feedback').addEventListener('click', function () {
      window.api.openFeedback().then(function (r) { if (!r || !r.opened) toast(T('app.browserFailed')); }, function () { toast(T('app.browserFailed')); });
    });
    // Enter in the address sends, as in a browser. It never cancels: Send is Cancel while a request is out.
    document.getElementById('url-input').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.isComposing) return;
      e.preventDefault();
      if (!e.repeat && !inflight) onSend();
    });
    // Enter held down presses a button once: a repeat could confirm a Delete that only just asked.
    document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.repeat && e.target.localName === 'button') e.preventDefault(); }, true);
    document.addEventListener('keydown', function (e) {
      var mod = e.ctrlKey || e.metaKey, modalOpen = !!document.querySelector('.overlay');
      if (e.key === 'Enter' && mod && !modalOpen) { e.preventDefault(); onSend(); }
      else if ((e.key === 's' || e.key === 'S') && mod && !e.altKey && !modalOpen) { e.preventDefault(); if (e.shiftKey) Editor.saveAs(); else Editor.save(); }
      else if ((e.key === 'b' || e.key === 'B') && mod && !e.shiftKey && !e.altKey) { e.preventDefault(); Sidebar.toggle(); }
    });
    window.addEventListener('beforeunload', function () { App.saveWorkspace(); Data.flush(); });
    var reloads = Promise.resolve(); // one reload at a time, in arrival order
    window.api.onStoreChanged(function (name) { reloads = reloads.then(function () { return App.applyExternal(name, false); }).catch(function (e) { console.error('A change from another program was not shown:', e); }); }); // one that fails must not stop the next
    // A host that has its own list of requests (the VS Code extension's Collections view) can ask to open one, or the first lesson. The desktop app has none.
    if (window.api.onOpenLesson) window.api.onOpenLesson(Sidebar.openLesson);
    if (window.api.onOpenRequest) window.api.onOpenRequest(function (id) { if (!Collections.open(id)) toast(T('app.requestGone')); });
    App.ready = true;
  }

  Data.load().then(start, function (e) { toast(T('app.startFailed', { why: asDetail((e && e.message) || e) }), 'error'); });
})();
