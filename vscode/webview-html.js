/* global module -- loaded with require() by extension.js and by the tests */
/*
 * Turns the app's index.html into the page a VS Code webview loads. Kept free of the vscode module so it can be
 * tested with plain Node.
 */
'use strict';

function attr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

/**
 * @param {string} indexHtml  the app's index.html
 * @param {object} o
 * @param {string} o.baseUri    webview URI of the folder that holds index.html (relative lib/, ui/ and styles.css resolve against it)
 * @param {string} o.bridgeUri  webview URI of bridge.js, which defines window.api
 * @param {string} o.cspSource  webview.cspSource
 * @param {string[]} [o.extraStyles]   webview URIs of stylesheets to load after the app's own (the VS Code theme mapping)
 * @param {string[]} [o.extraScripts]  webview URIs of scripts to run after the app's own (tests only)
 */
function buildWebviewHtml(indexHtml, o) {
  const csp = [
    "default-src 'none'",
    'script-src ' + o.cspSource,
    'style-src ' + o.cspSource + " 'unsafe-inline'",
    'img-src ' + o.cspSource + ' data:',
    'font-src ' + o.cspSource,
    'frame-src ' + o.cspSource + ' data: blob:',
  ].join('; ');

  const cspMeta = /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i;
  if (!cspMeta.test(indexHtml)) throw new Error('index.html has no Content-Security-Policy meta tag to replace');
  if (!/<script\b/i.test(indexHtml)) throw new Error('index.html has no script tag');

  const base = o.baseUri.replace(/\/?$/, '/');
  let html = indexHtml.replace(cspMeta, '<meta http-equiv="Content-Security-Policy" content="' + attr(csp) + '">\n  <base href="' + attr(base) + '">');
  // The bridge must exist before the app's scripts run: they call window.api while starting up.
  html = html.replace(/<script\b/i, '<script src="' + attr(o.bridgeUri) + '"></script>\n  <script');
  const styles = (o.extraStyles || []).map((u) => '  <link rel="stylesheet" href="' + attr(u) + '">\n').join('');
  if (styles) html = html.replace(/<\/head>/i, styles + '</head>');
  const extra = (o.extraScripts || []).map((u) => '  <script src="' + attr(u) + '"></script>\n').join('');
  if (extra) html = html.replace(/<\/body>/i, extra + '</body>');
  return html;
}

module.exports = { buildWebviewHtml };
