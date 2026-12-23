# Learn tab: design

Date: 2026-12-23
Status: approved by the owner on 2026-12-23

"Design call" marks a choice made while writing this, not one the owner made.

## Intent

Give a student who has never called an API a first success within a few
minutes, inside the tool they will keep using. The lesson is also the base
for promoting Jawab to students: the workshop, the videos and the outreach
to instructors all reuse it.

Today a new user sees an empty Collections tab and an empty URL box. Nothing
in the app says what to do first.

## Goals

- A third sidebar tab, **Learn**, with one lesson, "Your first API", in five
  steps.
- The student works in the real request editor and reads the real response
  pane.
- Lesson text in English and Arabic, right to left in Arabic.
- Works with no internet connection, so a classroom network cannot break it.
- Same behaviour in the desktop app and the VS Code extension.

## Non-goals

- More lessons. Weather data, "test your own project" and open data come
  after a few students have been watched using this one. The tab does not
  list them as "coming soon".
- A "Save to my collections" button in the lesson, and an option to hide the
  tab. Both are left for later; the normal Save button works on practice
  requests.
- Response checks (a Checks tab beside Vars). Planned separately for the week
  of 2026-12-28, after this is merged, because both touch the interface.
- Translating the rest of Jawab.
- Accounts, scores, certificates, or reporting progress to an instructor.
- Lessons loaded from a file or the internet.
- The "For students" web page, the videos and the Marketplace changes.

## Anti-goals

- **Losing someone's work.** Starting a lesson must never silently replace a
  request the person was writing.
- **A fake that teaches something untrue.** Status codes, headers and
  timings come from a real HTTP exchange.
- **Getting in the way of experienced users.** The tab never opens itself.
- **A new way into the PC.** The practice server must give nothing useful to
  a web page or another program.

## Constraints

- Shared logic goes in `lib/`, free of Electron, VS Code and DOM calls.
  Anything privileged goes through `lib/host.js`, so both hosts get it.
- `lib/host.js` changes, so the security-auditor review applies.
- No new dependency and no build step.
- No usage data is collected, so success is measured by watching people.

## Approaches

**A. Practice server inside Jawab (recommended).** A small HTTP server on
the PC's own loopback address, started when a lesson starts. Requests are
real, it works offline, and a student can call the same address from their
own Python or Node.js program. Cost: a listening port to secure, and one new
bridge call.

**B. Answers made up inside the app.** Recognise a reserved address and
return a canned response. No port and less code, but nothing is really sent.
Copy as cURL would give a command that fails, and the lesson could not lead
on to the student's own code.

**C. A public practice API.** Almost no code. It needs internet, may be
blocked or slow in class, and breaks when its owner changes it.

The owner picked A by approving this spec on 2026-12-23.

## Design

### The tab

    Collections   History   Learn
    ---------------------------------
    Your first API        [EN | عربي]
    2 of 5 done
    [x] 1  Send your first request
    [x] 2  Filter with a parameter
    [>] 3  Read an error
    [ ] 4  Send data
    [ ] 5  Use a token

    Start again

- `ui/sidebar.js` gets a third tab. The shared search box is hidden while
  Learn is selected.
- The empty Collections message gains a link: "New to APIs? Start the first
  lesson." It opens the Learn tab.
- Before the first step there is a **Start lesson** button. "Start again"
  clears the ticks only; it does not touch history or collections.
- Steps can be opened in any order. *(Design call.)*
- The mockup notes suggested letting people hide the tab. That is left out:
  Jawab has no settings screen to bring it back from, and a third tab that
  never opens itself costs little. *(Design call.)*

### The lesson card

A card sits between the editor bar and the request line while a lesson step
is in the editor:

    Step 3 of 5: Read an error                          [x]
    Ask for a book that does not exist. Change the end of
    the address to /books/99 and press Send.
    [Do it for me]

After the right response, the instruction is replaced by "Correct.", the
explanation and a **Next step** button. The last step, and any step whose
send completes the fifth tick, says the lesson is finished instead. After
any other response, the instruction stays and a hint appears under it.
**Do it for me** says that the edit was made and to press Send. Closing the
card leaves the request in the editor.

Opening a step empties the response pane (a request still on its way is not
cancelled: it goes to History and can tick its step, but its answer is not
shown) and moves focus to the card, so that a screen reader reads it. **Do
it for me** does neither. The open step's row in the Learn tab is
highlighted and marked as the current step. *(Changed during the build on
2026-12-23.)*

The card's text is set with `textContent`, and carries `lang` and `dir`.
Addresses, methods and code inside Arabic text are isolated left to right.
Result messages are announced to screen readers.

### The steps

In the mockup every step was already filled in and the student only pressed
Send. Here steps 2 to 5 each ask for one small edit, because pressing the
same button five times teaches little. **Do it for me** makes the edit for
anyone stuck; it does not press Send. *(Design call.)*

| Step | Starts with | The student | Done when |
|---|---|---|---|
| 1 Send your first request | `GET /books` | presses Send | 200 from `GET /books` |
| 2 Filter with a parameter | `GET /books` | adds `author` = `Taha` in Params | 200 from `GET /books` with a non-empty `author` |
| 3 Read an error | `GET /books/1` | changes `1` to `99` | 404 from `GET /books/<number>` |
| 4 Send data | `GET /books`, with a JSON body ready | changes GET to POST | 201 from `POST /books` |
| 5 Use a token | `GET /me`, no auth | sends it, sees 401, then sets Bearer token `practice-token` in Auth | 200 from `GET /me` |

Step 1 has nothing to edit, so it has no **Do it for me** button.

What each explanation says:

1. 200 means it worked; the reply is a list written in JSON.
2. The part after `?` asks the server to narrow the answer.
3. 404 means the server has nothing at that address. The error is useful.
4. POST sends new data; 201 means something was created.
5. 401 means the server does not know who you are; the token tells it.

Each step also has one hint for a wrong result and one shared hint for "the
request went somewhere else". Step 5's hint for 401 says it is the expected
first result.

### Protecting the current request

`Editor.guarded` asks before replacing a **saved** request with unsaved
edits, but replaces an unsaved draft without asking. Entering the lesson
uses a stricter check: when the editor holds unsaved edits, or an unsaved
request that is not blank (an address, headers, a body, auth or anything
else set), it shows the same inline prompt with **Replace** and **Cancel**.
An untouched saved request needs no prompt.

Moving between steps asks when the editor's address is no longer on the
practice server, or a saved request has unsaved edits *(changed during the
build on 2026-12-23)*. If the person opened something else in between, the
next step click counts as entering again, so it asks.

A step's request is loaded as an unsaved request (`Editor.load(model, null)`).
Loading a saved request, a history entry or a cURL command closes the card.

### Lesson content: `lib/lessons.js`

UMD-lite, like the other shared modules. It holds the lesson as data (ids,
starting request, solution, and text in `en` and `ar`) and one pure function
that takes a step, the request as sent, the response and the practice
origin, and returns `done`, `hint` or `elsewhere`. The check looks at
method, address and status, never at the response text.

`ui/app.js` passes each finished send to the Learn module, which ignores it
unless a lesson step is active.

### Practice server: `lib/practice.js`

Node's `http` module, no Electron or VS Code. Data lives in memory only.

| Request | Answer |
|---|---|
| `GET /books` | 200, a short list of books |
| `GET /books?author=x` | 200, books whose author contains `x`, ignoring case |
| `GET /books/:id` | 200, or 404 `{"error": "Book 99 does not exist"}` |
| `POST /books` with a JSON `title` | 201 and the new book; 400 with a plain message if the JSON or title is wrong |
| `GET /me` | 200 with a bearer `practice-token`, otherwise 401 |
| a known path with another method | 405 |
| anything else | 404 |

The list has three to five books, exactly one by an author containing
"Taha". Added books show up in later lists and are gone when the server
stops; at most 50 are kept. Their ids start at 101, so `/books/99` stays
missing.

**When it runs.** Never at startup. It starts when a lesson step is entered,
and stops when the host is disposed (the app closes, or the Jawab tab closes
in VS Code).

**Port.** It tries `47615` first, so a saved practice request keeps working,
and takes any free port if that is busy (for example, the desktop app and VS
Code open together). The port is busy when something accepts a connection to
it (no answer within 300 ms counts as free), because Windows lets the bind
succeed over a listener on `0.0.0.0` or `[::]`. The lesson uses whichever
port it got. Sending any request to `http://127.0.0.1:47615` from the
interface also starts the server first, so a practice request reopened from
history or a collection does not fail with "connection refused". That start
uses port 47615 only: if it is busy, nothing is started and the send goes to
whatever is there. *(Design call.)* Known limit: a request saved while on
another port will not work later. That is accepted for the first version.

**Security.**

- Listens on `127.0.0.1` only.
- Refuses a `Host` other than `127.0.0.1` or `localhost` with its own port,
  which stops a web page reaching it through a renamed address.
- Refuses any request carrying an `Origin` header, or a `sec-fetch-site`
  header other than `none`, and sends no CORS headers. Every reply it writes
  carries `x-content-type-options: nosniff`.
- Accepts a POST only as `application/json`, at most 10 KB.
- Has short timeouts, a small connection limit and at most 100 requests per
  connection.
- Reads and writes no files, runs nothing, and never repeats request headers
  back. The token is a published practice value, not a secret.
- The MCP server gains no tool to start it. If it is already running, an
  agent can reach it because `127.0.0.1` is on the default allow-list; there
  is only practice data to see.

### Bridge

One new call, `practiceStart`, added to `API` and `NO_INPUT` in
`lib/host.js`, to `preload.js` and `main.js`, and to `vscode/bridge.js`. It
takes nothing and returns `{ origin }`. Calling it again returns the same
origin. If the server cannot start, the card says so and offers **Try
again**; the rest of Jawab is unaffected.

### What is remembered

`workspace.json` gains `learn: { lang, done: { "first-api": [step ids] } }`.
Both hosts already share that file, so progress carries over between them.
With both open at once the last one to save wins, as for the rest of that
file. Unknown or malformed values are dropped on load. An older Jawab
version will drop the field, which costs only the ticks.

Which step is open is not remembered: after a restart the request is still
in the editor, but the card is closed until the student picks a step.

The first language is Arabic when the system language is Arabic, otherwise
English. *(Design call.)*

Practice requests appear in History like any other: seeing them there is
part of learning the tool. *(Design call.)*

### Arabic

Simple Standard Arabic, as in the mockup, because students outside Egypt are
part of the audience. The landing page uses Egyptian Arabic, so the two will
differ. Names of buttons that exist only in English (Send, Params, Auth)
stay in English inside the Arabic text. **The owner reviews the Arabic text
before release.** *(Design call.)*

## Tests

- `test/practice.test.js`: every row of the server table; the refused
  `Host`, `Origin`, content type and oversized body; a busy port falls back;
  closing frees the port.
- `test/lessons.test.js`: both languages complete for every step; the check
  function, including wrong method, wrong status and another address.
- An end-to-end test through `createHost`: for each step, send the solution
  to the real practice server and expect `done`; send steps 2 to 5 unchanged
  and expect not `done`.
- `test/host.test.js`: `practiceStart` ignores input, is repeatable, and the
  server stops on dispose.
- The desktop smoke run and `npm run test:vscode`: open Learn, finish step 1,
  see the tick; confirm the prompt protects an unsaved draft.
- By hand: Arabic layout, keyboard use, light and dark VS Code themes, and
  the three tabs at the narrowest sidebar (200 px).

## Acceptance

- With the network off, a new user can finish all five steps in either
  language, in both hosts.
- An unsaved draft survives pressing Cancel on the prompt.
- Someone who never opens a lesson or a practice request has no practice
  server running.
- Before release, five students try it without help, and where they get
  stuck is written down. Target: four of the five finish.

## Delivery

Two pull requests, each with its own issue, both under one parent issue:

1. `lib/practice.js`, `lib/lessons.js`, the bridge call and their tests.
   Nothing visible changes. Security-auditor review.
2. The tab, card, empty-state link, README and changelog. Design review.

An AgDR (`AgDR-0012-practice-server.md`) records approach A and the port
rule. It ships as a minor release, 0.8.0. `.company/status.yaml` was last
updated on 2026-12-13; it needs a refresh and a new goal, because opening a
pull request is blocked once it is more than 14 days old.

**Timing** (from the weekly-updates planning session): aim to release in the
week of 2026-12-23. If it is not solid by the weekend it moves to the next
week; quality is not cut to make the date. The five-student trial under
Acceptance is the step most likely to decide this.

## Left to the builder

Exact wording in both languages within the meanings above, book titles,
styling with the app's existing colours, module names inside `ui/`, and the
exact timeouts and connection limit.
