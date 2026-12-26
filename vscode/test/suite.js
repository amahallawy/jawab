/* global require, module, process, setTimeout, clearTimeout */
/*
 * Runs inside VS Code's extension host (started by scripts/vscode-test.js). Opens the Jawab panel and waits for the
 * probe script in the webview to report. The result goes to the file named by JAWAB_TEST_OUT.
 */
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

/** Start the MCP server exactly as the definition given to VS Code says, and speak MCP to it: initialize, then list the tools. */
function mcpHandshake(spec) {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { env: { ...process.env, ...spec.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = { serverInfo: null, tools: [], stderr: '' };
    const done = (fn, v) => { clearTimeout(timer); try { child.kill(); } catch { /* already gone */ } fn(v); };
    const timer = setTimeout(() => done(reject, new Error('the MCP server did not answer within 30 s: ' + out.stderr.slice(-400))), 30000);
    const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
    let buf = '';
    child.stderr.on('data', (d) => { out.stderr += d; });
    child.on('error', (e) => done(reject, e));
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1 && m.result) {
          out.serverInfo = m.result.serverInfo;
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
        } else if (m.id === 2 && m.result) {
          out.tools = m.result.tools.map((t) => t.name);
          done(resolve, out);
        } else if (m.error) done(reject, new Error('MCP error: ' + JSON.stringify(m.error)));
      }
    });
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'jawab-vscode-test', version: '0' } } });
  });
}

async function run() {
  const out = process.env.JAWAB_TEST_OUT;
  const write = (o) => fs.writeFileSync(out, JSON.stringify(o, null, 2));
  try {
    const ext = vscode.extensions.getExtension('amahallawy.jawab');
    if (!ext) throw new Error('the extension is not loaded');
    const api = await ext.activate();
    const report = new Promise((resolve, reject) => {
      api.__test.onProbe((p) => { if (!p || !p.lesson) resolve(p); });
      setTimeout(() => reject(new Error('no report from the panel within 100 s')), 100000); // longer than the probe's own waits; the runner stops at 150 s
    });
    // The MCP server: the definition handed to VS Code, then the server it describes, started and spoken to for real.
    const spec = api.__test.mcpSpec();
    if (!spec) throw new Error('no MCP server definition although jawab.mcp.enabled is on');
    const mcp = await mcpHandshake(spec);
    mcp.spec = { label: spec.label, command: spec.command, args: spec.args, envKeys: Object.keys(spec.env).sort(), version: spec.version };
    delete mcp.stderr;

    const tree = await api.__test.tree();
    const request = tree[0] && tree[0].children[0] && tree[0].children[0].children[0]; // collection > folder > request, as seeded by the runner
    if (!request) throw new Error('the Collections view did not list the seeded request: ' + JSON.stringify(tree));
    await vscode.commands.executeCommand('jawab.collections.focus'); // the view itself opens without error
    // What the empty view's lesson buttons run. Asked for before the panel exists, so it also checks the waiting message;
    // the probe answers once it has seen the lesson, and only then is the request opened.
    const lesson = new Promise((resolve, reject) => {
      api.__test.onProbe((p) => { if (p && p.lesson) resolve(p.lesson); });
      setTimeout(() => reject(new Error('the panel did not report the lesson within 40 s')), 40000);
    });
    await vscode.commands.executeCommand('jawab.openLesson', process.env.JAWAB_TEST_LESSON);
    const lessonShown = await lesson;
    await vscode.commands.executeCommand('jawab.openRequest', request.id); // what a click on the tree item runs
    write({ ok: true, tree, mcp, lesson: lessonShown, report: await report });
    // The runner's --screenshot option: keep the window up long enough for it to take the picture.
    const hold = Number(process.env.JAWAB_TEST_HOLD) || 0;
    if (hold) await new Promise((r) => setTimeout(r, hold));
  } catch (e) {
    write({ ok: false, error: String((e && e.stack) || e) });
    throw e;
  }
}

module.exports = { run };
