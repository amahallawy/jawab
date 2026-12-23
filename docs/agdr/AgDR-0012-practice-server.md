# AgDR-0012: A practice server inside Jawab for the first lesson

**Status**: Accepted · **Date**: 2026-12-23 · **Decided by**: Claude; approach approved by the owner with the design · **Issue**: #115

## Context

The Learn tab teaches a first API lesson. It must work with no internet
connection, and what the student sees must be a real HTTP exchange.

Design: `docs/superpowers/specs/2026-12-23-learn-tab-design.md`.

## Options

| Option | For | Against |
|---|---|---|
| **A. A small server on the PC's loopback address** | Real requests; works offline; the student's own program can call it too | A listening port to secure; one new bridge call |
| B. Answers made up inside the app | No port, less code | Nothing is really sent; Copy as cURL gives a command that fails |
| C. A public practice API | Almost no code | Needs internet; may be blocked in class; breaks when its owner changes it |

## Decision

- **Option A**, in `lib/practice.js`, using Node's `http` and no dependency.
- **It runs only when needed**: when a lesson step opens, or when the
  interface sends a request to its usual address. It stops with the host.
- **Port 47615 first, then any free port** when that one is busy or reserved
  by Windows. A fixed first choice keeps saved practice requests working.
- **A port another program answers on counts as busy.** Windows lets Jawab
  bind `127.0.0.1` over a listener on `0.0.0.0` or `[::]`, so Jawab first tries
  to connect (for up to 300 ms).
- **A send starts it on 47615 or not at all**: a server on another port would
  not receive that send.
- **It is closed to web pages**: `127.0.0.1` only; a foreign `Host`, any
  `Origin` header, or a `sec-fetch-site` other than `none` is refused; no CORS
  headers, `nosniff` on replies, POST only as JSON up to 10 KB.
- **A connection is limited**: 100 requests, and closed after 10 s idle, so
  unread replies cannot pile up in memory.
- **It holds nothing of value**: made-up books in memory, a published
  practice token, no files, and request headers are never repeated back.

## Consequences

- `lib/host.js` gains one call, `practiceStart`, that takes no input.
- A practice request saved while the server is on another port will not work
  later. Accepted for the first version.
- The MCP server cannot start the practice server. While it runs, an agent
  can reach it, because `127.0.0.1` is on the default allow-list.
- Changes to `lib/practice.js` need the same security review as
  `lib/host.js`.

Accepted limits:

- A web page can still tell that the port is open.
- A request saved with `localhost` instead of `127.0.0.1` does not start the
  server.
- When one Jawab (desktop or VS Code) is on another port, a send to 47615 from
  it can be refused once the program holding 47615 closes.
- A program started on 47615 after the practice server cannot get that address
  until Jawab closes.
