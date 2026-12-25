'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TEXT, API_TERMS, message, isMessage, detail, parts, plain, errorKey, pickLang, fillNames, withoutControls } = require('../ui/text.js');
const LATIN = require('./latin.js');

/** Adds entries under test keys and takes them out again when the test ends. */
function add(t, lang, entries) {
  Object.assign(TEXT[lang], entries);
  t.after(() => { for (const key of Object.keys(entries)) delete TEXT[lang][key]; });
}

const iso = (value) => '\u2068' + value + '\u2069';
const bare = (s) => s.replace(/[\u2068\u2069]/g, '');

test('English comes out exactly as written', (t) => {
  add(t, 'en', { 't.saved': 'Saved "{name}"' });
  assert.equal(plain('en', message('t.saved', { name: 'A {name} b' })), 'Saved "A {name} b"'); // a value is never expanded again
});

test('Arabic isolates values and counts correctly', (t) => {
  add(t, 'en', { 't.n': { one: '{n} request', other: '{n} requests' } });
  add(t, 'ar', { 't.n': { one: 'طلب واحد', two: 'طلبان', few: '{n} طلبات', many: '{n} طلبًا', other: '{n} طلب' } });
  const say = (n) => bare(plain('ar', message('t.n', { n })));
  assert.deepEqual([1, 2, 3, 11, 100].map(say), ['طلب واحد', 'طلبان', '3 طلبات', '11 طلبًا', '100 طلب']);
  assert.equal(plain('ar', message('t.n', { n: 3 })), iso('3') + ' طلبات');
  assert.equal(say(0), '0 طلب'); // no zero form: zero uses other
  assert.deepEqual([0, 1, 2].map((n) => plain('en', message('t.n', { n }))), ['0 requests', '1 request', '2 requests']);
});

test('a zero form is used for zero when an entry has one', (t) => {
  add(t, 'en', { 't.z': { zero: 'No requests', one: '{n} request', other: '{n} requests' } });
  add(t, 'ar', { 't.z': { zero: 'لا طلبات', other: '{n} طلب' } });
  assert.equal(plain('en', message('t.z', { n: 0 })), 'No requests');
  assert.equal(plain('ar', message('t.z', { n: 0 })), 'لا طلبات');
});

test('parts() tells own words, values and English details apart', (t) => {
  add(t, 'en', { 't.fail': 'Import failed: {why}', 't.got': '{n} from {host}.' });
  assert.deepEqual(parts('en', message('t.fail', { why: detail('bad file') })),
    [{ text: 'Import failed: ', kind: 'own' }, { text: 'bad file', kind: 'detail' }]);
  assert.deepEqual(parts('en', message('t.got', { n: 2, host: 'a.test' })), [
    { text: '2', kind: 'value' }, { text: ' from ', kind: 'own' }, { text: 'a.test', kind: 'value' }, { text: '.', kind: 'own' }
  ]);
  assert.equal(plain('ar', message('t.fail', { why: detail('bad file') })), 'Import failed: ' + iso('bad file'));
});

test('a missing English key throws, a missing Arabic one falls back', (t) => {
  add(t, 'en', { 't.fail': 'Import failed: {why}', 't.n': { one: '{n} request', other: '{n} requests' } });
  assert.throws(() => plain('en', message('t.none')), /t\.none/);
  assert.throws(() => plain('ar', message('t.none')), /t\.none/);
  assert.equal(plain('ar', message('t.fail', { why: 'x' })), 'Import failed: ' + iso('x'));
  // The English entry is counted by English rules.
  assert.equal(withoutControls(plain('ar', message('t.n', { n: 1 }))), '1 request');
});

test('inherited names are not texts or values', (t) => {
  add(t, 'en', { 't.c': 'a {constructor} b {toString}' });
  for (const key of ['constructor', 'toString', '__proto__']) {
    assert.throws(() => plain('en', message(key)), /No text/);
    assert.throws(() => plain('ar', message(key)), /No text/);
  }
  assert.equal(plain('en', message('t.c')), 'a {constructor} b {toString}');
});

test('double braces are literal text; a single-brace place with no value stays as written', (t) => {
  add(t, 'en', { 't.vars': '{name} (use {{variables}}, {{ name }} or {{n}}) {left}' });
  const values = { name: 'URL', variables: 'no', n: 'no' };
  assert.equal(plain('en', message('t.vars', values)), 'URL (use {{variables}}, {{ name }} or {{n}}) {left}');
  assert.equal(plain('ar', message('t.vars', values)), iso('URL') + ' (use {{variables}}, {{ name }} or {{n}}) {left}');
  assert.deepEqual(parts('en', message('t.vars')),
    [{ text: '{name} (use {{variables}}, {{ name }} or {{n}}) {left}', kind: 'own' }]);
});

test('a message inside a message is formatted in place', (t) => {
  add(t, 'en', { 't.outer': '{what} failed', 't.inner': 'Import of {name}' });
  const msg = message('t.outer', { what: message('t.inner', { name: 'a.json' }) });
  assert.equal(plain('en', msg), 'Import of a.json failed');
  assert.equal(plain('ar', msg), 'Import of ' + iso('a.json') + ' failed');
});

test('arrays are joined by the list separator, or by the one named', (t) => {
  add(t, 'en', { 't.list': 'Notes: {all}', 't.and': ' and ', 't.x': 'x{n}' });
  add(t, 'ar', { 't.and': ' و ' });
  const list = message('t.list', { all: ['a', 2, detail('b'), message('t.x', { n: 1 })] });
  assert.equal(plain('en', list), 'Notes: a, 2, b, x1');
  assert.equal(plain('ar', list), 'Notes: ' + [iso('a'), iso('2'), iso('b'), 'x' + iso('1')].join('، '));
  const both = message('t.list', { all: { items: ['a', 'b'], separator: 't.and' } });
  assert.equal(plain('en', both), 'Notes: a and b');
  assert.equal(plain('ar', both), 'Notes: ' + iso('a') + ' و ' + iso('b'));
});

test('a value comes out unchanged, markup included', (t) => {
  add(t, 'en', { 't.v': 'Name: {v}' });
  assert.equal(plain('en', message('t.v', { v: '<b>$& {{x}}</b>' })), 'Name: <b>$& {{x}}</b>');
});

test('a value cannot close or open an isolate in an Arabic sentence', (t) => {
  add(t, 'en', { 't.v': '[{v}]' });
  const msg = message('t.v', { v: 'a\u2069\u202Eb\u2067c' });
  assert.equal(plain('ar', msg), '[' + iso('abc') + ']');
  assert.equal(plain('en', msg), '[abc]'); // no isolates in English, and nothing that turns the words round
});

test('parts() gives other people\'s words without isolate controls, for every way of showing them', (t) => {
  add(t, 'en', { 't.v': '[{v}] {why}' });
  const msg = message('t.v', { v: 'a\u2069\u202E', why: detail('\u2066b\u2067c\u2068') });
  const values = (lang) => parts(lang, msg).filter((p) => p.kind !== 'own').map((p) => p.text);
  assert.deepEqual(values('ar'), ['a', 'bc']);
  assert.deepEqual(values('en'), ['a', 'bc']);
});

test('withoutControls() is for a name on its own: without controls of direction, the rest as it is', () => {
  assert.equal(withoutControls('j\u202Ak\u202Bl\u202Cm\u202Dn\u202Eo\u2066p\u2067q\u2068r\u2069s'), 'jklmnopqrs');
  assert.equal(withoutControls('می\u200Cخواهم a\nb'), 'می\u200Cخواهم a\nb');
  assert.equal(withoutControls(undefined), '');
});

test('a value cannot turn the words of the sentence round, nor in Arabic break its line', (t) => {
  add(t, 'en', { 't.v': '[{v}] {why}' });
  const lines = 'a\nb\rc\u001Cd\u001De\u001Ef\u0085g\u2028h\u2029i';
  const turns = 'j\u202Ak\u202Bl\u202Cm\u202Dn\u202Eo\u2066p\u2067q\u2068r\u2069s';
  const msg = message('t.v', { v: lines, why: detail(turns) });
  const values = (lang) => parts(lang, msg).filter((p) => p.kind !== 'own').map((p) => p.text);
  assert.deepEqual(values('ar'), ['a b c d e f g h i', 'jklmnopqrs']);
  assert.equal(plain('ar', msg), '[' + iso('a b c d e f g h i') + '] ' + iso('jklmnopqrs'));
  assert.deepEqual(values('en'), [lines, 'jklmnopqrs']); // English has no isolates for a line end to break
  assert.equal(withoutControls(plain('ar', message('t.v', { v: 'ba\u001C\u202Dse', why: 'x' }))), '[ba se] x');
});

test('a number to be grouped is grouped in Arabic and left as it is in English', (t) => {
  add(t, 'en', { 't.g': '{current} ms' });
  const msg = message('t.g', { current: { grouped: 3600000 } });
  assert.equal(plain('en', msg), '3600000 ms');
  assert.equal(plain('ar', msg), iso('3,600,000') + ' ms');
});

test('message() is frozen and isMessage() knows only its results', () => {
  const values = { n: 1 };
  const msg = message('t.n', values);
  values.n = 2;
  assert.deepEqual(msg, { key: 't.n', values: { n: 1 } });
  assert.ok(Object.isFrozen(msg) && Object.isFrozen(msg.values));
  assert.equal(isMessage(msg), true);
  for (const other of [null, undefined, 'x', 1, [], detail('x'), { key: 't.n', values: {} }]) {
    assert.equal(isMessage(other), false);
  }
  assert.deepEqual(detail('x'), { detail: 'x' });
});

test('errorKey() names the text for a send that failed', () => {
  const rows = {
    CANCELLED: 'error.cancelled', TIMEOUT: 'error.timeout', UND_ERR_CONNECT_TIMEOUT: 'error.timeout',
    UND_ERR_HEADERS_TIMEOUT: 'error.timeout', ETIMEDOUT: 'error.timeout', ENOTFOUND: 'error.notFound', EAI_AGAIN: 'error.notFound',
    ECONNREFUSED: 'error.refused', DEPTH_ZERO_SELF_SIGNED_CERT: 'error.certificate', SELF_SIGNED_CERT_IN_CHAIN: 'error.certificate',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'error.certificate', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'error.certificate',
    CERT_HAS_EXPIRED: 'error.certificate', ERR_TLS_CERT_ALTNAME_INVALID: 'error.certificate'
  };
  for (const [code, key] of Object.entries(rows)) assert.equal(errorKey(code), key, code);
  for (const code of ['EPIPE', undefined, null, '', 'constructor', '__proto__', 'toString']) assert.equal(errorKey(code), 'error.other', String(code));
  for (const key of [...Object.values(rows), 'error.other']) assert.equal(TEXT.en[key], '{detail}', key);
});

test('a saved choice wins, then the system, then English', () => {
  assert.equal(pickLang('en', 'ar-EG'), 'en');
  assert.equal(pickLang('ar', 'en-US'), 'ar');
  assert.equal(pickLang(null, 'ar-EG'), 'ar');
  assert.equal(pickLang(null, 'AR'), 'ar');
  assert.equal(pickLang(undefined, 'fr'), 'en');
  assert.equal(pickLang(undefined, 'arn'), 'en'); // Mapudungun, not Arabic
  assert.equal(pickLang(undefined, undefined), 'en');
  for (const bad of ['fr', 5, {}, '', ['ar']]) assert.equal(pickLang(bad, 'ar'), 'ar');
});

// The English labels are the ones Electron showed for these menu items before they were named here.
test('the desktop menu has its words in both languages', () => {
  const english = {
    edit: 'Edit', view: 'View', help: 'Help', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    reload: 'Reload', devTools: 'Toggle Developer Tools', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', actualSize: 'Actual Size',
    checkUpdates: 'Check for Updates', checkAutomatically: 'Check for Updates Automatically', feedback: 'Send Feedback', allFiles: 'All files', json: 'JSON',
  };
  for (const [name, words] of Object.entries(english)) {
    assert.equal(TEXT.en['menu.' + name], words, name);
    assert.equal(typeof TEXT.ar['menu.' + name], 'string', name);
    if (name !== 'json') assert.notEqual(TEXT.ar['menu.' + name], words, name);
  }
});

test('the language menu is named in both languages at once', () => {
  assert.equal(TEXT.en['topbar.language'], 'Language / اللغة');
  assert.equal(TEXT.ar['topbar.language'], 'Language / اللغة');
});

test('English and Arabic have a list separator', () => {
  assert.equal(TEXT.en['list.separator'], ', ');
  assert.equal(TEXT.ar['list.separator'], '، ');
});

/** The forms of an entry: { other: text } for a plain string. */
const forms = (entry) => (typeof entry === 'string' ? { other: entry } : entry);
const LITERAL = /\{\{[^{}]*\}\}/g; // one of Jawab's own variables, shown as written
/** The places of a text, sorted, and its {{variables}} too: both must be the same in the two languages. */
const placesOf = (text) => [...new Set([...(text.match(LITERAL) || []), ...(text.replace(LITERAL, '').match(/\{\w+\}/g) || [])])].sort();

/** What is wrong with the places of an entry in two languages. zero, one and two may say the number in words. */
function placeProblems(key, en, ar) {
  const all = (entry) => [...new Set(Object.values(forms(entry)).flatMap(placesOf))].sort();
  const problems = [];
  if (all(en).join() !== all(ar).join()) problems.push(key + ': en ' + all(en) + ' / ar ' + all(ar));
  for (const [lang, entry] of [['en', en], ['ar', ar]]) {
    for (const [form, text] of Object.entries(forms(entry))) {
      const left = all(entry).filter((p) => !placesOf(text).includes(p) && !(p === '{n}' && ['zero', 'one', 'two'].includes(form)));
      if (left.length) problems.push(key + ': ' + lang + '.' + form + ' has no ' + left);
    }
  }
  return problems;
}

test('both languages have the same keys and the same places', () => {
  assert.deepEqual(Object.keys(TEXT.ar).sort(), Object.keys(TEXT.en).sort());
  const problems = [];
  for (const key of Object.keys(TEXT.en)) {
    problems.push(...placeProblems(key, TEXT.en[key], TEXT.ar[key]));
    for (const lang of ['en', 'ar']) {
      for (const text of Object.values(forms(TEXT[lang][key]))) if (typeof text !== 'string' || !text.trim()) problems.push(key + ': empty in ' + lang);
    }
  }
  assert.deepEqual(problems, []);
});

test('a place in only one language, or missing from one count form, is found', () => {
  const bad = [
    ['{a} x', 'x'], ['x', 'x {a}'], ['x', { one: 'x', other: '{n} x' }], ['{a} {{b}}', '{a}'], ['x', 'x {{b}}'],
    [{ one: '{n} {a}', other: '{n} {a}' }, { one: 'x', two: '{a}', few: '{n} {a}', many: '{n} {a}', other: '{n} {a}' }],
    [{ one: '{n}', other: '{n}' }, { one: 'x', two: 'x', few: 'x', many: '{n}', other: '{n}' }],
  ];
  assert.deepEqual(bad.filter(([en, ar]) => !placeProblems('k', en, ar).length), []);
  assert.deepEqual(placeProblems('k', { one: '{n} {a}', other: '{n} {a}' }, { zero: '{a}', one: '{a}', two: '{a}', few: '{n} {a}', many: '{a} {n}', other: '{n} {a}' }), []);
});

test('spaces and line breaks around a text are the same in both languages', () => {
  const around = (text) => [text.match(/^\s*/)[0], text.match(/\s*$/)[0]];
  for (const key of Object.keys(TEXT.en)) {
    const [english] = Object.values(forms(TEXT.en[key]));
    for (const text of Object.values(forms(TEXT.ar[key] ?? ''))) assert.deepEqual(around(text), around(english), key);
  }
});

test('counted Arabic texts have every form', () => {
  const need = ['one', 'two', 'few', 'many', 'other'];
  for (const key of Object.keys(TEXT.en)) {
    const entry = TEXT.ar[key];
    if (typeof TEXT.en[key] === 'object') assert.equal(typeof entry, 'object', key + ' is counted in English only');
    if (typeof entry === 'object') assert.deepEqual(Object.keys(entry).filter((f) => f !== 'zero'), need, key);
  }
});

test('Latin words in Arabic are API terms', () => {
  assert.ok(Object.keys(TEXT.ar).length > 1 && API_TERMS.length > 1);
  const terms = [...API_TERMS].sort((a, b) => b.length - a.length);
  const whole = (term) => new RegExp('(?<![A-Za-z])' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z])', 'g');
  const found = [];
  for (const [key, entry] of Object.entries(TEXT.ar)) {
    for (const text of Object.values(forms(entry))) {
      let rest = text;
      for (const allowed of LATIN[key] || []) {
        if (!rest.includes(allowed)) found.push(key + ': the exception "' + allowed + '" is not in the text');
        rest = rest.split(allowed).join(' ');
      }
      rest = rest.replace(LITERAL, ' ').replace(/\{\w+\}/g, ' ');
      for (const term of terms) rest = rest.replace(whole(term), ' ');
      if (/[A-Za-z]{2,}/.test(rest)) found.push(key + ': ' + rest.match(/[A-Za-z]{2,}/g));
    }
  }
  assert.deepEqual(found, []);
});

test('Arabic texts use Arabic punctuation and the digits 0 to 9', () => {
  const code = ['curl.example', 'graphql.queryExample', 'graphql.variablesExample', 'extract.help'];
  for (const [key, entry] of Object.entries(TEXT.ar)) {
    for (const text of Object.values(forms(entry))) {
      assert.doesNotMatch(text, /[\u0660-\u0669\u06f0-\u06f9]/, key);
      if (!code.includes(key)) assert.doesNotMatch(text.replace(/https?:\S+/, ''), /[,;?"]/, key);
    }
  }
});

test('names that become a person\'s own data are plain text', () => {
  for (const lang of ['en', 'ar']) {
    for (const key of Object.keys(TEXT.en).filter((k) => k.startsWith('name.'))) {
      assert.equal(typeof TEXT[lang][key], 'string', key);
      assert.doesNotMatch(TEXT[lang][key], /[{}\u200e\u200f\u202a-\u202e\u2066-\u2069]/, key);
    }
    assert.match(TEXT[lang]['name.copySuffix'], /^ \S/);
  }
});

test('counted Arabic sentences read correctly together', () => {
  const say = (key, values) => bare(plain('ar', message(key, values)));
  const imported = (requests, folders) => say('import.counts', { requests: message('count.requests', { n: requests }), folders: message('count.folders', { n: folders }) });
  assert.deepEqual([[0, 0], [1, 1], [2, 2], [3, 0], [11, 3], [100, 11], [3, 100]].map(([r, f]) => imported(r, f)), [
    'لا توجد طلبات (بدون مجلدات)', 'طلب واحد في مجلد واحد', 'طلبان في مجلدين', '3 طلبات (بدون مجلدات)',
    '11 طلبًا في 3 مجلدات', '100 طلب في 11 مجلدًا', '3 طلبات في 100 مجلد']);
  const empty = (count, n) => say('import.emptyValues', { count: message('count.variables', { n: count }), n });
  assert.deepEqual([[1, 1], [3, 2], [11, 3], [100, 11]].map(([c, n]) => empty(c, n)), [
    'متغير واحد، والقيمة فارغة في متغير واحد', '3 متغيرات، والقيمة فارغة في متغيرين',
    '11 متغيرًا، والقيمة فارغة في 3 متغيرات', '100 متغير، والقيمة فارغة في 11 متغيرًا']);
  const warning = (names) => ['response.unresolved', 'response.sentAsWritten'].map((key) => say(key, { n: names.length, names })).join('');
  assert.deepEqual([['a'], ['a', 'b'], ['a', 'b', 'c']].map(warning), [
    'متغير غير معرّف: a. أُرسل كما كُتب.', 'متغيران غير معرّفين: a، b. أُرسلا كما كُتبا.', 'متغيرات غير معرّفة: a، b، c. أُرسلت كما كُتبت.']);
});

test('in the page it adds the one global UIText', () => {
  const window = {};
  window.self = window;
  vm.createContext(window);
  const before = Object.keys(window);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'text.js'), 'utf8'), window);
  assert.deepEqual(Object.keys(window).filter((k) => !before.includes(k)), ['UIText']);
  assert.deepEqual(Object.keys(window.UIText), ['TEXT', 'message', 'isMessage', 'detail', 'parts', 'plain', 'withoutControls', 'errorKey', 'pickLang', 'fillNames', 'API_TERMS']);
});

test('every word of index.html has a key, with the same English', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const body = html.slice(html.indexOf('<body'), html.indexOf('<script'));
  const words = (s) => s !== 'Jawab' && /\p{L}/u.test(s.replace(/&#?\w+;/g, ''));
  const own = { en: 'English', ar: 'العربية' }; // each language's own name, never translated
  let seen = 0, names = 0;
  for (const [, tag, attributes, text] of body.matchAll(/<([a-z][\w-]*)\b([^>]*)>([^<]*)/g)) {
    const attr = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    for (const [name, value] of [['text', text.trim()], ['title', attr.title], ['placeholder', attr.placeholder], ['aria-label', attr['aria-label']]]) {
      const key = attr['data-t-' + name];
      if (tag === 'option' && name === 'text' && own[attr.lang] === value && attr.value === attr.lang && key === undefined) { names++; continue; }
      if (key === undefined) assert.ok(!value || !words(value), 'no key for ' + name + ' "' + value + '"');
      else { seen++; assert.equal(TEXT.en[key], value, key); }
    }
  }
  assert.ok(seen > 20, 'only ' + seen + ' keys found');
  assert.equal(names, 2, 'the language menu offers both languages by their own names');
});

test('fillNames puts a key’s text in the place that names it', (t) => {
  add(t, 'en', { 't.latin': 'Params', 't.word': 'Go', 't.mixed': 'Kind' });
  add(t, 'ar', { 't.latin': 'Params', 't.word': 'اذهب', 't.mixed': 'نوع API' });
  assert.equal(fillNames('en', 'Press [[t.word]], open [[t.latin]] and [[t.word]] [].'), 'Press Go, open Params and Go [].');
  assert.equal(fillNames('ar', 'اضغط [[t.word]] في [[t.latin]] ثم [[t.mixed]]'), 'اضغط «اذهب» في Params ثم «نوع API»');
  assert.throws(() => fillNames('en', '[[t.none]]'), /t\.none/);
  assert.throws(() => fillNames('ar', '[[toString]]'), /toString/);
});
