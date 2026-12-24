'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TEXT } = require('../ui/text.js');

/** The files whose words are all in ui/text.js. */
const MOVED = ['collections', 'sidebar', 'history-panel', 'env-manager', 'state', 'editor'].map((n) => 'ui/' + n + '.js');

const TEXT_IN_CODE = [
  /\b(?:text|title|placeholder|label|alt|cancel|verb|question)\s*:\s*[^,}]*['"][^'"]*[A-Za-z]{2}[^'"]*['"]/,
  /\.(?:textContent|placeholder|title)\s*=\s*[^;]*['"][^'"]*[A-Za-z]{2}[^'"]*['"]/,
  /\b(?:toast|failed|line|setStatus|field|textField)\(\s*['"][^'"]*[A-Za-z]{2}/,
];

const METHOD_NAMES = 'the short method names DEL and OPT are HTTP method names, the same in every language';
/** Exact lines that may hold a quoted word, each with the reason. */
const ALLOWED = [
  { file: 'ui/collections.js', line: "return h('span', { class: 'tree-method m-' + m, text: m === 'DELETE' ? 'DEL' : m === 'OPTIONS' ? 'OPT' : m });", why: METHOD_NAMES },
  { file: 'ui/history-panel.js', line: "h('span', { class: 'tree-method m-' + r.method, text: r.method === 'DELETE' ? 'DEL' : r.method === 'OPTIONS' ? 'OPT' : r.method }),", why: METHOD_NAMES },
  { file: 'ui/history-panel.js', line: "e.source === 'mcp' ? h('span', { class: 'mcp-tag', text: 'MCP', title: T('history.mcpTitle') }) : null,", why: 'MCP is a protocol name' },
  { file: 'ui/history-panel.js', line: "h('span', { class: 'muted', text: e.timeMs + ' ms' })),", why: 'ms is a unit, the same in every language' },
];

/** The line without its T(...) calls, whose quoted strings are keys. */
function withoutT(line) {
  let out = line;
  for (let m = /\bT\(/.exec(out); m; m = /\bT\(/.exec(out)) {
    let depth = 0, quote = '', i = m.index + 1;
    for (; i < out.length; i++) {
      const c = out[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; }
      else if (c === '\'' || c === '"') quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    out = out.slice(0, m.index) + out.slice(i + 1);
  }
  return out;
}

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const code = (file) => read(file)
  .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, '')) // keeps the line numbers
  .split(/\r?\n/).map((line) => line.replace(/(^|\s)\/\/.*$/, '').trim());

test('the moved files hold no words of their own', () => {
  const found = [], used = new Set();
  for (const file of MOVED) {
    code(file).forEach((line, i) => {
      const allowed = ALLOWED.find((a) => a.file === file && a.line === line);
      if (allowed) { used.add(allowed); return; }
      const judged = withoutT(line);
      if (TEXT_IN_CODE.some((pattern) => pattern.test(judged))) found.push(file + ':' + (i + 1) + '  ' + line);
    });
  }
  assert.deepEqual(found, []);
  assert.deepEqual(ALLOWED.filter((a) => !used.has(a)), [], 'an exception that matches no line any more');
});

test('every key the interface names is in the text file', () => {
  const missing = [];
  for (const file of fs.readdirSync(path.join(__dirname, '..', 'ui')).filter((f) => f.endsWith('.js'))) {
    const source = read('ui/' + file);
    const keys = [...source.matchAll(/\bT\('([\w.]+)'\s*[,)]/g), ...source.matchAll(/\bmcpGate\([^\n]*?,\s*'(?:url|token)',\s*'([^']+)'/g)];
    for (const [, key] of keys) if (!Object.hasOwn(TEXT.en, key)) missing.push(file + ': ' + key);
  }
  assert.deepEqual(missing, []);
});
