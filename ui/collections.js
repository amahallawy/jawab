/* Collections tab: tree, per-row menu, inline rename, drag and drop, save dialog, import / export. */
var Collections = (function () {
  var host, listEl, rows, query = '', renamingId = null, renaming = null, menuEl = null, dragId = null;

  /* ---------------------------------------------------------- helpers */
  function changed() {
    App.saveCollections();
    render();
    Editor.refresh();
  }
  function isOpen(id) { return !!App.expanded[id] || !!query.trim(); }
  function setOpen(id, on) { if (on) App.expanded[id] = true; else delete App.expanded[id]; App.saveWorkspace(); }
  /** Expand every ancestor of an item so it is visible. */
  function reveal(id) {
    var f = findNode(App.collections, id);
    while (f && f.parent) { App.expanded[f.parent.id] = true; f = findNode(App.collections, f.parent.id); }
    App.saveWorkspace();
  }
  /** Open a saved request in the editor (asks first if the current one has unsaved changes). False when the id is not a request. */
  function openRequest(id) {
    var f = findNode(App.collections, id);
    if (!f || f.node.type !== 'request') return false;
    Editor.guarded(function () { Editor.load(f.node.request, f.node.id); reveal(f.node.id); render(); });
    return true;
  }
  function kindOf(f) { return f.list === App.collections ? 'collection' : f.node.type; }
  function pruneExpanded() {
    Object.keys(App.expanded).forEach(function (id) { if (!findNode(App.collections, id)) delete App.expanded[id]; });
  }

  /* ---------------------------------------------------------- context menu */
  function closeMenu() {
    if (!menuEl) return;
    var held = menuEl.contains(document.activeElement);
    menuEl.remove(); menuEl = null;
    if (held) rows.focus(true); // back to the row's button, before whatever was chosen redraws the list
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onMenuKey, true);
  }
  function onDocDown(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
  function onMenuKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); return; }
    if (e.key === 'Tab') { closeMenu(); return; } // and on from the row's button
    var items = [].slice.call(menuEl.children), i = items.indexOf(document.activeElement), n = items.length;
    var to = e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowUp' ? (i <= 0 ? n : i) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to >= 0) items[to].focus();
    else return;
    e.preventDefault(); e.stopPropagation();
  }

  function openMenu(anchor, id) {
    closeMenu();
    var f = findNode(App.collections, id);
    if (!f) return;
    rows.select(id);
    var kind = kindOf(f), timer = null;
    var entries = [];
    if (kind !== 'request') entries.push([T('collections.newFolder'), function () { newFolder(id); }]);
    entries.push([T('collections.rename'), function () { startRename(id); }]);
    entries.push([T('common.duplicate'), function () { duplicate(id); }]);
    if (kind === 'collection') entries.push([T('collections.export'), function () { exportCollection(id); }]);
    menuEl = h('div', { class: 'ctx-menu', role: 'menu' });
    entries.forEach(function (en) {
      menuEl.appendChild(h('button', { class: 'ctx-item', role: 'menuitem', text: en[0], onclick: function () { closeMenu(); en[1](); } }));
    });
    var del = h('button', { class: 'ctx-item danger', role: 'menuitem', text: T('common.delete') });
    del.addEventListener('click', function () {
      if (!del.classList.contains('confirm')) {
        del.classList.add('confirm'); setText(del, T('common.confirm'));
        timer = setTimeout(function () { del.classList.remove('confirm'); setText(del, T('common.delete')); }, 3000);
        return;
      }
      clearTimeout(timer); closeMenu(); remove(id);
    });
    menuEl.appendChild(del);
    document.body.appendChild(menuEl);
    var r = anchor.getBoundingClientRect(), w = menuEl.offsetWidth, hgt = menuEl.offsetHeight;
    var x = getComputedStyle(anchor).direction === 'rtl' ? r.left : r.right - w; // the button is at the end of its row: the menu opens back over the row
    menuEl.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, x)) + 'px';
    menuEl.style.top = Math.max(4, Math.min(window.innerHeight - hgt - 4, r.bottom + 2)) + 'px';
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onMenuKey, true);
    menuEl.firstChild.focus();
  }

  /* ---------------------------------------------------------- actions */
  function newCollection() {
    var c = { id: newId('c'), name: UIText.plain(I18n.lang(), T('name.newCollection')), items: [] };
    App.collections.push(c);
    setOpen(c.id, true);
    renamingId = c.id;
    changed();
  }
  function newFolder(parentId) {
    var f = { type: 'folder', id: newId('f'), name: UIText.plain(I18n.lang(), T('name.newFolder')), items: [] };
    if (!insertNode(App.collections, parentId, f)) { if (tooDeep(App.collections, parentId, f)) toast(tooDeepText(), 'error'); return; }
    setOpen(parentId, true);
    renamingId = f.id;
    changed();
  }
  function startRename(id) { renamingId = id; render(); }
  function commitRename(id, value) {
    renamingId = null;
    var f = findNode(App.collections, id), name = String(value || '').trim();
    if (f && name && name !== f.node.name) f.node.name = name.slice(0, 200);
    changed();
  }
  function duplicate(id) {
    var c = duplicateNode(App.collections, id, UIText.plain(I18n.lang(), T('name.copySuffix')));
    if (c) { reveal(c.id); changed(); }
  }
  function remove(id) {
    var node = removeNode(App.collections, id);
    if (!node) return;
    pruneExpanded(); App.saveWorkspace();
    changed();
    toast(T('collections.deleted', { name: node.name }));
  }
  function exportCollection(id) {
    var f = findNode(App.collections, id);
    if (!f) return;
    // Letters, marks and digits of any script. U+200C and U+200D stay where they join or part letters (Persian, Indic scripts).
    var safe = f.node.name.replace(/(?:(?!(?<=[\p{L}\p{M}])[\u200C\u200D](?=\p{L}))[^\p{L}\p{M}\p{N}_.\- ])+/gu, '_').trim();
    // Without a letter or digit that shows (only marks, or fillers such as U+3164) the file would have no name to see.
    if (!/(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(safe)) safe = 'collection';
    window.api.saveFile({ data: JSON.stringify(exportDoc(f.node), null, 2), encoding: 'utf8', defaultName: safe + '.json' }).then(function (r) {
      if (r && r.saved) toast(T('collections.exported', { file: basename(r.path) }));
    }, function (e) { toast(T('collections.exportFailed', { why: asDetail((e && e.message) || e) }), 'error'); });
  }
  /* ---------------------------------------------------------- import */
  var MAX_KEPT_NAMES = 10;

  function tooDeepText() { return T('common.detail', { detail: asDetail(TOO_DEEP) }); }
  function line(content) { return h('div', { text: content, style: 'margin-top:8px' }); }
  /** Names taken from the file, as a value of a text: each cut like the other names, at most MAX_KEPT_NAMES, then "and N more". */
  function nameList(names) {
    var kept = names.slice(0, MAX_KEPT_NAMES).map(shown);
    return names.length > MAX_KEPT_NAMES ? T('import.namesMore', { names: kept, n: names.length - MAX_KEPT_NAMES }) : kept;
  }
  /** why: a message, or asDetail() of what lib/ or an exception said. */
  function failed(why) { toast(T('import.failed', { why: why }), 'error'); }

  /** The environment was added to App.envs; make it active only when none is, save, and refresh what shows variables. True when it became active. */
  function addEnvironment(env) {
    var madeActive = App.activeEnv === '';
    App.envs.push(env);
    if (madeActive) App.activeEnv = env.id;
    afterVariablesChanged();
    return madeActive;
  }
  function afterVariablesChanged() {
    App.saveEnvs();
    Envs.reload();
    ReqUI.refreshUrlTooltip();
    App.touch();
  }
  /**
   * One or two sentences saying whether the new environment is the active one (and if not, which is). withCount adds how many
   * variables it has: a collection's summary says so nowhere else, an environment file's first line already does.
   */
  function activeLine(env, madeActive, withCount) {
    var name = shown(env.name);
    var values = { name: name, count: T('count.variables', { n: env.vars.length }) };
    if (madeActive) return line(withCount ? T('import.envAddedCountActive', values) : T('import.envAddedActive', values));
    var active = App.env();
    values.active = shown(active ? active.name : '');
    return line(withCount ? T('import.envAddedCount', values) : T('import.envAdded', values));
  }
  /** When the added environment became the active one, the Globals it now overrides (Jawab reads Globals first, the environment on top). */
  function overriddenLine(env, madeActive) {
    var names = madeActive ? overriddenGlobals(App.globals, env.vars) : [];
    return names.length ? line(T('import.overridden', { n: names.length, names: nameList(names) })) : null;
  }
  /** The "Not imported" heading and its list, or nothing when there are no lines. */
  function notImported(lines) {
    if (!lines.length) return null;
    return h('div', { style: 'margin-top:12px' },
      h('div', { class: 'env-title', text: T('import.notImported') }),
      h('ul', {}, lines.map(function (t) { return h('li', { text: T('common.detail', { detail: asDetail(t) }) }); })));
  }
  function showSummary(name, parts) {
    openModal({ title: T('import.fromPostman', { name: shown(name) }), content: h('div', {}, parts), actions: [{ label: T('common.ok'), primary: true }] });
  }

  /** One line of an OpenAPI import's summary, from groupNotes(). */
  function noteText(l) {
    var v = { name: shown(l.name), detail: shown(l.detail), n: l.n };
    switch (l.kind) {
      case 'sample-body': return T('openapi.sampleBody', v);
      case 'path-value': return T('openapi.pathValue', { detail: '{{' + shown(l.detail) + '}}', n: l.n });
      case 'auth-token': return T('openapi.authToken', v);
      case 'server-own': return T('openapi.serverOwn', { detail: shownAddress(l.detail), n: l.n });
      case 'server-ignored': return T('openapi.serverIgnored', v);
      case 'token-host': return T('openapi.tokenHost', { name: v.name, detail: shownAddress(l.detail) });
      case 'form-empty': return T('openapi.formEmpty', v);
      case 'server-other': return T('openapi.serverOther', v);
      case 'server-credentials': return T('openapi.serverCredentials');
      case 'object-param': return T('openapi.objectParam', v);
      case 'body-on-get': return T('openapi.bodyOnGet', v);
      case 'file-row': return T('openapi.fileRow', v);
      case 'auth-choice': return T('openapi.authChoice', v);
      case 'braces': return T('openapi.braces', v);
      case 'name-cut': return T('openapi.nameCut', v);
      case 'method': return T('openapi.method', v);
      case 'auth': return T('openapi.auth', v);
      case 'cookie': return T('openapi.cookie', v);
      case 'body-type': return T('openapi.bodyType', v);
      case 'body-large': return T('openapi.bodyLarge', v);
      case 'reference': return T('openapi.reference', v);
      case 'webhook': return T('openapi.webhook', v);
      case 'callback': return T('openapi.callback', v);
      default: return T('openapi.docs');
    }
  }
  function noteList(title, group) {
    if (!group.lines.length) return null;
    var texts = group.lines.map(noteText);
    if (group.more) texts.push(T('openapi.more', { n: group.more }));
    return h('div', { style: 'margin-top:12px' }, h('div', { class: 'env-title', text: title }), h('ul', {}, texts.map(function (t) { return h('li', { text: t }); })));
  }

  /**
   * The collection and the environment are added before the dialog opens, so closing it loses nothing. When the file does not
   * say where the API runs, the dialog asks; without an answer the environment has no baseUrl, and Jawab says it is missing.
   */
  function importOpenapi(doc) {
    var r = convertOpenapi(doc);
    if (!r.ok) { failed(asDetail(r.error)); return; }
    var env = r.environment, notes = groupNotes(r.notes);
    var others = [App.globals].concat(App.envs.map(function (e) { return e.vars; }));
    App.collections.push(r.collection);
    setOpen(r.collection.id, true);
    changed();
    var madeActive = addEnvironment(env);
    var own = madeActive ? namesInUse(r.names, [env.vars]) : []; // these get the new environment's values, whatever else has the name
    var inUse = namesInUse(r.names, others).filter(function (n) { return own.indexOf(n) < 0; });

    var address = h('input', { type: 'text', dir: 'ltr', id: 'openapi-address', placeholder: T('openapi.addressExample'), spellcheck: false, autocomplete: 'off', attrs: { 'aria-describedby': 'openapi-address-error openapi-address-skip' } });
    var err = h('div', { class: 'form-error', id: 'openapi-address-error', attrs: { role: 'alert' } });
    function saveAddress() {
      if (!r.needsAddress) return true;
      var a = readAddress(address.value, r.addressPath);
      if (!a.ok) { setText(err, T('openapi.addressBad')); address.focus(); return false; }
      var saved = App.envs.find(function (e) { return e.id === env.id; }); // another program may have changed the file: then it is a new object, or gone
      if (a.value && saved) {
        saved.vars.unshift({ key: 'baseUrl', value: a.value, enabled: true });
        afterVariablesChanged();
      }
      return true;
    }
    var dlg = openModal({
      title: T('import.fromOpenapi', { name: shown(r.collection.name) }),
      content: h('div', {},
        line(T('import.counts', { requests: T('count.requests', { n: r.counts.requests }), folders: T('count.folders', { n: r.counts.folders }) })),
        r.needsAddress ? h('div', { style: 'margin-top:12px' },
          h('label', { class: 'field' }, h('span', { text: T('openapi.address') }), address), h('div', { class: 'muted', id: 'openapi-address-skip' },
            r.addressPath ? [T('openapi.addressPath', { path: shown(r.addressPath) }), ' '] : null, T('openapi.addressSkip')), err)
          : line(T('openapi.goesTo', { address: shownAddress(env.vars[0].value) })),
        activeLine(env, madeActive, false),
        overriddenLine(env, madeActive),
        r.fill.length ? line(T('openapi.fill', { names: nameList(r.fill) })) : null,
        inUse.length ? line(T('openapi.inUse', { names: nameList(inUse) })) : null,
        noteList(T('openapi.check'), notes.check),
        noteList(T('import.notImported'), notes.dropped)),
      actions: [{ label: T('common.ok'), primary: true, onClick: saveAddress }]
    });
    if (!r.needsAddress) return;
    address.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (saveAddress()) dlg.close(); } });
    address.focus();
  }

  function importJawab(doc) {
    var r = importDoc(doc);
    if (!r.ok) { failed(asDetail(r.error)); return; }
    App.collections.push(r.collection);
    setOpen(r.collection.id, true);
    changed();
    toast(T('import.imported', { name: shown(r.collection.name), count: T('count.requests', { n: countRequests(r.collection) }) }));
  }
  function importPostmanCollection(doc) {
    var r = convertPostmanCollection(doc);
    if (!r.ok) { failed(asDetail(r.error)); return; }
    var c = r.collection, notes = summarizeNotes(r.notes);
    App.collections.push(c);
    setOpen(c.id, true);
    changed();
    var madeActive = r.environment ? addEnvironment(r.environment) : false;
    var active = App.env();
    if (!notes.length && !r.environment && !active) { toast(T('import.imported', { name: shown(c.name), count: T('count.requests', { n: r.counts.requests }) })); return; }
    showSummary(c.name, [
      line(T('import.counts', { requests: T('count.requests', { n: r.counts.requests }), folders: T('count.folders', { n: r.counts.folders }) })),
      r.environment ? activeLine(r.environment, madeActive, true) : active ? line(T('import.usesActive', { name: shown(active.name) })) : null,
      r.environment ? overriddenLine(r.environment, madeActive) : null,
      notImported(notes)
    ]);
  }
  function importPostmanEnvironment(doc) {
    var r = convertPostmanEnvironment(doc);
    if (!r.ok) { failed(asDetail(r.error)); return; }
    var env = r.environment;
    if (r.scope === 'globals') { importPostmanGlobals(env); return; }
    var madeActive = addEnvironment(env);
    var count = T('count.variables', { n: env.vars.length });
    showSummary(env.name, [
      line(r.emptyValues ? T('import.emptyValues', { count: count, n: r.emptyValues }) : count),
      activeLine(env, madeActive, false),
      overriddenLine(env, madeActive)
    ]);
  }
  function importPostmanGlobals(env) {
    var merged = mergeGlobals(App.globals, env.vars);
    App.globals = merged.rows;
    afterVariablesChanged();
    showSummary(env.name, [
      line(T('import.addedToGlobals', { n: merged.added })),
      merged.kept.length ? line(T('import.keptGlobals', { n: merged.kept.length, names: nameList(merged.kept) })) : null
    ]);
  }

  /** Imports a file the person picked: {name, text}. Nothing in it is run, and none of its text is set as HTML. */
  function importFile(f) {
    var doc;
    try { doc = JSON.parse(f.text); } catch (e) { failed(looksLikeYamlSpec(f.text) ? T('import.yaml') : T('import.notJson', { name: f.name })); return; }
    try {
      var kind = detectImport(doc);
      if (kind === 'unknown') kind = detectOpenapi(doc) || kind;
      if (kind === 'jawab') importJawab(doc);
      else if (kind === 'postman-collection') importPostmanCollection(doc);
      else if (kind === 'postman-environment' || kind === 'postman-globals') importPostmanEnvironment(doc);
      else if (kind === 'openapi') importOpenapi(doc);
      else if (kind === 'openapi-version') failed(T('import.openapiVersion'));
      else if (kind === 'swagger-2') failed(T('import.swagger2'));
      else failed(kind === 'postman-v1' ? T('import.postmanV1') : T('import.notRecognised'));
    } catch (e) {
      failed(asDetail((e && e.message) || e)); // an unexpected exception must not abort silently
    }
  }
  function importCollection() {
    window.api.openTextFile().then(function (f) {
      if (f) importFile(f);
    }, function (e) { failed(asDetail((e && e.message) || e)); });
  }

  /* ---------------------------------------------------------- drag and drop */
  function zoneFor(e, row, dragKind, rowKind) {
    var r = row.getBoundingClientRect(), y = (e.clientY - r.top) / Math.max(1, r.height);
    if (dragKind === 'collection') return y < 0.5 ? 'before' : 'after';
    if (rowKind === 'collection') return 'inside';
    if (rowKind === 'folder') return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
    return y < 0.5 ? 'before' : 'after';
  }
  /** {parentId, index|undefined, zone} for dropping the dragged node on row `id`, or null when not allowed. */
  function dropTarget(e, row, id) {
    var d = dragId && findNode(App.collections, dragId), t = findNode(App.collections, id);
    if (!d || !t || id === dragId) return null;
    var dk = kindOf(d), tk = kindOf(t), zone = zoneFor(e, row, dk, tk), parentId, index;
    if (dk === 'collection') {
      if (tk !== 'collection') return null;
      parentId = null; index = t.index + (zone === 'after' ? 1 : 0);
    } else if (zone === 'inside') {
      parentId = id; index = undefined;
    } else {
      parentId = t.parent ? t.parent.id : null; index = t.index + (zone === 'after' ? 1 : 0);
    }
    if (canMove(App.collections, dragId, parentId)) return { parentId: parentId, index: index, zone: zone };
    // too deep: still a place to drop, so that letting go there can say why nothing moved (a silent "no" looks like a broken drag)
    return tooDeep(App.collections, parentId, d.node) && parentId !== dragId && !isDescendant(App.collections, dragId, parentId) ? { refused: tooDeepText() } : null;
  }
  function clearDropMarks() {
    [].forEach.call(listEl.querySelectorAll('.drop-before, .drop-after, .drop-inside'), function (el) {
      el.classList.remove('drop-before', 'drop-after', 'drop-inside');
    });
  }

  /* ---------------------------------------------------------- rendering */
  function methodTag(req) {
    var m = (req && req.method) || 'GET';
    return h('span', { class: 'tree-method m-' + m, text: m === 'DELETE' ? 'DEL' : m === 'OPTIONS' ? 'OPT' : m });
  }

  function buildRow(node, depth, kind) {
    var isCont = kind !== 'request', open = isOpen(node.id);
    var isRenaming = renamingId === node.id;
    var row = h('div', {
      class: 'tree-row ' + kind + (App.linkedItemId === node.id ? ' active' : ''),
      attrs: Object.assign({ 'data-id': node.id, 'data-kind': kind, role: 'treeitem', 'aria-level': depth + 1, 'aria-selected': String(App.linkedItemId === node.id) }, isCont ? { 'aria-expanded': String(open) } : null), style: 'padding-inline-start:' + (6 + depth * 14) + 'px',
      draggable: !isRenaming
    });
    row.appendChild(isCont ? h('span', { class: 'tree-chev', text: open ? '▾' : '▸' }) : methodTag(node.request));
    if (isRenaming) {
      var input = h('input', { type: 'text', dir: 'auto', class: 'tree-rename', value: node.name, spellcheck: false });
      var before = renaming && renaming.id === node.id ? renaming : null, edit = renaming = { id: node.id, input: input, shown: input.value, replaced: false };
      var typed = !!before && before.input.value !== before.shown;
      if (typed) input.value = before.input.value; // goes on. If not, it shows the name as it is now
      var done = false;
      function finish() { done = true; renaming = null; commitRename(node.id, input.value === edit.shown ? '' : input.value); } // untouched: nothing to save
      input.addEventListener('keydown', function (e) {
        if (e.isComposing) { /* the key belongs to an input method, which is still choosing a word */ }
        else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); finish(); } // Tab too: the redrawn row would lose its place
        else if (e.key === 'Escape') { e.preventDefault(); done = true; renaming = null; renamingId = null; render(); }
        e.stopPropagation();
      });
      input.addEventListener('blur', function () { if (!done && !edit.replaced) finish(); });
      input.addEventListener('click', function (e) { e.stopPropagation(); });
      row.appendChild(input);
      setTimeout(function () { input.focus(); if (typed) input.setSelectionRange(before.input.selectionStart, before.input.selectionEnd); else input.select(); }, 0);
    } else {
      row.appendChild(h('span', { class: 'tree-name', dir: 'auto', text: UIText.withoutControls(node.name), title: isCont || !node.request.url ? UIText.withoutControls(node.name) : T('common.address', { address: node.request.url }) }));
      if (kind === 'collection' || kind === 'folder') row.appendChild(h('span', { class: 'tree-count', text: String(countRequests(node)) }));
    }
    row.appendChild(h('button', {
      class: 'icon-btn tree-menu', text: '⋯', title: T('collections.actions'), 'aria-label': T('collections.actions'), 'aria-haspopup': 'menu',
      onclick: function (e) { e.stopPropagation(); openMenu(e.currentTarget, node.id); }
    }));

    row.addEventListener('click', function () {
      if (isRenaming) return;
      if (isCont) { setOpen(node.id, !App.expanded[node.id]); render(); return; }
      openRequest(node.id);
    });
    row.addEventListener('dragstart', function (e) {
      dragId = node.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-apitester-node', node.id);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', function () { dragId = null; row.classList.remove('dragging'); clearDropMarks(); });
    row.addEventListener('dragover', function (e) {
      var t = dragId && dropTarget(e, row, node.id);
      clearDropMarks();
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!t.refused) row.classList.add('drop-' + t.zone);
    });
    row.addEventListener('dragleave', function (e) { if (!row.contains(e.relatedTarget)) row.classList.remove('drop-before', 'drop-after', 'drop-inside'); });
    row.addEventListener('drop', function (e) {
      var t = dragId && dropTarget(e, row, node.id), id = dragId;
      clearDropMarks(); dragId = null;
      if (!t) return;
      e.preventDefault();
      if (t.refused) { toast(t.refused, 'error'); return; }
      if (moveNode(App.collections, id, t.parentId, t.index)) {
        if (t.parentId) setOpen(t.parentId, true);
        changed();
      }
    });
    return row;
  }

  /** The way into the first lesson, in its own language whatever the interface's: someone in the wrong language can read one of them. */
  function lessonLink(lang) {
    return h('p', { lang: lang, dir: lang === 'ar' ? 'rtl' : 'ltr' },
      h('button', { class: 'link-btn', id: 'learn-from-empty-' + lang, text: UIText.plain(lang, T('collections.learnLink')), onclick: function () { Sidebar.openLesson(lang); } }));
  }

  function renderItems(items, depth, into) {
    items.forEach(function (n) {
      if (n.type === 'folder') {
        into.appendChild(buildRow(n, depth, 'folder'));
        if (isOpen(n.id)) renderItems(n.items, depth + 1, into);
      } else {
        into.appendChild(buildRow(n, depth, 'request'));
      }
    });
  }

  function render() { if (listEl) rows.redraw(draw); }
  function draw() {
    var q = query.trim();
    // Drawn again while a name is being typed (another program changed the data): the box is replaced, not left, so nothing is
    // saved yet, and the new box goes on with what was typed.
    if (renaming) renaming.replaced = true;
    clear(listEl);
    var shown = 0;
    App.collections.forEach(function (c) {
      var view = c;
      if (q) {
        view = filterItems([{ type: 'folder', id: c.id, name: c.name, items: c.items }], q)[0];
        if (!view) return;
      }
      shown++;
      listEl.appendChild(buildRow(c, 0, 'collection'));
      if (isOpen(c.id)) renderItems(view.items, 1, listEl);
    });
    if (!renaming || renaming.replaced) renaming = renamingId = null; // its row is not shown any more: the rename is over
    if (!shown) {
      listEl.appendChild(h('div', { class: 'empty-note big', text: q ? T('common.noMatches') : T('collections.empty') },
        q ? null : (I18n.lang() === 'ar' ? ['ar', 'en'] : ['en', 'ar']).map(lessonLink)));
    }
  }

  /* ---------------------------------------------------------- save dialog */
  /** Modal: name + destination (collection / folder, or a new collection created on Save). */
  function openSaveDialog() {
    closeMenu(); // Ctrl+S works while a row's menu is open
    // with no address the title is Jawab's own words, so they are suggested in the language in use; lib/ knows English only
    var suggested = String(App.req.url || '').trim() ? requestTitle(App.req) : App.req.method + ' ' + UIText.plain(I18n.lang(), T('name.newRequest'));
    var nameIn = h('input', { type: 'text', dir: 'auto', id: 'save-name', value: suggested, spellcheck: false, autocomplete: 'off' });
    var err = h('div', { class: 'form-error', id: 'save-error' });
    var pickEl = h('div', { class: 'pick-tree', id: 'save-tree' });
    var newName = h('input', { type: 'text', dir: 'auto', id: 'save-newcol', placeholder: T('save.newCollectionPlaceholder'), spellcheck: false });
    var pendingNew = null; // created only when Save is pressed
    var selected = Store.get('lastSaveTarget', null);
    if (!selected || !findNode(App.collections, selected) || findNode(App.collections, selected).node.type === 'request') selected = App.collections.length ? App.collections[0].id : null;
    if (selected === null) { pendingNew = { id: newId('c'), name: UIText.plain(I18n.lang(), T('name.myCollection')), items: [] }; selected = pendingNew.id; newName.value = pendingNew.name; }

    function pickRow(node, depth, kindLabel) {
      return h('button', {
        class: 'pick-row' + (selected === node.id ? ' sel' : ''), style: 'padding-inline-start:' + (8 + depth * 14) + 'px',
        attrs: { 'data-id': node.id },
        onclick: function () { selected = node.id; renderPick(); pickEl.querySelector('.sel').focus(); }
      }, kindLabel === 'folder' ? [h('span', { class: 'tree-chev', text: '▸' }), ' '] : null, h('bdi', { text: UIText.withoutControls(node.name) }));
    }
    function pickItems(items, depth) {
      items.forEach(function (n) { if (n.type === 'folder') { pickEl.appendChild(pickRow(n, depth, 'folder')); pickItems(n.items, depth + 1); } });
    }
    function renderPick() {
      clear(pickEl);
      App.collections.forEach(function (c) { pickEl.appendChild(pickRow(c, 0, 'collection')); pickItems(c.items, 1); });
      if (pendingNew) pickEl.appendChild(pickRow(pendingNew, 0, 'collection'));
      if (!pickEl.firstChild) pickEl.appendChild(h('div', { class: 'empty-note', text: T('save.noCollections') }));
    }
    renderPick();

    function createNew() {
      var n = newName.value.trim();
      if (!n) { setText(err, T('save.needCollectionName')); return; }
      setText(err, '');
      pendingNew = { id: pendingNew ? pendingNew.id : newId('c'), name: n.slice(0, 200), items: [] };
      selected = pendingNew.id;
      renderPick();
    }
    newName.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); createNew(); } });

    var dlg = openModal({
      title: T('save.title'),
      content: h('div', { class: 'save-form' },
        h('label', { class: 'field' }, h('span', { text: T('save.requestName') }), nameIn),
        h('div', { class: 'field' }, h('span', { text: T('save.saveTo') }), pickEl),
        h('div', { class: 'pick-new' }, newName, h('button', { class: 'btn', id: 'save-newcol-btn', text: T('save.createCollection'), onclick: createNew })),
        err),
      actions: [{ label: T('common.cancel') }, {
        label: T('common.save'), primary: true, onClick: function () {
          var name = nameIn.value.trim();
          if (!name) { setText(err, T('save.needRequestName')); return false; }
          if (pendingNew && newName.value.trim() && newName.value.trim() !== pendingNew.name) pendingNew.name = newName.value.trim().slice(0, 200);
          if (selected === null || (!pendingNew || selected !== pendingNew.id) && !findNode(App.collections, selected)) { setText(err, T('save.chooseWhere')); return false; }
          if (pendingNew && selected === pendingNew.id) App.collections.push(pendingNew);
          var node = { type: 'request', id: newId('r'), name: name.slice(0, 200), request: JSON.parse(JSON.stringify(App.req)) };
          if (!insertNode(App.collections, selected, node)) { setText(err, tooDeep(App.collections, selected, node) ? tooDeepText() : T('save.failed')); return false; }
          setOpen(selected, true);
          reveal(node.id);
          Store.set('lastSaveTarget', selected);
          App.linkedItemId = node.id;
          Editor.clearHistoryMark(); // saved in the app: a loaded MCP history entry is reviewed
          App.saveWorkspace();
          changed();
          toast(T('common.saved', { name: name }));
        }
      }]
    });
    nameIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); dlg.el.querySelector('.btn.primary').click(); }
    });
    nameIn.focus(); nameIn.select();
    return dlg;
  }

  /* ---------------------------------------------------------- lifecycle */
  function init(hostEl) {
    host = hostEl;
    listEl = h('div', { class: 'tree', id: 'collections-tree' });
    host.appendChild(h('div', { class: 'sb-actions' },
      h('button', { class: 'btn', id: 'new-collection', text: T('collections.new'), onclick: newCollection }),
      h('button', { class: 'btn', id: 'import-collection', text: T('common.import'), onclick: importCollection })));
    host.appendChild(listEl);
    rows = Rows.attach(listEl, T('sidebar.collections'), function (id, on) {
      if (query.trim()) return false; // a search shows every folder open
      setOpen(id, on); render();
    });
    render();
  }

  return { init: init, render: render, changed: changed, importFile: importFile, open: openRequest, openSaveDialog: openSaveDialog, setQuery: function (q) { query = q; render(); } };
})();
