/* Sidebar shell: Collections / History / Learn tabs, shared search box (not on Learn), drag-resize, collapse (button + Ctrl+B). */
var Sidebar = (function () {
  var MIN = 200, tabs = ['Collections', 'History', 'Learn'];
  var side, resizer, search, panes = {}, tabBtns = {}, queries = { Collections: '', History: '' }, current = 'Collections';

  var wanted = 280; // the width asked for: a narrow window shows less of it, and a wider one gives it back

  /** Half the window at most, and never so much that the editor's address box no longer fits (350 px). */
  function maxWidth() { return Math.floor(Math.min(window.innerWidth * 0.5, window.innerWidth - 350)); }
  function setWidth(px) {
    wanted = px;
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

  /** Shows the first lesson, in `lang` if one is given. A language already in use is not saved as a choice. */
  function openLesson(lang) {
    if (lang && lang !== I18n.lang()) App.setLang(lang);
    if (side.hidden) setCollapsed(false);
    selectTab('Learn');
    tabBtns.Learn.focus(); // what was clicked may be hidden now
  }

  function init() {
    side = document.getElementById('sidebar');
    resizer = document.getElementById('sb-resizer');
    search = document.getElementById('sb-search');
    var bar = document.getElementById('sb-tabs');
    panes.Collections = document.getElementById('sb-collections');
    panes.History = document.getElementById('sb-history');
    panes.Learn = document.getElementById('sb-learn');
    tabs.forEach(function (t) {
      tabBtns[t] = h('button', { class: 'tab', role: 'tab', id: 'sb-tab-' + t.toLowerCase(), text: T('sidebar.' + t.toLowerCase()), onclick: function () { selectTab(t); } });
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
    window.addEventListener('resize', function () { setWidth(wanted); });

    resizer.addEventListener('mousedown', function (e) {
      e.preventDefault();
      var at = side.getBoundingClientRect(), onRight = getComputedStyle(side).direction === 'rtl'; // in Arabic
      document.body.classList.add('dragging-x');
      var moved = false; // a click alone must not save the width a narrow window forced
      function move(ev) { moved = true; setWidth(onRight ? at.right - ev.clientX : ev.clientX - at.left); }
      function up() {
        document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
        document.body.classList.remove('dragging-x');
        if (!moved) return;
        wanted = Math.round(side.getBoundingClientRect().width);
        Store.set('sidebarPx', wanted);
      }
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  }

  return { init: init, toggle: toggle, selectTab: selectTab, openLesson: openLesson, setWidth: setWidth };
})();
