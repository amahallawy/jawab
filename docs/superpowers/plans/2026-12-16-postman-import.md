# Postman Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Collections tab's Import button accepts Postman collection (v2.0, v2.1), environment and globals files as well as Jawab's own, and reports everything it could not carry over.

**Architecture:** One new shared module, `lib/postman.js`, detects the kind of file and converts it to Jawab's own shapes without touching any state. `ui/collections.js` applies the result and shows the summary. No change to the privileged bridge.

**Tech Stack:** Plain JavaScript (UMD-lite modules as in `lib/curl.js`), Node's built-in test runner, no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-postman-import-design.md`

## Global Constraints

- No new npm dependency. No build step.
- `lib/postman.js` has no Electron, VS Code or DOM calls, and uses the same wrapper and `lib(name)` helper as `lib/curl.js`.
- `lib/host.js`, `lib/mask.js`, `lib/allowlist.js`, `mcp/guard.js` are not edited. If one turns out to need a change, stop and tell the owner: that needs the security-auditor review.
- Nothing from the file is executed, and no text from the file is ever set as HTML: the interface builds nodes with `h(..., { text })` only.
- Import only adds. No existing collection, environment or global is replaced or removed.
- Every request leaves the converter through `normalizeRequest`. A converted collection must come back unchanged from `sanitizeCollections`.
- Limits come from `lib/tree.js`: `MAX_DEPTH` 40, `MAX_NODES` 20000, `MAX_NAME` 200.
- Conversion time is linear in the size of the file (no `indexOf` or `concat` inside a loop over items; see issue 58).
- Exact user-facing strings fixed by the spec:
  - `This is a Postman v1 collection. In Postman, export it as Collection v2.1 and import that.`
  - `Not a Jawab or Postman file.`
  - `Untitled request`, `Untitled folder`
- ESLint's config is protected by a hook: do not edit `eslint.config.mjs`.
- Staging is by file name, never `git add -A`. Commits use the no-reply address already set in this checkout, never on `main`, and end with the `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` trailer.

## Review Focus

1. The file is valid JSON but not an object (`[]`, `"x"`, `null`, `3`): detection answers `unknown`, nothing throws. (Task 1 test.)
2. A Postman item whose `request` is a plain string (the format allows a bare URL): imported as a GET to that URL. (Task 2 test.)
3. A URL with a port or scheme next to a path variable (`http://h:8080/users/:id`): only the path segment `:id` is replaced, `:8080` and `://` are untouched. (Task 2 test.)
4. A URL whose `raw` already holds the query while `url.query` repeats the same rows: enabled rows are not added a second time; only disabled rows become `params`. (Task 2 test.)
5. A request with `auth: { type: "noauth" }` under a folder that sets bearer auth: the request gets `none`, not the folder's token. (Task 4 test.)

## File Structure

| File | Responsibility |
|---|---|
| `lib/postman.js` (new) | Detect the file kind; convert a collection, an environment or a globals file; merge globals; turn notes into summary lines. Pure. |
| `lib/tree.js` (modify) | Also export `MAX_DEPTH`, `MAX_NODES`, `MAX_NAME`. Nothing else. |
| `index.html` (modify) | One `<script src="lib/postman.js">` line after `lib/tree.js`. The VS Code webview serves this same file. |
| `ui/collections.js` (modify) | `importCollection` branches on the detected kind, applies the result, shows the toast or the summary dialog. |
| `test/postman.test.js` (new) | All converter tests. |
| `test/fixtures/postman-v21.json`, `postman-v20.json`, `postman-env.json` (new) | Realistic small files, hand-written, no real hosts or secrets (`https://api.example.com`). |
| `docs/agdr/AgDR-0010-postman-import.md` (new) | The decisions, in the format of AgDR-0009. |
| `README.md`, `CHANGELOG.md` (modify) | Feature line, "Coming from Postman" section, `## [Unreleased]` entry. |

## Shared shapes

Every task uses these names exactly.

```js
// A note: one thing that was dropped or changed.
// kind is one of:
//   'script' 'response' 'description' 'auth' 'oauth-grant' 'body-file' 'body-disabled'
//   'body-on-get' 'file-row' 'method' 'dynamic-var' 'path-var' 'name-cut' 'setting' 'scoped-var'
// name: the request or folder name it concerns ('' when it concerns the whole file)
// detail: the auth type, method, variable name or setting name ('' when there is none)
{ kind: 'auth', name: 'Sign request', detail: 'awsv4' }

// A variable row, as Jawab stores it. `secret` is present only when true.
{ key: 'token', value: '', enabled: true, secret: true }
```

## Before Task 1

- [ ] Ask the owner for a go-ahead, then create the GitHub issue in `amahallawy/jawab` titled "Import Postman collections and environments", with the spec's Goals as acceptance criteria and a link to the spec. Note its number as `96`.
- [ ] `git switch -c feature/#96-postman-import`
- [ ] Write `docs/agdr/AgDR-0010-postman-import.md` in the format of `docs/agdr/AgDR-0009-landing-page-hosting.md` (Status, Date, Decided by, Issue; Context; Options tables; Decision; Consequences). Record: converter in `lib/` with no dependency; same Import button with auto-detect (owner); collection variables become a new environment (owner); unsupported method skipped; path variables written into the URL; long names cut; Postman `secret` type sets `secret: true`.
- [ ] Commit the spec, this plan and the AgDR: `docs: design, plan and AgDR for Postman import` with `Refs #96`.

---

### Task 1: Detect the kind of file

**Files:**
- Create: `lib/postman.js`, `test/postman.test.js`
- Modify: `index.html` (after line 71, `lib/tree.js`), `lib/tree.js:260-264` (exports)

**Interfaces:**
- Produces: `detectImport(doc) -> 'jawab' | 'postman-collection' | 'postman-environment' | 'postman-globals' | 'postman-v1' | 'unknown'`
- Produces from `lib/tree.js`: `MAX_DEPTH`, `MAX_NODES`, `MAX_NAME`

- [ ] **Step 1: Write the failing tests**

```js
const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/postman');
const T = require('../lib/tree');

test('detectImport tells the five kinds of file apart', () => {
  assert.strictEqual(P.detectImport({ format: 'apitester-collection', version: 1, collection: {} }), 'jawab');
  assert.strictEqual(P.detectImport({ info: { name: 'A' }, item: [] }), 'postman-collection');
  assert.strictEqual(P.detectImport({ name: 'Staging', values: [] }), 'postman-environment');
  assert.strictEqual(P.detectImport({ name: 'G', values: [], _postman_variable_scope: 'globals' }), 'postman-globals');
  assert.strictEqual(P.detectImport({ values: [], _postman_variable_scope: 'environment' }), 'postman-environment');
  assert.strictEqual(P.detectImport({ name: 'Old', requests: [], order: [] }), 'postman-v1');
});
test('detectImport answers unknown for anything else and never throws', () => {
  [null, undefined, 3, 'x', [], {}, { info: 'x', item: [] }, { info: {}, item: {} }, { values: [] }, { name: 'x', values: {} }]
    .forEach((d) => assert.strictEqual(P.detectImport(d), 'unknown'));
});
test('tree exports the limits the converter must respect', () => {
  assert.deepStrictEqual([T.MAX_DEPTH, T.MAX_NODES, T.MAX_NAME], [40, 20000, 200]);
});
```

- [ ] **Step 2: Run** `node --test test/postman.test.js`. Expected: FAIL, cannot find module `../lib/postman`.
- [ ] **Step 3: Create `lib/postman.js`** with the `lib/curl.js` wrapper, a one-line header comment, and `detectImport`. Checks run in the order of the spec's detection table. Add the three limits to the object `lib/tree.js` returns. Add the script tag to `index.html`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass, including `vscode-html.test.js` (it reads `index.html`).
- [ ] **Step 5: Commit** `lib/postman.js test/postman.test.js lib/tree.js index.html`: `feat: detect Postman files on import`.

---

### Task 2: Convert the tree, names, methods, URLs, headers and query

**Files:**
- Modify: `lib/postman.js`, `test/postman.test.js`
- Create: `test/fixtures/postman-v21.json`, `test/fixtures/postman-v20.json`

**Interfaces:**
- Consumes: `T.newId`, `T.MAX_*`, `T.sanitizeCollections`, `R.normalizeRequest`, `R.METHODS`
- Produces: `convertPostmanCollection(doc) -> { ok: false, error: string } | { ok: true, collection: { id, name, items }, environment: null | { id, name, vars }, counts: { requests: number, folders: number }, notes: Note[] }`. In this task `environment` is always `null`; bodies and auth are left at their defaults.

Rules the tests pin:
- An item with an `item` list is a folder even if it also has `request`. An item with neither is skipped silently (it is not a request).
- `request` may be a string: a GET to that URL.
- Method: a missing method is `GET`. A string is upper-cased; one not in `R.METHODS` means the request is skipped with a `method` note. A method that is not a string is skipped the same way, its text as `detail`.
- URL: `url` string, else `url.raw`, else rebuilt as `protocol://host.join('.')[:port]/path.join('/')[?enabled query]`.
- Path variables (`url.variable`, rows `{key, value}`): a path segment exactly equal to `:key` is replaced by the value when the value is a non-empty string; otherwise it stays, with a `path-var` note. Segments are found by splitting the path part only (after the authority, before `?` or `#`).
- Query: rows with `disabled: true` become `params` rows `{ key, value, enabled: false }`. Enabled rows are not added to `params`.
- Headers: `{ key, value, enabled: !disabled }`. Non-string keys and values go through the same repair as `fieldText` in `lib/request.js` (numbers and booleans to text, anything else to `''`).
- Names: empty or non-string becomes `Untitled request` / `Untitled folder`; longer than 200 is cut to 200 with a `name-cut` note. The collection name follows the same rule with `Untitled collection`.
- Limits: more than 20000 items in total gives `{ ok: false, error: 'too many items' }`; nesting deeper than 40 item lists gives `{ ok: false, error: 'folders are nested too deeply' }` (the same wording as `importDoc`). Depth is checked before recursing.

- [ ] **Step 1: Write the fixtures.** `postman-v21.json`: `info.schema` `https://schema.getpostman.com/json/collection/v2.1.0/collection.json`, name "Payments API", collection-level bearer auth with token `{{token}}` (v2.1 list shape), a folder "Charges" holding "List charges" (GET, `url.raw` `{{baseUrl}}/charges?limit=10`, `url.query` holding the enabled `limit=10` row and a disabled `expand=customer` row, one disabled header) and "Get charge" (GET `{{baseUrl}}/charges/:id`, `url.variable` `id` = `ch_1`), and a top-level "Purge cache" with method `PURGE`. `postman-v20.json`: the same collection with schema `v2.0.0` and the auth written in v2.0's object shape (`"bearer": { "token": "{{token}}" }`); URLs stay objects so the query rows are the same.

- [ ] **Step 2: Write the failing tests**

```js
const fs = require('node:fs'), path = require('node:path');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const col = (items, extra) => Object.assign({ info: { name: 'C' }, item: items }, extra);
const rq = (name, request) => ({ name, request });
const first = (r) => r.collection.items[0];

test('a v2.1 collection keeps its folders, names and order', () => {
  const r = P.convertPostmanCollection(fx('postman-v21.json'));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.collection.name, 'Payments API');
  assert.deepStrictEqual(r.collection.items.map((n) => [n.type, n.name]), [['folder', 'Charges']]);
  assert.deepStrictEqual(r.collection.items[0].items.map((n) => n.name), ['List charges', 'Get charge']);
  assert.deepStrictEqual(r.counts, { requests: 2, folders: 1 });
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
});
test('a v2.0 collection converts to the same requests', () => {
  const strip = (r) => JSON.parse(JSON.stringify(r.collection, (k, v) => (k === 'id' ? undefined : v)));
  assert.deepStrictEqual(strip(P.convertPostmanCollection(fx('postman-v20.json'))), strip(P.convertPostmanCollection(fx('postman-v21.json'))));
});
test('an unsupported method is skipped and noted, never turned into GET', () => {
  const r = P.convertPostmanCollection(fx('postman-v21.json'));
  assert.deepStrictEqual(r.notes.filter((n) => n.kind === 'method'), [{ kind: 'method', name: 'Purge cache', detail: 'PURGE' }]);
});
test('disabled query rows become disabled params; enabled ones stay in the URL only', () => {
  const q = first(P.convertPostmanCollection(fx('postman-v21.json'))).items[0].request;
  assert.strictEqual(q.url, '{{baseUrl}}/charges?limit=10');
  assert.deepStrictEqual(q.params, [{ key: 'expand', value: 'customer', enabled: false }]);
  assert.strictEqual(q.headers.filter((h) => h.enabled === false).length, 1);
});
test('a path variable with a value is written into the URL', () => {
  assert.strictEqual(first(P.convertPostmanCollection(fx('postman-v21.json'))).items[1].request.url, '{{baseUrl}}/charges/ch_1');
});
test('a path variable never touches a port or the scheme, and an empty one stays and is noted', () => {
  const r = P.convertPostmanCollection(col([
    rq('A', { method: 'GET', url: { raw: 'http://h:8080/users/:id/:idx', variable: [{ key: 'id', value: '7' }, { key: 'idx', value: '' }] } })]));
  assert.strictEqual(first(r).request.url, 'http://h:8080/users/7/:idx');
  assert.deepStrictEqual(r.notes, [{ kind: 'path-var', name: 'A', detail: 'idx' }]);
});
test('a URL with no raw text is rebuilt from its parts', () => {
  const r = P.convertPostmanCollection(col([rq('A', { method: 'get', url: { protocol: 'https', host: ['api', 'example', 'com'], port: '8443', path: ['v1', 'x'], query: [{ key: 'a', value: '1' }, { key: 'b', value: '2', disabled: true }] } })]));
  assert.strictEqual(first(r).request.url, 'https://api.example.com:8443/v1/x?a=1');
  assert.strictEqual(first(r).request.method, 'GET');
});
test('a request given as a plain string is a GET to that URL; a missing method is GET', () => {
  const r = P.convertPostmanCollection(col([rq('A', 'https://api.example.com/x'), rq('B', { url: 'http://h' })]));
  assert.deepStrictEqual(r.collection.items.map((n) => [n.request.method, n.request.url]), [['GET', 'https://api.example.com/x'], ['GET', 'http://h']]);
});
test('names: empty ones get a default, long ones are cut and noted', () => {
  const r = P.convertPostmanCollection(col([rq('', { method: 'GET', url: 'http://h' }), { name: 7, item: [] }, rq('x'.repeat(300), { method: 'GET', url: 'http://h' })]));
  assert.deepStrictEqual(r.collection.items.map((n) => n.name.length > 20 ? n.name.length : n.name), ['Untitled request', 'Untitled folder', 200]);
  assert.strictEqual(r.notes.filter((n) => n.kind === 'name-cut').length, 1);
});
test('hostile shapes do not throw: wrong types everywhere', () => {
  const r = P.convertPostmanCollection(col([null, 3, 'x', [], {}, rq('A', { method: 5, url: 9, header: 'no' }), rq('B', { method: 'POST', url: { raw: 4, query: 'no', variable: [null, 1] }, header: [null, { key: 1, value: { a: 1 }, disabled: 'yes' }] })]));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
});
test('too many items and too deep a tree are refused with importDoc\'s wording', () => {
  const many = col(Array.from({ length: 20001 }, (_, i) => rq('r' + i, 'http://h')));
  assert.deepStrictEqual(P.convertPostmanCollection(many), { ok: false, error: 'too many items' });
  let deep = { name: 'f', item: [] }; for (let i = 0; i < 60; i++) deep = { name: 'f', item: [deep] };
  assert.deepStrictEqual(P.convertPostmanCollection(col([deep])), { ok: false, error: 'folders are nested too deeply' });
});
test('20,000 requests convert in linear time', () => {
  const big = col(Array.from({ length: 20000 }, (_, i) => rq('r' + i, { method: 'GET', url: 'http://h/' + i, header: [{ key: 'A', value: 'b' }] })));
  const t = Date.now(); assert.strictEqual(P.convertPostmanCollection(big).ok, true);
  assert.ok(Date.now() - t < 3000);
});
```

- [ ] **Step 3: Run** `node --test test/postman.test.js`. Expected: the new tests FAIL (`convertPostmanCollection is not a function`).
- [ ] **Step 4: Implement `convertPostmanCollection`** in `lib/postman.js` to the rules above. Notes are pushed to one array; counts are kept as the tree is walked.
- [ ] **Step 5: Run** `npm test` and `npm run lint`. Expected: pass, no lint errors.
- [ ] **Step 6: Commit** `lib/postman.js test/postman.test.js test/fixtures/postman-v21.json test/fixtures/postman-v20.json`: `feat: convert a Postman collection's tree and requests`.

---

### Task 3: Bodies and request settings

**Files:** Modify `lib/postman.js`, `test/postman.test.js`

**Interfaces:** Consumes Task 2's converter. Produces nothing new; fills `request.body` and `request.settings.followRedirects`.

Rules:
- `raw`: `body.mode = 'raw'`, `raw` text, `rawType` from `body.options.raw.language` when it is one of `json`, `xml`, `text`, `html`, `javascript`; otherwise `text`. (Postman's default when no language is set is text.)
- `urlencoded`: rows `{ key, value, enabled: !disabled }`.
- `formdata`: rows `{ key, value, enabled, type: 'text' | 'file', path }`. A `file` row takes `path` from `src` (a string, or the first string of a list) and adds a `file-row` note with the row's key as `detail`.
- `graphql`: `query`, and `variables` as text (an object is `JSON.stringify`'d with two-space indent).
- `file` (binary): mode `none`, `body-file` note.
- `body.disabled === true`: mode `none`, `body-disabled` note.
- GET or HEAD with a body mode other than `none`: body kept, `body-on-get` note.
- `protocolProfileBehavior.followRedirects === false` (on the item) sets `settings.followRedirects = false`. Every other key under `protocolProfileBehavior` adds a `setting` note with the key as `detail`.

- [ ] **Step 1: Write the failing tests**

```js
const body = (b, method) => first(P.convertPostmanCollection(col([rq('A', { method: method || 'POST', url: 'http://h', body: b })]))).request.body;
const notesOf = (request) => P.convertPostmanCollection(col([rq('A', request)])).notes;

test('raw bodies keep their text and language', () => {
  assert.deepStrictEqual([body({ mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } })].map((b) => [b.mode, b.rawType, b.raw]), [['raw', 'json', '{"a":1}']]);
  assert.strictEqual(body({ mode: 'raw', raw: 'hi' }).rawType, 'text');
  assert.strictEqual(body({ mode: 'raw', raw: 'hi', options: { raw: { language: 'yaml' } } }).rawType, 'text');
});
test('urlencoded and form-data rows carry over, disabled ones disabled', () => {
  assert.deepStrictEqual(body({ mode: 'urlencoded', urlencoded: [{ key: 'a', value: '1' }, { key: 'b', value: '2', disabled: true }] }).urlencoded,
    [{ key: 'a', value: '1', enabled: true }, { key: 'b', value: '2', enabled: false }]);
  assert.deepStrictEqual(body({ mode: 'formdata', formdata: [{ key: 'n', value: 'v', type: 'text' }, { key: 'f', type: 'file', src: ['C:/a.png', 'C:/b.png'] }] }).formdata,
    [{ key: 'n', value: 'v', enabled: true, type: 'text', path: '' }, { key: 'f', value: '', enabled: true, type: 'file', path: 'C:/a.png' }]);
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', src: 'C:/a.png' }] } }), [{ kind: 'file-row', name: 'A', detail: 'f' }]);
});
test('graphql bodies carry query and variables', () => {
  const g = body({ mode: 'graphql', graphql: { query: '{ me { id } }', variables: { a: 1 } } });
  assert.deepStrictEqual([g.mode, g.graphql.query, g.graphql.variables], ['graphql', '{ me { id } }', '{\n  "a": 1\n}']);
});
test('binary and disabled bodies are removed and noted', () => {
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'file', file: { src: 'x' } } }), [{ kind: 'body-file', name: 'A', detail: '' }]);
  assert.deepStrictEqual(notesOf({ method: 'POST', url: 'http://h', body: { mode: 'raw', raw: 'x', disabled: true } }), [{ kind: 'body-disabled', name: 'A', detail: '' }]);
  assert.strictEqual(body({ mode: 'raw', raw: 'x', disabled: true }).mode, 'none');
});
test('a GET with a body keeps it and says it will not be sent', () => {
  assert.strictEqual(body({ mode: 'raw', raw: 'x' }, 'GET').raw, 'x');
  assert.deepStrictEqual(notesOf({ method: 'GET', url: 'http://h', body: { mode: 'raw', raw: 'x' } }), [{ kind: 'body-on-get', name: 'A', detail: '' }]);
});
test('followRedirects carries over; other protocol settings are noted by name', () => {
  const r = P.convertPostmanCollection(col([{ name: 'A', request: { method: 'GET', url: 'http://h' }, protocolProfileBehavior: { followRedirects: false, disableBodyPruning: true } }]));
  assert.strictEqual(first(r).request.settings.followRedirects, false);
  assert.deepStrictEqual(r.notes, [{ kind: 'setting', name: 'A', detail: 'disableBodyPruning' }]);
});
```

- [ ] **Step 2: Run.** Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the body and settings mapping.
- [ ] **Step 4: Run** `npm test` and `npm run lint`. Expected: pass.
- [ ] **Step 5: Commit** `lib/postman.js test/postman.test.js`: `feat: convert Postman bodies and redirect setting`.

---

### Task 4: Auth, including inherited auth

**Files:** Modify `lib/postman.js`, `test/postman.test.js`

**Interfaces:** Consumes Task 2's converter. Fills `request.auth`.

Rules:
- Auth settings are read the same way from v2.1 (`auth.bearer` is a list of `{ key, value }`) and v2.0 (`auth.bearer` is an object). Values go through the `fieldText` repair.
- `noauth` gives `none`. `bearer.token` to `token`. `basic.username`, `basic.password`. `apikey.key` to `keyName`, `apikey.value` to `keyValue`, `apikey.in === 'query'` to `keyIn: 'query'`, anything else `header`.
- `oauth2`: `accessToken` to `accessToken`, `accessTokenUrl` to `tokenUrl`, `clientId`, `clientSecret`, `scope`, and `client_authentication === 'header'` to `clientAuth: 'basic'`, otherwise `'body'`. A `grant_type` that is present and not `client_credentials` adds an `oauth-grant` note with the grant as `detail`.
- Any other type gives `none` with an `auth` note, `detail` the type as text (cut to 30 characters). An `auth` that is not an object is treated as absent.
- Inheritance: a request with no `auth` key (or `auth: null`) takes the nearest folder's `auth`, then the collection's. A request or folder with `auth: { type: 'noauth' }` stops inheritance.
- Inherited auth that is unsupported is noted once per request that receives it.

- [ ] **Step 1: Write the failing tests**

```js
const authOf = (r, i) => (r.collection.items[i || 0].request || r.collection.items[i || 0].items[0].request).auth;
const G = (auth) => rq('A', { method: 'GET', url: 'http://h', auth });

test('the fixtures: collection-level bearer reaches every request, in both shapes', () => {
  ['postman-v21.json', 'postman-v20.json'].forEach((f) => {
    const a = first(P.convertPostmanCollection(fx(f))).items[0].request.auth;
    assert.deepStrictEqual([a.type, a.token], ['bearer', '{{token}}']);
  });
});
test('bearer, basic and api key map field by field', () => {
  assert.strictEqual(authOf(P.convertPostmanCollection(col([G({ type: 'bearer', bearer: [{ key: 'token', value: '{{t}}' }] })]))).token, '{{t}}');
  const b = authOf(P.convertPostmanCollection(col([G({ type: 'basic', basic: [{ key: 'username', value: 'u' }, { key: 'password', value: 'p' }] })])));
  assert.deepStrictEqual([b.type, b.username, b.password], ['basic', 'u', 'p']);
  const k = authOf(P.convertPostmanCollection(col([G({ type: 'apikey', apikey: [{ key: 'key', value: 'X-Key' }, { key: 'value', value: 'v' }, { key: 'in', value: 'query' }] })])));
  assert.deepStrictEqual([k.type, k.keyName, k.keyValue, k.keyIn], ['apikey', 'X-Key', 'v', 'query']);
});
test('oauth2 maps the client-credentials fields and notes another grant', () => {
  const r = P.convertPostmanCollection(col([G({ type: 'oauth2', oauth2: [{ key: 'accessToken', value: 'at' }, { key: 'accessTokenUrl', value: 'https://a/t' }, { key: 'clientId', value: 'id' }, { key: 'clientSecret', value: 's' }, { key: 'scope', value: 'read' }, { key: 'client_authentication', value: 'header' }, { key: 'grant_type', value: 'authorization_code' }] })]));
  const a = authOf(r);
  assert.deepStrictEqual([a.type, a.accessToken, a.tokenUrl, a.clientId, a.clientSecret, a.scope, a.clientAuth], ['oauth2', 'at', 'https://a/t', 'id', 's', 'read', 'basic']);
  assert.deepStrictEqual(r.notes, [{ kind: 'oauth-grant', name: 'A', detail: 'authorization_code' }]);
});
test('an unsupported auth type becomes none and is noted by type', () => {
  const r = P.convertPostmanCollection(col([G({ type: 'awsv4', awsv4: [] })]));
  assert.strictEqual(authOf(r).type, 'none');
  assert.deepStrictEqual(r.notes, [{ kind: 'auth', name: 'A', detail: 'awsv4' }]);
});
test('auth is inherited from the nearest folder, then the collection', () => {
  const bearer = (t) => ({ type: 'bearer', bearer: [{ key: 'token', value: t }] });
  const r = P.convertPostmanCollection(col([G(undefined), { name: 'F', auth: bearer('folder'), item: [G(undefined)] }, { name: 'F2', item: [G(null)] }], { auth: bearer('col') }));
  assert.deepStrictEqual([authOf(r, 0).token, authOf(r, 1).token, authOf(r, 2).token], ['col', 'folder', 'col']);
});
test('noauth on a request or a folder stops inheritance', () => {
  const bearer = { type: 'bearer', bearer: [{ key: 'token', value: 't' }] };
  const r = P.convertPostmanCollection(col([G({ type: 'noauth' }), { name: 'F', auth: { type: 'noauth' }, item: [G(undefined)] }], { auth: bearer }));
  assert.deepStrictEqual([authOf(r, 0).type, authOf(r, 1).type], ['none', 'none']);
});
test('auth entries of the wrong type do not throw', () => {
  const r = P.convertPostmanCollection(col([G({ type: 'bearer', bearer: [null, 3, { key: 'token', value: 9 }] }), G({ type: 7 }), G('x'), G({ type: 'basic', basic: 'no' })]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(authOf(r, 0).token, '9');
});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** auth mapping; pass the inherited auth down the walk as a parameter.
- [ ] **Step 4: Run** `npm test` and `npm run lint`. Expected: pass.
- [ ] **Step 5: Commit** `lib/postman.js test/postman.test.js`: `feat: convert Postman auth, including inherited auth`.

---

### Task 5: Variables, environments and globals

**Files:**
- Modify: `lib/postman.js`, `test/postman.test.js`
- Create: `test/fixtures/postman-env.json`

**Interfaces:**
- Produces: `convertPostmanCollection(...).environment` is `{ id, name, vars }` when the collection has at least one variable with a non-empty key, else `null`. `id` is `T.newId('env')`, `name` is the collection's name.
- Produces: `convertPostmanEnvironment(doc) -> { ok: false, error } | { ok: true, scope: 'environment' | 'globals', environment: { id, name, vars }, emptyValues: number, notes: Note[] }`. For `scope: 'globals'` the rows are in `environment.vars`.
- Produces: `mergeGlobals(existing: Row[], incoming: Row[]) -> { rows: Row[], added: number, kept: string[] }`. `rows` is `existing` followed by the incoming rows whose trimmed key is not already in `existing`; `kept` lists the skipped keys, trimmed. `existing` is not mutated.

Rules:
- A variable row is `{ key, value, enabled }`, plus `secret: true` when the Postman row has `type: 'secret'`. `key` comes from `key`, falling back to `id` (older exports). Rows with an empty key after trimming are dropped. `enabled` is `false` when the row has `disabled: true` or `enabled: false`. Values that are not strings go through `fieldText`.
- `variable` lists on a folder or a request add one `scoped-var` note each (`name` the folder or request, `detail` `''`).
- Dynamic variables: a `{{$name}}` found in a converted request's URL, header values, param values or body text adds a `dynamic-var` note with `detail` `$name` and the request's name, once per request per distinct name. Use one pass over each string with a single global regular expression `\{\{\s*(\$[A-Za-z]\w*)\s*\}\}`; the text is left unchanged.
- Scripts, saved responses and descriptions: an `event` list holding a `prerequest` or `test` entry adds one `script` note for that request, folder or the collection (`name` `''` for the collection). Each entry of a request's `response` list adds one `response` note. A non-empty `description` on the collection (`info.description`), a folder or a request adds one `description` note.
- Environment: more than 20000 rows gives `{ ok: false, error: 'too many variables' }`. An empty or non-string `name` becomes `Imported environment`; a long one is cut to 200.

- [ ] **Step 1: Write the fixture** `postman-env.json`: name "Staging", `_postman_variable_scope: "environment"`, values `baseUrl` = `https://staging.api.example.com`, `token` = `""` with `type: "secret"`, `debug` = `"1"` with `enabled: false`.

- [ ] **Step 2: Write the failing tests**

```js
test('collection variables become an environment named after the collection', () => {
  const r = P.convertPostmanCollection(col([], { info: { name: 'Payments API' }, variable: [{ key: 'baseUrl', value: 'https://api.example.com' }, { id: 'old', value: 3 }, { key: ' ', value: 'x' }, { key: 'k', value: 's', type: 'secret', disabled: true }] }));
  assert.strictEqual(r.environment.name, 'Payments API');
  assert.match(r.environment.id, /^env_/);
  assert.deepStrictEqual(r.environment.vars, [{ key: 'baseUrl', value: 'https://api.example.com', enabled: true }, { key: 'old', value: '3', enabled: true }, { key: 'k', value: 's', enabled: false, secret: true }]);
});
test('a collection with no variables makes no environment', () => {
  assert.strictEqual(P.convertPostmanCollection(col([])).environment, null);
  assert.strictEqual(P.convertPostmanCollection(col([], { variable: [{ key: '', value: 'x' }] })).environment, null);
});
test('scripts, saved responses, descriptions, scoped and dynamic variables are noted', () => {
  const r = P.convertPostmanCollection(col([{ name: 'A', description: 'd', variable: [{ key: 'v', value: '1' }], event: [{ listen: 'test', script: { exec: ['x'] } }], response: [{}, {}],
    request: { method: 'POST', url: 'http://h/{{$guid}}', header: [{ key: 'X', value: '{{ $timestamp }}' }], body: { mode: 'raw', raw: '{{$guid}} {{name}}' } } }]));
  const kinds = r.notes.map((n) => n.kind + ':' + n.detail).sort();
  assert.deepStrictEqual(kinds, ['description:', 'dynamic-var:$guid', 'dynamic-var:$timestamp', 'response:', 'response:', 'scoped-var:', 'script:']);
  assert.strictEqual(first(r).request.url, 'http://h/{{$guid}}');
});
test('an environment file becomes an environment and counts empty values', () => {
  const r = P.convertPostmanEnvironment(fx('postman-env.json'));
  assert.deepStrictEqual([r.ok, r.scope, r.environment.name, r.emptyValues], [true, 'environment', 'Staging', 1]);
  assert.deepStrictEqual(r.environment.vars, [{ key: 'baseUrl', value: 'https://staging.api.example.com', enabled: true }, { key: 'token', value: '', enabled: true, secret: true }, { key: 'debug', value: '1', enabled: false }]);
});
test('a globals file is marked as globals; hostile rows do not throw', () => {
  const r = P.convertPostmanEnvironment({ name: 'My Globals', _postman_variable_scope: 'globals', values: [null, 3, { key: 'a', value: { x: 1 } }, { key: 'b', value: 2 }] });
  assert.deepStrictEqual([r.scope, r.environment.vars], ['globals', [{ key: 'a', value: '', enabled: true }, { key: 'b', value: '2', enabled: true }]]);
  assert.strictEqual(P.convertPostmanEnvironment({ name: '', values: [] }).environment.name, 'Imported environment');
});
test('mergeGlobals adds new names and keeps existing ones', () => {
  const existing = [{ key: 'a', value: 'mine', enabled: true }];
  const m = P.mergeGlobals(existing, [{ key: ' a ', value: 'theirs', enabled: true }, { key: 'b', value: '2', enabled: true }]);
  assert.deepStrictEqual(m, { rows: [{ key: 'a', value: 'mine', enabled: true }, { key: 'b', value: '2', enabled: true }], added: 1, kept: ['a'] });
  assert.strictEqual(existing.length, 1);
});
```

- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement** the variable handling, `convertPostmanEnvironment` and `mergeGlobals` (a `Set` of existing keys, not `indexOf`).
- [ ] **Step 5: Run** `npm test` and `npm run lint`. Expected: pass.
- [ ] **Step 6: Commit** `lib/postman.js test/postman.test.js test/fixtures/postman-env.json`: `feat: import Postman variables, environments and globals`.

---

### Task 6: Summary lines

**Files:** Modify `lib/postman.js`, `test/postman.test.js`

**Interfaces:**
- Produces: `summarizeNotes(notes: Note[], cap?: number) -> string[]`. Default `cap` is 12.

Rules: notes are grouped by kind, in the order below; each group yields the lines shown. Names and details are cut to 60 characters. When the lines exceed `cap`, the first `cap - 1` are kept and the last line is `and N more`.

| kind | line |
|---|---|
| `method` | one per note: `"<name>" uses the method <detail>: skipped` |
| `auth` | one per note: `"<name>" used <detail> auth: set to No auth` |
| `oauth-grant` | one per note: `"<name>" used the OAuth 2 grant <detail>: Jawab only does client credentials` |
| `body-file` | one per note: `"<name>" had a binary file body: body removed` |
| `body-disabled` | one per note: `"<name>" had a disabled body: body removed` |
| `body-on-get` | one per note: `"<name>" has a body, which Jawab does not send on GET or HEAD` |
| `setting` | one per note: `"<name>" used the setting <detail>, which Jawab does not have` |
| `path-var` | one per note: `"<name>" has the path variable :<detail> with no value: left in the URL` |
| `file-row` | one line: `File uploads: N form fields point at files that may not exist on this computer` |
| `dynamic-var` | one line per distinct detail: `{{<detail>}} is a Postman built-in: used in N requests` |
| `script` | one line: `Scripts: N items had pre-request or test scripts` |
| `response` | one line: `Saved responses: N` |
| `description` | one line: `Descriptions: N` |
| `scoped-var` | one line: `Folder or request variables: N items` |
| `name-cut` | one line: `Names cut to 200 characters: N` |

- [ ] **Step 1: Write the failing tests**

```js
test('summarizeNotes groups counted kinds and lists the rest by name', () => {
  const notes = [{ kind: 'script', name: 'A', detail: '' }, { kind: 'script', name: 'B', detail: '' }, { kind: 'response', name: 'A', detail: '' },
    { kind: 'auth', name: 'Sign request', detail: 'awsv4' }, { kind: 'method', name: 'Purge cache', detail: 'PURGE' },
    { kind: 'dynamic-var', name: 'A', detail: '$guid' }, { kind: 'dynamic-var', name: 'B', detail: '$guid' }];
  assert.deepStrictEqual(P.summarizeNotes(notes), [
    '"Purge cache" uses the method PURGE: skipped', '"Sign request" used awsv4 auth: set to No auth',
    '{{$guid}} is a Postman built-in: used in 2 requests', 'Scripts: 2 items had pre-request or test scripts', 'Saved responses: 1']);
});
test('summarizeNotes caps a long list and cuts long names', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ kind: 'method', name: 'r' + i, detail: 'PURGE' }));
  const lines = P.summarizeNotes(many);
  assert.strictEqual(lines.length, 12);
  assert.strictEqual(lines[11], 'and 39 more');
  assert.ok(P.summarizeNotes([{ kind: 'method', name: 'x'.repeat(500), detail: 'PURGE' }])[0].length < 120);
  assert.deepStrictEqual(P.summarizeNotes([]), []);
});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `summarizeNotes`.**
- [ ] **Step 4: Run** `npm test` and `npm run lint`. Expected: pass.
- [ ] **Step 5: Commit** `lib/postman.js test/postman.test.js`: `feat: summary lines for a Postman import`.

---

### Task 7: The Import button

**Files:** Modify `ui/collections.js:114-126` (`importCollection`)

**Interfaces:** Consumes `detectImport`, `convertPostmanCollection`, `convertPostmanEnvironment`, `mergeGlobals`, `summarizeNotes`, plus the existing `importDoc`, `openModal`, `toast`, `App.saveEnvs`, `Envs.reload`.

Behaviour (`ui/` has no unit tests; this task is verified in the running app):
- Invalid JSON: the existing toast, unchanged.
- `jawab`: the existing path, unchanged.
- `postman-v1` and `unknown`: `toast('Import failed: ' + <the spec's exact string>, 'error')`.
- `postman-collection`: on `ok: false`, `toast('Import failed: ' + error, 'error')`. On success, push the collection, open it, `changed()`. If `environment` is not null: push it to `App.envs`; if `App.activeEnv === ''` set `App.activeEnv` to its id; `App.saveEnvs()`; then redraw the environment selector. Read `Envs.reload` in `ui/env-manager.js` first: use it if it only redraws from `App` state; if it does more, expose the selector redraw from `Envs` instead.
- `postman-environment`: push the environment, activate it only if none is active, save, redraw.
- `postman-globals`: `App.globals = mergeGlobals(App.globals, vars).rows`, save, redraw.
- What is shown. For a collection with no summary lines and no environment: `toast('Imported "' + name + '" (' + n + ' requests)')`. Otherwise `openModal({ title: 'Imported "<name>" from Postman', content, actions: [{ label: 'OK', primary: true }] })` where `content` is built with `h` and `text` only:
  - a line `N requests in M folders` (collections);
  - for an added environment, one of: `Environment "<name>" added (N variables) and made active`, or `Environment "<name>" added (N variables). "<active name>" is still the active environment: switch to "<name>" to use these values.`;
  - for an environment file, `N variables, M with empty values` (the second part only when `M > 0`), and the same active / not active sentence;
  - for globals, `N variables added to Globals`, and when `kept` is not empty, `Already in Globals and left as they were: a, b, c` (at most 10 names, then `and N more`);
  - a heading `Not imported` followed by the `summarizeNotes` lines as a list, only when there are any.
- Check how `Data.schedule` reports a document that is too large to save (`MAX_BYTES` in `lib/store.js`) and confirm an oversized import surfaces that existing error to the user. If it would fail silently, stop and report it: that is a separate bug to raise with the owner, not something to fix inside this task.

- [ ] **Step 1: Implement** the branches above in `importCollection`. Keep the function readable: one small local function per kind.
- [ ] **Step 2: Run** `npm test` and `npm run lint`. Expected: pass.
- [ ] **Step 3: Check in the desktop app.** `npm start`, then with the Import button:
  1. `test/fixtures/postman-env.json`: a dialog names "Staging", 3 variables, 1 with an empty value, made active; the environment selector shows it.
  2. `test/fixtures/postman-v21.json`: the tree shows "Payments API" with "Charges" and its two requests; the dialog lists "Purge cache" as skipped. Open "Get charge": the URL ends `/charges/ch_1` and the Auth tab shows Bearer `{{token}}`.
  3. A Jawab export of any collection: imports exactly as before, with the toast.
  4. A file holding `[]`: the toast reads `Import failed: Not a Jawab or Postman file.`
  5. Close and reopen the app: the imported collection and environment are still there.
- [ ] **Step 4: Check in VS Code.** `npm run test:vscode`. Expected: pass (it loads the same `index.html`). If it cannot run on this machine, say so in the PR rather than skipping silently.
- [ ] **Step 5: Commit** `ui/collections.js`: `feat: the Import button accepts Postman files`.

---

### Task 8: Documentation and the pull request

**Files:** Modify `README.md` (Features list, new section after it), `CHANGELOG.md` (`## [Unreleased]`)

- [ ] **Step 1: README.** Change the feature line to `- cURL and Postman import, cURL export, GraphQL with schema fetch`. Add a section `## Coming from Postman` covering, in plain sentences: export the collection from Postman as Collection v2.1 and each environment from the environments list; in Jawab use Import on the Collections tab for each file, the environment first; what comes across (folders, requests, headers, bodies, bearer / basic / API key / OAuth 2 client-credentials auth, variables); what does not (scripts, saved responses, other auth types, binary bodies), and that Jawab lists these after each import; that Postman exports only a variable's initial value, so secrets may arrive empty and need filling in; that a collection's own variables become an environment named after it, and that only one environment is active at a time.
- [ ] **Step 2: CHANGELOG.** Under `## [Unreleased]` add `### Added` with an entry in the style of the 0.6.0 ones: bold lead sentence "**Import from Postman.**", then what the Import button now accepts, where collection variables go, and that a summary lists what was not imported. End with `(#96)`.
- [ ] **Step 3: Run the full checks.** `npm test`, `npm run lint`, `npm run audit:prod`. Expected: all pass.
- [ ] **Step 4: Check the status report.** `python C:/dev/Company/.claude/skills/project-status/status.py check`. If it is stale, tell the owner: `/project-status` needs their input.
- [ ] **Step 5: Commit** `README.md CHANGELOG.md`: `docs: Postman import in the README and changelog`, with `Closes #96`.
- [ ] **Step 6: Push and open the PR.** Title `feat(#96): import Postman collections and environments`. The body has a summary, how it was tested (including whether the VS Code run happened), a link to AgDR-0010, and the mandatory Glossary table (terms: collection variable, environment, globals, inherited auth, path variable, note). The owner merges.
