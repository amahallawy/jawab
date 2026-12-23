/* Collections tab: tree, per-row menu, inline rename, drag and drop, save dialog, import / export. */
var Collections = (function () {
  var host, listEl, query = '', renamingId = null, menuEl = null, dragId = null;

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
    menuEl.remove(); menuEl = null;
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onMenuKey, true);
  }
  function onDocDown(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
  function onMenuKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }

  function openMenu(anchor, id) {
    closeMenu();
    var f = findNode(App.collections, id);
    if (!f) return;
    var kind = kindOf(f), timer = null;
    var entries = [];
    if (kind !== 'request') entries.push(['New folder', function () { newFolder(id); }]);
    entries.push(['Rename', function () { startRename(id); }]);
    entries.push(['Duplicate', function () { duplicate(id); }]);
    if (kind === 'collection') entries.push(['Export', function () { exportCollection(id); }]);
    menuEl = h('div', { class: 'ctx-menu', role: 'menu' });
    entries.forEach(function (en) {
      menuEl.appendChild(h('button', { class: 'ctx-item', role: 'menuitem', text: en[0], onclick: function () { closeMenu(); en[1](); } }));
    });
    var del = h('button', { class: 'ctx-item danger', role: 'menuitem', text: 'Delete' });
    del.addEventListener('click', function () {
      if (!del.classList.contains('confirm')) {
        del.classList.add('confirm'); del.textContent = 'Click again to confirm';
        timer = setTimeout(function () { del.classList.remove('confirm'); del.textContent = 'Delete'; }, 3000);
        return;
      }
      clearTimeout(timer); closeMenu(); remove(id);
    });
    menuEl.appendChild(del);
    document.body.appendChild(menuEl);
    var r = anchor.getBoundingClientRect(), w = menuEl.offsetWidth, hgt = menuEl.offsetHeight;
    menuEl.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, r.right - w)) + 'px';
    menuEl.style.top = Math.max(4, Math.min(window.innerHeight - hgt - 4, r.bottom + 2)) + 'px';
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onMenuKey, true);
  }

  /* ---------------------------------------------------------- actions */
  function newCollection() {
    var c = { id: newId('c'), name: 'New collection', items: [] };
    App.collections.push(c);
    setOpen(c.id, true);
    renamingId = c.id;
    changed();
  }
  function newFolder(parentId) {
    var f = { type: 'folder', id: newId('f'), name: 'New folder', items: [] };
    if (!insertNode(App.collections, parentId, f)) { if (tooDeep(App.collections, parentId, f)) toast(TOO_DEEP, 'error'); return; }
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
    var c = duplicateNode(App.collections, id);
    if (c) { reveal(c.id); changed(); }
  }
  function remove(id) {
    var node = removeNode(App.collections, id);
    if (!node) return;
    pruneExpanded(); App.saveWorkspace();
    changed();
    toast('Deleted "' + node.name + '"');
  }
  function exportCollection(id) {
    var f = findNode(App.collections, id);
    if (!f) return;
    var safe = f.node.name.replace(/[^\w.\- ]+/g, '_').trim() || 'collection';
    window.api.saveFile({ data: JSON.stringify(exportDoc(f.node), null, 2), encoding: 'utf8', defaultName: safe + '.json' }).then(function (r) {
      if (r && r.saved) toast('Exported to ' + basename(r.path));
    }, function (e) { toast('Export failed: ' + ((e && e.message) || e), 'error'); });
  }
  /* ---------------------------------------------------------- import */
  var V1_ERROR = 'This is a Postman v1 collection. In Postman, export it as Collection v2.1 and import that.';
  var NOT_RECOGNISED = 'Not a Jawab or Postman file.';
  var MAX_KEPT_NAMES = 10;

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function line(text) { return h('div', { text: text, style: 'margin-top:8px' }); }
  /** Names taken from the file as one line of text: each cut like the other names, at most MAX_KEPT_NAMES, then "and N more". */
  function nameList(names) {
    return names.slice(0, MAX_KEPT_NAMES).map(shown).join(', ') + (names.length > MAX_KEPT_NAMES ? ', and ' + (names.length - MAX_KEPT_NAMES) + ' more' : '');
  }
  function failed(message) { toast('Import failed: ' + message, 'error'); }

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
    var added = 'Environment "' + name + '" added' + (withCount ? ' (' + plural(env.vars.length, 'variable', 'variables') + ')' : '');
    if (madeActive) return line(added + ' and made active.');
    var active = App.env();
    return line(added + '. "' + shown(active ? active.name : '') + '" is still the active environment: switch to "' + name + '" to use these values.');
  }
  /** When the added environment became the active one, the Globals it now overrides (Jawab reads Globals first, the environment on top). */
  function overriddenLine(env, madeActive) {
    var names = madeActive ? overriddenGlobals(App.globals, env.vars) : [];
    return names.length ? line('These Globals are now overridden by it: ' + nameList(names)) : null;
  }
  /** The "Not imported" heading and its list, or nothing when there are no lines. */
  function notImported(lines) {
    if (!lines.length) return null;
    return h('div', { style: 'margin-top:12px' },
      h('div', { class: 'env-title', text: 'Not imported' }),
      h('ul', {}, lines.map(function (t) { return h('li', { text: t }); })));
  }
  function showSummary(name, parts) {
    openModal({ title: 'Imported "' + shown(name) + '" from Postman', content: h('div', {}, parts), actions: [{ label: 'OK', primary: true }] });
  }

  function importJawab(doc) {
    var r = importDoc(doc);
    if (!r.ok) { failed(r.error); return; }
    App.collections.push(r.collection);
    setOpen(r.collection.id, true);
    changed();
    toast('Imported "' + shown(r.collection.name) + '" (' + plural(countRequests(r.collection), 'request', 'requests') + ')');
  }
  function importPostmanCollection(doc) {
    var r = convertPostmanCollection(doc);
    if (!r.ok) { failed(r.error); return; }
    var c = r.collection, notes = summarizeNotes(r.notes);
    App.collections.push(c);
    setOpen(c.id, true);
    changed();
    var madeActive = r.environment ? addEnvironment(r.environment) : false;
    var active = App.env();
    if (!notes.length && !r.environment && !active) { toast('Imported "' + shown(c.name) + '" (' + plural(r.counts.requests, 'request', 'requests') + ')'); return; }
    showSummary(c.name, [
      line(plural(r.counts.requests, 'request', 'requests') + ' in ' + plural(r.counts.folders, 'folder', 'folders')),
      r.environment ? activeLine(r.environment, madeActive, true) : active ? line('Requests will use the active environment "' + shown(active.name) + '".') : null,
      r.environment ? overriddenLine(r.environment, madeActive) : null,
      notImported(notes)
    ]);
  }
  function importPostmanEnvironment(doc) {
    var r = convertPostmanEnvironment(doc);
    if (!r.ok) { failed(r.error); return; }
    var env = r.environment;
    if (r.scope === 'globals') { importPostmanGlobals(env); return; }
    var madeActive = addEnvironment(env);
    var count = plural(env.vars.length, 'variable', 'variables');
    showSummary(env.name, [
      line(r.emptyValues ? count + ', ' + r.emptyValues + (r.emptyValues === 1 ? ' with an empty value' : ' with empty values') : count),
      activeLine(env, madeActive, false),
      overriddenLine(env, madeActive)
    ]);
  }
  function importPostmanGlobals(env) {
    var merged = mergeGlobals(App.globals, env.vars);
    App.globals = merged.rows;
    afterVariablesChanged();
    showSummary(env.name, [
      line(plural(merged.added, 'variable', 'variables') + ' added to Globals'),
      merged.kept.length ? line('Already in Globals and left as they were: ' + nameList(merged.kept)) : null
    ]);
  }

  /** Imports a file the person picked: {name, text}. Nothing in it is run, and none of its text is set as HTML. */
  function importFile(f) {
    var doc;
    try { doc = JSON.parse(f.text); } catch (e) { failed(f.name + ' is not valid JSON'); return; }
    try {
      var kind = detectImport(doc);
      if (kind === 'jawab') importJawab(doc);
      else if (kind === 'postman-collection') importPostmanCollection(doc);
      else if (kind === 'postman-environment' || kind === 'postman-globals') importPostmanEnvironment(doc);
      else failed(kind === 'postman-v1' ? V1_ERROR : NOT_RECOGNISED);
    } catch (e) {
      failed((e && e.message) || e); // an unexpected exception must not abort silently
    }
  }
  function importCollection() {
    window.api.openTextFile().then(function (f) {
      if (f) importFile(f);
    }, function (e) { failed((e && e.message) || e); });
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
    return tooDeep(App.collections, parentId, d.node) && parentId !== dragId && !isDescendant(App.collections, dragId, parentId) ? { refused: TOO_DEEP } : null;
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
    var renaming = renamingId === node.id;
    var row = h('div', {
      class: 'tree-row ' + kind + (App.linkedItemId === node.id ? ' active' : ''),
      attrs: { 'data-id': node.id, 'data-kind': kind }, style: 'padding-left:' + (6 + depth * 14) + 'px',
      draggable: !renaming
    });
    row.appendChild(isCont ? h('span', { class: 'tree-chev', text: open ? '▾' : '▸' }) : methodTag(node.request));
    if (renaming) {
      var input = h('input', { type: 'text', class: 'tree-rename', value: node.name, spellcheck: false });
      var done = false;
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); done = true; commitRename(node.id, input.value); }
        else if (e.key === 'Escape') { e.preventDefault(); done = true; renamingId = null; render(); }
        e.stopPropagation();
      });
      input.addEventListener('blur', function () { if (!done) { done = true; commitRename(node.id, input.value); } });
      input.addEventListener('click', function (e) { e.stopPropagation(); });
      row.appendChild(input);
      setTimeout(function () { input.focus(); input.select(); }, 0);
    } else {
      row.appendChild(h('span', { class: 'tree-name', text: node.name, title: kind === 'request' ? node.request.url || node.name : node.name }));
      if (kind === 'collection' || kind === 'folder') row.appendChild(h('span', { class: 'tree-count', text: String(countRequests(node)) }));
    }
    row.appendChild(h('button', {
      class: 'icon-btn tree-menu', text: '⋯', title: 'Actions',
      onclick: function (e) { e.stopPropagation(); openMenu(e.currentTarget, node.id); }
    }));

    row.addEventListener('click', function () {
      if (renaming) return;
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

  function openLesson() {
    Sidebar.selectTab('Learn');
    document.getElementById('sb-tab-learn').focus(); // the link is hidden now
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

  function render() {
    if (!listEl) return;
    var q = query.trim();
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
    if (!shown) {
      listEl.appendChild(h('div', { class: 'empty-note big', text: q ? 'No matches.' : 'No collections yet. Create one, import one, or save the current request.' },
        q ? null : h('p', {}, h('button', { class: 'link-btn', id: 'learn-from-empty', text: 'New to APIs? Start the first lesson.', onclick: openLesson }))));
    }
  }

  /* ---------------------------------------------------------- save dialog */
  /** Modal: name + destination (collection / folder, or a new collection created on Save). */
  function openSaveDialog() {
    var nameIn = h('input', { type: 'text', id: 'save-name', value: requestTitle(App.req), spellcheck: false, autocomplete: 'off' });
    var err = h('div', { class: 'form-error', id: 'save-error' });
    var pickEl = h('div', { class: 'pick-tree', id: 'save-tree' });
    var newName = h('input', { type: 'text', id: 'save-newcol', placeholder: 'New collection name', spellcheck: false });
    var pendingNew = null; // created only when Save is pressed
    var selected = Store.get('lastSaveTarget', null);
    if (!selected || !findNode(App.collections, selected) || findNode(App.collections, selected).node.type === 'request') selected = App.collections.length ? App.collections[0].id : null;
    if (selected === null) { pendingNew = { id: newId('c'), name: 'My collection', items: [] }; selected = pendingNew.id; newName.value = pendingNew.name; }

    function pickRow(node, depth, kindLabel) {
      return h('button', {
        class: 'pick-row' + (selected === node.id ? ' sel' : ''), style: 'padding-left:' + (8 + depth * 14) + 'px',
        attrs: { 'data-id': node.id }, text: (kindLabel === 'folder' ? '▸ ' : '') + node.name,
        onclick: function () { selected = node.id; renderPick(); }
      });
    }
    function pickItems(items, depth) {
      items.forEach(function (n) { if (n.type === 'folder') { pickEl.appendChild(pickRow(n, depth, 'folder')); pickItems(n.items, depth + 1); } });
    }
    function renderPick() {
      clear(pickEl);
      App.collections.forEach(function (c) { pickEl.appendChild(pickRow(c, 0, 'collection')); pickItems(c.items, 1); });
      if (pendingNew) pickEl.appendChild(pickRow(pendingNew, 0, 'collection'));
      if (!pickEl.firstChild) pickEl.appendChild(h('div', { class: 'empty-note', text: 'No collections yet.' }));
    }
    renderPick();

    function createNew() {
      var n = newName.value.trim();
      if (!n) { err.textContent = 'Enter a name for the new collection.'; return; }
      err.textContent = '';
      pendingNew = { id: pendingNew ? pendingNew.id : newId('c'), name: n.slice(0, 200), items: [] };
      selected = pendingNew.id;
      renderPick();
    }
    newName.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); createNew(); } });

    var dlg = openModal({
      title: 'Save request',
      content: h('div', { class: 'save-form' },
        h('label', { class: 'field' }, h('span', { text: 'Request name' }), nameIn),
        h('div', { class: 'field' }, h('span', { text: 'Save to' }), pickEl),
        h('div', { class: 'pick-new' }, newName, h('button', { class: 'btn', id: 'save-newcol-btn', text: '+ Create collection', onclick: createNew })),
        err),
      actions: [{ label: 'Cancel' }, {
        label: 'Save', primary: true, onClick: function () {
          var name = nameIn.value.trim();
          if (!name) { err.textContent = 'Enter a request name.'; return false; }
          if (pendingNew && newName.value.trim() && newName.value.trim() !== pendingNew.name) pendingNew.name = newName.value.trim().slice(0, 200);
          if (selected === null || (!pendingNew || selected !== pendingNew.id) && !findNode(App.collections, selected)) { err.textContent = 'Choose where to save it.'; return false; }
          if (pendingNew && selected === pendingNew.id) App.collections.push(pendingNew);
          var node = { type: 'request', id: newId('r'), name: name.slice(0, 200), request: JSON.parse(JSON.stringify(App.req)) };
          if (!insertNode(App.collections, selected, node)) { err.textContent = tooDeep(App.collections, selected, node) ? TOO_DEEP : 'Could not save there.'; return false; }
          setOpen(selected, true);
          reveal(node.id);
          Store.set('lastSaveTarget', selected);
          App.linkedItemId = node.id;
          Editor.clearHistoryMark(); // saved in the app: a loaded MCP history entry is reviewed
          App.saveWorkspace();
          changed();
          toast('Saved "' + name + '"');
        }
      }]
    });
    nameIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); dlg.el.querySelector('.btn.primary').click(); }
    });
    nameIn.focus(); nameIn.select();
    return dlg;
  }

  /* ---------------------------------------------------------- lifecycle */
  function init(hostEl) {
    host = hostEl;
    listEl = h('div', { class: 'tree', id: 'collections-tree' });
    host.appendChild(h('div', { class: 'sb-actions' },
      h('button', { class: 'btn', id: 'new-collection', text: '+ New collection', onclick: newCollection }),
      h('button', { class: 'btn', id: 'import-collection', text: 'Import', onclick: importCollection })));
    host.appendChild(listEl);
    render();
  }

  return { init: init, render: render, changed: changed, importFile: importFile, open: openRequest, openSaveDialog: openSaveDialog, setQuery: function (q) { query = q; render(); } };
})();
