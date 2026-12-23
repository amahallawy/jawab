/* Sidebar shell: Collections / History / Learn tabs, shared search box (not on Learn), drag-resize, collapse (button + Ctrl+B). */
var Sidebar = (function () {
  var MIN = 200, tabs = ['Collections', 'History', 'Learn'];
  var side, resizer, search, panes = {}, tabBtns = {}, queries = { Collections: '', History: '' }, current = 'Collections';

  function maxWidth() { return Math.floor(window.innerWidth * 0.5); }
  function setWidth(px) {
    var w = Math.max(MIN, Math.min(maxWidth(), px));
    side.style.flexBasis = w + 'px';
    return w;
  }

  function selectTab(name) {
    current = name;
    tabs.forEach(function (t) {
      tabBtns[t].classList.toggle('active', t === name);
      tabBtns[t].setAttribute('aria-selected', String(t === name));
      panes[t].hidden = t !== name;
    });
    search.value = queries[name] || '';
    search.parentNode.hidden = name === 'Learn';
    Store.set('sidebarTab', name);
  }

  function setCollapsed(on) {
    side.hidden = on; resizer.hidden = on;
    Store.set('sidebarCollapsed', on);
  }
  function toggle() { setCollapsed(!side.hidden); }

  function init() {
    side = document.getElementById('sidebar');
    resizer = document.getElementById('sb-resizer');
    search = document.getElementById('sb-search');
    var bar = document.getElementById('sb-tabs');
    panes.Collections = document.getElementById('sb-collections');
    panes.History = document.getElementById('sb-history');
    panes.Learn = document.getElementById('sb-learn');
    tabs.forEach(function (t) {
      tabBtns[t] = h('button', { class: 'tab', role: 'tab', id: 'sb-tab-' + t.toLowerCase(), text: t, onclick: function () { selectTab(t); } });
      bar.appendChild(tabBtns[t]);
    });
    Collections.init(panes.Collections);
    HistoryUI.init(panes.History);
    Learn.init(panes.Learn);

    var saved = Store.get('sidebarPx', 280);
    setWidth(typeof saved === 'number' ? saved : 280);
    var savedTab = Store.get('sidebarTab', 'Collections');
    selectTab(tabs.indexOf(savedTab) >= 0 ? savedTab : 'Collections');
    setCollapsed(Store.get('sidebarCollapsed', false) === true);

    search.addEventListener('input', function () {
      if (current === 'Learn') return;
      queries[current] = search.value;
      (current === 'Collections' ? Collections : HistoryUI).setQuery(search.value);
    });
    document.getElementById('sb-toggle').addEventListener('click', toggle);
    window.addEventListener('resize', function () { if (!side.hidden) setWidth(side.getBoundingClientRect().width); });

    resizer.addEventListener('mousedown', function (e) {
      e.preventDefault();
      var left = side.getBoundingClientRect().left;
      document.body.classList.add('dragging-x');
      function move(ev) { setWidth(ev.clientX - left); }
      function up() {
        document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
        document.body.classList.remove('dragging-x');
        Store.set('sidebarPx', Math.round(side.getBoundingClientRect().width));
      }
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  }

  return { init: init, toggle: toggle, selectTab: selectTab, setWidth: setWidth };
})();
