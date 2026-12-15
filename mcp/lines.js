/*
 * A line filter in front of the MCP SDK's stdio transport (issue 86). The SDK's transport closes, and with it the
 * server, when one input line passes its buffer limit (10 MB). Here a longer line is dropped while it streams in, never
 * held whole, and reported, so the server can refuse that one call and keep running. Node only.
 */
'use strict';
const { Transform } = require('node:stream');

/** The SDK's own limit (STDIO_DEFAULT_MAX_BUFFER_SIZE): the longest line passed on. */
const MAX_LINE_BYTES = 10 * 1024 * 1024;
/**
 * How much of the start and the end of a dropped line is kept, to read its request id from: the JavaScript MCP SDK writes
 * the id last, others (the Python SDK) right after "jsonrpc", before the parameters.
 */
const HEAD_BYTES = 512;
const TAIL_BYTES = 512;
const ID_VALUE = '(-?\\d+|"(?:[^"\\\\]|\\\\.)*")';
const NL = 0x0a;

/** The id value from a regex match, or null when it is not an integer or a string. */
function idValue(text) {
  if (text[0] === '"') { try { return JSON.parse(text); } catch { return null; } }
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}

/** One leading member of the outermost object: "jsonrpc", "id" or "method" with a plain string or integer value. */
const MEMBER = new RegExp('\\s*"(jsonrpc|id|method)"\\s*:\\s*' + ID_VALUE + '\\s*,', 'y');

/** The first members of a JSON object, as long as they are "jsonrpc", "id" or "method": { name: raw value text }. */
function leadingMembers(head) {
  const text = String(head), out = {};
  const open = /^\s*\{/.exec(text);
  if (!open) return out;
  MEMBER.lastIndex = open[0].length;
  for (let m = MEMBER.exec(text); m && !(m[1] in out); m = MEMBER.exec(text)) out[m[1]] = m[2];
  return out;
}

/**
 * The id to answer a dropped line with, from its first and last bytes, or null: no answer. Only a message shown to be a
 * request gets one: "method" among its first members. A response (with "result" or "error" instead) carries an id from
 * the server's own numbering, so answering it would confuse the client; a notification has no id. The id is then among
 * those first members (the Python SDK writes jsonrpc, id, method, params) or the last member of the line (the JavaScript
 * SDK writes method, params, jsonrpc, id).
 */
function requestIdOf(head, tail) {
  const m = leadingMembers(head);
  if (m.method === undefined || m.method[0] !== '"') return null;
  if (m.id !== undefined) return idValue(m.id);
  return requestIdAtEnd(tail);
}

/**
 * The id of a JSON-RPC request line, read from its end: '... "id": 7}' or '... "id": "abc"}'. Null when the line does not
 * end that way: a notification, an id written earlier in the line (then it may be a key inside params), or not JSON-RPC.
 */
function requestIdAtEnd(tail) {
  const m = /"id"\s*:\s*(-?\d+|"(?:[^"\\]|\\.)*")\s*\}\s*$/.exec(String(tail));
  if (!m) return null;
  // Only the end of the line is known. The id key must follow a "," or "{" (a key, not text inside a string), and be the
  // last key of the outermost object: one "}" after it, not "}}" (which would close a nested object holding an "id").
  if (!/[,{]\s*$/.test(String(tail).slice(0, m.index))) return null;
  if (/\}\s*\}\s*$/.test(String(tail).slice(m.index))) return null;
  return idValue(m[1]);
}

/**
 * A Transform that passes on complete lines of at most opts.limit bytes (default MAX_LINE_BYTES), each as one chunk
 * with its line break, and drops longer ones, calling opts.onOversized({ id, bytes }) for each (id: see requestIdOf). A last line without a line break is passed on (or dropped) at the end of the input.
 */
function createLineLimit(opts) {
  const limit = (opts && opts.limit) || MAX_LINE_BYTES;
  const onOversized = (opts && opts.onOversized) || (() => {});
  let parts = [], length = 0;       // the line so far, while it is within the limit
  let dropping = false, dropped = 0, head = '', tail = Buffer.alloc(0); // a line over the limit: its size, first and last bytes

  function keepTail(buf) {
    if (buf.length >= TAIL_BYTES) { tail = Buffer.from(buf.subarray(buf.length - TAIL_BYTES)); return; }
    tail = Buffer.concat([tail, buf]);
    if (tail.length > TAIL_BYTES) tail = tail.subarray(tail.length - TAIL_BYTES);
  }
  function add(buf) {
    if (dropping) { dropped += buf.length; keepTail(buf); return; }
    parts.push(buf); length += buf.length;
    if (length > limit) { // over the limit: stop holding it; keep only its first and last bytes (no copy of the whole)
      dropping = true; dropped = length;
      const first = [];
      for (let i = 0, n = 0; i < parts.length && n < HEAD_BYTES; i++) { first.push(parts[i].subarray(0, HEAD_BYTES - n)); n += first[first.length - 1].length; }
      head = Buffer.concat(first).toString('utf8');
      let from = parts.length;
      for (let n = 0; from > 0 && n < TAIL_BYTES; ) n += parts[--from].length;
      tail = Buffer.alloc(0);
      for (let i = from; i < parts.length; i++) keepTail(parts[i]);
      parts = []; length = 0;
    }
  }
  /** At a line break (withBreak) or the end of the input. */
  function endLine(push, withBreak) {
    if (dropping) {
      onOversized({ id: requestIdOf(head, tail.toString('utf8')), bytes: dropped - (withBreak ? 1 : 0) }); // the message, not its line break
      dropping = false; dropped = 0; head = ''; tail = Buffer.alloc(0);
    } else if (push) push(Buffer.concat(parts, length));
    parts = []; length = 0;
  }

  return new Transform({
    transform(chunk, enc, done) {
      let from = 0;
      for (;;) {
        const nl = chunk.indexOf(NL, from);
        if (nl === -1) { if (from < chunk.length) add(chunk.subarray(from)); break; }
        add(chunk.subarray(from, nl + 1)); // with its line break
        endLine((line) => this.push(line), true);
        from = nl + 1;
      }
      done();
    },
    flush(done) {
      if (dropping || length) endLine((line) => this.push(line), false);
      done();
    },
  });
}

module.exports = { createLineLimit, requestIdOf, requestIdAtEnd, MAX_LINE_BYTES };
