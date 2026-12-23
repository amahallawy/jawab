/*
 * The practice server: the small HTTP server on this PC that the first lesson sends real requests to. It answers a
 * list of books from memory, reads and writes no files, and runs nothing. It listens on the loopback address only and
 * refuses what a web page would send (a renamed Host, any Origin, a browser's sec-fetch-site). No Electron, VS Code or
 * DOM here.
 */
'use strict';
const http = require('node:http');
const net = require('node:net');

const ADDRESS = '127.0.0.1';
const PRACTICE_PORT = 47615;
const PRACTICE_ORIGIN = `http://${ADDRESS}:${PRACTICE_PORT}`;
const TOKEN = 'practice-token'; // published in the lesson: practice data, not a secret
const MAX_BODY = 10240;
const MAX_ADDED = 50;
const MAX_TEXT = 200;
const PROBE_MS = 300; // Windows can take 2 s to refuse a connection to a free port
const BOOKS = Object.freeze([
  { id: 1, title: 'The Days', author: 'Taha Hussein' },
  { id: 2, title: 'Palace Walk', author: 'Naguib Mahfouz' },
  { id: 3, title: 'Season of Migration to the North', author: 'Tayeb Salih' },
  { id: 4, title: 'Granada', author: 'Radwa Ashour' },
]);

function send(res, status, data, headers) {
  const text = JSON.stringify(data);
  const own = { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'x-content-type-options': 'nosniff' };
  res.writeHead(status, Object.assign(own, headers));
  res.end(text);
}
const refuse = (res, status, error, headers) => send(res, status, { error }, headers);

/** The new book's title and author, or why the body is not one. */
function parseBook(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { error: 'The body is not valid JSON' }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'Send a JSON object, for example {"title": "My book"}' };
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title || title.length > MAX_TEXT) return { error: `"title" must be a text of 1 to ${MAX_TEXT} characters` };
  const author = data.author === undefined ? '' : data.author;
  if (typeof author !== 'string' || author.length > MAX_TEXT) return { error: `"author" must be a text of at most ${MAX_TEXT} characters` };
  return { title, author: author.trim() || 'Unknown author' };
}

/** A server's request handler, with that server's own books: they are gone when it stops. */
function library() {
  const books = [...BOOKS];
  let lastId = 100; // added books start at 101: /books/99 has to stay missing, the lesson asks for it

  function create(req, res) {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Past the limit, keep reading but keep nothing: answering early would reset the connection.
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return refuse(res, 413, `The body is larger than ${MAX_BODY} bytes`);
      const { error, title, author } = parseBook(Buffer.concat(chunks).toString('utf8'));
      if (error) return refuse(res, 400, error);
      const book = { id: ++lastId, title, author };
      books.push(book);
      if (books.length > BOOKS.length + MAX_ADDED) books.splice(BOOKS.length, 1);
      send(res, 201, book);
    });
  }

  return function handle(req, res) {
    const { port } = req.socket.address();
    const host = String(req.headers.host).toLowerCase();
    if (host !== `${ADDRESS}:${port}` && host !== `localhost:${port}`) return refuse(res, 403, 'Use the address 127.0.0.1 or localhost');
    // A page's images and navigations carry no Origin, but the browser says where they come from; "none" is the user.
    const site = req.headers['sec-fetch-site'];
    if (req.headers.origin !== undefined || (site !== undefined && site !== 'none')) return refuse(res, 403, 'Requests from web pages are not allowed');

    const mark = req.url.indexOf('?');
    const path = (mark < 0 ? req.url : req.url.slice(0, mark)).replace(/(.)\/$/, '$1');
    const id = /^\/books\/(\d+)$/.exec(path)?.[1];
    if (path !== '/books' && path !== '/me' && !id) return refuse(res, 404, 'Not found');

    const allowed = path === '/books' ? ['GET', 'POST'] : ['GET'];
    if (!allowed.includes(req.method)) return refuse(res, 405, 'This address does not accept that method', { allow: allowed.join(', ') });

    if (req.method === 'POST') {
      const type = String(req.headers['content-type']).split(';')[0].trim().toLowerCase();
      if (type !== 'application/json') return refuse(res, 415, 'Send the body as application/json');
      return create(req, res);
    }
    if (path === '/me') {
      const sent = /^bearer +(.*)$/i.exec(req.headers.authorization || '')?.[1];
      if (sent !== TOKEN) return refuse(res, 401, 'A valid bearer token is required', { 'www-authenticate': 'Bearer' });
      return send(res, 200, { name: 'Practice student' });
    }
    if (id) {
      const book = books.find((b) => b.id === Number(id));
      return book ? send(res, 200, book) : refuse(res, 404, `Book ${id} does not exist`);
    }
    const author = (new URLSearchParams(mark < 0 ? '' : req.url.slice(mark + 1)).get('author') || '').trim().toLowerCase();
    send(res, 200, books.filter((b) => b.author.toLowerCase().includes(author)));
  };
}

const stoppedError = () => new Error('The practice server was stopped');

/**
 * Whether another program accepts connections on the port. Binding does not tell: on Windows a program listening on
 * 0.0.0.0 or [::] lets us bind 127.0.0.1, and we would take over its traffic. No answer in time counts as free.
 */
function inUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, ADDRESS);
    const done = (busy) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(busy);
    };
    const timer = setTimeout(done, PROBE_MS, false);
    socket.once('connect', () => done(true));
    socket.on('error', () => done(false));
  });
}

/** Binds the server on the loopback address and resolves to the port it got. */
function listenOn(server, port) {
  return new Promise((resolve, reject) => {
    const done = (settle, value) => {
      server.off('listening', ready).off('error', failed).off('close', closed);
      settle(value);
    };
    const ready = () => done(resolve, server.address().port);
    const failed = (e) => done(reject, e);
    // A close() before the port is bound cancels the bind: Node then emits neither of the other two.
    const closed = () => done(reject, stoppedError());
    server.once('listening', ready).once('error', failed).once('close', closed);
    server.listen(port, ADDRESS);
  });
}

function createServer() {
  // Node only looks for late requests every 30 seconds unless told otherwise.
  const server = http.createServer({ headersTimeout: 5000, requestTimeout: 5000, connectionsCheckingInterval: 1000 }, library());
  server.maxConnections = 20;
  // Replies that are never read stay in memory: a connection gets only so many, and an idle one is closed.
  server.maxRequestsPerSocket = 100;
  server.timeout = 10000;
  server.on('error', () => {}); // a connection that cannot be accepted must not take the app down
  return server;
}

function shut(server) {
  server.closeAllConnections();
  server.close();
}

function createPractice({ port = PRACTICE_PORT, listen = listenOn, probe = inUse } = {}) {
  let run = null; // the server that is starting or listening
  let settled = Promise.resolve(); // the last start, finished either way: the next one waits for the port to be let go
  let stops = 0;

  function checkStopped(attempt) {
    if (!attempt.stopped) return;
    shut(attempt.server);
    throw stoppedError();
  }

  async function open(attempt) {
    checkStopped(attempt);
    const busy = port !== 0 && await probe(port);
    checkStopped(attempt);
    if (busy && attempt.usualPortOnly) throw new Error(`Port ${port} is in use`);
    let bound;
    if (!busy) {
      try {
        bound = await listen(attempt.server, port);
      } catch (e) {
        if (attempt.usualPortOnly || (e.code !== 'EADDRINUSE' && e.code !== 'EACCES')) throw e;
        checkStopped(attempt);
      }
    }
    if (bound === undefined) bound = await listen(attempt.server, 0); // busy or reserved: any free port
    checkStopped(attempt);
    return { origin: `http://${ADDRESS}:${bound}` };
  }

  /**
   * Starts the server, or answers with the one that is running. With usualPortOnly it rejects rather than take another
   * port: a start that only serves a send to the usual address is no use anywhere else.
   */
  function start({ usualPortOnly = false } = {}) {
    if (!run) {
      const attempt = { server: createServer(), usualPortOnly, stopped: false };
      attempt.promise = settled.then(() => open(attempt)).catch((e) => {
        if (run === attempt) run = null; // a later start() tries again
        throw e;
      });
      settled = attempt.promise.catch(() => {});
      run = attempt;
    } else if (run.usualPortOnly && !usualPortOnly) {
      // Should the pending one give up on the usual port, this caller still takes any port, unless stopped meanwhile.
      const seen = stops;
      return run.promise.catch((e) => {
        if (stops !== seen) throw stoppedError();
        return start();
      });
    }
    return run.promise;
  }

  return {
    start,
    stop() {
      stops++;
      if (!run) return;
      run.stopped = true;
      shut(run.server);
      run = null;
    },
  };
}

module.exports = { createPractice, PRACTICE_PORT, PRACTICE_ORIGIN, TOKEN };
