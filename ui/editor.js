/* Link between the editor and a saved request: dirty dot, label, Save / Save as, discard and replace prompts. */
var Editor = (function () {
  var dot, label, promptEl, banner;
  var questions = 0; // numbers each prompt's question, so that its buttons can name it
  var confirmed = {}; // gate signatures the user confirmed in this session (memory only: a restart asks again)

  function linked() { return App.linkedItemId ? findNode(App.collections, App.linkedItemId) : null; }

  function isDirty() {
    var l = linked();
    return !!l && requestFingerprint(App.req) !== requestFingerprint(l.node.request);
  }

  /** MCP-modified variables (rows marked by the MCP server) that this request's URL / token URL / upload paths use: [{name, modifiedAt, previousValue?}]. */
  function markedVars() {
    var env = App.env();
    return mcpMarkedVarsUsed(App.req, App.globals, env ? env.vars : []);
  }
  /* The question and the notice name at most 5 variables, each in at most 80 characters: whatever wrote the names must not be
     able to push the address, or the buttons, out of the window. */
  function shortName(name) {
    var chars = Array.from(name);
    return chars.length > 80 ? chars.slice(0, 79).join('') + '\u2026' : name;
  }
  function firstNames(list) { return list.length > 5 ? T('import.namesMore', { names: list.slice(0, 5), n: list.length - 5 }) : list; }

  /** A marked variable as the confirm question names it: a value of a text. */
  function varNote(v) {
    var name = shortName(v.name);
    if (typeof v.previousValue !== 'string') return name;
    return v.previousValue === '' ? T('mcp.varWasEmpty', { name: name }) : T('mcp.varWas', { name: name, value: v.previousValue.slice(0, 80) });
  }

  /** Cheap UI sync; call after request edits and after any collection change. */
  function refresh() {
    if (App.linkedItemId && !linked()) { App.linkedItemId = null; App.saveWorkspace(); }
    var l = linked();
    dot.hidden = !isDirty();
    setText(label, l ? T('editor.path', { collection: l.collection.name, request: l.node.name }) : T('editor.unsavedRequest'));
    setProp(label, 'title', l ? T('editor.linkedTitle') : T('editor.notSavedTitle'));
    var vars = markedVars(), nodeMcp = !!(l && l.node.modifiedBy === 'mcp');
    banner.hidden = !(nodeMcp || App.mcpFromHistory || vars.length);
    var notice = '';
    if (!banner.hidden && vars.length) notice = T('editor.mcpEditedVars', { n: vars.length, names: firstNames(vars.map(function (v) { return shortName(v.name); })) });
    else if (!banner.hidden) notice = nodeMcp ? T('editor.mcpEdited') : T('editor.mcpEditedClient');
    setText(banner, notice);
  }

  /**
   * Something an MCP client created or changed decides where this request goes: the request itself (edited by MCP and not yet saved in the app),
   * a variable its URL / token URL / upload path uses (the row is marked), or a history entry the MCP server sent. Before Send / Fetch schema /
   * "Get new token" goes out, ask for an explicit click. The click confirms ONE thing: the resolved scheme + host + port and the marks as they are
   * right now (a signature). proceed() re-runs the whole send, so if anything changed between the prompt and the click (an external reload, another
   * variable value) the signature differs and the prompt comes back instead of sending.
   * Returns true when the prompt was shown (the caller stops and waits for proceed()). which: 'url' (request URL) or 'token' (OAuth2 token URL).
   * verbKey: the key of the button that sends anyway.
   */
  function mcpGate(targetUrl, which, verbKey, proceed) {
    var l = linked(), key = mcpOriginKey(targetUrl);
    if (!key) return false; // not a sendable URL: the send reports that itself
    var reasons = [], sig = [which, key];
    if (l && l.node.modifiedBy === 'mcp') {
      var prev = which === 'token' ? l.node.previousTokenHost : l.node.previousHost;
      if (!mcpSameTarget(prev, key)) {
        reasons.push(prev ? T('mcp.reasonTargetBefore', { key: key, prev: prev }) : T('mcp.reasonTargetNew', { key: key }));
        sig.push('n' + (l.node.modifiedAt || 0) + ':' + (prev || ''));
      }
    }
    if (App.mcpFromHistory) { reasons.push(T('mcp.reasonHistory')); sig.push('h' + App.mcpFromHistory); }
    var vars = markedVars();
    if (vars.length) {
      reasons.push(T('mcp.reasonVars', { n: vars.length, vars: firstNames(vars.map(varNote)) }));
      sig.push(vars.map(function (v) { return v.name + '@' + v.modifiedAt; }).join(','));
    }
    if (!reasons.length) return false;
    var signature = sig.join('|');
    if (confirmed[signature]) return false;
    clearPrompt();
    promptEl.appendChild(h('span', { id: 'mcp-confirm-text', text: T('mcp.question', { reasons: { items: reasons, separator: 'mcp.reasonSeparator' }, key: key }) }));
    promptEl.appendChild(h('button', { class: 'btn danger', id: 'mcp-confirm', attrs: { 'aria-describedby': 'mcp-confirm-text' }, text: T(verbKey), onclick: function () { confirmed[signature] = true; hidePrompt(); proceed(); } }));
    promptEl.appendChild(h('button', { class: 'btn', id: 'mcp-confirm-cancel', attrs: { 'aria-describedby': 'mcp-confirm-text' }, text: T('common.cancel'), onclick: hidePrompt }));
    promptEl.hidden = false;
    promptEl.firstChild.scrollTop = promptEl.firstChild.scrollHeight; // a question too long for its box shows its end, where the address is
    return true;
  }

  /** Takes the prompt down: what its own buttons do. lang and dir belong to a lesson prompt, so they go with it. */
  function hidePrompt() {
    promptEl.hidden = true;
    clear(promptEl);
    promptEl.removeAttribute('lang');
    promptEl.removeAttribute('dir');
  }

  /** As hidePrompt, for anything else that takes it down: the focus must not be left on the page body. */
  function clearPrompt() {
    var held = promptEl.contains(document.activeElement);
    hidePrompt();
    if (held) document.getElementById('url-input').focus();
  }

  /** A lesson prompt is the one in the lesson's language. */
  function lessonPrompt() { return promptEl.hasAttribute('lang'); }
  function clearLessonPrompt() { if (lessonPrompt()) clearPrompt(); }

  /** Writes a lesson prompt's words, {question, verb, cancel, lang, dir}, into the one that is open (if it is the lesson's). */
  function wordPrompt(words) {
    promptEl.lang = words.lang;
    promptEl.dir = words.dir;
    var parts = promptEl.children;
    setText(parts[0], words.question); // not textContent: ask() may have bound these to messages
    setText(parts[1], words.verb);
    setText(parts[2], words.cancel);
  }
  function relabelLessonPrompt(words) { if (lessonPrompt()) wordPrompt(words); }

  /** Inline, non-blocking question in the editor bar: `action` runs only if the button with id `<name>-btn` is pressed. */
  function ask(question, name, verb, action, onCancel) {
    clearPrompt();
    var described = { 'aria-describedby': 'prompt-question-' + (++questions) }; // the question is read out with either button
    promptEl.appendChild(h('span', { id: described['aria-describedby'], text: question }));
    promptEl.appendChild(h('button', { class: 'btn danger', id: name + '-btn', attrs: described, text: verb, onclick: function () { hidePrompt(); action(); } }));
    promptEl.appendChild(h('button', { class: 'btn', id: name + '-cancel', attrs: described, text: T('common.cancel'), onclick: function () { hidePrompt(); if (onCancel) onCancel(); } }));
    promptEl.hidden = false;
  }

  /** Run action now, or ask (inline, non-blocking) when the linked request has unsaved edits. */
  function guarded(action) {
    if (!isDirty()) { clearPrompt(); action(); return; }
    ask(T('editor.discardQuestion'), 'discard', T('editor.discard'), action);
  }

  /** As guarded, for something nobody picked a request for (a lesson step): an unsaved request is protected too, unless it is blank. Asks in the words given. */
  function replaceable(action, words) {
    var blank = function () { return requestFingerprint(App.req) === requestFingerprint(normalizeRequest({})); }; // no address can still mean headers, a body or a token
    if (!isDirty() && (linked() || blank())) { clearPrompt(); action(); return; }
    var from = document.activeElement;
    ask(words.question, 'replace', words.verb, action, function () {
      var back = from.isConnected && from.offsetParent ? from : document.getElementById('url-input');
      back.focus();
    });
    wordPrompt(words);
    document.getElementById('replace-cancel').focus(); // so that the question is noticed, and read out
  }

  /** As the editor holds it once loaded: the rows that are switched on come from the address. */
  function loadable(model) {
    var m = normalizeRequest(JSON.parse(JSON.stringify(model)));
    m.params = parseQuery(m.url).concat(m.params.filter(function (r) { return r.enabled === false; }));
    return m;
  }

  /** Is this very request in the editor, not linked to a saved one? */
  function holds(model) { return !linked() && requestFingerprint(App.req) === requestFingerprint(loadable(model)); }

  /** Put a request model into the editor. linkedId = saved item to link to, or null for an unsaved request. opts.lesson keeps the lesson card open. */
  function load(model, linkedId, opts) {
    if (!(opts && opts.lesson)) Learn.leave();
    var m = loadable(model);
    App.mcpFromHistory = opts && typeof opts.fromMcpHistory === 'string' ? opts.fromMcpHistory : null; // a history entry the MCP server sent: banner + confirm until it is saved in the app
    App.req = m;
    App.linkedItemId = linkedId || null;
    ReqUI.refreshAll();
    App.touch();
  }

  function save() {
    var l = linked();
    if (!l) { Collections.openSaveDialog(); return; }
    l.node.request = JSON.parse(JSON.stringify(App.req));
    clearMcpMarks(l.node); // saving in the app is the review: the "edited by MCP" notice and the confirm step go away
    Collections.changed();
    toast(T('common.saved', { name: l.node.name }));
  }

  /** The user saved the request in the app (or replaced it): a loaded MCP history entry is reviewed. */
  function clearHistoryMark() { if (App.mcpFromHistory) { App.mcpFromHistory = null; App.saveWorkspace(); refresh(); } }
  function isMcpSourced() { var l = linked(); return !!App.mcpFromHistory || !!(l && l.node.modifiedBy === 'mcp'); }

  function init() {
    dot = document.getElementById('dirty-dot');
    label = document.getElementById('editor-label');
    promptEl = document.getElementById('editor-prompt');
    banner = document.getElementById('mcp-banner');
    document.getElementById('save-btn').addEventListener('click', save);
    document.getElementById('saveas-btn').addEventListener('click', function () { Collections.openSaveDialog(); });
    App.onTouch(refresh);
    refresh();
  }

  return { init: init, refresh: refresh, isDirty: isDirty, guarded: guarded, replaceable: replaceable, mcpGate: mcpGate, clearPrompt: clearPrompt, clearLessonPrompt: clearLessonPrompt, relabelLessonPrompt: relabelLessonPrompt, clearHistoryMark: clearHistoryMark, isMcpSourced: isMcpSourced, holds: holds, load: load, save: save, saveAs: function () { Collections.openSaveDialog(); } };
})();
