'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TEXT } = require('../ui/text.js');

/** The files whose words are all in ui/text.js. */
const MOVED = ['collections', 'sidebar', 'history-panel', 'env-manager', 'state', 'editor'].map((n) => 'ui/' + n + '.js');

/** Keys the code puts together or keeps in a table, so no search finds them as written. */
const COMPUTED_KEYS = [
  'data.workspace', 'data.environments', 'data.history', 'data.collections', // ui/state.js: T('data.' + name)
  'sidebar.collections', 'sidebar.history', 'sidebar.learn', // ui/sidebar.js: T('sidebar.' + tab)
  'history.today', 'history.yesterday', // ui/history-panel.js: DAY_KEYS
];

const METHOD_NAMES = 'the short method names DEL and OPT are HTTP method names, the same in every language';
/** Exact lines that may hold a quoted word, each with the reason. */
const ALLOWED = [
  { file: 'ui/collections.js', line: "return h('span', { class: 'tree-method m-' + m, text: m === 'DELETE' ? 'DEL' : m === 'OPTIONS' ? 'OPT' : m });", why: METHOD_NAMES },
  { file: 'ui/history-panel.js', line: "h('span', { class: 'tree-method m-' + r.method, text: r.method === 'DELETE' ? 'DEL' : r.method === 'OPTIONS' ? 'OPT' : r.method }),", why: METHOD_NAMES },
  { file: 'ui/history-panel.js', line: "e.source === 'mcp' ? h('span', { class: 'mcp-tag', text: 'MCP', title: T('history.mcpTitle') }) : null,", why: 'MCP is a protocol name' },
  { file: 'ui/history-panel.js', line: "h('span', { class: 'muted', text: e.timeMs + ' ms' })),", why: 'ms is a unit, the same in every language' },
];

/** Stands for a quoted string that holds a word, in a line made ready by outline(). */
const WORD = '§';

/** Where a word must not be written: each place where this interface puts text in front of a person. */
const TEXT_IN_CODE = [
  /\b(?:text|title|placeholder|label|alt|cancel|verb|question|aria-label)\s*:\s*[^,}]*§/, // h() and openModal() properties
  /\.(?:textContent|innerText|placeholder|title)\s*=\s*[^;]*§/,
  /\bsetText\([^;]*§/,
  /\bsetProp\([^,]*,[^,]*,[^;]*§/, // the second argument is the attribute's name
  /\btoast\([^;]*§/,
  /\b(?:failed|line|setStatus|field|textField)\(\s*§/, // first argument only: the others are states and property names
  /\bask\([^,;]*§/, // the question
  /\bask\([^,;]*,[^,;]*,[^,;]*§/, // the button; the argument between them is an id
  /\.push\([^;]*§/, // menu entries and lists of reasons
];

/**
 * The line with each quoted string reduced to WORD, when it holds two letters in a row, or to "". A quoted property name
 * ('aria-label':) is written bare, and a toast's kind is left out: neither is text.
 */
function outline(line) {
  return line
    .replace(/,\s*(['"])(?:error|subtle)\1\s*\)/g, ')')
    .replace(/([{,]\s*)(['"])([\w-]+)\2(?=\s*:)/g, '$1$3')
    .replace(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g, (all, quote, body) => {
      const words = quote === '`' ? body.replace(/\$\{[^}]*\}/g, '') : body;
      return /[A-Za-z]{2}/.test(words) ? WORD : '""';
    });
}

/** Takes the key, the first argument, out of every T( call of an outlined line, and says what the calls were given besides. */
function takeKeys(line) {
  let rest = line;
  const values = [];
  const last = () => [...rest.matchAll(/\bT\(/g)].pop(); // the innermost first, so that its key is gone before its caller's values are read
  for (let m = last(); m; m = last()) {
    let depth = 0, comma = -1, i = m.index + 2;
    for (; i < rest.length; i++) {
      const c = rest[i];
      if ('([{'.includes(c)) depth++;
      else if (depth === 0 && c === ')') break;
      else if (')]}'.includes(c)) depth--;
      else if (depth === 0 && c === ',' && comma < 0) comma = i;
    }
    const given = comma < 0 ? '' : rest.slice(comma, i);
    values.push(given);
    rest = rest.slice(0, m.index) + 'key(' + given + rest.slice(i);
  }
  return { rest, values };
}

/** Does this line of code hold words of its own? */
function holdsText(line) {
  const { rest, values } = takeKeys(outline(line));
  // a separator is named by its key, which the test of the keys checks
  return TEXT_IN_CODE.some((pattern) => pattern.test(rest)) || values.some((v) => v.replace(/\bseparator\s*:\s*§/g, '').includes(WORD));
}

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const code = (file) => read(file)
  .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, '')) // keeps the line numbers
  .split(/\r?\n/).map((line) => line.replace(/(^|\s)\/\/.*$/, '').trim());

test('a line with words of its own is found', () => {
  const lines = [
    "setText(err, 'Enter a name')",
    "setProp(label, 'title', 'Linked to it')",
    "toast(x ? 'Saved it' : T('a'))",
    "toast('\"' + n + '\" saved')",
    "toast('Could not do it', 'error')",
    "ask('Discard it?', 'discard', T('a'), action)",
    "ask(T('a'), 'discard', 'Discard', action)",
    "entries.push(['Rename', f])",
    "reasons.push('it was changed')",
    "h('button', { 'aria-label': 'Close it' })",
    "h('button', { text: 'Close it' })",
    "el.textContent = 'Close it';",
    "line('Imported it')",
    "T('x', { name: 'some words' })",
    "toast(T('x', { name: T('y'), other: 'some words' }))",
  ];
  const templates = lines.map((line) => line.replace(/'(Enter a name|Linked to it|Saved it|Discard it\?|Rename|Close it|some words)'/g, '`$1`'));
  assert.deepEqual([...lines, ...templates, 'toast(`${n} saved`)'].filter((line) => !holdsText(line)), []);
});

test('ordinary code is not taken for words', () => {
  const lines = [
    "h('div', { class: 'empty-note big', id: 'save-error' })",
    "document.getElementById('url-input').focus()",
    "toast(T('a'), 'error')",
    "toast(T('data.updated'), 'subtle')",
    "toast(T('data.saveFailed', { name: T('data.' + name), why: asDetail(e) }), 'error')",
    "setText(err, '')",
    "setText(b, env.name || T('env.unnamed'))",
    "setText(el, on ? '' : value)",
    "setProp(label, 'title', l ? T('editor.linkedTitle') : T('editor.notSavedTitle'))",
    "ask(T('editor.discardQuestion'), 'discard', T('editor.discard'), action)",
    "h('span', { text: T('mcp.question', { reasons: { items: reasons, separator: 'mcp.reasonSeparator' }, key: key }) })",
    "failed(kind === 'postman-v1' ? T('import.postmanV1') : T('import.notRecognised'))",
    "sig.push('n' + (l.node.modifiedAt || 0) + ':' + (prev || ''))",
    "h('button', { attrs: { 'aria-describedby': 'mcp-confirm-text' }, text: T(verbKey) })",
  ];
  assert.deepEqual(lines.filter(holdsText), []);
});

test('the moved files hold no words of their own', () => {
  const found = [], used = new Set();
  for (const file of MOVED) {
    code(file).forEach((line, i) => {
      const allowed = ALLOWED.find((a) => a.file === file && a.line === line);
      if (allowed) { used.add(allowed); return; }
      if (holdsText(line)) found.push(file + ':' + (i + 1) + '  ' + line);
    });
  }
  assert.deepEqual(found, []);
  assert.deepEqual(ALLOWED.filter((a) => !used.has(a)), [], 'an exception that matches no line any more');
});

test('every key the interface names is in the text file', () => {
  const missing = COMPUTED_KEYS.filter((key) => !Object.hasOwn(TEXT.en, key)).map((key) => 'computed: ' + key);
  for (const file of fs.readdirSync(path.join(__dirname, '..', 'ui')).filter((f) => f.endsWith('.js'))) {
    const source = read('ui/' + file);
    const keys = [
      ...source.matchAll(/\bT\('([\w.]+)'\s*[,)]/g),
      ...source.matchAll(/\bmcpGate\([^\n]*?,\s*'(?:url|token)',\s*'([^']+)'/g),
      ...source.matchAll(/\bseparator:\s*'([^']+)'/g),
    ];
    for (const [, key] of keys) if (!Object.hasOwn(TEXT.en, key)) missing.push(file + ': ' + key);
  }
  assert.deepEqual(missing, []);
});
