// The Marketplace listing: what the manifest and the extension README must satisfy to be accepted, and the rules the
// publish job in the release workflow must keep (AgDR-0007).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vscode', 'package.json'), 'utf8'));
const readme = fs.readFileSync(path.join(root, 'vscode', 'README.md'), 'utf8');
const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');

const CATEGORIES = ['Programming Languages', 'Snippets', 'Linters', 'Themes', 'Debuggers', 'Formatters', 'Keymaps', 'SCM Providers', 'Other',
  'Extension Packs', 'Language Packs', 'Data Science', 'Machine Learning', 'Visualization', 'Notebooks', 'Education', 'Testing', 'AI', 'Chat'];

test('the manifest has what a listing needs', () => {
  assert.strictEqual(manifest.publisher, 'amahallawy');
  assert.ok(manifest.displayName && manifest.description && manifest.license);
  assert.ok(manifest.categories.length > 0 && manifest.categories.every((c) => CATEGORIES.includes(c)), 'unknown category: ' + manifest.categories);
  assert.ok(manifest.keywords.length <= 30, 'the Marketplace allows at most 30 keywords');
  assert.strictEqual(new Set(manifest.keywords).size, manifest.keywords.length, 'duplicate keyword');
  assert.match(manifest.galleryBanner.color, /^#[0-9a-f]{6}$/i);
  // The homepage is the landing page (site/, AgDR-0009); the other links stay on the repository.
  assert.strictEqual(manifest.homepage, 'https://amahallawy.github.io/jawab/');
  for (const url of [manifest.bugs.url, manifest.qna]) assert.match(url, /^https:\/\/github\.com\/amahallawy\/jawab/);
});

test('the MCP server stays off by default and out of reach of workspace settings', () => {
  const setting = manifest.contributes.configuration.properties['jawab.mcp.enabled'];
  assert.strictEqual(setting.default, false);
  assert.strictEqual(setting.scope, 'application');
});

test('the empty view offers the first lesson in English and in Arabic, in the words the interface uses', () => {
  const { TEXT } = require('../ui/text.js');
  const { contents } = manifest.contributes.viewsWelcome.find((v) => v.view === 'jawab.collections');
  const links = [...contents.matchAll(/^\[([^\]]+)\]\(command:([\w.]+)(?:\?([^)]*))?\)$/gm)]
    .map((m) => ({ words: m[1], command: m[2], args: m[3] ? JSON.parse(decodeURIComponent(m[3])) : [] }));
  assert.deepStrictEqual(links.map((l) => [l.command, ...l.args]), [['jawab.openLesson', 'en'], ['jawab.openLesson', 'ar'], ['jawab.open']]);
  for (const { words, args: [lang] } of links.slice(0, 2)) assert.ok(TEXT[lang]['collections.learnLink'].includes(words), words);
  const known = manifest.contributes.commands.map((c) => c.command);
  for (const l of links) assert.ok(known.includes(l.command), l.command);
});

test("the extension README's images are ones the Marketplace accepts", () => {
  const images = [...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]);
  assert.ok(images.length >= 1, 'the listing should show a screenshot');
  for (const url of images) {
    assert.match(url, /^https:\/\//, 'image URLs must be https: ' + url);
    assert.doesNotMatch(url, /\.svg(\?|$)/i, 'SVG images are refused: ' + url);
  }
  const local = images.filter((u) => u.startsWith('https://raw.githubusercontent.com/amahallawy/jawab/main/'));
  for (const url of local) assert.ok(fs.existsSync(path.join(root, url.slice('https://raw.githubusercontent.com/amahallawy/jawab/main/'.length))), 'missing file for ' + url);
});

test('the Marketplace job is opt-in, tag-only, and the only one that may ask for an identity token', () => {
  const at = workflow.indexOf('\n  marketplace:');
  assert.ok(at > 0, 'no marketplace job');
  const before = workflow.slice(0, at);
  const job = workflow.slice(at);
  assert.doesNotMatch(before, /id-token/, 'only the marketplace job may request an OIDC token');
  assert.match(job, /if: github\.event_name == 'push' && vars\.MARKETPLACE_PUBLISH == 'true'/);
  assert.match(job, /needs: publish/);
  assert.match(job, /id-token: write/);
  assert.match(job, /npm ci --ignore-scripts/);
  assert.match(job, /vsce publish --oidc --packagePath/);
  assert.doesNotMatch(workflow, /VSCE_PAT|secrets\./, 'publishing must not use a stored token');
  assert.doesNotMatch(job, /npx/, 'use the lockfile\'s vsce, not whatever npx resolves');
});
