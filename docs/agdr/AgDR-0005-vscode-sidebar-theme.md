# AgDR-0005: VS Code extension, step 2 — Collections view and theme colours

**Status**: Proposed · **Date**: 2026-12-11 · **Decided by**: Claude; step agreed with the owner · **Issue**: #18

## Context

Step 1 (AgDR-0004) put the desktop app's interface in a VS Code tab. It
looked like the desktop app: fixed dark colours, and nothing of Jawab visible
in VS Code until the command was run. Step 2 is the two changes that make it
feel like part of the editor.

## Options

**Where the collections list lives**

| Option | For | Against |
|---|---|---|
| **A VS Code tree view, read-only, that opens requests in the tab** | Native look, keyboard and filtering for free; small | Two lists exist (the tree and the tab's own sidebar) |
| Tree view with rename, move, delete | One place to manage collections | A second implementation of the tree operations and their conflict handling |
| Hide the tab's sidebar and rely on the tree | No duplicate list | Needs the tree to do everything the sidebar does first |
| Its own activity bar icon vs. a section in Explorer | Easy to find; room for a History view later | One more icon in the bar |

**How the tab gets its colours**

| Option | For | Against |
|---|---|---|
| **A second stylesheet, loaded only in VS Code, that points the app's CSS variables at the theme's** | No change to `styles.css`; the desktop app cannot be affected | Colours hard-coded in `styles.css` need individual overrides |
| Rewrite `styles.css` around theme variables | One stylesheet | Changes the desktop app's look and needs a fallback for every variable |

## Decision

- **Collections view** (`jawab.collections`) in its own **activity bar
  container**. The icon is the jeem-and-stream glyph from
  `assets/icons/icon.svg` without the tile, in one colour
  (`vscode/media/jawab.svg`); no new artwork was drawn.
- The view is **read-only**. `vscode/tree-model.js` turns `collections.json`
  into nodes; it reads through `lib/store.js` and never writes. Creating,
  renaming, moving and deleting stay in the tab, where the existing code and
  its conflict handling live.
- **Clicking a request** runs `jawab.openRequest`, which opens the tab if
  needed and sends the request's id to the interface. The interface gained
  one function, `Collections.open(id)`, which the tab's own row click now
  also uses, so the unsaved-changes guard and the MCP marks behave the same
  from both places. The id is held until the interface reports it has
  started.
- The view refreshes on a change to `collections.json` (debounced), whoever
  wrote it, and has a Refresh button as a fallback.
- **Theme:** `vscode/theme.css` is loaded after `styles.css` in the webview
  only. It maps the app's variables (`--bg`, `--text`, `--accent`, fonts and
  the rest) to VS Code's, overrides the hard-coded surfaces (hover, selected
  row, toast, scrollbar, warning and error boxes), and gives light themes
  darker versions of the method, syntax and badge colours.
- **Testing:** unit tests for the tree model and the stylesheet order. The
  in-VS Code test now opens a seeded request through the view's command,
  checks the tab's background is the theme's, and measures the contrast of
  eight always-visible texts under a dark and a light theme (fails under 3:1).

## Consequences

- The desktop app loads neither `theme.css` nor the tree; its only change is
  the `Collections.open` refactor, covered by its smoke run. That smoke run
  caught a name clash in the first version of the refactor, which the
  in-VS Code test did not, because it opens requests through the command and
  never clicks a row in the tab.
- The tab's own sidebar is still there, so collections are listed twice in
  VS Code. Hiding it is possible once the tree view can do what it does.
- Status badges and the destructive button keep their own fixed colours
  (white text on a coloured background) in every theme.
- High-contrast themes get the variable mapping but no dedicated overrides,
  and the contrast check covers the default dark and light themes only.
- Response bodies, GraphQL panels and dialogs were not measured for contrast;
  the check looks at the top bar, the request line and the tree.
- Step 3 (registering the MCP server with VS Code) is unchanged and still
  needs its own security review.
