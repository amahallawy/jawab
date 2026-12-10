/* global require, module, __dirname, process */
/*
 * Jawab for VS Code, step 1 (AgDR-0004): the desktop app's interface in an editor panel.
 * The interface is the app's own index.html + ui/ + lib/; this file is the other end of its bridge.
 */
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildWebviewHtml } = require('./webview-html');

/** The folder holding index.html, lib/ and ui/: `app/` inside a packaged extension, the repo root when run from source. */
function appRoot() {
  const staged = path.join(__dirname, 'app');
  return fs.existsSync(path.join(staged, 'index.html')) ? staged : path.join(__dirname, '..');
}

let panel = null;
let host = null;
const probeListeners = []; // tests only

function firstPath(uris) { return uris && uris.length ? uris[0].fsPath : null; }

function openPanel(context) {
  if (panel) { panel.reveal(); return panel; }
  const root = appRoot();
  const { createHost } = require(path.join(root, 'lib', 'host.js'));
  // Same data folder as the desktop app and the MCP server, so all three show the same collections.
  const { resolvePaths } = require(path.join(root, 'mcp', 'config.js'));
  const dataDir = resolvePaths(process.env).dataDir;

  panel = vscode.window.createWebviewPanel('jawab', 'Jawab', vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true, // keep an unsent request and its response when the tab is in the background
    localResourceRoots: [vscode.Uri.file(root), vscode.Uri.file(__dirname)],
  });
  const view = panel.webview;
  const icon = path.join(root, 'assets', 'icons', 'icon-64.png');
  if (fs.existsSync(icon)) panel.iconPath = vscode.Uri.file(icon);

  const startDir = () => {
    const ws = vscode.workspace.workspaceFolders;
    return ws && ws.length ? ws[0].uri.fsPath : os.homedir();
  };
  host = createHost({
    dataDir,
    dialogs: {
      pickFile: async () => firstPath(await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: 'Select file' })),
      openTextFile: async () => firstPath(await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: 'Import', filters: { JSON: ['json'], 'All files': ['*'] } })),
      saveFile: async (name) => {
        const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(startDir(), name)) });
        return uri ? uri.fsPath : null;
      },
    },
    onStoreChanged: (name) => { if (panel) view.postMessage({ t: 'store-changed', name }); },
  });
  host.startWatcher();

  view.onDidReceiveMessage((m) => {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'probe') { probeListeners.forEach((cb) => cb(m.payload)); return; }
    if (m.t !== 'call' || typeof m.id !== 'number' || typeof m.method !== 'string' || !host) return;
    host.call(m.method, m.arg).then(
      (value) => { if (panel) view.postMessage({ t: 'result', id: m.id, ok: true, value }); },
      (err) => { if (panel) view.postMessage({ t: 'result', id: m.id, ok: false, error: String((err && err.message) || err) }); },
    );
  }, null, context.subscriptions);

  panel.onDidDispose(() => {
    panel = null;
    if (host) { host.dispose(); host = null; }
  }, null, context.subscriptions);

  const uri = (...parts) => view.asWebviewUri(vscode.Uri.file(path.join(...parts))).toString();
  const probe = process.env.JAWAB_TEST_PROBE; // set only by scripts/vscode-test.js
  view.html = buildWebviewHtml(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), {
    baseUri: uri(root),
    bridgeUri: uri(__dirname, 'bridge.js'),
    cspSource: view.cspSource,
    extraScripts: probe && fs.existsSync(path.join(__dirname, 'test', 'probe.js')) ? [uri(__dirname, 'test', 'probe.js') + '?port=' + encodeURIComponent(probe)] : [],
  });
  return panel;
}

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand('jawab.open', () => { openPanel(context); }));
  context.subscriptions.push({ dispose: () => { if (panel) panel.dispose(); } });
  return { __test: { onProbe: (cb) => { probeListeners.push(cb); } } };
}

function deactivate() { /* the panel and its host are disposed through context.subscriptions */ }

module.exports = { activate, deactivate };
