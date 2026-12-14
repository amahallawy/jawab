# Jawab landing page: design

Date: 2026-12-14. Status: waiting for the owner's approval.

## Intent

Give Jawab one public address that explains the tool and sends a visitor to
the right install: the Windows desktop app or the VS Code extension. Today
the only landing spots are the GitHub README and the releases page, which
suit developers already on GitHub and nobody else. The owner's social posts
are in Arabic, and the Marketplace and GitHub audience reads English, so the
page exists in both languages.

## Goals

- A visitor understands what Jawab is within the first screen and can start
  an install with one click.
- English page at `https://amahallawy.github.io/jawab/`, Arabic page at
  `/jawab/ar/`, each linking to the other.
- The page looks like the announcement film: light background, soft circles
  in the logo's indigo and coral, dark app windows.
- A release needs no edit to the site.

## Non-goals

- A documentation site. The page links to the README, `mcp/README.md` and
  `CHANGELOG.md`; it does not copy them.
- A custom domain, a blog, analytics, cookies or a contact form.
- The 9:16 film and the older `api-tester-demo` video.

## Anti-goals

- Anything on the page that shows the old name "API Tester".
- Requests to third parties when the page loads (font CDNs, trackers,
  embedded players).
- Claims the product does not meet: the page says the installer is unsigned
  and Windows only, as the README does.
- The site's files ending up inside the installer or the `.vsix`.

## Constraints

- Plain HTML, CSS and a little JavaScript, no build step and no new
  dependency, like the rest of the project.
- `main` is protected; the work goes through one issue, one branch, one PR.
- `site/` and `.github/workflows/` count as source for the release-hygiene
  hook, so the PR adds an entry under `## [Unreleased]` in `CHANGELOG.md`.
- The film's music licence allows web use inside the film only. The film is
  published as it is; the music file is never published on its own.
- The film names the MCP server `jawab`; the page follows the README for the
  real setup and links to `mcp/README.md` for the details.
- "VS Code" and "Claude Code" appear as text. No Microsoft or Anthropic
  logos.

## Approaches

1. **A `site/` folder deployed by a GitHub Pages workflow (chosen).** The
   site is its own folder; a workflow uploads it and deploys it when `main`
   changes. Only what is in `site/` is public on the site. Costs one small
   workflow and a one-time Pages setting.
2. **Serve the `docs/` folder.** No workflow, but `docs/` holds the AgDRs,
   brand concepts and internal notes, which would all be served, and the
   page would sit among them.
3. **A separate `gh-pages` branch.** Keeps `main` free of site files, but
   the site would bypass the PR and review path every other change takes,
   and screenshots could drift from the code they show.

The owner left the how to Claude; option 1 is Claude's call. It is recorded
in an AgDR (`docs/agdr/AgDR-0009-landing-page-hosting.md`) as part of the
build.

## The page

Both languages have the same sections in the same order:

1. **Top bar:** logo, language switch, GitHub link.
2. **Hero:** one-line statement of what Jawab is, a short supporting line,
   two buttons ("Download for Windows", "Install in VS Code"), and under
   them a line saying free, open source (MIT).
3. **Film:** the 32-second announcement film with a poster image and
   controls. It does not play by itself and loads only when played. On the
   English page a caption says the film's text is in Arabic.
4. **Three ways to use it:** desktop app, VS Code extension, MCP server for
   AI agents, each with a fresh screenshot and two or three lines.
5. **What it does:** the feature list from the README.
6. **Built to be safe with AI agents:** host allow-list and secret masking,
   with a link to `mcp/README.md`.
7. **Install:** the short steps, including the honest notes about the
   unsigned installer (SmartScreen, Smart App Control).
8. **Footer:** README, changelog, licence, issues.

```
+--------------------------------------------------------------+
| [logo]                                   العربية   GitHub    |
|                                                              |
|        Send a request. Get your answer.                      |
|        A small API client for Windows, VS Code and AI agents |
|        [ Download for Windows ]  [ Install in VS Code ]      |
|        Free and open source                                  |
|                                                              |
|        +------------------ film ------------------+          |
|        |                   ( > )                  |          |
|        +------------------------------------------+          |
|                                                              |
|  Desktop app        VS Code extension     MCP server         |
|  [screenshot]       [screenshot]          [screenshot]       |
|  ...                ...                   ...                |
|                                                              |
|  What it does  |  Safe with AI agents  |  Install            |
|  README · Changelog · MIT · Issues                           |
+--------------------------------------------------------------+
```

The headline above is a placeholder; the final wording is part of the build
and the owner reviews it on the preview.

## Decisions (all Claude's calls unless marked)

- **Languages:** English and Arabic pages. *Owner's decision.*
- **Arabic voice:** Egyptian Arabic, in the film's voice, reusing the
  film's own lines where they fit. Claude drafts it; the owner reads every
  Arabic line before merge, because Claude's Arabic copy is a draft, not a
  final.
- **Files:**
  - `site/index.html`, `site/ar/index.html`, `site/styles.css`,
    `site/site.js`
  - `site/media/`: the film, its poster, the screenshots, the social
    preview image
  - `site/fonts/`: Alexandria (the film's typeface, SIL Open Font Licence),
    served from the site itself
  - `site/brand/`: copies of the final logo SVGs and the icon
  - `.github/workflows/pages.yml`
  - `test/site.test.js`
- **Download button:** links to `releases/latest`. A few lines of script
  ask the GitHub API for the newest release and, if that works, point the
  button straight at the setup file and show its version. If it fails the
  plain link still works. This is the only request the page makes off-site.
- **VS Code button:** links to the Marketplace listing.
- **Screenshots:** taken fresh from the current build with demo data, never
  the owner's own data. The existing `docs/images/vscode.png` is not used on
  the site because its title bar says "[Extension Development Host]".
- **Film file:** `jawab-announcement.mp4` (5.7 MB) is committed to the repo
  under `site/media/`. One file of that size is acceptable; if more videos
  are added later, hosting moves out of the repo.
- **Deploy:** `pages.yml` runs on a push to `main` that touches `site/**` or
  the workflow, and can be run by hand. It uses GitHub's own Pages actions,
  pinned to a commit like the other workflows, with only the permissions
  Pages needs. No secret or token is added.
- **Keeping the two pages in step:** `test/site.test.js` checks that both
  pages have the same sections, that every local link and file they point
  to exists, that each page declares the right language and direction, and
  that neither page contains "API Tester". It runs in the existing "Test"
  check.
- **Accessibility:** readable contrast, alt text on every image, keyboard
  focus visible, the drifting background stops for visitors who ask for
  reduced motion.

## Owner's steps

- Approve this design.
- One-time: switch GitHub Pages on for `amahallawy/jawab` with "GitHub
  Actions" as the source (Settings, Pages). Claude can do this with `gh`
  if the owner says so.
- Read the Arabic copy on the preview.
- Merge the PR.

## After it is live (not part of this change)

- Point the repo's "website" field, the README and the extension's
  `homepage` at the new address.

## Left to the builder

- Final English and Arabic wording.
- Exact layout, spacing and the responsive breakpoints.
- Which three screenshots best show each form.
- The poster frame for the film and the social preview image.
