/* Body formatting helpers: JSON beautify/tokenize, XML/HTML indent, human sizes. Pure, no DOM. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  /**
   * Formatted text is never allowed to grow past this many characters. Every line is indented by its depth, so
   * a small but deeply nested body (a few KB of "[") would otherwise format into hundreds of megabytes: the window
   * froze, or the string could not be built at all. Past the limit the caller gets the text as it came.
   */
  var MAX_FORMATTED_CHARS = 8 * 1024 * 1024;
  var TOO_LARGE = 'Too large to format: nested too deeply, or too long once indented';

  /**
   * Re-indent JSON text without parsing it into values (keeps number lexemes and key order intact).
   * {{var}} tokens outside strings are passed through. Returns {ok, text, error}; when the result would pass
   * MAX_FORMATTED_CHARS it is {ok:false, text: src, error}.
   */
  function formatJson(src, indent) {
    indent = indent || '  ';
    var out = '', san = '', depth = 0, i = 0, n = src.length, tooLarge = false;
    function nl() {
      if (out.length + 1 + depth * indent.length > MAX_FORMATTED_CHARS) { tooLarge = true; return ''; }
      return '\n' + indent.repeat(depth);
    }
    function nextNonWs(j) { while (j < n && /\s/.test(src[j])) j++; return j; }
    while (i < n) {
      var c = src[i];
      if (c === '"') {
        var j = i + 1;
        while (j < n && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
        var s = src.slice(i, j + 1);
        out += s; san += s; i = j + 1;
      } else if (c === '{' && src[i + 1] === '{') {
        var end = src.indexOf('}}', i);
        if (end < 0) { out += c; san += c; i++; continue; }
        out += src.slice(i, end + 2); san += '0'; i = end + 2;
      } else if (c === '{' || c === '[') {
        var k = nextNonWs(i + 1);
        out += c; san += c;
        if (src[k] === (c === '{' ? '}' : ']')) { out += src[k]; san += src[k]; i = k + 1; }
        else { depth++; out += nl(); i++; }
      } else if (c === '}' || c === ']') {
        depth = Math.max(0, depth - 1); out += nl() + c; san += c; i++;
      } else if (c === ',') { out += ',' + nl(); san += c; i++; }
      else if (c === ':') { out += ': '; san += c; i++; }
      else if (/\s/.test(c)) { i++; }
      else { out += c; san += c; i++; }
      if (tooLarge) return { ok: false, text: src, error: TOO_LARGE };
    }
    try { JSON.parse(san); } catch (e) { return { ok: false, text: src, error: e.message }; }
    return { ok: true, text: out };
  }

  /** Split pretty JSON into [{t, v}] where t in key|string|number|bool|null|punct|text. */
  function tokenizeJson(text) {
    var re = /("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],:])/g;
    var out = [], last = 0, m;
    function plain(s) { if (s) out.push({ t: 'text', v: s }); }
    while ((m = re.exec(text))) {
      plain(text.slice(last, m.index));
      last = re.lastIndex;
      if (m[1] !== undefined) {
        var after = /^\s*:/.test(text.slice(last, last + 64));
        out.push({ t: after ? 'key' : 'string', v: m[1] });
      } else if (m[2] !== undefined) out.push({ t: 'number', v: m[2] });
      else if (m[3] !== undefined) out.push({ t: 'bool', v: m[3] });
      else if (m[4] !== undefined) out.push({ t: 'null', v: m[4] });
      else out.push({ t: 'punct', v: m[5] });
    }
    plain(text.slice(last));
    return out;
  }

  var VOID = /^<(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i;

  /**
   * Split markup into comments, CDATA sections, tags and text runs, in one pass.
   * (A single regex with lazy "<!--...-->" and "<[^>]+>" alternatives did this before; on a body with many unclosed
   * "<!--" or "<" it searched to the end of the text from each of them, which took minutes on a few hundred KB.)
   * A "<" that starts none of those (no ">" after it, or "<>") stays in the text.
   */
  function xmlTokens(src) {
    var tokens = [], n = src.length, i = 0;
    var noComment = false, noCdata = false, noGt = false; // once a closer is not found from some position, it is not there later either
    while (i < n) {
      if (src[i] !== '<') {
        var lt = src.indexOf('<', i);
        if (lt < 0) lt = n;
        tokens.push(src.slice(i, lt)); i = lt;
        continue;
      }
      var end = -1;
      if (!noComment && src.startsWith('<!--', i)) {
        end = src.indexOf('-->', i + 4);
        if (end < 0) noComment = true; else end += 3;
      }
      if (end < 0 && !noCdata && src.startsWith('<![CDATA[', i)) {
        end = src.indexOf(']]>', i + 9);
        if (end < 0) noCdata = true; else end += 3;
      }
      if (end < 0 && !noGt) {
        var gt = src.indexOf('>', i + 1);
        if (gt < 0) noGt = true; else if (gt > i + 1) end = gt + 1;
      }
      if (end < 0) { // not markup: this "<" and the text after it, up to the next "<"
        var next = src.indexOf('<', i + 1);
        end = next < 0 ? n : next;
      }
      tokens.push(src.slice(i, end)); i = end;
    }
    return tokens;
  }

  /** Text of a node on one line: line breaks, with the spaces around them, become a single space. */
  function oneLine(txt) {
    if (txt.indexOf('\n') < 0) return txt;
    return txt.split('\n').map(function (p) { return p.trim(); }).filter(function (p) { return p !== ''; }).join(' ');
  }

  /** Best-effort XML/HTML indenter. Returns src unchanged when the result would pass MAX_FORMATTED_CHARS (see there). */
  function formatXml(src, indent) {
    indent = indent || '  ';
    var tokens = xmlTokens(src);
    var lines = [], depth = 0, rawUntil = null, size = 0, tooLarge = false;
    function add(pre, text) { // one output line; the indent is only built while the total stays under the limit
      size += pre * indent.length + text.length + 1;
      if (size > MAX_FORMATTED_CHARS) { tooLarge = true; return; }
      lines.push((pre ? indent.repeat(pre) : '') + text);
    }
    for (var i = 0; i < tokens.length && !tooLarge; i++) {
      var t = tokens[i];
      if (rawUntil) { // inside <script>/<style>/<pre>: keep verbatim
        if (new RegExp('^</' + rawUntil + '\\s*>', 'i').test(t)) { rawUntil = null; depth--; add(Math.max(0, depth), t); }
        else add(0, t.replace(/^\n+/, '').trimEnd());
        continue;
      }
      if (t[0] !== '<' || t.length === 1 || t[t.length - 1] !== '>') { // text (a stray "<" included)
        var txt = t.trim();
        if (txt) add(Math.max(0, depth), oneLine(txt));
        continue;
      }
      if (/^<\//.test(t)) { depth--; add(Math.max(0, depth), t); continue; }
      if (/^<(!|\?)/.test(t) || /\/>$/.test(t) || VOID.test(t)) { add(Math.max(0, depth), t); continue; }
      var nm = /^<([\w:-]+)/.exec(t);
      var close = nm && tokens[i + 2] && new RegExp('^</' + nm[1] + '\\s*>', 'i').test(tokens[i + 2]);
      if (close && tokens[i + 1] && tokens[i + 1][0] !== '<' && tokens[i + 1].trim() && tokens[i + 1].trim().indexOf('\n') < 0) {
        add(Math.max(0, depth), t + tokens[i + 1].trim() + tokens[i + 2]); i += 2; continue;
      }
      add(Math.max(0, depth), t);
      depth++;
      if (nm && /^(script|style|pre|textarea)$/i.test(nm[1])) rawUntil = nm[1];
    }
    return tooLarge ? src : lines.join('\n');
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(bytes < 10240 ? 2 : 1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  return { formatJson: formatJson, tokenizeJson: tokenizeJson, formatXml: formatXml, formatSize: formatSize, MAX_FORMATTED_CHARS: MAX_FORMATTED_CHARS };
});
