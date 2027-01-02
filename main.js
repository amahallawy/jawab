'use strict';
/* global Sidebar, Data, Collections, Envs, ReqUI, summarizeNotes, exportDoc, countRequests, Learn, LEARN_TEXT, LESSON, normalizeRequest, requestFingerprint, HistoryUI, I18n, T, setText, setProp, asDetail, h, toast, openModal, Store, Resp -- window globals used by the smoke-test functions below, which run in the renderer */
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, powerMonitor } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const SMOKE = process.argv.includes('--smoke');
let smokeDir = null; // a smoke run's throwaway userData

// A smoke run must end and say what went wrong, never wait on Electron's error window: for an error nothing caught, and
// (below, in load) for a file that cannot be loaded. A normal start is left as it is.
function smokeCrash(what, e) {
  console.log('SMOKE FAIL\n  ' + what + ' in the main process: ' + ((e && e.stack) || e));
  cleanSmokeDir();
  process.exit(3);
}
if (SMOKE) for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, (e) => smokeCrash(event, e));
function load(id) {
  try { return require(id); } catch (e) {
    if (SMOKE) smokeCrash('cannot load ' + id, e);
    throw e;
  }
}
const { createStore } = load('./lib/store');
const { createHost, FEEDBACK_URL } = load('./lib/host');
const { createUpdates, fileSettings } = load('./lib/updates');
const UIText = load('./ui/text.js');

const SCREENSHOT = (process.argv.find((a) => a.startsWith('--screenshot=')) || '').slice('--screenshot='.length);

let mainWindow = null;
let host = null; // the bridge the interface talks to (lib/host.js): requests, data files, dialogs
let dataDir = null;
let updates = null; // the version and the in-app update (lib/updates.js)
let smokeInstalled = false; // a smoke run's stand-in for "the installer was started"
let smokeSaveName = null; // the file name a smoke run's last save dialog would have suggested
let lang = 'en'; // the interface's language, as the page last said (lib/host.js setLanguage): the menu and the dialogs follow it
const words = (key) => UIText.plain(lang, UIText.message(key));

// Saved data stays in %APPDATA%\api-tester whatever the product name is (the installed app is called Jawab); the MCP server computes the same path (mcp/config.js).
app.setPath('userData', path.join(app.getPath('appData'), 'api-tester'));

// Smoke runs must never touch the user's real data: point userData at a throwaway dir before app is ready.
if (SMOKE) { smokeDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'apitester-smoke-')); app.setPath('userData', smokeDir); }

/** Best effort: remove the throwaway userData of a smoke run. Chromium may still hold some files while the process is alive, so a detached helper retries after we are gone. */
function cleanSmokeDir() {
  if (!smokeDir || !path.basename(smokeDir).startsWith('apitester-smoke-')) return; // only ever our own temp dir
  const dir = smokeDir; smokeDir = null;
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* locked: the helper below retries */ }
  if (!fs.existsSync(dir)) return;
  try {
    const code = 'const fs=require("fs");let n=0;const t=setInterval(()=>{try{fs.rmSync(process.argv[1],{recursive:true,force:true})}catch(e){}if(!fs.existsSync(process.argv[1])||++n>20)clearInterval(t)},500)';
    require('node:child_process').spawn(process.execPath, ['-e', code, dir], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).unref();
  } catch { /* leave it */ }
}

/* ------------------------------------------------------------ updates */

/**
 * The real updater: electron-updater reading this repo's GitHub releases (the feed is written into the packaged app as
 * app-update.yml when the installer is built). Only the installed Windows app has one; running from source has none.
 * The installer is unsigned, so the download is checked against the hash in the release's latest.yml, not against a
 * code signature (AgDR-0008).
 */
function realUpdater() {
  if (!app.isPackaged || process.platform !== 'win32') return null;
  let au;
  try { au = require('electron-updater').autoUpdater; } catch (e) { console.error('In-app updates are unavailable:', e.message); return null; }
  au.autoDownload = false;        // only after the user clicks Update
  au.autoInstallOnAppQuit = true; // a downloaded update the user did not restart for installs when the app closes
  au.allowPrerelease = false;
  au.allowDowngrade = false;
  au.on('error', () => { /* reported through the promises below; an unhandled 'error' event would throw */ });
  return {
    // The library's own answer comes first (it also knows about staged roll-outs and a minimum Windows version); lib/updates.js then compares versions again.
    check: async () => { const r = await au.checkForUpdates(); return r && r.isUpdateAvailable && r.updateInfo ? { version: r.updateInfo.version } : null; },
    download: async (onPercent) => {
      const onProgress = (p) => onPercent(p && p.percent);
      au.on('download-progress', onProgress);
      try { await au.downloadUpdate(); } finally { au.removeListener('download-progress', onProgress); }
    },
    install: () => au.quitAndInstall(true, true), // no installer window; start Jawab again afterwards
  };
}

/** A smoke run never contacts the network: it gets an updater that always finds 99.0.0 and "installs" by setting a flag. */
function smokeUpdater() {
  return {
    check: async () => ({ version: '99.0.0' }),
    download: async (onPercent) => { onPercent(40); await new Promise((r) => setTimeout(r, 150)); onPercent(100); },
    install: () => { smokeInstalled = true; },
  };
}

function createAppUpdates() {
  return createUpdates({
    version: app.getVersion(),
    updater: SMOKE ? smokeUpdater() : realUpdater(),
    settings: SMOKE ? { get: () => false, set: () => {} } : fileSettings(path.join(app.getPath('userData'), 'app-settings.json')),
    onState: (state) => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('update-state', state);
    },
  });
}

/* ------------------------------------------------------------ IPC */

function trustedSender(e) {
  const url = (e.senderFrame && e.senderFrame.url) || '';
  if (!url.startsWith('file:')) throw new Error('Untrusted IPC sender');
}

// IPC channel -> bridge call. The work itself (validation, the store rules, watching for external changes) is in lib/host.js,
// shared with the VS Code extension.
const CHANNELS = {
  'send-request': 'sendRequest', 'cancel-request': 'cancelRequest', 'pick-file': 'pickFile', 'save-file': 'saveFile',
  'open-text-file': 'openTextFile', 'store-read': 'storeRead', 'store-write': 'storeWrite', 'open-feedback': 'openFeedback',
  'app-info': 'appInfo', 'update-check': 'updateCheck', 'update-download': 'updateDownload', 'update-install': 'updateInstall',
  'practice-start': 'practiceStart', 'set-language': 'setLanguage',
};

function registerIpc() {
  const first = (r) => (r.canceled || !r.filePaths.length ? null : r.filePaths[0]);
  host = createHost({
    dataDir,
    dialogs: {
      pickFile: async () => first(await dialog.showOpenDialog(mainWindow, { properties: ['openFile'] })),
      openTextFile: async () => first(await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: words('menu.json'), extensions: ['json'] }, { name: words('menu.allFiles'), extensions: ['*'] }] })),
      saveFile: async (name) => {
        if (SMOKE) { smokeSaveName = name; return null; } // no dialog in a smoke run: note the suggested name, as if cancelled
        const r = await dialog.showSaveDialog(mainWindow, { defaultPath: name }); return r.canceled || !r.filePath ? null : r.filePath;
      },
    },
    onStoreChanged: (name) => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('store-changed', name);
    },
    openExternal: (url) => (SMOKE ? Promise.resolve() : shell.openExternal(url)), // a smoke run must not open the browser
    updates,
    onLanguage: (next) => { if (next !== lang) { lang = next; buildMenu(); } },
  });
  for (const [channel, method] of Object.entries(CHANNELS)) {
    ipcMain.handle(channel, (e, payload) => { trustedSender(e); return host.call(method, payload); });
  }
}

/* ------------------------------------------------------------ window */

function buildMenu() {
  const info = updates.state();
  const help = [{ label: 'Jawab ' + info.version, enabled: false }];
  if (info.canUpdate) {
    help.push(
      { label: words('menu.checkUpdates'), click: () => { updates.check(true); } }, // the answer shows in the window
      { label: words('menu.checkAutomatically'), type: 'checkbox', checked: info.auto, click: (item) => { updates.setAuto(item.checked); } },
    );
  }
  help.push({ type: 'separator' }, { label: words('menu.feedback'), click: () => { shell.openExternal(FEEDBACK_URL); } });
  // A role keeps what the item does and its shortcut; only the words are ours.
  const item = (role, key, more) => Object.assign({ role, label: words('menu.' + key) }, more);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: words('menu.edit'), submenu: [item('undo', 'undo'), item('redo', 'redo'), { type: 'separator' }, item('cut', 'cut'), item('copy', 'copy'), item('paste', 'paste'), item('selectAll', 'selectAll')] },
    { label: words('menu.view'), submenu: [item('reload', 'reload'), item('toggleDevTools', 'devTools', { accelerator: 'F12' }), { type: 'separator' }, item('zoomIn', 'zoomIn'), item('zoomOut', 'zoomOut'), item('resetZoom', 'actualSize')] },
    { label: words('menu.help'), submenu: help },
  ]));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#1e1f22', title: 'Jawab', autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: !SMOKE, // a covered smoke window would be slowed past the run's time limit
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  // Look for a newer release once the interface has had time to start (it asks for the current state when it does).
  mainWindow.webContents.once('did-finish-load', () => { setTimeout(() => { updates.startupCheck(); }, 3000); });
  if (SMOKE) runSmoke(mainWindow);
  return mainWindow;
}

/* ------------------------------------------------------------ smoke test */

function runSmoke(win) {
  const errors = [];
  const wc = win.webContents;
  wc.on('console-message', (event, ...legacy) => {
    // Electron >= 35 passes one details object; older versions pass (level, message, ...)
    const level = event && event.level !== undefined ? event.level : legacy[0];
    const message = event && event.message !== undefined ? event.message : legacy[1];
    if (level === 'error' || level === 3) errors.push('console: ' + message);
  });
  wc.on('preload-error', (e, p, err) => errors.push('preload: ' + (err && err.message)));
  wc.on('render-process-gone', (e, d) => errors.push('render process gone: ' + d.reason));
  wc.on('did-fail-load', (e, code, desc) => errors.push('did-fail-load: ' + code + ' ' + desc));

  const finish = (extra) => {
    if (extra) errors.push(extra);
    console.log(errors.length ? 'SMOKE FAIL\n  ' + errors.join('\n  ') : 'SMOKE OK');
    cleanSmokeDir();
    app.exit(errors.length ? 1 : 0);
  };
  setTimeout(() => finish('timeout: smoke run did not complete in 90 s'), 90000);

  wc.once('did-finish-load', async () => {
    // a covered window is slowed by Chromium, which can push this run past its limit
    if (wc.getBackgroundThrottling() !== false) errors.push('the smoke window is throttled when covered');
    const http = require('node:http');
    const seen = { introspection: null, hits: 0 }; // what the fake /graphql endpoint saw for the introspection query, and the requests so far
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (req.url === '/hits') { res.end(String(seen.hits)); return; } // how many requests came before this one
        seen.hits++;
        if (req.url === '/never') return; // no answer: the request stays out until it is cancelled
        if (req.url === '/lines') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(Array.from({ length: 300 }, (_, i) => i))); return; }
        if (req.url.split('?')[0] === '/later') { setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ url: req.url })); }, 600); return; }
        if (req.url.split('?')[0] === '/graphql') { // tiny fake GraphQL endpoint: introspection fixture, otherwise echo the posted body
          res.setHeader('content-type', 'application/json');
          let j;
          try { j = JSON.parse(raw); } catch { j = {}; }
          if (typeof j.query === 'string' && j.query.includes('__schema')) {
            seen.introspection = { method: req.method, auth: req.headers.authorization || null, contentType: req.headers['content-type'] || null };
            res.end(fs.readFileSync(path.join(__dirname, 'test', 'fixtures', 'introspection.json'), 'utf8'));
            return;
          }
          const out = { data: { echo: { query: j.query, variables: j.variables === undefined ? null : j.variables, operationName: j.operationName === undefined ? null : j.operationName, contentType: req.headers['content-type'] || null } } };
          if (j.variables && j.variables.fail) out.errors = [{ message: 'forced failure 1' }, { message: 'forced failure 2' }];
          res.end(JSON.stringify(out));
          return;
        }
        res.setHeader('content-type', 'application/json');
        res.setHeader('set-cookie', ['a=1; Path=/; HttpOnly', 'b=2; Secure']);
        res.setHeader('x-trace', 'T-1');
        res.end(JSON.stringify({
          method: req.method, url: req.url, hello: 'world', n: [1, 2, 3],
          json: { token: 'abc123', long: 'x'.repeat(60), items: [{ id: 7 }] }, headers: req.headers, body: raw,
        }));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    try {
      await new Promise((r) => setTimeout(r, 2000)); // let startup errors surface
      // first: it needs the profile as new, and leaves the interface in English, which the checks after it expect
      const chosen = await smokeLanguageChoice(wc);
      if (chosen.problems.length) chosen.problems.forEach((p) => errors.push('language choice: ' + p));
      else console.log('  Language choice checks: ' + chosen.notes.join('; '));
      const report = await wc.executeJavaScript(`(${smokeInPage.toString()})(${port})`);
      if (report.problems.length) report.problems.forEach((p) => errors.push('ui: ' + p));
      else console.log('  UI checks: ' + report.notes.join('; '));
      const chain = await wc.executeJavaScript(`(${smokeChaining.toString()})(${port})`);
      if (chain.problems.length) chain.problems.forEach((p) => errors.push('chaining: ' + p));
      else console.log('  Vars/chaining checks: ' + chain.notes.join('; '));
      const gql = await wc.executeJavaScript(`(${smokeGraphql.toString()})(${port})`);
      if (!seen.introspection || seen.introspection.method !== 'POST' || seen.introspection.auth !== 'Bearer gqltoken' || !/json/.test(seen.introspection.contentType || '')) {
        gql.problems.push('introspection request as seen by the server: ' + JSON.stringify(seen.introspection));
      } else gql.notes.push('introspection sent as POST with the Bearer token and a JSON Content-Type');
      if (gql.problems.length) gql.problems.forEach((p) => errors.push('graphql: ' + p));
      else console.log('  GraphQL checks: ' + gql.notes.join('; '));
      const exported = await smokeExportName(wc);
      if (exported.problems.length) exported.problems.forEach((p) => errors.push('export: ' + p));
      else console.log('  Export checks: ' + exported.notes.join('; '));
      const imp = await wc.executeJavaScript(`(${smokeImport.toString()})()`);
      if (imp.problems.length) imp.problems.forEach((p) => errors.push('import: ' + p));
      else console.log('  Import checks: ' + imp.notes.join('; '));
      // :focus only matches while the window has the system's focus, which a run cannot count on: emulate it for the focus ring checks
      wc.debugger.attach();
      await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const learn = await wc.executeJavaScript(`(${smokeLearn.toString()})()`);
      wc.debugger.detach();
      if (learn.problems.length) learn.problems.forEach((p) => errors.push('learn: ' + p));
      else console.log('  Learn checks: ' + learn.notes.join('; '));
      const offline = await smokeLearnOffline(wc);
      if (offline.problems.length) offline.problems.forEach((p) => errors.push('learn: ' + p));
      else console.log('  Learn server checks: ' + offline.notes.join('; '));
      const external = await smokeExternal(wc, createStore(dataDir)); // a second store instance = another process writing the files
      if (external.problems.length) external.problems.forEach((p) => errors.push('external: ' + p));
      else console.log('  External-change checks: ' + external.notes.join('; '));
      const upd = await smokeUpdates(wc);
      if (upd.problems.length) upd.problems.forEach((p) => errors.push('updates: ' + p));
      else console.log('  Update checks: ' + upd.notes.join('; '));
      const language = await wc.executeJavaScript(`(${smokeLanguage.toString()})()`);
      if (language.problems.length) language.problems.forEach((p) => errors.push('language: ' + p));
      else console.log('  Language checks: ' + language.notes.join('; '));
      const panels = await wc.executeJavaScript(`(${smokePanelsLanguage.toString()})(${port})`);
      if (panels.problems.length) panels.problems.forEach((p) => errors.push('panels language: ' + p));
      else console.log('  Panel language checks: ' + panels.notes.join('; '));
      const direction = await smokeDirection(wc, port);
      if (direction.problems.length) direction.problems.forEach((p) => errors.push('direction: ' + p));
      else console.log('  Direction checks: ' + direction.notes.join('; '));
      const gone = http.createServer(); // a port nothing listens on, for a refused connection
      await new Promise((r) => gone.listen(0, '127.0.0.1', r));
      const closed = gone.address().port;
      await new Promise((r) => gone.close(r));
      const inArabic = await wc.executeJavaScript(`(${smokeArabic.toString()})(${port}, ${closed})`);
      if (inArabic.problems.length) inArabic.problems.forEach((p) => errors.push('arabic: ' + p));
      else console.log('  Arabic checks: ' + inArabic.notes.join('; '));
      const same = await smokeSameInBoth(wc, port, seen);
      if (same.problems.length) same.problems.forEach((p) => errors.push('both languages: ' + p));
      else console.log('  Both languages: ' + same.notes.join('; '));
      const long = await smokeLongNames(wc, port);
      if (long.problems.length) long.problems.forEach((p) => errors.push('long names: ' + p));
      else console.log('  Long name checks: ' + long.notes.join('; '));
      const keys = await smokeKeyboard(wc);
      if (keys.problems.length) keys.problems.forEach((p) => errors.push('keyboard: ' + p));
      else console.log('  Keyboard checks: ' + keys.notes.join('; '));
      // the exceptions are test data: read here, never by the page
      const left = await wc.executeJavaScript(`(${smokeLeftover.toString()})(${port}, ${closed}, ${JSON.stringify(require('./test/latin.js'))})`);
      if (left.problems.length) left.problems.forEach((p) => errors.push('leftover: ' + p));
      else console.log('  Leftover checks: ' + left.notes.join('; '));
      // Migration: old localStorage data + no files on disk -> files are created and the old keys removed.
      try {
        const dataDir = path.join(app.getPath('userData'), 'data');
        const dd = (m) => wc.executeJavaScript(m);
        await dd(`(function () {
          localStorage.setItem('apitester.draft', JSON.stringify({ method: 'PUT', url: 'http://migrated/x', params: [], headers: [], body: { mode: 'none' } }));
          localStorage.setItem('apitester.envs', JSON.stringify([{ id: 'e1', name: 'Mig env', vars: [{ key: 'a', value: '1', enabled: true }] }]));
          localStorage.setItem('apitester.globals', JSON.stringify([{ key: 'g', value: '2', enabled: true }]));
          localStorage.setItem('apitester.activeEnv', JSON.stringify('e1'));
        })()`);
        for (const f of fs.readdirSync(dataDir)) fs.unlinkSync(path.join(dataDir, f));
        await dd('Data.load()');
        const ws = JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8'));
        const env = JSON.parse(fs.readFileSync(path.join(dataDir, 'environments.json'), 'utf8'));
        const left = await dd(`['draft','envs','globals','activeEnv'].filter((k) => localStorage.getItem('apitester.' + k) !== null)`);
        if (ws.draft.url !== 'http://migrated/x' || env.envs[0].name !== 'Mig env' || env.globals[0].key !== 'g' || env.activeEnv !== 'e1') errors.push('migration content wrong: ' + JSON.stringify({ ws: ws && ws.draft && ws.draft.url, env: env.envs[0] && env.envs[0].name, g: env.globals[0] && env.globals[0].key, a: env.activeEnv }));
        else if (left.length) errors.push('migration left localStorage keys: ' + left);
        else console.log('  migration: localStorage -> workspace.json + environments.json ok');
      } catch (e) { errors.push('migration check: ' + e.message); }
      await new Promise((r) => setTimeout(r, 300));
      if (SCREENSHOT) {
        const img = await wc.capturePage();
        fs.writeFileSync(SCREENSHOT, img.toPNG());
        console.log('  screenshot: ' + SCREENSHOT);
      }
    } catch (e) {
      errors.push('smoke script: ' + e.message);
    }
    server.close();
    finish();
  });
}

// Runs inside the renderer: drives the real UI (globals, env vars, send button) against the local server.
async function smokeInPage(port) {
  const problems = [], notes = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  try {
    for (let i = 0; i < 50 && !(window.App && App.ready); i++) await sleep(100);
    if (!(window.App && App.ready)) return { problems: ['app did not finish starting'], notes };
    if (!window.api || ['sendRequest', 'cancelRequest', 'pickFile', 'saveFile', 'openTextFile', 'storeRead', 'storeWrite', 'onStoreChanged', 'setLanguage'].some((k) => typeof window.api[k] !== 'function')) problems.push('window.api incomplete');
    ['resolveVars', 'parseQuery', 'parseCurl', 'formatJson', 'findNode', 'addEntry'].forEach((f) => { if (typeof window[f] !== 'function') problems.push('missing global ' + f); });
    for (const id of ['url-input', 'send-btn', 'method-select', 'resp-status', 'env-select', 'sidebar', 'dirty-dot', 'save-btn']) if (!$(id)) problems.push('missing #' + id);
    if (problems.length) return { problems, notes };
    // here, before any click, on a fresh profile with no saved sidebarTab
    if (!$('sb-collections') || $('sb-collections').offsetParent === null) problems.push('Collections is not the tab shown at startup');

    App.globals = [{ key: 'base', value: 'http://127.0.0.1:' + port, enabled: true }];
    const url = $('url-input');
    url.value = '{{base}}/echo?x=1&y=two';
    url.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(50);
    $('send-btn').click();
    for (let i = 0; i < 50 && !/200/.test($('resp-status').textContent); i++) await sleep(100);
    const status = $('resp-status').textContent;
    if (!/200/.test(status)) problems.push('send did not produce 200 (status text: "' + status + '")');
    else notes.push('GET via UI -> "' + status.trim() + '"');
    const bodyText = document.querySelector('#resp-body-view') ? document.querySelector('#resp-body-view').textContent : '';
    if (!bodyText.includes('"hello"') || !bodyText.includes('/echo?x=1&y=two')) problems.push('response body not rendered / var not resolved: ' + bodyText.slice(0, 120));
    if (document.querySelector('#resp-body-view .tok-key') === null) problems.push('JSON highlight spans missing');
    const hdrTab = [...document.querySelectorAll('#resp-tabs .tab')].find((t) => /Cookies/.test(t.textContent));
    if (!hdrTab || !/2/.test(hdrTab.textContent)) problems.push('cookies tab count not 2: ' + (hdrTab && hdrTab.textContent));
    if (document.querySelectorAll('#params-tab .kv-row').length < 3) problems.push('params table not synced from URL');
    if (document.querySelector('#history-list .hist-row') === null || document.querySelectorAll('#history-list .hist-row').length !== 1) problems.push('expected exactly 1 history row, got ' + document.querySelectorAll('#history-list .hist-row').length);
    else {
      const hr = document.querySelector('#history-list .hist-row');
      if (!/GET/.test(hr.textContent) || !/200/.test(hr.textContent) || !/echo/.test(hr.textContent)) problems.push('history row content wrong: ' + hr.textContent);
      else notes.push('history row "' + hr.textContent.replace(/\s+/g, ' ').trim() + '"');
    }
    if (!document.querySelector('#history-list .hist-day') || document.querySelector('#history-list .hist-day').textContent !== 'Today') problems.push('history day group is not "Today"');

    // ---- save into a new collection (Save as -> modal; no collections yet, so a new one is pre-filled)
    const dirtyDot = $('dirty-dot');
    if (!dirtyDot.hidden) problems.push('dirty dot shown for an unlinked request');
    $('saveas-btn').click();
    await sleep(100);
    const modal = document.querySelector('.modal');
    if (!modal || !$('save-name')) problems.push('Save request modal did not open');
    else {
      if ($('save-name').value !== 'GET /echo') problems.push('default save name is "' + $('save-name').value + '"');
      $('save-newcol').value = 'Smoke collection';
      $('save-newcol-btn').click();
      modal.querySelector('.btn.primary').click();
      await sleep(150);
      const rows = document.querySelectorAll('#collections-tree .tree-row');
      const reqRow = document.querySelector('#collections-tree .tree-row.request');
      if (rows.length !== 2 || !reqRow || !/GET/.test(reqRow.textContent) || !/GET \/echo/.test(reqRow.textContent)) problems.push('tree after save: ' + [...rows].map((r) => r.textContent).join(' | '));
      else notes.push('saved -> tree rows: ' + [...rows].map((r) => r.textContent.replace(/[\u22ef]/g, '').trim()).join(' | '));
      if (!/Smoke collection \/ GET \/echo/.test($('editor-label').textContent)) problems.push('editor label: ' + $('editor-label').textContent);
      if (!dirtyDot.hidden) problems.push('dirty dot shown right after saving');
    }

    // ---- edit -> dirty; discard prompt -> reload saved -> clean
    const savedUrl = url.value;
    url.value = '{{base}}/echo?x=2';
    url.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(50);
    if (dirtyDot.hidden) problems.push('dirty dot not shown after editing the URL');
    else notes.push('dirty dot shown after edit');
    document.querySelector('#collections-tree .tree-row.request').click();
    await sleep(50);
    if (!$('discard-btn')) problems.push('discard prompt not shown when loading over a dirty request');
    else {
      $('discard-cancel').click();
      if (url.value !== '{{base}}/echo?x=2') problems.push('Cancel should keep the edit');
      document.querySelector('#collections-tree .tree-row.request').click();
      $('discard-btn').click();
      await sleep(50);
      if (url.value !== savedUrl) problems.push('saved request not reloaded: ' + url.value);
      if (!dirtyDot.hidden) problems.push('dirty dot still shown after reloading the saved request');
      else notes.push('reload saved -> clean');
    }
    // Ctrl+S on a linked request overwrites it
    url.value = '{{base}}/echo?x=3';
    url.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(30);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await sleep(50);
    if (!dirtyDot.hidden) problems.push('Ctrl+S did not clear the dirty dot');
    if (document.querySelectorAll('#collections-tree .tree-row.request').length !== 1) problems.push('Ctrl+S created a second request instead of overwriting');

    // ---- folder + drag/drop through the same tree ops the DnD handlers call
    const col = App.collections[0];
    document.getElementById('new-collection').click();
    await sleep(50);
    if (App.collections.length !== 2) problems.push('New collection button did not add a collection');
    const ren = document.querySelector('#collections-tree .tree-rename');
    if (!ren) problems.push('new collection did not enter rename mode');
    else { ren.value = 'Second'; ren.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await sleep(50); }
    if (App.collections[1].name !== 'Second') problems.push('inline rename failed: ' + App.collections[1].name);


    // ---- real DragEvents: move the saved request into the second collection, and refuse a collection-into-itself drop
    {
      const rowOf = (id) => document.querySelector('#collections-tree .tree-row[data-id="' + id + '"]');
      const drag = async (srcId, dstId, yFrac) => {
        const dt = new DataTransfer(), src = rowOf(srcId), dst = rowOf(dstId), r = dst.getBoundingClientRect();
        const ev = (type, el, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: y }));
        ev('dragstart', src, r.top);
        const over = ev('dragover', dst, r.top + r.height * yFrac); // false = default prevented = drop allowed
        const marked = !!document.querySelector('#collections-tree .drop-inside, #collections-tree .drop-before, #collections-tree .drop-after');
        ev('drop', dst, r.top + r.height * yFrac);
        ev('dragend', src, r.top);
        await sleep(30);
        return { allowed: over === false, marked };
      };
      const reqId = App.collections[0].items[0].id, c1 = App.collections[0].id, c2 = App.collections[1].id;
      const a = await drag(reqId, c2, 0.5);
      if (!a.allowed || !a.marked || App.collections[1].items.length !== 1 || App.collections[0].items.length !== 0) problems.push('DnD request -> collection failed: ' + JSON.stringify(a));
      const b = await drag(c1, c1, 0.5);
      if (b.allowed) problems.push('dropping a collection on itself was allowed');
      const c = await drag(c2, c1, 0.2); // reorder collections: c2 before c1
      if (!c.allowed || App.collections[0].id !== c2) problems.push('collection reorder via DnD failed');
      if (!problems.length) notes.push('DnD move + reorder ok');
    }

    // ---- sidebar: tabs, collapse, size limits
    $('sb-tab-history').click();
    if ($('sb-history').hidden || !$('sb-collections').hidden) problems.push('History tab did not switch');
    $('sb-search').value = 'nomatch'; $('sb-search').dispatchEvent(new Event('input', { bubbles: true }));
    if (document.querySelectorAll('#history-list .hist-row').length !== 0) problems.push('history search did not filter');
    $('sb-search').value = ''; $('sb-search').dispatchEvent(new Event('input', { bubbles: true }));
    $('sb-tab-collections').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
    if (!$('sidebar').hidden) problems.push('Ctrl+B did not collapse the sidebar');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
    if ($('sidebar').hidden) problems.push('Ctrl+B did not re-open the sidebar');
    if (Sidebar.setWidth(10) !== 200 || Sidebar.setWidth(99999) > window.innerWidth * 0.5) problems.push('sidebar width limits not enforced');
    Sidebar.setWidth(280);

    // ---- persisted to files, not localStorage
    await Data.flush();
    const hist = await window.api.storeRead('history'), cols = await window.api.storeRead('collections'), ws = await window.api.storeRead('workspace');
    if (!hist || hist.entries.length !== 1) problems.push('history.json wrong: ' + JSON.stringify(hist).slice(0, 100));
    if (!cols || cols.collections.length !== 2 || cols.collections[0].name !== 'Second' || cols.collections[1].items.length !== 0 || cols.collections[0].items.length !== 1) problems.push('collections.json wrong');
    if (!ws || !ws.linkedItemId || ws.linkedItemId !== App.linkedItemId || !ws.expanded[col.id]) problems.push('workspace.json wrong: ' + JSON.stringify(ws).slice(0, 120));
    if (localStorage.getItem('apitester.draft') !== null) problems.push('draft still written to localStorage');
    if (!problems.length) notes.push('files: history/collections/workspace persisted');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

// Runs inside the renderer, after smokeInPage: Vars tab -> environment / globals -> a second request that uses the value.
async function smokeChaining(port) {
  const problems = [], notes = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const setVal = (el, v, ev) => { el.value = v; el.dispatchEvent(new Event(ev || 'input', { bubbles: true })); };
  const waitFor = async (fn, ms) => { for (let i = 0; i < (ms || 5000) / 50 && !fn(); i++) await sleep(50); return fn(); };
  try {
    Editor.load({ method: 'GET', url: '{{base}}/login', extract: [] }, null);
    App.envs = [{ id: 'smoke_env', name: 'Smoke env', vars: [{ key: 'keep', value: '1', enabled: true }] }];
    App.activeEnv = 'smoke_env';
    const varsTab = [...document.querySelectorAll('#req-tabs .tab')].find((t) => /^Vars/.test(t.textContent));
    if (!varsTab) return { problems: ['Vars tab missing'], notes };
    varsTab.click();
    const rows = () => [...document.querySelectorAll('#vars-tab .vx-row:not(.kv-head)')];
    const fill = (i, name, source, expr, scope) => {
      const r = rows()[i];
      setVal(r.querySelector('.vx-name'), name);
      setVal(r.querySelector('.vx-source'), source, 'change');
      if (expr) setVal(r.querySelector('.vx-expr'), expr);
      setVal(r.querySelector('.vx-scope'), scope, 'change');
    };
    fill(0, 'tok', 'json', '$.json.token', 'environment');
    fill(1, 'code', 'status', '', 'environment');
    fill(2, 'trace', 'header', 'X-TRACE', 'globals');
    fill(3, 'long', 'json', '$.json.long', 'environment');
    fill(4, 'bad', 'json', '$.json.nope', 'environment');
    fill(5, 'ck', 'cookie', 'a', 'globals');
    if (rows().length !== 7) problems.push('expected 6 filled + 1 trailing Vars rows, got ' + rows().length);
    if (!/6/.test(varsTab.textContent)) problems.push('Vars tab badge should show 6: "' + varsTab.textContent + '"');
    const send = async () => { $('send-btn').click(); await waitFor(() => !$('resp-vars').hidden && !$('send-btn').classList.contains('danger'), 5000); };
    await send();
    const strip = $('resp-vars').textContent;
    const env = App.envs[0], get = (rs, k) => (rs.find((r) => r.key === k) || {}).value;
    if (get(env.vars, 'tok') !== 'abc123' || get(env.vars, 'code') !== '200' || get(env.vars, 'long') !== 'x'.repeat(60)) problems.push('environment vars wrong: ' + JSON.stringify(env.vars));
    if (get(App.globals, 'trace') !== 'T-1' || get(App.globals, 'ck') !== '1') problems.push('globals wrong: ' + JSON.stringify(App.globals));
    if (get(env.vars, 'bad') !== undefined) problems.push('failed extraction wrote a variable');
    if (get(env.vars, 'keep') !== '1') problems.push('existing env var lost');
    if (!strip.includes('tok \u2190 abc123') || !strip.includes('trace \u2190 T-1')) problems.push('strip text wrong: ' + strip);
    if (!strip.includes('long \u2190 ' + 'x'.repeat(40) + '\u2026') || strip.includes('x'.repeat(41))) problems.push('long value not truncated to 40 chars: ' + strip);
    const errItems = [...document.querySelectorAll('#resp-vars .var-item.err')];
    if (errItems.length !== 1 || !/bad/.test(errItems[0].textContent) || !/nope/.test(errItems[0].textContent)) problems.push('expected one orange error item for "bad": ' + errItems.map((e) => e.textContent));
    else notes.push('strip: ' + strip.replace(/\s+/g, ' ').slice(0, 90));

    // no active environment: env-scoped rows fail without writing, globals still work
    App.activeEnv = '';
    App.globals.find((r) => r.key === 'trace').value = 'stale';
    await send();
    const strip2 = $('resp-vars').textContent;
    if (!/tok: No active environment/.test(strip2)) problems.push('no-active-env error missing: ' + strip2);
    if (get(App.globals, 'trace') !== 'T-1') problems.push('globals not updated without active env');
    if (get(env.vars, 'tok') !== 'abc123') problems.push('env var touched with no active env');
    App.activeEnv = 'smoke_env';

    // second request uses {{tok}} and {{code}}
    Editor.load({ method: 'GET', url: '{{base}}/use?t={{tok}}&c={{code}}', headers: [{ key: 'X-Tok', value: '{{tok}}', enabled: true }] }, null);
    $('send-btn').click();
    await waitFor(() => /\/use\?/.test(($('resp-body-view') || {}).textContent || ''), 5000);
    const body = ($('resp-body-view') || {}).textContent || '';
    if (!body.includes('/use?t=abc123&c=200') || !/"x-tok":\s*"abc123"/.test(body)) problems.push('second request did not send the extracted value: ' + body.slice(0, 200));
    else notes.push('request 2 sent t=abc123 (url + header)');
    if (!$('resp-vars').hidden) problems.push('Variables-set strip shown for a request without Vars rows');

    await Data.flush();
    const saved = await window.api.storeRead('environments');
    if (!saved || (saved.envs[0].vars.find((r) => r.key === 'tok') || {}).value !== 'abc123' || !saved.globals.some((r) => r.key === 'trace' && r.value === 'T-1')) problems.push('environments.json missing extracted vars');
    else notes.push('environments.json has the extracted vars');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

// Runs inside the renderer, after smokeChaining: GraphQL body mode, schema fetch, explorer, skeletons, autocomplete, errors badge.
async function smokeGraphql(port) {
  const problems = [], notes = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const q = (sel) => document.querySelector(sel);
  const setVal = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const waitFor = async (fn, ms) => { for (let i = 0; i < (ms || 5000) / 50 && !fn(); i++) await sleep(50); return !!fn(); };
  const send = async (until) => { $('send-btn').click(); await waitFor(() => !$('send-btn').classList.contains('danger') && until(), 5000); };
  try {
    App.globals.push({ key: 'uid', value: '9', enabled: true });
    Editor.load({ method: 'POST', url: '{{base}}/graphql', auth: { type: 'bearer', token: 'gqltoken' } }, null);
    [...document.querySelectorAll('#req-tabs .tab')].find((t) => /^Body/.test(t.textContent)).click();
    q('input[name=body-mode][value=graphql]').click();
    if (!$('gql-query') || !$('gql-vars') || !$('gql-opname')) return { problems: ['GraphQL editor did not render'], notes };
    if (App.req.body.mode !== 'graphql') problems.push('body mode not graphql');

    // invalid variables block the send with an inline error
    setVal($('gql-query'), 'query Q($id: ID!) { user(id: $id) { name } }');
    setVal($('gql-opname'), 'Q');
    setVal($('gql-vars'), '{ "id": ');
    const histBefore = App.history.length;
    if (!/not valid JSON/.test($('gql-error').textContent)) problems.push('inline variables error missing: "' + $('gql-error').textContent + '"');
    $('send-btn').click();
    await sleep(300);
    if (App.history.length !== histBefore || $('send-btn').classList.contains('danger')) problems.push('request was sent despite invalid variables');
    else notes.push('invalid variables blocked: "' + $('gql-error').textContent.slice(0, 40) + '..."');

    // valid send: {{uid}} resolves in the variables text; body is JSON; Content-Type auto
    setVal($('gql-vars'), '{ "id": {{uid}} }');
    if ($('gql-error').textContent !== '') problems.push('error still shown for valid variables: ' + $('gql-error').textContent);
    await send(() => /"echo"/.test((q('#resp-body-view') || {}).textContent || ''));
    const body = (q('#resp-body-view') || {}).textContent || '';
    if (!body.includes('"query": "query Q($id: ID!) { user(id: $id) { name } }"') || !/"variables": \{\s*"id": 9\s*\}/.test(body) || !body.includes('"operationName": "Q"') || !body.includes('"contentType": "application/json"')) problems.push('posted body not as expected: ' + body.slice(0, 300));
    else notes.push('POST body {query, variables{id:9}, operationName} with application/json');
    if (!$('resp-gql-errors').hidden) problems.push('errors badge shown for a response without errors');
    const snap = App.history[0] && App.history[0].request.body;
    if (!snap || snap.mode !== 'graphql' || snap.graphql.operationName !== 'Q' || !/\{\{uid\}\}/.test(snap.graphql.variables)) problems.push('history snapshot lacks the graphql body: ' + JSON.stringify(snap));

    // errors badge: HTTP 200 with an errors array
    setVal($('gql-vars'), '{ "fail": true }');
    await send(() => !$('resp-gql-errors').hidden);
    if ($('resp-gql-errors').hidden || $('resp-gql-errors').textContent !== 'GraphQL errors: 2' || !/200/.test($('resp-status').textContent)) problems.push('errors badge wrong: hidden=' + $('resp-gql-errors').hidden + ' text="' + $('resp-gql-errors').textContent + '" status="' + $('resp-status').textContent + '"');
    else notes.push('badge "' + $('resp-gql-errors').textContent + '" next to ' + $('resp-status').textContent.trim());

    // schema fetch + explorer
    setVal($('gql-vars'), '');
    if (!q('#gql-explorer .empty-note')) problems.push('explorer should show an empty note before fetching');
    $('gql-fetch').click();
    await waitFor(() => /Schema: \d+ types/.test($('gql-status').textContent), 5000);
    if (!/Schema: 11 types/.test($('gql-status').textContent)) problems.push('schema status: "' + $('gql-status').textContent + '"');
    const key = 'http://127.0.0.1:' + port + '/graphql';
    if (!App.schemas[key] || App.schemas[key].schema.typeCount !== 11) problems.push('schema not stored under ' + key + ': ' + Object.keys(App.schemas));
    const heads = [...document.querySelectorAll('#gql-list .gql-head')].map((e) => e.textContent);
    const fields = [...document.querySelectorAll('#gql-list .gql-field')].map((e) => e.getAttribute('data-field'));
    if (heads.join('|') !== 'Query (5)|Mutation (1)' || !fields.includes('user') || !fields.includes('createUser')) problems.push('explorer root list wrong: ' + heads + ' / ' + fields);
    else notes.push('explorer lists root fields: ' + fields.join(', '));
    setVal($('gql-search'), 'creat');
    if ([...document.querySelectorAll('#gql-list .gql-field')].length !== 1) problems.push('explorer search did not filter');
    setVal($('gql-search'), '');

    // skeletons: into an empty editor (wrapped) and at the cursor
    setVal($('gql-query'), '');
    q('#gql-list .gql-field[data-field=user] .gql-fname').click();
    if ($('gql-query').value !== 'query {\n  user(id: $id) { id name role }\n}') problems.push('skeleton into empty editor: ' + JSON.stringify($('gql-query').value));
    if (App.req.body.graphql.query !== $('gql-query').value) problems.push('skeleton insert did not update the request model');
    setVal($('gql-query'), 'query {\n  \n}');
    $('gql-query').setSelectionRange(10, 10);
    q('#gql-list .gql-field[data-field=users] .gql-fname').click();
    if ($('gql-query').value !== 'query {\n  users { id name role }\n}') problems.push('skeleton at cursor: ' + JSON.stringify($('gql-query').value));
    else notes.push('skeleton inserted at cursor: "users { id name role }"');

    // drill into a type and back via the breadcrumb
    q('#gql-list .gql-field[data-field=user] .gql-tlink').click();
    if (!/Root\s*›\s*User/.test($('gql-crumbs').textContent) || !q('#gql-list .gql-field[data-field=friends]')) problems.push('drill into User failed: ' + $('gql-crumbs').textContent);
    q('#gql-crumbs .gql-crumb').click();
    if (!q('#gql-list .gql-field[data-field=createUser]')) problems.push('breadcrumb Root did not return to the root list');

    // autocomplete popup: field names of the type in scope; Tab accepts
    const qa = $('gql-query');
    qa.value = 'query {\n  user(id: 1) { na';
    qa.setSelectionRange(qa.value.length, qa.value.length);
    qa.dispatchEvent(new Event('input', { bubbles: true }));
    const sug = [...document.querySelectorAll('#gql-suggest .gql-sug')].map((e) => e.firstChild.textContent);
    if ($('gql-suggest').hidden || sug.join() !== 'name') problems.push('autocomplete popup wrong: hidden=' + $('gql-suggest').hidden + ' items=' + sug);
    qa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    if (qa.value !== 'query {\n  user(id: 1) { name' || !$('gql-suggest').hidden) problems.push('Tab did not accept the suggestion: ' + JSON.stringify(qa.value));
    else notes.push('autocomplete: "na" -> name (Tab)');
    qa.value = 'query {\n  ';
    qa.setSelectionRange(qa.value.length, qa.value.length);
    qa.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', ctrlKey: true, bubbles: true, cancelable: true }));
    if ($('gql-suggest').hidden || document.querySelectorAll('#gql-suggest .gql-sug').length < 5) problems.push('Ctrl+Space did not list the root fields');
    qa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    if (!$('gql-suggest').hidden) problems.push('Escape did not close the suggestions');
    // Tab inserts two spaces when no popup is open
    qa.value = 'a'; qa.setSelectionRange(1, 1);
    qa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    if (qa.value !== 'a  ') problems.push('Tab did not insert two spaces: ' + JSON.stringify(qa.value));

    await Data.flush();
    const ws = await window.api.storeRead('workspace');
    if (!ws.schemas || !ws.schemas[key] || ws.schemas[key].schema.typeCount !== 11) problems.push('workspace.json lacks the stored schema');
    else notes.push('schema persisted in workspace.json');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

/** Smoke: exporting a collection with an Arabic name suggests that name. Leaves the collections as it found them. */
async function smokeExportName(wc) {
  const problems = [], notes = [];
  const cases = [ // [collection name, suggested file name without .json]
    ['مجموعة 1', 'مجموعة 1'],
    ['می\u200Cخواهم', 'می\u200Cخواهم'], // a non-joiner between letters is part of the word
    ['क्\u200Dष', 'क्\u200Dष'], // a joiner after a mark, before a letter
    ['\u200Ca\u200C b\u200D', '_a_ b_'], // anywhere else a joiner is not
    ['My API (v2)', 'My API _v2_'],
    ['\u3164', 'collection'], // a letter that shows nothing
    ['\u0301\u0302', 'collection'], // marks alone
  ];
  for (const [name, expected] of cases) {
    smokeSaveName = null;
    await wc.executeJavaScript(`(() => {
      App.collections.push({ id: 'smoke_export', name: ${JSON.stringify(name)}, items: [] });
      Collections.render();
      document.querySelector('#collections-tree .tree-row[data-id="smoke_export"] .tree-menu').click();
      [...document.querySelectorAll('.ctx-menu .ctx-item')].find((b) => b.textContent === 'Export').click();
    })()`);
    for (let i = 0; i < 40 && smokeSaveName === null; i++) await new Promise((r) => setTimeout(r, 50));
    if (smokeSaveName !== expected + '.json') problems.push('suggested export name for ' + JSON.stringify(name) + ': ' + JSON.stringify(smokeSaveName));
    await wc.executeJavaScript(`(() => { App.collections = App.collections.filter((c) => c.id !== 'smoke_export'); Collections.render(); })()`);
  }
  if (!problems.length) notes.push('a suggested file name keeps any script and is never invisible');
  return { problems, notes };
}

// Runs inside the renderer, after smokeGraphql: Collections.importFile with small inline Postman documents (never files).
// Puts App.envs, App.globals, App.activeEnv and App.collections back as it found them, so the steps after it see what they expect.
async function smokeImport() {
  const problems = [], notes = [];
  const $ = (id) => document.getElementById(id);
  const dialog = () => document.querySelector('#modal-root .modal');
  const dialogText = () => (dialog() ? dialog().textContent : null);
  const closeDialog = () => { const ok = document.querySelector('#modal-root .modal-foot .btn.primary'); if (ok) ok.click(); };
  const toastText = () => $('toast').textContent;
  const toastIsError = () => $('toast').classList.contains('error');
  const doImport = (doc) => Collections.importFile({ name: 'smoke.json', text: JSON.stringify(doc) });
  const before = { envs: App.envs.length, active: App.activeEnv, cols: App.collections.length, globals: App.globals, expanded: Object.assign({}, App.expanded) };
  const req = (name, method, url) => ({ name, request: { method, url: { raw: url } } });
  try {
    if (dialog()) { problems.push('a dialog was already open'); closeDialog(); }

    // 1) an environment file: added, secret flag kept, activated only when none is active, dialog names it
    const act = { id: 'smoke_act', name: 'Smoke active', vars: [{ key: 'host', value: 'a', enabled: true }] };
    App.envs.push(act); App.activeEnv = act.id;
    doImport({ name: 'Smoke staging', values: [{ key: 'host', value: 'h', type: 'default', enabled: true }, { key: 'tok', value: '', type: 'secret', enabled: true }], _postman_variable_scope: 'environment' });
    const staging = App.envs.find((e) => e.name === 'Smoke staging');
    if (App.envs.length !== before.envs + 2 || !staging) problems.push('environment file: App.envs did not gain "Smoke staging"');
    else {
      const tok = staging.vars.find((v) => v.key === 'tok');
      if (staging.vars.length !== 2 || !tok || tok.secret !== true || staging.vars.some((v) => v.key === 'host' && v.secret)) problems.push('environment rows wrong: ' + JSON.stringify(staging.vars));
      if (App.activeEnv !== act.id) problems.push('an environment file replaced the active environment');
      const t = dialogText();
      if (!t || !t.includes('Smoke staging') || !t.includes('2 variables, 1 with an empty value') || !t.includes('Environment "Smoke staging" added. "Smoke active" is still the active environment') || t.includes('added (')) problems.push('environment dialog text: ' + t); // the count is said once
      else notes.push('environment file: added, secret kept, not made active over an active one, dialog names it');
    }
    closeDialog();
    App.activeEnv = '';
    App.globals = [{ key: 'host', value: 'g', enabled: true }, { key: 'off', value: 'g', enabled: false }];
    doImport({ name: 'Smoke prod', values: [{ key: 'host', value: 'p' }, { key: 'off', value: 'p' }], _postman_variable_scope: 'environment' });
    const prod = App.envs.find((e) => e.name === 'Smoke prod');
    if (!prod || App.activeEnv !== prod.id) problems.push('with no active environment, the imported one was not made active');
    else if (!(dialogText() || '').includes('Environment "Smoke prod" added and made active.') || !(dialogText() || '').includes('These Globals are now overridden by it: host') || /overridden by it: host, off/.test(dialogText() || '')) problems.push('made-active dialog text: ' + dialogText());
    else if ($('env-select').value !== prod.id) problems.push('the environment selector does not show the imported environment');
    else notes.push('made active when none was, and the selector shows it');
    closeDialog();

    // 1b) a globals file: added rows, an existing one is kept
    const longKey = 'g'.repeat(70);
    App.globals = [{ key: 'gkeep', value: 'mine', enabled: true }, { key: longKey, value: 'mine', enabled: true }];
    doImport({ name: 'Smoke globals', values: [{ key: 'gkeep', value: 'theirs' }, { key: longKey, value: 'theirs' }, { key: 'gnew', value: '1' }], _postman_variable_scope: 'globals' });
    const gt = dialogText() || '';
    if (App.globals.length !== 3 || App.globals[0].value !== 'mine' || !App.globals.some((g) => g.key === 'gnew') || !gt.includes('1 variable added to Globals') || !gt.includes('left as they were: gkeep, ' + 'g'.repeat(59) + '…') || gt.includes('g'.repeat(60))) problems.push('globals import wrong: ' + JSON.stringify(App.globals) + ' / ' + gt);
    else notes.push('globals: added the new row, kept the existing one');
    closeDialog();
    App.globals = before.globals;

    // 2) a collection with a folder, two requests, collection bearer auth, a variable and a PURGE request
    const envsBefore = App.envs.length, colsBefore = App.collections.length;
    doImport({
      info: { name: 'Smoke API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{t}}', type: 'string' }] },
      variable: [{ key: 't', value: 'abc' }],
      item: [{ name: 'Folder', item: [req('One', 'GET', 'http://x/1'), req('Two', 'GET', 'http://x/2')] }, req('Purge it', 'PURGE', 'http://x/purge')]
    });
    const col = App.collections.find((c) => c.name === 'Smoke API');
    const folder = col && col.items.find((n) => n.type === 'folder');
    const one = folder && folder.items.find((n) => n.name === 'One');
    if (App.collections.length !== colsBefore + 1 || !col || !folder || folder.items.length !== 2 || col.items.length !== 1) problems.push('collection tree wrong: ' + JSON.stringify(col));
    else if (!one || !one.request.auth || one.request.auth.type !== 'bearer') problems.push('request auth: ' + JSON.stringify(one && one.request.auth));
    if (App.envs.length !== envsBefore + 1 || !App.envs.some((e) => e.name === 'Smoke API')) problems.push('no environment named after the collection was added');
    const skipped = summarizeNotes([{ kind: 'method', name: 'Purge it', detail: 'PURGE' }])[0];
    const ct = dialogText() || '';
    if (!ct.includes(skipped) || !ct.includes('Not imported') || !ct.includes('2 requests in 1 folder') || !ct.includes('Environment "Smoke API" added (1 variable)')) problems.push('collection dialog text: ' + ct);
    else notes.push('collection: tree, bearer auth, environment and the "Not imported" line');
    closeDialog();

    // 2b) a collection variable that is also a Global, with no environment active: made active, the overridden Global is named
    App.activeEnv = '';
    App.globals = [{ key: 't', value: 'g', enabled: true }];
    doImport({ info: { name: 'Smoke API 2' }, variable: [{ key: 't', value: 'x' }], item: [req('Three', 'GET', 'http://x/3')] });
    const col2 = App.envs.find((e) => e.name === 'Smoke API 2');
    if (!col2 || App.activeEnv !== col2.id || !(dialogText() || '').includes('Environment "Smoke API 2" added (1 variable) and made active.') || !(dialogText() || '').includes('These Globals are now overridden by it: t')) problems.push('collection overriding a Global: ' + dialogText());
    else notes.push('collection environment made active; overridden Global named');
    closeDialog();
    App.globals = before.globals;

    // 3) nothing to report and no variables: with an active environment the dialog names it; with none, a toast and no dialog
    const named = App.envs.find((e) => e.name === 'Smoke prod');
    App.activeEnv = named.id;
    doImport({ info: { name: 'Plain' }, item: [req('Only', 'GET', 'http://x/only')] });
    if (!dialog() || !dialogText().includes('Requests will use the active environment "Smoke prod".')) problems.push('no dialog naming the active environment for a collection without variables: ' + dialogText());
    else notes.push('plain collection with an active environment: the dialog names it');
    closeDialog();
    App.activeEnv = '';
    doImport({ info: { name: 'Plain' }, item: [req('Only', 'GET', 'http://x/only')] });
    if (dialog()) { problems.push('a dialog was shown for a collection with nothing to report'); closeDialog(); }
    if (toastText() !== 'Imported "Plain" (1 request)' || toastIsError()) problems.push('plain collection toast: "' + toastText() + '"');
    else notes.push('plain collection, no active environment: toast only');

    // 4) not a Postman or Jawab file, and a v1 collection
    const n4 = App.collections.length;
    doImport([]);
    if (App.collections.length !== n4 || dialog() || toastText() !== 'Import failed: Not a Jawab, Postman or OpenAPI file.' || !toastIsError()) problems.push('[] import: "' + toastText() + '"');
    else notes.push('[] refused with the exact toast');
    doImport({ requests: [], order: [] });
    if (App.collections.length !== n4 || toastText() !== 'Import failed: This is a Postman v1 collection. In Postman, export it as Collection v2.1 and import that.') problems.push('v1 import: "' + toastText() + '"');

    // 5) a Jawab export, imported as before
    const src = App.collections[0], n5 = App.collections.length;
    doImport(exportDoc(src));
    if (App.collections.length !== n5 + 1 || App.collections[n5].name !== src.name || dialog() || toastText() !== 'Imported "' + src.name + '" (' + countRequests(src) + (countRequests(src) === 1 ? ' request)' : ' requests)')) problems.push('Jawab export import: "' + toastText() + '" ' + App.collections.length);
    else notes.push('Jawab export imported as before');

    // 6) an OpenAPI file that does not say where the API runs: asked for, a bad address refused, a skipped one left out
    const api = (extra) => Object.assign({
      openapi: '3.1.0', info: { title: 'Smoke open' }, security: [{ login: [] }],
      paths: { '/books/{book_id}': { get: { summary: 'Read it', tags: ['books'] } } },
      components: { securitySchemes: { login: { type: 'oauth2', flows: { password: { tokenUrl: 'token', scopes: {} } } } } }
    }, extra);
    const baseUrl = () => { const e = App.envs[App.envs.length - 1]; const row = e.vars.find((v) => v.key === 'baseUrl'); return row ? row.value : null; };
    const ok = () => document.querySelector('#modal-root .modal-foot .btn.primary').click();
    App.activeEnv = '';
    App.globals = [{ key: 'book_id', value: '9', enabled: true }];
    doImport(api());
    const field = $('openapi-address'), said = dialogText() || '', made = App.collections[App.collections.length - 1];
    if (!field || document.activeElement !== field) problems.push('OpenAPI: no focused address field: ' + said);
    else {
      if (made.name !== 'Smoke open' || made.items[0].items[0].request.url !== '{{baseUrl}}/books/{{book_id}}') problems.push('OpenAPI tree: ' + JSON.stringify(made));
      for (const want of ['Imported "Smoke open" from OpenAPI', '1 request in 1 folder', 'Fill in before sending: login', 'requests may use their values: book_id', 'such as {{book_id}}: 1', 'put it in login']) if (!said.includes(want)) problems.push('OpenAPI dialog lacks "' + want + '": ' + said);
      field.value = 'not an address'; ok();
      if (!dialog() || $('openapi-address-error').textContent !== 'Enter an address that starts with http:// or https://' || baseUrl() !== null) problems.push('OpenAPI: a bad address was not refused');
      field.value = 'localhost:8000'; ok();
      if (dialog() || baseUrl() !== 'http://localhost:8000') problems.push('OpenAPI: the address was not saved: ' + baseUrl());
      else notes.push('OpenAPI: the address is asked for, checked and saved');
    }
    closeDialog();
    doImport(api({ servers: [{ url: '/v2' }] }));
    if (!(dialogText() || '').includes('Jawab adds /v2 to this address.')) problems.push('OpenAPI: the path that is added is not shown: ' + dialogText());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (dialog() || baseUrl() !== null || App.collections[App.collections.length - 1].name !== 'Smoke open') problems.push('OpenAPI: closing without an address: ' + baseUrl());
    else notes.push('OpenAPI: closed without an address, no baseUrl is stored');
    closeDialog();
    doImport(api({ servers: [{ url: 'https://api.example.com/v1/' }] }));
    if ($('openapi-address') || baseUrl() !== 'https://api.example.com/v1' || !dialogText().includes('Requests go to https://api.example.com/v1')) problems.push('OpenAPI with a server: ' + baseUrl());
    closeDialog();
    const far = 'https://api.example.com.' + ['a', 'b', 'c'].map((c) => c.repeat(60)).join('.') + '.evil.test';
    doImport(api({ servers: [{ url: far }], paths: { '/a': { get: { servers: [{ url: far + '2' }], security: [{ o: [] }] } } }, components: { securitySchemes: { o: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: far + '3/t' } } } } } }));
    const box = document.querySelector('#modal-root .modal-body');
    for (const want of ['Requests go to ' + far, 'Requests that go to another server, ' + far + '2: 1', 'o_clientSecret is sent to another address: ' + far + '3/t']) if (!(dialogText() || '').includes(want)) problems.push('OpenAPI: a long host is cut: ' + dialogText());
    if (!box || box.scrollWidth > box.clientWidth) problems.push('OpenAPI: a long host runs out of the dialog: ' + (box && box.scrollWidth + ' > ' + box.clientWidth));
    else notes.push('OpenAPI: a long host is shown whole');
    closeDialog();
    doImport(api());
    App.applyEnvironmentsDoc(JSON.parse(JSON.stringify({ envs: App.envs, globals: App.globals, activeEnv: App.activeEnv }))); // another program changed the file
    $('openapi-address').value = 'localhost:8000'; ok();
    if (dialog() || baseUrl() !== 'http://localhost:8000') problems.push('OpenAPI: the address was lost when the environments were reloaded: ' + baseUrl());
    else notes.push('OpenAPI: the address is saved after the environments were reloaded');
    closeDialog();
    App.globals = before.globals;
    const n6 = App.collections.length;
    for (const [text, want] of [['{"swagger":"2.0"}', 'This is a Swagger 2.0 file. Convert it to OpenAPI 3 and import that.'], ['{"openapi":"3.2.0"}', 'This OpenAPI version is not supported yet. Jawab reads 3.0 and 3.1.'], ['openapi: 3.0.0', 'This is a YAML file. Export it as JSON and import that.']]) {
      Collections.importFile({ name: 'smoke.json', text });
      if (App.collections.length !== n6 || dialog() || toastText() !== 'Import failed: ' + want || !toastIsError()) problems.push(text + ': "' + toastText() + '"');
    }
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  // leave things as found: later steps expect the earlier envs, active environment and collections
  closeDialog();
  App.envs.length = before.envs;
  App.activeEnv = before.active;
  App.globals = before.globals;
  App.collections.length = before.cols;
  App.expanded = before.expanded;
  Envs.reload(); Collections.render(); ReqUI.refreshUrlTooltip();
  App.saveEnvs(); App.saveCollections(); App.saveWorkspace();
  await Data.flush();
  return { problems, notes };
}

// Runs inside the renderer, after smokeImport: the Learn tab. Ends on Collections with App.learn, App.collections and the
// sidebar width, the editor request and the history as it found them.
async function smokeLearn() {
  const problems = [], notes = [];
  const $ = (id) => document.getElementById(id);
  const click = (id) => { if ($(id)) $(id).click(); else problems.push('missing #' + id); };
  const shown = (id) => !!$(id) && $(id).offsetParent !== null;
  const searchFor = (q) => { $('sb-search').value = q; $('sb-search').dispatchEvent(new Event('input', { bubbles: true })); };
  try {
    for (const id of ['sb-tab-learn', 'sb-learn', 'learn-card']) if (!$(id)) return { problems: ['missing #' + id], notes };
    const before = { lang: I18n.lang(), done: App.learn.done['first-api'], collections: App.collections, width: $('sidebar').getBoundingClientRect().width, request: JSON.stringify(App.req) };

    click('sb-tab-learn');
    if (!shown('sb-learn') || shown('sb-collections') || shown('sb-search')) problems.push('Learn tab: pane not shown, or the search box not hidden');
    click('sb-tab-collections');
    if (!shown('sb-collections') || !shown('sb-search')) problems.push('back on Collections the search box is missing');

    click('sb-tab-learn');
    App.setLang('en');
    const steps = document.querySelectorAll('#sb-learn [id^="learn-step-"]');
    if (steps.length !== 5) problems.push('expected 5 steps, got ' + steps.length);
    const progress = () => $('learn-progress').textContent;
    if (progress() !== '0 of 5 done') problems.push('progress: "' + progress() + '"');
    if (!shown('learn-start') || shown('learn-again')) problems.push('with nothing done: Start lesson must show and Start again must not');
    if ($('learn-lang-en') || $('learn-lang-ar')) problems.push('the lesson still has its own language buttons');

    // the lesson follows the interface's language
    App.setLang('ar');
    const content = $('learn-content');
    if (content.hasAttribute('lang') || content.hasAttribute('dir') || getComputedStyle(content).direction !== 'rtl') problems.push('Arabic: the pane does not follow the page');
    if (content.querySelector('h2').textContent !== LESSON.title.ar || $('learn-step-send').textContent.indexOf(LESSON.steps[0].text.ar.title) < 0 || progress() !== 'اكتمل 0 من 5') problems.push('Arabic pane: ' + content.textContent);
    await Data.flush();
    const ws = await window.api.storeRead('workspace');
    if (ws.lang !== 'ar' || !ws.learn || 'lang' in ws.learn) problems.push('workspace.json: lang ' + ws.lang + ', learn ' + JSON.stringify(ws.learn));
    else notes.push('the lesson follows the interface into Arabic, and keeps no language of its own');
    App.setLang('en');
    if (progress() !== '0 of 5 done' || content.querySelector('h2').textContent !== LESSON.title.en) problems.push('back to English: ' + content.textContent);

    App.learn.done['first-api'] = ['filter'];
    Learn.render();
    const hidden = () => [...document.querySelectorAll('#learn-step-filter .visually-hidden')].filter((e) => e.offsetParent !== null).map((e) => e.textContent).join();
    if (progress() !== '1 of 5 done' || hidden() !== 'Done') problems.push('one step done: "' + progress() + '", hidden text "' + hidden() + '"');
    if (!shown('learn-again') || shown('learn-start')) problems.push('with a step done: Start again must show and Start lesson must not');
    click('learn-again');
    if (progress() !== '0 of 5 done' || hidden() !== '' || App.learn.done['first-api'].length) problems.push('Start again did not clear: "' + progress() + '"');
    else notes.push('a done step shows, and Start again clears it');
    if (document.activeElement !== $('learn-start')) problems.push('focus was lost after Start again');

    for (const lang of ['en', 'ar']) {
      App.setLang(lang);
      Sidebar.setWidth(200);
      const side = $('sidebar').getBoundingClientRect();
      const bad = [...document.querySelectorAll('#sb-tabs .tab')].filter((t) => { const r = t.getBoundingClientRect(); return t.scrollWidth > t.clientWidth || r.left < side.left || r.right > side.right; });
      if (Math.round(side.width) !== 200 || bad.length) problems.push('at ' + side.width + ' px these tab labels overflow: ' + bad.map((t) => t.textContent));
      if ($('sb-learn').scrollWidth > $('sb-learn').clientWidth) problems.push('the Learn pane overflows at 200 px (' + lang + ')');
    }
    App.setLang('en');
    click('sb-tab-collections');
    if ($('sb-collections').scrollWidth > $('sb-collections').clientWidth) problems.push('the Collections pane overflows at 200 px');
    Sidebar.setWidth(before.width);

    App.collections = [];
    Collections.render();
    if (!shown('learn-from-empty-en') || !shown('learn-from-empty-ar')) problems.push('no lesson links with no collections');
    if ($('sb-collections').scrollWidth > $('sb-collections').clientWidth) problems.push('the lesson links overflow the Collections pane');
    searchFor('nothing matches this');
    if ($('learn-from-empty-en') || $('learn-from-empty-ar')) problems.push('lesson link shown for a search with no match');
    searchFor('');
    click('learn-from-empty-ar');
    if (!shown('sb-learn') || I18n.lang() !== 'ar' || App.lang !== 'ar') problems.push('the Arabic lesson link did not open Learn in Arabic: ' + I18n.lang());
    if (document.activeElement !== $('sb-tab-learn')) problems.push('focus was lost after the lesson link');
    click('sb-tab-collections');
    click('learn-from-empty-en');
    if (!shown('sb-learn') || I18n.lang() !== 'en') problems.push('the English lesson link did not open Learn in English: ' + I18n.lang());
    else notes.push('empty Collections links to Learn, in English and in Arabic');

    const practice = await window.api.practiceStart();
    if (!practice || !String(practice.origin).startsWith('http://127.0.0.1:')) problems.push('practiceStart: ' + JSON.stringify(practice));
    else notes.push('practice server at ' + practice.origin);
    if (JSON.stringify(App.req) !== before.request) problems.push('the request in the editor changed');

    // ---- the lesson card
    const origin = practice.origin;
    const kept = { history: App.history, linked: App.linkedItemId, fromMcp: App.mcpFromHistory, expanded: Object.assign({}, App.expanded) };
    const words = LEARN_TEXT.en;
    // the lesson's texts as they are shown: with the buttons and tabs they name
    const stepText = (id, lang = 'en') => Object.fromEntries(Object.entries(LESSON.steps.find((s) => s.id === id).text[lang]).map(([k, v]) => [k, UIText.fillNames(lang, v)]));
    const learnText = (lang, key) => UIText.fillNames(lang, LEARN_TEXT[lang][key]);
    // the sentence names the Send button by the very words the button shows
    const namesSend = (what) => {
      const words = $('send-btn').textContent, quoted = I18n.lang() === 'ar' ? '«' + words + '»' : words;
      check(shown('send-btn') && words === UIText.TEXT[I18n.lang()]['request.send'] && $('learn-card-text').textContent.includes(quoted), what + ': the lesson does not name the Send button "' + words + '": ' + $('learn-card-text').textContent);
    };
    const check = (ok, what) => { if (!ok) problems.push('learn-card: ' + what); return ok; };
    const waitFor = async (fn, what) => {
      for (const end = Date.now() + 4000; Date.now() < end;) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); }
      return check(false, 'timed out waiting for ' + what);
    };
    const url = () => $('url-input').value;
    const type = (v) => { $('url-input').value = v; $('url-input').dispatchEvent(new Event('input', { bubbles: true })); };
    const blank = () => { App.linkedItemId = null; Editor.load(normalizeRequest({}), null); }; // a new, empty request: nothing to lose
    const cardText = () => $('learn-card').textContent;
    const result = () => $('learn-card-result').textContent;
    const ticked = () => App.learn.done['first-api'].join();
    const open = (id) => click('learn-step-' + id);
    // a new load number, not just the step's id: the step may be open already
    const openAndWait = async (id) => { const was = Learn.loadNumber(); open(id); await waitFor(() => Learn.current() === id && Learn.loadNumber() !== was && url().startsWith(origin), 'step ' + id); };
    const send = async () => {
      const n = App.history.length;
      click('send-btn');
      await waitFor(() => App.history.length > n && $('send-btn').textContent === UIText.TEXT[I18n.lang()]['request.send'], 'a send to finish');
    };
    const sent = (path, status) => [{ method: 'GET', url: origin + path }, { ok: true, status }];
    const focused = () => document.activeElement.id || document.activeElement.tagName;
    // both buttons of a prompt are described by its question, so that it is read out with them
    const described = (what, ...buttons) => {
      const question = $('editor-prompt').querySelector('span[id]');
      check(!!question.id && document.querySelectorAll('#' + question.id).length === 1 && buttons.every((b) => !!$(b) && $(b).getAttribute('aria-describedby') === question.id), what + ': buttons not described by the question');
      return question.id;
    };
    const status = () => $('resp-status').textContent;
    const ring = (id) => {
      $(id).focus();
      const s = getComputedStyle($(id));
      check(s.outlineStyle === 'solid' && s.outlineWidth === '2px' && s.outlineOffset === '2px', 'focus ring on #' + id + ': ' + s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineOffset);
    };
    const currentRows = () => [...document.querySelectorAll('#sb-learn [aria-current]')].map((e) => e.id + '=' + e.getAttribute('aria-current')).join();
    const promptSays = (lang, what) => {
      const p = $('editor-prompt'), w = LEARN_TEXT[lang];
      described(what, 'replace-btn', 'replace-cancel');
      check(!p.hasAttribute('lang') && !p.hasAttribute('dir') && getComputedStyle(p).direction === (lang === 'ar' ? 'rtl' : 'ltr'), what + ': the prompt does not follow the page');
      check(!!$('replace-btn') && p.querySelector('span').textContent === w.replaceAsk && $('replace-btn').textContent === w.replace && $('replace-cancel').textContent === w.cancel, what + ': prompt words: ' + p.textContent);
    };
    // success looks different from an instruction: its own colour and a check mark that is not read out
    const contrast = (el) => {
      const rgb = (s) => s.match(/[\d.]+/g).map(Number);
      const lum = (c) => c.slice(0, 3).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      let back = el;
      while (rgb(getComputedStyle(back).backgroundColor)[3] === 0) back = back.parentElement;
      const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(rgb(getComputedStyle(back).backgroundColor))];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    const looksDone = (yes, what) => {
      const el = $('learn-card-result'), mark = getComputedStyle(el, '::before').content;
      const probe = document.createElement('i');
      probe.style.color = 'var(--ok)';
      el.parentElement.appendChild(probe);
      const green = getComputedStyle(el).color === getComputedStyle(probe).color;
      probe.remove();
      if (yes) check(green && mark === '"\u2713" / ""' && contrast(el) >= 4.5, what + ': success look, colour ' + getComputedStyle(el).color + ', mark ' + mark + ', contrast ' + contrast(el).toFixed(2));
      else check(!green && mark === 'none', what + ': looks like success, mark ' + mark);
    };

    App.history = [];
    App.setLang('en');
    App.learn.done['first-api'] = [];
    App.collections = [];
    Learn.render();
    Collections.render();
    click('sb-tab-learn');
    check(!shown('learn-card'), 'shown before any step is opened');
    check($('learn-card-result').getAttribute('aria-live') === 'polite', 'the result is not a polite live region');

    // an unsaved request with a URL is protected
    App.linkedItemId = null;
    type('https://example.com/mine');
    $('learn-step-send').focus();
    open('send');
    await waitFor(() => $('replace-btn'), 'the Replace prompt');
    check(!shown('learn-card'), 'shown before Replace was chosen');
    check(document.activeElement === $('replace-cancel'), 'the Replace prompt did not take the focus');
    click('replace-cancel');
    check(document.activeElement === $('learn-step-send'), 'Cancel did not give the focus back');
    check(url() === 'https://example.com/mine' && !shown('learn-card'), 'Cancel did not keep the request: ' + url());

    // the prompt speaks the interface's language, also when that changes while it is open
    App.setLang('ar');
    open('send');
    await waitFor(() => $('replace-btn'), 'the Arabic Replace prompt');
    promptSays('ar', 'Arabic');
    App.setLang('en');
    promptSays('en', 'switched to English');
    const firstQuestion = described('the first prompt', 'replace-btn', 'replace-cancel');
    click('replace-cancel');
    open('send');
    await waitFor(() => $('replace-btn'), 'another prompt');
    check(described('the second prompt', 'replace-btn', 'replace-cancel') !== firstQuestion, 'two prompts share a question id');
    // the Cancel that ask() made is bound to a message of its own: the lesson's words still win
    App.setLang('ar');
    promptSays('ar', 'switched to Arabic while open');
    App.setLang('en');
    promptSays('en', 'switched back to English');
    // cleared by something else while it holds the focus: the address box takes it
    const clearedBy = async (what, action) => {
      open('send');
      await waitFor(() => $('replace-btn'), 'the prompt before ' + what);
      if (!$('replace-cancel')) return;
      $('replace-cancel').focus();
      await action();
      check(!$('replace-btn') && focused() === 'url-input', what + ': focus on ' + focused());
    };
    await clearedBy('a cleared prompt', () => Editor.clearPrompt());
    await clearedBy('an outside reload', async () => { await Data.flush(); await App.applyExternal('environments'); });
    await clearedBy('the MCP gate', () => {
      App.mcpFromHistory = 'smoke';
      check(Editor.mcpGate('http://smoke.invalid/', 'url', 'mcp.sendAnyway', () => {}), 'the MCP gate did not ask');
      described('the MCP prompt', 'mcp-confirm', 'mcp-confirm-cancel');
    });
    App.setLang('ar'); // the question of the MCP gate is not the lesson's to word
    check(!!$('mcp-confirm-cancel') && $('mcp-confirm-cancel').textContent === UIText.TEXT.ar['common.cancel'] && !$('editor-prompt').textContent.includes(LEARN_TEXT.ar.replaceAsk), 'the MCP prompt after a change of language: ' + $('editor-prompt').textContent);
    App.setLang('en');
    Editor.clearPrompt();
    App.mcpFromHistory = null;
    open('send');
    await waitFor(() => $('replace-btn'), 'the Replace prompt again');
    App.setLang('ar'); // its buttons still work after their words change
    promptSays('ar', 'Arabic, before Replace');
    $('replace-btn').focus(); // as a keyboard user: the button goes away with the prompt
    click('replace-btn');
    check(url() === origin + '/books' && shown('learn-card'), 'Replace did not load step 1: ' + url());
    check(document.activeElement === $('learn-card'), 'focus was lost after Replace');
    namesSend('step 1 in Arabic');
    App.setLang('en');
    namesSend('step 1 in English');
    check($('learn-card').getAttribute('aria-describedby') === 'learn-card-text learn-card-result', 'the card is not described by its words');
    check(currentRows() === 'learn-step-send=step', 'the open step is not marked: ' + currentRows());
    check(cardText().includes('Step 1 of 5: ' + stepText('send').title) && cardText().includes(stepText('send').task), 'step 1 text: ' + cardText());
    check(!shown('learn-do') && !shown('learn-next') && !shown('learn-retry') && result() === '', 'step 1 shows a button or a result it should not');
    click('learn-close');
    check(!shown('learn-card') && url() === origin + '/books' && Learn.current() === null, 'close did not hide the card and keep the request');
    check(document.activeElement === $('learn-step-send'), 'focus after close is not on the step');
    check(currentRows() === '', 'a closed step is still marked: ' + currentRows());

    // an untouched saved request is replaced without asking
    App.collections = [{ id: 'smoke_lc', name: 'Smoke lesson', items: [{ id: 'smoke_lr', type: 'request', name: 'Mine', request: normalizeRequest({ url: 'http://example.com/saved' }) }] }];
    Collections.render();
    Editor.load(App.collections[0].items[0].request, 'smoke_lr');
    await openAndWait('send');
    check(!$('replace-btn'), 'asked before replacing an untouched saved request');
    check(focused() === 'learn-card', 'opening a step from its row: focus on ' + focused());
    const probe3 = document.createElement('i');
    probe3.style.background = 'var(--bg-3)';
    document.body.appendChild(probe3);
    $('learn-step-send').blur();
    check(getComputedStyle($('learn-step-send')).backgroundColor === getComputedStyle(probe3).backgroundColor, 'the open row is not highlighted');
    probe3.remove();
    check(contrast($('send-btn')) >= 4.5, 'Send text contrast ' + contrast($('send-btn')).toFixed(2));
    ring('send-btn');

    await send();
    check(ticked() === 'send' && progress() === '1 of 5 done', 'step 1 not ticked: ' + progress());
    check(result().includes(stepText('send').explain) && !cardText().includes(stepText('send').task), 'no explanation after step 1: ' + cardText());
    looksDone(true, 'step 1 done');
    check(result().startsWith(words.success + ' '), 'success is not said in words: ' + result());
    ring('learn-next');
    check(shown('learn-next') && !shown('learn-do'), 'buttons after step 1');
    check(App.history.length === 1, 'history entries after step 1: ' + App.history.length);

    $('learn-next').focus();
    click('learn-next');
    await waitFor(() => Learn.current() === 'filter', 'Next');
    check(!$('replace-btn') && url() === origin + '/books', 'Next asked or did not load step 2: ' + url());
    check(document.activeElement === $('learn-card'), 'focus was lost after Next');
    check(status() === 'No response yet' && !/"title"/.test($('resp-content').textContent), 'the last response stayed on a new step: ' + status());
    check(currentRows() === 'learn-step-filter=step', 'the open step after Next: ' + currentRows());
    await send();
    check(result() === stepText('filter').hint && ticked() === 'send' && cardText().includes(stepText('filter').task), 'unchanged step 2 should give the hint and no tick: ' + cardText());
    App.setLang('ar'); // in the middle of a step: the step, its result and the ticks stay
    check(Learn.current() === 'filter' && result() === stepText('filter', 'ar').hint && ticked() === 'send' && cardText().includes(stepText('filter', 'ar').task) && progress() === 'اكتمل 1 من 5', 'mid-step in Arabic: ' + cardText());
    App.setLang('en');
    check(Learn.current() === 'filter' && result() === stepText('filter').hint && ticked() === 'send', 'mid-step back in English: ' + cardText());
    looksDone(false, 'a hint');

    type('ftp://example.com/x'); // refused as INVALID before it goes anywhere
    const wasCard = cardText();
    click('send-btn');
    await waitFor(() => $('send-btn').textContent === 'Send', 'the refused send');
    check(cardText() === wasCard && /only http/.test(document.querySelector('#resp-pane').textContent), 'an INVALID send changed the card: ' + cardText());

    type(origin + '/books?author=x'); // still the practice server: no question
    await openAndWait('filter'); // the open step again restores its request
    await waitFor(() => url() === origin + '/books' && result() === '', 'the restored step 2');
    check(!$('replace-btn'), 'reloading the open step asked');

    const entries = App.history.length;
    await send();
    ring('learn-do');
    click('learn-do');
    check(url() === origin + '/books?author=Taha' && App.history.length === entries + 1 && Learn.current() === 'filter', 'Do it for me: ' + url());
    const filled = (lang) => result() === learnText(lang, 'filled') && !$('learn-card-result').classList.contains('warn-text') && !$('learn-card-result').classList.contains('success-text');
    check(filled('en'), 'Do it for me says: ' + result());
    check(focused() === 'learn-do' && /^200/.test(status()), 'Do it for me moved the focus or cleared the response: ' + focused() + ', ' + status());
    App.setLang('ar');
    check(filled('ar'), 'Do it for me in Arabic: ' + result());
    App.setLang('en');
    await send();
    check(ticked() === 'send,filter' && result().includes(stepText('filter').explain) && !shown('learn-do'), 'step 2 not done: ' + cardText());

    // late results for a step that is no longer open
    App.learn.done['first-api'] = ['filter'];
    Learn.render();
    const second = cardText();
    Learn.onResult('send', ...sent('/nothing', 404));
    check(ticked() === 'filter' && cardText() === second, 'a late hint was not ignored');
    Learn.onResult('send', ...sent('/books', 200));
    check(ticked() === 'send,filter' && cardText() === second, 'a late done result: ' + ticked() + ' / ' + cardText());
    Learn.onResult('filter', ...sent('/books', 200));
    check(cardText() === second && ticked() === 'send,filter', 'a later wrong result changed a done card');

    // Arabic in place, keeping the result
    App.setLang('ar');
    const card = $('learn-card');
    check(!card.hasAttribute('lang') && !card.hasAttribute('dir') && getComputedStyle(card).direction === 'rtl' && result().includes(stepText('filter', 'ar').explain), 'Arabic card: ' + cardText());
    const isolated = [...card.querySelectorAll('bdi[dir="ltr"]')].map((e) => e.textContent);
    check(isolated.includes('?') && isolated.includes('[]'), 'code not isolated in Arabic: ' + isolated.join('|'));
    check($('learn-close').getAttribute('aria-label') === LEARN_TEXT.ar.close, 'close label in Arabic');
    App.setLang('en');
    check(getComputedStyle(card).direction === 'ltr' && result().includes(stepText('filter').explain), 'back to English: ' + cardText());

    for (const [id, path] of [['error', '/books/99'], ['create', '/books'], ['token', '/me']]) {
      await openAndWait(id);
      if (id === 'token') {
        await send();
        check(result() === stepText(id).hint, 'no hint after the first 401: ' + result());
      }
      click('learn-do');
      check(url() === origin + path, 'Do it for me in step ' + id + ': ' + url());
      await send();
      check(result().includes(stepText(id).explain), 'step ' + id + ' not done: ' + result());
    }
    check(progress() === '5 of 5 done' && result().includes(words.finished) && !shown('learn-next'), 'finished lesson: ' + progress() + ' / ' + cardText());
    looksDone(true, 'the finished lesson');

    // the whole lesson again, in Arabic from start to finish
    App.setLang('ar');
    click('learn-again');
    for (const { id, solution } of LESSON.steps) {
      await openAndWait(id);
      if (id === 'token') {
        await send();
        check(result() === stepText(id, 'ar').hint, 'Arabic: no hint after the first 401: ' + result());
      }
      if (solution) click('learn-do');
      await send();
      check(result().includes(stepText(id, 'ar').explain), 'Arabic: step ' + id + ' not done: ' + result());
    }
    check(progress() === 'اكتمل 5 من 5' && result().includes(LEARN_TEXT.ar.finished) && !shown('learn-next'), 'the lesson finished in Arabic: ' + progress() + ' / ' + cardText());
    App.setLang('en');
    check(progress() === '5 of 5 done' && result().includes(words.finished), 'the finished lesson back in English: ' + cardText());

    const finishedShown = () => result().includes(words.finished) && !shown('learn-next');
    // replaying a finished lesson: a step before the last still offers Next
    await openAndWait('error');
    await openAndWait('filter');
    Learn.onResult('filter', ...sent('/books?author=Taha', 200));
    check(shown('learn-next') && !result().includes(words.finished), 'replay of step 2: ' + cardText());
    // the tick that completes the fifth step may land on any step
    App.learn.done['first-api'] = ['send', 'error', 'create', 'token'];
    Learn.render();
    await openAndWait('error');
    await openAndWait('filter');
    Learn.onResult('filter', ...sent('/books?author=Taha', 200));
    check(finishedShown() && result().includes(stepText('filter').explain), 'step 2 completed the lesson: ' + cardText());

    // the last step with others unfinished offers Next, which opens the first of them
    App.learn.done['first-api'] = [];
    await openAndWait('token');
    Learn.onResult('token', ...sent('/me', 200));
    check(shown('learn-next') && !cardText().includes(words.finished), 'last step with others unfinished: ' + cardText());
    click('learn-next');
    await waitFor(() => Learn.current() === 'send', 'the first unfinished step');

    // saving keeps the lesson open; unsaved edits to the saved copy are protected
    click('save-btn');
    document.querySelector('.modal .btn.primary').click();
    check(!!App.linkedItemId && shown('learn-card') && Learn.current() === 'send', 'saving closed the lesson');
    type(origin + '/books?mine=1');
    open('filter');
    await waitFor(() => $('replace-btn'), 'the prompt for an edited saved practice request');
    promptSays('en', 'the edited saved request');
    // the app's own prompts are not the lesson's to word or to clear
    if ($('replace-cancel')) $('replace-cancel').focus();
    Editor.guarded(() => {});
    check(!!$('discard-btn') && /Discard unsaved changes/.test($('editor-prompt').textContent), 'the Discard prompt: ' + $('editor-prompt').textContent);
    App.setLang('ar');
    check(!!$('discard-cancel') && $('discard-cancel').textContent === UIText.TEXT.ar['common.cancel'] && $('editor-prompt').textContent.includes(UIText.TEXT.ar['editor.discardQuestion']), 'the Discard prompt in Arabic: ' + $('editor-prompt').textContent);
    App.setLang('en');
    check(focused() === 'discard-cancel', 'the Discard prompt did not take the focus: focus on ' + focused());
    Editor.clearPrompt();
    check(focused() === 'url-input', 'a prompt taken away left the focus on ' + focused());
    open('filter');
    await waitFor(() => $('replace-btn'), 'the prompt again for the edited request');
    click('replace-cancel');
    check(url() === origin + '/books?mine=1' && Learn.current() === 'send', 'Cancel on the saved practice request');
    Editor.guarded(() => {});
    Learn.leave();
    check(!!$('discard-btn'), 'leaving the lesson cleared the Discard prompt');
    Editor.clearPrompt();

    // an address of the person's own, typed over an open step, is not replaced silently
    App.linkedItemId = null;
    blank();
    await openAndWait('filter');
    const asks = async (what, address, action) => {
      type(address);
      action();
      if (!(await waitFor(() => $('replace-btn'), 'the prompt: ' + what))) return;
      click('replace-cancel');
      check(url() === address && shown('learn-card') && Learn.current() === 'filter', what + ': Cancel did not keep the address and the card: ' + url());
    };
    await asks('another step', 'https://example.com/mine', () => open('error'));
    await asks('Do it for me', 'https://example.com/mine', () => click('learn-do'));
    type('https://example.com/mine');
    click('learn-do');
    await waitFor(() => $('replace-btn'), 'the prompt before Replace for Do it for me');
    $('replace-btn').focus();
    click('replace-btn');
    check(focused() === 'learn-do' && result() === learnText('en', 'filled'), 'Do it for me through Replace: focus on ' + focused() + ', ' + result());
    await asks('a look-alike host', origin + '@example.com/books', () => open('error')); // parses to example.com
    await asks('an address with a variable', origin + '/books?a={{b}}', () => open('filter'));
    Learn.onResult('filter', ...sent('/books?author=Taha', 200));
    await asks('Next', 'https://example.com/mine', () => click('learn-next'));
    type('https://example.com/mine');
    open('error');
    await waitFor(() => $('replace-btn'), 'the prompt before Replace');
    if ($('replace-btn')) click('replace-btn');
    check(Learn.current() === 'error' && url() === origin + '/books/1', 'Replace did not open the step: ' + url());
    // closing the card, or leaving the lesson, takes the lesson's prompt with it
    for (const [what, action] of [['close', () => click('learn-close')], ['another request', () => Editor.load(normalizeRequest({ url: 'https://example.com/other' }), null)]]) {
      blank();
      await openAndWait('filter');
      type('https://example.com/mine');
      open('error');
      await waitFor(() => $('replace-btn'), 'the prompt before ' + what);
      action();
      check(!$('replace-btn') && !shown('learn-card'), what + ': the lesson prompt is still open');
    }
    blank();
    await openAndWait('send');
    check(!$('replace-btn'), 'asked about a blank request');
    // no address is not the same as nothing to lose
    const noAddress = { method: 'POST', url: '', headers: [{ key: 'x-mine', value: '1', enabled: true }], body: { mode: 'raw', rawType: 'json', raw: '{"mine": true}' } };
    for (const [what, model] of [['method, header and body', noAddress], ['a token only', { auth: { type: 'bearer', token: 'mine' } }]]) {
      Editor.load(normalizeRequest(model), null);
      const mine = JSON.stringify(App.req);
      open('send');
      if (!(await waitFor(() => $('replace-btn'), 'the prompt for a request with no address: ' + what))) continue;
      click('replace-cancel');
      check(JSON.stringify(App.req) === mine && !shown('learn-card'), 'Cancel did not keep the request with no address: ' + what);
    }
    blank();

    // the first tick hides Start lesson: the focus moves to that step
    App.learn.done['first-api'] = [];
    Learn.render();
    $('learn-start').focus();
    click('learn-start');
    await waitFor(() => Learn.current() === 'send' && url() === origin + '/books', 'Start lesson');
    check(focused() === 'learn-card', 'Start lesson: focus on ' + focused());
    $('learn-start').focus(); // back on the button while the step is open
    await send();
    check(!shown('learn-start') && document.activeElement === $('learn-step-send'), 'focus after Start lesson went away: ' + (document.activeElement.id || document.activeElement.tagName));

    // a short card scrolls to the result and Next, or at least to Next
    const inCard = (id) => {
      const c = $('learn-card').getBoundingClientRect(), r = $(id).getBoundingClientRect();
      return r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
    };
    const need = $('learn-next').getBoundingClientRect().bottom - $('learn-card-result').getBoundingClientRect().top;
    for (const [height, both] of [[need + 8, true], [44, false]]) {
      blank();
      await openAndWait('send');
      $('learn-card').style.maxHeight = height + 'px';
      $('learn-card').scrollTop = 0;
      Learn.onResult('send', ...sent('/books', 200));
      check(inCard('learn-next') && (!both || inCard('learn-card-result')), 'a card ' + Math.round(height) + ' px high does not show ' + (both ? 'the result and Next' : 'Next'));
    }
    $('learn-card').style.maxHeight = '';

    // anything else opened in the editor closes the card
    const closedBy = async (what, expected, action) => {
      await openAndWait('error');
      await action();
      check(!shown('learn-card') && Learn.current() === null && url() === expected, what + ': card ' + (shown('learn-card') ? 'still shown' : 'hidden') + ', url ' + url());
    };
    App.linkedItemId = null;
    blank();
    await closedBy('a history entry', App.history[0].request.url, () => document.querySelector('#history-list .hist-row').click());
    blank();
    await closedBy('a saved request', 'http://example.com/saved', () => Collections.open('smoke_lr'));
    await closedBy('a cURL import', 'http://example.com/curl', () => {
      click('import-curl');
      $('curl-input').value = 'curl http://example.com/curl';
      document.querySelector('.modal .btn.primary').click();
    });
    notes.push('the lesson card: all five steps, prompt, hints, late results, Arabic, closing');

    App.history = kept.history;
    App.linkedItemId = kept.linked;
    App.mcpFromHistory = kept.fromMcp;
    App.expanded = kept.expanded;
    App.req = JSON.parse(before.request);
    ReqUI.refreshAll();
    HistoryUI.render();
    App.saveHistory();
    App.saveCollections();
    App.touch();

    App.collections = before.collections;
    App.setLang(before.lang);
    App.learn.done['first-api'] = before.done;
    Learn.render();
    Collections.render();
    click('sb-tab-collections');
    App.saveWorkspace();
    await Data.flush();
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

/** Smoke: the practice server does not start, then starts slowly. The bridge call is frozen in the page, so it is replaced here. */
async function smokeLearnOffline(wc) {
  const problems = [], notes = [];
  const practiceStart = (handler) => {
    ipcMain.removeHandler('practice-start');
    ipcMain.handle('practice-start', (e) => { trustedSender(e); return handler(); });
  };
  const real = () => host.call('practiceStart');
  const run = async (body) => {
    const found = await wc.executeJavaScript(`(async () => {
      const problems = [];
      const $ = (id) => document.getElementById(id);
      const shown = (id) => !!$(id) && $(id).offsetParent !== null;
      const url = () => $('url-input').value;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const check = (ok, what) => { if (!ok) problems.push('learn-card: ' + what); };
      const waitFor = async (fn, what) => { for (const end = Date.now() + 4000; Date.now() < end;) { if (fn()) return; await sleep(20); } check(false, 'timed out waiting for ' + what); };
      try { ${body} } catch (e) { problems.push('learn-card: ' + (e && e.stack || e)); }
      return problems;
    })()`);
    problems.push(...found);
  };
  try {
    practiceStart(() => { throw new Error('smoke: the practice server cannot start'); });
    await run(`
      window.__smokeBefore = { request: JSON.stringify(App.req), lang: I18n.lang() };
      App.setLang('en');
      $('sb-tab-learn').click();
      $('url-input').value = 'https://example.com/keep'; $('url-input').dispatchEvent(new Event('input', { bubbles: true }));
      $('learn-step-send').click();
      await waitFor(() => shown('learn-card'), 'the no-server card');
      check(document.activeElement === $('learn-card') && $('learn-card-result').getAttribute('aria-live') === 'off', 'the no-server card: focus on ' + (document.activeElement.id || document.activeElement.tagName) + ', live ' + $('learn-card-result').getAttribute('aria-live'));
      check($('learn-card-result').textContent === LEARN_TEXT.en.noServer && shown('learn-retry'), 'no-server card: ' + $('learn-card').textContent);
      App.setLang('ar');
      check($('learn-card-result').textContent === LEARN_TEXT.ar.noServer && $('learn-retry').textContent === LEARN_TEXT.ar.retry && shown('learn-retry'), 'no-server card in Arabic: ' + $('learn-card').textContent);
      App.setLang('en');
      check(!shown('learn-do') && !shown('learn-next') && !$('replace-btn') && url() === 'https://example.com/keep', 'a failed start touched the editor');
      $('learn-close').click();
      check(!shown('learn-card') && url() === 'https://example.com/keep', 'close on the no-server card');
      $('learn-step-send').click();
      await waitFor(() => shown('learn-retry'), 'the no-server card again');
    `);
    let tries = 0;
    practiceStart(() => { tries++; throw new Error('smoke: the practice server still cannot start'); });
    await run(`
      const retry = $('learn-retry'), result = $('learn-card-result');
      retry.focus();
      retry.click();
      check(retry.getAttribute('aria-disabled') === 'true' && result.textContent === '', 'Try again: not disabled, or the message was not taken away to be announced again');
      retry.click(); // ignored while it tries
      await waitFor(() => result.textContent === LEARN_TEXT.en.noServer, 'the message after a second failure');
      check(result.getAttribute('aria-live') === 'polite', 'a second failure is not announced');
      check(retry.getAttribute('aria-disabled') !== 'true' && document.activeElement === retry, 'after the second failure: disabled ' + retry.getAttribute('aria-disabled') + ', focus on ' + (document.activeElement.id || document.activeElement.tagName));
    `);
    if (tries !== 1) problems.push('learn-card: Try again asked for the server ' + tries + ' times');
    practiceStart(async () => { await new Promise((r) => setTimeout(r, 200)); return real(); });
    await run(`
      $('learn-retry').focus();
      $('learn-retry').click();
      await waitFor(() => $('replace-btn'), 'the prompt after Try again');
      check(!shown('learn-card'), 'the no-server card is still up beside the prompt');
      check(document.activeElement === $('replace-cancel'), 'the prompt after Try again did not take the focus');
      $('replace-cancel').click();
      check(!shown('learn-card') && document.activeElement === $('url-input'), 'after Cancel: card ' + shown('learn-card') + ', focus on ' + (document.activeElement.id || document.activeElement.tagName));
      $('learn-step-send').click();
      await waitFor(() => $('replace-btn'), 'the prompt again');
      $('replace-btn').click();
      check(Learn.current() === 'send' && url().endsWith('/books') && !shown('learn-retry'), 'Try again did not open the step: ' + url());

      $('learn-step-filter').click();
      Editor.load(normalizeRequest({ url: 'https://example.com/other' }), null);
      await sleep(350);
      check(Learn.current() === null && !shown('learn-card') && url() === 'https://example.com/other' && !$('replace-btn'), 'another request did not cancel the pending step: ' + url());

      $('learn-step-filter').click();
      $('learn-step-error').click();
      await waitFor(() => $('replace-btn'), 'the prompt for the last click');
      $('replace-btn').click();
      await sleep(350);
      check(Learn.current() === 'error' && url().endsWith('/books/1') && !$('replace-btn'), 'the last click did not win: ' + url());

      $('learn-close').click();
      App.req = JSON.parse(window.__smokeBefore.request); ReqUI.refreshAll(); App.touch();
      App.setLang(window.__smokeBefore.lang);
      $('sb-tab-collections').click();
      await Data.flush();
    `);
    ipcMain.removeHandler('send-request');
    ipcMain.handle('send-request', async (e, payload) => { trustedSender(e); await new Promise((r) => setTimeout(r, 500)); return host.call('sendRequest', payload); });
    await run(`
      const history = App.history.slice(), done = App.learn.done['first-api'];
      App.learn.done['first-api'] = []; Learn.render();
      Editor.load(normalizeRequest({}), null);
      $('learn-step-send').click();
      await waitFor(() => Learn.current() === 'send', 'step 1');
      $('send-btn').click();
      $('learn-step-send').click(); // reopened before the answer is back
      await waitFor(() => $('send-btn').textContent === 'Send', 'the slow answer');
      check(App.learn.done['first-api'].join() === 'send', 'the older send did not tick its step');
      check($('learn-card-result').textContent === '' && !shown('learn-next'), 'the older answer landed on the fresh card: ' + $('learn-card').textContent);
      $('learn-close').click();
      App.history = history; HistoryUI.render(); App.saveHistory();
      App.learn.done['first-api'] = done; Learn.render(); App.saveWorkspace();
      await Data.flush();
    `);
    await run(`
      const history = App.history.slice(), done = App.learn.done['first-api'], globals = JSON.stringify(App.globals);
      App.learn.done['first-api'] = []; Learn.render();
      Editor.load(normalizeRequest({}), null);
      $('learn-step-send').click();
      await waitFor(() => Learn.current() === 'send', 'step 1');
      App.req.extract = [{ variable: 'smokeLate', source: 'status', expr: '', scope: 'globals', enabled: true }];
      const entries = App.history.length;
      $('send-btn').click();
      $('learn-step-filter').click();
      await waitFor(() => Learn.current() === 'filter', 'step 2');
      check($('resp-status').textContent === 'No response yet', 'a new step while sending: ' + $('resp-status').textContent);
      await waitFor(() => $('send-btn').textContent === 'Send', 'the slow answer');
      await sleep(50);
      check($('resp-status').textContent === 'No response yet' && $('resp-vars').hidden, 'the answer to the earlier step is shown: ' + $('resp-status').textContent);
      check(App.history.length === entries + 1 && App.learn.done['first-api'].join() === 'send', 'the earlier send: history ' + (App.history.length - entries) + ', done ' + App.learn.done['first-api']);
      check($('learn-card-result').textContent === '' && $('send-btn').classList.contains('primary'), 'step 2 took the earlier answer: ' + $('learn-card').textContent);
      check(App.globals.some((g) => g.key === 'smokeLate' && g.value === '200'), 'the earlier send did not set its variable');
      $('send-btn').click(); // the next send is shown again
      await waitFor(() => /^200/.test($('resp-status').textContent), 'the next answer');
      $('learn-close').click();
      App.globals = JSON.parse(globals); App.saveEnvs();
      App.history = history; HistoryUI.render(); App.saveHistory();
      App.learn.done['first-api'] = done; Learn.render(); App.saveWorkspace();
      await Data.flush();
    `);
    // a send that hides the focused Do it for me passes the focus on; it must not fall to the page
    await run(`
      const history = App.history.slice(), done = App.learn.done['first-api'];
      for (const [others, next] of [[[], 'learn-next'], [['send', 'error', 'create', 'token'], 'learn-close']]) {
        App.learn.done['first-api'] = others.slice(); Learn.render();
        Editor.load(normalizeRequest({}), null);
        $('learn-step-filter').click();
        await waitFor(() => Learn.current() === 'filter', 'step 2');
        $('learn-do').focus();
        $('learn-do').click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
        await waitFor(() => $('learn-card-result').classList.contains('success-text'), 'step 2 done');
        check(document.activeElement === $(next), 'focus after the send hid Do it for me: ' + (document.activeElement.id || document.activeElement.tagName) + ', wanted ' + next);
        $('learn-close').click();
      }
      App.history = history; HistoryUI.render(); App.saveHistory();
      App.learn.done['first-api'] = done; Learn.render(); App.saveWorkspace();
      await Data.flush();
    `);
    // the "changed by MCP" mark follows the request that was sent, not the one in the editor when its answer arrives
    await run(`
      const history = App.history.slice(), done = App.learn.done['first-api'], globals = JSON.stringify(App.globals);
      let n = 0;
      for (const mcp of [true, false]) for (const late of [true, false]) {
        const what = (mcp ? 'MCP' : 'ordinary') + ' request, ' + (late ? 'late answer' : 'answer in time');
        App.globals = JSON.parse(globals);
        Editor.load(normalizeRequest({}), null);
        $('learn-step-send').click();
        await waitFor(() => Learn.current() === 'send', 'step 1');
        App.mcpFromHistory = mcp ? 'smoke-late-' + (++n) : null;
        App.req.extract = [{ variable: 'smokeMark', source: 'status', expr: '', scope: 'globals', enabled: true }];
        $('send-btn').click();
        if (mcp) { await waitFor(() => $('mcp-confirm'), 'the MCP question'); $('mcp-confirm').click(); }
        if (late) { $('learn-step-filter').click(); await waitFor(() => Learn.current() === 'filter', 'step 2'); check(!App.mcpFromHistory, what + ': the new step kept the MCP source'); }
        await waitFor(() => $('send-btn').textContent === 'Send', 'the slow answer');
        const row = App.globals.find((g) => g.key === 'smokeMark');
        check(!!row && (row.modifiedBy === 'mcp') === mcp, what + ': mark is ' + (row ? row.modifiedBy : 'no variable'));
        $('learn-close').click();
      }
      App.mcpFromHistory = null; Editor.load(normalizeRequest({}), null);
      App.globals = JSON.parse(globals); App.saveEnvs();
      App.history = history; HistoryUI.render(); App.saveHistory();
      App.learn.done['first-api'] = done; Learn.render(); App.saveWorkspace();
      await Data.flush();
    `);
    // a short window gives the request pane more room; a tall one keeps the answer's
    const win = BrowserWindow.fromWebContents(wc), size = win.getContentSize();
    for (const [height, min] of [[600, '200px'], [800, '260px']]) {
      win.setContentSize(900, height);
      await run(`
        await waitFor(() => Math.abs(window.innerHeight - ${height}) < 40, 'a window ${height} px high');
        Editor.load(normalizeRequest({}), null);
        $('learn-step-send').click();
        await waitFor(() => Learn.current() === 'send', 'step 1');
        const got = getComputedStyle($('resp-pane')).minHeight;
        check(got.includes('${min}'), 'response minimum at ' + window.innerHeight + ' px: ' + got);
        $('learn-close').click();
      `);
    }
    win.setContentSize(...size);
    // a panel as narrow as a new VS Code gives (552 px: its own side bar and Chat are open): everything a lesson names stays in view
    const least = win.getMinimumSize(), before = await wc.executeJavaScript("document.getElementById('sidebar').offsetWidth");
    win.setMinimumSize(400, 400);
    win.setContentSize(552, 636); // as high as a maximised VS Code leaves on a 768 px screen
    await run(`
      await waitFor(() => Math.abs(window.innerWidth - 552) < 20, 'a window 552 px wide');
      Editor.load(normalizeRequest({}), null);
      $('learn-step-create').click();
      await waitFor(() => Learn.current() === 'create', 'step 4');
      const edge = window.innerWidth;
      const tab = (name) => [...document.querySelectorAll('#req-tabs .tab')].find((t) => t.textContent.startsWith(name)).click();
      const wide = (el, min, what) => { const r = el.getBoundingClientRect(); check(r.width >= min && r.right <= edge + 1, what + ' at 552 px: ' + Math.round(r.width) + ' px wide, ends at ' + Math.round(r.right) + ' of ' + Math.round(edge)); };
      wide($('method-select'), 80, 'method');
      wide($('url-input'), 215, 'address');
      for (const id of ['send-btn', 'save-btn', 'saveas-btn', 'env-manage', 'import-curl', 'copy-curl', 'feedback']) wide($(id), 30, id);
      document.querySelectorAll('#req-tabs .tab').forEach((t) => wide(t, 20, t.textContent + ' tab'));
      [...document.querySelectorAll('#req-tabs .tab')].find((t) => t.textContent.startsWith('Params')).click();
      document.querySelectorAll('#req-panels .panel:not([hidden]) .kv-row input[type=text]').forEach((el, i) => wide(el, 60, 'Params box ' + (i + 1)));
      const boxes = (what) => { const all = [...document.querySelectorAll('#req-panels .panel:not([hidden]) .kv-row > *')].filter((el) => el.offsetParent && el.offsetWidth); check(all.length > 3, what + ': no table to measure'); const pane = $('req-panels'); check(pane.scrollWidth <= pane.clientWidth, what + ' at 552 px: ' + pane.scrollWidth + ' px wide in ' + pane.clientWidth); all.forEach((el) => wide(el, 1, what + ' ' + (el.className || el.tagName))); };
      tab('Vars'); boxes('Vars');
      tab('Headers'); boxes('Headers');
      Editor.load(normalizeRequest({ method: 'POST', url: 'https://example.com', body: { mode: 'formdata', formdata: [{ enabled: true, key: 'a', value: 'b', type: 'text' }] } }), null);
      tab('Body'); boxes('Form data');
      $('learn-step-create').click();
      await waitFor(() => !!$('replace-btn'), 'the question over a form request');
      $('replace-btn').click();
      const side = $('sidebar'), bar = $('sb-resizer'), stored = Store.get('sidebarPx', null);
      bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      check(Store.get('sidebarPx', null) === stored, 'a click on the sidebar edge saved the narrow width: ' + Store.get('sidebarPx', null));
      // step 5 with its longest words, after the 401: the Token box and Do it for me are both in view without scrolling
      for (const lang of ['en', 'ar']) {
        App.setLang(lang);
        $('learn-step-token').click();
        await waitFor(() => Learn.current() === 'token', 'step 5');
        Learn.onResult('token', buildSpec(App.req), { ok: true, status: 401 });
        tab('Params');
        const whole = Math.round($('resp-pane').getBoundingClientRect().bottom - $('split').getBoundingClientRect().bottom);
        check(whole <= 1, 'the answer (' + lang + ') at 552 x 636 px runs ' + whole + ' px below the window');
        const row = document.querySelector('#req-panels .panel:not([hidden]) input[placeholder=Key]').getBoundingClientRect();
        check(row.bottom <= $('req-panels').getBoundingClientRect().bottom + 1, 'the first Params row (' + lang + ') at 552 x 636 px is cut');
        tab('Auth');
        $('auth-type').value = 'bearer'; $('auth-type').dispatchEvent(new Event('change', { bubbles: true }));
        const inside = (el, box, what) => { const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(); check(r.height > 0 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1, what + ' (' + lang + ') at 552 px: ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ' in ' + Math.round(b.top) + '-' + Math.round(b.bottom)); };
        inside([...document.querySelectorAll('#req-panels .panel:not([hidden]) input')].find((el) => el.offsetParent), $('req-panels'), 'Token box');
        inside($('learn-do'), $('learn-card'), 'Do it for me');
        inside($('req-pane'), $('split'), 'request pane');
        Editor.load(normalizeRequest({}), null);
      }
      App.setLang('en');
      // Jawab reopened in mid-lesson: the request is back without its card. Untouched, it is replaced without a question; changed, Jawab asks.
      const step = LESSON.steps[2], origin = (await window.api.practiceStart()).origin;
      Editor.load(lessonRequest(step, origin, false), null);
      $('learn-step-create').click();
      await waitFor(() => Learn.current() === 'create' || !!$('replace-btn'), 'a step over an untouched lesson request');
      check(!$('replace-btn'), 'asked to replace an untouched lesson request');
      Editor.load(lessonRequest(step, origin, false), null);
      $('url-input').value += '23'; $('url-input').dispatchEvent(new Event('input', { bubbles: true }));
      $('learn-step-create').click();
      await waitFor(() => !!$('replace-btn') || Learn.current() === 'create', 'a step over a changed lesson request');
      check(!!$('replace-btn'), 'a changed lesson request was replaced without asking');
      // Enter in the address sends; while the request is out, a second Enter does not cancel it
      $('replace-cancel').click();
      Editor.load(lessonRequest(LESSON.steps[0], origin, false), null);
      const enter = () => $('url-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      enter();
      check($('send-btn').textContent === 'Cancel', 'Enter in the address did not send');
      enter();
      await waitFor(() => $('send-btn').textContent === 'Send', 'the answer to Enter');
      check($('resp-pane').textContent.includes('200'), 'Enter in the address twice: ' + $('resp-pane').textContent.slice(0, 60));
      Editor.load(normalizeRequest({}), null);
    `);
    win.setMinimumSize(...least);
    win.setContentSize(...size);
    await run(`await waitFor(() => document.getElementById('sidebar').offsetWidth === ${before}, 'the sidebar back at its own width');`);
    notes.push('no server: said so, Try again opened the step; the last click wins; an older answer leaves a reopened step alone');
  } finally {
    practiceStart(real);
    ipcMain.removeHandler('send-request');
    ipcMain.handle('send-request', (e, payload) => { trustedSender(e); return host.call('sendRequest', payload); });
  }
  return { problems, notes };
}

// Runs in the main process, after smokeGraphql: another process (a second store instance) changes the data files with expectedRev,
// exactly as the MCP server does, and the running UI must pick it up.
async function smokeExternal(wc, ext) {
  const problems = [], notes = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => wc.executeJavaScript(code);
  const waitFor = async (code, ms) => { for (let i = 0; i < (ms || 5000) / 50; i++) { if (await js(code)) return true; await sleep(50); } return false; };
  const toasts = async () => js('window.__toasts.slice()');
  const mutate = async (name, fn) => { // read-modify-write with expectedRev, like an external tool
    const cur = await ext.readWithRev(name);
    const doc = cur.data || (name === 'collections' ? { collections: [] } : name === 'environments' ? { envs: [], globals: [], activeEnv: '' } : { entries: [] });
    fn(doc);
    await ext.write(name, doc, { expectedRev: cur.rev });
  };
  try {
    await js(`(async () => {
      await Data.flush();
      window.__toasts = [];
      const orig = window.toast;
      window.toast = function (m, k) { const out = orig.apply(this, arguments); window.__toasts.push(document.getElementById('toast').textContent); return out; };
      const col = App.collections.find((c) => c.items.some((n) => n.type === 'request'));
      const req = col.items.find((n) => n.type === 'request');
      App.expanded[col.id] = true;
      Editor.load(req.request, req.id);
      Collections.render();
      window.__linked = req.id;
    })()`);
    await sleep(900); // the app's own writes (and their file events) must NOT raise "Updated by an external tool"
    if ((await toasts()).some((m) => /external/i.test(m))) problems.push('own writes were reported as external changes: ' + (await toasts()).join(' | '));
    const linked = await js('window.__linked');
    const urlBox = "document.getElementById('url-input').value", dirty = "!document.getElementById('dirty-dot').hidden";

    // 1) collections: new collection appears in the tree; the linked request (editor clean) is reloaded
    await mutate('collections', (d) => {
      d.collections.push({ id: 'c_ext', name: 'External collection', items: [{ type: 'request', id: 'r_ext', name: 'ext req', request: { method: 'GET', url: 'http://ext/new' } }] });
      const find = (items) => { for (const n of items) { if (n.id === linked) return n; if (n.items) { const r = find(n.items); if (r) return r; } } return null; };
      for (const c of d.collections) { const n = find(c.items); if (n) n.request.url = '{{base}}/changed-externally'; }
    });
    if (!(await waitFor(`!!document.querySelector('#collections-tree .tree-row[data-id="c_ext"]')`))) problems.push('tree did not show the externally added collection');
    else notes.push('external collection shown in the tree');
    if (!(await waitFor(`${urlBox} === '{{base}}/changed-externally'`, 2000))) problems.push('clean editor did not reload the externally changed request (url: ' + (await js(urlBox)) + ')');
    else if (await js(dirty)) problems.push('dirty dot shown after reloading a clean editor');
    else notes.push('clean linked editor reloaded');
    if (!(await toasts()).includes('Updated by an external tool')) problems.push('toast "Updated by an external tool" missing: ' + (await toasts()).join(' | '));
    else notes.push('toast shown');

    // 2) the editor has unsaved edits: they must survive an external change to the same request (dirty dot stays)
    await js(`(() => { const u = document.getElementById('url-input'); u.value = 'http://my-local-edit/'; u.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await mutate('collections', (d) => {
      d.collections.push({ id: 'c_ext2', name: 'External two', items: [] });
      const find = (items) => { for (const n of items) { if (n.id === linked) return n; if (n.items) { const r = find(n.items); if (r) return r; } } return null; };
      for (const c of d.collections) { const n = find(c.items); if (n) n.request.url = '{{base}}/changed-again'; }
    });
    if (!(await waitFor(`!!document.querySelector('#collections-tree .tree-row[data-id="c_ext2"]')`))) problems.push('second external collection not shown');
    else if ((await js(urlBox)) !== 'http://my-local-edit/' || !(await js(dirty))) problems.push('dirty editor was overwritten or lost its dirty dot: url=' + (await js(urlBox)) + ' dirty=' + (await js(dirty)));
    else notes.push('dirty editor kept the user edit (dirty dot stays)');
    const expandedOk = await js(`!!App.expanded[App.collections.find((c) => c.items.some((n) => n.id === window.__linked)).id]`);
    if (!expandedOk) problems.push('expanded state lost after the reload');

    // 3) environments: new environment + active environment arrive in the dropdown
    await mutate('environments', (d) => { d.envs.push({ id: 'env_ext', name: 'External env', vars: [{ key: 'extvar', value: '1', enabled: true }, { key: 'extsecret', value: 'hush', enabled: true, secret: true }] }); d.activeEnv = 'env_ext'; });
    if (!(await waitFor(`!!document.querySelector('#env-select option[value="env_ext"]') && document.getElementById('env-select').value === 'env_ext'`))) problems.push('env dropdown did not pick up the external environment / active env');
    else notes.push('env dropdown shows "External env" and selects it');
    if (!(await js(`App.envs.some((e) => e.id === 'env_ext' && e.vars.some((v) => v.key === 'extsecret' && v.secret === true))`))) problems.push('secret flag lost on reload');
    await js(`document.getElementById('env-manage').click()`); // the Manage modal shows secret rows as password inputs with a lock + reveal button
    await sleep(100);
    const mgr = await js(`(() => { const item = [...document.querySelectorAll('.env-item')].find((b) => b.textContent.indexOf('External env') === 0); if (item) item.click();
      const rows = [...document.querySelectorAll('.env-modal .kv-row:not(.kv-head)')]; const row = rows.find((r) => { const k = r.querySelector('input[type=text]'); return k && k.value === 'extsecret'; });
      const out = { found: !!row, pw: !!(row && row.querySelector('input[type=password]')), lock: !!(row && row.querySelector('.kv-lock.on')) };
      if (row && row.querySelector('.kv-reveal')) { row.querySelector('.kv-reveal').click(); const v = row.querySelector('.kv-val input'); out.revealed = !!v && v.type === 'text' && v.value === 'hush'; }
      const overlay = document.querySelector('.overlay'); if (overlay) overlay.querySelector('.icon-btn').click(); return out; })()`);
    if (!mgr.found || !mgr.pw || !mgr.lock || !mgr.revealed) problems.push('env manager secret row wrong: ' + JSON.stringify(mgr));
    else notes.push('env manager: secret row = password input + lock + reveal');

    // 4) history entry written by the MCP server is tagged
    await mutate('history', (d) => { d.entries.unshift({ id: 'h_ext', ts: Date.now(), request: { method: 'GET', url: 'http://ext/hist' }, status: 200, timeMs: 5, sizeBytes: 1, source: 'mcp' }); });
    if (!(await waitFor(`!!document.querySelector('#history-list .hist-row[data-id="h_ext"] .mcp-tag')`))) problems.push('history row with the MCP tag not shown');
    else notes.push('history row tagged "MCP"');

    // 4b) a request marked by the MCP server: banner, confirm click before sending to a new host, saving in the app clears the marks
    await js(`(() => { const u = document.getElementById('url-input'); u.value = 'http://127.0.0.1:1/mcp-target'; u.dispatchEvent(new Event('input', { bubbles: true })); window.__hist0 = App.history.length; })()`);
    await mutate('collections', (d) => {
      const find = (items) => { for (const n of items) { if (n.id === linked) return n; if (n.items) { const r = find(n.items); if (r) return r; } } return null; };
      for (const c of d.collections) { const n = find(c.items); if (n) { n.modifiedBy = 'mcp'; n.modifiedAt = Date.now(); n.previousHost = 'before.example'; n.previousTokenHost = null; } }
    });
    if (!(await waitFor(`!document.getElementById('mcp-banner').hidden && /Edited by MCP/.test(document.getElementById('mcp-banner').textContent)`))) problems.push('"Edited by MCP" banner not shown for a marked request');
    else notes.push('MCP banner shown for a marked request');
    await js(`document.getElementById('send-btn').click()`);
    if (!(await waitFor(`!!document.getElementById('mcp-confirm')`, 2000))) problems.push('no confirm step before sending a marked request to a new host');
    else {
      await sleep(200);
      if ((await js('App.history.length')) !== (await js('window.__hist0'))) problems.push('the marked request was sent before the confirm click');
      await js(`document.getElementById('mcp-confirm-cancel').click()`);
      await sleep(200);
      if ((await js('App.history.length')) !== (await js('window.__hist0'))) problems.push('Cancel still sent the request');
      await js(`document.getElementById('send-btn').click()`);
      await waitFor(`!!document.getElementById('mcp-confirm')`, 2000);
      await js(`document.getElementById('mcp-confirm').click()`);
      if (!(await waitFor('App.history.length === window.__hist0 + 1', 20000))) problems.push('"Send anyway" did not send');
      else notes.push('confirm step: Cancel does not send, "Send anyway" does');
    }
    await js(`(() => { App.req.auth.type = 'oauth2'; App.req.auth.tokenUrl = 'http://127.0.0.1:1/token'; App.req.auth.clientId = 'c'; ReqUI.refreshAll(); document.getElementById('oauth-get').click(); })()`);
    if (!(await waitFor(`!!document.getElementById('mcp-confirm')`, 2000))) problems.push('no confirm step before "Get new token" for a marked request');
    else { await js(`document.getElementById('mcp-confirm-cancel').click()`); notes.push('"Get new token" asks first too'); }
    await js(`(() => { App.req.auth.type = 'none'; ReqUI.refreshAll(); })()`);
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
    if (!(await waitFor(`document.getElementById('mcp-banner').hidden`, 2000))) problems.push('banner still shown after saving in the app');
    let still = true;
    for (let i = 0; i < 40 && still; i++) { await sleep(100); still = JSON.stringify(await ext.read('collections')).includes('"modifiedBy"'); } // the save is debounced (400 ms)
    if (still) problems.push('modifiedBy still on disk after saving in the app: ' + (await toasts()).slice(-3).join(' | '));
    else notes.push('saving in the app clears the MCP marks');

    // 4c) R2: variables changed by MCP, MCP-sent history entries, a confirm bound to what was confirmed, scheme counts
    {
      const histN = () => js('App.history.length');
      const confirmText = () => js(`(document.getElementById('mcp-confirm-text') || {}).textContent || ''`);
      const click = (id) => js(`document.getElementById('${id}').click()`);
      await mutate('environments', (d) => { d.globals.push({ key: 'mbase', value: 'http://127.0.0.1:1', enabled: true, modifiedBy: 'mcp', modifiedAt: 111, previousValue: 'http://127.0.0.1:2' }); });
      if (!(await waitFor(`App.globals.some((g) => g.key === 'mbase')`))) problems.push('R2-H1: the externally added marked variable did not arrive');
      await js(`Editor.load({ method: 'GET', url: '{{mbase}}/v' }, null)`);
      if (!(await waitFor(`!document.getElementById('mcp-banner').hidden && /Edited by MCP/.test(document.getElementById('mcp-banner').textContent) && /mbase/.test(document.getElementById('mcp-banner').textContent)`, 2000))) problems.push('R2-H1: banner does not name the MCP-changed variable: ' + (await js(`document.getElementById('mcp-banner').textContent`)));
      else notes.push('R2-H1 banner names the MCP-changed variable');
      let n0 = await histN();
      await click('send-btn');
      const t1 = await confirmText();
      if (!/mbase \(was: http:\/\/127\.0\.0\.1:2\)/.test(t1) || !/127\.0\.0\.1:1/.test(t1)) problems.push('R2-H1: confirm text wrong: "' + t1 + '"');
      await sleep(200);
      if ((await histN()) !== n0) problems.push('R2-H1: a request using an MCP-changed variable was sent before the confirm click');
      // R2-L4: an external reload while the prompt is open removes the prompt (it was built from state that changed)
      await mutate('environments', (d) => { const g = d.globals.find((x) => x.key === 'mbase'); g.value = 'http://127.0.0.1:3'; g.modifiedAt = 222; });
      if (!(await waitFor(`!document.getElementById('mcp-confirm')`, 3000))) problems.push('R2-L4: the confirm prompt survived an external reload');
      // The prompt goes away when the reload starts; the new value arrives a moment later. Wait for it, or the in-memory change below can be overwritten by the reload still in flight.
      if (!(await waitFor(`(App.globals.find((x) => x.key === 'mbase') || {}).value === 'http://127.0.0.1:3'`, 5000))) problems.push('R2-L4: the externally changed value did not arrive');
      else notes.push('R2-L4 prompt cleared by an external reload');
      // R2-L4: the click confirms what was prompted; if the marks / target changed meanwhile the prompt comes back instead of sending
      await click('send-btn');
      await js(`(() => { const g = App.globals.find((x) => x.key === 'mbase'); g.value = 'http://127.0.0.1:4'; g.modifiedAt = 333; })()`); // changed between prompt and click (no reload event)
      n0 = await histN();
      await click('mcp-confirm');
      await sleep(250);
      if ((await histN()) !== n0 || !(await js(`!!document.getElementById('mcp-confirm')`))) problems.push('R2-L4: the stale confirm click sent the request / did not re-prompt');
      else notes.push('R2-L4 stale confirm re-prompts instead of sending');
      await click('mcp-confirm');
      if (!(await waitFor(`App.history.length === ${n0 + 1}`, 20000 /* a refused connection can take seconds on a busy Windows machine */))) problems.push('R2-H1: the re-confirmed send did not go out: ' + (await js(`JSON.stringify({ hist: App.history.length, last: (App.history[0] || {}).url, btn: document.getElementById('send-btn').className + '|' + document.getElementById('send-btn').textContent, prompt: (document.getElementById('mcp-confirm-text') || {}).textContent || null, mbase: App.globals.filter((g) => g.key === 'mbase'), status: (document.getElementById('resp-status') || {}).textContent || null })`)));
      await click('send-btn');
      await sleep(250);
      if (await js(`!!document.getElementById('mcp-confirm')`)) problems.push('R2-H1: an already confirmed target asked again');
      await waitFor(`!document.getElementById('send-btn').classList.contains('danger')`, 4000);
      // editing the variable in the environments manager clears the mark (and the banner)
      await click('env-manage');
      const cleared = await js(`(() => { const g = [...document.querySelectorAll('.env-item')].find((b) => b.textContent === 'Globals'); if (g) g.click();
        const row = [...document.querySelectorAll('.env-modal .kv-row:not(.kv-head)')].find((r) => { const k = r.querySelector('input[type=text]'); return k && k.value === 'mbase'; });
        const marked = !!row && row.classList.contains('mcp-mod');
        const v = row && row.querySelector('.kv-val input'); if (v) { v.value = 'http://127.0.0.1:1'; v.dispatchEvent(new Event('input', { bubbles: true })); }
        const overlay = document.querySelector('.overlay'); if (overlay) overlay.querySelector('.icon-btn').click();
        return { marked, now: !!App.globals.find((x) => x.key === 'mbase').modifiedBy, banner: document.getElementById('mcp-banner').hidden }; })()`);
      if (!cleared.marked || cleared.now || !cleared.banner) problems.push('R2-H1: env manager mark / clear wrong: ' + JSON.stringify(cleared));
      else notes.push('R2-H1 env manager shows the mark; editing the row clears it and the banner');
      n0 = await histN();
      await click('send-btn');
      if (!(await waitFor(`App.history.length === ${n0 + 1}`, 20000))) problems.push('R2-H1: a request using a reviewed variable still asked for a confirm');
      await waitFor(`!document.getElementById('send-btn').classList.contains('danger')`, 4000);

      // history entry sent by MCP: banner + the same confirm; an entry the app wrote shows neither
      await mutate('history', (d) => { d.entries.unshift({ id: 'h_mcp2', ts: Date.now(), request: { method: 'GET', url: 'http://127.0.0.1:1/from-mcp-history' }, status: 200, timeMs: 5, sizeBytes: 1, source: 'mcp' }); });
      if (!(await waitFor(`!!document.querySelector('#history-list .hist-row[data-id="h_mcp2"]')`))) problems.push('R2-H1: MCP history row not shown');
      await js(`document.querySelector('#history-list .hist-row[data-id="h_mcp2"]').click()`);
      await sleep(100);
      if (await js(`!!document.getElementById('discard-btn')`)) await click('discard-btn');
      if (!(await waitFor(`document.getElementById('url-input').value === 'http://127.0.0.1:1/from-mcp-history' && !document.getElementById('mcp-banner').hidden`, 2000))) problems.push('R2-H1: loading an MCP history entry did not show the banner');
      n0 = await histN();
      await click('send-btn');
      if (!(await waitFor(`!!document.getElementById('mcp-confirm')`, 2000)) || !/sent by an MCP client/.test(await confirmText())) problems.push('R2-H1: no confirm for a loaded MCP history entry');
      else notes.push('R2-H1 loaded MCP history entry: banner + confirm');
      await sleep(150);
      if ((await histN()) !== n0) problems.push('R2-H1: an MCP history entry was re-sent before the confirm click');
      // R2-M3: Fetch schema is gated too
      await js(`(() => { App.req.method = 'POST'; App.req.body.mode = 'graphql'; ReqUI.refreshAll(); })()`);
      await click('mcp-confirm-cancel');
      await click('gql-fetch');
      if (!(await waitFor(`!!document.getElementById('mcp-confirm')`, 2000)) || !/Fetch schema anyway/.test(await js(`document.getElementById('mcp-confirm').textContent`))) problems.push('R2-M3: "Fetch schema" is not gated');
      else notes.push('R2-M3 Fetch schema asks first');
      await click('mcp-confirm-cancel');
      // the entry the app wrote itself: no banner
      await js(`(() => { const row = [...document.querySelectorAll('#history-list .hist-row')].find((r) => !r.querySelector('.mcp-tag')); row.click(); })()`);
      await sleep(100);
      if (await js(`!!document.getElementById('discard-btn')`)) await click('discard-btn');
      if (!(await waitFor(`document.getElementById('mcp-banner').hidden`, 2000))) problems.push('R2-H1: banner shown for a history entry the app wrote itself');
      // R2-hardening: the confirm compares the scheme (a downgrade on the same host asks again)
      await mutate('collections', (d) => {
        const find = (items) => { for (const n of items) { if (n.id === linked) return n; if (n.items) { const r = find(n.items); if (r) return r; } } return null; };
        for (const c of d.collections) { const n = find(c.items); if (n) { n.modifiedBy = 'mcp'; n.modifiedAt = 444; n.previousHost = 'https://127.0.0.1:1'; n.previousTokenHost = null; } }
      });
      await waitFor(`!!(App.collections[0] && JSON.stringify(App.collections).includes('"previousHost":"https://127.0.0.1:1"'))`, 3000);
      await js(`Editor.load(findNode(App.collections, window.__linked).node.request, window.__linked)`);
      const gate = await js(`({ down: Editor.mcpGate('http://127.0.0.1:1/x', 'url', 'mcp.sendAnyway', function () {}), same: (Editor.clearPrompt(), Editor.mcpGate('https://127.0.0.1:1/x', 'url', 'mcp.sendAnyway', function () {})) })`);
      await js(`Editor.clearPrompt()`);
      if (!gate.down || gate.same) problems.push('R2-hardening: https -> http on the same host did not ask / the unchanged scheme asked: ' + JSON.stringify(gate));
      else notes.push('R2-hardening scheme downgrade asks, same origin does not');
      await js(`Editor.save()`); await sleep(100);
    }

    // 5) conflict: a local change is pending when an external write lands -> external wins, the user is told, nothing stale is written
    await js(`(() => { window.__toasts.length = 0; App.globals.push({ key: 'localonly', value: 'x', enabled: true }); App.saveEnvs(); })()`);
    await mutate('environments', (d) => { d.envs.find((e) => e.id === 'env_ext').name = 'External env 2'; });
    if (!(await waitFor(`window.__toasts.some((m) => /was not saved/.test(m))`, 4000))) problems.push('conflict toast missing: ' + (await toasts()).join(' | '));
    else notes.push('conflict toast shown');
    await sleep(700); // let any (wrong) debounced write happen
    const disk = await ext.read('environments');
    if (JSON.stringify(disk).includes('localonly')) problems.push('the stale local change overwrote the external one');
    if (await js(`App.globals.some((g) => g.key === 'localonly')`)) problems.push('local change still in memory after the conflict');
    if (!(await js(`document.querySelector('#env-select option[value="env_ext"]').textContent === 'External env 2'`))) problems.push('external rename not shown after the conflict');
    await js('Data.flush()'); await sleep(300); // nothing of ours may still be queued when the migration check deletes the files
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

/** Smoke: the version text, then an update offered, postponed, offered again, downloaded and "installed" (smokeUpdater, no network). */
async function smokeUpdates(wc) {
  const problems = [], notes = [];
  const js = (code) => wc.executeJavaScript(code);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (expr, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(expr)) return true; await sleep(50); } return false; };
  const barText = `(document.getElementById('update-bar').hidden ? '' : document.getElementById('update-bar').textContent)`;
  const click = (label) => js(`(() => { const b = [...document.querySelectorAll('#update-bar button')].find((x) => x.textContent === ${JSON.stringify(label)}); if (b) b.click(); return !!b; })()`);
  try {
    const shown = await js(`document.getElementById('app-version').textContent`);
    if (shown !== 'v' + app.getVersion()) problems.push('version text is "' + shown + '", expected v' + app.getVersion());
    else notes.push('top bar shows ' + shown);
    if (await js(barText)) problems.push('update bar shown before any check: ' + (await js(barText)));

    await js(`window.api.updateCheck().then(() => true)`);
    if (!(await waitFor(`${barText}.includes('Version 99.0.0 is available')`, 3000))) problems.push('no "available" bar after a check: "' + (await js(barText)) + '"');
    if (!(await click('Later')) || !(await waitFor(`${barText} === ''`, 2000))) problems.push('Later did not hide the bar');
    await js(`window.api.updateCheck().then(() => true)`);
    if (!(await waitFor(`${barText}.includes('Version 99.0.0 is available')`, 3000))) problems.push('a check the user asked for did not bring the bar back after Later');
    else notes.push('update offered, Later hides it, a manual check offers it again');

    if (!(await click('Update'))) problems.push('no Update button');
    if (!(await waitFor(`${barText}.includes('Version 99.0.0 is downloaded')`, 5000))) problems.push('download did not reach "downloaded": "' + (await js(barText)) + '"');
    if (smokeInstalled) problems.push('the update was installed without Restart now being clicked');
    const clicked = await click('Restart now');
    for (let i = 0; i < 40 && !smokeInstalled; i++) await sleep(50);
    if (!clicked || !smokeInstalled) problems.push('Restart now did not start the install');
    else notes.push('Update downloads, Restart now installs');

    if (app.isPackaged) { // the packaged app must carry the real updater and its feed
      try { require.resolve('electron-updater'); } catch { problems.push('electron-updater is missing from the packaged app'); }
      if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) problems.push('app-update.yml is missing from the packaged app');
      else notes.push('packaged: electron-updater and app-update.yml present');
    }
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

/**
 * Gives the smoke window this content width and waits until the page is exactly that wide. A window that somebody minimized or
 * maximized takes no size, and one moved off every screen takes it 16 px too wide, so it is brought back and set again. Now and
 * then the window takes a size and the page keeps its old one; why is not known, so the message records the window's state.
 */
async function smokeResize(win, width, height) {
  let ask = [width, height], got = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (win.isMinimized()) win.restore();
    if (win.isMaximized()) win.unmaximize();
    if (attempt) { win.setPosition(0, 0); await win.webContents.capturePage().catch((e) => console.log('  resize: no picture: ' + e.message)); } // a fresh frame, in case the page waits for one
    win.setContentSize(...ask);
    for (const end = Date.now() + 2000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
      got = await win.webContents.executeJavaScript('[window.innerWidth, window.innerHeight]');
      if (got[0] === width && got[1] === height) {
        if (attempt) console.log('  resize: ' + width + 'x' + height + ' needed ' + (attempt + 1) + ' attempts');
        return [];
      }
    }
    const content = win.getContentSize(); // a frame that was not taken off: ask for that much less
    ask = [width, height].map((want, i) => (attempt && Math.abs(content[i] - ask[i]) <= 32 ? want - (content[i] - ask[i]) : ask[i]));
  }
  return ['the window did not get ' + width + 'x' + height + ': inner ' + got + ', content ' + win.getContentSize() + ', size ' + win.getSize() +
    ', bounds ' + JSON.stringify(win.getBounds()) + ', page ' + await win.webContents.executeJavaScript('document.visibilityState') +
    ', the computer ' + powerMonitor.getSystemIdleState(60) + (win.isMinimized() ? ', minimized' : '') + (win.isMaximized() ? ', maximized' : '') +
    (win.isFocused() ? ', focused' : ', not focused')];
}

/** Smoke: dialogs, saved requests, history and the actions menu with real key presses alone, in both languages. */
async function smokeKeyboard(wc) {
  const problems = [], js = (code) => wc.executeJavaScript(code);
  const CODES = { Tab: 9, Enter: 13, Escape: 27, ' ': 32, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
  const press = async (...names) => {
    for (const name of names) {
      const key = name.replace('Shift+', ''), event = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: CODES[key], modifiers: name === key ? 0 : 8 };
      const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined;
      await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...event });
      await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    }
  };
  // where the focus is: the id of a row, with " button" on its button, else an element's own id, its class or its tag
  const composing = (key) => js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', isComposing: true, bubbles: true, cancelable: true })); 0`);
  const at = () => js(`(() => {
    const el = document.activeElement, row = el.closest('[role="treeitem"]');
    return row ? row.dataset.id + (el === row ? '' : ' ' + el.localName) : el.id || el.className || el.localName;
  })()`);
  await js(`window.keyKept = { collections: App.collections, expanded: App.expanded, history: App.history }; Learn.leave(); Editor.clearPrompt(); 0`);
  wc.debugger.attach();
  try {
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    for (const lang of ['en', 'ar']) {
      const [into, out] = lang === 'en' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
      const check = (ok, what) => { if (!ok) problems.push(lang + ': ' + what); };
      const reaches = async (what, expected, ...names) => { await press(...names); const now = await at(); check(now === expected, what + ': the focus is on "' + now + '", not "' + expected + '"'); };
      const open = (id) => js(`document.querySelector('[data-id="${id}"]').getAttribute('aria-expanded')`);
      await js(`(() => {
        const r = (id) => ({ type: 'request', id, name: id, request: normalizeRequest({ url: 'http://127.0.0.1:1/' + id }) });
        App.setLang('${lang}'); Editor.load(normalizeRequest({}), null);
        App.collections = [{ id: 'k_c', name: 'Shop', items: [{ type: 'folder', id: 'k_f', name: 'Folder', items: [r('k_in')] }, r('k_1'), r('k_2')] }];
        App.expanded = {}; App.history = []; HistoryUI.render();
        App.history = ['h_1', 'h_2', 'h_3'].map((id) => ({ id, ts: Date.now() - (id === 'h_3' ? 864e5 : 0), request: normalizeRequest({ url: 'http://127.0.0.1:1/' + id }), status: 200, timeMs: 1, sizeBytes: 1 }));
        Sidebar.selectTab('Collections'); Collections.render(); HistoryUI.render();
        document.getElementById('import-collection').focus();
      })()`);

      await reaches('Tab into the collections', 'k_c', 'Tab');
      await reaches('Tab to the actions', 'k_c button', 'Tab');
      check(await js(`getComputedStyle(document.activeElement).opacity`) === '1', 'the actions button has the focus but does not show');
      await reaches('Shift+Tab back to the row', 'k_c', 'Shift+Tab');
      await reaches('opening a collection', 'k_c', into);
      check(await open('k_c') === 'true', 'the arrow did not open the collection');
      await reaches('into the collection', 'k_f', into);
      await reaches('into a folder', 'k_in', 'Enter', into);
      await reaches('out to the folder', 'k_f', out);
      await reaches('closing the folder', 'k_f', out);
      check(await open('k_f') === 'false', 'the arrow did not close the folder');
      await reaches('End', 'k_2', 'End');
      await reaches('past the end', 'k_2', 'ArrowDown');
      await reaches('up', 'k_1', 'ArrowUp');
      await reaches('Home', 'k_c', 'Home');
      await reaches('a request opened with Enter', 'k_2', 'End', 'Enter');
      check(await js('App.linkedItemId') === 'k_2', 'Enter did not open the request');
      await js(`App.req.url += '?changed'; ReqUI.refreshAll(); App.touch()`);
      await reaches('the question about unsaved changes', 'discard-cancel', 'ArrowUp', ' ');
      await reaches('its Cancel', 'k_1', 'Enter');
      await reaches('its Discard', 'k_1', ' ', 'Shift+Tab', 'Enter');
      check(await js('App.linkedItemId') === 'k_1', 'Discard did not open the request');

      await js(`document.querySelector('[data-id="k_1"]').focus()`);
      await press('Tab', 'Enter');
      check(await js(`document.activeElement === document.querySelector('.ctx-menu').firstChild`), 'the menu did not take the focus');
      await press('ArrowUp');
      check(await js(`document.activeElement === document.querySelector('.ctx-menu').lastChild`), 'up from the first action is not the last');
      await reaches('Escape in the menu', 'k_1 button', 'Escape');
      await press('Enter', 'Enter'); // Rename
      await js('new Promise((r) => setTimeout(r, 50))');
      check(await at() === 'k_1 input', 'Rename did not take the focus: ' + await at());
      await wc.debugger.sendCommand('Input.insertText', { text: 'Renamed' });
      await reaches('the renamed row', 'k_1', 'Enter');
      check(await js(`App.collections[0].items[1].name`) === 'Renamed', 'the name was not kept');
      await reaches('after a delete', 'k_2', 'Tab', 'Enter', 'End', 'Enter', 'Enter');
      check(await js(`App.collections[0].items.length`) === 2, 'Delete did not remove the request');

      // a save from a row redraws the list under the dialog
      await press('Enter');
      await js(`Collections.openSaveDialog(); 0`);
      for (const key of ['Enter', 'Escape']) { await composing(key); check(await js(`!!document.querySelector('.modal')`), key + ' of an input method closed the save dialog'); }
      await reaches('saving from a row', 'k_2', 'Enter');
      check(await js(`!document.querySelector('.modal')`), 'the save dialog did not close');

      // another program changes the data while a name is typed: nothing is saved yet, and typing goes on
      await press('Tab', 'Enter', 'Enter');
      await js('new Promise((r) => setTimeout(r, 50))');
      await wc.debugger.sendCommand('Input.insertText', { text: 'Half' });
      await js(`App.collections = JSON.parse(JSON.stringify(App.collections)); Collections.render(); new Promise((r) => setTimeout(r, 50))`);
      check(await at() === 'k_2 input' && await js(`findNode(App.collections, 'k_2').node.name`) === 'k_2', 'a redraw ended the rename: ' + await at());
      await wc.debugger.sendCommand('Input.insertText', { text: 'Way' });
      await reaches('the rename after a redraw', 'k_2', 'Enter');
      check(await js(`findNode(App.collections, 'k_2').node.name`) === 'HalfWay', 'the typed name was lost: ' + await js(`findNode(App.collections, 'k_2').node.name`));

      // another program renames the item while its box is open and untouched: leaving the box keeps the new name
      const rename = async () => { await js(`document.querySelector('[data-id="k_2"]').focus()`); await press('Tab', 'Enter', 'Enter'); await js('new Promise((r) => setTimeout(r, 50))'); };
      const outside = (name) => js(`App.collections = JSON.parse(JSON.stringify(App.collections)); findNode(App.collections, 'k_2').node.name = '${name}'; Collections.render(); new Promise((r) => setTimeout(r, 50))`);
      const nameNow = () => js(`findNode(App.collections, 'k_2').node.name`);
      await rename();
      await outside('Outside name');
      check(await js(`document.activeElement.selectionEnd - document.activeElement.selectionStart`) === 12, 'the new name in an untouched box is not all selected');
      await js(`document.getElementById('sb-search').focus()`);
      check(await nameNow() === 'Outside name', 'an untouched rename put back the old name: ' + await nameNow());

      // the row being renamed goes out of the search: the rename is over, and does not come back with the row
      await rename();
      await js(`Collections.setQuery('Outside')`);
      await outside('Other');
      await js(`document.getElementById('sb-search').focus(); Collections.setQuery(''); new Promise((r) => setTimeout(r, 50))`);
      check(await at() === 'sb-search' && await js(`!document.querySelector('.tree-rename')`), 'a rename came back with its row: ' + await at());
      await js(`document.getElementById('sb-search').focus()`);

      // keys that belong to an input method choose a word, and do not end the rename
      await rename();
      await wc.debugger.sendCommand('Input.insertText', { text: 'Word' });
      for (const key of ['Enter', 'Tab', 'Escape']) { await composing(key); check(await at() === 'k_2 input', key + ' of an input method ended the rename'); }
      await rename();
      await wc.debugger.sendCommand('Input.insertText', { text: 'Word' });
      await reaches('the rename after an input method', 'k_2', 'Enter');
      check(await nameNow() === 'Word', 'the name was not kept: ' + await nameNow());

      for (const button of ['saveas-btn', 'env-manage']) {
        await js(`document.getElementById('${button}').focus()`);
        await press('Enter');
        check(await js(`!!document.activeElement.closest('.modal') && !!document.getElementById(document.querySelector('.modal').getAttribute('aria-labelledby')).textContent`), button + ': the dialog has no focus or no name');
        for (const key of ['Tab', 'Shift+Tab']) {
          const seen = new Set();
          for (let n = 0; n < 14; n++) {
            await press(key);
            const where = await js(`(() => { const el = document.activeElement; return el === document.body ? 'body' : el.closest('.modal') ? 'dialog' : 'the page behind: ' + (el.id || el.className); })()`);
            seen.add(where);
          }
          check(seen.has('dialog') && [...seen].every((w) => w === 'dialog' || w === 'body'), button + ', ' + key + ' reached ' + [...seen].join(', '));
        }
        await reaches('closing the dialog of ' + button, button, 'Escape');
      }

      await js(`Sidebar.selectTab('History'); document.getElementById('clear-history').focus()`);
      if (lang === 'en') { // Enter held down asks, and does not confirm. Once: the button goes on asking for 3 seconds
        await js(`document.getElementById('clear-history').focus()`);
        for (const autoRepeat of [false, true, true]) await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', autoRepeat });
        check(await js(`App.history.length`) === 3 && await js(`document.activeElement.classList.contains('confirm')`), 'holding Enter confirmed Clear history, or did not ask');
      }
      const days = await js(`[...document.getElementById('history-list').children].map((g) => g.getAttribute('role') + ' ' + (document.getElementById(g.getAttribute('aria-labelledby')) || {}).textContent + ' ' + g.querySelectorAll('[role="treeitem"]').length)`);
      check(days.length === 2 && /^group (?!undefined).+ 2$/.test(days[0]) && /^group (?!undefined).+ 1$/.test(days[1]), 'the days in the history are not named groups: ' + days.join(', '));
      await reaches('Tab into the history', 'h_1', 'Tab');
      await reaches('down in the history', 'h_2', 'ArrowDown');
      await reaches('deleting an entry', 'h_3', 'Tab', 'Enter');
      check(await js('App.history.length') === 2, 'the entry was not deleted');
      await press('Enter');
      check(await js(`App.req.url.endsWith('/h_3')`), 'Enter did not open the entry');
      await reaches('deleting the last entries', 'history-list', 'Tab', 'Enter', 'Tab', 'Enter');
      check(await js('App.history.length') === 0, 'the last entries were not deleted');
    }
  } catch (e) { problems.push('exception: ' + (e.stack || e)); } finally {
    wc.debugger.detach();
    await js(`(() => {
      App.setLang('en'); document.querySelectorAll('.modal-head .icon-btn').forEach((b) => b.click());
      App.collections = keyKept.collections; App.expanded = keyKept.expanded; App.history = keyKept.history; delete window.keyKept;
      Editor.load(normalizeRequest({}), null); Sidebar.selectTab('Collections'); Collections.render(); HistoryUI.render(); App.saveCollections(); App.saveHistory(); App.saveWorkspace();
      const asking = () => document.getElementById('clear-history').classList.contains('confirm');
      return Data.flush().then(async () => { while (asking()) await new Promise((r) => setTimeout(r, 50)); });
    })()`);
  }
  return { problems, notes: ['dialogs keep Tab, and rows, menus, renaming and deleting work with keys alone, in both languages'] };
}

// Runs in the main process: many very long variable names, or a very long server name, in the question and the notice about
// a change an AI tool made leave the address the request goes to and both buttons in the window, in both languages, also
// when the language or the size of the window changes while the question is open.
async function smokeLongNames(wc, port) {
  const problems = [], win = BrowserWindow.fromWebContents(wc), size = win.getContentSize(), least = win.getMinimumSize();
  win.setMinimumSize(400, 400); // 600 wide is what a VS Code panel can be
  const js = (code) => wc.executeJavaScript(code);
  const base = 'http://127.0.0.1:' + port;
  const host = 'a-very-long-server-name.'.repeat(130) + 'test'; // .test never leads anywhere
  await js(`window.longKept = { globals: App.globals, width: Store.get('sidebarPx', 280) }; Sidebar.setWidth(280);
    window.longLook = (key, whole) => { // what is wrong with the open question: key is the address, whole: all of it must show
      const $ = (id) => document.getElementById(id), question = $('mcp-confirm-text');
      if (!question) return ['no question'];
      const wrong = [], inside = (r) => r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5;
      const hit = (r, el) => { const at = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return !!at && el.contains(at); };
      const from = question.textContent.lastIndexOf(key), walk = document.createTreeWalker(question, NodeFilter.SHOW_TEXT), range = document.createRange();
      for (let node, at = 0; (node = walk.nextNode()); at += node.data.length) {
        if (from >= at && from < at + node.data.length) range.setStart(node, from - at);
        if (from + key.length > at && from + key.length <= at + node.data.length) range.setEnd(node, from + key.length - at);
      }
      const rects = [...range.getClientRects()], shown = whole ? rects : rects.slice(-1);
      if (from < 0 || !shown.length || !shown.every((r) => inside(r) && hit(r, question))) wrong.push('the address is not all in the window: ' + shown.map((r) => [r.top, r.bottom].map(Math.round) + (hit(r, question) ? '' : ' under ' + (document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) || {}).id)) + ' of ' + innerHeight);
      for (const id of ['mcp-confirm', 'mcp-confirm-cancel']) { const r = $(id).getBoundingClientRect(); if (!inside(r) || !hit(r, $(id))) wrong.push(id + ' is not in the window: ' + [r.left, r.right, r.top, r.bottom].map(Math.round) + ' of ' + innerWidth + 'x' + innerHeight); }
      if (document.documentElement.scrollWidth > innerWidth) wrong.push('the window scrolls sideways');
      return wrong;
    }; 0`);
  for (const [width, height] of [[900, 600], [600, 700]]) {
    problems.push(...await smokeResize(win, width, height));
    for (const lang of ['en', 'ar']) {
      for (const kind of ['names with spaces', 'names without spaces', 'names of tall characters', 'a long server name']) {
        const found = await js(`(async () => {
          const $ = (id) => document.getElementById(id), kind = ${JSON.stringify(kind)};
          App.setLang(${JSON.stringify(lang)}); Learn.leave(); Editor.clearPrompt();
          const tall = kind === 'names of tall characters';
          const names = Array.from({ length: tall ? 5 : 20 }, (_, i) => tall ? 'v' + i + '\\u{12031}'.repeat(90) : kind === 'names with spaces' ? 'v' + i + ' ' + 'word '.repeat(520) + 'end' : 'v' + i + 'n'.repeat(2600));
          const many = kind !== 'a long server name';
          const key = many ? ${JSON.stringify(base)} : 'http://${host}:80';
          App.globals = many ? names.map((n, i) => ({ key: n, value: 'x', enabled: true, modifiedBy: 'mcp', modifiedAt: i + 1, previousValue: kind === 'names with spaces' ? 'p'.repeat(200) : undefined }))
            : [{ key: 'h', value: ${JSON.stringify(host)}, enabled: true, modifiedBy: 'mcp', modifiedAt: 1 }];
          Editor.load(normalizeRequest({ url: many ? key + '/' + names.map((n) => '{{' + n + '}}').join('') : 'http://{{h}}/x' }), null);
          $('send-btn').click();
          await new Promise((r) => setTimeout(r, 150));
          const question = $('mcp-confirm-text');
          if (!question) return ['no question'];
          const wrong = longLook(key, many), whole = question.textContent, box = question.closest('.ask-scroll') || question;
          // names alone leave the whole question in view; with old values or a huge server name it scrolls, and opens at its end
          if (kind === 'names without spaces' && box.scrollHeight > box.clientHeight + 1) wrong.push('the question needs scrolling: ' + box.scrollHeight + ' in ' + box.clientHeight);
          if (many && !tall) {
            for (const text of [whole, $('mcp-banner').textContent]) {
              const plainText = text.replace(/[\\u2066-\\u2069]/g, '');
              if (/n{80}/.test(plainText) || !plainText.includes('…') || !plainText.includes('15') || plainText.includes('v5')) wrong.push('the names are not shortened to 5 of 79 characters: ' + plainText.slice(0, 300));
            }
          }
          for (const other of [${JSON.stringify(lang === 'en' ? 'ar' : 'en')}, ${JSON.stringify(lang)}]) { // the question stays open
            App.setLang(other);
            await new Promise((r) => setTimeout(r, 50));
            longLook(key, many).forEach((p) => wrong.push('after a change to ' + other + ': ' + p));
          }
          window.longKey = key;
          return wrong;
        })()`);
        found.forEach((p) => problems.push(width + 'x' + height + ', ' + lang + ', ' + kind + ': ' + p));
        for (const [w, h] of width === 900 ? [[1100, 700], [600, 700], [400, 500], [900, 600]] : []) { // the question stays open
          problems.push(...await smokeResize(win, w, h));
          (await js(`new Promise((r) => setTimeout(r, 50)).then(() => longLook(longKey, ${kind !== 'a long server name'}))`))
            .forEach((p) => problems.push('resized to ' + w + 'x' + h + ', ' + lang + ', ' + kind + ': ' + p));
        }
        await js(`document.getElementById('mcp-confirm-cancel').click()`);
      }
    }
  }
  await js(`App.setLang('en'); App.globals = window.longKept.globals; Sidebar.setWidth(window.longKept.width); delete window.longKept; delete window.longLook; delete window.longKey; Editor.load(normalizeRequest({}), null); App.saveWorkspace()`);
  problems.push(...await smokeResize(win, size[0], size[1]));
  win.setMinimumSize(...least);
  return { problems, notes: ['very long variable and server names leave the address and both buttons in the window, in both languages'] };
}

// Runs in the main process, before every other check: the first language of a new profile, the choice made with the top
// bar's menu, what is saved, the desktop menu and the top bar's fit. Ends with English chosen.
async function smokeLanguageChoice(wc) {
  const problems = [], notes = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => wc.executeJavaScript(code);
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const waitFor = async (code) => { for (const end = Date.now() + 8000; Date.now() < end; await sleep(20)) { if (await js(code)) return true; } return false; };
  const words = (lang, key) => UIText.plain(lang, UIText.message(key));
  const menu = () => Menu.getApplicationMenu().items;
  const menuIs = async (lang, what) => {
    for (const end = Date.now() + 4000; Date.now() < end && menu()[0].label !== words(lang, 'menu.edit'); await sleep(20));
    const got = menu().map((m) => m.label + ': ' + m.submenu.items.filter((i) => i.type !== 'separator' && !i.label.startsWith('Jawab ')).map((i) => i.label).join(', '));
    const named = (top, names) => words(lang, 'menu.' + top) + ': ' + names.map((n) => words(lang, 'menu.' + n)).join(', ');
    const want = [named('edit', ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']), named('view', ['reload', 'devTools', 'zoomIn', 'zoomOut', 'actualSize']), named('help', ['checkUpdates', 'checkAutomatically', 'feedback'])];
    check(JSON.stringify(got) === JSON.stringify(want), what + ': the desktop menu is ' + JSON.stringify(got));
  };
  // what a menu item does, apart from its words: a change of language may change the labels only
  const does = () => JSON.stringify(menu().flatMap((m) => m.submenu.items.map((i) => [i.role || null, i.accelerator || null, i.type, i.checked])));
  const state = () => js(`(() => ({ chosen: App.lang, page: document.documentElement.lang, dir: document.documentElement.dir, i18n: I18n.lang(), menu: document.getElementById('lang-select').value, kept: localStorage.getItem('apitester.lang'), system: navigator.language, send: document.getElementById('send-btn').textContent }))()`);
  const saved = async () => { await js('(async () => { App.saveWorkspace(); await Data.flush(); })()'); return JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')); };
  const reload = async () => {
    await js('Data.flush()');
    const loaded = new Promise((r) => wc.once('did-finish-load', r));
    wc.reload();
    await loaded;
    check(await waitFor('!!(window.App && App.ready)'), 'the app did not start again after a reload');
  };
  const choose = (lang) => js(`(() => { const s = document.getElementById('lang-select'); s.value = '${lang}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  try {
    check(await waitFor('!!(window.App && App.ready)'), 'the app did not finish starting');
    const first = await state();
    const system = UIText.pickLang(null, first.system);
    check(first.chosen === null && first.kept === null, 'a new profile has a choice: ' + JSON.stringify(first));
    check(first.i18n === system && first.page === system && first.menu === system && first.dir === (system === 'ar' ? 'rtl' : 'ltr'), 'the first language is not the system\'s: ' + JSON.stringify(first));
    await menuIs(system, 'at the first start'); // nobody has touched the language menu
    const before = does();
    const unchosen = await saved();
    check(!('lang' in unchosen) && !('lang' in unchosen.learn), 'a language nobody chose was saved: ' + JSON.stringify({ lang: unchosen.lang, learn: unchosen.learn }));
    notes.push('system ' + first.system + ' starts in ' + system + ', desktop menu too, nothing saved');

    // the copy kept for the first paint does not outlive a workspace with no choice; an unknown saved value is no choice
    await js(`localStorage.setItem('apitester.lang', '"${system === 'ar' ? 'en' : 'ar'}"')`);
    await reload();
    const stale = await state();
    check(stale.chosen === null && stale.kept === null && stale.i18n === system, 'a stale copy counted as a choice: ' + JSON.stringify(stale));
    await js('Data.flush()');
    fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify(Object.assign(await saved(), { lang: 'fr' })));
    await js(`Data.reload('workspace').then(() => App.init())`);
    check((await js('App.lang')) === null && !('lang' in await saved()), 'an unknown saved language counted as a choice');

    await choose('ar');
    let now = await state();
    check(now.chosen === 'ar' && now.i18n === 'ar' && now.dir === 'rtl' && now.kept === '"ar"' && now.send === words('ar', 'request.send'), 'after choosing Arabic: ' + JSON.stringify(now));
    await menuIs('ar', 'after choosing Arabic');
    check(does() === before, 'the Arabic menu does other things: ' + does() + ' was ' + before);
    check((await saved()).lang === 'ar', 'Arabic was not saved');
    await reload();
    now = await state();
    check(now.chosen === 'ar' && now.i18n === 'ar' && now.menu === 'ar', 'Arabic after a reload: ' + JSON.stringify(now));
    await menuIs('ar', 'Arabic after a reload');
    const named = await js(`(() => { const s = document.getElementById('lang-select'); s.focus(); return { focus: document.activeElement === s, label: s.getAttribute('aria-label'), title: s.title, icon: !!s.parentElement.querySelector('svg[aria-hidden="true"]'), options: [...s.options].map((o) => o.lang + ':' + o.textContent) }; })()`);
    check(named.focus && named.label === 'Language / اللغة' && named.title === named.label && named.icon && named.options.join() === 'en:English,ar:العربية', 'the language menu: ' + JSON.stringify(named));

    // the top bar fits, in both languages, with a very long environment name, at the smallest window and at a narrow panel's width
    const win = BrowserWindow.fromWebContents(wc), size = win.getContentSize(), least = win.getMinimumSize();
    // with no environments the bar stays on one row just above the smallest window too, and is as before from 961 px
    const bar = () => js(`({ height: document.getElementById('topbar').offsetHeight, select: document.getElementById('env-select').offsetWidth, width: window.innerWidth })`);
    const wide = async (width, height) => problems.push(...await smokeResize(win, width, height || 600));
    win.setMinimumSize(400, 400);
    await wide(1200);
    const oneRow = (await bar()).height;
    for (const width of [884, 900, 960]) {
      await wide(width);
      for (const lang of ['en', 'ar']) {
        await choose(lang);
        const got = await bar();
        check(got.height === oneRow, lang + ' at ' + width + ' px: the top bar is ' + got.height + ' px high, one row is ' + oneRow);
      }
    }
    await wide(961);
    check((await bar()).select >= 170, 'at 961 px the environment menu is narrower than before: ' + (await bar()).select);
    await choose('en');
    await js(`App.envs.push({ id: 'env_long', name: 'Staging ' + 'x'.repeat(200), vars: [] }); App.activeEnv = 'env_long'; Envs.reload();`);
    win.setMinimumSize(400, 400);
    for (const [width, height] of [[900, 600], [552, 636]]) {
      await wide(width, height);
      for (const lang of ['en', 'ar']) {
        await choose(lang);
        const out = await js(`(() => { const bar = document.getElementById('topbar'); return [...bar.children].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > window.innerWidth + 0.5); }).map((el) => el.id || el.className).concat(bar.scrollWidth > bar.clientWidth ? ['the bar scrolls'] : []); })()`);
        check(!out.length, lang + ' at ' + width + ' px: outside the top bar: ' + out.join(', '));
      }
    }
    win.setMinimumSize(...least);
    win.setContentSize(...size);
    await js(`App.envs = App.envs.filter((e) => e.id !== 'env_long'); App.activeEnv = ''; Envs.reload(); App.saveEnvs();`);

    await choose('en');
    now = await state();
    check(now.chosen === 'en' && now.i18n === 'en' && now.dir === 'ltr' && now.send === 'Send', 'after choosing English: ' + JSON.stringify(now));
    await menuIs('en', 'after choosing English');
    check(menu()[0].label === 'Edit' && (await saved()).lang === 'en', 'English was not restored and saved');
    check(does() === before, 'the menu back in English does other things: ' + does() + ' was ' + before);

    // after a read, the copy follows the file: a choice made in the other host is there at the next start
    const holds = async (what, lang, chosen) => {
      await reload();
      const got = await state();
      check(got.chosen === chosen && got.i18n === lang && got.menu === lang && got.kept === '"' + lang + '"', what + ': ' + JSON.stringify(got));
    };
    await js(`localStorage.setItem('apitester.lang', '"ar"')`);
    await holds("the file says 'en', the copy 'ar'", 'en', 'en');
    await js(`(async () => { App.lang = 'ar'; App.saveWorkspace(); await Data.flush(); localStorage.removeItem('apitester.lang'); })()`);
    await holds("the file says 'ar', there is no copy", 'ar', 'ar');
    // a file that cannot be read says nothing about the choice: the copy stays in use, and is not saved as a choice
    const other = system === 'ar' ? 'en' : 'ar';
    await js(`(async () => { App.lang = null; App.saveWorkspace(); await Data.flush(); localStorage.setItem('apitester.lang', '"${other}"'); })()`);
    const file = fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8');
    ipcMain.removeHandler('store-read');
    ipcMain.handle('store-read', (e, name) => { trustedSender(e); if (name === 'workspace') throw new Error('smoke: cannot read'); return host.call('storeRead', name); });
    try {
      await holds('an unreadable file and a copy unlike the system', other, null);
      await js('(async () => { App.saveWorkspace(); await Data.flush(); })()');
      check(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8') === file, 'the unreadable file was written');
    } finally {
      ipcMain.removeHandler('store-read');
      ipcMain.handle('store-read', (e, name) => { trustedSender(e); return host.call('storeRead', name); });
    }
    await reload();
    await choose('en');
    notes.push('Arabic and English chosen, saved, kept over a reload; desktop menu follows; top bar fits at 900 and 552 px');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  }
  return { problems, notes };
}

// Runs inside the renderer: text bound to a key is rewritten where it is when the language changes. Ends in English, TEXT.ar as found.
async function smokeLanguage() {
  const problems = [], notes = [];
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const added = [];
  const arabic = (key, text) => { added.push([key, UIText.TEXT.ar[key]]); UIText.TEXT.ar[key] = text; };
  const made = [];
  const put = (el) => { document.body.appendChild(el); made.push(el); return el; };
  let dialog = null, listening = true;
  try {
    const b = put(h('button', { text: T('common.delete'), title: T('common.close') }));
    b.focus();
    I18n.set('ar');
    check(document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ar' && I18n.lang() === 'ar', 'page direction');
    check(b.textContent === 'حذف' && document.activeElement === b, 'rewritten in place, focus kept');
    setText(b, T('common.confirm')); I18n.set('en');
    check(b.textContent === 'Click again to confirm', 'the current words, not the first ones');
    setText(b, 'x'); I18n.set('ar'); I18n.set('en');
    check(b.textContent === 'x', 'a plain string drops the message');
    check(document.documentElement.dir === 'ltr' && document.documentElement.lang === 'en', 'back to left to right');
    notes.push('rewritten in place, focus kept');

    UIText.TEXT.en['smoke.value'] = 'Saved {name}';
    UIText.TEXT.en['smoke.fail'] = 'Failed: {why}';
    arabic('smoke.value', 'حُفظ {name}');
    arabic('smoke.fail', 'فشل: {why}');
    const v = put(h('span', { text: T('smoke.value', { name: 'a.json' }) }));
    const d = put(h('span', { text: T('smoke.fail', { why: asDetail('bad file') }) }));
    const option = h('option', { value: 'o', text: T('smoke.value', { name: 'a.json' }) });
    put(h('select', {}, option));
    UIText.TEXT.en['smoke.same'] = 'Same';
    const same = put(h('span', { text: T('smoke.same') })); // English only, so nothing changes
    const node = same.firstChild;
    const child = put(h('div', {}, T('common.delete')));
    const both = put(h('div', { text: T('common.delete'), attrs: { 'aria-label': T('common.delete'), 'data-x': T('common.delete') } }, h('b', { text: 'kept' })));
    const pic = put(h('img', { alt: T('common.delete') }));
    const field = put(h('input', { placeholder: T('common.delete') }));
    I18n.set('ar');
    const value = v.querySelector('bdi');
    check(!!value && value.textContent === 'a.json' && !value.hasAttribute('dir') && v.textContent === 'حُفظ a.json', 'a value in Arabic is isolated: ' + v.innerHTML);
    const det = d.querySelector('bdi');
    check(!!det && det.lang === 'en' && det.dir === 'ltr' && det.textContent === 'bad file', 'a detail in Arabic is English, left to right: ' + d.innerHTML);
    check(option.childNodes.length === 1 && option.textContent === UIText.plain('ar', T('smoke.value', { name: 'a.json' })) && option.value === 'o', 'an option gets plain()');
    check(same.firstChild === node, 'unchanged text keeps its node');
    check(child.firstChild.tagName === 'SPAN' && child.textContent === 'حذف', 'a message as a child is a span');
    check(both.textContent === 'حذفkept' && both.getAttribute('aria-label') === 'حذف' && both.getAttribute('data-x') === 'حذف', 'words beside other children, and attrs: ' + both.outerHTML);
    check(pic.alt === 'حذف' && field.placeholder === 'حذف', 'alt and placeholder');
    I18n.set('en');
    check(v.childNodes.length === 1 && v.textContent === 'Saved a.json' && d.childNodes.length === 1 && d.textContent === 'Failed: bad file', 'English is one plain text node');
    check(field.placeholder === 'Delete', 'placeholder back to English');
    setProp(field, 'placeholder', 'typed'); I18n.set('ar'); I18n.set('en');
    check(field.placeholder === 'typed', 'a plain string drops a property message');
    const hostile = put(h('span', { text: T('smoke.value', { name: 'a\u2066\u2069\u202Eb' }) }));
    I18n.set('ar');
    const inside = hostile.querySelector('bdi');
    check(!!inside && inside.textContent === 'ab', 'a value must lose its controls of direction inside <bdi>: ' + JSON.stringify(inside && inside.textContent));
    I18n.set('en');
    check(hostile.textContent === 'Saved ab', 'in English a value must lose its controls of direction: ' + JSON.stringify(hostile.textContent));
    const listed = { envs: App.envs, collections: App.collections, history: App.history }, turned = 'a\u202Eb';
    App.envs = [{ id: 'e_turned', name: turned, vars: [] }];
    App.collections = [{ type: 'collection', id: 'c_turned', name: turned, items: [] }];
    App.history = [{ id: 'h_turned', ts: 1, status: 200, timeMs: 1, sizeBytes: 0, request: { method: 'GET', url: 'http://h.test/' + turned } }];
    Envs.reload(); Collections.render(); HistoryUI.render();
    const texts = ['#env-select option[value="e_turned"]', '.tree-row[data-id="c_turned"] .tree-name', '.hist-row[data-id="h_turned"] .hist-url'].map((sel) => (document.querySelector(sel) || {}).textContent);
    Object.assign(App, listed); Envs.reload(); Collections.render(); HistoryUI.render();
    check(texts.join() === 'ab,ab,http://h.test/ab', 'a list must show names and addresses without controls of direction: ' + JSON.stringify(texts));
    notes.push('values and English details isolated');

    // whoever writes last wins: a direct write is not undone by a language change, for words and title apart
    const w = put(h('button', { text: T('common.delete'), title: T('common.delete') }));
    w.textContent = 'Cancel'; // other words: the same words again leave Chromium's text node, and look like no write at all
    I18n.set('ar');
    check(w.textContent === 'Cancel' && w.title === 'حذف', 'a direct text write was undone, or took the title with it: ' + w.outerHTML);
    w.title = 'mine';
    I18n.set('en');
    check(w.textContent === 'Cancel' && w.title === 'mine', 'a direct title write was undone');

    const s = put(h('button', { text: T('common.delete') }));
    setText(s, 'Delete'); // the words it shows already: Chromium keeps the text node, so only setText can tell
    I18n.set('ar');
    check(s.textContent === 'Delete', 'setText with the same words did not drop the message');
    I18n.set('en');

    // a bare asDetail() is not words: it would show as [object Object]
    const bad = asDetail('x');
    [['setText', () => setText(s, bad)], ['setProp', () => setProp(s, 'title', bad)], ['toast', () => toast(bad)],
      ['h text', () => h('span', { text: bad })], ['h title', () => h('span', { title: bad })],
      ['h attrs', () => h('span', { attrs: { 'aria-label': bad } })], ['h child', () => h('span', {}, [bad])]].forEach(([what, make]) => {
      let said = '';
      try { make(); } catch (e) { said = e.message; }
      check(said.includes('asDetail'), 'a bare asDetail() was taken by ' + what + ': ' + said);
    });
    notes.push('same words unbind, a bare detail is refused');

    // the static words of index.html
    const fb = document.getElementById('feedback'), method = document.getElementById('method-select'), url = document.getElementById('url-input');
    const words = () => [fb.textContent, fb.title, method.getAttribute('aria-label'), url.placeholder].join('|');
    const was = words();
    const arabicWords = ['topbar.feedback', 'topbar.feedbackTitle', 'request.method', 'request.urlPlaceholder'].map((key) => UIText.TEXT.ar[key]).join('|');
    I18n.set('ar');
    check(arabicWords.startsWith('ملاحظاتك|') && words() === arabicWords, 'index.html words did not change: ' + words());
    I18n.set('en');
    check(words() === was, 'index.html words came back different: ' + words());
    notes.push('index.html words round trip');

    let told = 0;
    I18n.onChange(() => { if (listening) told++; });
    dialog = openModal({ title: T('common.delete'), actions: [{ label: T('common.delete') }] });
    toast(T('common.delete'));
    I18n.set('ar');
    I18n.set('ar');
    const bar = document.getElementById('toast');
    check(dialog.el.querySelector('.modal-head span').textContent === 'حذف' && dialog.el.querySelector('.modal-foot button').textContent === 'حذف', 'the open dialog');
    check(bar.textContent === 'حذف', 'the toast');
    check(told === 1, 'onChange told ' + told + ' times');
    I18n.set('en');
    check(bar.textContent === 'Delete' && dialog.el.querySelector('.modal-foot button').textContent === 'Delete', 'dialog and toast back');
    const shown = bar.firstChild;
    toast(T('common.delete'));
    check(bar.firstChild !== shown, 'a repeated toast is written again, so it is heard again');
    toast('plain');
    check(bar.textContent === 'plain', 'a plain toast');
    notes.push('open dialog and toast rewritten');
    dialog.close();

    // a toast that has faded out is still in the page as a live region: a language change must not write it again
    const until = async (test) => { const end = Date.now() + 6000; while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); };
    toast(T('common.delete'));
    await until(() => bar.className === '');
    check(bar.textContent === 'Delete', 'the toast lost its words before it had faded');
    toast(T('common.confirm')); // a newer one, while the last is fading
    await new Promise((r) => setTimeout(r, 400));
    check(bar.textContent === 'Click again to confirm', 'a newer toast was cleared: "' + bar.textContent + '"');
    await until(() => bar.textContent === '');
    I18n.set('ar');
    check(bar.textContent === '' && !bar.hasAttribute('data-t'), 'an expired toast changed on a switch: "' + bar.textContent + '"');
    I18n.set('en');
    notes.push('an expired toast stays as it is');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  } finally {
    listening = false;
    added.reverse().forEach(([key, text]) => { if (text === undefined) delete UIText.TEXT.ar[key]; else UIText.TEXT.ar[key] = text; });
    if (window.I18n) I18n.set('en');
    delete UIText.TEXT.en['smoke.value'];
    delete UIText.TEXT.en['smoke.fail'];
    delete UIText.TEXT.en['smoke.same'];
    if (dialog) dialog.close();
    made.forEach((el) => el.remove());
    document.getElementById('toast').className = '';
  }
  return { problems, notes };
}

// Runs inside the renderer: the request and response panels keep their English words across a change to Arabic and back,
// with a response on screen, with a send running and with an error shown.
async function smokePanelsLanguage(port) {
  const problems = [], notes = [];
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const $ = (id) => document.getElementById(id);
  const until = async (test, what) => { const end = Date.now() + 8000; while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); check(test(), 'timed out: ' + what); };
  const words = () => {
    const out = [];
    for (const root of ['reqline', 'req-pane', 'resp-pane', 'update-bar'].map($)) {
      out.push(root.textContent);
      for (const el of [root, ...root.querySelectorAll('*')]) {
        for (const name of ['title', 'placeholder', 'alt', 'aria-label']) if (el.hasAttribute(name)) out.push(name + '=' + el.getAttribute(name));
      }
    }
    return out;
  };
  const roundTrip = (what, arabicWords) => {
    const before = words();
    I18n.set('ar');
    const there = words().join('\n');
    check(arabicWords.every((w) => there.includes(w)), what + ': the Arabic words are not shown');
    I18n.set('en');
    const after = words();
    const differs = before.findIndex((w, i) => w !== after[i]);
    check(before.length === after.length && differs < 0, what + ': English came back different: "' + before[differs] + '" -> "' + after[differs] + '"');
  };
  const send = (url) => { $('url-input').value = url; $('url-input').dispatchEvent(new Event('input', { bubbles: true })); $('send-btn').click(); };
  try {
    Learn.leave();
    App.globals = [];
    Editor.load(normalizeRequest({
      method: 'POST', body: { mode: 'raw', rawType: 'json', raw: '{}' },
      auth: { type: 'oauth2', tokenInfo: 'Token received (HTTP 200)' }
    }), null);
    const base = 'http://127.0.0.1:' + port;
    send(base + '/echo?x=1');
    await until(() => /^200 OK/.test($('resp-status').textContent) && $('send-btn').textContent === 'Send', 'the response');
    ['Params', 'Headers', 'Body', 'Auth', 'Vars', 'Settings'].forEach((tab) => { ReqUI.selectTab(tab); roundTrip('the ' + tab + ' tab with a response', ['إرسال', 'الإعدادات', 'منسّق']); });
    ReqUI.selectTab('Params');
    send(base + '/never');
    check($('send-btn').textContent === 'Cancel', 'a send running: the button says ' + $('send-btn').textContent);
    roundTrip('a send running', ['إلغاء']);
    I18n.set('ar');
    check($('send-btn').textContent === 'إلغاء', 'a send running, in Arabic: the button says ' + $('send-btn').textContent);
    $('send-btn').click(); // cancels
    await until(() => $('send-btn').textContent === 'إرسال', 'the button back to Send, in Arabic');
    I18n.set('en');
    check($('send-btn').textContent === 'Send', 'the button after the cancel: ' + $('send-btn').textContent);
    check($('resp-status').textContent === 'Cancelled' && !!document.querySelector('#resp-content .error-box'), 'no error box after a cancel: ' + $('resp-status').textContent);
    roundTrip('an error shown', ['إرسال', 'أُلغي الطلب.']);
    send(base + '/echo');
    await until(() => /^200 OK/.test($('resp-status').textContent) && $('send-btn').textContent === 'Send', 'a send after the switches');
    notes.push('request and response panels round trip, the Send button follows a running send');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  } finally {
    if (window.I18n) I18n.set('en');
    Editor.load(normalizeRequest({}), null);
    await Data.flush(); // nothing left to be written after the next check empties the data folder
  }
  return { problems, notes };
}

// Sets the smallest window, runs the page's checks of the layout from right to left, and gives the window its size back.
async function smokeDirection(wc, port) {
  const win = BrowserWindow.fromWebContents(wc), size = win.getContentSize(), least = win.getMinimumSize();
  const resize = (width, height) => smokeResize(win, width, height);
  try {
    win.setMinimumSize(400, 400);
    const asked = async (width) => (await wc.executeJavaScript(`(${smokeQuestions.toString()})(${port})`)).map((p) => 'questions at ' + width + ' px: ' + p);
    const small = await resize(900, 600), wideAsked = await asked(900);
    const main = await wc.executeJavaScript(`(${smokeRightToLeft.toString()})(${port}, false)`);
    const panel = await resize(600, 700), narrowAsked = await asked(600);
    const narrow = await wc.executeJavaScript(`(${smokeRightToLeft.toString()})(${port}, true)`);
    const windows = async (width) => (await wc.executeJavaScript(`(${smokeEnvironments.toString()})()`)).map((p) => 'the environments at ' + width + ' px: ' + p);
    const envs = await windows(600);
    envs.push(...await resize(480, 700), ...await windows(480)); // a narrow VS Code panel
    // around the width where the narrow layout of styles.css ends: the old layout needs 704 px when the window scrolls
    for (const width of [677, 710, 711]) envs.push(...await resize(width, 700), ...await windows(width));
    return { problems: [...small, ...wideAsked, ...main.problems, ...panel, ...narrowAsked, ...narrow.problems.map((p) => 'at 600 px: ' + p), ...envs], notes: [...main.notes, ...narrow.notes] };
  } finally {
    win.setMinimumSize(...least);
    win.setContentSize(...size);
  }
}

// Runs inside the renderer: the questions above the address, in both languages. However long the server's name is, all of it can be read and both buttons can be pressed.
async function smokeQuestions(port) {
  const problems = [], $ = (id) => document.getElementById(id), box = (el) => el.getBoundingClientRect();
  const kept = { collections: App.collections, expanded: App.expanded, width: Store.get('sidebarPx', 280) };
  const hosts = ['staging.payments.internal.examplecompany.test:8443', 'staging-' + 'a-very-long-name.'.repeat(7) + 'test:8443']; // .test never leads anywhere
  let where = '';
  const check = (ok, what) => { if (!ok) problems.push(where + ': ' + what); };
  const until = async (test, what) => { const end = Date.now() + 8000; while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); check(test(), 'timed out: ' + what); };
  const look = async (what, host) => {
    where = I18n.lang() + ', ' + what + (host ? ', a server name of ' + host.length : '');
    await until(() => document.querySelectorAll('#editor-prompt .btn').length === 2, 'the question');
    const pane = box($('main-col')), inside = (r) => r.left >= pane.left - 0.5 && r.right <= pane.right + 0.5 && r.top >= pane.top - 0.5 && r.bottom <= window.innerHeight;
    document.querySelectorAll('#editor-prompt .btn').forEach((btn) => {
      const r = box(btn);
      check(inside(r) && document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) === btn, '"' + btn.textContent + '" is not all in the window: ' + [r.left, r.right].map(Math.round));
    });
    const [yes, no] = [...document.querySelectorAll('#editor-prompt .btn')].map(box);
    check(Math.abs(yes.top - no.top) < 1, 'the two buttons are on different lines');
    if (host) {
      const walk = document.createTreeWalker($('editor-prompt'), NodeFilter.SHOW_TEXT);
      let found = 0;
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        for (let at = node.data.indexOf('https://' + host); at >= 0; at = node.data.indexOf('https://' + host, at + 1)) {
          found++;
          [at, at + 8 + host.length - 1].forEach((n, last) => {
            const range = document.createRange();
            range.setStart(node, n); range.setEnd(node, n + 1);
            check(inside(range.getBoundingClientRect()), 'the ' + (last ? 'end' : 'start') + ' of the address is outside');
          });
        }
      }
      check(found > 0, 'the address is not in the question');
    }
    [$('editor-label'), ...$('editor-label').querySelectorAll('bdi')].forEach((el) => check(el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1, 'the path of the request is cut short: ' + el.textContent));
    Editor.clearPrompt();
  };
  try {
    Learn.leave(); Sidebar.selectTab('Collections'); Sidebar.setWidth(280);
    for (const lang of ['en', 'ar']) {
      I18n.set(lang);
      for (const host of hosts) {
        const request = normalizeRequest({ method: 'POST', url: 'https://' + host + '/a', body: { mode: 'graphql' }, auth: { type: 'oauth2', tokenUrl: 'https://' + host + '/token' } });
        App.collections = [{ id: 'c_ask', name: 'Shop API', items: [{ type: 'request', id: 'r_ask', name: 'List', request, modifiedBy: 'mcp', previousHost: 'http://old.test:80' }] }];
        Collections.render(); Editor.load(request, 'r_ask');
        $('send-btn').click(); await look('send', host);
        ReqUI.selectTab('Body'); $('gql-fetch').click(); await look('schema', host);
        ReqUI.selectTab('Auth'); $('oauth-get').click(); await look('token', host);
      }
      App.req.url += '?x=1'; ReqUI.refreshAll(); App.touch();
      Editor.guarded(() => {}); await look('discard');
    }
  } catch (e) { problems.push(where + ': ' + (e.stack || e)); } finally {
    Editor.clearPrompt();
    App.collections = kept.collections; App.expanded = kept.expanded;
    Editor.load(normalizeRequest({}), null);
    I18n.set('en'); Sidebar.setWidth(kept.width); Collections.render();
    await Data.flush(); // as smokeRightToLeft
  }
  return problems;
}

// Runs inside the renderer: the environments window in a narrow panel, in both languages: nothing scrolls sideways and every box and button is inside it.
// With a secret row, a row an MCP client changed, and enough rows that the window scrolls, which takes some width.
async function smokeEnvironments() {
  const problems = [], all = (sel) => [...document.querySelectorAll(sel)];
  const kept = { envs: App.envs, activeEnv: App.activeEnv };
  try {
    for (const lang of ['en', 'ar']) {
      const check = (ok, what) => { if (!ok) problems.push(lang + ': ' + what); };
      I18n.set(lang);
      App.envs = [{ id: 'e_fit', name: 'A very long English name that does not fit the list at all, whatever its width', vars: [
        { key: 'host', value: 'http://a.test/?x=1', enabled: true },
        { key: 'a-very-long-key-of-a-secret', value: 'abc.def/=', enabled: true, secret: true },
        { key: 'changed', value: 'y', enabled: true, modifiedBy: 'mcp', modifiedAt: 1, previousValue: 'x' },
        ...Array.from({ length: 20 }, (_, i) => ({ key: 'k' + i, value: 'v', enabled: true }))] }];
      App.activeEnv = 'e_fit'; Envs.reload();
      Envs.openManager();
      const row = all('.env-item')[1];
      if (row) row.click();
      const body = document.querySelector('.modal-body'), inner = body.getBoundingClientRect(), outer = document.querySelector('.modal').getBoundingClientRect();
      const look = () => {
        check(body.scrollWidth <= body.clientWidth, 'the window scrolls sideways, ' + body.scrollWidth + ' in ' + body.clientWidth);
        const parts = all('.modal input, .modal button').filter((el) => el.offsetParent);
        check(parts.length > 15 && all('.modal .kv-lock').length > 1 && all('.modal .kv-del').length > 1 && !!document.querySelector('.modal .mcp-mod') && body.scrollHeight > body.clientHeight, 'the rows are not there, or the window does not scroll');
        parts.forEach((el) => {
          const own = el.getBoundingClientRect(), edge = body.contains(el) ? inner : outer;
          check(own.left >= edge.left && own.right <= edge.right, '"' + (el.textContent || el.placeholder || el.className) + '" is not all in the window: ' + [own.left, own.right].map(Math.round) + ' of ' + [edge.left, edge.right].map(Math.round));
        });
      };
      look();
      document.querySelector('.env-toolbar .btn.danger').click(); // it asks first, in a longer word
      look();
      document.querySelector('.modal-foot .btn.primary').click();
    }
  } catch (e) { problems.push(e.stack || String(e)); } finally {
    all('.modal-foot .btn.primary').forEach((el) => el.click());
    I18n.set('en');
    App.envs = kept.envs; App.activeEnv = kept.activeEnv;
    App.saveEnvs(); Envs.reload();
    await Data.flush(); // as smokeRightToLeft
  }
  return problems;
}

// Runs inside the renderer: in Arabic the window is mirrored, what is technical still reads left to right, and nothing is cut off.
async function smokeRightToLeft(port, narrow) {
  const problems = [], notes = [];
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const $ = (id) => document.getElementById(id), one = (sel) => document.querySelector(sel), all = (sel) => [...document.querySelectorAll(sel)];
  const box = (el) => el.getBoundingClientRect(), css = (el) => window.getComputedStyle(el);
  const until = async (test, what) => { const end = Date.now() + 8000; while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); check(test(), 'timed out: ' + what); };
  const kept = { collections: App.collections, envs: App.envs, activeEnv: App.activeEnv, expanded: App.expanded, width: Store.get('sidebarPx', 280) };
  const long = 'A very long English name that does not fit the sidebar at all, whatever its width';
  let dialog = null;

  /** Nothing scrolls sideways, sticks out of the window, has its words cut off, or falls apart into separate flex items. */
  const fits = (where) => {
    ['html', 'body', '#sidebar', '#main-col', '#split', '.tabs', '.panels', '.panel', '.sb-pane', '.tree', '.hist-list', '#resp-pane', '.resp-content', '.body-view', '.modal', '.modal-body', '.env-list'].flatMap(all)
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1).forEach((el) => check(false, where + ': ' + (el.id || el.className || el.tagName) + ' scrolls sideways, ' + el.scrollWidth + ' in ' + el.clientWidth));
    all('.btn, .tab, .badge, .status-badge, .mcp-banner, input[type=checkbox], select').filter((el) => el.offsetParent).forEach((el) => {
      const r = box(el), what = where + ': "' + (el.textContent || el.className).slice(0, 30) + '"';
      check(r.left >= -0.5 && r.right <= window.innerWidth + 0.5, what + ' is outside the window');
      check(el.tagName === 'SELECT' || el.classList.contains('file-btn') || (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 2), what + ' is cut off: ' + [el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight]);
    });
    all('.vx-scope, .vx-source, .kv-type').filter((el) => el.offsetParent).forEach((el) => {
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = css(el).font;
      const need = Math.max(...[...el.options].map((o) => pen.measureText(o.textContent).width)) + parseFloat(css(el).paddingLeft) + parseFloat(css(el).paddingRight) + 18; // 18: the arrow
      check(need <= el.clientWidth, where + ': the choices of ' + el.className + ' need ' + Math.round(need) + ' px of ' + el.clientWidth);
    });
    all('[data-t]').filter((el) => el.offsetParent && /flex|grid/.test(css(el).display) && el.childNodes.length > 1 && [...el.childNodes].some((n) => n.nodeType === 3 || n.tagName === 'BDI') && css(el).whiteSpace !== 'pre').forEach((el) => check(false, where + ': the words of ' + (el.id || el.className) + ' are separate flex items'));
    all('body *').filter((el) => el.offsetParent && el.matches(':lang(ar)') && css(el).letterSpacing !== 'normal').forEach((el) => check(false, where + ': letters are spaced in ' + (el.id || el.className)));
  };
  const ltr = (sel) => { const els = all(sel).filter((el) => el.offsetParent); check(els.length > 0, 'nothing to check: ' + sel); els.forEach((el) => check(css(el).direction === 'ltr', sel + ' runs ' + css(el).direction)); };
  const drag = (by) => {
    const bar = $('sb-resizer'), was = box($('sidebar')).width, from = box($('sidebar'))[css(bar).direction === 'rtl' ? 'left' : 'right'];
    const send = (type, el, x) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 200 }));
    send('mousedown', bar, from); send('mousemove', document, from + by); send('mouseup', document, from + by);
    return Math.round(box($('sidebar')).width - was);
  };
  try {
    Learn.leave(); Sidebar.selectTab('Collections');
    const saved = (id, name) => ({ type: 'request', id, name, request: normalizeRequest({ url: 'http://127.0.0.1:' + port + '/a' }) });
    App.collections = [{ id: 'c_rtl', name: 'متجر (تجربة)', items: [{ type: 'folder', id: 'f_rtl', name: long, items: [saved('r_deep', 'Deep')] }, saved('r_rtl', long), saved('r_short', 'List')] }];
    App.expanded = { c_rtl: true };
    App.envs = [{ id: 'e_rtl', name: long, vars: [{ key: 'token', value: 'x', enabled: true, secret: true }] }]; App.activeEnv = ''; Envs.reload();
    I18n.set('ar');
    Sidebar.setWidth(200);
    Collections.render();
    Editor.load(normalizeRequest({
      method: 'POST', url: 'http://127.0.0.1:' + port + '/echo?x=1', headers: [{ key: 'X-A', value: '{a};', enabled: true }],
      body: { mode: 'raw', rawType: 'json', raw: '{"a":1}' }, auth: { type: 'oauth2' },
      extract: [{ variable: 'v', source: 'json', expr: '$.hello', scope: 'globals', enabled: true }, { variable: 'w', source: 'json', expr: '$.nope', scope: 'globals', enabled: true }]
    }), 'r_rtl');
    $('send-btn').click();
    await until(() => /^200/.test($('resp-status').textContent) && $('send-btn').textContent === 'إرسال', 'the response');

    Collections.render(); // marks the request that was just opened
    check(box($('sidebar')).left >= box($('main-col')).right - 5, 'the sidebar is not on the right');
    check(Math.round(box($('sidebar')).width) === 200, 'the sidebar is not 200 px wide: ' + box($('sidebar')).width);
    ['Params', 'Headers', 'Body', 'Auth', 'Vars', 'Settings'].forEach((tab) => {
      ReqUI.selectTab(tab); fits('the ' + tab + ' tab');
      if (tab === 'Params' || tab === 'Headers') {
        const row = one('#' + tab.toLowerCase() + '-tab .kv-body .kv-row'), key = row.children[1], value = row.children[2].querySelector('input');
        check(box(key).left >= box(value).right, tab + ': Key is not to the right of Value');
        ltr('#' + tab.toLowerCase() + '-tab .kv-row input[type=text]');
      }
      if (tab === 'Body') ltr('#body-raw');
      if (tab === 'Auth') ltr('#auth-tab .auth-fields input');
      if (tab === 'Vars') ltr('.vx-name, .vx-expr');
    });
    App.req.body.mode = 'graphql'; ReqUI.refreshAll(); ReqUI.selectTab('Body'); fits('GraphQL'); ltr('#gql-query, #gql-vars, #gql-opname');
    const asked = App.req.url;
    App.req.url = 'http://127.0.0.1:' + port + '/graphql'; ReqUI.refreshAll(); ReqUI.selectTab('Body');
    $('gql-fetch').click(); await until(() => !!one('.gql-tlink'), 'the schema');
    one('.gql-tlink').click();
    const inBox = (el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().right; };
    ['.gql-crumb', '.gql-head', '.gql-list > .gql-desc'].forEach((sel) => { const el = one(sel); check(!!el && inBox(el) > box(one('#gql-search')).right - 25, 'the explorer: ' + sel + ' does not start on the right'); });
    check(box(one('.gql-crumb')).left > box(one('.gql-crumb-cur')).right, 'the path of the explorer does not run to the left');
    ltr('.gql-sig');
    App.req.url = asked; ReqUI.refreshAll();
    App.req.body.mode = 'formdata'; ReqUI.refreshAll(); fits('form-data');
    ltr('#url-input, #method-select, #resp-status, #resp-time, #resp-size, .var-item, pre.code');
    const tabOf = (n) => $('resp-tabs').children[n];
    tabOf(1).click(); fits('response headers'); ltr('#resp-content td');
    const whole = () => all('#resp-content th').forEach((th) => check(th.scrollWidth <= th.clientWidth && box(th).height < 32, 'the heading "' + th.textContent + '" is broken inside a word'));
    whole();
    check(box(one('#resp-content th')).left > box(all('#resp-content th')[1]).left, 'the header names are not to the right of their values');
    tabOf(2).click(); fits('cookies');
    check(all('#resp-content th').length === 7, 'no cookies to look at');
    whole(); tabOf(0).click();
    const seg = all('#resp-content .seg');
    check(css(seg[0]).borderTopRightRadius === '4px' && css(seg[0]).borderTopLeftRadius === '0px' && css(seg[seg.length - 1]).borderTopLeftRadius === '4px', 'the joined buttons are not mirrored');

    // names people typed: by their own content, starting at the side reading starts from, so a long one loses its end
    const name = (id) => one('.tree-row[data-id="' + id + '"] .tree-name');
    [['c_rtl', 'rtl'], ['f_rtl', 'ltr'], ['r_rtl', 'ltr'], ['r_short', 'ltr']].forEach(([id, dir]) => check(css(name(id)).direction === dir, id + ' runs ' + css(name(id)).direction));
    check(css(one('.tree-row.active')).borderRightWidth === '2px' && css(one('.tree-row.active')).borderLeftWidth === '0px', 'the open request is marked on the wrong side');
    const start = (el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
    check(Math.abs(start(name('r_rtl')).left - box(name('r_rtl')).left) < 1, 'a long English name loses its beginning');
    check(Math.abs(start(name('c_rtl')).right - box(name('c_rtl')).right) < 1, 'an Arabic name does not start on the right');
    check(Math.abs(start(name('r_short')).right - box(name('r_short')).right) < 1, 'a short English name is not next to its method');
    check(/^\u2066\u2068?http.*\u2069$/.test(name('r_short').title), 'the title of a request does not keep its address left to right: ' + name('r_short').title);
    check(css($('url-input')).textAlign === 'right', 'the address does not start where the page\'s lines start');
    const chevron = one('.tree-row[data-id="f_rtl"] .tree-chev');
    check(new DOMMatrix(css(chevron).transform).a === -1, 'the arrow of a closed folder is not mirrored');
    [...$('editor-label').querySelectorAll('bdi')].forEach((part) => check(css(part).textOverflow === 'ellipsis', 'a part of the request\'s path is not shortened by itself'));

    const button = one('.tree-row[data-id="r_rtl"] .tree-menu');
    button.click();
    const menu = one('.ctx-menu');
    check(Math.abs(box(menu).left - box(button).left) < 1 && box(menu).left >= 0 && box(menu).right <= window.innerWidth && box(menu).bottom <= window.innerHeight, 'the menu of a row: ' + JSON.stringify([box(menu), box(button)]));
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    if (!narrow) {
      check(drag(-60) === 60, 'dragging to the left did not make the sidebar 60 px wider');
      I18n.set('en');
      const wider = box($('sidebar')).width;
      check(drag(-60) === -60, 'in English, dragging to the left did not make the sidebar 60 px narrower, from ' + wider);
      button.click();
      check(Math.abs(box(one('.ctx-menu')).right - box(button).right) < 1 || box(one('.ctx-menu')).left === 4, 'in English the menu of a row moved');
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      I18n.set('ar');
    }

    dialog = Collections.openSaveDialog();
    fits('the save dialog');
    const folder = one('.pick-row[data-id="f_rtl"]'), arrow = folder.querySelector('.tree-chev');
    check(!!arrow && new DOMMatrix(css(arrow).transform).a === -1 && parseFloat(css(folder).paddingRight) > parseFloat(css(folder).paddingLeft), 'a folder in the save dialog is not mirrored');
    dialog.close(); dialog = null;
    Envs.openManager();
    all('.env-item')[1].click();
    fits('the environments');
    check(css(one('.env-name')).direction === 'ltr', 'an English environment name runs right to left');
    one('.modal-foot .btn').click();
    Sidebar.selectTab('History'); fits('history'); ltr('.hist-url');
    ['.hist-url', '.hist-row'].forEach((sel) => check(/^\u2066\u2068?http.*\u2069$/.test(one(sel).title), 'the title of an entry does not keep its address left to right: ' + one(sel).title));
    Sidebar.selectTab('Learn'); fits('the lesson');
    Sidebar.selectTab('Collections');

    Resp.showError({ ok: false, code: 'ECONNREFUSED', error: 'connect ECONNREFUSED 127.0.0.1:1', timeMs: 5 });
    const detail = one('.error-title bdi');
    check(!!detail && css(detail).display === 'block' && css(detail).direction === 'ltr' && Math.abs(box(detail).right - box(detail.parentElement).right) < 1, 'the English cause is not on a line of its own');
    fits('an error');
    notes.push(narrow ? 'fits a 600 px panel' : 'mirrored at 900x600 with a 200 px sidebar, technical text left to right');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  } finally {
    if (dialog) dialog.close();
    I18n.set('en');
    App.collections = kept.collections; App.envs = kept.envs; App.activeEnv = kept.activeEnv; App.expanded = kept.expanded;
    Envs.reload(); Sidebar.setWidth(kept.width); Store.set('sidebarPx', kept.width);
    Editor.load(normalizeRequest({}), null);
    Collections.render(); Resp.showEmpty();
    await Data.flush(); // nothing left to be written after the next check empties the data folder
  }
  return { problems, notes };
}

// Runs inside the renderer, after smokeDirection: what the person has on screen survives a change of language, the main paths
// work in Arabic, and other people's words are shown as they are. Puts the data it changes back and ends in English.
async function smokeArabic(port, closed) {
  const problems = [], notes = [];
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const $ = (id) => document.getElementById(id), one = (sel) => document.querySelector(sel), all = (sel) => [...document.querySelectorAll(sel)];
  const until = async (test, what) => { const end = Date.now() + 8000; while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); check(test(), 'timed out: ' + what); };
  const base = 'http://127.0.0.1:' + port;
  const kept = { collections: App.collections, envs: App.envs, activeEnv: App.activeEnv, globals: App.globals, expanded: App.expanded, history: App.history, target: Store.get('lastSaveTarget', null) };
  const ar = (key, values) => UIText.plain('ar', UIText.message(key, values));
  const bare = (s) => s.replace(/[\u2066-\u2069]/g, '');
  const apart = (a, b) => { let i = 0; while (a[i] === b[i] && i < a.length) i++; return a.slice(Math.max(0, i - 80), i + 80) + ' -> ' + b.slice(Math.max(0, i - 80), i + 80); };
  const type = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const load = (model, id) => { Learn.leave(); Editor.clearPrompt(); Editor.load(normalizeRequest(model), id || null); };
  const saved = (id, name, request, more) => Object.assign({ type: 'request', id, name, request: normalizeRequest(request) }, more);
  const collect = (items) => { App.collections = [{ id: 'c_ar', name: 'Shop', items }]; App.expanded = { c_ar: true }; Collections.render(); };
  const sending = () => $('send-btn').classList.contains('danger');
  const answered = async (what) => until(() => /^200/.test($('resp-status').textContent) && !sending(), 'the answer: ' + what);
  const hits = async () => Number((await window.api.sendRequest(crypto.randomUUID(), { method: 'GET', url: base + '/hits', headers: [], body: { mode: 'none' }, timeoutMs: 8000, followRedirects: true })).body);
  // Sends with the button given. The answer of an earlier send must not count: the pane is emptied first, and the server must have seen one more request.
  const send = async (what, button = 'send-btn') => {
    Resp.showEmpty();
    const before = await hits();
    $(button).click();
    await answered(what);
    check(await hits() > before, 'nothing reached the server: ' + what);
  };
  const closeDialog = () => all('.modal-head .icon-btn').forEach((b) => b.click());
  try {
    Learn.leave(); Sidebar.selectTab('Collections'); Sidebar.setWidth(280); App.setLang('en');
    App.globals = []; App.envs = []; App.activeEnv = ''; Envs.reload();

    // 1) a response on screen, a half written request and a delete button waiting for its second click
    collect([saved('r_ar', 'List', { url: base + '/lines' })]);
    load({ url: base + '/lines', headers: Array.from({ length: 30 }, (_, i) => ({ key: 'X-' + i, value: 'v', enabled: true })) });
    await send('a long response');
    ReqUI.selectTab('Headers');
    const scrolling = (root) => [$(root), ...$(root).querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY));
    const panes = ['req-pane', 'resp-pane'].map(scrolling);
    check(panes.every(Boolean), 'nothing to scroll in the request or the response');
    panes.filter(Boolean).forEach((el) => { el.scrollTop = 30; });
    const url = $('url-input');
    type(url, base + '/later?half=writ');
    url.focus(); url.setSelectionRange(3, 9);
    one('.tree-row[data-id="r_ar"] .tree-menu').click();
    const del = one('.ctx-menu .danger');
    del.click();
    check(del.textContent === UIText.TEXT.en['common.confirm'], 'the delete button does not ask: ' + del.textContent);
    const state = () => JSON.stringify({ request: requestFingerprint(App.req), response: one('#resp-body-view').textContent, focus: document.activeElement.id, selection: [url.selectionStart, url.selectionEnd], typed: url.value, scroll: panes.map((el) => el && el.scrollTop) });
    const before = state();
    App.setLang('ar');
    check(state() === before, 'the switch changed what was on screen: ' + apart(before, state()));
    check(del.isConnected && del.textContent === UIText.TEXT.ar['common.confirm'], 'the delete button in Arabic: ' + del.textContent);

    // the same with a send running
    App.setLang('en');
    Resp.showEmpty();
    let reached = await hits();
    $('send-btn').click();
    url.focus(); url.setSelectionRange(2, 5);
    const running = () => JSON.stringify({ request: requestFingerprint(App.req), focus: document.activeElement.id, selection: [url.selectionStart, url.selectionEnd], sending: sending() });
    const was = running();
    App.setLang('ar');
    check(running() === was && sending(), 'the switch disturbed a running send: ' + was + ' -> ' + running());
    check($('send-btn').textContent === UIText.TEXT.ar['common.cancel'] && $('resp-status').textContent === UIText.TEXT.ar['response.sending'], 'a running send in Arabic: ' + $('send-btn').textContent + ', ' + $('resp-status').textContent);
    await answered('the send that was running during the switch');
    check(one('#resp-body-view').textContent.includes('half=writ') && await hits() > reached, 'the answer of the running send did not appear');

    // the same with the save dialog open and a name half typed: over a long response, then over a running send
    App.setLang('en');
    type(url, base + '/lines');
    await send('a long response behind the dialog');
    for (const running of [false, true]) {
      App.setLang('en');
      if (running) { type(url, base + '/later?behind=the-dialog'); Resp.showEmpty(); reached = await hits(); $('send-btn').click(); }
      const shown = ['req-pane', 'resp-pane'].map(scrolling).filter(Boolean);
      check(shown.length === (running ? 1 : 2), 'nothing to scroll behind the save dialog: ' + shown.length);
      shown.forEach((el) => { el.scrollTop = 30; });
      Editor.saveAs();
      const name = $('save-name');
      type(name, 'نصف اسم half'); name.focus(); name.setSelectionRange(2, 6);
      const behind = () => JSON.stringify({ request: requestFingerprint(App.req), response: running ? sending() : one('#resp-body-view').textContent, scroll: shown.map((el) => el.isConnected && el.scrollTop), focus: document.activeElement === name, selection: [name.selectionStart, name.selectionEnd], typed: name.value });
      const open = behind();
      App.setLang('ar');
      check(name.isConnected && behind() === open && (!running || sending()), 'the switch with the save dialog open changed: ' + apart(open, behind()));
      closeDialog();
    }
    await answered('the send that was running behind the save dialog');
    check(one('#resp-body-view').textContent.includes('behind=the-dialog') && await hits() > reached, 'the answer of the send behind the dialog did not appear');
    await until(() => del.textContent === UIText.TEXT.ar['common.delete'], 'the delete button going back to Delete, in Arabic');
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    notes.push('switching keeps the request, response, focus, scroll, a running send, a typed name; delete returns to Arabic');

    // 2) in Arabic: save to a new collection, the two questions, a refused connection
    App.collections = []; Store.set('lastSaveTarget', null); Collections.render();
    load({ url: '' });
    Editor.saveAs();
    check($('save-name').value === 'GET ' + UIText.TEXT.ar['name.newRequest'] && $('save-newcol').value === UIText.TEXT.ar['name.myCollection'], 'the suggested names: ' + $('save-name').value + ', ' + $('save-newcol').value);
    one('.modal-foot .btn.primary').click();
    type(url, base + '/echo');
    await send('in Arabic');
    Editor.save();
    App.setLang('en'); App.setLang('ar');
    check(App.collections.length === 1 && App.collections[0].name === UIText.TEXT.ar['name.myCollection'] && App.collections[0].items[0].name === 'GET ' + UIText.TEXT.ar['name.newRequest'], 'the saved names changed with the language: ' + JSON.stringify(App.collections.map((c) => [c.name, c.items.map((i) => i.name)])));
    type(url, base + '/echo?edited=1');
    one('#collections-tree .tree-row.request').click();
    check(!!$('discard-btn') && $('discard-btn').textContent === UIText.TEXT.ar['editor.discard'] && url.value.endsWith('edited=1'), 'the question about unsaved changes in Arabic');
    $('discard-btn').click();
    check(url.value === base + '/echo', 'discarding did not load the saved request: ' + url.value);

    const node = App.collections[0].items[0];
    node.modifiedBy = 'mcp'; node.modifiedAt = 1; node.previousHost = 'http://old.test:80';
    Editor.load(node.request, node.id);
    const asked = (lang) => { App.setLang(lang); $('send-btn').click(); const p = $('editor-prompt'); return { text: p.textContent, values: [...p.querySelectorAll('bdi')].map((b) => b.textContent) }; };
    const english = asked('en'); $('mcp-confirm-cancel').click();
    const arabic = asked('ar');
    const addresses = [base, 'http://old.test:80'];
    check(english.values.length === 0 && addresses.every((a) => english.text.includes(a)), 'the English question: ' + english.text);
    check(addresses.every((a) => arabic.values.includes(a)) && arabic.values.every((v) => addresses.includes(v)), 'the addresses of the Arabic question are not the English ones: ' + JSON.stringify(arabic.values));
    await send('after confirming the change an AI tool made', 'mcp-confirm');
    load({ url: 'http://127.0.0.1:' + closed + '/x' });
    $('send-btn').click();
    await until(() => !!one('#resp-content .error-box') && !sending(), 'a refused connection');
    const title = one('.error-title'), detail = title && title.querySelector('bdi[lang="en"][dir="ltr"]');
    check(!!detail && detail.textContent.includes('ECONNREFUSED') && title.textContent.startsWith(bare(ar('error.refused', { detail: asDetail('') })).trim()), 'a refused connection in Arabic: ' + (title && title.textContent));
    notes.push('in Arabic: send, save with Arabic names, both questions, the same addresses as English, a refused connection');

    // hostile names and addresses in the question about a change an AI tool made
    const bad = 'a\u202E\u2066\u2069<b>عربي</b>', old = 'o\u2067ld\u2068 <b>قديم</b>\u202E', prev = 'http://\u202Eo\u2066ld.test:80 <b>';
    const strip = (s) => s.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
    App.globals = [{ key: bad, value: 'echo', enabled: true, modifiedBy: 'mcp', modifiedAt: 2, previousValue: old }];
    collect([saved('r_bad', 'Bad', { url: base + '/{{' + bad + '}}' }, { modifiedBy: 'mcp', modifiedAt: 3, previousHost: prev })]);
    Editor.load(App.collections[0].items[0].request, 'r_bad');
    const hostile = asked('ar');
    const want = [base, strip(prev), strip(bad), strip(old)];
    check(want.every((v) => hostile.values.includes(v)), 'a hostile value is not in a <bdi> of its own: ' + JSON.stringify(hostile.values));
    check(hostile.values.every((v) => !/[\u202a-\u202e\u2066-\u2069]/.test(v)) && !one('#editor-prompt b') && !one('#mcp-banner b'), 'an isolate control or markup got through: ' + JSON.stringify(hostile.values));
    check([...$('mcp-banner').querySelectorAll('bdi')].some((b) => b.textContent === strip(bad)), 'the notice does not isolate the variable name: ' + $('mcp-banner').textContent);
    $('mcp-confirm-cancel').click();
    const asWritten = asked('en');
    check(asWritten.values.length === 0 && [prev, bad, old].every((v) => asWritten.text.includes(strip(v))) && asWritten.text === strip(asWritten.text), 'in English the question keeps controls of direction: ' + JSON.stringify(asWritten.text));
    $('mcp-confirm-cancel').click();
    App.globals = [];
    notes.push('hostile names and addresses are isolated, without their isolate controls');

    // a name holding a character that ends a paragraph and one that overrides the order: the words around it stay in order
    const turner = 'ba\u001c\u202dse';
    App.globals = [{ key: turner, value: 'echo', enabled: true, modifiedBy: 'mcp', modifiedAt: 4 }];
    load({ url: base + '/{{' + turner + '}}' });
    asked('ar');
    const units = []; // the words of the sentence and each value, in the order of the text, with where each is drawn
    const drawn = (node, from, to) => { const range = document.createRange(); range.setStart(node, from); range.setEnd(node, to); return range.getClientRects()[0]; };
    $('mcp-confirm-text').childNodes.forEach((node) => {
      if (node.nodeType !== 3) units.push({ text: node.textContent, box: node.getClientRects()[0] });
      else for (const word of node.data.matchAll(/\p{L}+/gu)) units.push({ text: word[0], box: drawn(node, word.index, word.index + word[0].length) });
    });
    const address = units.map((u) => u.text).lastIndexOf(base);
    check(address > 3 && units.every((u) => u.box), 'the words of the question: ' + JSON.stringify(units.map((u) => u.text)));
    units.slice(0, address + 1).forEach((u, i) => {
      const prev = units[i - 1];
      if (!prev || !u.box || !prev.box) return;
      const sameLine = Math.abs(u.box.top - prev.box.top) < 8;
      check(sameLine ? u.box.right <= prev.box.left + 1 : u.box.top > prev.box.top, 'the question reads out of order at "' + prev.text + '" then "' + u.text + '"');
    });
    $('mcp-confirm-cancel').click();
    App.globals = [];
    notes.push('a name cannot turn the words of the question round');

    // 3) a saved request with a token's description has no unsaved change in either language
    App.setLang('en');
    collect([saved('r_oauth', 'Token', { url: base + '/echo', auth: { type: 'oauth2', tokenInfo: 'Token received (HTTP 200)' } })]);
    load(App.collections[0].items[0].request, 'r_oauth');
    ReqUI.selectTab('Auth');
    ['en', 'ar', 'en', 'ar'].forEach((lang) => { App.setLang(lang); check($('dirty-dot').hidden && $('oauth-status').textContent.includes('Token received (HTTP 200)'), lang + ': a loaded request with a token shows a change'); });

    // 5) names other people choose, in a toast and in the summary of an import
    for (const given of ['API (v2) - تجربة', '<b>x</b>']) {
      const isolated = (root) => [...root.querySelectorAll('bdi')].some((b) => b.textContent === given) && !root.querySelector('b');
      collect([saved('r_name', given, { url: base })]);
      load(App.collections[0].items[0].request, 'r_name');
      Editor.save();
      check(isolated($('toast')), 'the toast does not isolate ' + given + ': ' + $('toast').innerHTML);
      Collections.importFile({ name: 's.json', text: JSON.stringify({ info: { name: given }, variable: [{ key: 't', value: 'x' }], item: [{ name: 'One', request: { method: 'GET', url: base } }] }) });
      const box = one('#modal-root .modal');
      check(!!box && isolated(box.querySelector('.modal-head')) && isolated(box.querySelector('.modal-body')), 'the import summary does not isolate ' + given + ': ' + (box && box.innerHTML));
      closeDialog();
    }
    notes.push('names are isolated in the toast and the import summary');

    // counts as the import summary shows them: requests and folders in 0, 1, 2, 3, 11 and 100
    App.envs = [{ id: 'e_n', name: 'E', vars: [] }]; App.activeEnv = 'e_n'; Envs.reload();
    const request = (i) => ({ name: 'r' + i, request: { method: 'GET', url: base } });
    const counts = {
      0: 'لا توجد طلبات (بدون مجلدات)', 1: 'طلب واحد في مجلد واحد', 2: 'طلبان في مجلدين', 3: '3 طلبات في 3 مجلدات',
      11: '11 طلبًا في 11 مجلدًا', 100: '100 طلب في 100 مجلد',
    };
    for (const [n, expected] of Object.entries(counts)) {
      App.collections = [];
      Collections.importFile({ name: 'n.json', text: JSON.stringify({ info: { name: 'N' }, item: Array.from({ length: Number(n) }, (_, i) => ({ name: 'f' + i, item: [request(i)] })) }) });
      const line = one('#modal-root .modal-body div div');
      check(!!line && bare(line.textContent) === expected, 'the count of ' + n + ': ' + (line && line.textContent));
      closeDialog();
    }
    notes.push('counts of 0, 1, 2, 3, 11 and 100 read correctly');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  } finally {
    closeDialog();
    Editor.clearPrompt();
    App.setLang('en');
    App.collections = kept.collections; App.envs = kept.envs; App.activeEnv = kept.activeEnv; App.globals = kept.globals; App.expanded = kept.expanded; App.history = kept.history;
    Store.set('lastSaveTarget', kept.target);
    Editor.load(normalizeRequest({}), null);
    Envs.reload(); Collections.render(); HistoryUI.render(); Resp.showEmpty();
    App.saveEnvs(); App.saveCollections(); App.saveHistory(); App.saveWorkspace();
    await Data.flush();
  }
  return { problems, notes };
}

// The same request sent, exported and copied as cURL gives the same strings in both languages. In the main process, because
// the text of an exported file only passes through the bridge.
async function smokeSameInBoth(wc, port, seen) {
  const problems = [], notes = [];
  const js = (code) => wc.executeJavaScript(code);
  const got = {};
  let written;
  ipcMain.removeHandler('save-file');
  ipcMain.handle('save-file', (e, opts) => { trustedSender(e); written = opts.data; return { saved: false }; });
  try {
    for (const lang of ['en', 'ar']) {
      written = null;
      const reached = seen.hits;
      const made = await js(`(async () => {
        App.setLang('${lang}'); Learn.leave(); Sidebar.selectTab('Collections');
        const request = normalizeRequest({ method: 'POST', url: 'http://127.0.0.1:${port}/echo?q=1', headers: [{ key: 'X-A', value: 'a; b', enabled: true }],
          body: { mode: 'raw', rawType: 'json', raw: '{"name":"تجربة"}' }, auth: { type: 'bearer', token: 't' } });
        window.smokeKept = window.smokeKept || { collections: App.collections, history: App.history, copy: window.copyText };
        App.collections = [{ id: 'c_same', name: 'Shop', items: [{ type: 'request', id: 'r_same', name: 'One', request }] }]; App.expanded.c_same = true;
        Collections.render(); Editor.load(request, 'r_same');
        let copied = null;
        window.copyText = (text) => { copied = text; return Promise.resolve(true); };
        Resp.showEmpty(); // the answer of an earlier send must not count
        document.getElementById('send-btn').click();
        for (let i = 0; i < 400 && !(/^200/.test(document.getElementById('resp-status').textContent) && !document.getElementById('send-btn').classList.contains('danger')); i++) await new Promise((r) => setTimeout(r, 20));
        const sent = document.getElementById('resp-body-view').textContent;
        document.getElementById('copy-curl').click();
        document.querySelector('.tree-row[data-id="c_same"] .tree-menu').click();
        [...document.querySelectorAll('.ctx-menu .ctx-item')].find((b) => b.textContent === UIText.plain('${lang}', UIText.message('collections.export'))).click();
        return { sent, copied };
      })()`);
      for (let i = 0; i < 100 && written === null; i++) await new Promise((r) => setTimeout(r, 20));
      got[lang] = { sent: made.sent, curl: made.copied, exported: written };
      if (seen.hits === reached) problems.push('nothing reached the server in ' + lang);
    }
    for (const what of ['sent', 'curl', 'exported']) {
      if (!got.en[what] || got.en[what] !== got.ar[what]) problems.push('the request ' + what + ' differs between the languages: ' + JSON.stringify([got.en[what], got.ar[what]]).slice(0, 400));
    }
    if (!problems.length) notes.push('the request is sent, exported and copied as cURL the same in both languages');
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  } finally {
    ipcMain.removeHandler('save-file');
    ipcMain.handle('save-file', (e, payload) => { trustedSender(e); return host.call('saveFile', payload); });
    await js(`(async () => { App.setLang('en'); if (window.smokeKept) { App.collections = smokeKept.collections; App.history = smokeKept.history; window.copyText = smokeKept.copy; delete window.smokeKept; }
      delete App.expanded.c_same; Editor.load(normalizeRequest({}), null); Collections.render(); HistoryUI.render(); Resp.showEmpty(); App.saveCollections(); App.saveHistory(); App.saveWorkspace(); await Data.flush(); })()`);
  }
  return { problems, notes };
}

// Runs inside the renderer, last: every screen in Arabic with each Arabic text of ui/text.js inside ⟦ ⟧. What shows on screen
// must carry the mark (else it was written outside that file), and may hold Latin words only as API terms or the exceptions
// of test/latin.js for that text. Left out: what is marked English, values inside <bdi>, code, what is typed in boxes, the
// lesson's words, and what a server, a schema or a person wrote.
async function smokeLeftover(port, closed, latin) {
  const problems = [], notes = [], found = new Map(), keys = new Set();
  let screens = 0;
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const $ = (id) => document.getElementById(id), one = (sel) => document.querySelector(sel), all = (sel) => [...document.querySelectorAll(sel)];
  const until = async (test, what) => { const end = Date.now() + 8000; while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); check(test(), 'timed out: ' + what); };
  const base = 'http://127.0.0.1:' + port;
  const arabic = UIText.TEXT.ar;
  const kept = { collections: App.collections, envs: App.envs, activeEnv: App.activeEnv, globals: App.globals, expanded: App.expanded, history: App.history, target: Store.get('lastSaveTarget', null) };

  const DATA = [
    '#method-select', '.tree-method', '.tree-count', '.hist-url', '#app-version', '.brand', '#lang-select option',
    '#resp-status[dir="ltr"]', '#resp-time', '#resp-size', '#resp-content td[dir="ltr"]', '#env-select option:not([data-t])',
    '.gql-sig', '.gql-crumb:not([data-t])', '.gql-crumb-cur', '.gql-desc', '#gql-suggest',
  ].join(', ');
  const SKIP = '[lang="en"], bdi, pre, textarea, #learn-card, #sb-learn .learn, ' + DATA;
  // where only the data itself is left out, so that a word of the interface beside it is still found
  const known = new Set(); // every name a tree has been given, as a tree on screen may be older than App.collections
  const names = () => { const walk = (nodes) => nodes.forEach((n) => { known.add(n.name); if (n.items) walk(n.items); }); walk(App.collections); return known; };
  const isData = (el, text) => (el.matches('.tree-name') && names().has(text)) || (el.matches('.var-item:not(.err)') && text === 'v ← 1') ||
    (el.matches('.hist-meta .muted') && /^\d+ ms$/.test(text)) || (el.matches('.mcp-tag') && text === 'MCP');
  // The Arabic texts are each inside ⟦ ⟧ here. Without those, and without the isolated values, no letter may remain.
  const unmarked = (text) => {
    let rest = text.replace(/\u2068[^\u2066-\u2069]*\u2069/g, ' ');
    for (let was = ''; was !== rest;) { was = rest; rest = rest.replace(/⟦[^⟦⟧]*⟧/g, ' '); }
    return rest;
  };
  const written = (el) => { const copy = el.cloneNode(true); copy.querySelectorAll('bdi').forEach((b) => b.replaceWith(' ')); return copy.textContent; };
  const terms = [...UIText.API_TERMS, 'Jawab', 'English'].sort((a, b) => b.length - a.length)
    .map((t) => new RegExp('(?<![A-Za-z])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z])', 'g'));
  const keysOf = (value, out) => {
    if (UIText.isMessage(value)) { out.push(value.key); keysOf(Object.values(value.values || {}), out); } else if (Array.isArray(value)) value.forEach((v) => keysOf(v, out)); else if (value && value.items) keysOf(value.items, out);
    return out;
  };
  /** One piece of text the person can see or hear. used: the keys of the message it came from. */
  const judge = (where, what, text, used, marked) => {
    used.forEach((k) => keys.add(k));
    let rest = text.replace(/[⟦⟧]/g, '');
    for (let was = ''; was !== rest;) { was = rest; rest = rest.replace(/\u2068[^\u2066-\u2069]*\u2069/g, ' '); } // the values of an attribute
    if (/\p{L}/u.test(rest) && !marked) found.set('not from ui/text.js: ' + what + ' "' + text + '"', where);
    used.forEach((k) => (latin[k] || []).forEach((allowed) => { rest = rest.split(allowed).join(' '); }));
    rest = rest.replace(/\{\{[^{}]*\}\}/g, ' ');
    terms.forEach((term) => { rest = rest.replace(term, ' '); });
    if (/[A-Za-z]{2,}/.test(rest)) found.set('English: ' + what + ' "' + text + '"', where);
  };
  /* shown: what the screen is named for, which must be there, or the look would count a screen that never appeared */
  const hush = () => { $('toast').className = ''; };
  const toasted = () => $('toast').classList.contains('show') && $('toast').textContent !== '';
  const dialog = () => !!one('#modal-root .modal');
  const asking = () => !$('editor-prompt').hidden && !!one('#editor-prompt .btn');
  const noted = () => !$('mcp-banner').hidden;
  const filled = (sel) => () => !!one(sel) && one(sel).textContent !== '';
  const both = (a, b) => () => a() && b();
  const look = (where, shown) => {
    if (shown) check(shown(), 'the screen did not appear: ' + where);
    screens++;
    const shows = (el) => { const at = el.tagName === 'OPTION' ? el.parentElement : el; return at.getClientRects().length > 0 && getComputedStyle(at).visibility !== 'hidden'; };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement;
      if (!node.data.trim() || el.closest(SKIP) || isData(el, node.data) || el.closest('script') || !shows(el)) continue;
      let from = el;
      while (from && !(from.i18n && from.i18n.text)) from = from.parentElement;
      judge(where, 'text of ' + (el.id || el.className || el.tagName), node.data, from ? keysOf(from.i18n.text.msg, []) : [], !/\p{L}/u.test(unmarked(from ? written(from) : node.data)));
    }
    // visibility does not matter for these: a row's own buttons are hidden until the pointer is on the row
    all('[title], [placeholder], [aria-label], [alt]').filter((el) => !el.closest('#learn-card, #sb-learn .learn') && el.getClientRects().length > 0).forEach((el) => {
      ['title', 'placeholder', 'aria-label', 'alt'].forEach((name) => {
        const value = el.getAttribute(name);
        // the title of the GraphQL badge is the server's own error messages
        if (!value || (el.matches(DATA) || isData(el, value) || el.id === 'resp-gql-errors') && !(el.i18n && el.i18n.props[name])) return;
        const bound = el.i18n && el.i18n.props[name];
        judge(where, name + ' of ' + (el.id || el.className || el.tagName), value, bound ? keysOf(bound.msg, []) : [], !/\p{L}/u.test(unmarked(value)));
      });
    });
  };
  const load = (model, id) => { Learn.leave(); Editor.clearPrompt(); Editor.load(normalizeRequest(model), id || null); };
  const saved = (id, name, request, more) => Object.assign({ type: 'request', id, name, request: normalizeRequest(request) }, more);
  const closeDialog = () => all('.modal-head .icon-btn').forEach((b) => b.click());
  const closeMenu = () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const response = (more) => Object.assign({ ok: true, status: 200, statusText: 'OK', timeMs: 5, sizeBytes: 20, contentType: 'application/json', isBinary: false, body: '{"a":1}', headers: [['Set-Cookie', 'a=1; Max-Age=60'], ['Set-Cookie', 'b=2; Secure']], redirected: true, finalUrl: base + '/b' }, more);
  const respTab = (n) => $('resp-tabs').children[n].click();
  try {
    UIText.TEXT.ar = Object.fromEntries(Object.entries(arabic).map(([k, v]) => [k, typeof v === 'string' ? '⟦' + v + '⟧' : Object.fromEntries(Object.entries(v).map(([f, t]) => [f, '⟦' + t + '⟧']))]));
    App.globals = []; App.envs = []; App.activeEnv = ''; App.collections = []; App.history = []; App.expanded = {};
    Learn.leave(); Sidebar.selectTab('Collections'); Sidebar.setWidth(280); App.setLang('ar'); Envs.reload(); Collections.render(); HistoryUI.render();

    // request tabs, body modes, auth types, settings
    load({ extract: [{ variable: 'v', source: 'status', scope: 'globals', enabled: true }] }); Resp.showEmpty();
    ['Params', 'Headers', 'Body', 'Auth', 'Vars', 'Settings'].forEach((tab) => { ReqUI.selectTab(tab); look('the ' + tab + ' tab'); });
    ['raw', 'formdata', 'urlencoded', 'graphql'].forEach((mode) => { load({ method: 'GET', body: { mode } }); ReqUI.selectTab('Body'); look('body ' + mode); });
    ['bearer', 'basic', 'apikey', 'oauth2'].forEach((kind) => { load({ auth: { type: kind } }); ReqUI.selectTab('Auth'); look('auth ' + kind); });
    $('oauth-get').click();
    await until(() => !$('oauth-get').disabled, 'a token without a URL'); look('a token without a URL', filled('#oauth-status'));
    load({ method: 'GET', auth: { type: 'bearer', token: 't' }, body: { mode: 'raw', rawType: 'json', raw: '{' } }); ReqUI.selectTab('Headers'); look('the headers sent with every request');
    ReqUI.selectTab('Body'); hush(); all('#body-tab .body-bar .btn')[0].click(); look('a body that is not JSON', toasted);
    load({ body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', path: '', value: '', enabled: true }] } }); ReqUI.selectTab('Body'); look('a file row');
    load({ extract: [{ variable: 'v', source: 'header', enabled: true }, { variable: 'w', source: 'cookie', enabled: true }] }); ReqUI.selectTab('Vars'); look('extraction from a header and a cookie');
    for (const [clientId, tokenUrl] of [['', base + '/echo'], ['id', base + '/echo'], ['id', 'http://127.0.0.1:' + closed + '/t']]) {
      load({ auth: { type: 'oauth2', tokenUrl, clientId } }); ReqUI.selectTab('Auth');
      $('oauth-get').click(); look('a token being asked for', () => $('oauth-get').disabled);
      await until(() => !$('oauth-get').disabled, 'a token refused'); look('a token refused', filled('#oauth-status'));
    }
    load({ method: 'POST', url: 'http://127.0.0.1:' + closed + '/graphql', body: { mode: 'graphql' } }); ReqUI.selectTab('Body');
    $('gql-fetch').click(); await until(() => !$('gql-fetch').disabled, 'a schema refused'); look('a schema that cannot be fetched', filled('#gql-status.err'));
    ReqUI.selectTab('Settings');
    ['-5', '99999999999'].forEach((value) => { $('timeout-ms').value = value; $('timeout-ms').dispatchEvent(new Event('input', { bubbles: true })); look('timeout ' + value, filled('#timeout-note')); });

    // the response pane
    Resp.showLoading(); look('waiting');
    ['ECONNREFUSED', 'CANCELLED', 'TIMEOUT', 'ENOTFOUND', 'CERT_HAS_EXPIRED', 'EOTHER'].forEach((code) => { Resp.showError({ ok: false, code, error: 'some words', timeMs: 1 }); look('error ' + code); });
    Resp.showError({ ok: false, timeMs: 1 }); look('an error with no words');
    Resp.setWarnings(['a', 'b']);
    Resp.showResult(response({ body: '{"errors":[{"message":"m"}]}' })); look('a JSON response');
    Resp.setExtractions([{ ok: true, variable: 'v', scope: 'globals', value: '1' }, { ok: false, variable: '', scope: 'environment', value: '', error: 'nothing there' }]); look('variables set');
    all('#resp-content .seg')[1].click(); look('raw view');
    hush(); all('#resp-content .body-bar > .btn')[0].click(); await until(toasted, 'the toast after copying the body'); look('the body copied', toasted);
    respTab(1); look('response headers');
    respTab(2); look('cookies');
    respTab(0);
    Resp.setWarnings([]);
    Resp.showResult(response({ contentType: 'text/html', body: '<p>x</p>', headers: [], redirected: false })); all('#resp-content .seg')[2].click(); look('an HTML preview');
    respTab(1); look('no headers'); respTab(2); look('no cookies'); respTab(0); all('#resp-content .seg')[0].click();
    Resp.showResult(response({ contentType: 'application/octet-stream', body: 'AAEC', isBinary: true })); look('a binary response');
    Resp.showResult(response({ contentType: '', body: 'AAEC', isBinary: true })); look('a binary response of no type');
    Resp.showResult(response({ contentType: 'image/png', body: 'AAEC', isBinary: true })); look('an image');
    Resp.showResult(response({ body: '' })); look('an empty body');
    Resp.showResult(response({ body: '{}', sizeBytes: 3 * 1048576 })); look('a large body');
    Resp.showResult(response({ body: '['.repeat(5000) + ']'.repeat(5000) })); look('a deep body');
    Resp.showEmpty();

    // the sidebar: empty, then with a tree, a search, a history, the menus
    look('no collections');
    Sidebar.selectTab('History'); look('no history');
    App.history = [
      { id: 'h1', ts: Date.now(), status: 200, timeMs: 1, sizeBytes: 1, request: normalizeRequest({ url: base + '/a' }), source: 'mcp' },
      { id: 'h2', ts: Date.now() - 86400000, status: null, timeMs: 1, sizeBytes: 0, error: 'some words', request: normalizeRequest({}) },
    ];
    HistoryUI.render(); look('the history');
    $('clear-history').click(); look('clearing the history', () => $('clear-history').textContent.includes(arabic['common.confirm']));
    Sidebar.selectTab('Learn');
    const lesson = $('learn-content');
    const follows = (el) => !!el && !el.hasAttribute('lang') && !el.hasAttribute('dir') && getComputedStyle(el).direction === 'rtl';
    check(follows(lesson), 'the Learn pane does not follow the page');
    $('learn-step-send').click();
    await until(() => !!$('replace-btn') || !$('learn-card').hidden, 'the lesson or its question'); // the practice server is started first
    if ($('replace-btn')) { check(follows($('editor-prompt')) && $('replace-btn').textContent === LEARN_TEXT.ar.replace, 'the lesson\'s question does not follow the page'); $('replace-btn').click(); }
    await until(() => !$('learn-card').hidden, 'the lesson card');
    check(follows($('learn-card')), 'the lesson card does not follow the page');
    look('the lesson');
    Learn.leave(); Sidebar.selectTab('Collections');
    App.collections = [{ id: 'c_look', name: 'متجر', items: [{ type: 'folder', id: 'f_look', name: 'كتب', items: [] }, saved('r_look', 'قائمة', { url: base + '/a' })] }];
    App.expanded = { c_look: true }; Collections.render(); look('a tree');
    ['c_look', 'f_look', 'r_look'].forEach((id) => { one('.tree-row[data-id="' + id + '"] .tree-menu').click(); one('.ctx-menu .danger').click(); look('the menu of ' + id, filled('.ctx-menu')); closeMenu(); });
    one('.tree-row[data-id="f_look"] .tree-menu').click(); one('.ctx-menu .ctx-item').click(); look('a new folder', () => !!one('.tree-rename'));
    one('.tree-rename').blur();
    one('.tree-row[data-id="f_look"] .tree-menu').click(); one('.ctx-menu .danger').click(); one('.ctx-menu .danger').click(); look('a folder deleted');
    $('sb-search').value = 'nothing-like-it'; $('sb-search').dispatchEvent(new Event('input', { bubbles: true })); look('a search with no result');
    $('sb-search').value = ''; $('sb-search').dispatchEvent(new Event('input', { bubbles: true }));

    // the notice and the questions about a change an AI tool made, unsaved changes
    App.globals = [{ key: 'tok', value: 'x', enabled: true, modifiedBy: 'mcp', modifiedAt: 1, previousValue: '' }, { key: 'host', value: 'x', enabled: true, modifiedBy: 'mcp', modifiedAt: 1, previousValue: 'y' }];
    const asked = saved('r_mcp', 'تعديل', { method: 'POST', url: base + '/{{tok}}/{{host}}', body: { mode: 'graphql' }, auth: { type: 'oauth2', tokenUrl: base + '/token' } }, { modifiedBy: 'mcp', modifiedAt: 2, previousHost: 'http://old.test:80' });
    App.collections[0].items.push(asked); Collections.render(); load(asked.request, 'r_mcp');
    App.mcpFromHistory = 'h1'; App.touch();
    $('send-btn').click(); look('the question before a send', asking);
    ReqUI.selectTab('Body'); $('gql-fetch').click(); look('the question before a schema', asking);
    ReqUI.selectTab('Auth'); $('oauth-get').click(); look('the question before a token', asking);
    Editor.clearPrompt(); App.touch();
    asked.modifiedBy = undefined; App.globals.forEach((g) => { g.modifiedBy = undefined; }); App.touch(); look('the notice about a request from the history', noted);
    App.globals[0].modifiedBy = 'mcp'; App.globals[1].modifiedBy = 'mcp'; asked.modifiedBy = 'mcp';
    App.mcpFromHistory = null; asked.modifiedBy = undefined; App.globals[0].modifiedBy = undefined; App.touch(); look('the notice about one variable', noted);
    App.globals[1].modifiedBy = undefined; asked.modifiedBy = 'mcp'; App.touch(); look('the notice about the request', noted);
    App.req.url += '?x=1'; ReqUI.refreshAll(); App.touch(); Editor.guarded(() => {}); look('the question about unsaved changes', asking);
    Editor.clearPrompt();
    delete asked.modifiedBy; App.globals = [];

    // the GraphQL schema and explorer
    load({ method: 'POST', url: base + '/graphql', body: { mode: 'graphql' } }); ReqUI.selectTab('Body'); look('no schema yet');
    $('gql-fetch').click(); await until(() => !!one('.gql-tlink'), 'the schema'); look('the explorer');
    one('.gql-tlink').click(); look('a type');
    $('gql-search').value = 'zzz'; $('gql-search').dispatchEvent(new Event('input', { bubbles: true })); one('.gql-crumb').click(); look('the explorer at its root');
    $('gql-search').value = 'zzz'; $('gql-search').dispatchEvent(new Event('input', { bubbles: true })); look('no field found');
    $('gql-vars').value = '{'; $('gql-vars').dispatchEvent(new Event('input', { bubbles: true })); look('variables that are not JSON', filled('#gql-error'));
    hush(); $('send-btn').click(); look('a toast about the body', toasted);

    // dialogs and toasts
    load({ url: '' });
    hush(); $('send-btn').click(); look('a toast about the address', toasted);
    Editor.saveAs(); look('the save dialog', dialog);
    $('save-name').value = ''; hush(); one('.modal-foot .btn.primary').click(); look('a save with no name', both(dialog, filled('#modal-root .form-error')));
    $('save-newcol').value = ''; hush(); $('save-newcol-btn').click(); look('a collection with no name', both(dialog, filled('#modal-root .form-error')));
    closeDialog();
    App.collections = []; Store.set('lastSaveTarget', null); Editor.saveAs(); look('the save dialog with no collection', dialog);
    hush(); one('.modal-foot .btn.primary').click(); look('the toast after saving', toasted);
    $('import-curl').click(); look('the cURL dialog', dialog);
    $('curl-input').value = 'curl -X GET'; hush(); one('.modal-foot .btn.primary').click(); look('a cURL that cannot be read', both(dialog, filled('#curl-error')));
    closeDialog();
    App.globals = [{ key: 'e', value: 'v', enabled: true, modifiedBy: 'mcp', modifiedAt: 1, previousValue: '' }];
    Envs.openManager(); look('the globals', dialog);
    one('.add-env').click(); look('a new environment', dialog);
    App.envs[0].vars.push({ key: 'k', value: 'v', enabled: true, secret: true, modifiedBy: 'mcp', modifiedAt: 1, previousValue: 'w' }, { key: 'l', value: 'v', enabled: true, modifiedBy: 'mcp', modifiedAt: 1 });
    all('.env-item')[1].click(); look('an environment with rows', dialog);
    one('.env-toolbar .btn.danger').click(); look('deleting an environment', dialog);
    closeDialog();
    App.envs.push({ id: 'e_blank', name: '', vars: [] }); Envs.reload(); Envs.openManager(); look('an environment with no name', dialog); closeDialog();
    const many = Array.from({ length: 12 }, (_, i) => ({ key: 'n' + i, value: 'v', enabled: true }));
    const imports = [
      { name: 'x', values: [{ key: 'a', value: '' }], _postman_variable_scope: 'environment' },
      { name: 'x', values: [{ key: 'a', value: '1' }, { key: 'b', value: '1' }], _postman_variable_scope: 'globals' },
      { name: 'x', values: [{ key: 'a', value: '1' }], _postman_variable_scope: 'globals' },
      { info: { name: 'x' }, variable: [{ key: 'a', value: '2' }], item: [{ name: 'p', request: { method: 'PURGE', url: base } }] },
      { info: { name: 'x' }, item: [] },
      { info: { name: 'y' }, variable: [{ key: 'n0', value: '2' }], item: [] },
      { requests: [], order: [] },
      [],
      { swagger: '2.0' },
      { openapi: '3.2.0' },
      { // a note of every kind
        openapi: '3.1.0', info: { title: 'x'.repeat(201) }, servers: [{ url: 'http://u:p@127.0.0.1' }, { url: 'http://127.0.0.2' }], webhooks: { w: {} },
        components: { securitySchemes: { a: { type: 'openIdConnect' }, c: { type: 'mutualTLS' }, o: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'http://127.0.0.4/t' } } } } },
        paths: {
          '/a/{id}': { get: { summary: 'q', description: 'd', security: [{ c: [] }, { a: [] }], servers: [{ url: 'http://127.0.0.3' }], callbacks: { k: {} }, parameters: [{ name: 'o', in: 'query', example: {} }, { name: 'k', in: 'cookie' }, { name: 'h', in: 'header', example: '{{b}}' }, { $ref: '#/none' }], requestBody: { content: { 'application/json': { schema: {} } } } }, trace: {} },
          '/c': { servers: [{ url: '/v2' }], post: { summary: 'q', security: [{ o: [] }], requestBody: { content: { 'multipart/form-data': {} } } } },
          '/b': { post: { summary: 'q', security: [{ c: [] }], requestBody: { content: { 'multipart/form-data': { schema: { properties: { f: { format: 'binary' } } } } } } }, put: { summary: 'q', requestBody: { content: { 'image/png': {} } } }, patch: { summary: 'q', requestBody: { content: { 'text/plain': { example: 'x'.repeat(70000) } } } } }
        }
      },
      { openapi: '3.0.0', info: { title: 'x' }, paths: { '/a': { get: { summary: 'q' } } } },
    ];
    App.globals = [{ key: 'a', value: 'g', enabled: true }]; App.activeEnv = '';
    imports.forEach((doc, i) => { hush(); Collections.importFile({ name: 'x.json', text: JSON.stringify(doc) }); look('import ' + i, () => dialog() || toasted()); closeDialog(); });
    hush(); Collections.importFile({ name: 'x.json', text: '{' }); look('a file that is not JSON', toasted);
    hush(); Collections.importFile({ name: 'x.json', text: 'openapi: 3.0.0' }); look('an OpenAPI file in YAML', toasted);
    App.activeEnv = ''; App.globals = many; Collections.importFile({ name: 'x.json', text: JSON.stringify({ name: 'z', values: many, _postman_variable_scope: 'environment' }) }); look('many names overridden', dialog); closeDialog();
    Collections.importFile({ name: 'x.json', text: JSON.stringify({ info: { name: 'w' }, variable: [{ key: 'q', value: '2' }], item: [] }) }); look('variables beside an active environment', dialog); closeDialog();
    hush(); Collections.importFile({ name: 'x.json', text: JSON.stringify(exportDoc(App.collections[0] || { type: 'collection', id: 'c', name: 'x', items: [] })) }); look('an import of an export', () => dialog() || toasted());
    closeDialog();
    $('import-curl').click(); $('curl-input').value = 'curl ' + base + ' --cert client.pem --proxy http://p.test:1'; hush(); one('.modal-foot .btn.primary').click(); look('a cURL with notes', toasted); closeDialog();
    load({ url: base }); window.smokeCopy = window.copyText;
    for (const ok of [true, false]) {
      window.copyText = () => Promise.resolve(ok);
      hush(); $('copy-curl').click();
      await until(() => $('toast').textContent.includes(ok ? 'cURL' : arabic['common.copyFailed']), 'the toast after copying');
      look('copied: ' + ok, toasted);
    }

    // the update bar
    await window.api.updateCheck();
    await until(() => !$('update-bar').hidden, 'the update bar'); look('an update offered', () => !$('update-bar').hidden);
    one('#update-bar .btn.primary').click(); look('an update being downloaded', () => !$('update-bar').hidden);
    await until(() => !!one('#update-bar .btn.primary'), 'the update downloaded'); look('an update ready', () => !$('update-bar').hidden);
  } catch (e) {
    problems.push('exception: ' + (e && e.stack || e));
  } finally {
    UIText.TEXT.ar = arabic;
    if (window.smokeCopy) { window.copyText = window.smokeCopy; delete window.smokeCopy; }
    closeDialog(); closeMenu(); Editor.clearPrompt(); Learn.leave();
    App.setLang('en');
    App.mcpFromHistory = null;
    App.collections = kept.collections; App.envs = kept.envs; App.activeEnv = kept.activeEnv; App.globals = kept.globals; App.expanded = kept.expanded; App.history = kept.history;
    Store.set('lastSaveTarget', kept.target);
    Sidebar.selectTab('Collections');
    Editor.load(normalizeRequest({}), null);
    Envs.reload(); Collections.render(); HistoryUI.render(); Resp.showEmpty(); Resp.setWarnings([]);
    App.saveEnvs(); App.saveCollections(); App.saveHistory(); App.saveWorkspace();
    await Data.flush();
  }
  found.forEach((where, what) => problems.push(where + ': ' + what));
  check(screens >= 108 && keys.size >= 270, 'fewer screens or texts were looked at than there were: ' + screens + ' screens, ' + keys.size + ' texts');
  notes.push(screens + ' screens in Arabic hold no text from outside ui/text.js and no English but API terms (' + keys.size + ' of ' + Object.keys(arabic).length + ' texts seen)');
  return { problems, notes };
}

app.whenReady().then(() => {
  updates = createAppUpdates();
  buildMenu();
  dataDir = path.join(app.getPath('userData'), 'data');
  registerIpc();
  host.startWatcher();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', () => { if (host) host.dispose(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
