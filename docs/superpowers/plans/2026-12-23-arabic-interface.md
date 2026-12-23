# Arabic interface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let someone use all of Jawab in Arabic, right to left, with one language menu that the lessons follow.

**Architecture:** Every interface text moves to one file, `ui/text.js`, under a key. Interface code passes a small message object (`T(key, values)`) where it used to pass a string; `h()`, `toast()` and `setText()` write it and remember it on the element. Changing the language rewrites those elements where they are, so nothing is rebuilt.

**Tech Stack:** Plain JavaScript, Node 24 `node:test`, Electron, VS Code webview. No new dependency, no build step.

**Spec:** `docs/superpowers/specs/2026-12-23-arabic-interface-design.md`

**Status:** approved by the owner on 2026-12-23, to be built with subagents.

**Issues:** parent amahallawy/jawab#125; Part 1 amahallawy/jawab#126; Part 2 amahallawy/jawab#127; Part 3 amahallawy/jawab#128.

## Global Constraints

- **Start condition:** release 0.8.0 has reached `main`. Nothing here is merged into `dev` before that.
- Branch from `origin/dev`; PRs use `--base dev`. One issue per PR. "Refs #N", never "Closes". Both merge markers per PR.
- In English nothing changes except the new menu and, in Part 3, the lesson's removed language buttons. Every English text stays character for character the same.
- API terms stay in English; everything else is Arabic. The list is in the spec under "Words".
- The language never changes what is sent, saved, copied as cURL or exported.
- `lib/` keeps returning English and stays free of DOM, Electron and VS Code calls.
- Text goes in with `textContent` and DOM nodes, never `innerHTML`. No new dependency.
- Digits 0 to 9 in both languages; History dates stay `YYYY-MM-DD`.
- Stage named files only. Never commit `.claude/` or `docs/brand/`. `eslint.config.mjs` is protected: do not edit it.
- Never read `%APPDATA%\api-tester`. Tests use their own data folders.

## Review Focus

1. A person switches language while a delete button says "Click again to confirm" or a send is running: the state stays, only the words change, and the later reset uses the new language. (Task 9)
2. A collection, folder or variable whose name mixes Arabic, Latin and punctuation, inside an Arabic sentence: the sentence keeps its order and the name reads correctly. (Tasks 1 and 9)
3. A collection with an Arabic name is exported: the suggested file name keeps the Arabic letters. Today every run of them becomes `_`. (Task 3)
4. `workspace.json` holds `lang: "fr"`, `lang: 5` or an object: Jawab starts normally in the detected language. (Task 7)
5. Text appearing after the switch (a new toast, menu, dialog or row) is in the new language, as is a dialog already open. (Tasks 2 and 9)

## Files

| File | Responsibility |
|---|---|
| `ui/text.js` (new) | All texts in both languages, `API_TERMS`, and pure functions that format them. Loads in the page and in Node |
| `ui/i18n.js` (new) | Current language, `T()`, writing and rewriting text on elements |
| `ui/dom.js` | `h()`, `appendKids()`, `toast()`, `openModal()` accept messages |
| other `ui/*.js`, `index.html` | Use keys instead of written text |
| `ui/state.js` | Reads and saves `lang` |
| `lib/host.js`, `preload.js`, `vscode/bridge.js`, `main.js` | `setLanguage` call, desktop menu |
| `styles.css` | Start/end instead of left/right |
| `lib/lessons.js`, `ui/learn.js` | Lesson uses the interface language |
| `test/text.test.js`, `test/text-source.test.js` (new) | Text rules, and no text outside `ui/text.js` |

---

## Part 1: all English text in one file (first PR)

### Task 1: Text file and formatting

**Files:** Create `ui/text.js`, `test/text.test.js`.

**Interfaces, produces** (UMD-lite, as in `lib/lessons.js`):

- `TEXT = { en: {key: entry}, ar: {key: entry} }`. An entry is a string with `{name}` places, or `{one, two, few, many, other}` chosen by `values.n`.
- `message(key, values) -> {key, values}`, a frozen object; `isMessage(x) -> boolean`.
- `detail(text) -> {detail: string}`: text that is always English (from `lib/` or the system).
- `parts(lang, msg) -> [{text, kind}]`; `kind` is `'own'`, `'value'` (a name, address or number) or `'detail'`.
- `plain(lang, msg) -> string`: for attributes and `<option>`. In Arabic a `value` or `detail` part is wrapped in U+2068 and U+2069; in English nothing is added.
- Values may be strings, numbers, `detail()`, messages (formatted in place) or arrays of these, joined by the text `list.separator` (`', '` in English, `'، '` in Arabic). `{items: [...], separator: key}` joins with another text.
- A key missing in Arabic falls back to English; a key missing in English throws.

- [ ] **Step 1: Write the failing tests** (tests add their own keys to `TEXT` and remove them afterwards)

```js
test('English comes out exactly as written', () => {
  TEXT.en['t.saved'] = 'Saved "{name}"';
  assert.equal(plain('en', message('t.saved', { name: 'A {name} b' })), 'Saved "A {name} b"'); // a value is never expanded again
});
test('Arabic isolates values and counts correctly', () => {
  TEXT.ar['t.n'] = { one: 'طلب واحد', two: 'طلبان', few: '{n} طلبات', many: '{n} طلبًا', other: '{n} طلب' };
  const say = (n) => plain('ar', message('t.n', { n })).replace(/[\u2068\u2069]/g, '');
  assert.deepEqual([1, 2, 3, 11, 100].map(say), ['طلب واحد', 'طلبان', '3 طلبات', '11 طلبًا', '100 طلب']);
});
test('parts() tells own words, values and English details apart', () => {
  TEXT.en['t.fail'] = 'Import failed: {why}';
  assert.deepEqual(parts('en', message('t.fail', { why: detail('bad file') })),
    [{ text: 'Import failed: ', kind: 'own' }, { text: 'bad file', kind: 'detail' }]);
});
test('a missing English key throws, a missing Arabic one falls back', () => {
  assert.throws(() => plain('en', message('t.none')), /t\.none/);
  assert.equal(plain('ar', message('t.fail', { why: 'x' })), 'Import failed: \u2068x\u2069');
});
```

Also: a nested message, an array value, and a value holding `<b>` that comes out unchanged.

- [ ] **Step 2:** Run `node --test test/text.test.js`. Expected: FAIL, cannot find `../ui/text.js`.
- [ ] **Step 3:** Implement. Digits come from `String(n)`, never `toLocaleString`. An entry may add a `zero` form; without it, zero uses `other`.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Commit `feat: one file for interface text`.

### Task 2: Writing and rewriting text on the page

**Files:** Create `ui/i18n.js`, `docs/agdr/AgDR-0015-interface-language.md`. Modify `ui/dom.js`, `index.html`, `main.js` (smoke).

**Interfaces, produces:**

- `T(key, values)`: short name for `message`.
- `I18n.lang() -> 'en' | 'ar'`; `I18n.set(lang)`: sets `<html lang dir>` and rewrites every bound element, open dialogs and the toast included.
- `I18n.onChange(fn)`: for the few places that must do more than rewrite words.
- `setText(el, content)`: content is a string or a message. A string removes any earlier message from that element.
- `setProp(el, name, content)`: the same for `title`, `placeholder`, `alt` and `aria-label`.
- `h()` accepts a message for `text`, `title`, `placeholder`, `alt` and any `attrs` value. A message as a child becomes a `<span>`. `toast(content, kind)` and `openModal({title, actions: [{label}]})` accept messages.

**How it works:** a bound element carries the attribute `data-t` and its messages as a JavaScript property. `I18n.set` walks `[data-t]` in the document. In Arabic a `value` part becomes `<bdi>` and a `detail` part `<bdi lang="en" dir="ltr">`; `<option>` gets `plain()`. In English an element gets plain text only, so its content is as today. Unchanged text is left alone, so screen readers do not hear it twice. Static text in `index.html` keeps its English words and gains `data-t-text`, `data-t-title`, `data-t-placeholder` or `data-t-aria-label` with a key; `i18n.js` binds these once at load.

- [ ] **Step 1: Write the failing smoke check** `smokeLanguage()` in `main.js`, run in the page after the existing checks. It adds two Arabic texts to `TEXT.ar` (and removes them), then:

```js
const b = h('button', { text: T('common.delete'), title: T('common.close') });
document.body.appendChild(b); b.focus();
I18n.set('ar');
check(document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ar', 'page direction');
check(b.textContent === 'حذف' && document.activeElement === b, 'rewritten in place, focus kept');
setText(b, T('common.confirm')); I18n.set('en');
check(b.textContent === 'Click again to confirm', 'the current words, not the first ones');
setText(b, 'x'); I18n.set('ar'); I18n.set('en');
check(b.textContent === 'x', 'a plain string drops the message');
```

- [ ] **Step 2:** Run the smoke test the way `.github/workflows` and `main.js` start it. Expected: FAIL, `T is not defined`.
- [ ] **Step 3:** Implement `ui/i18n.js`, the `ui/dom.js` changes and the `index.html` keys. Load order: `ui/text.js`, `ui/i18n.js`, `ui/dom.js`. Check first that no page script already uses a global called `T`.
- [ ] **Step 4:** Smoke passes; `npm test` passes (`test/vscode-html.test.js` reads `index.html`).
- [ ] **Step 5:** Write AgDR-0015: relabel in place against reload and rebuild; one text file; first language detected but not saved. Commit `feat: interface text can change language in place`.

### Task 3: Move the texts of the sidebar, collections, history, environments and saving

**Files:** Modify `ui/collections.js`, `ui/sidebar.js`, `ui/history-panel.js`, `ui/env-manager.js`, `ui/state.js`, `ui/editor.js`, `lib/tree.js`, `ui/text.js`, and the `mcpGate` callers in `ui/app.js`, `ui/request-panel.js`, `ui/graphql-panel.js`. Create `test/text-source.test.js`. Test `test/tree.test.js`.

**Interfaces, produces:** `duplicateNode(collections, id, suffix)`, with `suffix` defaulting to `' copy'`. `Editor.mcpGate(url, which, verbKey, proceed)`: the verb is a key, not a word.

- [ ] **Step 1: Write the source check.** For each file in `MOVED`, no line may match these outside comments:

```js
const TEXT_IN_CODE = [
  /\b(?:text|title|placeholder|label|alt|cancel|verb|question)\s*:\s*[^,}]*['"][^'"]*[A-Za-z]{2}[^'"]*['"]/,
  /\.(?:textContent|placeholder|title)\s*=\s*[^;]*['"][^'"]*[A-Za-z]{2}[^'"]*['"]/,
  /\b(?:toast|failed|line|setStatus|field|textField)\(\s*['"][^'"]*[A-Za-z]{2}/,
];
```

`ALLOWED` lists exact exceptions with a reason each. A line that calls `T(` is judged with the `T(...)` calls removed. Start with `MOVED` holding this task's six `ui/` files. Run it. Expected: FAIL, listing the texts to move.

- [ ] **Step 2:** Move the texts. Rules for this and the next task:
  - Key names are `<area>.<thing>`; words used in several places go under `common.` (`cancel`, `save`, `delete`, `confirm`, `close`, `import`).
  - Whole sentences are one text. No sentence is built by adding strings: `plural()` in `ui/collections.js` becomes counted texts, and the prompt's `verb + ' anyway'` becomes one text for each verb (`mcp.sendAnyway`, `mcp.tokenAnyway`, `mcp.schemaAnyway`).
  - Document names in messages (`'Could not save ' + name`) use `data.workspace`, `data.environments`, `data.history`, `data.collections`.
  - Text from `lib/` or an exception goes in as `detail(...)`. That includes `TOO_DEEP`, `summarizeNotes()` and import errors.
  - Suggested names (`New collection`, `New folder`, `My collection`, `New environment`, the copy suffix) are written with `plain(I18n.lang(), T(...))` at that moment. For a request with no address the save dialog suggests `GET New request` the same way; `requestTitle` in `lib/request.js` is unchanged.
  - `dayLabel` in `lib/history.js` is unchanged; `ui/history-panel.js` maps `Today` and `Yesterday` to texts.
  - Tab names stay as identifiers (`Sidebar.selectTab('Learn')`, `Store` values); only the label comes from the text file.
- [ ] **Step 3:** In `exportCollection`, keep letters and digits of any script: `/[^\p{L}\p{M}\p{N}_.\- ]+/gu`. Smoke check: exporting a collection named `مجموعة 1` asks to save `مجموعة 1.json`.
- [ ] **Step 4:** Add to `test/tree.test.js`: `duplicateNode(c, 'f1', ' (نسخة)')` ends with that suffix; the default is still `' copy'`.
- [ ] **Step 5:** Run `npm test`, `npm run lint` and the smoke test. Expected: PASS, with no existing English check changed.
- [ ] **Step 6:** Commit `refactor: sidebar and saving texts come from the text file`.

### Task 4: Move the remaining texts

**Files:** Modify `ui/request-panel.js`, `ui/kv.js`, `ui/extract-panel.js`, `ui/graphql-panel.js`, `ui/response-panel.js`, `ui/updates.js`, `ui/app.js`, `ui/text.js`, `test/text-source.test.js`, `test/text.test.js`.

**Interfaces, produces:** `errorKey(code) -> key` in `ui/text.js`.

- [ ] **Step 1:** Add these files to `MOVED`. Run the check. Expected: FAIL with their texts.
- [ ] **Step 2:** Move them by the rules in Task 3, and:
  - `showError` uses the `error.*` texts, all `'{detail}'` in English, so English is unchanged:

    | Key | Codes |
    |---|---|
    | `error.cancelled` | `CANCELLED` |
    | `error.timeout` | `TIMEOUT`, `UND_ERR_CONNECT_TIMEOUT`, `UND_ERR_HEADERS_TIMEOUT`, `ETIMEDOUT` |
    | `error.notFound` | `ENOTFOUND`, `EAI_AGAIN` |
    | `error.refused` | `ECONNREFUSED` |
    | `error.certificate` | `DEPTH_ZERO_SELF_SIGNED_CERT`, `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, `CERT_HAS_EXPIRED`, `ERR_TLS_CERT_ALTNAME_INVALID` |
    | `error.other` | anything else, including no code |

    Test `errorKey` with one code of each row, an unknown code and `undefined`.
  - The OAuth status stored in `auth.tokenInfo` is still written in English by `fetchOAuthToken` and shown as `detail`. Its failure messages are not stored, so they are ordinary texts.
  - `bodyError()` results are `detail` inside `request.bodyProblem` (`'{detail}'` in English).
  - The timeout limit is passed in as a value already formatted `3,600,000`.
- [ ] **Step 3:** Change the check to cover every `ui/*.js` except `ui/text.js` and `ui/learn.js`, plus `index.html`: every visible text, `title`, `placeholder` and `aria-label` there has a `data-t-*` key whose English text is identical, except the brand name.
- [ ] **Step 4:** Run `npm test`, `npm run lint`, the smoke test and `npm run test:vscode`. Expected: PASS.
- [ ] **Step 5:** Compare screenshots of the desktop window before and after: no visible difference.
- [ ] **Step 6:** Commit `refactor: all interface text comes from the text file`.

### Task 5: First pull request

- [ ] Whole-branch review by a fresh reviewer. Fix what it finds.
- [ ] Changelog under Unreleased, Fixed: Arabic and other non-Latin collection names are kept in the suggested export file name.
- [ ] Push and open the PR into `dev` with a Glossary, the AgDR link and "Refs" to its issue. Stop for the owner's merge approval.

---

## Part 2: Arabic, the menu and right to left (second PR)

### Task 6: Arabic text

**Files:** Modify `ui/text.js`, `test/text.test.js`.

**Interfaces, produces:** `API_TERMS`: the array of terms from the spec that may stay in English.

- [ ] **Step 1: Write the failing tests**
  - `both languages have the same keys and the same places`: `Object.keys` sorted are equal; for every key the set of `{places}` over all count forms is equal, except that `one` and `two` may leave out `{n}`; no text is empty.
  - `counted Arabic texts have every form`: `one`, `two`, `few`, `many`, `other`.
  - `Latin words in Arabic are API terms`: remove the places and every `API_TERMS` entry, longest first; no `[A-Za-z]{2,}` is left. Exceptions, listed by key: language names, shortcuts (`Ctrl+Enter`), code examples (`$.data.token`, `{{name}}`, `https://...`), Jawab, GitHub, Claude, Cursor.
- [ ] **Step 2:** Run. Expected: FAIL, Arabic keys missing.
- [ ] **Step 3:** Write the Arabic: simple Standard Arabic, the spec's word table exactly, one word for one thing throughout, button names inside sentences in «». The questions about requests changed by an AI tool say who changed it, where it now goes and where it went before, as in English.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Write `trial/arabic-interface-review.xlsx` for the owner (key, where it appears, English, Arabic, yellow column for corrections), like the lesson's table. Never regenerate it once it holds corrections. Send it and carry on. Corrections are applied before the PR is merged.
- [ ] **Step 6:** Commit `feat: Arabic interface text`.

### Task 7: Choosing the language

**Files:** Modify `ui/text.js`, `ui/state.js`, `ui/i18n.js`, `ui/app.js`, `index.html`, `styles.css`, `lib/host.js`, `preload.js`, `main.js`, `vscode/bridge.js`. Tests: `test/text.test.js`, `test/host.test.js`, smoke.

**Interfaces, produces:**

- `pickLang(saved, system) -> 'en' | 'ar'` in `ui/text.js`.
- `App.lang`: `'en'`, `'ar'` or `null` (never chosen); `App.setLang(lang)` sets, saves and applies.
- Bridge call `setLanguage('en' | 'ar')`, made at start and on every change; `createHost({ onLanguage })`, default does nothing.
- `<select id="lang-select">` in the top bar.

- [ ] **Step 1: Write the failing tests**

```js
test('a saved choice wins, then the system, then English', () => {
  assert.equal(pickLang('en', 'ar-EG'), 'en');
  assert.equal(pickLang(null, 'ar-EG'), 'ar');
  assert.equal(pickLang(undefined, 'fr'), 'en');
  for (const bad of ['fr', 5, {}, '', ['ar']]) assert.equal(pickLang(bad, 'ar'), 'ar');
});
```

`test/host.test.js`: `setLanguage` with `'ar'` reaches `onLanguage` once; `'fr'`, `''`, `null`, `{lang: 'ar'}` and nothing at all are refused and never reach it.

Smoke: with nothing chosen, the saved `workspace.json` has no `lang`, whatever `learn.lang` holds. After choosing Arabic it has `lang: "ar"` and the first desktop menu item has the Arabic text of `menu.edit`; choosing English restores `Edit`.

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - At load `ui/i18n.js` applies `Store.get('lang')` if valid, else the system language, so the window does not flip while the data is read. `App.init` then applies `pickLang(ws.lang, navigator.language)`, which is what counts. The `Store` copy is written only by `App.setLang`, and removed when the workspace has no choice. This needs `Store` before the first paint: read the `localStorage` key directly.
  - The menu's options are `English` and `العربية`, each with its own `lang`, never translated. Its `aria-label` and `title` are `Language / اللغة` in both languages. A small inline SVG globe stands before it.
  - `main.js` requires `ui/text.js` for the menu and the "All files" filter. English menu labels equal Electron's defaults: print the current labels first and copy them. `buildMenu()` runs again on a change and keeps the update items.
  - In VS Code the call is accepted and does nothing. It takes an argument, so it is not in `NO_INPUT`.
- [ ] **Step 4:** Run `npm test` and the smoke test. Expected: PASS.
- [ ] **Step 5:** Commit `feat: choose English or Arabic`.

### Task 8: Right to left

**Files:** Modify `styles.css`, `ui/sidebar.js`, `ui/collections.js`, `ui/kv.js`, `ui/request-panel.js`, `ui/response-panel.js`, `ui/graphql-panel.js`, `ui/env-manager.js`, `ui/extract-panel.js`, `ui/history-panel.js`, `index.html`. Test: `test/text-source.test.js`, smoke.

- [ ] **Step 1: Write the failing checks.** In `test/text-source.test.js`: `styles.css` and `vscode/theme.css` have no `(margin|padding|border)-(left|right)`, `text-align: left|right`, or `left:`/`right:` offsets, except `#toast { left: 50% }` and `left: 0; right: 0`; `ui/*.js` sets no `padding-left`. In the smoke run, in Arabic at 900x600 and with the sidebar at 200 px:
  - `#sidebar` is to the right of `#main-col`, and the page has no sideways scroll;
  - dragging `#sb-resizer` 60 px to the left makes the sidebar 60 px wider, and in English 60 px narrower;
  - a row's menu opens fully inside the window, its left edge at the button's left edge;
  - `#url-input`, a key box, `pre.code` and a header value have a computed direction of `ltr`; the Key column is to the right of Value.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - Logical properties (`margin-inline-start`, `border-inline-end`, `inset-inline-start`, `text-align: start`, `border-start-start-radius` and so on).
  - Resizer width: `ev.clientX - left` in English, `right - ev.clientX` in Arabic.
  - `dir="ltr"` on what the spec lists as always left to right; `dir="auto"` on names people typed (tree, save dialog, environment list, menu and name box, editor label) and the sidebar search box.
  - The GraphQL explorer, the `name ← value` items and the breadcrumbs stay left to right. Their headings and notes follow the page.
  - `.tree-chev` is mirrored with a transform; the folder arrow in the save dialog becomes its own element with that class.
  - `[lang="ar"]` has no `letter-spacing`.
  - A failed send's English detail goes on its own line under the Arabic: `.error-title bdi[lang="en"] { display: block; }`.
- [ ] **Step 4:** Run the checks in both languages. Expected: PASS.
- [ ] **Step 5:** Commit `feat: the Arabic interface runs right to left`.

### Task 9: Whole-interface checks in Arabic

**Files:** Modify `main.js` (smoke), `vscode/test/probe.js`, `vscode/test/suite.js`, `scripts/vscode-test.js`.

**Interfaces:** Consumes `API_TERMS`, `App.setLang`. Produces `npm run test:vscode -- --arabic`, which combines with `--light` and `--staged`.

- [ ] **Step 1:** Start the existing smoke run with `App.setLang('en')`, so it does not depend on the computer's language.
- [ ] **Step 2:** Add `smokeArabic()`:
  1. With a half-written request, a response on screen, a slow send running and a delete button waiting for its second click, switch to Arabic; do the same with the save dialog open and a name half typed. The request fingerprint, response text, typed name, focus, scroll position and running send are unchanged; the send's answer then appears; the delete button returns to `حذف`.
  2. In Arabic: send, save to a new collection (its suggested name is Arabic and stays so after switching back), answer the question about unsaved changes, answer the question about an AI tool's change and compare its addresses with the English one, and get a refused connection (Arabic sentence, English detail below).
  3. Load a saved request with an OAuth status and switch both ways: no unsaved-changes dot.
  4. The same request sent, exported and copied as cURL in both languages gives equal strings.
  5. The names `API (v2) - تجربة` and `<b>x</b>` in a toast and in the import summary sit in a `<bdi>` with exactly that text.
- [ ] **Step 3:** Add `leftoverEnglish()`: walk visible text, `title`, `placeholder` and `aria-label` in the page; skip anything inside `[lang="en"]`, `bdi` and `pre`, and what is typed in boxes; remove `API_TERMS`; report what still has `[A-Za-z]{2,}`. Run it on every request tab, body mode, auth type, response tab, sidebar tab, menu and dialog. Also allowed: `Jawab`, `English`, shortcut names, the version.
- [ ] **Step 4:** Extend the VS Code probe: with `--arabic`, choose Arabic, then repeat the existing steps. Wait on state instead of the English word `Send`. Contrast checks include `#lang-select`.
- [ ] **Step 5:** Run the smoke test, then `test:vscode` plain, `--light`, `--arabic` and `--arabic --light`. Expected: PASS.
- [ ] **Step 6:** By hand with screenshots, at 900x600 and with the sidebar at 200 px: every panel and dialog in Arabic; then the main paths by keyboard only. Fix what looks wrong.
- [ ] **Step 7:** Commit `test: the whole interface in Arabic`.

### Task 10: Second pull request

- [ ] Security-auditor review of the changes to `lib/host.js`, `preload.js`, `vscode/bridge.js` and the question about AI changes; design review of the screenshots; whole-branch review.
- [ ] Changelog under Added: the language menu and the Arabic interface.
- [ ] Push and open the PR into `dev`. Stop for the owner's corrections to the Arabic and their merge approval.

---

## Part 3: lessons follow the language (third PR)

### Task 11: Lesson in the interface language

**Files:** Modify `lib/lessons.js`, `ui/text.js`, `ui/learn.js`, `ui/state.js`, `ui/editor.js`, `styles.css`, `main.js`, `vscode/test/probe.js`. Tests: `test/lessons.test.js`, `test/text.test.js`.

**Interfaces:**
- Consumes `I18n.lang()`, `I18n.onChange(fn)`.
- Produces `cleanLearn(raw) -> { done }`, without a language, and `fillNames(lang, text)` in `ui/text.js`, which replaces `[[key]]` in a lesson text with that key's text, in «» in Arabic when the text is Arabic. Lesson texts name every button and tab this way (`[[request.send]]`, `[[tab.params]]`, `[[tab.learn]]`).

- [ ] **Step 1: Write the failing tests**
  - `lesson texts name only real buttons and tabs, by key`: every `[[key]]` in every step and in `LEARN_TEXT` exists in both languages; with them removed, no text has `Send`, `Params`, `Body`, `Auth`, `Learn`, `Key`, `Value` or `Type` as a control's name (`Send` as the first word of an English title is allowed).
  - `the English lesson reads exactly as before`: the filled English texts equal a fixture of the 0.8.0 ones.
  - And:

```js
test('the Arabic lesson uses the Arabic button', () => {
  assert.match(fillNames('ar', LESSON.steps[0].text.ar.task), /«إرسال»/);
  assert.match(LESSON.steps[0].text.ar.task, /^الطلب \(request\)/);
});
test('the saved lesson language is dropped', () => {
  assert.deepEqual(Object.keys(cleanLearn({ lang: 'ar', done: {} })), ['done']);
});
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Remove the EN / عربي buttons, `App.learn.lang`, and the Replace question's own `lang` and `dir` (mark a lesson question another way: `clearLessonPrompt` still needs to know it). `Learn.render` and an open Replace question are refreshed through `I18n.onChange`. In Arabic, step 4 says the method list is to the **right** of the address (على يمين العنوان), in the task and the hint. Keep the owner's corrections to the lesson.
- [ ] **Step 4:** Replace the `learn-lang-*` clicks in `main.js` with `App.setLang`. New checks: changing the language in the middle of a step keeps the step, its result and the ticks; an open Replace question changes its words and its buttons still work; the whole lesson can be finished in Arabic.
- [ ] **Step 5:** Run `npm test`, lint, the smoke test and `test:vscode` in both languages, and the offline VS Code check on the packaged extension. Expected: PASS.
- [ ] **Step 6:** Commit `feat: lessons follow the interface language`.

### Task 12: Documents and third pull request

- [ ] README, `vscode/README.md` and `site/llms.txt`: the language menu, what stays in English, and that lessons follow the menu. `site/llms.txt` must reach `main` only with the release.
- [ ] Changelog: one entry for the lesson; check that the entries of all three PRs read well together.
- [ ] Design review, whole-branch review, then push and open the PR into `dev`. Stop for merge approval.

The release of 0.9.0 is a separate step with its own approval.
