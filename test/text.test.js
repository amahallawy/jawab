'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TEXT, message, isMessage, detail, parts, plain, errorKey } = require('../ui/text.js');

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
  assert.equal(bare(plain('ar', message('t.n', { n: 1 }))), '1 request');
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
  assert.equal(plain('ar', msg), '[' + iso('a\u202Ebc') + ']');
  assert.equal(plain('en', msg), '[a\u2069\u202Eb\u2067c]');
});

test('in Arabic parts() gives other people\'s words without isolate controls, for every way of showing them', (t) => {
  add(t, 'en', { 't.v': '[{v}] {why}' });
  const msg = message('t.v', { v: 'a\u2069\u202E', why: detail('\u2066b\u2067c\u2068') });
  const values = (lang) => parts(lang, msg).filter((p) => p.kind !== 'own').map((p) => p.text);
  assert.deepEqual(values('ar'), ['a\u202E', 'bc']);
  assert.deepEqual(values('en'), ['a\u2069\u202E', '\u2066b\u2067c\u2068']); // English is shown as it came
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

test('English and Arabic have a list separator', () => {
  assert.equal(TEXT.en['list.separator'], ', ');
  assert.equal(TEXT.ar['list.separator'], '، ');
});

test('in the page it adds the one global UIText', () => {
  const window = {};
  window.self = window;
  vm.createContext(window);
  const before = Object.keys(window);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'text.js'), 'utf8'), window);
  assert.deepEqual(Object.keys(window).filter((k) => !before.includes(k)), ['UIText']);
  assert.deepEqual(Object.keys(window.UIText), ['TEXT', 'message', 'isMessage', 'detail', 'parts', 'plain', 'errorKey']);
});

test('every word of index.html has a key, with the same English', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const body = html.slice(html.indexOf('<body'), html.indexOf('<script'));
  const words = (s) => s !== 'Jawab' && /\p{L}/u.test(s.replace(/&#?\w+;/g, ''));
  let seen = 0;
  for (const [, , attributes, text] of body.matchAll(/<([a-z][\w-]*)\b([^>]*)>([^<]*)/g)) {
    const attr = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    for (const [name, value] of [['text', text.trim()], ['title', attr.title], ['placeholder', attr.placeholder], ['aria-label', attr['aria-label']]]) {
      const key = attr['data-t-' + name];
      if (key === undefined) assert.ok(!value || !words(value), 'no key for ' + name + ' "' + value + '"');
      else { seen++; assert.equal(TEXT.en[key], value, key); }
    }
  }
  assert.ok(seen > 20, 'only ' + seen + ' keys found');
});
