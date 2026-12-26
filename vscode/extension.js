/* global require, module, __dirname, process, setTimeout, clearTimeout */
/*
 * Jawab for VS Code (AgDR-0004, AgDR-0005).
 *  - "Jawab: Open" shows the desktop app's own interface (index.html + ui/ + lib/) in an editor panel, themed from VS Code.
 *  - The Jawab view in the activity bar lists the saved collections; clicking a request opens it in that panel.
 *  - With the jawab.mcp.enabled setting on, Jawab's MCP server is offered to VS Code's chat agent (AgDR-0006).
 * This file is the privileged end of the interface's bridge (lib/host.js does the work) and the tree's data provider.
 */
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildWebviewHtml } = require('./webview-html');
const { toTree, countRequests } = require('./tree-model');
const { mcpServerSpec } = require('./mcp-definition');

/** The folder holding index.html, lib/ and ui/: `app/` inside a packaged extension, the repo root when run from source. */
function appRoot() {
  const staged = path.join(__dirname, 'app');
  return fs.existsSync(path.join(staged, 'index.html')) ? staged : path.join(__dirname, '..');
}

let panel = null;
let host = null;
let viewReady = false;  // the interface in the panel has started and takes open-request and open-lesson messages
let pendingOpen = null; // the message asking for a request or the lesson, sent once the panel is ready
const probeListeners = []; // tests only

function firstPath(uris) { return uris && uris.length ? uris[0].fsPath : null; }
/** The app's version, from the package.json shipped beside the app's files; shown in the interface's top bar. */
function appVersion(root) {
  try { return String(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || ''); } catch { return ''; }
}

function openPanel(context, root, dataDir) {
  if (panel) { panel.reveal(); return panel; }
  const { createHost } = require(path.join(root, 'lib', 'host.js'));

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
    openExternal: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
    version: appVersion(root),
  });
  host.startWatcher();

  view.onDidReceiveMessage((m) => {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'probe') { probeListeners.forEach((cb) => cb(m.payload)); return; }
    if (m.t === 'ready') {
      viewReady = true;
      if (pendingOpen) { view.postMessage(pendingOpen); pendingOpen = null; }
      return;
    }
    if (m.t !== 'call' || typeof m.id !== 'number' || typeof m.method !== 'string' || !host) return;
    host.call(m.method, m.arg).then(
      (value) => { if (panel) view.postMessage({ t: 'result', id: m.id, ok: true, value }); },
      (err) => { if (panel) view.postMessage({ t: 'result', id: m.id, ok: false, error: String((err && err.message) || err) }); },
    );
  }, null, context.subscriptions);

  panel.onDidDispose(() => {
    panel = null;
    viewReady = false;
    pendingOpen = null;
    if (host) { host.dispose(); host = null; }
  }, null, context.subscriptions);

  const uri = (...parts) => view.asWebviewUri(vscode.Uri.file(path.join(...parts))).toString();
  const probe = process.env.JAWAB_TEST_PROBE; // set only by scripts/vscode-test.js
  view.html = buildWebviewHtml(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), {
    baseUri: uri(root),
    bridgeUri: uri(__dirname, 'bridge.js'),
    cspSource: view.cspSource,
    extraStyles: [uri(__dirname, 'theme.css')],
    extraScripts: probe && fs.existsSync(path.join(__dirname, 'test', 'probe.js')) ? [uri(__dirname, 'test', 'probe.js') + '?port=' + encodeURIComponent(probe)] : [],
  });
  return panel;
}

/** Send the panel something to open, opening the panel first if needed. */
function openInPanel(context, root, dataDir, message) {
  openPanel(context, root, dataDir);
  if (viewReady) panel.webview.postMessage(message);
  else pendingOpen = message; // sent when the interface reports it has started
}

/** The Collections view: collections, folders and requests from collections.json. Read-only; edits happen in the panel. */
class CollectionsProvider {
  constructor(readDoc) {
    this.readDoc = readDoc;
    this.roots = null;
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
  }
  refresh() { this.roots = null; this.emitter.fire(); }
  async load() {
    if (!this.roots) {
      try { this.roots = toTree(await this.readDoc()); } catch { this.roots = []; } // unreadable file: show nothing rather than fail the view
    }
    return this.roots;
  }
  async getChildren(node) { return node ? node.children : this.load(); }
  getTreeItem(node) {
    if (node.kind === 'request') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
      item.id = node.id;
      item.description = node.method;
      item.tooltip = node.method + ' ' + node.url;
      item.iconPath = new vscode.ThemeIcon('arrow-swap');
      item.contextValue = 'jawabRequest';
      item.command = { command: 'jawab.openRequest', title: 'Open in Jawab', arguments: [node.id] };
      return item;
    }
    const item = new vscode.TreeItem(node.label, node.kind === 'collection' ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    item.id = node.id;
    const n = countRequests(node);
    item.description = n === 1 ? '1 request' : n + ' requests';
    item.iconPath = new vscode.ThemeIcon(node.kind === 'collection' ? 'library' : 'folder');
    item.contextValue = node.kind === 'collection' ? 'jawabCollection' : 'jawabFolder';
    return item;
  }
}

function activate(context) {
  const root = appRoot();
  // Same data folder as the desktop app and the MCP server, so all three show the same collections.
  const { resolvePaths } = require(path.join(root, 'mcp', 'config.js'));
  const { createStore } = require(path.join(root, 'lib', 'store.js'));
  const { watchDir } = require(path.join(root, 'lib', 'watchdir.js'));
  const dataDir = resolvePaths(process.env).dataDir;
  const store = createStore(dataDir);

  const provider = new CollectionsProvider(() => store.read('collections', { quarantine: false })); // a view only reads: it never moves the file aside
  context.subscriptions.push(vscode.window.registerTreeDataProvider('jawab.collections', provider));

  // Refresh the tree when collections.json changes, whoever wrote it (the panel, the desktop app, the MCP server).
  let timer = null;
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch { /* created by the first save; the watch below waits for it */ }
  // Survives the folder being deleted and created again (issue 84); null means it may have changed.
  const watcher = watchDir(dataDir, (filename) => {
    if (filename !== null && filename !== 'collections.json') return;
    clearTimeout(timer);
    timer = setTimeout(() => provider.refresh(), 200);
  });
  context.subscriptions.push({ dispose: () => { clearTimeout(timer); watcher.close(); } });

  context.subscriptions.push(
    vscode.commands.registerCommand('jawab.open', () => { openPanel(context, root, dataDir); }),
    vscode.commands.registerCommand('jawab.openRequest', (id) => { if (typeof id === 'string' && id) openInPanel(context, root, dataDir, { t: 'open-request', id }); }),
    // The empty Jawab view names a language; the Command Palette names none, and the interface keeps the one in use.
    vscode.commands.registerCommand('jawab.openLesson', (lang) => { openInPanel(context, root, dataDir, { t: 'open-lesson', lang: lang === 'ar' || lang === 'en' ? lang : null }); }),
    vscode.commands.registerCommand('jawab.refreshCollections', () => { provider.refresh(); }),
    vscode.commands.registerCommand('jawab.sendFeedback', () => {
      const { FEEDBACK_URL } = require(path.join(root, 'lib', 'host.js'));
      return vscode.env.openExternal(vscode.Uri.parse(FEEDBACK_URL));
    }),
    { dispose: () => { if (panel) panel.dispose(); } },
  );
  // --- MCP server (off unless the user turned the setting on; the setting cannot be set by a workspace)
  const mcpEnabled = () => vscode.workspace.getConfiguration('jawab').get('mcp.enabled') === true;
  const mcpSpec = () => mcpServerSpec({ enabled: mcpEnabled(), execPath: process.execPath, root, env: process.env });
  const mcpChanged = new vscode.EventEmitter();
  context.subscriptions.push(mcpChanged);
  if (vscode.lm && typeof vscode.lm.registerMcpServerDefinitionProvider === 'function') {
    context.subscriptions.push(vscode.lm.registerMcpServerDefinitionProvider('jawab.mcp', {
      onDidChangeMcpServerDefinitions: mcpChanged.event,
      provideMcpServerDefinitions: () => {
        const s = mcpSpec();
        return s ? [new vscode.McpStdioServerDefinition(s.label, s.command, s.args, s.env, s.version)] : [];
      },
    }));
  }
  const openMcpConfig = async () => {
    const { configPath } = resolvePaths(process.env);
    const { loadConfig } = require(path.join(root, 'mcp', 'config.js'));
    try { loadConfig(configPath); } catch { /* a file that exists but is invalid is still worth opening, to fix it */ }
    if (!fs.existsSync(configPath)) { vscode.window.showErrorMessage('Jawab could not create its MCP settings file.'); return; }
    await vscode.window.showTextDocument(vscode.Uri.file(configPath));
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('jawab.openMcpConfig', openMcpConfig),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('jawab.mcp.enabled')) return;
      mcpChanged.fire();
      if (!mcpEnabled()) return;
      if (!mcpSpec()) { vscode.window.showWarningMessage('Jawab\'s MCP server files are missing from this install, so it cannot be offered to chat agents.'); return; }
      vscode.window.showInformationMessage('Jawab\'s MCP server is now available to chat agents in VS Code. It only sends requests to hosts in its allow-list.', 'Open allow-list')
        .then((pick) => { if (pick) openMcpConfig(); });
    }),
  );

  return { __test: { mcpSpec, onProbe: (cb) => { probeListeners.push(cb); }, tree: () => { provider.roots = null; return provider.load(); } } };
}

function deactivate() { /* the panel, its host and the watcher are disposed through context.subscriptions */ }

module.exports = { activate, deactivate };
