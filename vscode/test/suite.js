/* global require, module, process, setTimeout */
/*
 * Runs inside VS Code's extension host (started by scripts/vscode-test.js). Opens the Jawab panel and waits for the
 * probe script in the webview to report. The result goes to the file named by JAWAB_TEST_OUT.
 */
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');

async function run() {
  const out = process.env.JAWAB_TEST_OUT;
  const write = (o) => fs.writeFileSync(out, JSON.stringify(o, null, 2));
  try {
    const ext = vscode.extensions.getExtension('amahallawy.jawab');
    if (!ext) throw new Error('the extension is not loaded');
    const api = await ext.activate();
    const report = new Promise((resolve, reject) => {
      api.__test.onProbe(resolve);
      setTimeout(() => reject(new Error('no report from the panel within 60 s')), 60000);
    });
    const tree = await api.__test.tree();
    const request = tree[0] && tree[0].children[0] && tree[0].children[0].children[0]; // collection > folder > request, as seeded by the runner
    if (!request) throw new Error('the Collections view did not list the seeded request: ' + JSON.stringify(tree));
    await vscode.commands.executeCommand('jawab.collections.focus'); // the view itself opens without error
    await vscode.commands.executeCommand('jawab.openRequest', request.id); // what a click on the tree item runs
    write({ ok: true, tree, report: await report });
  } catch (e) {
    write({ ok: false, error: String((e && e.stack) || e) });
    throw e;
  }
}

module.exports = { run };
