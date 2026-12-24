/*
 * The words Jawab's interface shows, in English and Arabic, and how they are put together. The lesson's own words are in
 * lib/lessons.js. UMD-lite: Node gets the exports, the page gets one global, UIText.
 *
 * An entry is a string, or { zero?, one, two, few, many, other } chosen by the number in values.n. {name} is a place for a
 * value; {{name}} is one of Jawab's own variables and is always shown as written.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.UIText = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  // Grouped by area; each key is in both languages.
  var TEXT = {
    en: {
      // General
      'list.separator': ', ',
      // Words used in more than one place
      'common.cancel': 'Cancel',
      'common.close': 'Close',
      'common.confirm': 'Click again to confirm',
      'common.delete': 'Delete',
      'common.dragResize': 'Drag to resize',
      'common.import': 'Import',
      'common.save': 'Save',
      // Top bar
      'topbar.toggleSidebar': 'Toggle sidebar (Ctrl+B)',
      'topbar.versionTitle': 'The version of Jawab you are running',
      'topbar.environment': 'Environment',
      'topbar.environmentTitle': 'Active environment (Globals always apply)',
      'topbar.manage': 'Manage',
      'topbar.importCurl': 'Import cURL',
      'topbar.copyCurl': 'Copy as cURL',
      'topbar.feedback': 'Feedback',
      'topbar.feedbackTitle': "Report a problem or suggest something. Opens Jawab's issue page on GitHub in your browser.",
      // Sidebar
      'sidebar.searchPlaceholder': 'Search name, URL or method',
      // Editor bar
      'editor.unsavedChanges': 'Unsaved changes',
      'editor.unsavedRequest': 'Unsaved request',
      'editor.mcpBannerTitle': 'An MCP client created or changed this request. Check the URL, headers and auth, then save it in the app to clear this notice.',
      // Request line
      'request.method': 'HTTP method',
      'request.urlPlaceholder': 'https://api.example.com/path?query=1  (use {{variables}})',
      'request.send': 'Send',
      'request.saveTitle': 'Save (Ctrl+S)',
      'request.saveAs': 'Save as',
      'request.saveAsTitle': 'Save as (Ctrl+Shift+S)'
    },
    ar: {
      // General
      'list.separator': '، '
    }
  };

  var PLACE = /(\{\{[^{}]*\}\}|\{\w+\})/;
  var ISOLATE_CONTROLS = /[\u2066-\u2069]/g;
  var messages = new WeakSet();
  var plurals = {};

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
  }

  /** A text to be worded later, in whatever language is in use then. */
  function message(key, values) {
    var msg = Object.freeze({ key: key, values: Object.freeze(Object.assign({}, values)) });
    messages.add(msg);
    return msg;
  }

  function isMessage(x) {
    return messages.has(x);
  }

  /** Marks text from lib/ or the system, which is English in both languages. */
  function detail(text) {
    return { detail: String(text) };
  }

  /** The entry for a key, and the language it was found in: the one asked for, else English. */
  function find(lang, key) {
    var inLang = own(TEXT, lang) && own(TEXT[lang], key);
    if (inLang !== undefined) return { lang: lang, entry: inLang };
    var english = own(TEXT.en, key);
    if (english === undefined) throw new Error('No text for key: ' + key);
    return { lang: 'en', entry: english };
  }

  /** The string to use, choosing among an entry's plural forms by n. */
  function form(found, n) {
    var entry = found.entry;
    if (typeof entry === 'string') return entry;
    if (Number(n) === 0 && own(entry, 'zero') !== undefined) return entry.zero;
    var rules = plurals[found.lang] || (plurals[found.lang] = new Intl.PluralRules(found.lang));
    var chosen = own(entry, rules.select(Number(n)));
    return chosen !== undefined ? chosen : entry.other;
  }

  function add(out, text, kind) {
    if (!text) return;
    var last = out[out.length - 1];
    if (kind === 'own' && last && last.kind === 'own') last.text += text; // values stay apart: each is isolated by itself
    else out.push({ text: text, kind: kind });
  }

  function addValue(out, lang, value) {
    if (isMessage(value)) return addMessage(out, lang, value);
    if (Array.isArray(value)) return addList(out, lang, value, 'list.separator');
    if (value !== null && typeof value === 'object') {
      if (Array.isArray(value.items)) return addList(out, lang, value.items, value.separator);
      if (typeof value.detail === 'string') return add(out, value.detail, 'detail');
    }
    add(out, String(value), 'value');
  }

  function addList(out, lang, items, separator) {
    items.forEach(function (item, i) {
      if (i) addMessage(out, lang, message(separator));
      addValue(out, lang, item);
    });
  }

  function addMessage(out, lang, msg) {
    // Splitting on a captured pattern puts the places at the odd positions, so a value is never read for places.
    form(find(lang, msg.key), msg.values.n).split(PLACE).forEach(function (piece, i) {
      var isPlace = i % 2 === 1 && piece.charAt(1) !== '{';
      var value = isPlace ? own(msg.values, piece.slice(1, -1)) : undefined;
      if (value === undefined || value === null) add(out, piece, 'own');
      else addValue(out, lang, value);
    });
  }

  /** The text of a message in pieces: [{ text, kind }], kind being 'own', 'value' or 'detail'. */
  function parts(lang, msg) {
    var out = [];
    addMessage(out, lang, msg);
    return out;
  }

  /**
   * The text of a message as one string, for attributes and <option>. In Arabic each value and detail is isolated, without
   * any isolate controls of its own, which could otherwise end the isolation early.
   */
  function plain(lang, msg) {
    return parts(lang, msg).map(function (part) {
      if (lang !== 'ar' || part.kind === 'own') return part.text;
      return '\u2068' + part.text.replace(ISOLATE_CONTROLS, '') + '\u2069';
    }).join('');
  }

  return { TEXT: TEXT, message: message, isMessage: isMessage, detail: detail, parts: parts, plain: plain };
});
