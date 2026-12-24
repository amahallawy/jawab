'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TEXT } = require('../ui/text.js');

/**
 * The files whose words are all in ui/text.js.
 *
 * The check below reads one line at a time and looks for a quoted word where a line puts text in front of a person. Do not
 * trust it for these shapes, which it cannot see: a table of labels ([['id', 'Label']], { id: 'Label' }), a word returned
 * from a function, a child argument of h() (h('b', {}, 'Label')), and a word on a continuation line of a statement.
 */
const MOVED = fs.readdirSync(path.join(__dirname, '..', 'ui'))
  .filter((f) => f.endsWith('.js') && f !== 'text.js' && f !== 'learn.js') // the texts themselves; the lesson keeps its own
  .map((f) => 'ui/' + f);

/** Keys the code puts together or keeps in a table, so no search finds them as written. */
const COMPUTED_KEYS = [
  'data.workspace', 'data.environments', 'data.history', 'data.collections', // ui/state.js: T('data.' + name)
  'sidebar.collections', 'sidebar.history', 'sidebar.learn', // ui/sidebar.js: T('sidebar.' + tab)
  'history.today', 'history.yesterday', // ui/history-panel.js: DAY_KEYS
  'error.cancelled', 'error.timeout', 'error.notFound', 'error.refused', 'error.certificate', 'error.other', // errorKey() in ui/text.js
];

const OAUTH_WIRE = 'field and header names of the OAuth token request, as sent';
const TOKEN_INFO = 'auth.tokenInfo is stored in the request, so it is written in English and shown as a detail';
const UNIT = 'ms is a unit, the same in every language';
const METHOD_NAMES = 'the short method names DEL and OPT are HTTP method names, the same in every language';
/** Exact lines that may hold a quoted word, each with the reason. */
const ALLOWED = [
  { file: 'ui/collections.js', line: "return h('span', { class: 'tree-method m-' + m, text: m === 'DELETE' ? 'DEL' : m === 'OPTIONS' ? 'OPT' : m });", why: METHOD_NAMES },
  { file: 'ui/history-panel.js', line: "h('span', { class: 'tree-method m-' + r.method, text: r.method === 'DELETE' ? 'DEL' : r.method === 'OPTIONS' ? 'OPT' : r.method }),", why: METHOD_NAMES },
  { file: 'ui/history-panel.js', line: "e.source === 'mcp' ? h('span', { class: 'mcp-tag', text: 'MCP', title: T('history.mcpTitle') }) : null,", why: 'MCP is a protocol name' },
  { file: 'ui/history-panel.js', line: "h('span', { class: 'muted', dir: 'ltr', text: e.timeMs + ' ms' })),", why: UNIT },
  { file: 'ui/request-panel.js', line: "if (a.scope) fields.push({ key: 'scope', value: a.scope });", why: OAUTH_WIRE },
  { file: 'ui/request-panel.js', line: "if (a.clientAuth === 'basic') headers.push(['Authorization', 'Basic ' + b64(a.clientId + ':' + a.clientSecret)]);", why: OAUTH_WIRE },
  { file: 'ui/request-panel.js', line: "else { fields.push({ key: 'client_id', value: a.clientId }); fields.push({ key: 'client_secret', value: a.clientSecret }); }", why: OAUTH_WIRE },
  { file: 'ui/request-panel.js', line: "if (json.expires_in) bits.push('expires in ' + json.expires_in + ' s');", why: TOKEN_INFO },
  { file: 'ui/request-panel.js', line: "if (json.scope) bits.push('scope: ' + json.scope);", why: TOKEN_INFO },
  { file: 'ui/response-panel.js', line: "els.time.textContent = Math.round(res.timeMs || 0) + ' ms'; els.size.textContent = ''; setText(els.note, '');", why: UNIT },
  { file: 'ui/response-panel.js', line: "els.time.textContent = Math.round(res.timeMs) + ' ms';", why: UNIT },
];

/** Stands for a quoted string that holds a word, in a line made ready by outline(). */
const WORD = '§';

/** Where a word must not be written: each place where this interface puts text in front of a person. */
const TEXT_IN_CODE = [
  /\b(?:text|title|placeholder|label|alt|cancel|verb|question|aria-label|message|error)\s*:\s*[^,}]*§/, // properties shown now or later
  /\.(?:textContent|innerText|placeholder|title)\s*=\s*[^;]*§/,
  /\bsetText\([^;]*§/,
  /\bsetProp\([^,]*,[^,]*,[^;]*§/, // the second argument is the attribute's name
  /\btoast\([^;]*§/,
  /\b(?:failed|line|field|textField)\(\s*§/, // first argument only: the others are states and property names
  /\bsetStatus\([^,;]*§/, // anywhere in the first argument; the second is a class
  /\bshow\([^,;]*,[^,;]*§/, // ui/updates.js: the words are the second argument
  /(?<!function )\b(?:btn|rows)\([^,;]*§/, // local helpers whose first argument is the words
  /\bcreateTextNode\([^;]*§/,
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
    .replace(/,\s*[\w.]+\s*\?\s*(['"])(?:error)?\1\s*:\s*(['"])(?:error)?\2\s*\)/g, ')') // a toast's kind, chosen: ok ? '' : 'error'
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
    "show(false, 'Version ' + v)",
    "btn('Later it', false, go)",
    "rows('Sent with it', list, tip)",
    "p.appendChild(document.createTextNode(names + ' sent as written'))",
    "return { ok: false, message: 'Enter it' };",
    "return { ok: false, error: 'HTTP ' + res.status };",
    "setStatus(cancelled ? 'Close it' : T('a'), 'serr')",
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
    "toast(ok ? T('a') : T('b'), ok ? '' : 'error')",
    "toast(T('a'), parsed.warnings.length ? 'error' : '')",
    "setStatus(T('a'), 'sidle')",
    "rows(T('a'), auto, function (a) { return a.sent ? '' : T('b'); });",
    "return { ok: false, error: asDetail(res.error) };",
  ];
  assert.deepEqual(lines.filter(holdsText), []);
});

test('the moved files hold no words of their own', () => {
  assert.ok(MOVED.length >= 14, 'only ' + MOVED.length + ' files checked');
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

test('a text that is counted in either language is given its number', () => {
  const counted = Object.keys(TEXT.en).filter((key) => [TEXT.en[key], TEXT.ar[key]].some((entry) => entry && typeof entry === 'object'));
  const calls = MOVED.flatMap((file) => code(file)).flatMap((line) => counted.filter((key) => line.includes("T('" + key + "'"))
    .flatMap((key) => line.split("T('" + key + "'").slice(1).map((rest) => ({ key, rest }))));
  assert.deepEqual(calls.filter(({ rest }) => !/^,\s*\{[^}]*\bn:/.test(rest)).map(({ key }) => key), []); // without one, every count would read as "other"
  assert.deepEqual(counted.filter((key) => !calls.some((call) => call.key === key)), []);
});

/**
 * Styles that name a side of the screen. The interface runs both ways, so a style says start or end instead. A shorthand that
 * lists four sides names left and right too, when they differ.
 */
const SIDES = [
  /\b(?:margin|padding|border)-(?:left|right)\b/, /\btext-align\s*:\s*(?:left|right)\b/, /\bborder-(?:top|bottom)-(?:left|right)-radius\b/,
  /(?:^|\s)(?:left|right)\s*:/, /\b(?:float|clear)\s*:\s*(?:left|right)\b/,
];

/** The values of a shorthand, with calc() and the like in one piece. */
const values = (list) => list.trim().match(/(?:[^\s(]|\([^)]*\))+/g);
function namesSide(declaration) {
  if (SIDES.some((side) => side.test(declaration))) return true;
  const [, name, list] = /^\s*(margin|padding|inset|border-width|border-radius)\s*:\s*([^/]+)/.exec(declaration) || [];
  if (!name) return false;
  const v = values(list);
  if (name === 'border-radius') { const [a, b = a, c = a, d = b] = v; return a !== b || c !== d; }
  return v.length === 4 && v[1] !== v[3];
}
/** Left out: the toast, which is centred, and both sides at once. Each is the same either way. */
const sided = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(#toast \{[^}]*?)left: 50%/, '$1').replace(/left: 0; right: 0/g, '')
  .split(/[{};]/).map((d) => d.trim()).filter(namesSide);

test('a style that names a side is found', () => {
  const bad = ['margin-left: 1px', 'border-right: 0', 'text-align: left', 'left: 4px', 'right: 0', 'border-top-left-radius: 1px', 'margin: 0 0 2px 10px', 'border-radius: 4px 0 0 4px', 'float: right'];
  assert.deepEqual(bad.filter((d) => !sided('a { ' + d + '; }').length), []);
  const good = ['margin: 1px 2px', 'margin: 3px 6px 3px 6px', 'padding-inline-start: 1px', 'border-radius: 4px', 'text-align: start', 'inset-inline: 0', 'left: 0; right: 0', 'inset: 0'];
  assert.deepEqual(good.filter((d) => sided('a { ' + d + '; }').length), []);
});

test('the styles say start and end, not left and right', () => {
  for (const file of ['styles.css', 'vscode/theme.css']) assert.deepEqual(sided(read(file)), [], file);
});

test('the interface code sets no style on one side', () => {
  const found = fs.readdirSync(path.join(__dirname, '..', 'ui')).filter((f) => f.endsWith('.js') && f !== 'text.js')
    .flatMap((f) => code('ui/' + f).filter((line) => /\b(?:padding|margin|border)(?:-left|-right|Left|Right)\b|text-align:\s*(?:left|right)/.test(line)).map((line) => f + ': ' + line));
  assert.deepEqual(found, []);
});
