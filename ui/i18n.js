/*
 * Puts the words of ui/text.js on the page, and rewrites them where they are when the language changes. Page globals:
 * T, asDetail, setText, setProp, I18n.
 *
 * An element that shows a message carries data-t and remembers, on itself (el.i18n), the messages and what was written for
 * them. There is no list of elements: one that is removed takes its messages with it. An element out of the document while
 * the language changes is not rewritten; ui/ never puts a removed element back, it builds a new one.
 */
(function () {
  var lang = 'en';
  var listeners = [];

  function nodesFor(el, msg) {
    if (lang === 'ar' && el.tagName !== 'OPTION') { // an <option> holds text only, so plain() does the isolating there
      return UIText.parts(lang, msg).map(function (part) {
        if (part.kind === 'own') return document.createTextNode(part.text);
        var bdi = document.createElement('bdi');
        if (part.kind === 'detail') { bdi.lang = 'en'; bdi.dir = 'ltr'; }
        bdi.textContent = part.text;
        return bdi;
      });
    }
    var text = UIText.plain(lang, msg);
    return text ? [document.createTextNode(text)] : [];
  }

  /** Writes a message's words, leaving the DOM alone when they are there already. Returns what to remember. */
  function writeText(el, msg) {
    var next = nodesFor(el, msg), now = el.childNodes;
    var same = now.length === next.length && next.every(function (node, i) { return node.isEqualNode(now[i]); });
    if (!same) el.replaceChildren.apply(el, next);
    var nodes = Array.prototype.slice.call(el.childNodes);
    return { msg: msg, nodes: nodes, text: el.textContent };
  }

  function writeProp(el, name, msg) {
    var value = UIText.plain(lang, msg);
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
    return { msg: msg, value: value };
  }

  /**
   * False once something else has written other content, which then stays: whoever writes last wins. (The same words written
   * again cannot be told apart, and need not be.)
   */
  function untouched(el, was) {
    return el.childNodes.length === was.nodes.length && was.nodes.every(function (node, i) { return el.childNodes[i] === node; }) &&
      el.textContent === was.text;
  }

  function bound(el) {
    if (!el.i18n) { el.i18n = { text: null, props: {} }; el.setAttribute('data-t', ''); }
    return el.i18n;
  }

  function unmarkIfEmpty(el) {
    if (el.i18n.text || Object.keys(el.i18n.props).length) return;
    delete el.i18n;
    el.removeAttribute('data-t');
  }

  /** content is a message or a string. A string removes any earlier message from the element's words. */
  function setText(el, content) {
    if (UIText.isMessage(content)) { bound(el).text = writeText(el, content); return; }
    el.textContent = content === null || content === undefined ? '' : content;
    if (el.i18n) { el.i18n.text = null; unmarkIfEmpty(el); }
  }

  /** As setText, for an attribute: title, placeholder, alt, aria-label. */
  function setProp(el, name, content) {
    if (UIText.isMessage(content)) { bound(el).props[name] = writeProp(el, name, content); return; }
    el.setAttribute(name, content === null || content === undefined ? '' : content);
    if (el.i18n) { delete el.i18n.props[name]; unmarkIfEmpty(el); }
  }

  function rewrite(el) {
    var b = el.i18n;
    if (!b) return; // a clone has the attribute but no messages
    if (b.text) b.text = untouched(el, b.text) ? writeText(el, b.text.msg) : null;
    Object.keys(b.props).forEach(function (name) {
      if (el.getAttribute(name) === b.props[name].value) b.props[name] = writeProp(el, name, b.props[name].msg);
      else delete b.props[name];
    });
    unmarkIfEmpty(el);
  }

  function set(next) {
    var before = lang;
    lang = next === 'ar' ? 'ar' : 'en';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-t]').forEach(rewrite);
    if (lang !== before) listeners.forEach(function (fn) { fn(lang); });
  }

  window.T = UIText.message;
  window.asDetail = UIText.detail;
  window.setText = setText;
  window.setProp = setProp;
  window.I18n = { lang: function () { return lang; }, set: set, onChange: function (fn) { listeners.push(fn); } };

  // index.html keeps its English words and names their keys; binding them changes nothing on screen.
  ['text', 'title', 'placeholder', 'aria-label'].forEach(function (name) {
    document.querySelectorAll('[data-t-' + name + ']').forEach(function (el) {
      var msg = UIText.message(el.getAttribute('data-t-' + name));
      if (name === 'text') setText(el, msg); else setProp(el, name, msg);
    });
  });
})();
