# AgDR-0009: A landing page on GitHub Pages

**Status**: Proposed · **Date**: 2026-12-14 · **Decided by**: Claude; the page, its two languages and the design approved by the owner · **Issue**: #55

## Context

Jawab's only landing spots were the README and the releases page. Both suit a
developer already on GitHub; neither suits someone arriving from a social post
or the Marketplace. The owner asked for a public page for the desktop app and
the VS Code extension, in English and Arabic, using the final logo and the
announcement film.

Three facts shape this:

- **The project has no build step** and adds dependencies reluctantly.
- **`main` is protected** and every change goes through a reviewed PR.
- **`docs/` holds internal material**: decision records, brand concepts,
  design notes.

Design: `docs/superpowers/specs/2026-12-14-landing-page-design.md`.

## Options

### Where the site lives and how it is published

| Option | For | Against |
|---|---|---|
| **A `site/` folder, deployed by a Pages workflow** | Only `site/` is public on the site; changes go through the same PR and checks as code; screenshots live beside the code they show | One more workflow; a one-time Pages setting |
| Serve the `docs/` folder | No workflow | Publishes the AgDRs, brand concepts and notes as web pages; the page sits among them |
| A separate `gh-pages` branch | `main` carries no site files | The site bypasses PR review and the required checks; nothing ties it to the code it describes |
| A separate repository or another host | Keeps media out of this repo | A second place to maintain and a second set of rules, for one page |

### The film

| Option | For | Against |
|---|---|---|
| **Commit the 5.7 MB file under `site/media/`** | No third party; the page loads nothing from elsewhere; the visitor downloads it only on pressing play | Every clone carries it; replacing it adds its size to the history again |
| Embed from a video host | Nothing in the repo | Third-party requests, cookies and branding on a page that promises none |
| Attach it to a GitHub release and link there | Nothing in the repo | Release files are downloads, not a reliable source for an inline player |

### The typeface

| Option | For | Against |
|---|---|---|
| **Alexandria, served from `site/fonts/`** | The film's typeface, so film and page match; Arabic and Latin in one family; no request to a font service | Two font files (about 60 KB) in the repo |
| A font service | Nothing to store | Every visit is reported to a third party |
| System fonts only | Nothing to load | Arabic falls back to whatever the device has; the page stops matching the film |

## Decision

- **`site/` plus `.github/workflows/pages.yml`.** The workflow runs on a push
  to `main` that touches `site/**` or itself, and by hand. It uploads `site/`
  only. It uses GitHub's own Pages actions pinned to commits, with
  `pages: write` and `id-token: write` on the one job and no stored secret.
- **Plain HTML, CSS and one small script.** No build step, no dependency.
- **Two pages, one structure.** `site/index.html` (English) and
  `site/ar/index.html` (Arabic, right-to-left) share one stylesheet written
  with logical properties. `test/site.test.js` fails if their structure
  differs, a local link is broken, the old name appears, or anything loads
  from another site.
- **The film is committed** and plays only on demand (`preload="none"`).
  One film of this size is acceptable. A second video moves the media out of
  the repo instead.
- **Alexandria is served from the site** (SIL Open Font Licence, licence text
  beside the files; taken from `@fontsource-variable/alexandria` 5.3.1, which
  is not a dependency).
- **One off-site request.** `site/site.js` asks the GitHub API for the latest
  release so the download button can point at the setup file and show its
  version. The answer is not trusted: the address must be a Jawab release
  download and the version a plain number, or the button keeps its link to
  the releases page.

## Amendment, 2026-12-14: comparison, questions and search

The owner asked for a comparison with Postman and one alternative, and for
the page to be easier for search engines and AI assistants to read.

- **A comparison table: Jawab and Postman.** A first version also compared
  Bruno; the owner removed it the same day, so the page compares Jawab with
  Postman only. Every cell about Postman comes from Postman's own pages, read on
  2026-12-14; the section carries that date and links to the sources. A claim
  those pages do not support is written as "Not documented" or left out. The
  table includes the rows where Jawab is weaker (no Postman import, no test
  scripts, no team sharing, Windows only). Names appear as text, no logos, with
  a line saying Jawab is not affiliated.
- **The table goes stale.** Prices and plans change. The section says so and
  asks readers to report mistakes; a release that touches the page should
  re-check it. The test fails if the date or the sources are removed, not if
  the facts age.
- **Questions and answers**, in both languages, written as plain text so the
  same words can be declared as structured data.
- **Structured data** (one JSON-LD block per page: the software, the film, the
  questions). The test fails if the declared questions differ from the ones
  shown, or if it names a file the site does not have.
- **`sitemap.xml` and `llms.txt`** in `site/`. There is no `robots.txt`: a site
  under `github.io/jawab/` cannot have its own, so the sitemap has to be
  submitted to a search console by hand.
- **Screenshots are WebP**, about a third of the PNG size.

**Icons from Flaticon (the owner's decision).** Seven icons by one author in
one style, downloaded by the owner because Flaticon's terms forbid obtaining
its content with automated tools. Claude had recommended an open-licence set
instead, for two reasons the owner accepted as risks:

- Flaticon's free licence requires a visible credit. It is in the footer of
  both pages, and a test fails if it is removed.
- Flaticon's terms say the user may not distribute its content, and these
  files sit in a public repository. `site/icons/LICENSE.md` says they are not
  under this repository's MIT licence and tells anyone reusing the site to
  get their own. If Flaticon objects, the fix is to swap the seven files for
  an open-licence set; the page refers to them only through `site/styles.css`.

The PNGs are used as CSS masks, so they take the logo's colours.

## Consequences

- **The owner switches Pages on once**, with "GitHub Actions" as the source.
  Until then the workflow fails at its first run and nothing is published.
- The site is public the moment a change to `site/` reaches `main`. Review of
  a `site/` change is review of what the public will see.
- `site/` is not part of the installer or the `.vsix`: both are built from
  explicit file lists (`package.json` `build.files`, `scripts/build-vsix.js`).
- Changes under `site/` count as source for the changelog check, so each
  needs a changelog entry.
- The Arabic copy was drafted by Claude in the film's Egyptian voice and is
  the owner's to correct.
- The VS Code screenshot is the existing `docs/images/vscode.png` with its
  title bar cropped off (the bar said "[Extension Development Host]"). The
  desktop and GraphQL screenshots are new, taken from 0.5.1 with demo data.
- The page's version label depends on GitHub's API being reachable and
  inside its rate limit for anonymous callers. When it is not, the visitor
  sees the button without a version.
