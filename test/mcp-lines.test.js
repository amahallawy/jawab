'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLineLimit, requestIdOf, requestIdAtEnd, MAX_LINE_BYTES } = require('../mcp/lines');

/* One input line above the limit no longer ends the MCP server (issue 86). */

/** Feed chunks through a limiter; resolve the lines it passes on and what it reported. */
function run(chunks, limit) {
  return new Promise((resolve, reject) => {
    const refused = [];
    const lim = createLineLimit({ limit, onOversized: (info) => refused.push(info) });
    const out = [];
    lim.on('data', (b) => out.push(b));
    lim.on('end', () => resolve({ text: Buffer.concat(out).toString('utf8'), pushes: out.length, refused }));
    lim.on('error', reject);
    for (const c of chunks) lim.write(typeof c === 'string' ? Buffer.from(c) : c);
    lim.end();
  });
}

test('the limit is the MCP SDK\'s own: 10 MB (issue 86)', async () => {
  const { STDIO_DEFAULT_MAX_BUFFER_SIZE } = await import('@modelcontextprotocol/sdk/shared/stdio.js');
  assert.strictEqual(MAX_LINE_BYTES, STDIO_DEFAULT_MAX_BUFFER_SIZE);
  assert.strictEqual(MAX_LINE_BYTES, 10 * 1024 * 1024);
});

test('lines up to the limit pass unchanged, one complete line at a time, whatever the chunking (issue 86)', async () => {
  const lines = ['{"a":1}', '{"b":"' + 'y'.repeat(50) + '"}', '', '{"c":3}\r'];
  const whole = lines.join('\n') + '\n';
  for (const size of [1, 3, 7, 1000]) {
    const chunks = [];
    for (let i = 0; i < whole.length; i += size) chunks.push(whole.slice(i, i + size));
    const r = await run(chunks, 64);
    assert.strictEqual(r.text, whole, 'chunk size ' + size);
    assert.strictEqual(r.pushes, 4, 'one complete line per chunk passed on, chunk size ' + size);
    assert.deepStrictEqual(r.refused, []);
  }
});

test('the limit counts the line break: limit - 1 bytes and a line break pass, limit bytes and a line break do not (issue 86)', async () => {
  const ok = 'a'.repeat(99), over = 'b'.repeat(100);
  const r = await run([ok + '\n' + over + '\n'], 100);
  assert.strictEqual(r.text, ok + '\n');
  assert.deepStrictEqual(r.refused.map((x) => x.bytes), [100]);
});

test('a line above the limit is dropped without being held, and reported with its id; the next line passes (issue 86)', async () => {
  const big = '{"method":"tools/call","params":{"x":"' + 'z'.repeat(5000) + '"},"jsonrpc":"2.0","id":42}';
  const chunks = [];
  const all = big + '\n{"jsonrpc":"2.0","id":43,"method":"tools/list"}\n';
  for (let i = 0; i < all.length; i += 100) chunks.push(all.slice(i, i + 100));
  const r = await run(chunks, 1000);
  assert.strictEqual(r.text, '{"jsonrpc":"2.0","id":43,"method":"tools/list"}\n');
  assert.deepStrictEqual(r.refused, [{ id: 42, bytes: Buffer.byteLength(big) }]);
});

test('an oversized line without a readable id is dropped and reported with id null (issue 86)', async () => {
  const r = await run(['{"method":"notifications/x","params":"' + 'q'.repeat(3000) + '"}\n{"ok":1}\n'], 500);
  assert.strictEqual(r.text, '{"ok":1}\n');
  assert.deepStrictEqual(r.refused.map((x) => x.id), [null]);
});

test('an oversized last line without a line break is dropped at the end of input (issue 86)', async () => {
  const r = await run(['{"ok":1}\n', 'w'.repeat(2000)], 500);
  assert.strictEqual(r.text, '{"ok":1}\n');
  assert.strictEqual(r.refused.length, 1);
});

test('requestIdAtEnd reads a number or string id at the end of a JSON-RPC line, nothing else (issue 86)', () => {
  assert.strictEqual(requestIdAtEnd('..."jsonrpc":"2.0","id":7}'), 7);
  assert.strictEqual(requestIdAtEnd('...,"id" : "abc-1" }\r'), 'abc-1');
  assert.strictEqual(requestIdAtEnd('...,"id":"a\\"b"}'), 'a"b');
  assert.strictEqual(requestIdAtEnd('..."x":{"id":5}}'), null, 'an id inside params is not the request id');
  assert.strictEqual(requestIdAtEnd('..."id":12.5}'), null);
  assert.strictEqual(requestIdAtEnd('..."id":null}'), null);
  assert.strictEqual(requestIdAtEnd('{"method":"x","params":{}}'), null);
});

test('the MCP server refuses a call above 10 MB with an error and answers the next call (issue 86)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-mcp86-'));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server.mjs')], {
    env: { ...process.env, APITESTER_DATA_DIR: path.join(dir, 'data'), APITESTER_MCP_CONFIG: path.join(dir, 'mcp-config.json') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '', err = '', exited = null;
  server.stdout.on('data', (d) => { out += d; });
  server.stderr.on('data', (d) => { err += d; });
  server.on('exit', (code) => { exited = code; });
  server.stdin.on('error', () => { /* checked below: the server must still be running */ });
  const replies = () => out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const waitFor = async (id) => { for (let i = 0; i < 1200; i++) { const r = replies().find((m) => m.id === id); if (r) return r; await new Promise((res) => setTimeout(res, 50)); } return null; };
  const send = (o) => server.stdin.write(JSON.stringify(o) + '\n');
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    assert.ok(await waitFor(1), 'initialized');
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    // the order an SDK client writes: method, params, jsonrpc, id
    server.stdin.write(JSON.stringify({ method: 'tools/call', params: { name: 'import_collection', arguments: { json: 'x'.repeat(11 * 1024 * 1024) } }, jsonrpc: '2.0', id: 2 }) + '\n');
    // an oversized response (as an SDK client writes one: result first, id last) is dropped without an answer
    server.stdin.write(JSON.stringify({ result: { x: 'r'.repeat(11 * 1024 * 1024) }, jsonrpc: '2.0', id: 9 }) + '\n');
    send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const refused = await waitFor(2);
    assert.ok(refused && refused.error, 'the oversized call gets an error: ' + JSON.stringify(refused));
    assert.strictEqual(refused.error.code, -32600);
    assert.match(refused.error.message, /^Request too large: 11\.0 MB; the MCP server accepts at most 10 MB per message\. Nothing was done\.$/);
    const next = await waitFor(3);
    assert.ok(next && next.result && Array.isArray(next.result.tools) && next.result.tools.length > 10, 'the next call is answered');
    assert.strictEqual(exited, null, 'the server is still running');
    assert.ok(!replies().some((m) => m.id === 9), 'the oversized response got no answer');
    assert.match(err, /refused a message of 11\.0 MB/);
  } finally { server.kill(); }
});

test('requestIdOf answers requests only, with the id at the start (Python SDK) or the end (JavaScript SDK) (issue 86)', () => {
  const end = '...},"jsonrpc":"2.0","id":7}';
  assert.strictEqual(requestIdOf('{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"x":', end), 9, 'id first');
  assert.strictEqual(requestIdOf(' { "id" : "q-1" , "method":"tools/call", "params":', ''), 'q-1');
  assert.strictEqual(requestIdOf('{"method":"tools/call","jsonrpc":"2.0","id":10,"params":', end), 10);
  assert.strictEqual(requestIdOf('{"method":"tools/call","params":{"id":5,', end), 7, 'id last; an id inside params is not taken');
  assert.strictEqual(requestIdOf('{"method":"tools/call","params":{"id":5,', '...,"x":{"id":5}}'), null);
  assert.strictEqual(requestIdOf('{"jsonrpc":"2.0","method":"notifications/x","params":', '..."p":1}}'), null, 'a notification');
  // responses carry an id from the server's own numbering: never answered
  assert.strictEqual(requestIdOf('{"result":{"content":', '...},"jsonrpc":"2.0","id":1}'), null);
  assert.strictEqual(requestIdOf('{"jsonrpc":"2.0","id":5,"result":{"x":', ''), null);
  assert.strictEqual(requestIdOf('{"jsonrpc":"2.0","id":5,"error":{"code":', ''), null);
  assert.strictEqual(requestIdOf('not json at all', '...,"id":5}'), null, 'not JSON-RPC');
  assert.strictEqual(requestIdOf('{"method":5,"id":3,', ''), null, 'a method that is not a string');
});

test('an oversized line with its id first is reported with that id (issue 86)', async () => {
  const big = '{"jsonrpc":"2.0","id":77,"method":"tools/call","params":{"x":"' + 'z'.repeat(3000) + '","id":5}}';
  const r = await run([big + '\n'], 1000);
  assert.deepStrictEqual(r.refused, [{ id: 77, bytes: Buffer.byteLength(big) }]);
});
