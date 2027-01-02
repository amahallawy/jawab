# Changelog

All notable changes to Jawab are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.10.0] — 2027-01-02

### Added

- Import of OpenAPI 3.0 and 3.1 files in JSON, such as the one FastAPI serves
  at `/openapi.json`. The Import button makes a collection with a request for
  each operation, and an environment for the address and the credentials. It
  asks for the address when the file does not give one, and lists what to
  check and what was left out. It shows the whole host name of every address
  that gets requests or a client secret, and refuses a file that is too large
  or takes too much work to read. (#167, #174)

### Security

- The tools that build the installer and the VS Code extension use `tar` 8.2.2
  and `minimatch` 11.0.25, which fix the advisories that `npm audit` and
  Dependabot report. Neither package is part of the app or the extension. (#169)

## [0.9.3] — 2026-12-26

### Added

- The command **Jawab: Open First Lesson** in VS Code. (#162)

### Changed

- The way into the first lesson is on the first screen in English and in
  Arabic, and each link opens the lesson in its own language: in the empty
  Collections list, and as two buttons in the empty Jawab view in VS Code.
  The website, the READMEs and the Marketplace page say so. (#162)

## [0.9.2] — 2026-12-26

### Changed

- The website and the Marketplace page open with the first API lesson and the
  Arabic interface, with new screenshots. "Install in VS Code" is now the
  website's main button. (#157)

### Fixed

- Renaming a saved item: an untouched name box no longer puts the old name back
  when another program renamed the item meanwhile, and a rename whose row is no
  longer shown does not come back later. Keys used to choose a word in an input
  method (Chinese, Japanese and others) no longer end a rename, or save in or
  close the save dialog. (#155)
- The days in History are named groups for screen readers. (#155)

## [0.9.1] — 2026-12-25

### Security

- **Names, values and addresses that Jawab lists or puts in a sentence are shown
  without invisible direction controls, in English as in Arabic.** The MCP server
  also refuses a new variable name that holds invisible control characters, and
  leaves direction controls out of the other names it stores. (#142)
- The tools that build the installer and the extension use versions of `tar`,
  `minimatch` and `semver` without known advisories. The app and the extension
  do not contain the old ones. (#145)

### Fixed

- **Dialogs, saved requests and history can be used with the keyboard alone.**
  Tab stays out of the page behind an open dialog. In Collections and History,
  Tab reaches the list and then the row's button, the arrow keys, Home and End
  walk the rows, and Enter or Space opens one; Right and Left open and close a
  folder (the other way round in Arabic). The actions menu takes the arrow keys
  and Escape. The focus stays in place when a list is redrawn, and the question
  about unsaved changes takes it. (#143)
- A change made by another program while you type a new name no longer ends the
  rename, and no longer stops later changes from showing. (#143)
- Holding Enter down no longer confirms "Clear history" or a delete. (#143)
- **An AI tool that saves twice to the same new folder path no longer gets two
  folders** when the path holds invisible direction controls or a very long
  name. (#148)

## [0.9.0] — 2026-12-24

### Added

- **Jawab in Arabic, with a language menu in the top bar.** Choose English or
  العربية; the words change at once and your request and response stay as they
  are. In Arabic the layout runs right to left. The choice is saved, and on
  Windows the desktop app and the VS Code extension share it. If both are open
  when you choose, choose in both. Until you choose, Jawab starts in Arabic
  when your system, or VS Code for the extension, is in Arabic, and in English
  otherwise. In Arabic the interface and the desktop app's menu use Arabic
  words; API terms such as Headers, Body and JSON stay in English. (#127)

### Changed

- **The first lesson follows the language menu.** Its own EN / عربي buttons are
  gone, and a language chosen there before is not carried over. Its Arabic
  sentences name the buttons and tabs as they now appear on screen, such as
  «إرسال» for Send. Finished steps stay ticked, and changing the language in the
  middle of a step keeps the step open. (#128)

### Fixed

- **Exporting a collection with an Arabic name, or one in any other non-Latin
  script, suggests a file name with those letters.** They became `_` before.
  (#126)
- **A long server name no longer pushes buttons off the screen.** In a narrow
  window or VS Code panel, the question about a request changed by an AI tool
  keeps its buttons in view, and the whole address can be read. (#127)
- **The environments window fits a narrow window or VS Code panel.** Its
  boxes and buttons ran past the edge, and you had to scroll sideways to reach
  them. (#127)
- **Very long variable names no longer crowd the question about a request
  changed by an AI tool.** Names over 80 characters are shortened, at most five
  are listed, and the address and both buttons stay in view. (#127)
- **Names typed in Arabic read better in the English interface too.** In the
  lists of collections, requests and environments, and in the boxes where you
  type a name or search, they follow the direction of their own text. (#127)

## [0.8.0] — 2026-12-24

### Added

- **A Learn tab with a first lesson, for people new to APIs.** "Your first
  API" has five steps in the real request editor: send a request, filter with
  a parameter, read an error, send data and use a token. The lesson is in
  English or Arabic; the rest of Jawab's interface stays in English. The Arabic
  text gives the English word beside the terms request, parameter and token. It
  works with no internet, because its requests go to a practice server
  on your own computer. Only this computer can reach that server. It starts only
  when the lesson, or a request to `http://127.0.0.1:47615` sent from Jawab,
  needs it. Jawab asks before the lesson replaces a request you have not saved.
  (#115, #116)

### Fixed

- **Jawab is usable in a narrow VS Code tab.** With VS Code's side bar and Chat
  panel both open, the method and address boxes shrank to almost nothing, and
  some tabs and buttons ran off the edge. The address now keeps a line of its
  own, and the rest wraps. The sidebar gives way while the tab is narrow, then
  goes back to the width you chose. During a lesson, the boxes you type in, such
  as the token, stay in view too. (#116)
- **Enter in the address box sends the request.** Before, only Send and
  Ctrl+Enter did. (#116)
- **At its narrowest, the sidebar no longer cuts off the Import button.** The
  buttons above your collections now wrap to a second line. (#116)
- **Warnings and questions are readable in light VS Code themes.** The question
  Jawab asks before replacing a request, and the lesson's hints, are now in a
  darker colour there. (#116)

### Changed

- **Updates are tested on a `dev` branch before they reach `main`.** Pull
  requests now go to `dev`, where the same tests, lint and dependency audit
  run, and only `dev` can be merged into `main`. Nothing changes in the app or
  the extension. (#117, #119)

### Security

- Updated the `hono` library, which comes with the MCP server, to clear a
  low-severity security notice. The notice is about AWS Lambda, which Jawab
  does not use. (#130)

## [0.7.2] — 2026-12-17

### Changed

- **The VS Code extension's Marketplace listing is tagged "postman".** The
  extension imports Postman collections, environments and globals files, so
  people searching the Marketplace for Postman have a better chance of
  finding it. (#110)

## [0.7.1] — 2026-12-17

### Changed

- **The VS Code extension's Marketplace description mentions Postman.** The
  one-line description shown in Marketplace search results now says the
  extension imports from Postman. (#106)

### Fixed

- **The landing page no longer says Postman import is missing.** The English
  and Arabic pages, and the summary file for AI agents, said Jawab could only
  import cURL commands. They now say it imports Postman collections,
  environments and globals files, without their scripts and saved responses,
  as it has since 0.7.0. The VS Code extension's README lists it too. (#104)

## [0.7.0] — 2026-12-17

### Added

- **Import from Postman.** The Import button on the Collections tab now
  accepts Postman collections (v2.0 and v2.1), Postman environments and
  Postman globals files, as well as Jawab's own files. It works out which one
  it was given. A collection keeps its folders, requests, bodies, auth and
  variables. Its own variables become a new environment with the collection's
  name; that environment becomes the active one only if none is active. A
  globals file adds its variables to Globals and leaves existing ones as they
  were. After an import, a summary lists what was not imported, such as
  scripts, saved responses, unsupported auth types and binary bodies. It works
  in the desktop app and in the VS Code extension. (#96, #100)

### Security

- **The update library now uses a patched `semver`.** Advisory
  GHSA-rfgr-cjwv-66j6 (moderate) covers `semver` 7.0.0 to 7.8.5, which the
  desktop app's update library brought in. Jawab now pins 7.8.6 for it.
  The app only compares version numbers with it, which the advisory does
  not concern, so nothing changes in how updates behave. (#97)

## [0.6.0] — 2026-12-15

### Changed

- **Requests now say `User-Agent: Jawab/<version>` instead of `node`.** A
  `User-Agent` row of your own in the Headers tab replaces it, also an
  empty one. This applies to the desktop app, the VS Code extension and
  the MCP server. A server that treats clients differently by
  `User-Agent` may answer differently than before. (#45)
- **The Headers tab lists what every request carries.** Under "Sent with
  every request" it shows `User-Agent`, `Accept: */*`,
  `Accept-Language: *`, `Accept-Encoding` (`br, gzip, deflate` for an
  https address, `gzip, deflate` otherwise) and `Sec-Fetch-Mode: cors`.
  They were always sent but shown nowhere. A row of your own replaces any
  of them except `Sec-Fetch-Mode`, which the network layer always sets.
  Two cases are not shown: with a `Range` row the network layer sends
  `Accept-Encoding: identity`, and with a conditional row such as
  `If-None-Match` it adds `Cache-Control` and `Pragma: no-cache`. "Copy
  as cURL" still exports only the headers of the request itself, so cURL
  sends its own `User-Agent` and `Accept`. (#45)

### Fixed

- **A tool call above 10 MB no longer ends the MCP server.** The call is
  refused with an error ("Request too large: ... MB; the MCP server
  accepts at most 10 MB per message. Nothing was done.") and the server
  keeps running. 10 MB per message is the MCP SDK's own limit; it is now
  described in the MCP server's README. (#86)

- **An update check or download that gets no answer no longer blocks
  updates until a restart.** A check now gives up after 60 seconds, and
  a download after 2 minutes without any progress, with a message;
  "Check for updates" and "Try again" then work again. A download that
  finishes after all once its connection comes back is shown as ready
  to install (it installs when you close the app, as before). What is
  downloaded and installed, and how, is unchanged. (#85)

- **Live reload works again after the data folder is deleted, moved away
  (for example to the Recycle Bin) or renamed, and created again.**
  Changes another writer (the MCP server, another window) made were not
  shown until the app was restarted. The app and the VS Code extension
  now watch the folder again once it is back, and pick up whatever
  changed while it was gone. Also fixed: on Windows, while the folder
  was missing, the app kept one processor core busy. (#84)

- **A save now waits up to 6 seconds for a data file another program has
  open.** On Windows a data file cannot be replaced while any program has
  it open, and a save gave up after about 0.4 seconds. With other
  processes reading the file every 10 ms, 3 to 13 % of saves needed
  longer, the longest 4.9 seconds. A file kept open for longer still
  fails the save, now with a message that says another program has it
  open; a read-only file fails at once and says so. Both name the file
  and also reach MCP clients, which before saw only "Internal error".
  (#83)

- **Leftovers of a writer that was killed mid-save no longer make saves
  fail.** This applies to the desktop app, the VS Code extension and the
  MCP server, which share the data folder. (#82)
  - A lock left by a process that has exited is removed at once. Before,
    the next save waited 5 seconds and failed.
  - Two saves that both found a stale lock could both remove it, the
    second one removing the lock the first had just taken; both then
    saved at once and one change was lost. Only one save at a time now
    removes a stale lock, and only after checking it is still the same
    lock. A save that finishes removes its lock only while it is still
    its own.
  - A save waits until any other lock turns stale (10 seconds) before it
    gives up, so a stale lock no longer costs a failed save.
  - A lock that is a folder, or whose date is in the future, no longer
    blocks saves until it is removed by hand. An empty folder is removed;
    a folder with files in it is renamed to `<name>.json.lock.stale-<time>`
    with its files kept.
  - Temporary `*.tmp` files more than a minute old (or dated ahead) are
    removed when the app, the extension or the MCP server starts.

- **Four more inputs no longer take seconds to minutes.** Each took time
  growing with the square of its size; now each takes well under a tenth
  of a second at the sizes measured in the issue. Results for ordinary input are
  unchanged. (#58)
  - Import cURL (also the MCP server's import tool): a `-F "f=@path"`
    value with many `;type=` before a line break took 33 seconds at
    80,000.
  - Import cURL: an `Authorization: Bearer` header with a long run of
    spaces followed by line breaks.
  - MCP server masking: an `Authorization` value of that shape.
  - A request with tens of thousands of different `{{variables}}` took
    seconds to check for missing variables on Send and in the MCP
    server.

- **Six small robustness fixes from the 0.5.0 test pass.** None of them
  lost data in normal use; most needed a hand-edited file or a second
  writer. (#49)
  - A collection, folder or request whose id is a word such as
    `constructor` or `__proto__` is no longer dropped when collections
    load.
  - A row in `environments.json` that is not an object, for example
    `null`, is left out on load. Before, Manage environments could fail
    to open, and the MCP server's `set_variable` failed.
  - The MCP server's `list_history` no longer fails on an entry whose
    time is not a valid date; that entry's time is shown as `null`.
  - GraphQL schema fields, arguments and enum values without a name are
    left out of the schema browser; they were listed as "undefined".
  - Two writers in one process can no longer pick the same temporary
    file while saving.
  - The bridge between the interface and the app refuses a document
    that would not be saved as a JSON object or list, and a request id
    that is still in use, which would have left the first request with
    no way to cancel it.
- **The MCP server reads, exports and saves a large body with many
  secret values without stalling.** Hiding the values under a
  secret-named key (`token`, `password` and the like) in a JSON body
  took time that grew with the square of the body: about 20 seconds for
  half a megabyte with tens of thousands of such values, and over a
  minute for `get_request` on a 1 MB body. The server answered nothing
  else meanwhile. Hiding them in the same half megabyte now takes about
  a tenth of a second, and putting them back on a save about a quarter
  of a second. What is hidden and what is shown has not changed. Sending
  such a request through the MCP server, or exporting it as cURL there,
  is still slow: that is a separate step and is not fixed here. (#48)
- **Folders can no longer be nested deeper than the app keeps.** A
  collection holds up to 39 levels of folders; anything deeper was
  dropped without a word the next time collections loaded, and an export
  of such a collection could not be imported again. Moving a folder by
  drag and drop had no such check, so a request moved too deep was gone
  after a restart. A move, a new folder or a save that would go deeper
  is now refused with a message, and nothing changes. The MCP server's
  `move_item`, `create_folder`, `save_request` and `import_curl` refuse
  the same way, and a folder path that would be too deep creates no
  folders at all. (#47)
- **A URL with `user:password@` in front of the host can be sent.** The
  app now sends the name and password as Basic auth, as curl does, and
  leaves them out of the address. Before, Send failed, and the error
  repeated the whole URL, password included, in the response pane and in
  history. The Headers tab shows the resulting `Authorization` header,
  and "Copy as cURL" exports it. An `Authorization` row of your own, or
  an Auth tab setting that sends that header, is used instead. Importing
  a cURL command with a name and a password in the URL moves them to the
  Auth tab; a name alone (often a token) stays in the URL and is sent
  the same way. A URL with nothing between the `@` and the path is still
  refused as not valid. A redirect to an address with a name or password
  in it is not followed, and the message does not repeat them. The MCP
  server still refuses these URLs when it sends or saves a request. (#46)
- **Text in Latin-1 or Windows-1252 is shown as text, not as base64.** A
  response with a text type (`text/html`, `text/plain`, JSON, XML and the
  like) that names no charset and is not valid UTF-8, for example `café`
  sent as Latin-1, was treated as binary: the body appeared as base64 and
  could not be read, copied or searched. Such a body is now decoded as
  Windows-1252. This is a guess: text in another old encoding shows the
  wrong letters, and the app does not say when it guessed. Saving such a
  response writes the shown text as UTF-8, not the original bytes.
  Nothing else changes: valid UTF-8 and a body that fits its named
  charset are decoded as before, and a body that does not fit the charset
  the server named, has NUL bytes, starts with a UTF-16 byte order mark
  or has a non-text type is still shown as binary. Over MCP, a secret
  with non-ASCII characters is now also masked when a response decoded as
  Latin-1 or Windows-1252 echoes it. (#44)
- **Headers the app cannot send as written are refused with a clear
  message, before anything is sent.** A `Host` header that names another
  host than the URL used to be replaced by the URL's host without a word;
  it is now refused, and the message names the host that would be sent.
  `Keep-Alive`, `Expect`, `Upgrade` and `Transfer-Encoding` failed with
  texts such as "fetch failed: invalid keep-alive header"; the message now
  names the header and says it cannot be set. `Connection` is accepted as
  `close` or `keep-alive` only, and once. A `Content-Length` that does not
  match the body is refused with both numbers; one that was too small used
  to send a request the server waited on until the timeout. With a
  multipart body any `Content-Length` is refused, because that length is
  only known when the body is sent. A header value with a character
  outside Latin-1 (Arabic, emoji) or with a control character is reported
  as that, instead of a message about line breaks or a bare "fetch
  failed". The result of such a request no longer says it was sent, and
  the MCP server does not record it; the app's history still lists it as a
  failed request. These headers still cannot be sent: to send the request,
  remove the header. (#43)

## [0.5.3] — 2026-12-15

### Fixed

- **History keeps saving when it holds a lot of non-ASCII text.** The
  history is trimmed to 15 MB, but that was counted in characters, while
  the file limit of 20 MB is in bytes. Arabic, Chinese or emoji text takes
  two to four bytes a character, so about 300 large requests in such text
  passed the first check and failed the second: every save failed with
  "Document too large" and no new history was written. The history is
  now trimmed by its size in bytes, so the oldest entries are dropped and
  saving carries on. A history that was already stuck saves again the
  next time it changes after updating; requests sent while it was stuck
  were never written and do not come back. (#42)
- **A data file that another program is still saving is no longer treated
  as corrupt.** When a tool or an editor wrote `collections.json`,
  `environments.json` or `history.json` and Jawab read it half-way, the
  file was renamed to `.corrupt-...`, the app showed an empty list, and
  the next save replaced the real file with that empty list. Jawab now
  reads such a file again until its writer has finished. A file is moved
  aside only when it has not changed for a second and still cannot be
  read, and only on the first read after the app (or the Jawab panel in
  VS Code) opens. After that, a file that cannot be read is left where it
  is: the app says so and does not save over it. The Collections view in
  VS Code never moves the file. The MCP server waits in the same way, and
  still moves aside a file that has settled and cannot be read. One case
  remains: a program that pauses for more than a second in the middle of
  writing a file, just as Jawab opens, can still be taken for finished.
  The file is then moved aside, and the complete data ends up in the
  `.corrupt-...` file. (#41)
- **Files saved as "UTF-8 with BOM" are read normally.** Some editors put
  an invisible byte order mark at the start of a file. With it, importing
  a collection failed with "is not valid JSON". A data file
  (`collections.json`, `environments.json`, `history.json`,
  `workspace.json`) edited that way was renamed to `.corrupt-...` on the
  next start, and the app carried on as if it were empty. The "check for
  updates automatically" setting read as on when it was off, and the MCP
  tools that need the config (sending requests, saving, importing) failed
  with a config error. The mark is now ignored in all four places. (#40)
- **Copy as cURL now exports form fields whose names need encoding
  correctly.** For an x-www-form-urlencoded body, a field named `k=1` with
  the value `z` was exported in a way that cURL sends as the field `k` with
  the value `1=z`, and a name containing `&`, a space or non-ASCII
  characters went out unencoded. Such fields are now exported already
  encoded (`--data-raw 'k%3D1=z'`), exactly as Jawab sends them. Fields
  with ordinary names keep the readable `--data-urlencode 'name=value'`
  form. (#39)
- **Large numbers are no longer changed in GraphQL variables or in
  extracted values.** A 64-bit id such as `12345678901234567890` in the
  GraphQL variables was sent as `12345678901234567000`, and a Vars row
  reading `$.big` from a response stored the same rounded number, so a
  chained request used the wrong id. Numbers that JavaScript cannot hold
  exactly (integers above 2^53, long decimals, values such as `1e400`) are
  now sent and stored with the digits they were written with. This also
  applies to a GraphQL body imported from cURL. Over MCP, pass GraphQL
  variables as JSON text to keep such numbers; variables passed as an
  object have already been rounded before Jawab receives them. (#38)
- **The request timeout accepts only values the app can use, and says so
  otherwise.** In Settings, `1e3` was stored as 1 ms, and clearing the field
  or typing a negative number silently turned the timeout off. A number
  above one hour was stored and every Send then failed with "Invalid
  request: timeoutMs". Now a number in any notation is rounded to whole
  milliseconds, an unusable entry leaves the timeout as it was with a note
  under the field, and a value above 3,600,000 ms (one hour) is set to that
  limit with a note. Importing `curl -m` with more than 3600 seconds is
  limited the same way and noted. A saved request with a bad timeout is
  repaired when it is opened. (#37)
- **Importing a cURL command no longer mistakes an option's value for the
  URL, or the URL for an option's value.** `curl --tlsv1.3 https://...`
  failed with "No URL found", because `--tlsv1.3` was wrongly listed as
  taking a value. `curl --max-filesize 1000 https://...` imported with the
  URL `1000`. Jawab now knows about 80 more cURL options that take a value.
  For an option it does not know, a word right after it is no longer taken
  as the URL when another candidate exists; the import then notes, for
  example, `Ignored "1000" after the unknown option --some-option`. (#36)

## [0.5.2] — 2026-12-14

### Added

- **A landing page**, in English and Arabic, published to GitHub Pages at
  <https://amahallawy.github.io/jawab/>. It explains the three forms of
  Jawab, shows the announcement film and links to the Windows installer and
  the VS Code extension. It also compares Jawab with Postman, with
  each fact dated and sourced, and answers common questions. It lives in
  `site/` and is not part of the
  installer or the extension (AgDR-0009). (#55)

### Changed

- The README, the extension's Marketplace page and its "Homepage" link now
  point to the landing page, <https://amahallawy.github.io/jawab/>. (#60)

### Fixed

- **Importing a cURL command with a method Jawab cannot send now says so.**
  `curl -X PROPFIND ...` (or TRACE, PURGE and so on) was imported as a GET
  request with the plain message "cURL imported". The request is still
  imported as GET, but the message now reads "Method PROPFIND is not
  supported; imported as GET", in the app and in the MCP `import_curl`
  result. (#35)
- **Importing a cURL command no longer deletes `^` from a bash command.** A
  `^` next to a quote inside a quoted value, such as the body
  `'{"re":"^abc$","b":"x^"}'`, made Jawab read the whole command as Windows
  cmd style and strip every `^`, so the body arrived as
  `{"re":"abc$","b":"x"}` with no warning. Jawab now reads the command
  with bash's quoting rules first: a `^` inside a bash quote is kept as
  text, and only a `^` outside one marks the command as cmd style.
  Commands copied for cmd import as before. (#34)
- **A small response can no longer freeze the window in the Pretty view.** JSON
  nested thousands of levels deep (12 KB was enough) took seconds to format
  and, a little deeper, could not be formatted at all. JSON with many `{` and
  no `}}`, or with a string that never closes, and XML or HTML with many
  unclosed `<!--`, `<![CDATA[` or `<` or with very long runs of spaces, took
  from seconds to minutes. Formatting and colouring now take time in
  proportion to the body. A body that would grow past 8 million characters
  once indented (or four times its own size, when that is more) is shown as
  received, with a note for JSON, and Beautify says the same instead of
  "Not valid JSON". (#30)
- The Pretty view keeps a `<` that starts no tag (as in `a < b` at the end
  of a body) instead of dropping it. (#30)
- **A body on a GET or HEAD request is no longer dropped without a word.**
  Such a body was never sent (the network layer refuses one on these
  methods), but nothing said so, "Copy as cURL" exported it anyway, and a
  `Content-Type` for it was still sent. Now the Body tab says the body will
  not be sent, the copied command matches the request that goes out, no
  `Content-Type` is added, and variables in that body are not reported as
  unresolved. The MCP server's `send_request` and `run_saved_request` add a
  warning to their result. (#32)
- A request to a port the network layer refuses (a fixed list that browsers
  block too, such as 6000, 6666 and 10080) now says so: "Port 6000 cannot be
  used ... No request was made", with the code `BAD_PORT`. It used to fail
  with "fetch failed: bad port" and was counted as sent. Such ports still
  cannot be reached; run the service on another port to test it. (#33)
- Typing `{{` followed by a long run of spaces, with no closing `}}`, no
  longer freezes the editor. 2,000 spaces in the URL field took more than six
  seconds per keystroke; the same text in a header or body froze it for
  seconds per keystroke and again on Send. (#31)

## [0.5.1] — 2026-12-14

### Security

- **Redirects to another site no longer carry your credential headers in the
  desktop app and the VS Code extension.** Jawab now follows redirects itself,
  one request per hop, the way the MCP server already did. When a hop leads to
  a different origin, `Authorization`, `Cookie`, any header with a
  name Jawab recognises as secret (`X-Api-Key`, `X-Auth-Token`, ...) and the
  header set in the Auth tab, whatever its name, stay behind. Before, only
  `Authorization`, `Cookie` and `Proxy-Authorization` did. A header typed in
  the Headers tab under a name that does not look secret is still sent on.
  Redirects on the same origin are unchanged. The MCP server already dropped
  secret-named headers and now drops the Auth tab's header too. A redirect to
  an address that is not http or https is refused with a message, and at most
  20 redirects are followed. (#50)

### Fixed

- **The app no longer fails to start after it stored data it cannot read.** Two
  things could leave the window empty on every start, with Send doing nothing,
  until `workspace.json` was edited by hand: a GraphQL server answering
  "Fetch schema" with a query type named like a built-in object member (for
  example `toString`) that is not among its types, and an imported collection
  file whose request has rows that are not objects or an unknown auth type or
  body mode. Such a schema is now refused with a message, and such a request
  is repaired when it is read (bad rows are dropped, an unknown auth type or
  body mode becomes "none"). An install that is already stuck starts again:
  the stored schema is dropped and the draft is repaired. (#28)
- "Fetch schema" no longer stays on "Fetching schema…" with its button
  disabled when a server's schema has `null` entries in its lists; those
  entries are skipped. (#28)
- MCP: `graphql_fetch_schema` asked for a type named `constructor` or
  `toString` now answers that the schema has no such type, not "Internal
  error". (#28)

## [0.5.0] — 2026-12-13

### Added

- **In-app updates for the desktop app.** The installed app looks for a newer
  release on GitHub shortly after it starts and shows "Version X is available"
  under the top bar. **Update** downloads it and **Restart now** installs it;
  nothing is downloaded or installed before you click. **Help > Check for
  Updates** looks on demand, and **Help > Check for Updates Automatically**
  switches the startup check off. The download is checked against the hash
  published with the release, not against a code signature (the installer is
  still unsigned). Versions up to 0.4.1 have no updater, so install this
  release by hand one last time. See AgDR-0008.
- The version you are running is shown beside the Jawab name in the top bar,
  in the desktop app and the VS Code tab, and in the desktop app's Help menu.

### Changed

- Privacy: the installed desktop app now contacts GitHub to ask whether a
  newer release exists. It sends nothing about you or your requests. Running
  from source and the VS Code extension make no such check.
- Each GitHub release also carries `latest.yml` and the installer's
  `.blockmap`, which the updater reads. Do not delete them from a release.

## [0.4.1] — 2026-12-13

### Fixed

- A fresh install of the desktop app now goes into
  `%LOCALAPPDATA%\Programs\jawab` instead of `Programs\api-tester`: the
  installer names the folder after the npm package, which is now called
  `jawab`. An update over an existing install stays in its current folder; to
  move it, uninstall Jawab first and install again. Saved data is unaffected
  and stays in `%APPDATA%\api-tester\data`.

## [0.4.0] — 2026-12-12

### Added

- The VS Code extension is ready for the Visual Studio Marketplace: its listing
  has categories, keywords, a banner colour, a screenshot and links for issues.
  The release workflow publishes each release's `.vsix` there with GitHub's
  trusted publishing (no stored token), starting with this version; see
  `docs/marketplace.md`.

## [0.3.1] — 2026-12-11

### Added

- A **Feedback** button in the top bar (desktop app and VS Code tab), **Help >
  Send Feedback** in the desktop app's menu and a **Jawab: Send Feedback**
  command in VS Code. Each opens Jawab's new-issue page on GitHub in your
  browser. Jawab itself sends nothing: there is no telemetry.

### Changed

- The project's source is now public at `github.com/amahallawy/jawab`; the
  README no longer describes it as private.

## [0.3.0] — 2026-12-11

### Added

- VS Code extension: a Jawab icon in the activity bar with a Collections
  view. It lists collections, folders and requests, opens a request in the
  Jawab tab when clicked, and refreshes when the data changes.
- VS Code extension: it can offer Jawab's MCP server to VS Code's chat agent
  without a hand-written MCP config. Off by default; turn on the
  `jawab.mcp.enabled` setting. The allow-list, secret masking and upload
  rules are the same as for any other MCP client, and **Jawab: Open MCP
  Allow-List** opens the file that holds the allow-list.

### Changed

- VS Code extension: the Jawab tab takes its colours and fonts from the
  active VS Code theme, light or dark, instead of always using the app's
  dark colours.
- Jawab is now open source under the MIT licence. The licence text ships in
  the installer and in the extension.
- The extension needs VS Code 1.101 or newer, and its download grew from
  about 125 KB to about 5 MB because it now carries the MCP server.

## [0.2.0] — 2026-12-11

### Added

- VS Code extension (`jawab-<version>.vsix`): the **Jawab: Open** command opens
  the same interface in an editor tab. It uses the same data folder as the
  desktop app, so collections, environments and history are shared, and file
  pickers go through VS Code. It does not register the MCP server yet.

### Changed

- The request validation, data-file rules and file dialogs moved out of the
  desktop app's main process into a shared module that the extension also
  runs. No change in behaviour.
- The MCP server reports the app's version instead of a separate copy of it.
- Small code cleanups from adopting ESLint (regex escapes with no effect,
  unused values). No change in behaviour.

## [0.1.0] — 2026-12-10

First release.

### Added

- Desktop app for sending HTTP and GraphQL requests: headers, query
  parameters, auth (Basic, Bearer, API key, OAuth2) and raw, urlencoded and
  form-data bodies.
- Collections, environments and `{{variable}}` chaining, with response
  extraction into variables, history and cookies.
- cURL import and export, and GraphQL schema fetch.
- MCP server so an AI agent can send requests and manage collections through
  the app's own data, behind a host allow-list and secret masking.
- The Jawab (جواب) name, logo and app icon.
- Windows installer (`Jawab-Setup-0.1.0.exe`): installs per user without
  admin rights, with Start menu and desktop shortcuts and an uninstaller.

### Notes

- The installer is not code-signed, so Windows SmartScreen warns on first run.
- Saved data stays in `%APPDATA%\api-tester\data`, the same folder the app
  used when run from source.
