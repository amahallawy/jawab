# Arabic interface: design

Date: 2026-12-23
Status: approved by the owner on 2026-12-23

"Design call" marks a choice made while writing this, not one the owner made.

## Intent

Let someone use all of Jawab in Arabic, not only the first lesson. The owner
asked for one language choice for the whole app and the extension, so that
lessons follow it and nobody picks a language inside a lesson.

It also serves the students Jawab is promoted to: an Arabic lesson inside an
English window asks a beginner to match Arabic instructions to English
buttons.

## Goals

- A language menu, **English** or **العربية**, in the desktop app and in the
  extension's panel.
- In Arabic, all of Jawab's own words are Arabic except API terms.
- In Arabic, the whole layout runs right to left.
- Lessons use the interface language. The EN / عربي buttons are removed.
- Changing the language takes effect at once and keeps everything on screen:
  the request being written, the response, a request still being sent and
  the open lesson step.
- In English, nothing changes except the new menu and the lesson's removed
  language buttons.

## Non-goals

- Languages other than English and Arabic. The code should not make a third
  one hard, but nothing is built for it.
- Words that VS Code draws itself: command names, the Collections view in
  its sidebar, setting descriptions, its notifications. They stay in
  English.
- Windows' own open and save dialogs, which follow Windows.
- What the MCP server says to AI tools. It stays in English.
- Arabic README, Marketplace page, installer or website.
- Translating what people wrote (names, notes, values) or what servers sent.

## Anti-goals

- **Losing work.** Changing the language must never drop or alter a request,
  a response or an unsaved edit.
- **A safety question that is harder to read.** The questions about requests
  changed by an AI tool must mean the same in Arabic, and the address in
  them must read correctly.
- **Changed data.** The language never changes what is sent, saved, copied
  as cURL or exported.
- **Two languages mixed by accident.** An English sentence left in the Arabic
  interface is a bug, except where this document says so.

## Decided by the owner

- One language setting for the app and the extension, followed by lessons.
- API terms stay in English; everything else is Arabic.
- The layout is right to left (option A below).
- The definition of a request in the lesson reads "الطلب (request)".

## Approaches

### Layout

**A. Whole layout right to left (chosen by the owner on 2026-12-23).** The
sidebar is on the right and reading starts there, as Arabic readers expect.
Cost: every panel, menu and drag handle is mirrored and tested, and an
English video that says "on the left" no longer matches.

**B. Arabic words in today's layout.** Less work and the same positions as
in English guides, but Arabic sentences in a left-to-right window look
half translated.

### Changing the words

**1. Relabel in place (used).** Each piece of text on screen remembers which
entry in the text file it came from, and a language change rewrites it where
it is. Nothing is rebuilt, so focus, the response and a running send
survive. Cost: every place that writes text has to use the text file.

**2. Reload the page.** Simplest, but it loses the response, a running send
and the open lesson step, against the goals.

**3. Rebuild each panel.** Keeps the request but loses focus, scroll and
half-typed fields that are not yet in it.

This was a design call: the owner chose the layout, not this.

## Design

### Choosing the language

- A small menu in the top bar, with a language icon and the current
  language's own name: **English** or **العربية**. The names are never
  translated, so someone in the wrong language can find the way back.
  *(Design call: Jawab has no settings screen, and one choice does not
  justify building one.)*
- The same menu is the only control in both hosts. There is no VS Code
  setting, because two places could disagree. *(Design call.)*
- `workspace.json` gains `lang: "en" | "ar"`, written only once someone uses
  the menu. A detected language is never saved, so the first host opened
  does not decide for the other. *(Design call.)* The desktop app and the
  extension share that file on Windows, so a choice made in one is used by
  the other the next time it starts. A window that is already open does not
  change. With both open, the last one to save wins, as today.
- With no saved `lang`, each start uses Arabic when the system reports
  Arabic, otherwise English. VS Code may report its own language rather than
  the computer's, so a new user of the extension will usually start in
  English and use the menu. *(Design call.)*
- The lesson language that 0.8.0 saves (`learn.lang`) is ignored and no
  longer written: 0.8.0 fills it in even for people who never chose one, so
  it is not proof of a choice. *(Design call.)*
- An unknown value counts as no value.

### Words

One text file, `ui/text.js`, holds every word Jawab's interface shows, in
both languages, under the same keys. The lesson's own text stays in
`lib/lessons.js`. Both load in the page and in Node, so tests can read them.

- Interface code asks for a text by key, with values for the parts that
  change, such as a name or a count.
- Counts use the right Arabic form (طلب واحد، طلبان، 3 طلبات، 11 طلبًا)
  through the browser's own plural rules.
- Digits are 0 to 9 in both languages, matching status codes and the
  lesson. History keeps dates as `2026-12-23` in both languages and says
  اليوم and أمس for today and yesterday. *(Design call.)*
- Names, addresses and other values placed inside an Arabic sentence are
  isolated, so their punctuation stays in place and text written by other
  people or programs cannot reorder the sentence around it.

**API terms that stay in English:** Params, Headers, Body, Auth, Cookies,
Key, Value, Token, Bearer Token, Basic Auth, API Key, OAuth 2.0 and its
field names (Client ID, Client secret, Scope, Access token URL), JSON, XML,
HTML, GraphQL and its words (Query, Variables, Schema), form-data,
x-www-form-urlencoded, raw, URL, cURL, HTTP methods, status codes and their
names, JavaScript, MCP and Postman; the cookie columns Domain, Path, Expires,
HttpOnly and Secure; Query params, Client authentication; the short method
names DEL and OPT; and the units ms, KB and MB. Variables written as
`{{name}}` are never changed.

The list was completed from the interface, following the owner's rule. A
literal protocol name found while building may be added to it; an ordinary
word may not. *(Design call.)*

**Main Arabic words**, for the owner to correct:

| English | Arabic |
|---|---|
| Collections / collection | المجموعات / مجموعة |
| Folder | مجلد |
| History | السجل |
| Learn | تعلّم |
| Request / response | طلب / رد |
| Send / Cancel | إرسال / إلغاء |
| Save / Save as | حفظ / حفظ باسم |
| Import / Export | استيراد / تصدير |
| Environment | البيئة |
| Globals | المتغيرات العامة |
| Vars (tab) | المتغيرات |
| Settings (tab) | الإعدادات |
| Pretty / Raw / Preview (response) | منسّق / خام / معاينة |
| Feedback | ملاحظاتك |
| Username / Password | اسم المستخدم / كلمة المرور |
| Type / Text / File | النوع / نص / ملف |
| No Auth / none (body) | بدون Auth / بدون |
| ERR (History) | خطأ |

The tone is simple Standard Arabic, as in the lesson.

### Words that end up in someone's data

- **Names Jawab suggests** in the interface ("New collection", "My
  collection", "New environment", " copy") are written in the language in
  use at that moment. From then on they are the person's own names and are
  never translated. *(Design call.)*
- Names that `lib/` makes up during an import ("Untitled folder") stay in
  English.
- **The OAuth status** ("Token received ...") is saved inside the request,
  exported with it and compared to detect unsaved changes. It stays English
  in the file and is shown as English text. Translating the saved value
  would mark a saved request as edited. *(Design call.)*

### Messages that come from below the interface

`lib/` is shared with the MCP server and keeps returning English.

- **A failed send:** for the common causes (cancelled, timed out, address
  not found, connection refused, certificate problem) the interface shows an
  Arabic sentence chosen by the error's code, with the original English
  detail under it. Any other failure shows an Arabic heading and the English
  detail.
- **Notes from importing Postman or cURL**, and errors in a JSON path, a
  GraphQL schema, a file or an update: an Arabic heading, then the original
  English text. *(Design call: they are many, rare and technical. They can
  be translated later without changing the design.)*
- English shown this way is marked as English and runs left to right.
- History keeps storing the original English error, so the file does not
  depend on the language.

### Right to left

- The page carries the language and direction, and the styles use start and
  end instead of left and right, so one set of rules serves both.
- **Always left to right, in both languages:** the address box, keys and
  values, header names, body and response text, code, cURL text, variables,
  tokens, file paths and the method menu.
- For keys and values this means the text in each box. The columns
  themselves are mirrored with the rest, so Key is to the right of Value.
  *(Design call.)*
- **By their own content:** names people typed (collections, folders,
  requests, environments) and search boxes.
- Mirrored by hand, because styles alone do not do it: dragging the edge of
  the sidebar, where pop-up menus open, and the arrows on closed folders.
- Arabic letters join, so letter spacing is switched off in Arabic.
- Shortcuts do not change (Ctrl+B, Ctrl+S, Ctrl+Enter).

### Lessons

- The lesson and its card use the interface language.
- Lesson sentences take button and tab names from the text file, so an
  instruction cannot name a button that is not on screen. In Arabic, "press
  Send" becomes "اضغط زر «إرسال»".
- Any sentence that mentions a side is corrected for the mirrored layout.
- Ticks are kept. Changing the language in the middle of a step keeps the
  step open.

### Desktop menu

The window's own menu (Edit, View, Help) follows the language. The page
tells the desktop app through one new bridge call that accepts only `en` or
`ar`; in the extension it does nothing. `lib/host.js` changes, so the
security-auditor review applies.

## Tests

- Both languages have the same keys, the same changing parts and no empty
  text.
- A check over `ui/` and `index.html` fails when interface text is written
  outside the text file.
- The language rules: saved, from the system, unknown; a detected language is
  not saved; `learn.lang` is ignored.
- Changing the language does not mark a saved request as edited, including
  one with an OAuth status.
- Every lesson sentence names only buttons and tabs that exist in that
  language.
- The desktop smoke run is fixed to English, then switches to Arabic with a
  half-written request, a response on screen and a send in progress, and
  checks that all three survive. It then sends a request, saves it, answers
  the questions about replacing a request and about an AI tool's change,
  drags the sidebar and finishes the lesson, all in Arabic.
- In Arabic, no visible English remains except the allowed terms and text
  marked as English.
- `npm run test:vscode` runs in both languages, dark and light, with the
  contrast checks.
- The same request under the same names, sent, saved, exported and copied as
  cURL, gives identical results in both languages.
- By hand, with screenshots: every panel and dialog in Arabic, at 900x600
  and at the narrowest sidebar, and by keyboard only.

## Acceptance

- The owner has read and corrected the Arabic text.
- An Arabic reader can create, send and save a request, and finish the
  lesson, without needing an English word other than API terms.
- Someone who stays in English sees only the new menu and a lesson without
  language buttons.

## Delivery

After the student trial and release 0.8.0, as version **0.9.0**. Only `dev`
merges into `main`, so none of this is merged into `dev` before 0.8.0 has
reached `main`; otherwise it would be released with it. *(Design call.)*

One parent issue and three pull requests into `dev`, each with its own issue:

1. The text file, with all English text moved into it. Nothing visible
   changes.
2. Arabic text, the language menu, right to left and the desktop menu.
   Security-auditor and design reviews.
3. Lessons follow the language, README and changelog summary. Design review.

`dev` is released only when all three are in. Each pull request adds its own
changelog entry. The owner gets the Arabic text as a table during step 2, as
for the lesson. An AgDR records relabelling in place and the one text file.

The planned response checks (a Checks tab, week of 2026-12-28) touch the same
files. Whichever comes second uses the text file, and its new words are
written in both languages.

## Left to the builder

Key names, how an element remembers its text, the exact Arabic wording
within the table above, the menu's look within the existing styles, the
bridge call's name, and how the check for leftover English is written.
