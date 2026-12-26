/* global window, acquireVsCodeApi */
/*
 * Runs inside the webview, before the app's own scripts. Defines window.api, the same calls the desktop app's
 * preload.js exposes (plus onOpenRequest and onOpenLesson, which only this host uses), carried over webview messages to the extension (vscode/extension.js -> lib/host.js).
 */
(function () {
  'use strict';
  var vs = acquireVsCodeApi();
  var seq = 0;
  var pending = new Map(); // id -> { resolve, reject }
  var storeListeners = [];
  var openListener = null;
  var lessonListener = null; // set before the app says it is ready, so nothing arrives earlier
  var openQueue = []; // open-request messages that arrived before the app was ready to take them

  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.t === 'result') {
      var p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.value); else p.reject(new Error(typeof m.error === 'string' ? m.error : 'Request failed'));
    } else if (m.t === 'store-changed' && typeof m.name === 'string') {
      storeListeners.forEach(function (cb) { cb(m.name); });
    } else if (m.t === 'open-request' && typeof m.id === 'string') {
      if (openListener) openListener(m.id); else openQueue.push(m.id);
    } else if (m.t === 'open-lesson') {
      if (lessonListener) lessonListener(m.lang === 'ar' || m.lang === 'en' ? m.lang : null);
    }
  });

  function call(method, arg) {
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending.set(id, { resolve: resolve, reject: reject });
      vs.postMessage({ t: 'call', id: id, method: method, arg: arg });
    });
  }

  window.api = {
    sendRequest: function (requestId, spec) { return call('sendRequest', { requestId: requestId, spec: spec }); },
    cancelRequest: function (requestId) { return call('cancelRequest', { requestId: requestId }); },
    pickFile: function () { return call('pickFile'); },
    saveFile: function (opts) { return call('saveFile', opts); },
    openTextFile: function () { return call('openTextFile'); },
    storeRead: function (name) { return call('storeRead', name); },
    storeWrite: function (name, data) { return call('storeWrite', { name: name, data: data }); },
    openFeedback: function () { return call('openFeedback'); },
    appInfo: function () { return call('appInfo'); }, // the version only: VS Code updates the extension itself
    practiceStart: function () { return call('practiceStart'); },
    setLanguage: function (lang) { return call('setLanguage', lang); }, // for the desktop menu: the extension has none
    onStoreChanged: function (cb) { storeListeners.push(cb); },
    onOpenLesson: function (cb) { lessonListener = cb; },
    onOpenRequest: function (cb) {
      openListener = cb;
      openQueue.splice(0).forEach(cb);
      vs.postMessage({ t: 'ready' }); // the app is up: the extension may now send what it held back
    },
  };
  // For the in-editor test (vscode/test/probe.js): lets a test script report back. Unused otherwise.
  window.__jawabReport = function (payload) { vs.postMessage({ t: 'probe', payload: payload }); };
})();
