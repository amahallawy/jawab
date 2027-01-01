# OpenAPI import: design

Date: 2026-12-31
Status: approved by the owner on 2027-01-01
Issue: #167

The owner chose the direction: import only, JSON first, through the existing
Import button. The other choices were proposed by Claude and approved by the
owner with this document.

## Intent

Let someone who already has an API try it in Jawab without typing every
request. The main person in mind is a student building a backend with a
framework that can describe the API in an OpenAPI file.

Postman import helps people who are changing tools. This helps people who
have an API and no collection yet.

## Goals

- The Import button also accepts an OpenAPI 3.0 or 3.1 file in JSON.
- The file becomes one collection of requests that can be sent after filling
  in as little as possible.
- Anything dropped, changed or left for the person to fill in is listed.
- It works the same in the desktop app and the VS Code extension, in English
  and Arabic.

## Non-goals

- YAML and Swagger 2.0. Both are recognised and refused with a helpful
  message. YAML needs a parser, which means a new dependency.
- Import from a URL such as `http://localhost:8000/openapi.json`. It is a
  likely second step, but it adds a network fetch with its own security
  questions.
- Export to OpenAPI, editing a spec, documentation pages, mock servers, and
  checking responses against the schema.
- Updating an existing collection from a newer file. A second import makes a
  second collection.

## Anti-goals

- **Silent loss**, as for Postman import.
- **Sending to a host nobody chose.** See "Where the API runs".
- **Trusting the file.** Nothing in it runs, no reference in it is fetched or
  opened, and a small file must not be able to grow into a huge one.
- **Invented data that looks real.** The person must be able to tell sample
  values from values their API gave them.

## Constraints

- Conversion lives in `lib/`, in the same style as `lib/postman.js`, with no
  Electron, VS Code or DOM calls and no new dependency.
- `lib/host.js` does not change: `openTextFile` already returns the text.
- Every request goes through `normalizeRequest`, and the result respects
  `MAX_DEPTH`, `MAX_NODES` and `MAX_NAME` in `lib/tree.js`.
- All interface text is in `ui/text.js` in both languages.

## Approaches

**A. Our own converter, `lib/openapi.js` (proposed).** Reads only what a
request needs, controls its own limits, loads as a plain script like the rest
of `lib/`, and can be tested with Node. We maintain the mapping, including
references and sample bodies.

**B. An OpenAPI library** for references and samples. It covers more corners
of the format, but adds a dependency tree, may need a build step the project
does not have, and such libraries can follow references to files and URLs,
which must never happen here.

**C. Convert OpenAPI to a Postman collection, then use `lib/postman.js`.**
Reuses the second half, but Postman's format has no place for what matters
here (missing server, optional parameters, empty credentials), and the notes
would talk about Postman.

## Design

### Recognising the file

Checked after the existing Jawab and Postman checks:

| The file | What happens |
|---|---|
| `openapi` is a string starting `3.0` or `3.1` | converted |
| `openapi` is any other version | refused: this version is not supported yet, 3.0 and 3.1 are |
| `swagger` is a string | refused: "This is a Swagger 2.0 file. Convert it to OpenAPI 3 and import that." |
| not JSON, but a line starts with `openapi:` or `swagger:` | refused: "This is a YAML file. Export it as JSON and import that." |
| anything else | "Not a Jawab, Postman or OpenAPI file." |

### Collection, folders and names

- The collection is named after `info.title`.
- An operation goes in the folder of its first tag. Folders follow the file's
  `tags` list, then the order in which other tags first appear. Operations
  with no tag sit directly in the collection.
- A request is named by its `summary`, else its `operationId`, else
  `GET /path`.
- `TRACE` operations are skipped and listed, because Jawab cannot send them.
- Long names are cut and noted, as in Postman import.

### Where the API runs

Every URL starts with `{{baseUrl}}`, a variable in a new environment named
after the collection. Its value is the file's first server, with server
variables replaced by their defaults and any trailing `/` removed.

**The server is often missing.** FastAPI leaves `servers` out by default, and
the format allows a relative server such as `/api/v3`. In those cases the
summary dialog asks:

```
Where does this API run?
[ http://localhost:8000                    ]   (placeholder, not a value)
```

A relative server's path is added after the address. The answer must be an
`http` or `https` address.

If the person skips it, `baseUrl` is **left out of the environment**, not
stored empty. With an empty value, Jawab today turns `{{baseUrl}}/books/1`
into `http:///books/1`, which the URL parser reads as the host `books`.
Left out, Jawab shows its usual unresolved-variable warning instead.

- Other servers in the file are listed in the summary, not imported.
- A path or operation with its own server gets that address written into its
  URL, and is listed.
- A server that is not `http` or `https` counts as missing. A user name or
  password inside a server address is removed and noted.

As with Postman import, the new environment becomes active only when none is.
If another one is active and has its own `baseUrl`, requests would go there,
so the summary says which environment to switch to.

### Parameters

A parameter on a path applies to all its operations, and an operation can
override it by name and place.

| In the file | In Jawab |
|---|---|
| path, with an example or default | the value, URL-encoded, in the URL |
| path, without one | `{{name}}` in the URL, counted in the summary |
| query, required | an enabled row, also in the URL |
| query, optional | a row that is switched off |
| header, required or optional | an enabled or switched-off row |
| header named `Accept`, `Content-Type` or `Authorization` | ignored, as the format requires |
| cookie | not imported, listed |

Path values are not invented because they choose which record a `DELETE` or
`PUT` acts on. `{{name}}` also fits how Jawab passes a value from one response
to the next request.

Query and header values come from the example, the default, or the sample rules
below. A list becomes one item. An object-valued parameter is left empty
and listed.

### Request bodies

One content type is chosen, in this order:

1. JSON, including types ending in `+json` (which also get a `Content-Type`
   row with the exact type)
2. URL-encoded form
3. multipart form; a file field keeps its name and asks for the file again
4. other text types, only when the file has an example
5. anything else: no body, listed

In a form, optional fields are switched off, like optional query parameters.
FastAPI's login form shows why: its optional `grant_type` accepts only
`password`, so a sample value there would make the login fail. (Added while
planning.)

The body comes from the first of these that exists: the content type's
`example`, the first of its `examples` with a `value`, or a sample built from
the schema.

**Building a sample.** For each schema:

1. Use its `example`, first of `examples`, `default`, `const`, or first
   `enum` value.
2. Merge `allOf`. For `oneOf` and `anyOf`, take the first option that is not
   `null`.
3. Otherwise go by type: an object with all its properties except `readOnly`
   ones, a list with one item, `0` or the minimum for numbers, `false`, and
   `"string"` for text. Dates, UUIDs, emails and addresses get a plain valid
   sample.

Building stops at a schema already being built (a loop): an optional property
is left out and a list is empty.

The summary counts the requests whose body was built from the schema, so
nobody takes `"string"` for real data.

### Authentication

Jawab has one auth setting per request, and OpenAPI can offer several. The
operation's own `security` wins over the file's, and an empty list means no
auth. The converter takes the first option it can fully represent. If there is
none, the request gets No auth and is listed. If it takes a later option, that
is listed too.

| Scheme | Jawab |
|---|---|
| `http` bearer | Bearer |
| `http` basic | Basic |
| `apiKey` in a header or query | API key |
| `oauth2` with client credentials | OAuth 2, with token address and scopes |
| `oauth2` with another flow, `openIdConnect` | Bearer; the summary says to get the token first |
| `apiKey` in a cookie, other `http` schemes, `mutualTLS`, two schemes at once | not supported, listed |

FastAPI's usual login is OAuth 2 with the password flow, so the Bearer row
matters most for students. They send the login request, then put the
token in the variable by hand or with a value extracted from the response.

**Credentials are variables**, named after the scheme (for example
`{{bearerAuth}}`, or `{{basicAuth_username}}` and `{{basicAuth_password}}`).
They are added to the new environment empty, so a token is entered once and
not on every request. Tokens, passwords, keys and client secrets have
`secret: true`, which masks them from MCP clients. An empty token sends no
auth header. A name that is already taken gets a number.

A relative token address is joined to `{{baseUrl}}`.

### References

- Only references inside the file (`#/...`) are followed. A reference to
  another file or a URL is never opened. What needed it is left out and
  listed.
- Lookups use own properties only, so names such as `__proto__` and
  `constructor` are ordinary names.
- A chain of references that returns to itself counts as missing.

### Limits

References let a small file describe something enormous, so limits on the file
are not enough. The output is limited too:

| Limit | Value | Past it |
|---|---|---|
| Operations and folders | `MAX_NODES` (20,000) | file refused |
| Values in one sample body | 1,000 | body left empty, listed |
| Nesting in one sample body | 20 levels | cut there |
| Text of one body | 64 KB | body left empty, listed |
| Text of all requests together | 5 MB | file refused |

5 MB is a quarter of the 20 MB that Jawab's store accepts for one document.
The builder should check these numbers against a few large public files.

### Variables in the file's own text

`{{name}}` has no meaning in OpenAPI, but Jawab would replace it on Send.
A hostile file could name one of the person's own variables that way and send
its value to the file's server. Postman files use this syntax normally, so
Postman import cannot treat it as suspicious. Here the converter can: any
`{{` in text from the file is broken up, and the request is listed. A space goes
between every two neighbouring `{`, not once per pair: replacing `{{` with
`{ {` turns `{{{token}}}` into `{ {{token}}}`, which still resolves.
Parameter and scheme names used to make Jawab's own variables keep only
letters, digits, `_`, `-` and `.`.

A parameter can still share a name with one of the person's variables, such as
`{{token}}`. A name that already exists in Globals or an environment
is therefore listed in the summary.

### What the person sees

```
Imported "Books API" from OpenAPI
  14 requests in 3 folders

  Where does this API run?
  [ http://localhost:8000              ]

  Environment "Books API" added and made active.
  Fill in before sending: bearerAuth

Check these
  - 9 request bodies were built from the schema: the values are samples
  - 5 requests need a value in the URL, such as {{book_id}}

Not imported
  - "Upload cover" had a cookie parameter: session
  - Webhooks: 2

                                                   [ OK ]
```

The collection and environment are added first and the address is saved on OK,
so closing the dialog loses nothing. Descriptions and response documentation
get one line in total. Webhooks and callbacks are counted. The existing cap on
lines ("and N more") applies, and text from the file is never used as HTML.

The interface has to supply the "from OpenAPI" title, because the current
one says "from Postman". The lines that Postman import builds in
`lib/postman.js` are English in both languages. The new lines should be built
from `ui/text.js` so that they are Arabic in the Arabic interface.

### Security review

`lib/host.js`, `lib/mask.js` and `lib/allowlist.js` do not change, so the
project's rule does not require a security-auditor review. One is still
recommended for the pull request, because this is a parser for untrusted files
that decides which hosts get requests. The MCP allow-list still applies to
imported requests.

### Documentation

README (feature list and a short "Starting from an OpenAPI file" section),
`vscode/README.md`, the landing page in both languages, `site/llms.txt`,
`CHANGELOG.md`, and AgDR-0018 for the decisions here.

### Tests

`test/openapi.test.js`, with fixtures for a FastAPI file (no server, password
login), a 3.0 file with a relative server, and a 3.1 file. It covers:

- every row of the tables above
- loops, missing and external references, and `__proto__` as a property name
- a small file built to expand enormously, and wrong types everywhere
- `{{name}}`, `{{{name}}}` and longer runs, in every place text can come from
- a skipped address: no `baseUrl` variable, and no request resolving to a host
  taken from its path
- every request passing `sanitizeCollections` unchanged

The app's smoke run in `main.js` imports one file in each language.

## Choices approved with this design

1. **Asking for the address** when the file has none. The alternative is only
   a note, which is less work but leaves most FastAPI imports not working until
   the person finds the environment editor.
2. **`{{name}}` for path values without an example.** The alternative is to
   invent `1`, which sends at once but may change or delete a real record.
3. **Optional parameters switched off.** They stay visible to learn from and
   do not clutter the URL.
4. **No YAML in the first version.**

## Left to the builder

- Function names, and whether detection stays in `lib/postman.js` or moves.
- How `summarizeNotes` is shared or split.
- Exact wording in both languages, and the sample values for each format.
