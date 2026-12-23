/* Response pane. All response data goes in via textContent / DOM nodes, never innerHTML. */
var Resp = (function () {
  var HIGHLIGHT_LIMIT = 1048576; // 1 MB
  var els = {}, state = { res: null, tab: 'Body', view: 'pretty' };
  var resets = 0; // an answer to a request sent before the latest reset is not shown

  function build() {
    var pane = document.getElementById('resp-pane');
    els.status = h('span', { id: 'resp-status', class: 'status-badge sidle', text: 'No response yet' });
    els.gqlErr = h('span', { id: 'resp-gql-errors', class: 'gql-badge', hidden: true });
    els.time = h('span', { id: 'resp-time', class: 'meta' });
    els.size = h('span', { id: 'resp-size', class: 'meta' });
    els.note = h('span', { id: 'resp-note', class: 'meta muted' });
    els.warn = h('div', { id: 'resp-warn', class: 'warn', hidden: true });
    els.vars = h('div', { id: 'resp-vars', class: 'vars-strip', hidden: true });
    els.tabs = h('div', { id: 'resp-tabs', class: 'tabs' });
    els.badges = {}; els.tabBtns = {};
    ['Body', 'Headers', 'Cookies'].forEach(function (t) {
      els.badges[t] = h('span', { class: 'badge', hidden: true });
      els.tabBtns[t] = h('button', { class: 'tab', onclick: function () { state.tab = t; render(); } }, t, els.badges[t]);
      els.tabs.appendChild(els.tabBtns[t]);
    });
    els.content = h('div', { id: 'resp-content', class: 'resp-content' });
    pane.appendChild(h('div', { class: 'resp-head' }, els.status, els.gqlErr, els.time, els.size, els.note));
    pane.appendChild(els.warn);
    pane.appendChild(els.vars);
    pane.appendChild(els.tabs);
    pane.appendChild(els.content);
    showEmpty();
  }

  function setBadge(tab, n) { els.badges[tab].textContent = n ? String(n) : ''; els.badges[tab].hidden = !n; }
  function setStatus(text, cls) { els.status.textContent = text; els.status.className = 'status-badge ' + cls; els.gqlErr.hidden = true; }

  function showEmpty() {
    state.res = null; setExtractions(null);
    setStatus('No response yet', 'sidle');
    els.time.textContent = ''; els.size.textContent = ''; els.note.textContent = '';
    ['Body', 'Headers', 'Cookies'].forEach(function (t) { setBadge(t, 0); });
    clear(els.content).appendChild(h('div', { class: 'empty-note big', text: 'Enter a URL and press Send (Ctrl+Enter) to see the response here.' }));
  }
  function showLoading() {
    state.res = null; setExtractions(null);
    setStatus('Sending…', 'sidle');
    els.time.textContent = ''; els.size.textContent = ''; els.note.textContent = '';
    clear(els.content).appendChild(h('div', { class: 'empty-note big', text: 'Waiting for response…' }));
  }
  function setWarnings(names) {
    clear(els.warn);
    els.warn.hidden = !names.length;
    if (names.length) {
      els.warn.appendChild(h('strong', { text: 'Unresolved variables: ' }));
      els.warn.appendChild(document.createTextNode(names.map(function (n) { return '{{' + n + '}}'; }).join(', ') + ' — sent as written.'));
    }
  }

  /** Empties the pane for a new start (a lesson step). */
  function reset() {
    resets++;
    setWarnings([]);
    showEmpty();
  }

  /** "Variables set" strip under the response. results = [{variable, scope, value, ok, error}] or null/empty to hide. */
  function setExtractions(results) {
    clear(els.vars);
    els.vars.hidden = !results || !results.length;
    if (els.vars.hidden) return;
    els.vars.appendChild(h('span', { class: 'vars-title', text: 'Variables set' }));
    results.forEach(function (r) {
      var shown = r.value.length > 40 ? r.value.slice(0, 40) + '…' : r.value;
      els.vars.appendChild(r.ok
        ? h('span', { class: 'var-item', title: (r.scope === 'globals' ? 'Globals' : 'Environment') + ': ' + r.variable + ' = ' + r.value, text: r.variable + ' ← ' + shown })
        : h('span', { class: 'var-item err', title: r.error, text: (r.variable || '(no name)') + ': ' + r.error }));
    });
  }

  function showError(res) {
    state.res = null; setExtractions(null);
    var cancelled = res.code === 'CANCELLED';
    setStatus(cancelled ? 'Cancelled' : res.code === 'TIMEOUT' ? 'Timeout' : 'Error', 'serr');
    els.time.textContent = Math.round(res.timeMs || 0) + ' ms'; els.size.textContent = ''; els.note.textContent = '';
    ['Body', 'Headers', 'Cookies'].forEach(function (t) { setBadge(t, 0); });
    clear(els.content).appendChild(h('div', { class: 'error-box' },
      h('div', { class: 'error-title', text: res.error || 'Request failed' }),
      res.code && !cancelled ? h('div', { class: 'muted', text: 'Code: ' + res.code }) : null));
  }

  function showResult(res) {
    state.res = res;
    var s = res.status;
    setStatus(s + (res.statusText ? ' ' + res.statusText : ''), s >= 500 ? 's5' : s >= 400 ? 's4' : s >= 300 ? 's3' : s >= 200 ? 's2' : 'serr');
    els.time.textContent = Math.round(res.timeMs) + ' ms';
    els.size.textContent = formatSize(res.sizeBytes);
    els.note.textContent = res.redirected ? 'Redirected to ' + res.finalUrl : '';
    var gqlErrors = res.isBinary ? [] : graphqlErrorMessages(res.body); // HTTP 200 with a non-empty "errors" array is the usual GraphQL failure
    els.gqlErr.hidden = !gqlErrors.length;
    els.gqlErr.textContent = 'GraphQL errors: ' + gqlErrors.length;
    els.gqlErr.title = gqlErrors.slice(0, 5).join('\n');
    setBadge('Headers', res.headers.length);
    setBadge('Cookies', cookiesFromHeaders(res.headers).length);
    render();
  }

  /* ---------------------------------------------------------- rendering */
  function render() {
    Object.keys(els.tabBtns).forEach(function (t) { els.tabBtns[t].classList.toggle('active', t === state.tab); });
    if (!state.res) return;
    clear(els.content);
    if (state.tab === 'Body') renderBodyTab();
    else if (state.tab === 'Headers') renderHeadersTab();
    else renderCookiesTab();
  }

  function kindOf(res) {
    var ct = (res.contentType || '').toLowerCase();
    if (/^image\//.test(ct)) return 'image';
    if (/json/.test(ct)) return 'json';
    if (/html/.test(ct)) return 'html';
    if (/xml/.test(ct)) return 'xml';
    if (!ct || /^text\//.test(ct)) {
      var t = res.body.trim();
      if (/^[[{]/.test(t) && !res.isBinary) { try { JSON.parse(t); return 'json'; } catch (e) { /* not JSON */ } }
    }
    return 'text';
  }

  function guessName(res) {
    var cd = (res.headers.filter(function (h2) { return h2[0].toLowerCase() === 'content-disposition'; })[0] || [])[1] || '';
    var m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
    var ct = (res.contentType || '').toLowerCase();
    var ext = /json/.test(ct) ? 'json' : /html/.test(ct) ? 'html' : /xml/.test(ct) ? 'xml' : /png/.test(ct) ? 'png' : /jpe?g/.test(ct) ? 'jpg'
      : /gif/.test(ct) ? 'gif' : /svg/.test(ct) ? 'svg' : /pdf/.test(ct) ? 'pdf' : /zip/.test(ct) ? 'zip' : res.isBinary ? 'bin' : 'txt';
    return 'response.' + ext;
  }

  function highlightJson(text) {
    var pre = h('pre', { class: 'code' });
    var frag = document.createDocumentFragment();
    tokenizeJson(text).forEach(function (t) {
      if (t.t === 'text' || t.t === 'punct') frag.appendChild(document.createTextNode(t.v));
      else frag.appendChild(h('span', { class: 'tok-' + t.t, text: t.v }));
    });
    pre.appendChild(frag);
    return pre;
  }

  function renderBodyTab() {
    var res = state.res, kind = kindOf(res);
    var view = state.view;
    var canPreview = kind === 'html' && !res.isBinary;
    if (view === 'preview' && !canPreview) view = 'pretty';

    var viewBtns = [['pretty', 'Pretty'], ['raw', 'Raw']].concat(canPreview ? [['preview', 'Preview']] : []).map(function (v) {
      return h('button', {
        class: 'btn seg' + (view === v[0] ? ' on' : ''), text: v[1], onclick: function () { state.view = v[0]; render(); }
      });
    });
    var bar = h('div', { class: 'body-bar' },
      h('div', { class: 'seg-group' }, res.isBinary ? null : viewBtns),
      h('span', { class: 'spacer' }),
      h('button', {
        class: 'btn', text: 'Copy', disabled: res.isBinary, title: res.isBinary ? 'Binary body cannot be copied as text' : '',
        onclick: function () { copyText(res.body).then(function (ok) { toast(ok ? 'Body copied' : 'Copy failed', ok ? '' : 'error'); }); }
      }),
      h('button', { class: 'btn', text: 'Save', onclick: saveBody }));
    var view$ = h('div', { id: 'resp-body-view', class: 'body-view' });
    els.content.appendChild(bar);
    els.content.appendChild(view$);

    if (res.isBinary) {
      view$.appendChild(h('div', { class: 'binary-note' },
        h('div', { text: 'Binary response (' + res.sizeBytes + ' bytes)' }),
        h('div', { class: 'muted', text: res.contentType || 'unknown content type' })));
      if (kind === 'image') view$.appendChild(h('img', { class: 'resp-img', alt: 'Response image', src: 'data:' + res.contentType.split(';')[0] + ';base64,' + res.body }));
      return;
    }
    if (res.body === '') { view$.appendChild(h('div', { class: 'empty-note big', text: 'The response body is empty.' })); return; }
    if (view === 'preview') {
      view$.appendChild(h('iframe', { class: 'preview', sandbox: '', srcdoc: res.body, title: 'HTML preview (scripts disabled)' }));
      return;
    }
    if (kind === 'image' && view === 'pretty') {
      view$.appendChild(h('img', { class: 'resp-img', alt: 'Response image', src: 'data:' + res.contentType.split(';')[0] + ';charset=utf-8,' + encodeURIComponent(res.body) }));
      return;
    }
    if (view === 'raw' || res.sizeBytes > HIGHLIGHT_LIMIT || (kind !== 'json' && kind !== 'xml' && kind !== 'html')) {
      if (view === 'pretty' && res.sizeBytes > HIGHLIGHT_LIMIT) view$.appendChild(h('div', { class: 'muted note-line', text: 'Body is larger than 1 MB: formatting and highlighting skipped.' }));
      view$.appendChild(h('pre', { class: 'code', text: res.body }));
      return;
    }
    // A body from a server is never a reason to lose the pane: whatever a formatter does with it, the text as received can still be shown.
    if (kind === 'json') {
      var f;
      try { f = formatJson(res.body); } catch (e) { f = { ok: false, error: '' }; }
      if (!f.ok && f.tooLarge) view$.appendChild(h('div', { class: 'muted note-line', text: 'Body is nested too deeply, or too long once indented, to format: shown as received.' }));
      view$.appendChild(f.ok ? highlightJson(f.text) : h('pre', { class: 'code', text: res.body }));
    } else {
      var pretty;
      try { pretty = formatXml(res.body); } catch (e) { pretty = res.body; }
      view$.appendChild(h('pre', { class: 'code', text: pretty }));
    }
  }

  function saveBody() {
    var res = state.res;
    window.api.saveFile({ defaultName: guessName(res), data: res.body, encoding: res.isBinary ? 'base64' : 'utf8' }).then(function (r) {
      if (r && r.saved) toast('Saved to ' + r.path);
    }, function (e) { toast('Save failed: ' + e.message, 'error'); });
  }

  function table(head, rows, cls) {
    return h('table', { class: 'grid ' + (cls || '') },
      h('thead', {}, h('tr', {}, head.map(function (c) { return h('th', { text: c }); }))),
      h('tbody', {}, rows.map(function (r) { return h('tr', {}, r.map(function (c) { return h('td', { text: c }); })); })));
  }

  function renderHeadersTab() {
    var rows = state.res.headers;
    els.content.appendChild(rows.length ? h('div', { class: 'scroll' }, table(['Name', 'Value'], rows)) : h('div', { class: 'empty-note big', text: 'No headers.' }));
  }
  function renderCookiesTab() {
    var cookies = cookiesFromHeaders(state.res.headers);
    if (!cookies.length) { els.content.appendChild(h('div', { class: 'empty-note big', text: 'No cookies were set by this response.' })); return; }
    var rows = cookies.map(function (c) {
      return [c.name, c.value, c.domain, c.path, c.expires || (c.maxAge ? 'Max-Age ' + c.maxAge + ' s' : 'Session'), c.httpOnly ? 'true' : 'false', c.secure ? 'true' : 'false'];
    });
    els.content.appendChild(h('div', { class: 'scroll' }, table(['Name', 'Value', 'Domain', 'Path', 'Expires', 'HttpOnly', 'Secure'], rows)));
  }

  return { init: build, reset: reset, resets: function () { return resets; }, showEmpty: showEmpty, showLoading: showLoading, showResult: showResult, showError: showError, setWarnings: setWarnings, setExtractions: setExtractions };
})();
