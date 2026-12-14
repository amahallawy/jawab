/* Body formatting helpers: JSON beautify/tokenize, XML/HTML indent, human sizes. Pure, no DOM. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  /**
   * Formatted text is not allowed to grow past this many characters, or past OUTPUT_PER_INPUT times the source when
   * that is more (a long ordinary body only grows a few times; see outputLimit). Every line is indented by its depth,
   * so a small but deeply nested body (a few KB of "[") would otherwise format into hundreds of megabytes: the window
   * froze, or the string could not be built at all. Past the limit the caller gets the text as it came.
   */
  var MAX_FORMATTED_CHARS = 8 * 1024 * 1024;
  var OUTPUT_PER_INPUT = 4;
  var TOO_LARGE = 'Too large to format: nested too deeply, or too long once indented';
  function outputLimit(src) { return Math.max(MAX_FORMATTED_CHARS, OUTPUT_PER_INPUT * src.length); }

  /**
   * Re-indent JSON text without parsing it into values (keeps number lexemes and key order intact).
   * {{var}} tokens outside strings are passed through. Returns {ok, text, error}; when the result would pass
   * the output limit it is {ok:false, tooLarge:true, text: src, error}.
   */
  function formatJson(src, indent) {
    indent = String(indent || '  ');
    var out = '', san = '', depth = 0, i = 0, n = src.length, tooLarge = false, limit = outputLimit(src);
    var noVarEnd = false; // no "}}" from here on: without this, every "{{" of a body that has none searched to the end again
    function nl() {
      if (out.length + 1 + depth * indent.length > limit) { tooLarge = true; return ''; }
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
        var end = noVarEnd ? -1 : src.indexOf('}}', i);
        if (end < 0) { noVarEnd = true; out += c; san += c; i++; continue; }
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
      if (tooLarge) return { ok: false, tooLarge: true, text: src, error: TOO_LARGE };
    }
    try { JSON.parse(san); } catch (e) { return { ok: false, text: src, error: e.message }; }
    return { ok: true, text: out };
  }

  /**
   * Split pretty JSON into [{t, v}] where t in key|string|number|bool|null|punct|text.
   * Strings are read by hand, not by a regex: "(?:\\.|[^"\\])*" started over from every quote of a string that never
   * closes, which took minutes on a body full of them. A quote that opens no string stays in the plain text.
   */
  function tokenizeJson(text) {
    var re = /(")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],:])/g;
    var out = [], last = 0, m, n = text.length;
    // A string that did not close failed at this index (a backslash before a line break, or the end of the text). Every
    // later quote before that index sits inside the same run and fails at the same place, so it is not read again.
    var failAt = -1;
    function plain(s) { if (s) out.push({ t: 'text', v: s }); }
    /** Index after the closing quote of the string that opens at `from`, or -1 (failAt is then set). */
    function stringEnd(from) {
      var j = from + 1;
      while (j < n) {
        var c = text[j];
        if (c === '"') return j + 1;
        if (c !== '\\') { j++; continue; }
        var e = text[j + 1];
        if (e === undefined || e === '\n' || e === '\r' || e === '\u2028' || e === '\u2029') { failAt = j; return -1; } // an escape does not reach over a line break
        j += 2;
      }
      failAt = n;
      return -1;
    }
    while ((m = re.exec(text))) {
      if (m[1] !== undefined) {
        var end = m.index < failAt ? -1 : stringEnd(m.index);
        if (end < 0) continue; // not a string: the quote is plain text, carried by the next plain() call
        plain(text.slice(last, m.index));
        last = re.lastIndex = end;
        var after = /^\s*:/.test(text.slice(last, last + 64));
        out.push({ t: after ? 'key' : 'string', v: text.slice(m.index, end) });
        continue;
      }
      plain(text.slice(last, m.index));
      last = re.lastIndex;
      if (m[2] !== undefined) out.push({ t: 'number', v: m[2] });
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
   * -> {tokens: [string], markup: [boolean]}: markup[k] says whether tokens[k] is a comment, CDATA section or tag.
   */
  function xmlTokens(src) {
    var tokens = [], markup = [], n = src.length, i = 0;
    var noComment = false, noCdata = false, noGt = false; // once a closer is not found from some position, it is not there later either
    while (i < n) {
      if (src[i] !== '<') {
        var lt = src.indexOf('<', i);
        if (lt < 0) lt = n;
        tokens.push(src.slice(i, lt)); markup.push(false); i = lt;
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
      var isMarkup = end >= 0;
      if (!isMarkup) { // this "<" and the text after it, up to the next "<"
        var next = src.indexOf('<', i + 1);
        end = next < 0 ? n : next;
      }
      tokens.push(src.slice(i, end)); markup.push(isMarkup); i = end;
    }
    return { tokens: tokens, markup: markup };
  }

  /** Text of a node on one line: line breaks, with the spaces around them, become a single space. */
  function oneLine(txt) {
    if (txt.indexOf('\n') < 0) return txt;
    return txt.split('\n').map(function (p) { return p.trim(); }).filter(function (p) { return p !== ''; }).join(' ');
  }

  /** Best-effort XML/HTML indenter. Returns src unchanged when the result would pass the output limit (see MAX_FORMATTED_CHARS). */
  function formatXml(src, indent) {
    indent = String(indent || '  ');
    var split = xmlTokens(src), tokens = split.tokens, markup = split.markup;
    var lines = [], depth = 0, rawUntil = null, size = 0, tooLarge = false, limit = outputLimit(src);
    function add(pre, text) { // one output line; the indent is only built while the total stays under the limit
      size += pre * indent.length + text.length + 1;
      if (size > limit) { tooLarge = true; return; }
      lines.push((pre ? indent.repeat(pre) : '') + text);
    }
    for (var i = 0; i < tokens.length && !tooLarge; i++) {
      var t = tokens[i];
      if (rawUntil) { // inside <script>/<style>/<pre>: keep verbatim
        if (new RegExp('^</' + rawUntil + '\\s*>', 'i').test(t)) { rawUntil = null; depth--; add(Math.max(0, depth), t); }
        else add(0, t.replace(/^\n+/, '').trimEnd());
        continue;
      }
      if (!markup[i]) { // text (a stray "<" included)
        var txt = t.trim();
        if (txt) add(Math.max(0, depth), oneLine(txt));
        continue;
      }
      if (/^<\//.test(t)) { depth--; add(Math.max(0, depth), t); continue; }
      if (/^<(!|\?)/.test(t) || /\/>$/.test(t) || VOID.test(t)) { add(Math.max(0, depth), t); continue; }
      var nm = /^<([\w:-]+)/.exec(t);
      var close = nm && tokens[i + 2] && new RegExp('^</' + nm[1] + '\\s*>', 'i').test(tokens[i + 2]);
      if (close && tokens[i + 1] && !markup[i + 1] && tokens[i + 1].trim() && tokens[i + 1].trim().indexOf('\n') < 0) {
        add(Math.max(0, depth), t + tokens[i + 1].trim() + tokens[i + 2]); i += 2; continue;
      }
      add(Math.max(0, depth), t);
      depth++;
      if (nm && /^(script|style|pre|textarea)$/i.test(nm[1])) rawUntil = nm[1];
    }
    return tooLarge ? src : lines.join('\n');
  }

  /* ------------------------------------------------------------ exact numbers */

  /**
   * A JSON number that a JavaScript number cannot hold exactly (a 64-bit id, a long decimal, 1e400). It keeps the text
   * it was written with, so JSON that is parsed and written again does not change it.
   */
  function ExactNumber(raw) { this.raw = raw; }
  ExactNumber.prototype.toString = function () { return this.raw; };
  function isExactNumber(v) { return v instanceof ExactNumber; }

  var NUMBER_AT = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  /** A decimal literal as "significant digits, power of ten", so that 1.50, 15e-1 and 0.15E1 compare equal. */
  function decimalKey(s) {
    var m = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
    var frac = m[2] || '', digits = (m[1] + frac).replace(/^0+/, ''), exp = (m[3] ? +m[3] : 0) - frac.length;
    var trimmed = digits.replace(/0+$/, '');
    return trimmed === '' ? '0' : trimmed + 'e' + (exp + digits.length - trimmed.length);
  }
  /**
   * Would this number literal change if it went through a JavaScript number? Yes, unless the number is written
   * back as the same decimal value. Short literals without an exponent always are (a double keeps 15 digits).
   */
  function needsExact(tok) {
    if (tok.length <= 15 && !/[eE]/.test(tok)) return false;
    var n = Number(tok);
    return !isFinite(n) || decimalKey(String(n)) !== decimalKey(tok);
  }
  /** A prefix no JSON text and no stringified value can hold by accident: a control character and a random word. */
  function exactMark() { return '\u0001' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + ':'; }

  /**
   * JSON.parse, except that a number a double cannot hold becomes an ExactNumber instead of a rounded number.
   * Everything else, including the error for invalid JSON, is JSON.parse's own.
   */
  function parseJsonExact(text) {
    text = String(text);
    if (!/[0-9.]{16}|[0-9][eE]/.test(text)) return JSON.parse(text); // no literal long enough to need care
    var mark = exactMark(), raws = [], out = [], from = 0, i = 0, n = text.length;
    while (i < n) {
      var c = text.charCodeAt(i);
      if (c === 34) { // a string: skip to its closing quote
        i++;
        while (i < n && text.charCodeAt(i) !== 34) i += text.charCodeAt(i) === 92 ? 2 : 1;
        i++;
      } else if (c === 45 || (c >= 48 && c <= 57)) {
        NUMBER_AT.lastIndex = i;
        var m = NUMBER_AT.exec(text);
        if (!m) { i++; continue; }
        var after = i + m[0].length;
        while (after < n && ' \t\r\n'.indexOf(text[after]) >= 0) after++;
        // Never where a key belongs ({123...: 1} is not JSON): a string there would make it valid.
        if (text[after] !== ':' && needsExact(m[0])) {
          out.push(text.slice(from, i), JSON.stringify(mark + raws.length));
          raws.push(m[0]);
          from = i + m[0].length;
        }
        i += m[0].length;
      } else i++;
    }
    if (!raws.length) return JSON.parse(text);
    out.push(text.slice(from));
    try {
      return JSON.parse(out.join(''), function (k, v) {
        if (typeof v !== 'string' || v.lastIndexOf(mark, 0) !== 0) return v;
        var idx = v.slice(mark.length);
        return /^\d+$/.test(idx) && +idx < raws.length ? new ExactNumber(raws[+idx]) : v;
      });
    } catch (e) {
      // Invalid JSON: JSON.parse reports it, for the text the caller gave. Valid JSON that only this path could
      // not take (nested too deeply for the reviver): the rounded numbers are better than no answer.
      return JSON.parse(text);
    }
  }

  /** JSON.stringify(value, null, indent), with every ExactNumber written as the text it came with. */
  function stringifyJsonExact(value, indent) {
    if (isExactNumber(value)) return value.raw;
    var mark = exactMark(), raws = [];
    var s = JSON.stringify(value, function (k, v) {
      if (!isExactNumber(v)) return v;
      raws.push(v.raw);
      return mark + (raws.length - 1);
    }, indent);
    if (!raws.length) return s;
    var quoted = JSON.stringify(mark); // the mark as JSON.stringify wrote it, with its control character escaped
    var re = new RegExp(quoted.slice(0, -1).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '(\\d+)"', 'g');
    return s.replace(re, function (all, idx) { return +idx < raws.length ? raws[+idx] : all; });
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(bytes < 10240 ? 2 : 1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  return {
    formatJson: formatJson, tokenizeJson: tokenizeJson, formatXml: formatXml, formatSize: formatSize, MAX_FORMATTED_CHARS: MAX_FORMATTED_CHARS,
    parseJsonExact: parseJsonExact, stringifyJsonExact: stringifyJsonExact, isExactNumber: isExactNumber
  };
});
