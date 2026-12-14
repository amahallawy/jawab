/* global document, window, fetch, console, module, IntersectionObserver, setTimeout, setInterval, clearInterval */
/*
 * The landing page's only script. The "Download for Windows" button is a plain link to the latest release; this
 * asks GitHub which release that is and, when the answer is what we expect, points the button straight at the
 * setup file and shows its version. If anything goes wrong the button stays as it was, which still works.
 */
'use strict';

const LATEST_RELEASE_API = 'https://api.github.com/repos/amahallawy/jawab/releases/latest';
const RELEASE_DOWNLOADS = 'https://github.com/amahallawy/jawab/releases/download/';
const VERSION_TAG = /^v(\d+\.\d+\.\d+)$/;

/**
 * The setup file and version of a GitHub release, or null when the release is not shaped as expected.
 * The answer comes from the network, so nothing in it is trusted: the version must be a plain number, and the
 * address must be exactly the setup file of that version among the Jawab release downloads.
 * @param {unknown} release the parsed JSON of the "latest release" API
 * @returns {{ url: string, version: string } | null}
 */
function pickSetupAsset(release) {
  if (!release || typeof release !== 'object' || !Array.isArray(release.assets)) return null;
  const tag = typeof release.tag_name === 'string' ? VERSION_TAG.exec(release.tag_name) : null;
  if (!tag) return null;
  const expected = RELEASE_DOWNLOADS + 'v' + tag[1] + '/Jawab-Setup-' + tag[1] + '.exe';
  return release.assets.some((a) => a && a.browser_download_url === expected) ? { url: expected, version: tag[1] } : null;
}

async function pointDownloadAtLatest() {
  const link = document.getElementById('download');
  const label = document.getElementById('download-version');
  if (!link || !label) return;
  try {
    const res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('GitHub answered ' + res.status);
    const pick = pickSetupAsset(await res.json());
    if (!pick) throw new Error('the latest release has no setup file');
    link.href = pick.url;
    label.textContent = 'v' + pick.version;
  } catch (err) {
    // Not an error for the visitor: the button keeps its link to the releases page.
    console.info('Download button left as a link to the releases page: ' + (err && err.message));
  }
}

// Blocks that fade and rise in when they scroll into view. The comparison table and the questions stay still.
const REVEAL = '#ways .card, #features > *, #safety .grid li, #install .panel';
const TYPING_MS_PER_CHARACTER = 16;

/**
 * Types the text of a code sample once. The text never leaves the page: it is split into a typed part and a
 * see-through rest (site/styles.css), so the layout, a copy and a screen reader all get the whole sample.
 * @param {Element} code a <code> element that holds only text
 */
function typeOut(code) {
  const text = code.textContent;
  const typed = document.createElement('span');
  const rest = document.createElement('span');
  typed.className = 'typed';
  rest.className = 'untyped';
  rest.textContent = text;
  code.textContent = '';
  code.append(typed, rest);
  code.classList.add('typing');
  let shown = 0;
  const timer = setInterval(() => {
    shown += 1;
    typed.textContent = text.slice(0, shown);
    rest.textContent = text.slice(shown);
    if (shown >= text.length) {
      clearInterval(timer);
      code.classList.remove('typing');
    }
  }, TYPING_MS_PER_CHARACTER);
}

/**
 * Scroll reveals and the typing sample. Only blocks still below the screen are hidden and watched, so nothing
 * the visitor can already see ever blinks out, and without this script (or with reduced motion) nothing is hidden.
 */
function startMotion() {
  if (!('IntersectionObserver' in window) || !window.matchMedia) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const block = entry.target;
      watcher.unobserve(block);
      block.classList.add('in');
      const sample = block.querySelector('pre code');
      if (sample) setTimeout(() => typeOut(sample), 350);
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  for (const block of document.querySelectorAll(REVEAL)) {
    if (block.getBoundingClientRect().top < window.innerHeight) continue;
    // Blocks that share a row arrive one after another.
    const position = [...block.parentElement.children].indexOf(block);
    block.style.setProperty('--delay', Math.min(position, 3) * 0.08 + 's');
    block.classList.add('reveal');
    watcher.observe(block);
  }
}

if (typeof document !== 'undefined') {
  pointDownloadAtLatest();
  startMotion();
}
if (typeof module !== 'undefined') module.exports = { pickSetupAsset };
