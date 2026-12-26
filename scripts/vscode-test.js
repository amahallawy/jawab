/* global require, process, __dirname, console, setTimeout, clearTimeout, setInterval, clearInterval */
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
 *   npm run test:vscode -- --arabic  with Arabic chosen in the panel (combines with --light and --staged)
 *   (set VSCODE_EXE to point at Code.exe if it is not in the default location)
 */
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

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

/**
 * Wait for the suite's result file (the request has come back and the panel shows it), then save a picture of the
 * test window to `dest`. Resolves to an error message, or to null when the picture was saved.
 */
function takeScreenshot(resultFile, dest) {
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = setInterval(() => {
      if (!fs.existsSync(resultFile)) {
        if (Date.now() - started > 120000) { clearInterval(poll); resolve('no result within 120 s'); }
        return;
      }
      clearInterval(poll);
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      // Let the panel finish painting, then ask Electron's window capture for the Extension Development Host window.
      setTimeout(() => {
        execFile(require('electron'), [path.join(__dirname, 'capture-window.js'), 'Extension Development Host', path.resolve(dest)], { env, timeout: 30000 },
          (err, stdout, stderr) => resolve(err ? String(stderr || err.message).trim() : null));
      }, 2500);
    }, 250);
  });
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
  fs.writeFileSync(path.join(dataDir, 'collections.json'), JSON.stringify({ collections: [{ id: 'c_seed', name: 'Demo API', items: [
    { type: 'folder', id: 'f_seed', name: 'Users', items: [
      { type: 'request', id: 'r_seed', name: 'List users', request: { method: 'GET', url: 'http://127.0.0.1:' + port + '/users?page=1', params: [], headers: [], body: { mode: 'none' } } },
    ] },
  ] }] }));

  // --light: run under a light theme, to check the panel's colours follow it.
  const light = process.argv.includes('--light');
  fs.mkdirSync(path.join(tmp, 'profile', 'User'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'profile', 'User', 'settings.json'), JSON.stringify({ 'workbench.colorTheme': light ? 'Default Light Modern' : 'Default Dark Modern', 'window.autoDetectColorScheme': false, 'jawab.mcp.enabled': true,
    // Keep VS Code's own Chat side bar closed, so the Jawab tab has the window's width.
    'workbench.secondarySideBar.defaultVisibility': 'hidden', 'chat.commandCenter.enabled': false }));

  // --screenshot=<file>: save a picture of the VS Code window once the request has come back (the listing's screenshot).
  const screenshot = (process.argv.find((a) => a.startsWith('--screenshot=')) || '').slice('--screenshot='.length);
  // --arabic: the probe chooses Arabic before it does anything else. It learns that from its own address.
  const arabic = process.argv.includes('--arabic');
  const env = { ...process.env, JAWAB_TEST_PROBE: port + (arabic ? '-ar' : ''), JAWAB_TEST_LESSON: arabic ? 'en' : 'ar', JAWAB_TEST_OUT: outFile, APITESTER_DATA_DIR: dataDir, APITESTER_MCP_CONFIG: path.join(tmp, 'mcp-config.json') };
  if (screenshot) env.JAWAB_TEST_HOLD = '12000';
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
  const shot = screenshot ? takeScreenshot(outFile, screenshot) : null;
  const exit = await new Promise((r) => child.on('exit', r));
  clearTimeout(killer);
  server.close();

  const problems = [];
  const shotError = shot && await shot;
  if (shotError) problems.push('the screenshot was not taken: ' + shotError);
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
    if (!(t.length === 1 && t[0].label === 'Demo API' && t[0].children[0].label === 'Users' && t[0].children[0].children[0].method === 'GET')) problems.push('the Collections view did not list the seeded collection: ' + JSON.stringify(t));
    const l = result.lesson || {};
    if (!l.shown || !l.asked || l.lang !== l.asked) problems.push('the lesson command did not open the lesson in the language it names: ' + JSON.stringify(l));
    if (!r.ready) problems.push('the interface did not start');
    const way = arabic ? 'rtl' : 'ltr';
    if (r.dir !== way || r.endDir !== way) problems.push('expected the panel ' + way + ' from start to end, got ' + r.dir + ' and ' + r.endDir);
    if (/[\u0600-\u06FF]/.test(r.sendLabel || '') !== arabic) problems.push('the Send button is not in the chosen language: ' + r.sendLabel);
    if (!r.opened) problems.push('the request picked in the Collections view did not open in the panel');
    if (!r.themed) problems.push('the panel did not take its background from the VS Code theme');
    if (r.light !== light) problems.push('expected a ' + (light ? 'light' : 'dark') + ' theme in the panel');
    const low = Object.entries(r.contrast || {}).filter(([, v]) => v !== null && v < 3);
    if (low.length) problems.push('low contrast under this theme: ' + low.map(([k, v]) => k + ' ' + v + ':1').join(', '));
    if (!r.styled) problems.push('styles.css was not applied');
    if (r.version !== 'v' + version) problems.push('the top bar shows "' + r.version + '", expected v' + version);
    if (r.updateBarHidden !== true) problems.push('the desktop app\'s update bar is showing in the panel');
    if (!/200/.test(r.status || '')) problems.push('the request did not come back 200: ' + r.status);
    if (r.history !== 1) problems.push('expected 1 history entry in the interface, got ' + r.history);
    const learn = r.learn || {};
    if (!learn.card) problems.push('the lesson card did not open on step 1');
    if (!learn.named) problems.push('the lesson does not name the Send button by its words: ' + r.sendLabel);
    if (!learn.ticked) problems.push('lesson step 1 was not ticked after Send');
    if (!learn.kept) problems.push('Cancel on the Replace prompt did not keep the address');
    if (learn.history !== 3) problems.push('expected two history entries for the lesson (a wrong send and the right one), got ' + learn.history);
    const faint = ['#editor-prompt span', '#replace-cancel', '#learn-card-text', '.learn-step', '#learn-card-result.warn-text', '#learn-card-result'].filter((k) => !(r.contrast && r.contrast[k] >= 4.5));
    if (faint.length) problems.push('lesson text under 4.5:1: ' + faint.map((k) => k + ' ' + (r.contrast || {})[k]).join(', '));
    if (r.errors && r.errors.length) problems.push('errors in the panel: ' + r.errors.join(' | '));
    if (hits < 1) problems.push('the local server saw no request');
    let saved = '';
    try { saved = fs.readFileSync(path.join(dataDir, 'history.json'), 'utf8'); } catch { /* reported below */ }
    if (!saved.includes('page=1')) problems.push('history.json in the data folder does not hold the request');
    if (!saved.includes('/books')) problems.push('history.json in the data folder does not hold the lesson\'s request');
  }
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* VS Code may still hold files; the folder is in the temp directory */ }

  if (problems.length) { console.log('VSCODE TEST FAIL\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log('  language: ' + (arabic ? 'Arabic, right to left' : 'English'));
  console.log('  theme: ' + (light ? 'light' : 'dark') + '; contrast ' + Object.entries(r.contrast || {}).filter(([, v]) => v !== null).map(([k, v]) => k + ' ' + v).join(', '));
  console.log('  mcp: ' + m.serverInfo.name + ' ' + m.serverInfo.version + ' started with ' + path.basename(m.spec.command) + ', ' + m.tools.length + ' tools');
  console.log('  tree: lists the seeded collection > folder > request');
  console.log('  lesson command: opened the panel on the lesson, in ' + result.lesson.lang);
  console.log('  panel: started, themed, request opened from the tree, GET -> "' + r.status + '", 1 history entry written to the data folder, no errors');
  console.log('  learn: asked before replacing the edited request, Cancel kept it ' + r.learn.kept + ', card ' + r.learn.card + ', step 1 ticked ' + r.learn.ticked + ', ' + r.learn.history + ' history entries');
  console.log('VSCODE TEST OK');
}

main().catch((e) => { console.error(e); process.exit(1); });
