/* global window, document, App, Editor, Data, URL, setTimeout */
/*
 * Test only (never packaged): loaded into the webview by scripts/vscode-test.js. Drives the real interface once,
 * through the real bridge, and reports what happened to the test in the extension host.
 */
(function () {
  'use strict';
  var port = new URL(document.currentScript.src).searchParams.get('port');
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var waitFor = async function (fn, ms) { for (var i = 0; i < (ms || 10000) / 50; i++) { if (fn()) return true; await sleep(50); } return false; };
  var text = function (id) { var el = document.getElementById(id); return el ? el.textContent : null; };
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message)); });
  window.addEventListener('securitypolicyviolation', function (e) { errors.push('CSP blocked ' + e.violatedDirective + ' ' + e.blockedURI); });

  (async function () {
    var out = { ready: false, status: null, history: null, flushed: false, styled: false, errors: errors };
    try {
      out.ready = await waitFor(function () { return typeof App !== 'undefined' && App.ready === true; }, 15000);
      if (!out.ready) throw new Error('the interface did not finish starting');
      out.styled = window.getComputedStyle(document.getElementById('topbar')).display !== 'block'; // styles.css applied (the bar is a flex row)
      Editor.load({ method: 'GET', url: 'http://127.0.0.1:' + port + '/echo?from=vscode' }, null);
      document.getElementById('send-btn').click();
      await waitFor(function () { return /\d{3}/.test(text('resp-status') || ''); }, 15000);
      out.status = text('resp-status');
      out.history = App.history.length;
      await Data.flush();
      out.flushed = true;
    } catch (e) {
      errors.push(String((e && e.message) || e));
    }
    window.__jawabReport(out);
  })();
})();
