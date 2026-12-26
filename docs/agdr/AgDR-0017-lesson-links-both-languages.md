# AgDR-0017: Lesson links in both languages on the first screen

**Status**: Proposed · **Date**: 2026-12-26 · **Decided by**: Claude; fixing the first steps before the Arabic launch decided by the owner · **Issue**: #162

## Context

Jawab starts in English unless VS Code (or, for the app, the system) is in
Arabic, until a language is chosen (AgDR-0015). On a clean English VS Code,
someone who came from the Arabic page got an English interface, looked for a
tab the page had named in Arabic, and saw no mention of the lesson in the
first panel after a click on the Jawab icon.

## Options

| Option | For | Against |
|---|---|---|
| **A lesson link in each language on the first screen** | Whoever reads either language finds the lesson in one click, and it opens in that language | One Arabic button in an English VS Code, and one English link in the Arabic interface |
| Ask for a language at first start | The whole interface is right from the start | One more step for everyone, before anything works |
| The website passes the language to the extension | The student does not choose again | A Marketplace install carries nothing with it; a `vscode://` link works only after installing |
| Arabic as the default | Right for the Arabic launch | Wrong for everyone who reads English |

## Decision

The first screen offers the lesson in both languages:

- the empty Collections list in the app and the panel, the language in use
  first;
- the empty Jawab view in VS Code, as two buttons above "Open Jawab". VS Code
  draws this view from the manifest, so the order is fixed, English first.

A link changes the language only if it differs from the one in use. A new
command, **Jawab: Open First Lesson**, keeps the language in use.

## Checked

- `npm test`, including the buttons and their arguments in `vscode/package.json`.
- `npm run test:vscode`, which runs the command in VS Code and reads the panel.
- The two buttons clicked in a clean VS Code with the built `.vsix`.

## Consequences

- The empty view shows only while there are no collections. After that the way
  in is the Learn tab or the command.
- A third interface language would add a third button, and the choice should
  then be looked at again.
