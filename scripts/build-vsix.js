/* global require, process, __dirname, console */
/*
 * Packages the VS Code extension as dist/jawab-<version>.vsix.
 *
 * The extension's code lives in vscode/, but it runs the app's own interface and engine (index.html, ui/, lib/), which
 * live at the repo root, and it offers the MCP server (mcp/ plus its runtime dependencies). This script stages all of
 * that into dist/vscode-ext/ (the app under app/) and runs vsce there.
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
for (const f of ['extension.js', 'webview-html.js', 'bridge.js', 'tree-model.js', 'mcp-definition.js', 'theme.css', 'media', 'README.md']) copy(path.join('vscode', f), f);
// The app it hosts, and the MCP server (mcp/ and lib/ exactly as tested, not bundled or rewritten).
for (const f of ['index.html', 'styles.css', 'ui', 'lib']) copy(f, path.join('app', f));
for (const f of fs.readdirSync(path.join(root, 'mcp'))) if (/\.(js|mjs)$/.test(f)) copy(path.join('mcp', f), path.join('app', 'mcp', f));

// The MCP server's runtime dependencies, installed from the lockfile into app/node_modules. No dev dependencies and no
// install scripts. The lockfile copy is removed again and package.json is cut down to what the server reads (its version).
copy('package.json', path.join('app', 'package.json'));
copy('package-lock.json', path.join('app', 'package-lock.json'));
const npmCli = process.env.npm_execpath;
if (!npmCli) { console.error('Run this through "npm run vsix" so the staged install can use the same npm.'); process.exit(2); }
// Optional dependencies are the desktop app's alone (electron-updater: VS Code updates the extension itself), so they stay out.
execFileSync(process.execPath, [npmCli, 'ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: path.join(stage, 'app'), stdio: 'inherit' });
fs.rmSync(path.join(stage, 'app', 'package-lock.json'));
fs.rmSync(path.join(stage, 'app', 'node_modules', '.package-lock.json'), { force: true });
fs.writeFileSync(path.join(stage, 'app', 'package.json'), JSON.stringify({ name: rootPkg.name, version: rootPkg.version, private: true }, null, 2) + '\n');
copy(path.join('assets', 'icons', 'icon-64.png'), path.join('app', 'assets', 'icons', 'icon-64.png'));
copy(path.join('assets', 'icons', 'icon-256.png'), 'icon.png');
copy('CHANGELOG.md', 'CHANGELOG.md');
copy('LICENSE', 'LICENSE');

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vscode', 'package.json'), 'utf8'));
manifest.version = rootPkg.version;
manifest.icon = 'icon.png';
manifest.repository = { type: 'git', url: 'https://github.com/amahallawy/jawab' };
delete manifest.private; // vsce refuses to package a private manifest; nothing here publishes it
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

const out = path.join(root, 'dist', 'jawab-' + rootPkg.version + '.vsix');
const vsce = path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce');
execFileSync(process.execPath, [vsce, 'package', '--no-dependencies', '--out', out], { cwd: stage, stdio: 'inherit' });
console.log('Wrote ' + path.relative(root, out));
