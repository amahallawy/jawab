const test = require('node:test');
const assert = require('node:assert');
const { LESSON, LEARN_TEXT, lessonRequest, checkStep, cleanLearn } = require('../lib/lessons');
const { normalizeRequest, buildSpec } = require('../lib/request');
const { TEXT, fillNames } = require('../ui/text.js');
const ENGLISH_0_8_0 = require('./fixtures/lesson-en-0.8.0.json');

const ORIGIN = 'http://127.0.0.1:47615';
const IDS = ['send', 'filter', 'error', 'create', 'token'];
const LANGS = ['en', 'ar'];

const step = (id) => LESSON.steps.find((s) => s.id === id);
const specOf = (id, solved, origin = ORIGIN) => buildSpec(normalizeRequest(lessonRequest(step(id), origin, solved)));
const answer = (status) => ({ ok: true, status });
/** What the check says about a step's solved request with some of it changed. */
const check = (id, status, change = {}) => checkStep(step(id), { ...specOf(id, true), ...change }, answer(status), ORIGIN);

/** Every value is a non-empty text, both languages have the same keys, and the Arabic is Arabic. */
function assertBoth(pair, where) {
  assert.deepStrictEqual(Object.keys(pair.ar).sort(), Object.keys(pair.en).sort(), where);
  for (const lang of LANGS) {
    for (const [key, value] of Object.entries(pair[lang])) {
      assert.ok(typeof value === 'string' && value.trim() !== '', `${where} ${lang}.${key} is empty`);
      if (lang === 'ar') assert.match(value, /[\u0621-\u064a]/, `${where} ar.${key} has no Arabic`);
    }
  }
}

test('both languages are complete', () => {
  assert.strictEqual(LESSON.id, 'first-api');
  assert.deepStrictEqual(LESSON.steps.map((s) => s.id), IDS);
  assertBoth({ en: { title: LESSON.title.en }, ar: { title: LESSON.title.ar } }, 'lesson');
  for (const s of LESSON.steps) {
    assert.deepStrictEqual(Object.keys(s.text.en).sort(), ['explain', 'hint', 'task', 'title'], s.id);
    assertBoth(s.text, s.id);
  }
  assert.deepStrictEqual(Object.keys(LEARN_TEXT.en).sort(),
    ['again', 'cancel', 'close', 'doIt', 'done', 'elsewhere', 'filled', 'finished', 'next', 'noServer', 'progress', 'replace', 'replaceAsk', 'retry', 'start', 'stepOf', 'success']);
  assertBoth(LEARN_TEXT, 'LEARN_TEXT');
  for (const lang of LANGS) {
    for (const key of ['progress', 'stepOf']) {
      assert.ok(LEARN_TEXT[lang][key].includes('{n}') && LEARN_TEXT[lang][key].includes('{total}'), `${lang}.${key}`);
    }
  }
});

test('what the hints and explanations have to say', () => {
  assert.strictEqual(LESSON.title.ar, 'أول API لك');
  assert.deepStrictEqual([LEARN_TEXT.en.done, LEARN_TEXT.ar.done], ['Done', 'اكتملت']);
  assert.match(LEARN_TEXT.en.replaceAsk, /Unsaved changes will be lost/);
  assert.match(LEARN_TEXT.ar.replaceAsk, /ستُفقد التغييرات غير المحفوظة/);
  assert.deepStrictEqual([LEARN_TEXT.en.filled, LEARN_TEXT.ar.filled], ['Done for you. Now press [[request.send]].', 'عُدِّل الطلب. اضغط [[request.send]] الآن.']);
  assert.deepStrictEqual([LEARN_TEXT.en.success, LEARN_TEXT.ar.success], ['Correct.', 'أحسنت.']);
  assert.strictEqual(LEARN_TEXT.ar.doIt, 'عدِّل الطلب بدلًا مني');
  assert.ok(step('send').text.ar.task.startsWith('الطلب (request) رسالة'));
  assert.ok(step('send').text.ar.task.includes('يردّ عليها'));
  assert.ok(step('error').text.ar.task.includes('غيّر الرقم 1 الذي في آخر العنوان إلى 99'));
  assert.strictEqual(step('error').text.ar.task.split('العنوان').length, 2);
  assert.ok(step('error').text.ar.explain.includes('رسالة الخطأ مفيدة لأنها تخبرك بسبب المشكلة.'));
  assert.ok(step('create').text.ar.explain.includes('يُستخدم POST لإرسال بيانات جديدة إلى الخادم.'));
  assert.ok(step('token').text.ar.task.includes('واختر [[auth.bearer]] من قائمة [[common.type]]'));
  const token = step('token').text;
  assert.match(token.en.hint, /only practice-token.*without the word Bearer/);
  assert.match(token.ar.hint, /practice-token فقط.*دون كلمة Bearer/);
  const filter = step('filter').text;
  for (const lang of LANGS) assert.ok(filter[lang].explain.includes('[]'), lang);
  assert.ok(filter.ar.title.includes('مُعامِل (parameter)'));
  assert.ok(filter.ar.explain.includes('مُعامِلًا'));
  assert.ok(filter.ar.explain.includes('ردًا أكثر تحديدًا'));
  assert.doesNotMatch(JSON.stringify(LESSON), /(^|[^\u064f])معام/);
});

test('the sentence limits', () => {
  for (const s of LESSON.steps) {
    for (const lang of LANGS) {
      for (const key of ['task', 'explain', 'hint']) {
        assert.ok(s.text[lang][key].split(/\.(?:\s|$)/).filter(Boolean).length <= 2, `${s.id} ${lang}.${key}`);
      }
    }
  }
});

test('start and solution requests', () => {
  const rows = [
    ['send', false, 'GET', '/books'],
    ['filter', false, 'GET', '/books'],
    ['filter', true, 'GET', '/books?author=Taha'],
    ['error', false, 'GET', '/books/1'],
    ['error', true, 'GET', '/books/99'],
    ['create', false, 'GET', '/books'],
    ['create', true, 'POST', '/books'],
    ['token', false, 'GET', '/me'],
    ['token', true, 'GET', '/me'],
  ];
  for (const [id, solved, method, path] of rows) {
    const spec = specOf(id, solved);
    assert.deepStrictEqual([spec.method, spec.url], [method, ORIGIN + path], `${id} ${solved}`);
  }
  assert.strictEqual(step('send').solution, null);
  assert.deepStrictEqual(lessonRequest(step('send'), ORIGIN, true), lessonRequest(step('send'), ORIGIN, false));
});

test('the requests carry what the steps need', () => {
  // The author is in the address only: the app builds its Params rows from it.
  assert.strictEqual(lessonRequest(step('filter'), ORIGIN, true).params, undefined);

  const create = normalizeRequest(lessonRequest(step('create'), ORIGIN, false));
  assert.deepStrictEqual([create.body.mode, create.body.rawType], ['raw', 'json']);
  assert.deepStrictEqual(Object.keys(JSON.parse(create.body.raw)), ['title', 'author']);
  assert.deepStrictEqual(specOf('create', true).body, { mode: 'raw', raw: create.body.raw });

  assert.deepStrictEqual(specOf('token', false).headers, []);
  assert.deepStrictEqual(specOf('token', true).headers, [['Authorization', 'Bearer practice-token']]);
});

test('each request is a fresh copy', () => {
  const first = lessonRequest(step('token'), ORIGIN, true);
  first.auth.token = 'changed';
  first.url = 'changed';
  const second = lessonRequest(step('token'), ORIGIN, true);
  assert.deepStrictEqual([second.url, second.auth.token], [`${ORIGIN}/me`, 'practice-token']);
});

test('the check follows the steps table', () => {
  assert.strictEqual(checkStep(step('send'), specOf('send', false), answer(200), ORIGIN), 'done');
  assert.strictEqual(check('filter', 200), 'done');
  assert.strictEqual(check('error', 404), 'done');
  assert.strictEqual(check('create', 201), 'done');
  assert.strictEqual(check('token', 200), 'done');
});

test('the wrong thing is not done', () => {
  assert.strictEqual(check('filter', 200, { url: `${ORIGIN}/books` }), 'hint');
  assert.strictEqual(check('filter', 200, { url: `${ORIGIN}/books?author=` }), 'hint');
  assert.strictEqual(check('filter', 200, { url: `${ORIGIN}/books?author=%20+` }), 'hint');
  assert.strictEqual(check('error', 200), 'hint');
  assert.strictEqual(check('create', 201, { method: 'GET' }), 'hint');
  assert.strictEqual(check('create', 400), 'hint');
  assert.strictEqual(check('token', 401), 'hint');
  assert.strictEqual(check('send', 200, { method: 'DELETE' }), 'hint');
  assert.strictEqual(check('send', 200, { url: `${ORIGIN}/me` }), 'hint');
  assert.strictEqual(check('error', 404, { url: `${ORIGIN}/books` }), 'hint');
});

test('another address', () => {
  assert.strictEqual(check('send', 200, { url: 'https://example.com/books' }), 'elsewhere');
  assert.strictEqual(check('send', 200, { url: 'http://127.0.0.1:3000/books' }), 'elsewhere');
  assert.strictEqual(check('send', 200, { url: 'https://127.0.0.1:47615/books' }), 'elsewhere');
  assert.strictEqual(check('send', 200, { url: 'http://localhost.example.com:47615/books' }), 'elsewhere');
  assert.strictEqual(check('send', 200, { url: '' }), 'elsewhere');
  assert.strictEqual(check('send', 200, { url: 'http://localhost:47615/books' }), 'done');
  // The port the server really got, not the usual one.
  const other = 'http://127.0.0.1:50123';
  assert.strictEqual(checkStep(step('send'), specOf('send', false, other), answer(200), other), 'done');
  assert.strictEqual(checkStep(step('send'), specOf('send', false), answer(200), other), 'elsewhere');
});

test('a failed send', () => {
  const failed = { ok: false, error: 'connect ECONNREFUSED' };
  assert.strictEqual(checkStep(step('send'), specOf('send', false), failed, ORIGIN), 'hint');
});

test('trailing slash and Arabic digits', () => {
  assert.strictEqual(check('error', 404, { url: `${ORIGIN}/books/99/` }), 'done');
  assert.strictEqual(check('error', 404, { url: `${ORIGIN}/books/٩٩` }), 'done');
  assert.strictEqual(check('send', 200, { url: `${ORIGIN}/books/` }), 'done');
  assert.strictEqual(check('error', 404, { url: `${ORIGIN}/books/abc` }), 'hint');
  assert.strictEqual(check('error', 404, { url: `${ORIGIN}/books/%E0%A4%A` }), 'hint');
});

/** Every text of the lesson in one language: [where, text]. */
const lessonTexts = (lang) => [
  ...LESSON.steps.flatMap((s) => Object.entries(s.text[lang]).map(([key, text]) => [`${s.id}.${key}`, text])),
  ...Object.entries(LEARN_TEXT[lang]).map(([key, text]) => [`LEARN_TEXT.${key}`, text]),
];
const PLACE = /\[\[([^[\]]+)\]\]/g;

test('lesson texts name only real buttons and tabs, by key', () => {
  const used = new Set();
  for (const lang of LANGS) {
    for (const [where, text] of lessonTexts(lang)) {
      for (const [, key] of text.matchAll(PLACE)) {
        used.add(key);
        for (const other of LANGS) assert.strictEqual(typeof TEXT[other][key], 'string', `${lang} ${where}: no ${other} text for ${key}`);
      }
      let rest = text.replace(PLACE, ' ');
      assert.doesNotMatch(rest, /\[\[|\]\]/, `${lang} ${where}: a half written key`);
      if (lang === 'en' && /\.title$/.test(where)) rest = rest.replace(/^Send\b/, ''); // the verb, not the button
      rest = rest.replace(/\bType (?=author\b)/, ''); // the same: what to type, not the Type list
      assert.doesNotMatch(rest, /\b(Send|Params|Body|Auth|Learn|Key|Value|Type)\b|\bToken\b|Bearer Token/, `${lang} ${where} names a control in its own words`);
      assert.doesNotMatch(rest, /(زر|اضغط|تبويب|قائمة|خانة) +«?(إرسال|تعلّم|النوع)/, `${lang} ${where} names a control in its own words`);
    }
  }
  assert.deepStrictEqual([...used].sort(), ['auth.bearer', 'auth.token', 'common.key', 'common.type', 'common.value', 'request.send', 'sidebar.learn', 'tab.auth', 'tab.body', 'tab.params']);
});

test('the English lesson reads exactly as before', () => {
  const filled = (texts) => Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, fillNames('en', text)]));
  assert.deepStrictEqual(Object.fromEntries(LESSON.steps.map((s) => [s.id, filled(s.text.en)])), ENGLISH_0_8_0.steps);
  assert.deepStrictEqual(filled(LEARN_TEXT.en), ENGLISH_0_8_0.LEARN_TEXT);
});

test('the Arabic lesson uses the Arabic button', () => {
  assert.match(fillNames('ar', step('send').text.ar.task), /اضغط زر «إرسال»/);
  assert.match(step('send').text.ar.task, /^الطلب \(request\)/);
  assert.ok(fillNames('ar', LEARN_TEXT.ar.elsewhere).includes('تبويب «تعلّم»'));
  assert.ok(fillNames('ar', step('token').text.ar.task).includes('واختر Bearer Token من قائمة «النوع»'));
  assert.ok(fillNames('ar', step('filter').text.ar.task).includes('تبويب Params تحت'));
  assert.ok(fillNames('ar', step('filter').text.ar.task).includes('في خانة Key وكلمة Taha في خانة Value'));
});

test('the Arabic lesson puts the method on the right of the address', () => {
  for (const key of ['task', 'hint']) {
    assert.ok(step('create').text.ar[key].includes('على يمين العنوان'), key);
    assert.ok(!step('create').text.ar[key].includes('يسار'), key);
  }
});

test('saved progress is cleaned', () => {
  const empty = { done: { 'first-api': [] } };
  for (const raw of [null, undefined, [], 'x', { lang: 'ar' }, { done: { 'first-api': 'send' } }, { done: null }]) {
    assert.deepStrictEqual(cleanLearn(raw), empty, JSON.stringify(raw));
  }
  assert.deepStrictEqual(
    cleanLearn({ done: { 'first-api': ['token', 'nope', 7, 'send', 'token'], other: ['x'] } }),
    { done: { 'first-api': ['send', 'token'] } });
});

test('the saved lesson language is dropped, and its ticks are kept', () => {
  assert.deepStrictEqual(cleanLearn({ lang: 'ar', done: { 'first-api': ['send'] } }), { done: { 'first-api': ['send'] } });
});

test('saved progress with odd prototypes', () => {
  const bare = Object.create(null);
  bare.done = Object.assign(Object.create(null), { 'first-api': ['error'] });
  assert.deepStrictEqual(cleanLearn(bare), { done: { 'first-api': ['error'] } });
  const inherited = Object.create({ done: { 'first-api': ['send'] } });
  assert.deepStrictEqual(cleanLearn(inherited), { done: { 'first-api': [] } });
  const parsed = JSON.parse('{"done": {"__proto__": ["send"]}}');
  assert.deepStrictEqual(cleanLearn(parsed), { done: { 'first-api': [] } });
});
