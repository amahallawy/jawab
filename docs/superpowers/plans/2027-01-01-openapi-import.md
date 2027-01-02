# OpenAPI Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Collections tab's Import button turns an OpenAPI 3.0 or 3.1 JSON file into a collection and an environment, and says what to fill in and what did not come across.

**Architecture:** Two new pure modules. `lib/schema-sample.js` follows references inside the file and builds sample values within limits. `lib/openapi.js` recognises the file and converts it to Jawab's shapes, changing no state. `ui/collections.js` applies the result, asks for the address when the file has none, and shows the summary.

**Tech Stack:** Plain JavaScript (UMD-lite modules as in `lib/postman.js`), Node's test runner, no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-31-openapi-import-design.md` (issue #167)

## Global Constraints

- No new npm dependency and no build step. `eslint.config.mjs` is protected by a hook: do not edit it.
- Both new modules use the wrapper and `lib(name)` helper of `lib/postman.js`. In the page every exported name becomes a global, so export only the names listed here.
- `lib/host.js`, `lib/mask.js`, `lib/allowlist.js` and `mcp/guard.js` are not edited. If one must change, stop and tell the owner.
- Nothing from the file is run, fetched or opened. Its text is never set as HTML.
- Import only adds. Every request goes through `normalizeRequest`, and the collection comes back unchanged from `sanitizeCollections`.
- Limits: `MAX_NODES` 20000 and `MAX_NAME` 200 from `lib/tree.js`; 1000 values and 20 levels per sample; 64 KB (65536 characters) per body; 5 MB (5242880 characters) for all requests.
- Every look-up of a name from the file is an own-property look-up.
- All interface words are in `ui/text.js`, in English and Arabic.
- Stage files by name, never `git add -A`. Commit on `feature/#167-openapi-import`, ending with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. FastAPI's login form has an optional `grant_type` with a pattern. Sent as `"string"` it is refused, so optional form fields must come in switched off. (Task 4.)
2. The person types `localhost:8000` with no scheme. `new URL` reads `localhost:` as the scheme; it must become `http://localhost:8000`. (Task 2.)
3. `{{{token}}}` in the file still resolves if `{{` is replaced only once per pair. (Task 3.)
4. A path parameter or scheme is called `baseUrl`: its variable must not replace the address. (Task 5.)
5. A large example shared by thousands of operations is small in the file and slow to read again each time. (Tasks 1 and 6.)

## File Structure

| File | Responsibility |
|---|---|
| `lib/schema-sample.js` (new) | References inside the document; bounded sample values. |
| `lib/openapi.js` (new) | Recognise, convert, read a typed address, group notes. |
| `index.html` | Two script tags after `lib/postman.js`: `lib/schema-sample.js`, then `lib/openapi.js`. VS Code serves the same file. |
| `ui/collections.js`, `ui/text.js` | Apply the result, the dialog, the words. |
| `main.js` | Smoke checks only. |
| `test/schema-sample.test.js`, `test/openapi.test.js` (new) | Module tests. |
| `test/fixtures/openapi-fastapi.json`, `openapi-30.json`, `openapi-31.json` (new) | Hand-written, `api.example.com` only, no secrets. |
| `docs/agdr/AgDR-0018-openapi-import.md` (new) | The decisions. |

## Shared shapes

```js
// convertOpenapi(doc) returns { ok: false, error } or:
{ ok: true,
  collection,                    // { id, name, items }
  environment,                   // { id, name, vars }, always present; no baseUrl row when needsAddress
  counts: { requests, folders },
  notes,                         // [{ kind, name, detail }], name and detail cut to 200 characters
  needsAddress,                  // true when the file has no usable absolute server
  addressPath,                   // '/api/v3' for a relative server, else ''
  names,                         // every variable name the requests use: 'baseUrl', path values, credentials
  fill }                         // credential variable names, in order of first use
```

| Section | Note kinds (listed: one line each) | Note kinds (counted: one line with a number) |
|---|---|---|
| check | `server-own` (name, address), `server-other` (detail address), `auth-token` (name is the variable, once per scheme), `object-param` (name, parameter), `body-on-get` (name) | `sample-body`, `path-value` (detail is a variable name), `auth-choice`, `file-row`, `braces`, `server-credentials`, `name-cut` |
| dropped | `method` (name), `cookie` (name, parameter), `auth` (name, scheme type), `body-type` (name, content type), `body-large` (name), `reference` (name, reference) | `webhook`, `callback`, `docs` |

Decided while planning, where the spec was silent: optional form fields are switched off like optional query parameters; a relative server on a single path or operation is noted as `server-own` and `{{baseUrl}}` is used.

---

### Task 1: References and sample values

**Files:** Create `lib/schema-sample.js`, `test/schema-sample.test.js`.

**Interfaces:**
- Produces: `createRefs(doc)` returning `{ resolve(node) }`. `resolve` returns `{ value }`, or `{ value: null, problem: 'external' | 'missing' | 'loop', ref }`. A node without a string `$ref` is its own value.
- Produces: `createSampler(refs)` returning `{ sample(schema), measure(value) }`. `sample` returns `{ ok: true, value, problems }` or `{ ok: false }` past 1000 values; `problems` is a list of `$ref` texts that could not be followed. `measure(value)` returns the length of its JSON text, or `Infinity` once past 65536, without walking further. Both cache by object identity.

- [ ] **Step 1: Write the failing tests**

```js
const S = require('../lib/schema-sample');
const make = (doc) => S.createSampler(S.createRefs(doc || {}));
const value = (schema, doc) => JSON.parse(JSON.stringify(make(doc).sample(schema).value));

test('references inside the file are followed, others are not', () => {
  const r = S.createRefs({ a: { 'x/y': { type: 'string' } }, l1: { $ref: '#/l2' }, l2: { $ref: '#/l1' } });
  assert.deepStrictEqual(r.resolve({ $ref: '#/a/x~1y' }).value, { type: 'string' });
  assert.strictEqual(r.resolve({ $ref: '#/a/x%2Fy' }).problem, 'missing');
  assert.strictEqual(r.resolve({ $ref: 'other.json#/a' }).problem, 'external');
  assert.strictEqual(r.resolve({ $ref: 'https://evil.example/a' }).problem, 'external');
  assert.strictEqual(r.resolve({ $ref: '#/constructor' }).problem, 'missing');
  assert.strictEqual(r.resolve({ $ref: '#/l1' }).problem, 'loop');
});
test('a value given by the schema wins, in this order', () => {
  assert.strictEqual(value({ type: 'string', example: 'e', default: 'd' }), 'e');
  assert.strictEqual(value({ type: 'string', examples: ['x'], default: 'd' }), 'x');
  assert.strictEqual(value({ default: 'd', const: 'c' }), 'd');
  assert.strictEqual(value({ const: 'c', enum: ['n'] }), 'c');
  assert.strictEqual(value({ enum: ['n', 'm'] }), 'n');
});
test('values by type', () => {
  const cases = [[{ type: 'string' }, 'string'], [{ type: 'integer' }, 0], [{ type: 'integer', minimum: 5 }, 5], [{ type: 'number', maximum: -2 }, -2],
    [{ type: 'boolean' }, false], [{ type: ['null', 'integer'] }, 0], [{ type: 'array', items: { type: 'integer' } }, [0]], [{}, 'string'],
    [{ type: 'string', format: 'date' }, '2026-01-01'], [{ type: 'string', format: 'date-time' }, '2026-01-01T00:00:00Z'],
    [{ type: 'string', format: 'uuid' }, '00000000-0000-4000-8000-000000000000'], [{ type: 'string', format: 'email' }, 'user@example.com'],
    [{ type: 'string', format: 'uri' }, 'https://example.com']];
  cases.forEach(([schema, want]) => assert.deepStrictEqual(value(schema), want));
});
test('objects, allOf and anyOf', () => {
  assert.deepStrictEqual(value({ properties: { id: { type: 'integer', readOnly: true }, t: { type: 'string' } } }), { t: 'string' });
  assert.deepStrictEqual(value({ allOf: [{ properties: { a: { type: 'integer' } } }, { properties: { b: { type: 'boolean' } } }] }), { a: 0, b: false });
  assert.strictEqual(value({ anyOf: [{ type: 'null' }, { type: 'integer' }] }), 0);
});
test('a schema that contains itself stops', () => {
  const doc = { N: { type: 'object', required: ['v'], properties: { v: { type: 'integer' }, next: { $ref: '#/N' }, all: { type: 'array', items: { $ref: '#/N' } } } } };
  assert.deepStrictEqual(value({ $ref: '#/N' }, doc), { v: 0, all: [] });
});
test('__proto__ is an ordinary property name', () => {
  const schema = JSON.parse('{"properties":{"__proto__":{"type":"integer"}}}');
  assert.strictEqual(JSON.stringify(make().sample(schema).value), '{"__proto__":0}');
  assert.strictEqual({}.type, undefined);
});
test('a schema that doubles at each level is given up quickly', () => {
  const doc = {};
  for (let i = 0; i < 40; i++) doc['L' + i] = { properties: { a: { $ref: '#/L' + (i + 1) }, b: { $ref: '#/L' + (i + 1) } } };
  doc.L40 = { type: 'string' };
  within(200, () => assert.strictEqual(make(doc).sample({ $ref: '#/L0' }).ok, false));
});
test('wrong types never throw', () => {
  [null, 3, 'x', [], { properties: [] }, { properties: { a: null } }, { allOf: {} }, { anyOf: [] }, { items: 3, type: 'array' }, { enum: {} }, { type: {} }, { $ref: 3 }]
    .forEach((s) => assert.doesNotThrow(() => make().sample(s)));
});
test('measure stops at the limit', () => {
  assert.strictEqual(make().measure({ a: 1 }), '{"a":1}'.length);
  assert.strictEqual(make().measure('x'.repeat(70000)), Infinity);
});
```

- [ ] **Step 2:** Run `node --test test/schema-sample.test.js`. Expected: FAIL, cannot find module.
- [ ] **Step 3: Implement both functions.** A pointer is percent-decoded first, then split on `/`, then `~1` and `~0` are decoded (so `x%2Fy` is two steps). Every schema visited, including each part of an `allOf`, counts towards the 1000, so a schema that produces no output still ends. At 20 levels an object is `{}` and a list is `[]`. Objects are made with `Object.create(null)`. The set of open schemas is kept by resolved object, not by reference text.
- [ ] **Step 4:** Run it again. Expected: PASS. Run `npm run lint`: no errors.
- [ ] **Step 5: Commit** the two files: `feat: sample values from a JSON schema`.

### Task 2: Recognise the file, build the tree, find the address

**Files:** Create `lib/openapi.js`, `test/openapi.test.js`, the three fixtures.

**Interfaces:**
- Consumes: `createRefs`, `createSampler` from Task 1; `newId`, `MAX_NODES`, `MAX_NAME` from `lib/tree.js`; `METHODS`, `normalizeRequest`, `normalizeUrl` from `lib/request.js`.
- Produces: `detectOpenapi(doc)` returning `'openapi' | 'openapi-version' | 'swagger-2' | ''`.
- Produces: `looksLikeYamlSpec(text)` returning a boolean.
- Produces: `convertOpenapi(doc)` as in Shared shapes (URLs without parameters until Task 3).
- Produces: `readAddress(text, path)` returning `{ ok: true, value }` or `{ ok: false }`; `value` is `''` when nothing was typed.

- [ ] **Step 1: Write the fixtures.** `openapi-fastapi.json`: 3.1.0, no `servers`; `POST /token` (urlencoded, `username` and `password` required, `grant_type` optional with pattern `^password$`), `GET /books/` (optional integer `limit`, default 10), `POST /books/` (JSON body by `$ref`), `GET` and `DELETE /books/{book_id}`; tags `auth` and `books`; scheme `OAuth2PasswordBearer`, password flow, `tokenUrl` `token`, on the last three. `openapi-30.json`: 3.0.3, server `/api/v3`, a `nullable` field, an API key header, a multipart upload. `openapi-31.json`: 3.1.0, server `https://{region}.example.com/v1/` with default `eu`, a second server, basic auth, client credentials, one webhook.
- [ ] **Step 2: Write the failing tests**

```js
const O = require('../lib/openapi');
const doc = (paths, extra) => Object.assign({ openapi: '3.1.0', info: { title: 'T' }, servers: [{ url: 'https://api.example.com' }], paths }, extra);
const env = (r) => Object.fromEntries(r.environment.vars.map((v) => [v.key, v.value]));
const all = (r) => { const out = []; (function walk(l) { l.forEach((n) => (n.items ? walk(n.items) : out.push(n))); })(r.collection.items); return out; };
const only = (d) => all(O.convertOpenapi(d))[0].request;
const kinds = (r) => r.notes.map((n) => n.kind);

test('detectOpenapi', () => {
  assert.deepStrictEqual([{ openapi: '3.0.3' }, { openapi: '3.1.0' }, { openapi: '3.2.0' }, { openapi: '3.10.0' }, { openapi: 3.1 }, { swagger: '2.0' }, {}, null, []].map(O.detectOpenapi),
    ['openapi', 'openapi', 'openapi-version', 'openapi-version', '', 'swagger-2', '', '', '']);
});
test('looksLikeYamlSpec', () => {
  assert.ok(O.looksLikeYamlSpec('# x\nopenapi: 3.0.0\n'));
  assert.ok(O.looksLikeYamlSpec('swagger: "2.0"'));
  assert.ok(!O.looksLikeYamlSpec('{"openapi": '));
  assert.ok(!O.looksLikeYamlSpec('name: openapi: x'));
});
test('tags become folders in the file\'s order, untagged operations stay outside', () => {
  const op = (tag) => ({ tags: tag ? [tag, 'second'] : undefined });
  const r = O.convertOpenapi(doc({ '/a': { get: op('Z') }, '/b': { get: op('A') }, '/c': { get: op() } }, { tags: [{ name: 'A' }, { name: 'Unused' }] }));
  assert.deepStrictEqual(r.collection.items.map((n) => [n.type, n.name]), [['folder', 'A'], ['folder', 'Z'], ['request', 'GET /c']]);
  assert.deepStrictEqual(r.counts, { requests: 3, folders: 2 });
});
test('names: summary, then operationId, then method and path', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { summary: 'S', operationId: 'i' }, post: { operationId: 'i' }, put: {} } }));
  assert.deepStrictEqual(all(r).map((n) => n.name), ['S', 'i', 'PUT /a']);
});
test('TRACE is skipped and listed', () => {
  const r = O.convertOpenapi(doc({ '/a': { trace: { summary: 'Echo' } } }));
  assert.strictEqual(r.counts.requests, 0);
  assert.deepStrictEqual(r.notes, [{ kind: 'method', name: 'Echo', detail: 'TRACE' }]);
});
test('the first server is the address', () => {
  const r = O.convertOpenapi(fx('openapi-31.json'));
  assert.strictEqual(env(r).baseUrl, 'https://eu.example.com/v1');
  assert.strictEqual(r.needsAddress, false);
  assert.ok(kinds(r).includes('server-other'));
});
test('no usable server: asked for, and never stored empty', () => {
  const cases = [[undefined, ''], [[], ''], [[{ url: '/' }], ''], [[{ url: '/api/v3/' }], '/api/v3'], [[{ url: 'ftp://x.example' }], ''], [[{ url: 'https://{h}/' }], ''], [[null], '']];
  cases.forEach(([servers, path]) => {
    const r = O.convertOpenapi(doc({ '/a': { get: {} } }, { servers }));
    assert.deepStrictEqual([r.needsAddress, r.addressPath], [true, path], JSON.stringify(servers));
    assert.ok(!('baseUrl' in env(r)));
    assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a');
  });
});
test('credentials in a server address are removed', () => {
  const r = O.convertOpenapi(doc({}, { servers: [{ url: 'https://u:p@api.example.com/v1' }] }));
  assert.strictEqual(env(r).baseUrl, 'https://api.example.com/v1');
  assert.ok(kinds(r).includes('server-credentials'));
});
test('an operation with its own server', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { servers: [{ url: 'https://files.example.com/' }] } } }));
  assert.strictEqual(all(r)[0].request.url, 'https://files.example.com/a');
  assert.ok(kinds(r).includes('server-own'));
});
test('readAddress', () => {
  assert.deepStrictEqual(O.readAddress(' localhost:8000/ ', '/api'), { ok: true, value: 'http://localhost:8000/api' });
  assert.deepStrictEqual(O.readAddress('https://a.example/v1', ''), { ok: true, value: 'https://a.example/v1' });
  assert.deepStrictEqual(O.readAddress('  ', '/api'), { ok: true, value: '' });
  ['ftp://x.example', 'http://', 'not an address', 'http://u:p@x.example', 'http://x.example/?a=1'].forEach((t) => assert.strictEqual(O.readAddress(t, '').ok, false, t));
});
```

- [ ] **Step 3:** Run `node --test test/openapi.test.js`. Expected: FAIL, cannot find module.
- [ ] **Step 4: Implement.** Operations are read in the file's order of paths, and in each path in its order of methods. A path item may itself be a `$ref`. Callbacks and webhooks each add a counted note. One `docs` note is added when any operation has a description or responses.
- [ ] **Step 5:** Run it again. Expected: PASS.
- [ ] **Step 6: Commit** the module, its test and the fixtures: `feat: recognise OpenAPI files and build a collection`.

### Task 3: Parameters, and `{{` in the file's text

**Files:** Modify `lib/openapi.js`, `test/openapi.test.js`.

**Interfaces:**
- Consumes: `buildUrl` from `lib/urlparams.js`, the sampler.
- Produces: an internal `fileText(value, requestName)`. Every string from the file that ends up in a request or environment passes through it.

- [ ] **Step 1: Write the failing tests**

```js
const param = (name, where, extra) => Object.assign({ name, in: where, schema: { type: 'string' } }, extra);
const get = (path, parameters, extra) => only(doc({ [path]: { get: Object.assign({ parameters }, extra) } }));

test('path values: an example is written in, otherwise a variable', () => {
  assert.strictEqual(get('/a/{id}', [param('id', 'path', { example: 'x y/z' })]).url, '{{baseUrl}}/a/x%20y%2Fz');
  assert.strictEqual(get('/a/{id}.{ext}', [param('id', 'path')]).url, '{{baseUrl}}/a/{{id}}.{{ext}}');
  assert.strictEqual(get('/a/{user id}', []).url, '{{baseUrl}}/a/{{user_id}}');
  assert.strictEqual(get('/a/{id}', [param('id', 'path', { schema: { type: 'integer', minimum: 1 } })]).url, '{{baseUrl}}/a/{{id}}');
});
test('query: required in the URL, optional switched off', () => {
  const r = get('/a', [param('q', 'query', { required: true, example: 'a&b' }), param('limit', 'query', { schema: { type: 'integer', default: 10 } })]);
  assert.strictEqual(r.url, '{{baseUrl}}/a?q=a%26b');
  assert.deepStrictEqual(r.params, [{ key: 'limit', value: '10', enabled: false }]);
});
test('headers, and the three names the format says to ignore', () => {
  const r = get('/a', [param('X-One', 'header', { required: true }), param('X-Two', 'header'), param('Accept', 'header'), param('content-type', 'header'), param('Authorization', 'header')]);
  assert.deepStrictEqual(r.headers, [{ key: 'X-One', value: 'string', enabled: true }, { key: 'X-Two', value: 'string', enabled: false }]);
});
test('an operation overrides its path by name and place', () => {
  const r = only(doc({ '/a': { parameters: [param('v', 'query', { required: true, example: '1' })], get: { parameters: [param('v', 'query', { required: true, example: '2' })] } } }));
  assert.strictEqual(r.url, '{{baseUrl}}/a?v=2');
});
test('lists give one item, objects are left empty, cookies are listed', () => {
  const r = O.convertOpenapi(doc({ '/a': { get: { parameters: [
    param('ids', 'query', { required: true, schema: { type: 'array', items: { type: 'integer' } } }),
    param('f', 'query', { required: true, schema: { type: 'object', properties: { a: { type: 'string' } } } }), param('sid', 'cookie')] } } }));
  assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a?ids=0&f=');
  assert.ok(kinds(r).includes('object-param') && kinds(r).includes('cookie'));
});
test('the file cannot name one of the person\'s variables', () => {
  const bad = ['{{secret}}', '{{{secret}}}', '{{{{secret}}}}', 'a{{ secret }}b'];
  bad.forEach((t) => {
    const r = O.convertOpenapi(doc({ ['/' + t + '/x']: { get: { summary: 'N', parameters: [param(t, 'query', { required: true, example: t }), param('H' + t, 'header', { example: t })] } } },
      { servers: [{ url: 'https://api.example.com/' + t }] }));
    const seen = findUnresolved(JSON.stringify(r.collection) + JSON.stringify(r.environment.vars), {});
    assert.deepStrictEqual(seen.filter((n) => !r.names.includes(n)), [], t);
    assert.ok(kinds(r).includes('braces'), t);
  });
});
```

(`findUnresolved` is from `lib/vars.js`. In the path a `{secret}` is a path value of that name, so it is in `names`; Task 7 lists such a name when the person already has it.)

- [ ] **Step 2:** Run. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `fileText` replaces `/\{(?=\{)/g` with `'{ '` and adds one `braces` note per request. Variable names replace every character outside `A-Za-z0-9_.-` with `_`. A parameter's value comes from its `example`, first usable `examples` entry, or schema; a path parameter uses only given values (`example`, `examples`, or the schema's `example`, `examples`, `default`, `const`), never an invented one. A parameter with `content` uses its first media type's schema.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: OpenAPI parameters`.

### Task 4: Request bodies

**Files:** Modify `lib/openapi.js`, `test/openapi.test.js`.

- [ ] **Step 1: Write the failing tests**

```js
const post = (content) => O.convertOpenapi(doc({ '/a': { post: { summary: 'P', requestBody: { content } } } }));
const body = (content) => all(post(content))[0].request.body;
const obj = { type: 'object', required: ['a'], properties: { a: { type: 'string' }, b: { type: 'integer' } } };

test('JSON is chosen first and written with two spaces', () => {
  const b = body({ 'multipart/form-data': { schema: obj }, 'application/json; charset=utf-8': { schema: obj } });
  assert.deepStrictEqual([b.mode, b.rawType, b.raw], ['raw', 'json', '{\n  "a": "string",\n  "b": 0\n}']);
});
test('a +json type also gets its Content-Type', () => {
  const r = all(post({ 'application/vnd.api+json': { schema: obj } }))[0].request;
  assert.deepStrictEqual(r.headers, [{ key: 'Content-Type', value: 'application/vnd.api+json', enabled: true }]);
});
test('an example is used as given and is not counted as a sample', () => {
  const r = post({ 'application/json': { examples: { ext: { externalValue: 'https://x.example/e' }, one: { value: { k: 1 } } }, schema: obj } });
  assert.strictEqual(all(r)[0].request.body.raw, '{\n  "k": 1\n}');
  assert.ok(!kinds(r).includes('sample-body'));
  assert.ok(kinds(post({ 'application/json': { schema: obj } })).includes('sample-body'));
});
test('form fields: required on, optional off', () => {
  const login = all(O.convertOpenapi(fx('openapi-fastapi.json'))).find((n) => n.request.url.endsWith('/token')).request.body;
  assert.strictEqual(login.mode, 'urlencoded');
  assert.deepStrictEqual(login.urlencoded.map((f) => [f.key, f.enabled]), [['username', true], ['password', true], ['grant_type', false]]);
});
test('a file field keeps its name and has no path', () => {
  [{ type: 'string', format: 'binary' }, { type: 'string', contentMediaType: 'application/octet-stream' }].forEach((file) => {
    const r = post({ 'multipart/form-data': { schema: { type: 'object', required: ['f'], properties: { f: file } } } });
    assert.deepStrictEqual(all(r)[0].request.body.formdata, [{ key: 'f', value: '', enabled: true, type: 'file', path: '' }]);
    assert.ok(kinds(r).includes('file-row'));
  });
});
test('other types: text only with an example, the rest listed', () => {
  assert.deepStrictEqual([body({ 'application/xml': { example: '<a/>' } })].map((b) => [b.rawType, b.raw]), [['xml', '<a/>']]);
  assert.strictEqual(body({ 'application/xml': { schema: obj } }).mode, 'none');
  assert.ok(kinds(post({ 'application/octet-stream': {} })).includes('body-type'));
});
test('a body past 64 KB is left empty and listed', () => {
  const r = post({ 'application/json': { example: 'x'.repeat(70000) } });
  assert.strictEqual(all(r)[0].request.body.mode, 'none');
  assert.ok(kinds(r).includes('body-large'));
});
test('braces in a body are broken up', () => {
  assert.strictEqual(body({ 'application/json': { example: { a: '{{{t}}}' } } }).raw, '{\n  "a": "{ { {t}}}"\n}');
});
```

- [ ] **Step 2:** Run. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `requestBody` and each `examples` entry may be a `$ref`. A string example for a JSON type is used as the text when it parses to an object or list; otherwise it is written as a JSON string. A list in a form gives one item; an object is written as JSON text. A body on GET or HEAD is kept and adds `body-on-get`. A sampler that gives up counts as `body-large`; each of its `problems` adds a `reference` note.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: OpenAPI request bodies`.

### Task 5: Authentication

**Files:** Modify `lib/openapi.js`, `test/openapi.test.js`.

- [ ] **Step 1: Write the failing tests**

```js
const secured = (schemes, security, extra) => O.convertOpenapi(doc({ '/a': { get: Object.assign({ summary: 'G' }, extra) } }, { security, components: { securitySchemes: schemes } }));
const auth = (r) => { const a = all(r)[0].request.auth; return Object.fromEntries(Object.entries(a).filter(([k, v]) => v && !(k === 'keyIn' && a.type !== 'apikey') && !(k === 'clientAuth' && a.type !== 'oauth2'))); };
const bearer = { type: 'http', scheme: 'Bearer' }, key = { type: 'apiKey', in: 'query', name: 'k' }, cookieKey = { type: 'apiKey', in: 'cookie', name: 'c' };

test('each scheme Jawab has', () => {
  assert.deepStrictEqual(auth(secured({ b: bearer }, [{ b: [] }])), { type: 'bearer', token: '{{b}}' });
  assert.deepStrictEqual(auth(secured({ b: { type: 'http', scheme: 'basic' } }, [{ b: [] }])), { type: 'basic', username: '{{b_username}}', password: '{{b_password}}' });
  assert.deepStrictEqual(auth(secured({ b: key }, [{ b: [] }])), { type: 'apikey', keyName: 'k', keyValue: '{{b}}', keyIn: 'query' });
  assert.deepStrictEqual(auth(secured({ o: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'token', scopes: {} } } } }, [{ o: ['r', 'w'] }])),
    { type: 'oauth2', tokenUrl: '{{baseUrl}}/token', clientId: '{{o_clientId}}', clientSecret: '{{o_clientSecret}}', scope: 'r w', clientAuth: 'body' });
});
test('the FastAPI login gives one empty secret variable, shared', () => {
  const r = O.convertOpenapi(fx('openapi-fastapi.json'));
  assert.deepStrictEqual(r.environment.vars, [{ key: 'OAuth2PasswordBearer', value: '', enabled: true, secret: true }]);
  assert.deepStrictEqual(r.fill, ['OAuth2PasswordBearer']);
  assert.strictEqual(kinds(r).filter((k) => k === 'auth-token').length, 1);
});
test('only the user name and client id are not secret', () => {
  const r = secured({ b: { type: 'http', scheme: 'basic' } }, [{ b: [] }]);
  assert.deepStrictEqual(r.environment.vars.slice(1).map((v) => [v.key, v.secret === true]), [['b_username', false], ['b_password', true]]);
});
test('the operation decides, and an empty list means none', () => {
  assert.deepStrictEqual(auth(secured({ b: bearer }, [{ b: [] }], { security: [] })), { type: 'none' });
});
test('the first option that fits is taken', () => {
  const r = secured({ c: cookieKey, b: bearer }, [{ c: [] }, { b: [] }]);
  assert.strictEqual(auth(r).type, 'bearer');
  assert.ok(kinds(r).includes('auth-choice'));
  const both = secured({ k: key, b: bearer }, [{ k: [], b: [] }]);
  assert.strictEqual(auth(both).type, 'none');
  assert.ok(kinds(both).includes('auth'));
  const optional = secured({ c: cookieKey }, [{}, { c: [] }]);
  assert.ok(!kinds(optional).includes('auth'));
});
test('names never collide', () => {
  const r = O.convertOpenapi(doc({ '/a/{baseUrl}/{b}': { get: { security: [{ b: [] }] } } }, { components: { securitySchemes: { b: bearer } } }));
  assert.strictEqual(all(r)[0].request.url, '{{baseUrl}}/a/{{baseUrl_2}}/{{b_2}}');
  assert.strictEqual(all(r)[0].request.auth.token, '{{b}}');
  assert.strictEqual(new Set(r.names).size, r.names.length);
});
test('unknown and odd schemes never throw', () => {
  [undefined, null, 3, {}, { type: 'http' }, { type: 'oauth2' }, { type: 'oauth2', flows: 3 }, { type: 'mutualTLS' }].forEach((s) => assert.doesNotThrow(() => secured({ s }, [{ s: [] }])));
  assert.doesNotThrow(() => secured({}, [{ constructor: [] }, null, 3]));
});
```

- [ ] **Step 2:** Run. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Variable names are given to `baseUrl` first, then to all schemes, then to path values. Rows are added to the environment only for schemes in use. The choice made for one `security` list is cached by that list, because a file-wide list is shared by every operation. An absolute `tokenUrl` must be `http` or `https`; any other scheme leaves it empty.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: OpenAPI authentication`.

### Task 6: Limits, hostile files, and grouping the notes

**Files:** Modify `lib/openapi.js`, `test/openapi.test.js`.

**Interfaces:**
- Produces: `groupNotes(notes, cap)` returning `{ check: { lines, more }, dropped: { lines, more } }`. A line is `{ kind, name, detail, n }`: listed kinds have `n` 1, counted kinds one line with the total and the first note's `detail`. `cap` defaults to 12 for each section, and `more` is the number of lines left out.
- Produces: `namesInUse(names, rowLists)` returning the names that an enabled row in any list already has, once each.

- [ ] **Step 1: Write the failing tests**

```js
test('every fixture gives a collection that loads unchanged', () => {
  ['openapi-fastapi.json', 'openapi-30.json', 'openapi-31.json'].forEach((f) => {
    const r = O.convertOpenapi(fx(f));
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(T.sanitizeCollections([r.collection]), [r.collection]);
  });
});
test('a small file that expands past 5 MB is refused', () => {
  const paths = {};
  for (let i = 0; i < 200; i++) paths['/p' + i] = { $ref: '#/components/pathItems/P' };
  const big = { post: { requestBody: { content: { 'application/json': { example: 'x'.repeat(60000) } } } } };
  const r = within(1000, () => O.convertOpenapi(doc(paths, { components: { pathItems: { P: big } } })));
  assert.deepStrictEqual([r.ok, r.error], [false, 'the requests in this file are too large']);
});
test('thousands of operations sharing an example that is too large stay quick', () => {
  const paths = {}, ref = { $ref: '#/components/requestBodies/B' };
  for (let i = 0; i < 5000; i++) paths['/p' + i] = { post: { requestBody: ref } };
  const example = Array.from({ length: 200000 }, () => 1);
  const r = within(1500, () => O.convertOpenapi(doc(paths, { components: { requestBodies: { B: { content: { 'application/json': { example } } } } } })));
  assert.strictEqual(r.counts.requests, 5000);
});
test('too many operations are refused', () => {
  const paths = {};
  for (let i = 0; i < 20001; i++) paths['/p' + i] = { get: {} };
  assert.deepStrictEqual(O.convertOpenapi(doc(paths)), { ok: false, error: 'too many items' });
});
test('wrong types anywhere never throw', () => {
  const junk = [null, 3, 'x', [], {}, [null], { get: null }, { get: 3 }];
  junk.forEach((j) => {
    ['info', 'servers', 'paths', 'components', 'security', 'tags', 'webhooks'].forEach((k) => assert.doesNotThrow(() => O.convertOpenapi(doc({ '/a': { get: {} } }, { [k]: j }))));
    ['parameters', 'requestBody', 'security', 'tags', 'servers', 'summary', 'callbacks', 'responses'].forEach((k) => assert.doesNotThrow(() => O.convertOpenapi(doc({ '/a': { post: { [k]: j } } }))));
    assert.doesNotThrow(() => O.convertOpenapi(doc({ '/a': j, '/b': { parameters: j, get: {} } })));
  });
});
test('groupNotes', () => {
  const n = (kind, name, detail) => ({ kind, name: name || '', detail: detail || '' });
  const g = O.groupNotes([n('sample-body', 'A'), n('sample-body', 'B'), n('cookie', 'C', 'sid'), n('webhook')]);
  assert.deepStrictEqual(g.check, { lines: [{ kind: 'sample-body', name: 'A', detail: '', n: 2 }], more: 0 });
  assert.deepStrictEqual(g.dropped.lines.map((l) => [l.kind, l.n]), [['cookie', 1], ['webhook', 1]]);
  const many = O.groupNotes(Array.from({ length: 50 }, () => n('cookie', 'C', 's')), 12);
  assert.deepStrictEqual([many.dropped.lines.length, many.dropped.more], [12, 38]);
});
test('namesInUse', () => {
  assert.deepStrictEqual(O.namesInUse(['id', 'x', 'off'], [[{ key: ' id ', value: '1', enabled: true }], [{ key: 'id', value: '2' }, { key: 'off', enabled: false }, null]]), ['id']);
});
```

- [ ] **Step 2:** Run. Expected: the new tests FAIL (some junk cases may already pass).
- [ ] **Step 3: Implement.** Each request adds the length of its name, URL, rows and body to the total. Each parameter read adds at least 20, so ignored ones count as well. Lines come out in the order of the kinds in the Shared shapes table.
- [ ] **Step 4:** Run `npm test` and `npm run lint`. Expected: all pass.
- [ ] **Step 5: Check the limits on real files.** Download the GitHub and Stripe OpenAPI JSON files to the scratchpad (**ask the owner first**, naming source and size), convert them with a one-off script, and record time, total text and the number of `body-large` notes in AgDR-0018. If a real file is refused, raise that limit and say so. Without a yes, record that this was not done.
- [ ] **Step 6: Commit:** `feat: limits and notes for OpenAPI import`.

### Task 7: The interface

**Files:** Modify `index.html`, `ui/collections.js` (import section), `ui/text.js`, `test/latin.js`, `main.js` (`smokeImport`, and the import list in the Arabic word check).

**Interfaces:** Consumes every export of `lib/openapi.js`, and `addEnvironment`, `activeLine`, `overriddenLine`, `showSummary`, `line`, `nameList` in `ui/collections.js`.

- [ ] **Step 1: Add the words.** `{n}` follows a colon, so no plural forms are needed. Add `OpenAPI`, `YAML` and `Swagger` to `API_TERMS`.

| Key | English | Arabic |
|---|---|---|
| `import.notRecognised` (changed) | Not a Jawab, Postman or OpenAPI file. | هذا الملف ليس من Jawab ولا من Postman وليس ملف OpenAPI. |
| `import.fromOpenapi` | Imported "{name}" from OpenAPI | تم استيراد «{name}» من OpenAPI |
| `import.openapiVersion` | This OpenAPI version is not supported yet. Jawab reads 3.0 and 3.1. | إصدار OpenAPI هذا غير مدعوم بعد. الإصداران المدعومان هما 3.0 و3.1. |
| `import.swagger2` | This is a Swagger 2.0 file. Convert it to OpenAPI 3 and import that. | هذا ملف Swagger 2.0. حوِّله إلى OpenAPI 3 ثم استورد الملف الجديد. |
| `import.yaml` | This is a YAML file. Export it as JSON and import that. | هذا ملف YAML. صدِّره بصيغة JSON ثم استورد الملف الجديد. |
| `openapi.address` | Where does this API run? | ما عنوان الخادم الذي تعمل عليه هذه الـ API؟ |
| `openapi.addressExample` | http://localhost:8000 | http://localhost:8000 |
| `openapi.addressBad` | Enter an address that starts with http:// or https:// | أدخل عنوانًا يبدأ بـ http:// أو https:// |
| `openapi.addressSkip` | Leave it empty to set baseUrl in the environment later. | اتركه فارغًا إن أردت ضبط baseUrl في البيئة لاحقًا. |
| `openapi.fill` | Fill in before sending: {names} | املأ هذه القيم قبل الإرسال: {names} |
| `openapi.inUse` | You already have variables with these names, and requests may use their values: {names} | لديك متغيرات بهذه الأسماء، وقد تستخدم الطلبات قيمها: {names} |
| `openapi.check` | Check these | راجع ما يلي |
| `openapi.more` | More: {n} | عناصر أخرى: {n} |
| `openapi.sampleBody` | Bodies filled with sample values: {n} | طلبات مُلئ فيها Body بقيم تجريبية: {n} |
| `openapi.pathValue` | Requests that need a value in the URL, such as {detail}: {n} | طلبات تحتاج إلى قيمة في URL مثل {detail}: {n} |
| `openapi.serverOwn` | "{name}" has its own server: {detail} | الطلب «{name}» له خادم خاص به: {detail} |
| `openapi.serverOther` | Another server in the file: {detail} | خادم آخر في الملف: {detail} |
| `openapi.serverCredentials` | A user name or password was removed from the server address. | حُذف اسم مستخدم أو كلمة مرور من عنوان الخادم. |
| `openapi.authToken` | Get a token first, then put it in {name}. | احصل على Token أولًا، ثم ضعه في {name}. |
| `openapi.authChoice` | Requests with other ways to sign in that were not used: {n} | طلبات لها طرق دخول أخرى لم تُستخدم: {n} |
| `openapi.objectParam` | "{name}": the parameter {detail} was left empty | الطلب «{name}»: تُرك المعامل {detail} فارغًا |
| `openapi.bodyOnGet` | "{name}" has a body, which Jawab does not send on GET or HEAD | الطلب «{name}» فيه Body لا يُرسل مع GET أو HEAD |
| `openapi.fileRow` | Files to choose: {n} | ملفات عليك اختيارها: {n} |
| `openapi.braces` | Requests where double braces in the file were separated: {n} | طلبات فُصلت فيها الأقواس المزدوجة الواردة في الملف: {n} |
| `openapi.nameCut` | Names cut to 200 characters: {n} | أسماء اختُصرت إلى 200 حرف: {n} |
| `openapi.method` | "{name}" uses the method {detail}: skipped | الطلب «{name}» يستخدم {detail}، فلم يُستورد |
| `openapi.cookie` | "{name}": the cookie {detail} | الطلب «{name}»: ملف Cookie باسم {detail} |
| `openapi.auth` | "{name}": the sign-in type {detail}, set to No auth | الطلب «{name}»: طريقة الدخول {detail}، وبقي الطلب بدون Auth |
| `openapi.bodyType` | "{name}": a body of type {detail} | الطلب «{name}»: Body من النوع {detail} |
| `openapi.bodyLarge` | "{name}": a body that is too large | الطلب «{name}»: Body كبير جدًا |
| `openapi.reference` | "{name}": a reference that could not be followed, {detail} | الطلب «{name}»: مرجع تعذّر الوصول إليه، {detail} |
| `openapi.webhook` | Webhooks: {n} | طلبات Webhook: {n} |
| `openapi.callback` | Callbacks: {n} | طلبات Callback: {n} |
| `openapi.docs` | Descriptions and response documentation | الأوصاف وتوثيق الردود |

- [ ] **Step 2: Run `node --test test/text.test.js test/text-source.test.js`.** Fix only what the text rules report, adding a Latin word to `test/latin.js` under its own key where the word is right (`baseUrl`, `http://`, `https://`, `Webhook`, `Callback`, the example address).
- [ ] **Step 3: Write the failing smoke checks** in `smokeImport`, with inline documents, restoring state as the function already does:
  - A file with no server, a password-flow scheme and `GET /books/{book_id}`: the dialog has the address field; `not an address` and OK keep it open with `openapi.addressBad` shown; `localhost:8000` and OK close it, and the environment's `baseUrl` is `http://localhost:8000`.
  - The same file closed with Escape: collection and environment are there, there is no `baseUrl` row.
  - With a Global `book_id`: the dialog has the `openapi.inUse` line naming it.
  - A file with a server: no address field.
  - `{ swagger: '2.0' }`, `{ openapi: '3.2.0' }`, and the text `openapi: 3.0.0`: the exact error toasts, and nothing added.
  - The existing `[]` check: the new `import.notRecognised` text.
  - In the Arabic word check, add a document that produces every note kind, and the three refusals.
- [ ] **Step 4:** Run `npx electron . --smoke`. Expected: `SMOKE FAIL` naming the new checks.
- [ ] **Step 5: Implement.** Add the two script tags. In `importFile`, when JSON parsing fails and `looksLikeYamlSpec(f.text)` is true, show `import.yaml`. When `detectImport` answers `unknown`, use `detectOpenapi`. A new `importOpenapi(doc)` adds the collection and environment first and then always opens the dialog, in the order of the spec's sketch. `showSummary` takes the title and actions as arguments, so Postman's stays as it is. The field has a `label` and is the first thing focused; its error line has `role="alert"`; OK returns `false` while the address is bad. Saving the address puts the `baseUrl` row first and calls `afterVariablesChanged()`. One function maps each note kind to its `T('openapi…', …)` call, written out so that the key test finds them. `openapi.inUse` leaves out names the new environment itself provides when it became active.
- [ ] **Step 6:** Run `npm test`, `npm run lint` and `npx electron . --smoke`. Expected: all pass, `SMOKE OK`.
- [ ] **Step 7: Look at it.** Start the app, import `test/fixtures/openapi-fastapi.json` in English and in Arabic, and take a screenshot of each dialog.
- [ ] **Step 8:** Run `npm run test:vscode`. Expected: pass.
- [ ] **Step 9: Commit** the five files: `feat: import OpenAPI files from the Collections tab`.

### Task 8: Try it on a real API, then documents and the pull request

**Files:** Create `docs/agdr/AgDR-0018-openapi-import.md`. Modify `README.md`, `CHANGELOG.md`, `vscode/README.md`, `site/index.html`, `site/ar/index.html`, `site/llms.txt`, `CLAUDE.md` if a convention changed.

- [ ] **Step 1: Try the whole path.** Write a throwaway Node server in the scratchpad that serves the FastAPI fixture's endpoints. Import the fixture, enter its address, send the login, put the token in the variable, and send `GET /books/`. Expected: 200. Before the token: 401.
- [ ] **Step 2: Write AgDR-0018** in the format of AgDR-0010: the three approaches, the four choices the owner approved, the choices made while planning, and the measurements from Task 6.
- [ ] **Step 3: Write the documents.** README: the feature line and "Starting from an OpenAPI file" (where FastAPI serves the file, what is filled in, what is not: YAML, Swagger 2.0, cookies). `CHANGELOG.md` under `## [Unreleased]`, `### Added`, ending `(#167)`. The site's feature list and import question, in both languages.
- [ ] **Step 4:** Run `npm test`, `npm run lint`, `npm run audit:prod`. Expected: all pass.
- [ ] **Step 5: Security review** of `lib/schema-sample.js`, `lib/openapi.js` and the new part of `ui/collections.js` as an untrusted-file parser. Fix what it finds.
- [ ] **Step 6: Commit, push, and open the pull request** with `gh pr create --base dev`, title `feat(#167): import OpenAPI files`, a Glossary, and "Closes #167". The owner merges.
