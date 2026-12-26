// The landing page (site/): keeps the English and Arabic pages in step and guards what the page promises.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pickSetupAsset } = require('../site/site.js');
const { LESSON, LEARN_TEXT } = require('../lib/lessons.js');
const { TEXT } = require('../ui/text.js');

const SITE = path.join(__dirname, '..', 'site');
const PAGES = { en: path.join(SITE, 'index.html'), ar: path.join(SITE, 'ar', 'index.html') };
const html = Object.fromEntries(Object.entries(PAGES).map(([k, f]) => [k, fs.readFileSync(f, 'utf8')]));
const SECTIONS = ['top', 'lesson', 'film', 'ways', 'features', 'compare', 'safety', 'install', 'faq', 'footer'];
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
  for (const f of walk(SITE).filter((f) => /\.(html|css|js|svg|txt|xml)$/.test(f))) {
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

test('motion is off for visitors who ask for reduced motion, and nothing is hidden without the script', () => {
  const css = fs.readFileSync(path.join(SITE, 'styles.css'), 'utf8');
  /** The body of an @media block, and whatever follows its closing brace. */
  const block = (query) => {
    const start = css.indexOf('@media ' + query + ' {');
    assert.ok(start >= 0, query);
    const open = css.indexOf('{', start);
    let depth = 1, i = open + 1;
    for (; depth > 0 && i < css.length; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
    assert.strictEqual(depth, 0, query + ' is not closed');
    return { body: css.slice(open + 1, i - 1), after: css.slice(i) };
  };
  const reduced = block('(prefers-reduced-motion: reduce)');
  assert.strictEqual(reduced.after.trim(), '', 'the reduced-motion block is the last thing in the stylesheet, so it wins');
  for (const needle of ['.hero > *', '#film video', '.reveal', '.untyped', 'animation: none', 'color: inherit']) {
    assert.ok(reduced.body.includes(needle), 'reduced motion: ' + needle);
  }
  // Paper never scrolls a block into view, so print must show them all.
  const print = block('print');
  for (const needle of ['.reveal', 'opacity: 1', '.untyped', 'animation: none']) assert.ok(print.body.includes(needle), 'print: ' + needle);
  const js = fs.readFileSync(path.join(SITE, 'site.js'), 'utf8');
  assert.match(js, /prefers-reduced-motion: reduce/);
  // The hidden states exist only as classes the script adds: the pages themselves never carry them.
  for (const k of ['en', 'ar']) assert.doesNotMatch(html[k], /class="[^"]*\b(reveal|untyped|typing)\b/, k);
});

test('every file the stylesheet points at exists', () => {
  const css = fs.readFileSync(path.join(SITE, 'styles.css'), 'utf8');
  const refs = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
  assert.ok(refs.length >= 9, 'two fonts and seven icons');
  for (const ref of refs) assert.ok(fs.existsSync(path.join(SITE, ref)), ref + ' is missing');
});

// The lesson and the Arabic interface are what the pages lead with (#157).
test('both pages lead with the lesson, pictured in their own language, and with VS Code', () => {
  for (const k of ['en', 'ar']) {
    const section = /<section id="lesson"[^>]*>([\s\S]*?)<\/section>/.exec(html[k])[1];
    assert.ok(tags(section, 'img').some((t) => attr(t, 'src').endsWith('media/lesson-' + k + '.webp')), k);
    assert.strictEqual((section.match(/<li>/g) || []).length, LESSON.steps.length, k + ': one line per lesson step');
    const primary = tags(html[k], 'a').filter((t) => /\bprimary\b/.test(attr(t, 'class') || ''));
    assert.deepStrictEqual(primary.map((t) => attr(t, 'href')), [MARKETPLACE], k);
  }
  // Both pages name the lesson, its tab and its button by the words the interface shows.
  const named = (re, k) => [...html[k].matchAll(re)].map((m) => m[1]);
  const tabs = { en: named(/the (\S+) tab\b/g, 'en'), ar: named(/تاب «([^»]+)»/g, 'ar') };
  for (const k of ['en', 'ar']) {
    assert.ok(tabs[k].length >= 4, k + ': lesson section, install note, answer and its structured data');
    for (const tab of tabs[k]) assert.strictEqual(tab, TEXT[k]['sidebar.learn'], k);
    const [open, close] = k === 'ar' ? ['«', '»'] : ['“', '”'];
    for (const words of [LESSON.title[k], LEARN_TEXT[k].start]) assert.ok(html[k].includes(open + words + close), k + ': ' + words);
  }
});

// The icons are Flaticon's, free only with a credit: the page must keep it, and the folder must say they are not MIT.
test('the icons keep the credit their licence requires', () => {
  for (const k of ['en', 'ar']) {
    const footer = /<footer id="footer">([\s\S]*?)<\/footer>/.exec(html[k])[1];
    assert.match(footer, /<a href="https:\/\/www\.magnific\.com" title="Magnific">Magnific<\/a>/, k);
    assert.match(footer, /<a href="https:\/\/www\.flaticon\.com\/" title="Flaticon">www\.flaticon\.com<\/a>/, k);
  }
  const note = fs.readFileSync(path.join(SITE, 'icons', 'LICENSE.md'), 'utf8');
  assert.match(note, /Flaticon/);
  assert.match(note, /not .*MIT/i);
  const icons = fs.readdirSync(path.join(SITE, 'icons')).filter((f) => f.endsWith('.png'));
  assert.strictEqual(icons.length, 7);
  for (const f of icons) assert.ok(note.includes(f), f + ' is not listed in the licence note');
});

/** The page's structured data (the one JSON-LD block), as a list of things by type. */
const structured = (src) => {
  const blocks = [...src.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.strictEqual(blocks.length, 1);
  return JSON.parse(blocks[0][1])['@graph'];
};
const PAGE_URL = { en: 'https://amahallawy.github.io/jawab/', ar: 'https://amahallawy.github.io/jawab/ar/' };

test('structured data describes the software, the film and the questions', () => {
  for (const k of ['en', 'ar']) {
    const graph = structured(html[k]);
    assert.deepStrictEqual(graph.map((g) => g['@type']), ['SoftwareApplication', 'VideoObject', 'FAQPage'], k);
    const app = graph[0];
    assert.strictEqual(app.url, PAGE_URL[k]);
    assert.strictEqual(app.offers.price, '0');
    assert.strictEqual(app.operatingSystem, 'Windows');
    // Every address in it that points at this site must be a file the site has.
    for (const url of JSON.stringify(graph).match(/https:\/\/amahallawy\.github\.io\/jawab\/[^"]*/g)) {
      const rel = url.slice(PAGE_URL.en.length).split('#')[0];
      const target = path.join(SITE, rel === '' || rel.endsWith('/') ? rel + 'index.html' : rel);
      assert.ok(fs.existsSync(target), k + ': ' + url + ' is missing');
    }
  }
});

test('the questions in the structured data are the ones on the page, word for word', () => {
  for (const k of ['en', 'ar']) {
    const section = /<section id="faq">([\s\S]*?)<\/section>/.exec(html[k])[1];
    const shown = [...section.matchAll(/<h3>([^<]+)<\/h3>\s*<p>([^<]+)<\/p>/g)].map((m) => [m[1], m[2]]);
    assert.ok(shown.length >= 5, k);
    assert.strictEqual((section.match(/<h3>/g) || []).length, shown.length, k + ': an answer holds markup, so it cannot be compared');
    const declared = structured(html[k])[2].mainEntity.map((q) => [q.name, q.acceptedAnswer.text]);
    assert.deepStrictEqual(declared, shown, k);
  }
});

test('the comparison says when it was checked and names its sources', () => {
  for (const k of ['en', 'ar']) {
    const section = /<section id="compare">([\s\S]*?)<\/section>/.exec(html[k])[1];
    assert.match(section, /14 (December|ديسمبر) 2026/, k);
    assert.ok(section.includes('postman.com'), k + ': no source on postman.com');
    assert.strictEqual((section.match(/<tr>/g) || []).length, 14, k + ': header row plus 13 rows');
    assert.strictEqual((section.match(/<t[dh]\b/g) || []).length, 14 * 3, k + ': every row has three cells');
  }
});

test('titles and descriptions fit what search results show', () => {
  for (const k of ['en', 'ar']) {
    const title = /<title>([^<]+)<\/title>/.exec(html[k])[1];
    const description = attr(tags(html[k], 'meta').find((t) => attr(t, 'name') === 'description'), 'content');
    assert.ok(title.length >= 30 && title.length <= 70, k + ': title is ' + title.length + ' characters');
    assert.ok(description.length >= 100 && description.length <= 160, k + ': description is ' + description.length + ' characters');
    assert.ok(tags(html[k], 'link').some((t) => attr(t, 'rel') === 'canonical' && attr(t, 'href') === PAGE_URL[k]), k);
    assert.ok(tags(html[k], 'link').some((t) => attr(t, 'hreflang') === 'x-default' && attr(t, 'href') === PAGE_URL.en), k);
    assert.strictEqual(tags(html[k], 'h1').length, 1, k + ': one h1');
  }
});

test('the sitemap and llms.txt list both pages', () => {
  const sitemap = fs.readFileSync(path.join(SITE, 'sitemap.xml'), 'utf8');
  assert.deepStrictEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), [PAGE_URL.en, PAGE_URL.ar]);
  const llms = fs.readFileSync(path.join(SITE, 'llms.txt'), 'utf8');
  assert.match(llms, /^# Jawab\r?\n/); // a Windows checkout may hold CRLF
  for (const url of Object.values(PAGE_URL)) assert.ok(llms.includes('(' + url + ')'), url);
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
