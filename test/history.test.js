const test = require('node:test');
const assert = require('node:assert');
const H = require('../lib/history');
const R = require('../lib/request');

const e = (id, ts, over) => Object.assign({ id, ts, request: { method: 'GET', url: 'http://h/' + id }, status: 200, timeMs: 5, sizeBytes: 1 }, over);

test('addEntry: newest first, capped at 300, does not mutate input', () => {
  let list = [];
  for (let i = 0; i < 305; i++) list = H.addEntry(list, e('id' + i, i), H.HISTORY_CAP);
  assert.strictEqual(list.length, 300);
  assert.strictEqual(list[0].id, 'id304'); assert.strictEqual(list[299].id, 'id5');
  const before = list.slice();
  H.addEntry(list, e('x', 1), 300);
  assert.deepStrictEqual(list, before);
  assert.strictEqual(H.addEntry([e('a', 1), e('b', 0)], e('c', 2), 2).length, 2);
});

test('addEntry: size guard drops the oldest entries but keeps the new one', () => {
  const big = (id) => e(id, 1, { request: { method: 'GET', url: 'x'.repeat(1000) } });
  const out = H.addEntry([big('a'), big('b'), big('c')], big('new'), 300, 2500);
  assert.strictEqual(out[0].id, 'new'); assert.ok(out.length < 4 && out.length >= 1);
  assert.strictEqual(H.addEntry([], big('only'), 300, 10).length, 1);
});

test('removeEntry', () => {
  assert.deepStrictEqual(H.removeEntry([e('a', 1), e('b', 2)], 'a').map((x) => x.id), ['b']);
});

test('dayLabel / groupByDay: Today, Yesterday, then the date (local time)', () => {
  const now = new Date(2026, 11, 7, 15, 0).getTime();
  assert.strictEqual(H.dayLabel(new Date(2026, 11, 7, 0, 1).getTime(), now), 'Today');
  assert.strictEqual(H.dayLabel(new Date(2026, 11, 6, 23, 59).getTime(), now), 'Yesterday');
  assert.strictEqual(H.dayLabel(new Date(2026, 11, 5, 12).getTime(), now), '2026-12-05');
  assert.strictEqual(H.dayLabel(new Date(2026, 0, 1, 12).getTime(), new Date(2026, 0, 1, 18).getTime()), 'Today');
  assert.strictEqual(H.dayLabel(new Date(2025, 11, 31, 12).getTime(), new Date(2026, 0, 1, 9).getTime()), 'Yesterday'); // across a year boundary
  const g = H.groupByDay([e('a', new Date(2026, 11, 7, 14).getTime()), e('b', new Date(2026, 11, 7, 9).getTime()), e('c', new Date(2026, 11, 6, 9).getTime()), e('d', new Date(2026, 11, 1).getTime())], now);
  assert.deepStrictEqual(g.map((x) => [x.label, x.entries.map((y) => y.id).join('')]), [['Today', 'ab'], ['Yesterday', 'c'], ['2026-12-01', 'd']]);
});

test('historyMatches on method, URL, status', () => {
  const x = e('a', 1, { request: { method: 'POST', url: 'http://api.test/Orders' }, status: 404 });
  assert.ok(H.historyMatches(x, 'orders')); assert.ok(H.historyMatches(x, 'post')); assert.ok(H.historyMatches(x, '404'));
  assert.ok(H.historyMatches(x, '')); assert.ok(!H.historyMatches(x, 'users'));
  assert.ok(H.historyMatches(e('b', 1, { status: null, error: 'x' }), 'get'));
});

test('requestFingerprint ignores editor-only rows and derived params; detects real edits', () => {
  const a = R.normalizeRequest({ method: 'POST', url: 'http://h/p?x=1', params: [{ key: 'x', value: '1', enabled: true }, { key: '', value: '', enabled: true }], headers: [{ key: 'A', value: 'b', enabled: true }, { key: '', value: '', enabled: true }] });
  const b = R.normalizeRequest({ method: 'POST', url: 'http://h/p?x=1', headers: [{ key: 'A', value: 'b' }] });
  assert.strictEqual(R.requestFingerprint(a), R.requestFingerprint(b));
  const c = JSON.parse(JSON.stringify(a)); c.url = 'http://h/p?x=2';
  assert.notStrictEqual(R.requestFingerprint(a), R.requestFingerprint(c));
  const d = JSON.parse(JSON.stringify(a)); d.headers[0].enabled = false;
  assert.notStrictEqual(R.requestFingerprint(a), R.requestFingerprint(d));
  const f = R.normalizeRequest({ body: { mode: 'formdata', formdata: [{ key: 'k', value: 'v', enabled: true }] } });
  const g = R.normalizeRequest({ body: { mode: 'formdata', formdata: [{ key: 'k', value: 'v', enabled: true, type: 'text', path: '' }] } });
  assert.strictEqual(R.requestFingerprint(f), R.requestFingerprint(g));
});

test('requestTitle', () => {
  assert.strictEqual(R.requestTitle({ method: 'GET', url: 'https://api.x.com/v1/users?id=1#a' }), 'GET /v1/users');
  assert.strictEqual(R.requestTitle({ method: 'POST', url: '{{base}}/echo?x=1' }), 'POST /echo');
  assert.strictEqual(R.requestTitle({ method: 'PUT', url: 'http://{{host}}/a/b' }), 'PUT /a/b');
  assert.strictEqual(R.requestTitle({ method: 'GET', url: '' }), 'GET New request');
  assert.strictEqual(R.requestTitle({ method: 'GET', url: 'http://host.com' }), 'GET http://host.com');
});

/* Issue 42: the history limit is in UTF-8 bytes, like the store's. */
test('addEntry trims by UTF-8 bytes, so a history of non-ASCII entries can still be saved', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createStore, MAX_BYTES } = require('../lib/store');
  const body = 'نص عربي '.repeat(4900); // about 39,000 characters, about 72,000 bytes
  let list = [];
  for (let i = 0; i < 300; i++) list = H.addEntry(list, { id: 'h' + i, ts: i, request: { method: 'POST', url: 'http://h.test/' + i, body: { mode: 'raw', raw: body } }, status: 200 }, H.HISTORY_CAP);
  const bytes = Buffer.byteLength(JSON.stringify({ entries: list }), 'utf8');
  assert.ok(bytes <= 15 * 1024 * 1024, 'history is ' + bytes + ' bytes');
  assert.ok(bytes < MAX_BYTES);
  assert.ok(list.length < 300 && list.length > 150, 'kept ' + list.length); // the oldest were dropped
  assert.strictEqual(list[0].id, 'h299'); // newest first, newest kept
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-hist-'));
  try {
    const s = createStore(dir);
    await s.write('history', { entries: list });
    assert.strictEqual((await s.read('history')).entries.length, list.length);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); } // 15 MB: not left behind
});
test('addEntry: the byte limit counts every kind of character as UTF-8 does, and one entry is always kept', () => {
  const mk = (id, text) => ({ id, t: text });
  const size = (l) => Buffer.byteLength(JSON.stringify(l), 'utf8');
  for (const text of ['a'.repeat(1000), 'é'.repeat(1000), '日'.repeat(1000), '😀'.repeat(1000), '\ud83d'.repeat(1000), 'a"\\\n\u0001'.repeat(300)]) {
    let list = [];
    for (let i = 0; i < 20; i++) list = H.addEntry(list, mk('e' + i, text), 300, 10000);
    assert.ok(size(list) <= 10000, JSON.stringify(text.slice(0, 2)) + ': ' + size(list));
    const one = size([mk('e19', text)]);
    assert.strictEqual(list.length, Math.max(1, Math.floor((10000 - 1) / (one - 1))), JSON.stringify(text.slice(0, 2))); // as many as fit, no fewer
    assert.strictEqual(list[0].id, 'e19');
  }
  assert.strictEqual(H.addEntry([], mk('big', 'x'.repeat(50000)), 300, 10000).length, 1);
});
test('addEntry stays fast on a full history', () => {
  let list = [];
  const t0 = Date.now();
  for (let i = 0; i < 400; i++) list = H.addEntry(list, { id: 'h' + i, body: 'x'.repeat(60000) }, 300, 15 * 1024 * 1024);
  const bytes = Buffer.byteLength(JSON.stringify(list), 'utf8');
  assert.ok(bytes <= 15 * 1024 * 1024 && bytes > 15 * 1024 * 1024 - 61000, 'bytes ' + bytes); // full, to within one entry
  assert.strictEqual(list[0].id, 'h399');
  assert.ok(Date.now() - t0 < 5000, 'took ' + (Date.now() - t0) + ' ms');
});
test('trimHistory applies the same two limits to a merged list', () => {
  const list = Array.from({ length: 400 }, (_, i) => ({ id: 'm' + i, t: 'ع'.repeat(100) }));
  assert.strictEqual(H.trimHistory(list, 300).length, 300);
  const t = H.trimHistory(list, 300, 5000);
  assert.ok(Buffer.byteLength(JSON.stringify(t), 'utf8') <= 5000 && t.length > 1 && t[0].id === 'm0');
  assert.deepStrictEqual(H.trimHistory(null, 300), []);
});

test('issue 49: isoTime gives the ISO text of a timestamp, or null when it is not a date', () => {
  assert.strictEqual(H.isoTime(0), '1970-01-01T00:00:00.000Z');
  assert.strictEqual(H.isoTime(1765800000000), new Date(1765800000000).toISOString());
  for (const ts of [8.64e15 + 1, -8.64e15 - 1, 1e300, Infinity, -Infinity, NaN, '1765800000000', null, undefined, {}]) assert.strictEqual(H.isoTime(ts), null, String(ts));
});
