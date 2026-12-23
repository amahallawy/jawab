'use strict';
// lib/practice.js: the small local server the first lesson sends real requests to.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const { createPractice, PRACTICE_PORT, PRACTICE_ORIGIN, TOKEN } = require('../lib/practice');

async function started(t, options) {
  const practice = createPractice(Object.assign({ port: 0 }, options));
  t.after(() => practice.stop());
  const { origin } = await practice.start();
  return { practice, origin, port: Number(new URL(origin).port) };
}
const listen = (server, port) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(server.address().port); });
});
const close = (server) => new Promise((resolve) => server.close(resolve));
async function freePort() {
  const server = net.createServer();
  const port = await listen(server, 0);
  await close(server);
  return port;
}
const connect = (port) => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => { socket.destroy(); resolve(); });
  socket.on('error', reject);
});
// fetch() does not let a caller choose Host or Origin.
const raw = (port, path, headers) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path, headers, agent: false }, (res) => {
    res.resume();
    res.on('end', () => resolve(res));
  }).on('error', reject).end();
});
const post = (origin, body, type = 'application/json') => fetch(origin + '/books', { method: 'POST', headers: { 'content-type': type }, body });
const books = async (origin, query = '') => (await fetch(origin + '/books' + query)).json();

test('the fixed address and token, on the loopback address only', async (t) => {
  assert.strictEqual(PRACTICE_PORT, 47615);
  assert.strictEqual(PRACTICE_ORIGIN, 'http://127.0.0.1:47615');
  assert.strictEqual(TOKEN, 'practice-token');
  const asked = [];
  let address;
  const practice = createPractice({
    listen: async (server, port) => {
      asked.push(port);
      const bound = await listen(server, 0); // never the real port: it may be in use on this PC
      address = server.address().address;
      return bound;
    },
  });
  t.after(() => practice.stop());
  await practice.start();
  assert.deepStrictEqual(asked, [PRACTICE_PORT]);
  assert.strictEqual(address, '127.0.0.1');
});

test('lists books', async (t) => {
  const { origin } = await started(t);
  const res = await fetch(origin + '/books');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const list = await res.json();
  assert.ok(list.length >= 3 && list.length <= 5);
  for (const book of list) {
    assert.strictEqual(typeof book.id, 'number');
    assert.ok(book.title && book.author);
  }
});

test('filters by author', async (t) => {
  const { origin } = await started(t);
  assert.strictEqual((await books(origin, '?author=taha')).length, 1);
  const none = await fetch(origin + '/books?author=zzz');
  assert.strictEqual(none.status, 200);
  assert.deepStrictEqual(await none.json(), []);
});

test('one book and a missing one', async (t) => {
  const { origin } = await started(t);
  const one = await fetch(origin + '/books/1');
  assert.strictEqual(one.status, 200);
  assert.strictEqual((await one.json()).id, 1);
  const missing = await fetch(origin + '/books/99');
  assert.strictEqual(missing.status, 404);
  assert.deepStrictEqual(await missing.json(), { error: 'Book 99 does not exist' });
});

test('creates a book', async (t) => {
  const { origin } = await started(t);
  const before = await books(origin);
  const res = await post(origin, '{"title":"X"}', 'application/json; charset=utf-8');
  assert.strictEqual(res.status, 201);
  const book = await res.json();
  assert.ok(!before.some((b) => b.id === book.id));
  assert.deepStrictEqual(book, { id: book.id, title: 'X', author: 'Unknown author' });
  const named = await (await post(origin, '{"title":"Y","author":"Someone"}')).json();
  assert.strictEqual(named.author, 'Someone');
  assert.deepStrictEqual(await books(origin), [...before, book, named]);
});

test('refuses a bad book', async (t) => {
  const { origin } = await started(t);
  const before = await books(origin);
  const long = 'x'.repeat(201);
  const bad = ['{', '[]', 'null', '"X"', '{}', '{"title":"   "}', '{"title":5}', JSON.stringify({ title: long }),
    '{"title":"X","author":5}', '{"title":"X","author":null}', JSON.stringify({ title: 'X', author: long })];
  for (const body of bad) {
    const res = await post(origin, body);
    assert.strictEqual(res.status, 400, body);
    assert.strictEqual(typeof (await res.json()).error, 'string', body);
  }
  assert.deepStrictEqual(await books(origin), before);
});

test('keeps at most 50 added books', async (t) => {
  const { origin } = await started(t);
  const original = await books(origin);
  for (let i = 1; i <= 55; i++) await (await post(origin, JSON.stringify({ title: 'Added ' + i }))).json();
  const list = await books(origin);
  assert.deepStrictEqual(list.slice(0, original.length), original);
  assert.deepStrictEqual(list.slice(original.length).map((b) => b.title), Array.from({ length: 50 }, (_, i) => 'Added ' + (i + 6)));
});

test('needs the token', async (t) => {
  const { origin } = await started(t);
  const me = (authorization) => fetch(origin + '/me', { headers: authorization ? { authorization } : {} });
  assert.strictEqual((await me()).status, 401);
  assert.strictEqual((await me('Bearer wrong')).status, 401);
  assert.strictEqual((await me('Bearer ' + TOKEN)).status, 200);
});

test('wrong method and unknown path', async (t) => {
  const { origin } = await started(t);
  assert.strictEqual((await fetch(origin + '/books', { method: 'DELETE' })).status, 405);
  assert.strictEqual((await fetch(origin + '/books/1', { method: 'PUT' })).status, 405);
  assert.strictEqual((await fetch(origin + '/me', { method: 'POST' })).status, 405);
  assert.strictEqual((await fetch(origin + '/nope')).status, 404);
  assert.strictEqual((await fetch(origin + '/books/abc')).status, 404);
  assert.strictEqual((await fetch(origin + '//books')).status, 404);
});

test('ignores a trailing slash', async (t) => {
  const { origin } = await started(t);
  for (const path of ['/books', '/books/1', '/me']) {
    const plain = await fetch(origin + path);
    const slashed = await fetch(origin + path + '/');
    assert.strictEqual(slashed.status, plain.status, path);
    assert.deepStrictEqual(await slashed.json(), await plain.json(), path);
  }
});

test('refuses a foreign Host', async (t) => {
  const { port } = await started(t);
  assert.strictEqual((await raw(port, '/books', { host: 'evil.example:' + port })).statusCode, 403);
  assert.strictEqual((await raw(port, '/books', { host: '127.0.0.1:' + (port + 1) })).statusCode, 403);
  assert.strictEqual((await raw(port, '/books', { host: 'localhost:' + port })).statusCode, 200);
});

test('refuses an Origin header', async (t) => {
  const { origin, port } = await started(t);
  const refused = await raw(port, '/books', { origin: 'http://evil.example' });
  assert.strictEqual(refused.statusCode, 403);
  const preflight = await fetch(origin + '/books', { method: 'OPTIONS', headers: { origin: 'http://evil.example' } });
  assert.strictEqual(preflight.status, 403);
  const plain = await raw(port, '/books', {});
  for (const headers of [refused.headers, Object.fromEntries(preflight.headers), plain.headers]) {
    assert.ok(!('access-control-allow-origin' in headers));
  }
});

test('refuses other content types and large bodies', async (t) => {
  const { origin } = await started(t);
  assert.strictEqual((await post(origin, '{"title":"X"}', 'text/plain')).status, 415);
  const sized = (bytes) => '{"title":"X"}'.padEnd(bytes, ' ');
  assert.strictEqual((await post(origin, sized(10240))).status, 201);
  assert.strictEqual((await post(origin, sized(10241))).status, 413);
  // Far past the limit the client must still get the answer, not a reset connection.
  assert.strictEqual((await post(origin, sized(5 * 1024 * 1024))).status, 413);
});

test('never repeats request headers', async (t) => {
  const { origin } = await started(t);
  const res = await fetch(origin + '/me', { headers: { authorization: 'Bearer my-own-secret' } });
  assert.strictEqual(res.status, 401);
  assert.doesNotMatch(await res.text(), /my-own-secret/);
});

test('starts once', async (t) => {
  const practice = createPractice({ port: 0 });
  t.after(() => practice.stop());
  const [a, b] = await Promise.all([practice.start(), practice.start()]);
  assert.strictEqual(a.origin, b.origin);
  assert.strictEqual((await practice.start()).origin, a.origin);
});

test('falls back when the port is busy or reserved', async (t) => {
  const busy = net.createServer();
  const taken = await listen(busy, 0);
  t.after(() => close(busy));
  assert.notStrictEqual((await started(t, { port: taken })).port, taken);

  const wanted = await freePort();
  let refused = false;
  const reserved = (server, port) => {
    if (refused) return listen(server, port);
    refused = true;
    return Promise.reject(Object.assign(new Error('reserved'), { code: 'EACCES' }));
  };
  assert.notStrictEqual((await started(t, { port: wanted, listen: reserved })).port, wanted);
});

test('another listen error rejects, and a later start tries again', async (t) => {
  let calls = 0;
  const flaky = (server, port) => (++calls === 1 ? Promise.reject(Object.assign(new Error('no sockets left'), { code: 'EMFILE' })) : listen(server, port));
  const practice = createPractice({ port: 0, listen: flaky });
  t.after(() => practice.stop());
  await assert.rejects(practice.start(), /no sockets left/);
  assert.strictEqual(calls, 1);
  assert.match((await practice.start()).origin, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('stop frees the port', async (t) => {
  const { practice, origin, port } = await started(t);
  await books(origin); // fetch keeps the connection open
  practice.stop();
  const next = net.createServer();
  assert.strictEqual(await listen(next, port), port);
  await close(next);
});

test('stop during start leaves nothing listening', async (t) => {
  const port = await freePort();
  const practice = createPractice({ port });
  t.after(() => practice.stop());
  const pending = practice.start();
  practice.stop();
  await assert.rejects(pending, /stopped/);
  await assert.rejects(connect(port), { code: 'ECONNREFUSED' });
});

test('stop while the port is being bound closes it', async (t) => {
  const port = await freePort();
  const practice = createPractice({
    port,
    listen: async (server, wanted) => {
      const bound = await listen(server, wanted);
      practice.stop();
      return bound;
    },
  });
  await assert.rejects(practice.start(), /stopped/);
  await assert.rejects(connect(port), { code: 'ECONNREFUSED' });
});

test('starts again after a stop, on the same port and without the added books', async (t) => {
  const port = await freePort();
  const { practice, origin } = await started(t, { port });
  // A new connection each time: fetch() would otherwise reuse the one stop() has just closed.
  const list = async () => (await fetch(origin + '/books', { headers: { connection: 'close' } })).json();
  const original = await list();
  await (await post(origin, '{"title":"X"}')).json();
  assert.strictEqual((await list()).length, original.length + 1);
  practice.stop();
  assert.strictEqual((await practice.start()).origin, origin);
  await new Promise(setImmediate); // let fetch() see the closed connections
  assert.deepStrictEqual(await list(), original);
  // Also when the stopped start never finished.
  practice.stop();
  const cancelled = practice.start();
  practice.stop();
  const again = practice.start();
  await assert.rejects(cancelled, /stopped/);
  assert.strictEqual((await again).origin, origin);
});

// The port is bound a moment after listen() is called; a stop() in that moment makes Node drop the bind silently.
for (const [when, later] of [
  ['on the next tick', (stop) => process.nextTick(stop)],
  ['two microtasks later', (stop) => queueMicrotask(() => queueMicrotask(stop))],
]) {
  for (const fallback of [false, true]) {
    test(`stop ${when} while the ${fallback ? 'fallback ' : ''}port is being bound does not hang start`, { timeout: 2000 }, async (t) => {
      const port = await freePort();
      const busy = net.createServer();
      if (fallback) {
        await listen(busy, port);
        t.after(() => close(busy));
      }
      const practice = createPractice({ port });
      t.after(() => practice.stop());
      let server;
      const serverListen = net.Server.prototype.listen;
      t.mock.method(net.Server.prototype, 'listen', function (wanted, ...rest) {
        server = this;
        // Stop during the bind under test: the preferred port, or port 0 after it was found busy.
        if (wanted === (fallback ? 0 : port)) later(() => practice.stop());
        return serverListen.call(this, wanted, ...rest);
      });
      await assert.rejects(practice.start(), /stopped/);
      assert.strictEqual(server.listening, false);
      t.mock.restoreAll();
      if (!fallback) await assert.rejects(connect(port), { code: 'ECONNREFUSED' });
      const { origin } = await practice.start();
      assert.strictEqual((await fetch(origin + '/books')).status, 200);
    });
  }
}
