/* History tab: newest-first list grouped by day. Rows load their snapshot into the editor as an unsaved request. */
var HistoryUI = (function () {
  var listEl, rows, clearBtn, query = '', clearTimer = null;
  var DAY_KEYS = { Today: 'history.today', Yesterday: 'history.yesterday' }; // lib/history.js names the days in English; other labels are dates

  function statusClass(s) { return s >= 500 ? 's5' : s >= 400 ? 's4' : s >= 300 ? 's3' : s >= 200 ? 's2' : 'serr'; }

  /** Record a finished send. res is the executor result ({ok:true,...} or {ok:false,error,code}). */
  function add(request, res) {
    var entry = {
      id: crypto.randomUUID(), ts: Date.now(), request: JSON.parse(JSON.stringify(request)),
      status: res.ok ? res.status : null, timeMs: Math.round(res.timeMs || 0), sizeBytes: res.ok ? res.sizeBytes || 0 : 0
    };
    if (!res.ok) entry.error = String(res.error || 'Request failed').slice(0, 500);
    App.history = addEntry(App.history, entry, HISTORY_CAP);
    App.saveHistory();
    render();
    return entry;
  }

  function buildRow(e) {
    var r = e.request, ok = e.status !== null && e.status !== undefined;
    var address = r.url ? T('common.address', { address: r.url }) : '';
    var row = h('div', { class: 'hist-row', attrs: { 'data-id': e.id, role: 'treeitem', 'aria-level': 1 }, title: address },
      h('span', { class: 'tree-method m-' + r.method, text: r.method === 'DELETE' ? 'DEL' : r.method === 'OPTIONS' ? 'OPT' : r.method }),
      e.source === 'mcp' ? h('span', { class: 'mcp-tag', text: 'MCP', title: T('history.mcpTitle') }) : null,
      h('span', { class: 'hist-url', dir: r.url ? 'ltr' : null, text: UIText.withoutControls(r.url) || T('history.noUrl'), title: address }),
      h('span', { class: 'hist-meta' },
        h('span', { class: 'hist-status ' + (ok ? statusClass(e.status) : 'serr'), text: ok ? String(e.status) : T('history.err'), title: ok || !e.error ? '' : T('common.detail', { detail: asDetail(e.error) }) }),
        h('span', { class: 'muted', dir: 'ltr', text: e.timeMs + ' ms' })),
      h('button', {
        class: 'icon-btn hist-del', text: '×', title: T('history.deleteEntry'), 'aria-label': T('history.deleteEntry'),
        onclick: function (ev) { ev.stopPropagation(); App.history = removeEntry(App.history, e.id); App.saveHistory(); render(); }
      }));
    row.addEventListener('click', function () {
      Editor.guarded(function () { Editor.load(e.request, null, e.source === 'mcp' ? { fromMcpHistory: e.id } : null); Collections.render(); }); // an MCP-sent entry keeps the banner + confirm
    });
    return row;
  }

  function render() { if (listEl) rows.redraw(draw); }
  function draw() {
    clear(listEl);
    var list = App.history.filter(function (e) { return historyMatches(e, query); });
    clearBtn.disabled = !App.history.length;
    if (!list.length) {
      listEl.appendChild(h('div', { class: 'empty-note big', text: query.trim() ? T('common.noMatches') : T('history.empty') }));
      return;
    }
    groupByDay(list, Date.now()).forEach(function (g, i) { // a tree may hold rows and groups only, so the day is the name of its group
      var day = h('div', { class: 'hist-day', id: 'hist-day-' + i, text: DAY_KEYS[g.label] ? T(DAY_KEYS[g.label]) : g.label, attrs: { 'aria-hidden': 'true' } });
      listEl.appendChild(h('div', { attrs: { role: 'group', 'aria-labelledby': day.id } }, day, g.entries.map(buildRow)));
    });
  }

  function init(hostEl) {
    clearBtn = h('button', { class: 'btn', id: 'clear-history', text: T('history.clear') });
    clearBtn.addEventListener('click', function () {
      if (!clearBtn.classList.contains('danger')) { // two-click confirm, as elsewhere
        clearBtn.classList.add('danger', 'confirm'); setText(clearBtn, T('common.confirm'));
        clearTimer = setTimeout(function () { clearBtn.classList.remove('danger', 'confirm'); setText(clearBtn, T('history.clear')); }, 3000);
        return;
      }
      clearTimeout(clearTimer);
      clearBtn.classList.remove('danger', 'confirm'); setText(clearBtn, T('history.clear'));
      App.history = []; App.saveHistory(); render();
    });
    listEl = h('div', { class: 'hist-list', id: 'history-list' });
    hostEl.appendChild(h('div', { class: 'sb-actions' }, clearBtn));
    hostEl.appendChild(listEl);
    rows = Rows.attach(listEl, T('sidebar.history'), function () { return false; });
    render();
  }

  return { init: init, render: render, add: add, setQuery: function (q) { query = q; render(); } };
})();
