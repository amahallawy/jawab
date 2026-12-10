'use strict';
// vscode/webview-html.js: the app's index.html turned into the page a VS Code webview loads.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { buildWebviewHtml } = require('../vscode/webview-html');

const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const opts = { baseUri: 'https://file+.vscode-resource.vscode-cdn.net/c%3A/ext/app', bridgeUri: 'https://file+.vscode-resource.vscode-cdn.net/c%3A/ext/bridge.js', cspSource: 'https://*.vscode-cdn.net' };

test('the real index.html gets a webview policy, a base and the bridge before every app script', () => {
  const html = buildWebviewHtml(indexHtml, opts);
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src https:\/\/\*\.vscode-cdn\.net(;|$)/);
  assert.ok(!/script-src[^;]*unsafe/.test(csp), 'scripts are never inline or eval');
  assert.ok(!/'self'/.test(csp), "the app's own policy is replaced, not kept");
  assert.strictEqual((html.match(/Content-Security-Policy/g) || []).length, 1);
  assert.ok(html.includes('<base href="' + opts.baseUri + '/">'));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(scripts[0], opts.bridgeUri, 'the bridge is the first script');
  assert.strictEqual(scripts.length, (indexHtml.match(/<script\b/g) || []).length + 1);
  assert.ok(scripts.includes('ui/app.js') && scripts.includes('lib/vars.js'), "the app's own scripts stay relative to the base");
});

test("theme stylesheets load after the app's own stylesheet", () => {
  const html = buildWebviewHtml(indexHtml, Object.assign({}, opts, { extraStyles: ['https://x/theme.css'] }));
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(sheets, ['styles.css', 'https://x/theme.css']);
  assert.ok(html.indexOf('https://x/theme.css') < html.indexOf('</head>'));
});

test('test scripts go last, attribute values are escaped, and a page without a policy is refused', () => {
  const html = buildWebviewHtml(indexHtml, Object.assign({}, opts, { extraScripts: ['https://x/probe.js?port=1&a="b"'] }));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(scripts[scripts.length - 1], 'https://x/probe.js?port=1&amp;a=&quot;b&quot;');
  assert.throws(() => buildWebviewHtml('<html><script src="a.js"></script></html>', opts), /Content-Security-Policy/);
  assert.throws(() => buildWebviewHtml(indexHtml.replace(/<script\b[\s\S]*?<\/script>/g, ''), opts), /no script tag/);
});
