/* Request editor: method/URL line and the Params / Headers / Body / Auth / Settings tabs. */
var ReqUI = (function () {
  var TABS = ['Params', 'Headers', 'Body', 'Auth', 'Vars', 'Settings']; // identifiers, in code and in saved data
  var TAB_LABELS = { Params: T('tab.params'), Headers: T('tab.headers'), Body: T('tab.body'), Auth: T('tab.auth'), Vars: T('tab.vars'), Settings: T('tab.settings') };
  var tabBtns = {}, badges = {}, panels = {};
  var urlInput, methodSel, paramsKV, headersKV, formKV, urlencKV, extractKV;
  var autoBox, bodyDetail, authBox, rawArea, beautifyBtn;
  var appVersion = ''; // for the User-Agent shown under "Sent with every request"; filled in once the host has answered

  /* ---------------------------------------------------------- tabs */
  function selectTab(name) {
    TABS.forEach(function (t) {
      tabBtns[t].classList.toggle('active', t === name);
      tabBtns[t].setAttribute('aria-selected', String(t === name));
      panels[t].hidden = t !== name;
    });
    Store.set('reqTab', name);
  }

  function buildTabs() {
    var bar = document.getElementById('req-tabs'), host = document.getElementById('req-panels');
    TABS.forEach(function (t) {
      badges[t] = h('span', { class: 'badge', hidden: true });
      tabBtns[t] = h('button', { class: 'tab', role: 'tab', onclick: function () { selectTab(t); } }, TAB_LABELS[t], badges[t]);
      bar.appendChild(tabBtns[t]);
      panels[t] = h('div', { class: 'panel', id: t.toLowerCase() + '-tab', role: 'tabpanel', hidden: true });
      host.appendChild(panels[t]);
    });
  }

  function setBadge(tab, text) {
    badges[tab].textContent = text;
    badges[tab].hidden = !text;
  }
  function refreshBadges() {
    var r = App.req;
    var n = activeRows(r.params).length; setBadge('Params', n ? String(n) : '');
    n = activeRows(r.headers).length; setBadge('Headers', n ? String(n) : '');
    setBadge('Body', r.body.mode === 'none' ? '' : '\u25cf');
    setBadge('Auth', r.auth.type === 'none' ? '' : '\u25cf');
    n = (r.extract || []).filter(function (x) { return x.enabled !== false && String(x.variable || '').trim(); }).length; setBadge('Vars', n ? String(n) : '');
  }

  /* ---------------------------------------------------------- URL line / params sync */
  function refreshUrlTooltip() {
    var resolved = normalizeUrl(resolveVars(App.req.url, App.vars()));
    setProp(urlInput, 'title', resolved ? T('request.resolvedUrl', { url: resolved }) : T('request.enterUrl'));
  }

  function onUrlInput() {
    App.req.url = urlInput.value;
    var disabled = App.req.params.filter(function (r) { return r.enabled === false && (r.key || r.value); });
    App.req.params = parseQuery(App.req.url).concat(disabled);
    paramsKV.setRows(App.req.params);
    App.touch();
  }
  function onParamsChange() { // table -> URL (setting .value does not fire 'input', so no feedback loop)
    App.req.url = buildUrl(stripQuery(App.req.url), App.req.params);
    urlInput.value = App.req.url;
    App.touch();
  }

  /* ---------------------------------------------------------- headers */
  function refreshAutoHeaders() {
    if (!autoBox) return;
    clear(autoBox);
    var typed = resolveModel(App.req, App.vars());
    var resolved = liftUrlCredentials(typed); // as Send does: credentials in the URL show as their Basic header
    var auto = autoHeaders(resolved);
    // next to an API key the credentials go out as a header row of their own (the Auth tab is taken): list that one too
    if (resolved.headers.length > typed.headers.length) { var added = resolved.headers[resolved.headers.length - 1]; auto = [{ key: added.key, value: added.value, sent: true }].concat(auto); }
    function rows(title, list, tip) {
      if (!list.length) return;
      autoBox.appendChild(h('div', { class: 'auto-title', text: title }));
      list.forEach(function (a) {
        autoBox.appendChild(h('div', { class: 'kv-row auto' },
          h('input', { type: 'checkbox', checked: true, disabled: true }),
          h('input', { type: 'text', value: a.key, dir: 'ltr', readOnly: true, tabIndex: -1 }),
          h('input', { type: 'text', value: a.value, dir: 'ltr', readOnly: true, tabIndex: -1, title: tip(a) }),
          h('span', { class: 'auto-tag', text: T('headers.auto') })));
      });
    }
    rows(T('headers.autoTitle'), auto,
      function (a) { return a.sent ? '' : T('headers.generatedTip'); });
    rows(T('headers.sentTitle'), networkHeaders(resolved, appVersion),
      function (a) { return a.fixed ? T('headers.fixedTip') : ''; });
  }

  /* ---------------------------------------------------------- body */
  function radio(name, value, label, checked, onChange) {
    return h('label', { class: 'radio' }, h('input', { type: 'radio', name: name, value: value, checked: checked, onchange: onChange }), h('span', { text: label }));
  }

  function renderBody() {
    var p = panels.Body; clear(p);
    var b = App.req.body;
    var modes = [['none', T('body.modeNone')], ['raw', T('body.modeRaw')], ['formdata', T('body.modeFormData')], ['urlencoded', T('body.modeUrlencoded')], ['graphql', T('body.modeGraphql')]];
    p.appendChild(h('div', { class: 'radios' }, modes.map(function (m) {
      return radio('body-mode', m[0], m[1], b.mode === m[0], function () { b.mode = m[0]; renderBodyDetail(); App.touch(); });
    })));
    bodyDetail = h('div', { class: 'body-detail' });
    p.appendChild(bodyDetail);
    renderBodyDetail();
  }

  function renderBodyDetail() {
    clear(bodyDetail);
    var b = App.req.body;
    if (bodyNotSent(App.req)) {
      bodyDetail.appendChild(h('div', { class: 'form-error body-not-sent', text: T('body.notSent') }));
    }
    if (b.mode === 'none') {
      bodyDetail.appendChild(h('div', { class: 'empty-note', text: T('body.none') }));
    } else if (b.mode === 'raw') {
      var typeSel = h('select', {
        id: 'raw-type', onchange: function (e) { b.rawType = e.target.value; beautifyBtn.hidden = b.rawType !== 'json'; App.touch(); }
      }, [['json', T('body.typeJson')], ['xml', T('body.typeXml')], ['text', T('common.text')], ['html', T('body.typeHtml')], ['javascript', T('body.typeJavascript')]].map(function (t) {
        return h('option', { value: t[0], text: t[1], selected: b.rawType === t[0] });
      }));
      beautifyBtn = h('button', {
        class: 'btn', text: T('body.beautify'), hidden: b.rawType !== 'json', onclick: function () {
          var r = formatJson(rawArea.value);
          if (!r.ok) { toast(r.tooLarge ? T('common.detail', { detail: asDetail(r.error) }) : T('body.notJson', { why: asDetail(r.error) }), 'error'); return; }
          rawArea.value = r.text; b.raw = r.text; App.touch();
        }
      });
      rawArea = h('textarea', {
        id: 'body-raw', class: 'editor', dir: 'ltr', spellcheck: false, value: b.raw, placeholder: T('body.placeholder'),
        oninput: function (e) { b.raw = e.target.value; App.touch(); }
      });
      enableTabIndent(rawArea);
      bodyDetail.appendChild(h('div', { class: 'body-bar' }, typeSel, beautifyBtn));
      bodyDetail.appendChild(rawArea);
    } else if (b.mode === 'graphql') {
      GqlUI.render(bodyDetail);
    } else if (b.mode === 'formdata') {
      formKV = createKV(b.formdata, { typed: true, onChange: function () { App.touch(); } });
      bodyDetail.appendChild(formKV.el);
    } else {
      urlencKV = createKV(b.urlencoded, { onChange: function () { App.touch(); } });
      bodyDetail.appendChild(urlencKV.el);
    }
  }

  /* ---------------------------------------------------------- auth */
  function field(label, input) { return h('label', { class: 'field' }, h('span', { text: label }), input); }
  function textField(label, prop, opts) {
    var a = App.req.auth;
    return field(label, h('input', {
      type: (opts && opts.type) || 'text', value: a[prop] || '', dir: 'ltr', spellcheck: false, autocomplete: 'off',
      placeholder: (opts && opts.placeholder) || '',
      oninput: function (e) { a[prop] = e.target.value; App.touch(); }
    }));
  }

  function renderAuth() {
    var p = panels.Auth; clear(p);
    var a = App.req.auth;
    var types = [['none', T('auth.none')], ['bearer', T('auth.bearer')], ['basic', T('auth.basic')], ['apikey', T('auth.apiKey')], ['oauth2', T('auth.oauth2')]];
    p.appendChild(field(T('common.type'), h('select', {
      id: 'auth-type', onchange: function (e) { a.type = e.target.value; renderAuth(); App.touch(); }
    }, types.map(function (t) { return h('option', { value: t[0], text: t[1], selected: a.type === t[0] }); }))));
    authBox = h('div', { class: 'auth-fields' });
    p.appendChild(authBox);
    if (a.type === 'none') {
      authBox.appendChild(h('div', { class: 'empty-note', text: T('auth.noneNote') }));
    } else if (a.type === 'bearer') {
      authBox.appendChild(textField(T('auth.token'), 'token', { placeholder: T('auth.tokenExample') }));
    } else if (a.type === 'basic') {
      authBox.appendChild(textField(T('auth.username'), 'username'));
      authBox.appendChild(textField(T('auth.password'), 'password', { type: 'password' }));
    } else if (a.type === 'apikey') {
      authBox.appendChild(textField(T('common.key'), 'keyName', { placeholder: T('auth.keyExample') }));
      authBox.appendChild(textField(T('common.value'), 'keyValue'));
      authBox.appendChild(field(T('auth.addTo'), h('select', { onchange: function (e) { a.keyIn = e.target.value; App.touch(); } },
        h('option', { value: 'header', text: T('common.header'), selected: a.keyIn !== 'query' }),
        h('option', { value: 'query', text: T('auth.queryParams'), selected: a.keyIn === 'query' }))));
    } else if (a.type === 'oauth2') {
      renderOAuth(authBox);
    }
  }

  function renderOAuth(box) {
    var a = App.req.auth;
    var status = h('div', { class: 'oauth-status', id: 'oauth-status', text: a.tokenInfo ? T('common.detail', { detail: asDetail(a.tokenInfo) }) : '' });
    var tokenInput = h('input', {
      type: 'text', id: 'oauth-token', value: a.accessToken, dir: 'ltr', spellcheck: false, placeholder: T('oauth.noToken'),
      oninput: function (e) { a.accessToken = e.target.value; App.touch(); }
    });
    var getBtn = h('button', { class: 'btn primary', id: 'oauth-get', text: T('oauth.getToken') });
    function requestToken() {
      getBtn.disabled = true;
      status.className = 'oauth-status'; setText(status, T('oauth.requesting'));
      fetchOAuthToken().then(function (r) {
        status.className = 'oauth-status ' + (r.ok ? 'ok' : 'err');
        // a token's description is stored as written, in English; why a request failed is not stored
        setText(status, r.ok ? T('common.detail', { detail: asDetail(r.message) }) : r.message);
        if (r.ok) { a.accessToken = r.token; a.tokenInfo = r.message; tokenInput.value = r.token; App.touch(); }
      }).then(function () { getBtn.disabled = false; });
    }
    function onGetToken() {
      var tokenUrl = resolveModel(App.req, App.vars()).auth.tokenUrl; // something MCP changed decides the token URL: ask first (the click comes back here, so it is re-checked)
      if (tokenUrl && Editor.mcpGate(normalizeUrl(tokenUrl), 'token', 'mcp.tokenAnyway', onGetToken)) return;
      requestToken();
    }
    getBtn.addEventListener('click', onGetToken);
    box.appendChild(textField(T('oauth.tokenUrl'), 'tokenUrl', { placeholder: T('oauth.tokenUrlExample') }));
    box.appendChild(textField(T('oauth.clientId'), 'clientId'));
    box.appendChild(textField(T('oauth.clientSecret'), 'clientSecret', { type: 'password' }));
    box.appendChild(textField(T('oauth.scope'), 'scope', { placeholder: T('oauth.scopeHint') }));
    box.appendChild(field(T('oauth.clientAuth'), h('select', { onchange: function (e) { a.clientAuth = e.target.value; App.touch(); } },
      h('option', { value: 'body', text: T('oauth.inBody'), selected: a.clientAuth !== 'basic' }),
      h('option', { value: 'basic', text: T('oauth.inHeader'), selected: a.clientAuth === 'basic' }))));
    box.appendChild(h('div', { class: 'oauth-actions' }, getBtn, status));
    box.appendChild(field(T('oauth.accessToken'), tokenInput));
  }

  function fetchOAuthToken() {
    var a = resolveModel(App.req, App.vars()).auth;
    if (!a.tokenUrl) return Promise.resolve({ ok: false, message: T('oauth.enterTokenUrl') });
    if (!a.clientId) return Promise.resolve({ ok: false, message: T('oauth.enterClientId') });
    var fields = [{ key: 'grant_type', value: 'client_credentials' }];
    if (a.scope) fields.push({ key: 'scope', value: a.scope });
    var headers = [['Content-Type', URLENCODED], ['Accept', 'application/json']];
    if (a.clientAuth === 'basic') headers.push(['Authorization', 'Basic ' + b64(a.clientId + ':' + a.clientSecret)]);
    else { fields.push({ key: 'client_id', value: a.clientId }); fields.push({ key: 'client_secret', value: a.clientSecret }); }
    var spec = {
      method: 'POST', url: normalizeUrl(a.tokenUrl), headers: headers, body: { mode: 'urlencoded', fields: fields },
      timeoutMs: App.req.settings.timeoutMs, followRedirects: true
    };
    return window.api.sendRequest(crypto.randomUUID(), spec).then(function (res) {
      if (!res.ok) return { ok: false, message: T('oauth.requestFailed', { why: asDetail(res.error) }) };
      var json;
      try { json = JSON.parse(res.body); } catch (e) { json = null; }
      if (res.status >= 400 || !json || !json.access_token) {
        var detail = json && (json.error_description || json.error) ? json.error_description || json.error : String(res.body).slice(0, 200);
        return { ok: false, message: T('oauth.noAccessToken', { status: res.status, detail: asDetail(detail) }) };
      }
      var bits = ['Token received (HTTP ' + res.status + ')'];
      if (json.token_type) bits.push(json.token_type);
      if (json.expires_in) bits.push('expires in ' + json.expires_in + ' s');
      if (json.scope) bits.push('scope: ' + json.scope);
      return { ok: true, token: String(json.access_token), message: bits.join(' \u00b7 ') };
    }, function (e) { return { ok: false, message: T('oauth.requestFailed', { why: asDetail(e && e.message) }) }; });
  }

  /* ---------------------------------------------------------- settings */
  function renderSettings() {
    var p = panels.Settings; clear(p);
    var s = App.req.settings;
    var limit = MAX_TIMEOUT_MS.toLocaleString('en-US');
    var note = h('div', { class: 'form-error', id: 'timeout-note' });
    p.appendChild(field(T('settings.timeout'), h('input', {
      type: 'number', id: 'timeout-ms', dir: 'ltr', min: 0, max: MAX_TIMEOUT_MS, step: 1000, value: s.timeoutMs,
      // An unusable entry never changes the stored timeout: clearing the field used to mean "no timeout".
      oninput: function (e) {
        var r = readTimeout(e.target.value);
        if (r.ok) { s.timeoutMs = r.ms; App.touch(); }
        setText(note, !r.ok ? T('settings.timeoutInvalid', { limit: limit, current: { grouped: s.timeoutMs } })
          : r.clamped ? T('settings.timeoutLongest', { limit: limit }) : '');
      },
      onchange: function (e) { e.target.value = s.timeoutMs; } // on leaving the field, show what is in use
    })));
    p.appendChild(note);
    p.appendChild(h('label', { class: 'radio' },
      h('input', { type: 'checkbox', id: 'follow-redirects', checked: s.followRedirects, onchange: function (e) { s.followRedirects = e.target.checked; App.touch(); } }),
      h('span', { text: T('settings.followRedirects') })));
  }

  /* ---------------------------------------------------------- lifecycle */
  function renderHeaders() {
    var p = panels.Headers; clear(p);
    autoBox = h('div', { class: 'auto-box' });
    headersKV = createKV(App.req.headers, { onChange: function () { App.touch(); } });
    p.appendChild(headersKV.el);
    p.appendChild(autoBox);
  }

  /** Re-render every editor from App.req (after cURL import etc.). */
  function refreshAll() {
    var r = App.req;
    methodSel.value = r.method;
    methodSel.className = 'method m-' + r.method;
    urlInput.value = r.url;
    paramsKV.setRows(r.params);
    renderHeaders(); renderBody(); renderAuth(); renderSettings();
    extractKV.setRows(r.extract);
    refreshBadges(); refreshAutoHeaders(); refreshUrlTooltip();
  }

  function init() {
    buildTabs();
    GqlUI.init();
    urlInput = document.getElementById('url-input');
    methodSel = document.getElementById('method-select');
    METHODS.forEach(function (m) { methodSel.appendChild(h('option', { value: m, text: m, class: 'm-' + m })); });
    methodSel.addEventListener('change', function () {
      var hadNote = bodyNotSent(App.req);
      App.req.method = methodSel.value;
      methodSel.className = 'method m-' + methodSel.value;
      if (bodyDetail && hadNote !== bodyNotSent(App.req)) renderBodyDetail(); // the "sent without a body" note comes and goes with the method
      App.touch();
    });
    urlInput.addEventListener('input', onUrlInput);
    paramsKV = createKV(App.req.params, { onChange: onParamsChange });
    panels.Params.appendChild(paramsKV.el);
    extractKV = createExtractTable(App.req.extract, { onChange: function () { App.touch(); } });
    panels.Vars.appendChild(h('div', { class: 'muted vx-help', text: T('extract.help') }));
    panels.Vars.appendChild(extractKV.el);
    App.onTouch(function () { refreshBadges(); refreshAutoHeaders(); refreshUrlTooltip(); });
    if (window.api.appInfo) window.api.appInfo().then(function (s) { // the version, for the User-Agent row
      if (s && typeof s.version === 'string' && s.version !== appVersion) { appVersion = s.version; refreshAutoHeaders(); }
    }, function () { /* no version: the row shows the name alone */ });
    refreshAll();
    var saved = Store.get('reqTab', 'Params');
    selectTab(TABS.indexOf(saved) >= 0 ? saved : 'Params');
  }

  return { init: init, refreshAll: refreshAll, refreshUrlTooltip: refreshUrlTooltip, selectTab: selectTab };
})();
