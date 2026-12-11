/* global require, process, __dirname, console, setTimeout, clearTimeout */
/*
 * Runs the extension inside a real VS Code and checks the panel end to end: the interface loads under the webview's
 * content security policy, sends a request to a local server through the bridge, and writes history to the data folder;
 * and the MCP server the extension offers to VS Code starts under VS Code's own runtime and lists its tools.
 * Uses the VS Code installed on this machine with a throwaway profile and a throwaway data folder, so neither your
 * editor settings nor your saved Jawab data are touched.
 *
 *   npm run test:vscode              the source folder
 *   npm run test:vscode -- --staged  the packaged files, after npm run vsix
 *   npm run test:vscode -- --light   under a light theme
 *   (set VSCODE_EXE to point at Code.exe if it is not in the default location)
 */
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

function findCode() {
  const candidates = [
    process.env.VSCODE_EXE,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft VS Code', 'Code.exe'),
    '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
    '/usr/share/code/code',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

async function main() {
  const code = findCode();
  if (!code) { console.error('VS Code was not found. Set VSCODE_EXE to the path of Code.exe.'); process.exit(2); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-vscode-test-'));
  const dataDir = path.join(tmp, 'data');
  const outFile = path.join(tmp, 'result.json');
  fs.mkdirSync(dataDir, { recursive: true });

  let hits = 0;
  const server = http.createServer((req, res) => { hits++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ url: req.url })); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  // A saved request for the Collections view to list and open.
  fs.writeFileSync(path.join(dataDir, 'collections.json'), JSON.stringify({ collections: [{ id: 'c_seed', name: 'Seeded', items: [
    { type: 'folder', id: 'f_seed', name: 'Folder', items: [
      { type: 'request', id: 'r_seed', name: 'Saved request', request: { method: 'GET', url: 'http://127.0.0.1:' + port + '/saved?from=tree', params: [], headers: [], body: { mode: 'none' } } },
    ] },
  ] }] }));

  // --light: run under a light theme, to check the panel's colours follow it.
  const light = process.argv.includes('--light');
  fs.mkdirSync(path.join(tmp, 'profile', 'User'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'profile', 'User', 'settings.json'), JSON.stringify({ 'workbench.colorTheme': light ? 'Default Light Modern' : 'Default Dark Modern', 'window.autoDetectColorScheme': false, 'jawab.mcp.enabled': true }));

  const env = { ...process.env, JAWAB_TEST_PROBE: String(port), JAWAB_TEST_OUT: outFile, APITESTER_DATA_DIR: dataDir, APITESTER_MCP_CONFIG: path.join(tmp, 'mcp-config.json') };
  delete env.ELECTRON_RUN_AS_NODE;
  const root = path.join(__dirname, '..');
  // --staged: test the files `npm run vsix` packaged (dist/vscode-ext) instead of the source folder. The probe is copied
  // in for the run; it is not part of the .vsix, which was written before this.
  let extDir = path.join(root, 'vscode');
  if (process.argv.includes('--staged')) {
    extDir = path.join(root, 'dist', 'vscode-ext');
    if (!fs.existsSync(path.join(extDir, 'app', 'index.html'))) { console.error('Run "npm run vsix" first.'); process.exit(2); }
    fs.cpSync(path.join(root, 'vscode', 'test'), path.join(extDir, 'test'), { recursive: true });
  }
  const child = spawn(code, [
    '--extensionDevelopmentPath=' + extDir,
    '--extensionTestsPath=' + path.join(extDir, 'test', 'suite.js'),
    '--user-data-dir=' + path.join(tmp, 'profile'),
    '--extensions-dir=' + path.join(tmp, 'extensions'),
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--new-window',
  ], { env, stdio: 'ignore' });
  const killer = setTimeout(() => { child.kill(); }, 150000);
  const exit = await new Promise((r) => child.on('exit', r));
  clearTimeout(killer);
  server.close();

  const problems = [];
  let result = null;
  try { result = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { problems.push('VS Code exited (code ' + exit + ') without writing a result'); }
  if (result && !result.ok) problems.push(result.error);
  const r = result && result.report;
  const m = result && result.mcp;
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (result && result.ok) {
    if (!m || !m.serverInfo || m.serverInfo.name !== 'api-tester' || m.serverInfo.version !== version) problems.push('the MCP server did not identify itself as api-tester ' + version + ': ' + JSON.stringify(m && m.serverInfo));
    if (!m || !['send_request', 'list_collections'].every((t) => m.tools.includes(t))) problems.push('the MCP server did not list its tools: ' + JSON.stringify(m && m.tools));
    if (m && (path.basename(m.spec.command).toLowerCase() !== path.basename(code).toLowerCase() || !m.spec.envKeys.includes('ELECTRON_RUN_AS_NODE'))) problems.push('the MCP server is not started with VS Code\'s own runtime: ' + JSON.stringify(m.spec));
    if (!fs.existsSync(path.join(tmp, 'mcp-config.json'))) problems.push('the MCP server did not use the config path it was given');
  }
  if (r) {
    const t = result.tree || [];
    if (!(t.length === 1 && t[0].label === 'Seeded' && t[0].children[0].label === 'Folder' && t[0].children[0].children[0].method === 'GET')) problems.push('the Collections view did not list the seeded collection: ' + JSON.stringify(t));
    if (!r.ready) problems.push('the interface did not start');
    if (!r.opened) problems.push('the request picked in the Collections view did not open in the panel');
    if (!r.themed) problems.push('the panel did not take its background from the VS Code theme');
    if (r.light !== light) problems.push('expected a ' + (light ? 'light' : 'dark') + ' theme in the panel');
    const low = Object.entries(r.contrast || {}).filter(([, v]) => v !== null && v < 3);
    if (low.length) problems.push('low contrast under this theme: ' + low.map(([k, v]) => k + ' ' + v + ':1').join(', '));
    if (!r.styled) problems.push('styles.css was not applied');
    if (!/200/.test(r.status || '')) problems.push('the request did not come back 200: ' + r.status);
    if (r.history !== 1) problems.push('expected 1 history entry in the interface, got ' + r.history);
    if (r.errors && r.errors.length) problems.push('errors in the panel: ' + r.errors.join(' | '));
    if (hits < 1) problems.push('the local server saw no request');
    let saved = '';
    try { saved = fs.readFileSync(path.join(dataDir, 'history.json'), 'utf8'); } catch { /* reported below */ }
    if (!saved.includes('from=tree')) problems.push('history.json in the data folder does not hold the request');
  }
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* VS Code may still hold files; the folder is in the temp directory */ }

  if (problems.length) { console.log('VSCODE TEST FAIL\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log('  theme: ' + (light ? 'light' : 'dark') + '; contrast ' + Object.entries(r.contrast || {}).filter(([, v]) => v !== null).map(([k, v]) => k + ' ' + v).join(', '));
  console.log('  mcp: ' + m.serverInfo.name + ' ' + m.serverInfo.version + ' started with ' + path.basename(m.spec.command) + ', ' + m.tools.length + ' tools');
  console.log('  tree: lists the seeded collection > folder > request');
  console.log('  panel: started, themed, request opened from the tree, GET -> "' + r.status + '", 1 history entry written to the data folder, no errors');
  console.log('VSCODE TEST OK');
}

main().catch((e) => { console.error(e); process.exit(1); });
