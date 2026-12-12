/* The version text in the top bar, and the bar under it that offers an update (installed desktop app only). */
(function () {
  var bar;
  var dismissed = null; // the state the user answered "Later" to; that same state is not shown again

  function key(s) { return s.status + ':' + (s.latest || ''); }
  function btn(label, primary, onClick) { return h('button', { class: 'btn' + (primary ? ' primary' : ''), text: label, onclick: onClick }); }
  function later(s) { return btn('Later', false, function () { dismissed = key(s); bar.hidden = true; }); }

  function show(isError, text) {
    clear(bar);
    bar.className = isError ? 'error' : '';
    bar.appendChild(h('span', { class: 'update-text', text: text }));
    for (var i = 2; i < arguments.length; i++) bar.appendChild(arguments[i]);
    bar.hidden = false;
  }

  function call(name) {
    window.api[name]().then(function (r) {
      if (r && r.status) render(r, false);
      else if (r && r.installing === false) toast('There is no downloaded update to install', 'error');
    }, function (e) { toast('Update failed: ' + ((e && e.message) || e), 'error'); });
  }

  /** @param {object} s  the state from lib/updates.js  @param {boolean} pushed  it arrived as a change, not as the answer to a call */
  function render(s, pushed) {
    if (!s || typeof s !== 'object') return;
    document.getElementById('app-version').textContent = s.version ? 'v' + s.version : '';
    if (!s.canUpdate) { bar.hidden = true; return; }
    if (pushed && s.manual) dismissed = null; // the user asked: show the answer even after an earlier "Later"
    if (dismissed === key(s)) { bar.hidden = true; return; }
    var v = s.latest || '';
    if (s.status === 'available') {
      show(false, 'Version ' + v + ' is available.', btn('Update', true, function () { call('updateDownload'); }), later(s));
    } else if (s.status === 'downloading') {
      show(false, 'Downloading version ' + v + '… ' + (s.percent || 0) + '%');
    } else if (s.status === 'ready') {
      show(false, 'Version ' + v + ' is downloaded. Restart Jawab to finish; it also installs when you close the app.', btn('Restart now', true, function () { call('updateInstall'); }), later(s));
    } else if (s.status === 'error' && s.latest) {
      show(true, 'The update could not be downloaded: ' + (s.error || 'unknown error'), btn('Try again', false, function () { call('updateCheck'); }), later(s));
    } else {
      bar.hidden = true;
      if (pushed && s.manual && s.status === 'none') toast('Jawab is up to date');
      else if (pushed && s.manual && s.status === 'error') toast('Could not check for updates: ' + (s.error || 'unknown error'), 'error');
    }
  }

  function init() {
    bar = document.getElementById('update-bar');
    if (!window.api.appInfo) return;
    if (window.api.onUpdateState) window.api.onUpdateState(function (s) { render(s, true); });
    window.api.appInfo().then(function (s) { render(s, false); }, function () { /* no version to show */ });
  }

  window.UpdateUI = { init: init };
})();
