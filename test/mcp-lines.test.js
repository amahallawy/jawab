'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLineLimit, requestIdAtStart, requestIdAtEnd, MAX_LINE_BYTES } = require('../mcp/lines');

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
    assert.deepStrictEqual(r.refused, []);
  }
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
  const waitFor = async (id) => { for (let i = 0; i < 200; i++) { const r = replies().find((m) => m.id === id); if (r) return r; await new Promise((res) => setTimeout(res, 50)); } return null; };
  const send = (o) => server.stdin.write(JSON.stringify(o) + '\n');
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    assert.ok(await waitFor(1), 'initialized');
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    // the order an SDK client writes: method, params, jsonrpc, id
    server.stdin.write(JSON.stringify({ method: 'tools/call', params: { name: 'import_collection', arguments: { json: 'x'.repeat(11 * 1024 * 1024) } }, jsonrpc: '2.0', id: 2 }) + '\n');
    send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const refused = await waitFor(2);
    assert.ok(refused && refused.error, 'the oversized call gets an error: ' + JSON.stringify(refused));
    assert.strictEqual(refused.error.code, -32600);
    assert.match(refused.error.message, /^Request too large: 11\.0 MB; the MCP server accepts at most 10 MB per message\. Nothing was done\.$/);
    const next = await waitFor(3);
    assert.ok(next && next.result && Array.isArray(next.result.tools) && next.result.tools.length > 10, 'the next call is answered');
    assert.strictEqual(exited, null, 'the server is still running');
    assert.match(err, /refused a message of 11\.0 MB/);
  } finally { server.kill(); }
});

test('requestIdAtStart reads the id written before the parameters, as the Python SDK does (issue 86)', () => {
  assert.strictEqual(requestIdAtStart('{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"x":'), 9);
  assert.strictEqual(requestIdAtStart(' { "id" : "q-1" , "method":'), 'q-1');
  assert.strictEqual(requestIdAtStart('{"method":"tools/call","jsonrpc":"2.0","id":10,"params":'), 10);
  assert.strictEqual(requestIdAtStart('{"method":"tools/call","params":{"id":5,'), null, 'an id inside params is not the request id');
  assert.strictEqual(requestIdAtStart('{"jsonrpc":"2.0","method":"notifications/x","params":'), null);
});

test('an oversized line with its id first is reported with that id (issue 86)', async () => {
  const big = '{"jsonrpc":"2.0","id":77,"method":"tools/call","params":{"x":"' + 'z'.repeat(3000) + '","id":5}}';
  const r = await run([big + '\n'], 1000);
  assert.deepStrictEqual(r.refused, [{ id: 77, bytes: Buffer.byteLength(big) }]);
});
