/* Environment selector (top bar) and the Manage modal. */
var Envs = (function () {
  var GLOBALS = '__globals__';
  var refreshManager = null; // set while the Manage modal is open, so an external reload can redraw it

  function uid() { return 'env_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function renderSelect() {
    var sel = document.getElementById('env-select');
    clear(sel);
    sel.appendChild(h('option', { value: '', text: T('env.none'), selected: App.activeEnv === '' }));
    App.envs.forEach(function (e) {
      sel.appendChild(h('option', { value: e.id, dir: 'auto', text: UIText.withoutControls(e.name) || T('env.unnamed'), selected: App.activeEnv === e.id }));
    });
  }

  function afterChange() {
    App.saveEnvs();
    renderSelect();
    ReqUI.refreshUrlTooltip();
    App.touch();
  }

  function openManager() {
    var selected = App.activeEnv || GLOBALS;
    var list = h('div', { class: 'env-list' });
    var detail = h('div', { class: 'env-detail' });
    var deleteTimer = null;

    function current() { return App.envs.filter(function (e) { return e.id === selected; })[0] || null; }

    /** The pressed button was redrawn, which loses the focus. */
    function focusChosen() { list.querySelector('.env-item.active').focus(); }

    function renderList() {
      clear(list);
      list.appendChild(h('button', {
        class: 'env-item' + (selected === GLOBALS ? ' active' : ''), text: T('env.globals'), title: T('env.globalsHint'),
        onclick: function () { selected = GLOBALS; renderList(); renderDetail(); focusChosen(); }
      }));
      App.envs.forEach(function (e) {
        list.appendChild(h('button', {
          class: 'env-item' + (selected === e.id ? ' active' : '') + (App.activeEnv === e.id ? ' is-active-env' : ''),
          onclick: function () { selected = e.id; renderList(); renderDetail(); focusChosen(); }
        }, h('bdi', { class: 'env-item-name', text: UIText.withoutControls(e.name) || T('env.unnamed') })));
      });
      list.appendChild(h('button', {
        class: 'btn add-env', text: T('env.new'),
        onclick: function () {
          var env = { id: uid(), name: UIText.plain(I18n.lang(), T('name.newEnvironment')), vars: [] };
          App.envs.push(env); selected = env.id; afterChange(); renderList(); renderDetail(); focusChosen();
        }
      }));
    }

    function renderDetail() {
      clear(detail);
      clearTimeout(deleteTimer);
      var env = current();
      var vars = selected === GLOBALS ? App.globals : env.vars;
      if (selected === GLOBALS) {
        detail.appendChild(h('div', { class: 'env-title', text: T('env.globals') }));
        detail.appendChild(h('div', { class: 'muted', text: T('env.globalsNote') }));
      } else {
        var nameIn = h('input', {
          type: 'text', value: env.name, class: 'env-name', dir: 'auto', placeholder: T('env.namePlaceholder'), spellcheck: false,
          oninput: function (e) { env.name = e.target.value; App.saveEnvs(); renderSelect(); var b = list.querySelector('.env-item.active .env-item-name'); if (b) setText(b, UIText.withoutControls(env.name) || T('env.unnamed')); }
        });
        var delBtn = h('button', { class: 'btn danger', text: T('common.delete') });
        delBtn.addEventListener('click', function () {
          if (!delBtn.classList.contains('confirm')) {
            delBtn.classList.add('confirm'); setText(delBtn, T('common.confirm'));
            deleteTimer = setTimeout(function () { delBtn.classList.remove('confirm'); setText(delBtn, T('common.delete')); }, 3000);
            return;
          }
          App.envs = App.envs.filter(function (e) { return e.id !== env.id; });
          if (App.activeEnv === env.id) App.activeEnv = '';
          selected = GLOBALS;
          afterChange(); renderList(); renderDetail(); focusChosen();
        });
        detail.appendChild(h('div', { class: 'env-toolbar' }, nameIn,
          h('button', {
            class: 'btn', text: T('common.duplicate'), onclick: function () {
              var copy = { id: uid(), name: env.name + UIText.plain(I18n.lang(), T('name.copySuffix')), vars: env.vars.map(function (v) {
                var c = { key: v.key, value: v.value, enabled: v.enabled !== false, secret: v.secret === true };
                if (v.modifiedBy === 'mcp') { c.modifiedBy = 'mcp'; c.modifiedAt = v.modifiedAt; if (typeof v.previousValue === 'string') c.previousValue = v.previousValue; } // a copy does not launder an MCP change
                return c;
              }) };
              App.envs.push(copy); selected = copy.id; afterChange(); renderList(); renderDetail(); focusChosen();
            }
          }), delBtn));
      }
      detail.appendChild(createKV(vars, {
        secrets: true,
        onChange: function () { App.saveEnvs(); ReqUI.refreshUrlTooltip(); App.touch(); }
      }).el);
    }

    renderList(); renderDetail();
    refreshManager = function () {
      if (selected !== GLOBALS && !current()) selected = GLOBALS; // the environment was deleted by another tool
      renderList(); renderDetail();
    };
    openModal({
      title: T('env.manageTitle'), wide: true,
      content: h('div', { class: 'env-modal' }, list, detail),
      actions: [{ label: T('common.done'), primary: true }],
      onClose: function () { clearTimeout(deleteTimer); refreshManager = null; App.saveEnvs(); renderSelect(); }
    });
  }

  function init() {
    renderSelect();
    document.getElementById('env-select').addEventListener('change', function (e) {
      App.activeEnv = e.target.value;
      App.saveEnvs();
      ReqUI.refreshUrlTooltip();
      App.touch();
    });
    document.getElementById('env-manage').addEventListener('click', openManager);
  }

  /** After App.envs / App.globals were replaced from disk. */
  function reload() { renderSelect(); if (refreshManager) refreshManager(); }

  return { init: init, openManager: openManager, reload: reload };
})();
