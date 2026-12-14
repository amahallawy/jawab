// The landing page (site/): keeps the English and Arabic pages in step and guards what the page promises.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pickSetupAsset } = require('../site/site.js');

const SITE = path.join(__dirname, '..', 'site');
const PAGES = { en: path.join(SITE, 'index.html'), ar: path.join(SITE, 'ar', 'index.html') };
const html = Object.fromEntries(Object.entries(PAGES).map(([k, f]) => [k, fs.readFileSync(f, 'utf8')]));
const SECTIONS = ['top', 'film', 'ways', 'features', 'safety', 'install', 'footer'];
const RELEASES = 'https://github.com/amahallawy/jawab/releases/latest';
const MARKETPLACE = 'https://marketplace.visualstudio.com/items?itemName=amahallawy.jawab';

/** Every opening tag of the given name, as written. */
const tags = (src, name) => src.match(new RegExp('<' + name + '\\b[^>]*>', 'gi')) || [];
const attr = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"', 'i')); return m ? m[1] : null; };
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('both pages declare their language and direction', () => {
  assert.match(html.en, /<html lang="en" dir="ltr">/);
  assert.match(html.ar, /<html lang="ar" dir="rtl">/);
});

test('both pages have the same sections in the same order', () => {
  for (const k of ['en', 'ar']) {
    const ids = tags(html[k], '(?:header|section|footer)').map((t) => attr(t, 'id')).filter(Boolean);
    assert.deepStrictEqual(ids, SECTIONS, k);
  }
});

test('both pages have the same tags, ids and classes: only the words differ', () => {
  const shape = (src) => (src.match(/<\/?[a-z][a-z0-9]*[^>]*>/gi) || []).map((t) => {
    const name = /^<\/?[a-z0-9]+/i.exec(t)[0].toLowerCase();
    return name + ['id', 'class'].map((a) => (attr(t, a) ? ' ' + a + '=' + attr(t, a) : '')).join('');
  }).join('\n');
  assert.strictEqual(shape(html.ar), shape(html.en));
});

test('every local href, src and poster points at a file that exists', () => {
  for (const k of ['en', 'ar']) {
    const refs = [...html[k].matchAll(/\s(?:href|src|poster)="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length > 10, k + ': expected links');
    for (const ref of refs) {
      if (/^(https?:|mailto:|#)/.test(ref)) continue;
      const clean = ref.split('#')[0].split('?')[0];
      let target = path.resolve(path.dirname(PAGES[k]), clean);
      if (clean.endsWith('/')) target = path.join(target, 'index.html');
      assert.ok(target.startsWith(SITE + path.sep), k + ': ' + ref + ' leaves site/');
      assert.ok(fs.existsSync(target) && fs.statSync(target).isFile(), k + ': ' + ref + ' is missing');
    }
  }
});

test('no file on the site carries the old name', () => {
  for (const f of walk(SITE).filter((f) => /\.(html|css|js|svg|txt)$/.test(f))) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /api[ -]?tester/i, path.relative(SITE, f));
  }
});

test('each page links to the other language', () => {
  assert.match(html.en, /<link rel="alternate" hreflang="ar" href="[^"]+">/);
  assert.match(html.ar, /<link rel="alternate" hreflang="en" href="[^"]+">/);
  assert.ok(tags(html.en, 'a').some((t) => attr(t, 'href') === 'ar/' && attr(t, 'lang') === 'ar'));
  assert.ok(tags(html.ar, 'a').some((t) => attr(t, 'href') === '../' && attr(t, 'lang') === 'en'));
});

test('the film waits for the visitor', () => {
  for (const k of ['en', 'ar']) {
    const video = tags(html[k], 'video');
    assert.strictEqual(video.length, 1, k);
    assert.match(video[0], /\scontrols\b/);
    assert.strictEqual(attr(video[0], 'preload'), 'none');
    assert.ok(attr(video[0], 'poster'));
    assert.doesNotMatch(video[0], /autoplay/i);
  }
});

test('install buttons are plain links that work without the script', () => {
  for (const k of ['en', 'ar']) {
    const download = tags(html[k], 'a').filter((t) => attr(t, 'id') === 'download');
    assert.strictEqual(download.length, 1, k);
    assert.strictEqual(attr(download[0], 'href'), RELEASES);
    assert.ok(tags(html[k], 'a').some((t) => attr(t, 'href') === MARKETPLACE), k);
    assert.match(html[k], /id="download-version"/);
  }
});

test('code and addresses stay left to right on the Arabic page', () => {
  const code = [...tags(html.ar, 'code'), ...tags(html.ar, 'pre')];
  assert.ok(code.length > 0);
  for (const t of code) assert.strictEqual(attr(t, 'dir'), 'ltr', t);
});

// The one off-site request is the script's call to the GitHub API (site/site.js); no file the page shows comes from elsewhere.
test('no asset loads from another site', () => {
  for (const k of ['en', 'ar']) {
    for (const name of ['script', 'img', 'video', 'source', 'iframe']) {
      for (const t of tags(html[k], name)) {
        for (const a of ['src', 'poster', 'srcset']) assert.doesNotMatch(attr(t, a) || '', /(^|[\s,])(https?:)?\/\//, k + ': ' + t);
      }
    }
    for (const t of tags(html[k], 'link').filter((t) => /stylesheet|icon|preload/.test(attr(t, 'rel') || ''))) {
      assert.doesNotMatch(attr(t, 'href') || '', /^(https?:)?\/\//, k + ': ' + t);
    }
    assert.strictEqual(tags(html[k], 'iframe').length, 0);
    assert.doesNotMatch(html[k], /<style\b|\sstyle="|\son[a-z]+="/i, k + ': no inline styles or handlers');
  }
  const css = fs.readFileSync(path.join(SITE, 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /@import|url\(\s*["']?(https?:)?\/\//i);
});

test('every image has alt text', () => {
  for (const k of ['en', 'ar']) {
    for (const t of tags(html[k], 'img')) {
      // Only the footer icon is decoration (empty alt); every other image says what it shows.
      if (/icon\.svg$/.test(attr(t, 'src'))) assert.strictEqual(attr(t, 'alt'), '', k + ': ' + t);
      else assert.ok((attr(t, 'alt') || '').trim().length > 0, k + ': ' + t);
    }
  }
});

const asset = (name, url) => ({ name, browser_download_url: url });
const BASE = 'https://github.com/amahallawy/jawab/releases/download/';

test('pickSetupAsset finds the setup file and the version', () => {
  const release = { tag_name: 'v0.5.1', assets: [asset('latest.yml', BASE + 'v0.5.1/latest.yml'), asset('Jawab-Setup-0.5.1.exe', BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe'), asset('Jawab-Setup-0.5.1.exe.blockmap', BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe.blockmap')] };
  assert.deepStrictEqual(pickSetupAsset(release), { url: BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe', version: '0.5.1' });
});

test('pickSetupAsset returns null when there is no setup file', () => {
  assert.strictEqual(pickSetupAsset({ tag_name: 'v0.5.1', assets: [asset('jawab-0.5.1.vsix', BASE + 'v0.5.1/jawab-0.5.1.vsix')] }), null);
  assert.strictEqual(pickSetupAsset({ tag_name: 'v0.5.1', assets: [] }), null);
});

test('pickSetupAsset returns null for anything that is not a release', () => {
  for (const bad of [null, undefined, {}, 'x', 5, { assets: 'x' }, { tag_name: 'v1.0.0' }, { tag_name: 5, assets: [asset('Jawab-Setup-1.0.0.exe', BASE + 'v1.0.0/Jawab-Setup-1.0.0.exe')] }, { tag_name: 'v1.0.0', assets: [null, 5, {}] }]) {
    assert.strictEqual(pickSetupAsset(bad), null);
  }
});

test('pickSetupAsset refuses a download address outside the Jawab releases', () => {
  for (const url of ['https://evil.example/Jawab-Setup-0.5.1.exe', 'http://github.com/amahallawy/jawab/releases/download/v0.5.1/Jawab-Setup-0.5.1.exe', 'https://github.com/amahallawy/jawab/releases/download/../../../other/x.exe', 'javascript:alert(1)', 5]) {
    assert.strictEqual(pickSetupAsset({ tag_name: 'v0.5.1', assets: [asset('Jawab-Setup-0.5.1.exe', url)] }), null, String(url));
  }
});

test('pickSetupAsset refuses a setup file that is not the one for the release version', () => {
  const old = [asset('Jawab-Setup-0.1.0.exe', BASE + 'v0.1.0/Jawab-Setup-0.1.0.exe')];
  assert.strictEqual(pickSetupAsset({ tag_name: 'v9.9.9', assets: old }), null);
  for (const url of [BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe?x=1', BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe\n', BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe#x']) {
    assert.strictEqual(pickSetupAsset({ tag_name: 'v0.5.1', assets: [asset('Jawab-Setup-0.5.1.exe', url)] }), null, JSON.stringify(url));
  }
});

test('pickSetupAsset refuses a version that is not a plain version number', () => {
  const a = [asset('Jawab-Setup-0.5.1.exe', BASE + 'v0.5.1/Jawab-Setup-0.5.1.exe')];
  assert.strictEqual(pickSetupAsset({ tag_name: 'v<b>1</b>', assets: a }), null);
  assert.strictEqual(pickSetupAsset({ tag_name: 'latest', assets: a }), null);
});
