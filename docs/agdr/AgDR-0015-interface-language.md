# AgDR-0015: Change the interface language in place, from one text file

**Status**: Accepted · **Date**: 2026-12-24 · **Decided by**: Claude; design approved by the owner · **Issue**: #126

## Context

Jawab's interface is to be in English or Arabic, and changing it must keep
everything on screen: the request, the response, a send in progress and the
open lesson step. In English nothing changes.

Design: `docs/superpowers/specs/2026-12-23-arabic-interface-design.md`.

## Options

| Option | For | Against |
|---|---|---|
| **A. Relabel in place** | Focus, the response and a running send survive | Every place that writes text must use the text file |
| B. Reload the page | Simplest | Loses the response, a running send and the lesson step |
| C. Rebuild each panel | Keeps the request | Loses focus, scroll and half-typed fields |

## Decision

- **Option A.** An element keeps its messages on itself and carries `data-t`;
  `I18n.set` rewrites the ones in the document (`ui/i18n.js`). No registry, so
  nothing to clean up.
- **One text file**, `ui/text.js`, holds the interface's words, used by the
  page and by the tests. The English and the Arabic words are there, under the
  same keys. The desktop menu and its file dialog (`main.js`) use it too. The
  lessons keep their own text (`lib/lessons.js`), but name every button and tab
  by its key, as in `[[request.send]]`; `fillNames` puts in the words on screen,
  so an instruction cannot name a button that is not there (#128).
- **The first language follows the system, and is not saved** until someone
  uses the menu, so the first host opened does not decide for the other. The
  choice is `lang` in `workspace.json`. A copy in `localStorage`, which follows
  the file after every successful read, is read as soon as the scripts run,
  before the data is read, so the window does not flip when it arrives. If the
  file cannot be read, the copy is used and is not saved as a choice.
- **The page tells the host the language** with one bridge call,
  `setLanguage`, which accepts only `en` or `ar`. The desktop app rebuilds its
  menu; the VS Code extension has none and does nothing.
- **An element bound to a message is only written through `setText` or
  `setProp`.** As a safety net, one that other code has given other words or
  another attribute value is left alone and its message forgotten.
- **A toast forgets its message once it has faded**, so a language change does
  not write an old one into the live region.

## Consequences

- `workspace.json` is written whole, and the last window to save wins. A window
  or host that saves later writes its own choice, or none (nobody chose there,
  or it is still 0.8.0), over one made elsewhere, which then has to be made
  again. The rest of the file (draft, open folders, lesson progress) is also
  the last writer's, as before.
- Code that writes `textContent`, `title` or `placeholder` directly must move
  to `setText` or `setProp`. The safety net cannot see the same words written
  again (Chromium keeps the text node): the message would be written over them
  at the next change.
- An element bound, removed and put back after a switch would keep the old
  language. `ui/` has no such element: removed ones are built again.
- A message is not given to an element with other children: `h()` puts it in a
  `<span>` beside them.
