/* global window, document, App, Data, Event, setTimeout */
/*
 * Test only (never packaged): loaded into the webview by scripts/vscode-test.js. Drives the real interface once,
 * (a saved request opened from the Collections view, then sent) and then step 1 of the lesson, through the real bridge, and reports what happened to the test
 * in the extension host.
 */
(function () {
  'use strict';
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var waitFor = async function (fn, ms) { for (var i = 0; i < (ms || 10000) / 50; i++) { if (fn()) return true; await sleep(50); } return false; };
  var text = function (id) { var el = document.getElementById(id); return el ? el.textContent : null; };
  var errors = [];
  var arabic = /-ar$/.test(document.currentScript.src); // scripts/vscode-test.js --arabic

  // Contrast of some always-visible text against what is actually behind it, so a theme mapping that leaves light text on a
  // light background (or the reverse) fails the test instead of waiting for someone to look.
  function rgba(s) { var m = /rgba?\(([^)]+)\)/.exec(s); if (!m) return null; var p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
  function lum(c) { var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }
  function backdrop(el) { for (var e = el; e; e = e.parentElement) { var c = rgba(window.getComputedStyle(e).backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255, a: 1 }; }
  function contrastOf(sel) {
    var el = document.querySelector(sel);
    if (!el) return null;
    var fg = rgba(window.getComputedStyle(el).color), bg = backdrop(el);
    var a = lum(fg), b = lum(bg);
    return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
  }
  window.addEventListener('error', function (e) { errors.push(String(e.message)); });
  window.addEventListener('securitypolicyviolation', function (e) { errors.push('CSP blocked ' + e.violatedDirective + ' ' + e.blockedURI); });

  (async function () {
    var out = { ready: false, opened: false, themed: false, status: null, history: null, flushed: false, styled: false, errors: errors };
    try {
      out.ready = await waitFor(function () { return typeof App !== 'undefined' && App.ready === true; }, 15000);
      if (!out.ready) throw new Error('the interface did not finish starting');
      // The extension asked for the lesson, in the other language than this run's, before the panel was open.
      var asked = arabic ? 'en' : 'ar';
      await waitFor(function () { return document.documentElement.lang === asked && document.getElementById('sb-learn').offsetParent !== null; }, 10000);
      window.__jawabReport({ lesson: { asked: asked, lang: document.documentElement.lang, shown: document.getElementById('sb-learn').offsetParent !== null } });
      // The first language follows VS Code's, so it is chosen here. The call that names it must be accepted.
      // Arabic is chosen in the menu, as a person would choose it.
      var chosen = arabic ? 'ar' : 'en';
      if (arabic) {
        var menu = document.getElementById('lang-select');
        menu.value = 'ar';
        menu.dispatchEvent(new Event('change', { bubbles: true }));
      } else App.setLang('en');
      await window.api.setLanguage(chosen);
      out.dir = document.documentElement.dir;
      out.sendLabel = text('send-btn');
      out.styled = window.getComputedStyle(document.getElementById('topbar')).display !== 'block'; // styles.css applied (the bar is a flex row)
      // The suite opens a saved request through the Collections view's command; wait for it to land in the editor.
      out.opened = await waitFor(function () { return (document.getElementById('url-input').value || '').indexOf('/users?page=1') >= 0; }, 15000);
      if (!out.opened) throw new Error('the saved request did not open in the editor: ' + document.getElementById('url-input').value);
      var probeEl = document.createElement('div');
      probeEl.style.background = 'var(--vscode-editor-background)';
      document.body.appendChild(probeEl);
      out.themed = window.getComputedStyle(document.body).backgroundColor === window.getComputedStyle(probeEl).backgroundColor && window.getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() !== '#1e1f22';
      probeEl.remove();
      out.light = document.body.classList.contains('vscode-light');
      out.contrast = {};
      ['#topbar .brand', '#lang-select', '.env-label', '#import-curl', '#send-btn', '#url-input', '#method-select', '.tree-row .tree-name', '.tree-method'].forEach(function (sel) { out.contrast[sel] = contrastOf(sel); });
      out.contrast['#app-version'] = contrastOf('#app-version');
      out.version = text('app-version');
      out.updateBarHidden = document.getElementById('update-bar').hidden; // VS Code updates the extension: the app's own update bar never shows here
      document.getElementById('send-btn').click();
      await waitFor(function () { return /\d{3}/.test(text('resp-status') || ''); }, 15000);
      out.status = text('resp-status');
      out.history = App.history.length;
      // The lesson. The saved request gets an unsaved edit first, so the Replace prompt is met before step 1 takes the editor.
      var byId = function (id) { return document.getElementById(id); };
      var url = byId('url-input');
      url.value += '&draft=1';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      byId('sb-tab-learn').click();
      byId('learn-step-send').click();
      if (!(await waitFor(function () { return byId('replace-btn'); }, 15000))) throw new Error('the lesson did not ask before replacing the edited request');
      out.contrast['#editor-prompt span'] = contrastOf('#editor-prompt span');
      out.contrast['#replace-cancel'] = contrastOf('#replace-cancel');
      out.learn = { kept: false, card: false, named: false, ticked: false, history: null };
      byId('replace-cancel').click(); // Cancel first: the address stays
      out.learn.kept = !byId('replace-btn') && /&draft=1$/.test(url.value);
      byId('learn-step-send').click();
      if (!(await waitFor(function () { return byId('replace-btn'); }, 10000))) throw new Error('the lesson did not ask again after Cancel');
      byId('replace-btn').click();
      out.learn.card = await waitFor(function () { return byId('learn-card').offsetParent !== null && /\/books$/.test(url.value); }, 10000);
      out.learn.named = text('learn-card-text').indexOf(text('send-btn')) >= 0; // the sentence names the button by the words it shows
      out.contrast['#learn-card-text'] = contrastOf('#learn-card-text'); // before Send: the finished step no longer shows the task
      out.contrast['.learn-step'] = contrastOf('.learn-step');
      var type = function (value) { url.value = value; url.dispatchEvent(new Event('input', { bubbles: true })); };
      var right = url.value;
      type(right + '/nothing'); // a wrong request on the practice server, to see the hint
      byId('send-btn').click();
      await waitFor(function () { return byId('learn-card-result').textContent && !byId('send-btn').classList.contains('danger'); }, 15000);
      out.contrast['#learn-card-result.warn-text'] = contrastOf('#learn-card-result.warn-text');
      type(right);
      byId('send-btn').click();
      out.learn.ticked = await waitFor(function () { return byId('learn-step-send').classList.contains('done'); }, 15000);
      out.contrast['#learn-card-result'] = contrastOf('#learn-card-result'); // the success colour
      out.learn.history = App.history.length;
      out.endDir = document.documentElement.dir;
      await Data.flush();
      out.flushed = true;
    } catch (e) {
      errors.push(String((e && e.message) || e));
    }
    window.__jawabReport(out);
  })();
})();
