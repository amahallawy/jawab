const test = require('node:test');
const assert = require('node:assert');
const { LESSON, LEARN_TEXT, lessonRequest, checkStep, cleanLearn } = require('../lib/lessons');
const { normalizeRequest, buildSpec } = require('../lib/request');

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
  assert.deepStrictEqual([LEARN_TEXT.en.filled, LEARN_TEXT.ar.filled], ['Done for you. Now press Send.', 'عُدِّل الطلب. اضغط Send الآن.']);
  assert.deepStrictEqual([LEARN_TEXT.en.success, LEARN_TEXT.ar.success], ['Correct.', 'أحسنت.']);
  assert.strictEqual(LEARN_TEXT.ar.doIt, 'عدِّل الطلب بدلًا مني');
  assert.ok(step('send').text.ar.task.startsWith('الطلب (request) رسالة'));
  assert.ok(step('send').text.ar.task.includes('يردّ عليها'));
  assert.ok(step('error').text.ar.task.includes('غيّر الرقم 1 الذي في آخر العنوان إلى 99'));
  assert.strictEqual(step('error').text.ar.task.split('العنوان').length, 2);
  assert.ok(step('error').text.ar.explain.includes('رسالة الخطأ مفيدة لأنها تخبرك بسبب المشكلة.'));
  assert.ok(step('create').text.ar.explain.includes('يُستخدم POST لإرسال بيانات جديدة إلى الخادم.'));
  assert.ok(step('token').text.ar.task.includes('واختر Bearer Token من قائمة Type'));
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

test('saved progress is cleaned', () => {
  const empty = (lang) => ({ lang, done: { 'first-api': [] } });
  assert.deepStrictEqual(cleanLearn(null, 'ar'), empty('ar'));
  assert.deepStrictEqual(cleanLearn(undefined, 'en'), empty('en'));
  assert.deepStrictEqual(cleanLearn([], 'en'), empty('en'));
  assert.deepStrictEqual(cleanLearn('x', 'fr'), empty('en'));
  assert.deepStrictEqual(cleanLearn({ lang: 'fr' }, 'ar'), empty('ar'));
  assert.deepStrictEqual(cleanLearn({ lang: 'en' }, 'ar'), empty('en'));
  assert.deepStrictEqual(cleanLearn({ done: { 'first-api': 'send' } }, 'en'), empty('en'));
  assert.deepStrictEqual(cleanLearn({ done: null }, 'en'), empty('en'));
  assert.deepStrictEqual(
    cleanLearn({ lang: 'ar', done: { 'first-api': ['token', 'nope', 7, 'send', 'token'], other: ['x'] } }, 'en'),
    { lang: 'ar', done: { 'first-api': ['send', 'token'] } });
});

test('saved progress with odd prototypes', () => {
  const bare = Object.assign(Object.create(null), { lang: 'ar' });
  bare.done = Object.assign(Object.create(null), { 'first-api': ['error'] });
  assert.deepStrictEqual(cleanLearn(bare, 'en'), { lang: 'ar', done: { 'first-api': ['error'] } });
  const inherited = Object.create({ lang: 'ar', done: { 'first-api': ['send'] } });
  assert.deepStrictEqual(cleanLearn(inherited, 'en'), { lang: 'en', done: { 'first-api': [] } });
  const parsed = JSON.parse('{"__proto__": {"lang": "ar"}, "done": {"__proto__": ["send"]}}');
  assert.deepStrictEqual(cleanLearn(parsed, 'en'), { lang: 'en', done: { 'first-api': [] } });
});
