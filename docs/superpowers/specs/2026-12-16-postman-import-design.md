# Postman import: design

Date: 2026-12-16
Status: awaiting owner approval

## Intent

Help people move from Postman to Jawab. Someone with a Postman collection
should be able to bring it into Jawab and have its requests send, without
retyping anything and without being surprised by what did not come across.

Today the Import button on the Collections tab accepts only Jawab's own
export format (`importDoc` in `lib/tree.js`). A Postman file is refused with
"not a Jawab collection". cURL import is the only bridge from other tools,
one request at a time.

## Goals

- The existing Import button accepts three kinds of file and works out which
  one it was given: a Jawab collection, a Postman collection, a Postman
  environment (or globals) file.
- A Postman collection becomes a Jawab collection with the same folders,
  request names and order.
- Variables come across, so imported requests resolve `{{baseUrl}}` and
  friends instead of failing.
- After an import the person sees what was imported and a list of everything
  that was dropped or changed.
- Works the same in the desktop app and the VS Code extension.

## Non-goals

- Export to Postman's format. It does not help anyone migrate in. Later, if
  asked for.
- Running or translating Postman scripts (pre-request and test scripts).
- A dedicated "Migrate from Postman" dialog with multi-file selection and a
  preview. The converter is written so that dialog can be added on top later.
- Postman's "export all data" archive, the Postman API, or cloud sync.
- Other tools' formats (OpenAPI, Insomnia, HAR).
- New Jawab features to match Postman ones: collection-scoped variables,
  inherited auth, path variables, binary bodies, more auth types.

## Anti-goals

These would make the feature a failure even if it technically works:

- **Silent loss.** Anything dropped or changed must be in the summary.
- **A request that sends something different without saying so.** For
  example a request whose method Jawab cannot send must not quietly become a
  GET (the cURL importer had this bug, issue 35).
- **Anything in the file being executed or trusted.** The file is untrusted
  input: nothing in it runs, and a hostile or huge file must not hang or
  crash the app (issues 28, 47 and 58 are the precedents).
- **Overwriting what the person already has.** Import only adds.

## Constraints

- Conversion lives in `lib/`, free of Electron, VS Code and DOM calls, in the
  same UMD-lite style as `lib/tree.js` and `lib/curl.js`, so the app, the
  extension and the tests share it.
- No new dependency. Postman's format is plain JSON.
- No change to the privileged bridge (`lib/host.js`): `openTextFile` already
  returns the file's name and text, BOM stripped. If the builder finds the
  bridge must change after all, that triggers the security-auditor review
  named in the project's CLAUDE.md.
- Every imported request goes through `normalizeRequest`, and the result
  must respect the limits in `lib/tree.js` (`MAX_DEPTH`, `MAX_NODES`,
  `MAX_NAME`) so it survives the next load.
- Plain JavaScript, no build step; tests with Node's runner in `test/`.
- Project process: a GitHub issue with acceptance criteria, an AgDR for the
  decisions below (`docs/agdr/AgDR-0010-postman-import.md`), a
  `## [Unreleased]` entry in `CHANGELOG.md`, and a PR.

## Approaches

**A. Same Import button, auto-detect the file (picked by the owner).**
One button, three kinds of file. Two files means two imports. Smallest
change, nothing new to learn, and the converter is reusable.

**B. A "Migrate from Postman" dialog.** Pick several files, preview, confirm.
Friendlier for a whole workspace, but a lot more interface to build and test
in two hosts. Can be added later on top of A's converter.

**C. Collection only, environments later.** Quickest, but most collections
depend on variables kept in a separate environment file, so people would
land on requests that all fail. Works against the goal.

The owner picked A.

## Design

### Detecting the file

After `JSON.parse`, in this order:

| The file has | It is | What happens |
|---|---|---|
| `format: "apitester-collection"` | Jawab collection | existing `importDoc`, unchanged |
| `info` object and an `item` list | Postman collection v2.0 or v2.1 | converted (below) |
| a `values` list, and `name` or `_postman_variable_scope` | Postman environment or globals | converted (below) |
| a `requests` list and `order` (Postman's old v1 format) | unsupported | "This is a Postman v1 collection. In Postman, export it as Collection v2.1 and import that." |
| anything else | unknown | "Not a Jawab or Postman file." |

v2.0 and v2.1 differ mainly in how auth settings are written (an object in
v2.0, a list of `{key, value}` in v2.1) and in the URL being a plain string
more often in v2.0. The converter accepts both shapes wherever they differ
and does not branch on the schema URL.

### Converting a collection

New module `lib/postman.js`. It takes the parsed file and returns either an
error, or a collection plus an optional environment plus a list of notes. It
changes nothing itself; the interface applies the result.

**Tree.** `info.name` is the collection name. An item with its own `item`
list is a folder; an item with `request` is a request. Order is kept. Ids
are new (`newId`).

**Request fields.**

| Postman | Jawab |
|---|---|
| `request.method` | `method`, if it is one of Jawab's seven. Otherwise the request is skipped and listed. |
| `request.url` (string, or object with `raw`) | `url`. With no `raw`, rebuilt from protocol, host, path and query. |
| disabled query rows | `params` rows with `enabled: false` (Jawab reads enabled ones from the URL) |
| `request.header` | `headers`, `disabled` becoming `enabled: false` |
| body `raw` + `options.raw.language` | `body.mode: raw`, `rawType` (the five names match Jawab's) |
| body `urlencoded` | `body.urlencoded` |
| body `formdata` | `body.formdata`; a file row keeps its key but not its path (the row is empty), with a note that the file must be chosen again |
| body `graphql` | `body.graphql` query and variables |
| body `file` (binary) | no body, noted |
| auth `noauth` | `none` |
| auth `bearer`, `basic`, `apikey` | the same type, fields mapped (`in: query` becomes `keyIn: query`) |
| auth `oauth2` | `oauth2`: access token, token URL, client id, client secret, scope, client authentication. Jawab only does the client-credentials grant; any other grant type is noted. |
| any other auth type | `none`, noted with the type's name |

**Settings that change what is sent.** *(Design calls.)*

- `protocolProfileBehavior.followRedirects` maps to
  `settings.followRedirects`. Any other key under `protocolProfileBehavior`
  is noted by name.
- A body marked `disabled` is imported as no body, noted.
- A GET or HEAD request with a body keeps the body in the editor, with a
  note that Jawab does not send a body on GET or HEAD (Postman does).
- The rule behind these: the converter reads a known set of fields. A field
  on a request that it does not read and that could affect what is sent is
  noted by name rather than ignored. Purely descriptive fields are not.

**Inherited auth.** In Postman a request with no `auth` of its own uses its
nearest folder's, then the collection's. Jawab keeps auth per request, so
the converter copies the inherited auth onto each such request.

**Dropped, and counted in the notes:** pre-request and test scripts (at any
level), saved example responses, descriptions, and Postman's built-in
dynamic variables such as `{{$guid}}` (left in place as text, listed by
name, because Jawab will send them unresolved).

**Path variables.** Postman writes `/users/:id` with the value kept beside
the URL. Jawab has no path variables. The converter writes the value into
the URL when there is one; when it is empty, `:id` stays and is noted.
*(Design call, not something the owner decided.)*

**Names.** An empty name becomes "Untitled request" or "Untitled folder". A
name longer than `MAX_NAME` is cut to fit and noted, rather than refusing
the whole file as `importDoc` does for Jawab files: a migration should not
fail over a long name. *(Design call.)*

**Limits.** More than `MAX_NODES` items, or folders deeper than `MAX_DEPTH`,
refuses the file with a plain message, as `importDoc` does. The converter
must stay linear in the size of the file.

### Collection variables

Postman collections can carry their own variables (collections generated
from an OpenAPI file almost always have a `baseUrl` there). Jawab has no
collection-scoped variables: it has globals plus one active environment.

**Decided by the owner (2026-12-16):** the collection's variables become a new Jawab environment
named after the collection. If no environment is active, it becomes the
active one, so the imported requests work straight away. If one is active,
it is left alone and the summary says which environment to switch to.

Known limit: someone who used collection variables *and* a Postman
environment together will have two Jawab environments and can only have one
active. The summary and the README say so; copying the few collection
variables into the other environment fixes it.

The alternative considered was putting them into Jawab's globals, which
sits under the active environment the way Postman's collection scope does.
It was not chosen because two imported collections that each define
`baseUrl` would collide, and the second would silently depend on the
first's value.

Whichever environment is active after an import, the summary names it, so
nobody sends with the wrong set of variables without being told. The README
recommends importing the environment file first: its values then win, and
a collection variable that is missing shows up as an unresolved variable
instead of a request quietly going to a default host.

Variables on a folder or a single request (the format allows them, though
Postman's own interface does not create them) are dropped and noted.
*(Design call.)*

### Secret variables

Jawab variable rows can carry `secret: true`, which decides what is masked
before values reach an MCP client (`isSecretVarRow` in `lib/mask.js`). A
Postman variable with `type: "secret"` is imported with `secret: true`, in
collection variables, environments and globals alike. Rows are otherwise
`{key, value, enabled}`. This uses the flag as it exists and changes
nothing in `lib/mask.js`. *(Design call.)*

### Converting an environment file

`name` and `values` (`key`, `value`, `enabled`) become a new Jawab
environment `{id, name, vars}`. Nothing existing is replaced; a second
import of the same file makes a second environment. It becomes active only
if none is.

A file marked `_postman_variable_scope: "globals"` adds its rows to Jawab's
globals. A name that already exists in globals is kept as it is and listed
in the summary. *(Design call.)*

Postman exports a variable's initial value, not the current value a person
typed locally, so secrets often arrive empty. The summary counts variables
with empty values, and the README mentions it.

### What the person sees

The Import button and file picker are unchanged. On success with nothing to
report, the existing toast:

```
Imported "Payments API" (42 requests)
```

When there are notes, a dialog instead (the app's existing modal):

```
Imported "Payments API" from Postman
  42 requests in 6 folders
  Environment "Payments API" added (3 variables) and made active

Not imported
  - Scripts: 11 requests had pre-request or test scripts
  - Saved responses: 8
  - "Sign request" used AWS Signature auth: set to No auth
  - "Upload avatar" had a binary file body: body removed
  - "Purge cache" uses the method PURGE: skipped
  - {{$timestamp}} is a Postman built-in: used in 2 requests

                                                    [ OK ]
```

Notes of the same kind are grouped with a count, and a long list is capped
with "and N more", so a 5,000-request collection does not produce a
5,000-line dialog. Text from the file (names, auth types, methods) is shown
as text, never as HTML, and cut to a sensible length.

An environment import says: `Imported environment "Staging" (12 variables,
3 with empty values)`.

### Documentation

- README: the feature list, plus a short "Coming from Postman" section: how
  to export from Postman (Collection v2.1, and the environment), what comes
  across, what does not.
- `CHANGELOG.md` under `## [Unreleased]`.
- `mcp/README.md` needs no change: imported collections are ordinary
  collections.

### Tests

`test/postman.test.js` with fixtures under `test/fixtures/`: a v2.1 and a
v2.0 collection, nested folders, each body mode, each auth type, inherited
auth at collection and folder level, disabled rows, path variables,
collection variables, secret-typed variables, a GET with a body, a
disabled body, `followRedirects: false`, an environment file, a globals
file, a v1 file, and
hostile input (wrong types everywhere, very deep nesting, too many items,
very long names, a large file to check the time stays linear). Detection is
tested for each row of the table above. Every converted request must pass
through `sanitizeCollections` unchanged.

## Left to the builder

- The exact function names and return shape of `lib/postman.js`, and
  whether detection lives there or beside `importDoc`.
- How the script tag for the new module is added so both hosts load it
  (follow how `lib/curl.js` is loaded in `index.html` and the webview).
- The wording of individual notes, within the plain style of the app's
  existing messages.
- The cap on notes shown, and how a URL is rebuilt when `raw` is missing.
- Whether the "Coming from Postman" text also goes on the landing page.
