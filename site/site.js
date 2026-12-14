/* global document, fetch, console, module */
/*
 * The landing page's only script. The "Download for Windows" button is a plain link to the latest release; this
 * asks GitHub which release that is and, when the answer is what we expect, points the button straight at the
 * setup file and shows its version. If anything goes wrong the button stays as it was, which still works.
 */
'use strict';

const LATEST_RELEASE_API = 'https://api.github.com/repos/amahallawy/jawab/releases/latest';
const SETUP_URL = /^https:\/\/github\.com\/amahallawy\/jawab\/releases\/download\/v\d+\.\d+\.\d+\/Jawab-Setup-\d+\.\d+\.\d+\.exe$/;
const VERSION_TAG = /^v(\d+\.\d+\.\d+)$/;

/**
 * The setup file and version of a GitHub release, or null when the release is not shaped as expected.
 * The answer comes from the network, so nothing in it is trusted: the address must be a Jawab release download
 * and the version a plain number.
 * @param {unknown} release the parsed JSON of the "latest release" API
 * @returns {{ url: string, version: string } | null}
 */
function pickSetupAsset(release) {
  if (!release || typeof release !== 'object' || !Array.isArray(release.assets)) return null;
  const tag = typeof release.tag_name === 'string' ? VERSION_TAG.exec(release.tag_name) : null;
  if (!tag) return null;
  for (const a of release.assets) {
    if (a && typeof a.browser_download_url === 'string' && SETUP_URL.test(a.browser_download_url)) {
      return { url: a.browser_download_url, version: tag[1] };
    }
  }
  return null;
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

if (typeof document !== 'undefined') pointDownloadAtLatest();
if (typeof module !== 'undefined') module.exports = { pickSetupAsset };
