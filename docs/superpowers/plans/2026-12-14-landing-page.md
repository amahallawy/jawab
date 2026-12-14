# Jawab Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish a two-language (English, Arabic) landing page for Jawab on GitHub Pages.

**Architecture:** A static `site/` folder (two HTML pages sharing one stylesheet and one script) deployed by a GitHub Pages workflow on pushes to `main`. A Node test keeps the two pages in step.

**Tech Stack:** Plain HTML, CSS, browser JavaScript; Node's built-in test runner; GitHub Actions Pages actions.

**Spec:** `docs/superpowers/specs/2026-12-14-landing-page-design.md`

## Global Constraints

- No build step, no new npm dependency.
- No request to a third party on page load. The only off-site request is the script's call to `https://api.github.com/repos/amahallawy/jawab/releases/latest`.
- The string "API Tester" appears nowhere under `site/` (text or images).
- No Microsoft or Anthropic logos; "VS Code" and "Claude Code" as text.
- The page states: Windows only (desktop app), installer unsigned, MIT.
- Links: releases `https://github.com/amahallawy/jawab/releases/latest`; Marketplace `https://marketplace.visualstudio.com/items?itemName=amahallawy.jawab`; repo `https://github.com/amahallawy/jawab`.
- Section ids, same order on both pages: `top`, `film`, `ways`, `features`, `safety`, `install`, `footer`.
- English page: `<html lang="en" dir="ltr">`. Arabic page: `<html lang="ar" dir="rtl">`.
- ESLint config is protected: browser globals are declared in a `/* global */` comment.
- Staging is by file name, never `git add -A`. Commits use the no-reply address already set in this checkout.

## Review Focus

1. GitHub API fails, is rate-limited or returns a release with no setup file: the download button keeps its plain `releases/latest` link and shows no version. (Task 3 test.)
2. JavaScript off: every button and link still works; the film still plays from its controls. (Task 2 test: buttons are real `<a href>`; video has `controls`.)
3. A 360 px wide phone: no horizontal scroll, buttons stack, film fits. (Task 5 browser check.)
4. Arabic lines with Latin words ("VS Code", "MCP", "request"): order reads correctly and code samples stay left-to-right. (Task 5 browser check; `dir="ltr"` on `code`/`pre`, Task 2 test.)
5. The 5.7 MB film must not download until the visitor presses play. (Task 2 test: `preload="none"` and a `poster`.)

---

### Task 1: Issue, branch, decision record

**Files:**
- Create: `docs/agdr/AgDR-0009-landing-page-hosting.md`
- Modify: `CHANGELOG.md` (entry under `## [Unreleased]`, "Added")

- [ ] **Step 1:** Create the GitHub issue "Landing page on GitHub Pages (English and Arabic)" in `amahallawy/jawab` with acceptance criteria taken from the spec's Goals and Anti-goals. Note its number `N`.
- [ ] **Step 2:** `git switch -c feature/#N-landing-page origin/main` (untracked spec and plan files come along).
- [ ] **Step 3:** Write AgDR-0009 in the format of AgDR-0008: options are the spec's three approaches, plus the two smaller calls (film committed to the repo; Alexandria served from the site).
- [ ] **Step 4:** Add the changelog entry.
- [ ] **Step 5:** Commit spec, plan, AgDR and changelog: `docs: design and decision for the landing page`.

### Task 2: Page structure and the test that guards it

**Files:**
- Create: `test/site.test.js`, `site/index.html`, `site/ar/index.html`

**Interfaces:**
- Produces: the section ids above; `id="download"` on the Windows button, `id="download-version"` on an empty `<span>` beside it; `<script src="site.js" defer>` (Arabic page: `../site.js`).

- [ ] **Step 1: Write the failing tests** in `test/site.test.js`, reading both HTML files as text (regular expressions, no DOM library):
  - `both pages declare their language and direction`
  - `both pages have the same sections in the same order` (the seven ids)
  - `every local href, src and poster points at a file that exists` (resolve relative to the page; skip `http`, `#`, `mailto`)
  - `no page says API Tester` (every text file under `site/`, case-insensitive)
  - `each page links to the other language` (`hreflang` alternates and a visible link)
  - `the film waits for the visitor` (`<video` has `controls`, `preload="none"`, `poster=`, no `autoplay`)
  - `install buttons are plain links` (`#download` href is the releases URL; the Marketplace URL is present)
  - `code samples stay left to right on the Arabic page` (every `<code` and `<pre` there carries `dir="ltr"`)
  - `nothing loads from another site` (no `src=`/`href=` to `http` on `<script>`, `<link rel="stylesheet">`, `<img>`, `<video>`, `<source>`; no `@import` or `url(http` in `site/styles.css`)
- [ ] **Step 2:** `npm test` fails (files missing).
- [ ] **Step 3:** Write both pages with full structure and final copy. Arabic copy in Egyptian Arabic, reusing the film's lines (`s2a`, `s3c`, `s4a`, `s5a`, `s5b`, `s6a`) where they fit.
- [ ] **Step 4:** Tests pass except those waiting on Task 3 and 4 files; note which.

### Task 3: Download-button script

**Files:**
- Create: `site/site.js`
- Test: `test/site.test.js` (add)

**Interfaces:**
- Produces: `pickSetupAsset(release) -> { url: string, version: string } | null`, exported with `module.exports` when `module` exists.

- [ ] **Step 1: Failing tests:**
  - returns `{ url, version: "0.5.1" }` for `{ tag_name: "v0.5.1", assets: [{ name: "Jawab-Setup-0.5.1.exe", browser_download_url: "https://github.com/amahallawy/jawab/releases/download/v0.5.1/Jawab-Setup-0.5.1.exe" }, { name: "latest.yml", ... }] }`
  - returns `null` when no asset matches `/^Jawab-Setup-.+\.exe$/`
  - returns `null` for `null`, `{}`, `{ assets: "x" }`
  - returns `null` when the asset's URL does not start with `https://github.com/amahallawy/jawab/releases/download/`
- [ ] **Step 2:** Run, see them fail.
- [ ] **Step 3:** Implement `pickSetupAsset`, and the browser part: on load, `fetch` the API URL; on a non-null pick set `#download` href and put `v<version>` in `#download-version` with `textContent`; swallow nothing silently: on failure leave the page as it is (the fallback is the design) and `console.info` the reason.
- [ ] **Step 4:** `npm test`, `npm run lint`.
- [ ] **Step 5:** Commit Tasks 2 and 3 once Task 4's files exist.

### Task 4: Media, fonts, brand files

**Files:**
- Create: `site/media/jawab-announcement.mp4` (copy of the 16:9 master), `site/media/poster.jpg` (film end card, 1280 wide), `site/media/social.png` (1200x630), `site/media/desktop.png`, `site/media/vscode.png`, `site/media/mcp.png`, `site/fonts/Alexandria-*.woff2` plus `site/fonts/OFL.txt`, `site/brand/jawab-logo.svg`, `site/brand/jawab-logo-reversed.svg`, `site/brand/icon.svg`, `site/brand/favicon.png`

- [ ] **Step 1:** Copy the film; extract the poster and social image with ffmpeg.
- [ ] **Step 2:** Take fresh screenshots from the current build with seeded demo data in a throwaway data folder (never `%APPDATA%\api-tester\data`): the desktop window with a response, the VS Code view, and a third image for the MCP section. Look at each before using it: no old name, no personal data, no "[Extension Development Host]".
- [ ] **Step 3:** Add Alexandria (variable weight, Arabic and Latin subsets) with its licence text.
- [ ] **Step 4:** `npm test`: the file-exists test passes.

### Task 5: Styling and browser check

**Files:**
- Create: `site/styles.css`
- Modify: `.claude/launch.json` is untracked and local; add a static-server entry for `site/` there, not in the repo.

- [ ] **Step 1:** Write the stylesheet: light stage, three drifting translucent circles in the logo's colours (stopped under `prefers-reduced-motion`), dark window frames for screenshots, logical properties (`margin-inline`, `text-align: start`) so one sheet serves both directions.
- [ ] **Step 2:** Open both pages in the preview at desktop width and at 360 px. Check: no horizontal scroll, buttons stack, film plays, language switch works both ways, keyboard focus is visible, the network log shows no third-party request except the GitHub API call, console is clean.
- [ ] **Step 3:** Commit: `feat: add the landing page (English and Arabic)`.

### Task 6: Deploy workflow

**Files:**
- Create: `.github/workflows/pages.yml`

- [ ] **Step 1:** Workflow: triggers `push` to `main` with `paths: [site/**, .github/workflows/pages.yml]` and `workflow_dispatch`; top-level `permissions: contents: read`; one deploy job with `pages: write`, `id-token: write`, environment `github-pages`, `concurrency: pages`; steps checkout, `actions/configure-pages`, `actions/upload-pages-artifact` with `path: site`, `actions/deploy-pages`. Pin each action to a commit SHA with the version in a comment, as `release.yml` does. Look the current versions up; do not write them from memory.
- [ ] **Step 2:** Commit: `ci: deploy the landing page to GitHub Pages`.

### Task 7: Finish

- [ ] **Step 1:** `npm test`, `npm run lint`, `npm run audit:prod`.
- [ ] **Step 2:** Review the whole diff as the code reviewer (and platform engineer for the workflow).
- [ ] **Step 3:** Push and open the PR `feat(#N): landing page on GitHub Pages`, with a Glossary and a link to AgDR-0009.
- [ ] **Step 4:** Tell the owner what is theirs: read the Arabic copy, switch Pages on, merge.
