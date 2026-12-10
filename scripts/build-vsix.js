/* global require, process, __dirname, console */
/*
 * Packages the VS Code extension as dist/jawab-<version>.vsix.
 *
 * The extension's code lives in vscode/, but it runs the app's own interface and engine (index.html, ui/, lib/), which
 * live at the repo root. This script stages both into dist/vscode-ext/ (the app under app/) and runs vsce there.
 * The version always comes from the root package.json, so there is one version to bump.
 *
 *   npm run vsix
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const stage = path.join(root, 'dist', 'vscode-ext');
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(stage, to), { recursive: true });

fs.rmSync(stage, { recursive: true, force: true }); // only ever dist/vscode-ext, rebuilt from scratch each time
fs.mkdirSync(stage, { recursive: true });

// The extension itself (never its tests).
for (const f of ['extension.js', 'webview-html.js', 'bridge.js', 'tree-model.js', 'theme.css', 'media', 'README.md']) copy(path.join('vscode', f), f);
// The app it hosts. mcp/config.js is here only for the data-folder path, shared with the desktop app and the MCP server.
for (const f of ['index.html', 'styles.css', 'ui', 'lib']) copy(f, path.join('app', f));
copy(path.join('mcp', 'config.js'), path.join('app', 'mcp', 'config.js'));
copy(path.join('assets', 'icons', 'icon-64.png'), path.join('app', 'assets', 'icons', 'icon-64.png'));
copy(path.join('assets', 'icons', 'icon-256.png'), 'icon.png');
copy('CHANGELOG.md', 'CHANGELOG.md');

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vscode', 'package.json'), 'utf8'));
manifest.version = rootPkg.version;
manifest.icon = 'icon.png';
manifest.repository = { type: 'git', url: 'https://github.com/amahallawy/jawab' };
delete manifest.private; // vsce refuses to package a private manifest; nothing here publishes it
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

const out = path.join(root, 'dist', 'jawab-' + rootPkg.version + '.vsix');
const vsce = path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce');
execFileSync(process.execPath, [vsce, 'package', '--no-dependencies', '--skip-license', '--out', out], { cwd: stage, stdio: 'inherit' });
console.log('Wrote ' + path.relative(root, out));
