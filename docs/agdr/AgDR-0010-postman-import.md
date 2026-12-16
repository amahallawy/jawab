# AgDR-0010: Importing Postman collections and environments

**Status**: Proposed · **Date**: 2026-12-16 · **Decided by**: Claude; the goal (help people migrate), the single Import button and the home for collection variables decided by the owner · **Issue**: #96

## Context

The owner wants people to be able to move from Postman to Jawab. Until now
the Import button on the Collections tab took only Jawab's own export
format, and cURL import was the only bridge from other tools, one request at
a time.

Three facts shape this:

- **Jawab's request model is close to Postman's v2.1 collection format**:
  nested folders, `{{name}}` variables, the same body modes, and bearer,
  basic, API key and OAuth 2 auth.
- **The file is untrusted input.** Earlier bugs (issues 28, 47, 58) came
  from stored or imported data that was malformed, too deep or too large.
- **Jawab has no collection-scoped variables**, no inherited auth, no path
  variables and no scripts.

Design: `docs/superpowers/specs/2026-12-16-postman-import-design.md`.

## Options

### How people bring a file in

| Option | For | Against |
|---|---|---|
| **The existing Import button, which detects the kind of file** | Nothing new to learn; smallest change; the converter is reusable | Two files means two imports |
| A "Migrate from Postman" dialog with multi-file selection and a preview | Friendlier for a whole workspace | Much more interface to build and test in two hosts |
| Collections only, environments later | Quickest | Imported requests fail on unresolved variables, which defeats the goal |

### Where the conversion lives

| Option | For | Against |
|---|---|---|
| **A new `lib/postman.js`, no dependency** | Shared by the desktop app, the VS Code extension and the tests; the format is plain JSON; full control over limits and hostile input | We maintain the mapping |
| Postman's own `postman-collection` npm package | Knows every corner of the format | A large dependency tree for a read-only mapping; the project adds dependencies reluctantly; it would not load as a plain `<script>` without a build step |
| Convert in `ui/collections.js` | No new file | Not testable with Node's runner; `ui/` has no unit tests |

### Where a collection's own variables go

| Option | For | Against |
|---|---|---|
| **A new environment named after the collection** | Each collection keeps its own values; nothing existing is touched | Someone who used collection variables together with a Postman environment gets two environments and only one can be active |
| Jawab's globals | Sits under the active environment, as Postman's collection scope does | Two collections that both define `baseUrl` collide, and the second would send to the first one's host |
| Add collection-scoped variables to Jawab | Matches Postman exactly | A new feature in the request model, the editors and the MCP server; out of scope |

## Decision

- **One Import button that detects the file** (owner). It accepts a Jawab
  collection, a Postman collection (v2.0 or v2.1), and a Postman
  environment or globals file.
- **`lib/postman.js`, with no new dependency.** It is pure: it returns a
  collection, an optional environment and a list of notes, and the interface
  applies them.
- **Collection variables become a new environment named after the
  collection** (owner). It becomes active only when no environment is.
- **Nothing is lost silently.** Everything dropped or changed is a note, and
  the notes are shown after the import.
- **A request whose method Jawab cannot send is skipped and listed**, never
  turned into a GET (the mistake of issue 35).
- **Path variables are written into the URL** when they have a value; an
  empty one stays as `:name` and is noted.
- **A long name is cut to the limit and noted**; it does not fail the file.
- **Inherited auth is copied onto each request**, since Jawab keeps auth per
  request.
- **A Postman variable of type `secret` is imported with `secret: true`**,
  the existing flag that keeps a value masked from MCP clients.
  `lib/mask.js` is not changed.
- **A globals file adds to Jawab's globals**; a name that already exists is
  kept and listed.
- **File paths in the imported file are not trusted.** A form-data file row
  keeps its key and is noted, but its path is dropped, because on Send Jawab
  would upload whatever is at that path on this machine. The person chooses
  the file again.
- **The converter respects the limits in `lib/tree.js`** (depth, item count,
  name length) and runs in time linear in the file's size.

## Consequences

- People coming from Postman can bring collections and environments across
  without retyping, and are told what did not come.
- Scripts, saved responses, binary bodies and auth types beyond the four are
  not carried over. Collections that depend on scripts will need work by
  hand.
- A person who relied on collection variables and an environment together
  has to copy a few variables into one environment. The summary and the
  README say so.
- Export to Postman's format is not part of this. The mapping is one-way
  for now.
- `lib/postman.js` is a parser for outside input and needs the same care as
  `lib/curl.js`: every new field it reads needs a test with the wrong type.
- The privileged bridge (`lib/host.js`) is unchanged, so this does not widen
  what the interface can ask the host to do.
