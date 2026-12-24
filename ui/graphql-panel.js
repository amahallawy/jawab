/* GraphQL body editor: query / variables / operation name, schema fetch, schema explorer and field autocomplete. */
var GqlUI = (function () {
  var els = {};
  var ui = { explorer: Store.get('gqlExplorer', true), path: [], search: '' };
  var fetching = false, lastKey = '';
  var ac = { items: [], idx: 0, prefix: '', open: false, suppress: false };

  function resolvedUrl() { return normalizeUrl(resolveVars(App.req.url, App.vars())); }
  function currentKey() { return schemaKey(resolvedUrl()); }
  function entry() { var k = currentKey(); return k && App.schemas[k] ? App.schemas[k] : null; }
  function schema() { var e = entry(); return e ? e.schema : null; }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function setStatus(text, err) { if (els.status) { setText(els.status, text); els.status.className = 'gql-status ' + (err ? 'err' : 'muted'); } }
  function refreshStatus() {
    if (fetching) return;
    var e = entry();
    if (!e) { setStatus(T('graphql.noSchema')); return; }
    var d = new Date(e.fetchedAt);
    setStatus(T('graphql.status', { n: e.schema.typeCount, time: pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }));
  }

  /** Live validation of the (resolved) variables JSON. (The note that GET and HEAD send no body is shown by the Body tab for every body mode.) */
  function refreshError() {
    if (!els.error || !els.error.isConnected) return;
    var problem = bodyError(resolveModel(App.req, App.vars()));
    setText(els.error, problem ? T('request.bodyProblem', { detail: asDetail(problem) }) : '');
    els.hint.textContent = '';
  }

  /* ---------------------------------------------------------- text insertion */
  function editText(ta, fn) { // fn(ta) edits the textarea; the model is updated through the normal input event
    ac.suppress = true;
    try { fn(ta); ta.focus(); ta.dispatchEvent(new Event('input', { bubbles: true })); } finally { ac.suppress = false; }
    closeSuggest();
  }
  function insertText(text) {
    if (!els.query) return;
    editText(els.query, function (ta) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); });
  }
  /** Insert a root-field skeleton at the cursor; into an empty editor it is wrapped in `query { }` / `mutation { }`. */
  function insertSkeleton(typeName, fieldName) {
    var s = schema();
    if (!s || !els.query) return;
    var sk = fieldSkeleton(s, typeName, fieldName);
    if (!sk) return;
    if (els.query.value.trim() === '') {
      var kw = typeName === s.mutationType ? 'mutation' : typeName === s.subscriptionType ? 'subscription' : 'query';
      editText(els.query, function (ta) { ta.value = kw + ' {\n  ' + sk + '\n}'; ta.setSelectionRange(ta.value.length, ta.value.length); });
    } else insertText(sk);
  }

  /* ---------------------------------------------------------- schema fetch */
  function fetchSchema() {
    if (fetching) return;
    var resolved = liftUrlCredentials(resolveModel(App.req, App.vars()));
    var key = schemaKey(resolved.url);
    if (!resolved.url || !key) { toast(T('request.enterUrlFirst'), 'error'); return; }
    var m = JSON.parse(JSON.stringify(resolved));
    m.method = 'POST'; // introspection is always a POST, whatever the method select says
    m.body = {
      mode: 'raw', rawType: 'json', raw: JSON.stringify({ query: GRAPHQL_INTROSPECTION_QUERY, operationName: 'IntrospectionQuery' }),
      urlencoded: [], formdata: [], graphql: m.body.graphql
    };
    var spec = buildSpec(m);
    if (Editor.mcpGate(spec.url, 'url', 'mcp.schemaAnyway', fetchSchema)) return; // same confirm as Send: this sends the request's headers and auth too
    fetching = true;
    els.fetchBtn.disabled = true;
    setStatus(T('graphql.fetching'));
    window.api.sendRequest(crypto.randomUUID(), spec).then(function (res) {
      if (!res.ok) return { ok: false, error: asDetail(res.error) };
      var json = null;
      if (!res.isBinary) { try { json = JSON.parse(res.body); } catch (e) { json = null; } }
      if (json === null) return { ok: false, error: T('graphql.notJson', { status: res.status }) };
      var p = parseIntrospection(json);
      if (p.ok) return p;
      return { ok: false, error: res.status >= 400 ? T('graphql.httpError', { status: res.status, why: asDetail(p.error) }) : asDetail(p.error) };
    }, function (e) { return { ok: false, error: asDetail((e && e.message) || e) }; }).then(function (r) {
      fetching = false;
      if (els.fetchBtn) els.fetchBtn.disabled = false;
      if (!r.ok) { setStatus(T('graphql.fetchFailed', { why: r.error }), true); return; }
      App.schemas[key] = { fetchedAt: Date.now(), size: JSON.stringify(r.schema).length, schema: r.schema };
      App.saveWorkspace();
      ui.path = []; ui.search = '';
      refreshStatus(); renderExplorer();
    });
  }

  /* ---------------------------------------------------------- explorer */
  function drill(name) { ui.path.push(name); ui.search = ''; if (els.search) els.search.value = ''; renderCrumbs(); renderList(); }

  function typeNode(s, str, named) {
    var t = schemaType(s, named), i = str.indexOf(named);
    if (!t || t.kind === 'SCALAR' || i < 0) return h('span', { class: 'gql-type', text: str });
    return h('span', { class: 'gql-type' }, str.slice(0, i),
      h('button', { class: 'gql-tlink', text: named, title: T('graphql.open', { name: named }), onclick: function () { drill(named); } }), str.slice(i + named.length));
  }

  function fieldRow(s, owner, f, isRoot) {
    var row = h('div', { class: 'gql-field' + (f.deprecated ? ' deprecated' : ''), attrs: { 'data-field': f.name } }, signature(
      h('button', {
        class: 'gql-fname', text: f.name, title: isRoot ? T('graphql.insertSkeleton', { name: f.name }) : T('graphql.insert', { name: f.name }),
        onclick: function () { if (isRoot) insertSkeleton(owner, f.name); else insertText(f.name); }
      }),
      f.args && f.args.length ? h('span', { class: 'gql-args', text: '(' + f.args.map(function (a) { return a.name + ': ' + a.type; }).join(', ') + ')' }) : null,
      ': ', typeNode(s, f.type, f.named)), describe(f));
    return row;
  }
  /** A field as the schema writes it, left to right in either language. */
  function signature() { return h.apply(null, ['span', { class: 'gql-sig', dir: 'ltr' }].concat(Array.prototype.slice.call(arguments))); }
  function describe(item) { return item.description ? h('div', { class: 'gql-desc muted', dir: 'auto', text: item.description }) : null; }

  function renderCrumbs() {
    if (!els.crumbs) return;
    clear(els.crumbs);
    els.crumbs.appendChild(h('button', { class: 'gql-crumb', text: T('graphql.root'), onclick: function () { ui.path = []; ui.search = ''; if (els.search) els.search.value = ''; renderCrumbs(); renderList(); } }));
    ui.path.forEach(function (name, i) {
      els.crumbs.appendChild(h('span', { class: 'muted', text: ' › ' }));
      if (i === ui.path.length - 1) els.crumbs.appendChild(h('span', { class: 'gql-crumb-cur', dir: 'ltr', text: name }));
      else els.crumbs.appendChild(h('button', { class: 'gql-crumb', text: name, onclick: function () { ui.path = ui.path.slice(0, i + 1); renderCrumbs(); renderList(); } }));
    });
  }

  function renderList() {
    var s = schema();
    if (!els.list || !s) return;
    var q = ui.search.trim().toLowerCase();
    function match(n) { return !q || String(n).toLowerCase().indexOf(q) >= 0; }
    clear(els.list);
    if (!ui.path.length) {
      var shown = 0;
      rootTypes(s).forEach(function (r) {
        var fs = r.type.fields.filter(function (f) { return match(f.name); });
        if (!fs.length) return;
        shown += fs.length;
        els.list.appendChild(h('div', { class: 'gql-head', text: T('graphql.rootHead', { type: asDetail(r.label), n: fs.length }) }));
        fs.forEach(function (f) { els.list.appendChild(fieldRow(s, r.name, f, true)); });
      });
      if (!shown) els.list.appendChild(h('div', { class: 'empty-note', text: q ? T('graphql.noMatchingRoot') : T('graphql.noRoot') }));
      return;
    }
    var name = ui.path[ui.path.length - 1], t = schemaType(s, name);
    if (!t) { els.list.appendChild(h('div', { class: 'empty-note', text: T('graphql.typeMissing', { name: name }) })); return; }
    var kind = t.kind.toLowerCase().replace('_', ' '); // the schema's own word
    els.list.appendChild(h('div', { class: 'gql-head', text: T('graphql.kindHead', { name: t.name, kind: asDetail(kind) }) }));
    if (t.description) els.list.appendChild(describe(t));
    t.fields.filter(function (f) { return match(f.name); }).forEach(function (f) { els.list.appendChild(fieldRow(s, t.name, f, false)); });
    t.inputFields.filter(function (f) { return match(f.name); }).forEach(function (f) {
      els.list.appendChild(h('div', { class: 'gql-field' }, signature(
        h('button', { class: 'gql-fname', text: f.name, title: T('graphql.insert', { name: f.name }), onclick: function () { insertText(f.name); } }),
        ': ', typeNode(s, f.type, f.named)), describe(f)));
    });
    t.enumValues.filter(function (v) { return match(v.name); }).forEach(function (v) {
      els.list.appendChild(h('div', { class: 'gql-field' }, signature(
        h('button', { class: 'gql-fname', text: v.name, title: T('graphql.insert', { name: v.name }), onclick: function () { insertText(v.name); } })), describe(v)));
    });
    if (t.possibleTypes.length) {
      var isUnion = t.kind === 'UNION';
      els.list.appendChild(h('div', { class: 'gql-head', text: isUnion ? T('graphql.unionMembers') : T('graphql.implementedBy') }));
      t.possibleTypes.filter(match).forEach(function (n) { els.list.appendChild(h('div', { class: 'gql-field' }, signature(typeNode(s, n, n)))); });
    }
  }

  function renderExplorer() {
    if (!els.explorer) return;
    clear(els.explorer);
    els.search = els.crumbs = els.list = null;
    if (!schema()) {
      els.explorer.appendChild(h('div', { class: 'empty-note', text: T('graphql.noSchemaYet') }));
      return;
    }
    els.search = h('input', {
      type: 'text', id: 'gql-search', dir: 'auto', class: 'gql-search', placeholder: T('graphql.searchFields'), value: ui.search, spellcheck: false, autocomplete: 'off',
      oninput: function (e) { ui.search = e.target.value; renderList(); }
    });
    els.crumbs = h('div', { id: 'gql-crumbs', class: 'gql-crumbs' });
    els.list = h('div', { id: 'gql-list', class: 'gql-list' });
    els.explorer.appendChild(els.search);
    els.explorer.appendChild(els.crumbs);
    els.explorer.appendChild(els.list);
    var s = schema();
    ui.path = ui.path.filter(function (n) { return !!schemaType(s, n); });
    renderCrumbs(); renderList();
  }

  /* ---------------------------------------------------------- autocomplete */
  function closeSuggest() { ac.open = false; ac.items = []; if (els.pop) { els.pop.hidden = true; clear(els.pop); } }

  function renderSuggest() {
    clear(els.pop);
    ac.items.forEach(function (it, i) {
      els.pop.appendChild(h('div', {
        class: 'gql-sug' + (i === ac.idx ? ' on' : ''), dir: 'ltr', title: it.description || '',
        onmousedown: function (e) { e.preventDefault(); accept(i); }
      }, h('span', { text: it.name }), h('span', { class: 'muted', text: ' ' + it.type })));
    });
    els.pop.hidden = false;
    ac.open = true;
  }

  function suggest(manual) {
    var s = schema();
    if (ac.suppress || !s || !els.query) { closeSuggest(); return; }
    var r = fieldsAtCursor(els.query.value, els.query.selectionStart, s);
    if (!r || !r.fields.length || (!manual && !r.prefix) || (r.fields.length === 1 && r.fields[0].name === r.prefix)) { closeSuggest(); return; }
    ac.items = r.fields.slice(0, 12); ac.idx = 0; ac.prefix = r.prefix;
    renderSuggest();
  }

  function accept(i) {
    var it = ac.items[i], prefix = ac.prefix;
    if (!it) return;
    editText(els.query, function (ta) { ta.setRangeText(it.name, ta.selectionStart - prefix.length, ta.selectionStart, 'end'); });
  }

  function onQueryKey(e) {
    if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); suggest(true); return; }
    if (!ac.open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      ac.idx = (ac.idx + (e.key === 'ArrowDown' ? 1 : ac.items.length - 1)) % ac.items.length;
      renderSuggest();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      e.preventDefault(); e.stopImmediatePropagation(); // before the Tab-indent handler
      accept(ac.idx);
    } else if (e.key === 'Escape') closeSuggest();
  }

  /* ---------------------------------------------------------- panel */
  function render(host) {
    var g = App.req.body.graphql;
    els = {};
    els.status = h('span', { id: 'gql-status', class: 'gql-status muted' });
    els.fetchBtn = h('button', { class: 'btn', id: 'gql-fetch', text: T('graphql.fetch'), onclick: fetchSchema });
    els.toggle = h('button', {
      class: 'btn' + (ui.explorer ? ' on-toggle' : ''), id: 'gql-toggle', text: T('graphql.explorer'),
      onclick: function () {
        ui.explorer = !ui.explorer; Store.set('gqlExplorer', ui.explorer);
        els.explorer.hidden = !ui.explorer; els.toggle.classList.toggle('on-toggle', ui.explorer);
      }
    });
    els.op = h('input', {
      type: 'text', id: 'gql-opname', dir: 'ltr', value: g.operationName, placeholder: T('graphql.operationName'), spellcheck: false, autocomplete: 'off',
      oninput: function (e) { g.operationName = e.target.value; App.touch(); }
    });
    els.query = h('textarea', {
      id: 'gql-query', dir: 'ltr', class: 'editor gql-query', spellcheck: false, value: g.query, placeholder: T('graphql.queryExample'),
      oninput: function (e) { g.query = e.target.value; App.touch(); suggest(false); },
      onblur: closeSuggest, onclick: closeSuggest
    });
    els.query.addEventListener('keydown', onQueryKey); // registered before enableTabIndent so Tab can accept a suggestion
    enableTabIndent(els.query);
    els.vars = h('textarea', {
      id: 'gql-vars', dir: 'ltr', class: 'editor gql-vars', spellcheck: false, value: g.variables, placeholder: T('graphql.variablesExample'),
      oninput: function (e) { g.variables = e.target.value; App.touch(); }
    });
    enableTabIndent(els.vars);
    els.error = h('div', { id: 'gql-error', class: 'form-error' });
    els.hint = h('div', { id: 'gql-hint', class: 'muted' });
    els.pop = h('div', { id: 'gql-suggest', class: 'gql-suggest', hidden: true });
    els.explorer = h('div', { id: 'gql-explorer', class: 'gql-explorer', hidden: !ui.explorer });
    host.appendChild(h('div', { class: 'body-bar' }, els.fetchBtn, els.toggle, els.status));
    host.appendChild(h('div', { class: 'gql' },
      h('div', { class: 'gql-left' },
        els.op,
        h('div', { class: 'gql-qwrap' }, els.query, els.pop),
        h('div', { class: 'gql-label muted', text: T('graphql.variables') }),
        els.vars, els.error, els.hint),
      els.explorer));
    lastKey = currentKey();
    ac.open = false;
    refreshStatus(); renderExplorer(); refreshError();
  }

  function init() {
    App.onTouch(function () {
      if (!els.error || !els.error.isConnected) return;
      refreshError();
      var k = currentKey();
      if (k !== lastKey) { lastKey = k; ui.path = []; ui.search = ''; refreshStatus(); renderExplorer(); }
    });
  }

  return { init: init, render: render, refreshError: refreshError };
})();
