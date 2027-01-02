# AgDR-0018: Importing OpenAPI files

**Status**: Proposed · **Date**: 2027-01-01 · **Decided by**: the owner approved the feature, the design and its four choices; the rest by Claude · **Issue**: #167

## Context

Many people who open Jawab are building a backend, often with FastAPI, which
describes itself in an OpenAPI file. They had to type each request by hand.
The design is in `docs/superpowers/specs/2026-12-31-openapi-import-design.md`.

## Options

| Option | For | Against |
|---|---|---|
| **Our own converter, in `lib/`** | No dependency; works in the app and VS Code; limits suited to an untrusted file | We write and keep the code |
| A library that converts OpenAPI to Postman | Less code | Many packages, a build step for the page, and its losses come on top of ours |
| A parser library plus our own mapping | References solved for us | May fetch other files or addresses; still most of the work |

## Decision

`lib/schema-sample.js` follows references and makes sample values;
`lib/openapi.js` converts. Nothing in the file is run, fetched or opened.

Approved by the owner:

- import only, from the existing Import button;
- JSON only, OpenAPI 3.0 and 3.1; YAML and Swagger 2.0 get a clear message;
- the address and the credentials go in a new environment;
- what to check and what was dropped is listed after the import.

Chosen while planning and building:

- No `baseUrl` is stored when the address is unknown. An empty one would make
  `{{baseUrl}}/books` a request to the host `books`.
- A path value is never invented, nor taken from a list of allowed values: it
  decides which record a DELETE acts on.
- The summary shows where requests go, and lists every other host that gets
  requests or a client secret, up to 100, before all other notes.
- Optional form fields come switched off. FastAPI's login refuses a sample
  value in its optional `grant_type`.
- `{{name}}` in the file is broken up with a space, so the file cannot pull
  one of the person's own variables into a request.
- Limits: 20,000 requests and folders, 5 MB for all requests together, 64 KB
  for one body, 1,000 values and 20 levels for one sample, 50 references in a
  row. Past the limit for the file, the import is refused; past the others,
  the value is left out and listed.
- The 5 MB are counted twice: for the finished requests, and for the text read
  to make them, before it is put together (#174). A text that the file holds
  once can be used thousands of times.
- A file may also take at most three million steps to read: schemas looked at,
  names and types in their lists, values measured and references followed
  (#174). Forms,
  bodies and sign-in schemes that are shared are read once.
- An address that gets requests or a client secret is shown with its whole
  host (#174): the end of a host name says who owns it. Only the path is cut.

## Checked

- Module tests, the smoke run and the VS Code run.
- A FastAPI-style file, written by hand, imported and sent to a small local
  server: 401 before the login, 200 after it.
- A made-up file with 1,000 operations and 400 linked schemas is converted or
  refused in under 0.2 seconds. A chain of 20,000 references took 11 seconds
  before the limit of 50.
- A review by a fresh reader found seven important problems, among them a small
  file that froze the import and a secret's destination that was not shown.
  Each is fixed, with a test that failed first.
- The review of release 0.10.0 found that two of those fixes were incomplete:
  a 390 KB file took 11 seconds, a smaller one ran out of memory, and a long
  host name was cut before its end. Fixed in #174, with similar cases found by
  measuring: a long API key name, token address, summary or tag that many
  requests share. The review of that fix found more, through sign-in schemes,
  forms, schemas and reference chains, which led to the limit on steps. The
  files tried in both reviews are now imported or refused in about a second or
  less. That is what was tried, not a proof for every file.
- **Not checked:** large public files, such as GitHub's or Stripe's. The
  limits may refuse one of them.

## Consequences

- Known gaps: `oneOf` inside an `allOf` that has properties is not sampled, an
  address typed and then closed with Escape is not kept, and the address of a
  documentation page such as `/docs` is taken as typed.
- A very large API is refused as a whole. Choosing a part of it would be new
  work.
- YAML would need a parser, and so a new decision.
