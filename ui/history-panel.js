/* History tab: newest-first list grouped by day. Rows load their snapshot into the editor as an unsaved request. */
var HistoryUI = (function () {
  var listEl, clearBtn, query = '', clearTimer = null;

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
    var row = h('div', { class: 'hist-row', attrs: { 'data-id': e.id }, title: r.url || '' },
      h('span', { class: 'tree-method m-' + r.method, text: r.method === 'DELETE' ? 'DEL' : r.method === 'OPTIONS' ? 'OPT' : r.method }),
      e.source === 'mcp' ? h('span', { class: 'mcp-tag', text: 'MCP', title: 'Sent by an MCP client (Claude, Cursor, ...)' }) : null,
      h('span', { class: 'hist-url', text: r.url || '(no URL)' }),
      h('span', { class: 'hist-meta' },
        h('span', { class: 'hist-status ' + (ok ? statusClass(e.status) : 'serr'), text: ok ? String(e.status) : 'ERR', title: ok ? '' : e.error || '' }),
        h('span', { class: 'muted', text: e.timeMs + ' ms' })),
      h('button', {
        class: 'icon-btn hist-del', text: '×', title: 'Delete entry',
        onclick: function (ev) { ev.stopPropagation(); App.history = removeEntry(App.history, e.id); App.saveHistory(); render(); }
      }));
    row.addEventListener('click', function () {
      Editor.guarded(function () { Editor.load(e.request, null, e.source === 'mcp' ? { fromMcpHistory: e.id } : null); Collections.render(); }); // an MCP-sent entry keeps the banner + confirm
    });
    return row;
  }

  function render() {
    if (!listEl) return;
    clear(listEl);
    var list = App.history.filter(function (e) { return historyMatches(e, query); });
    clearBtn.disabled = !App.history.length;
    if (!list.length) {
      listEl.appendChild(h('div', { class: 'empty-note big', text: query.trim() ? 'No matches.' : 'No requests sent yet.' }));
      return;
    }
    groupByDay(list, Date.now()).forEach(function (g) {
      listEl.appendChild(h('div', { class: 'hist-day', text: g.label }));
      g.entries.forEach(function (e) { listEl.appendChild(buildRow(e)); });
    });
  }

  function init(hostEl) {
    clearBtn = h('button', { class: 'btn', id: 'clear-history', text: 'Clear history' });
    clearBtn.addEventListener('click', function () {
      if (!clearBtn.classList.contains('danger')) { // two-click confirm, as elsewhere
        clearBtn.classList.add('danger', 'confirm'); clearBtn.textContent = 'Click again to confirm';
        clearTimer = setTimeout(function () { clearBtn.classList.remove('danger', 'confirm'); clearBtn.textContent = 'Clear history'; }, 3000);
        return;
      }
      clearTimeout(clearTimer);
      clearBtn.classList.remove('danger', 'confirm'); clearBtn.textContent = 'Clear history';
      App.history = []; App.saveHistory(); render();
    });
    listEl = h('div', { class: 'hist-list', id: 'history-list' });
    hostEl.appendChild(h('div', { class: 'sb-actions' }, clearBtn));
    hostEl.appendChild(listEl);
    render();
  }

  return { init: init, render: render, add: add, setQuery: function (q) { query = q; render(); } };
})();
