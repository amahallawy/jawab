/* Body formatting helpers: JSON beautify/tokenize, XML/HTML indent, human sizes. Pure, no DOM. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  /**
   * Re-indent JSON text without parsing it into values (keeps number lexemes and key order intact).
   * {{var}} tokens outside strings are passed through. Returns {ok, text, error}.
   */
  function formatJson(src, indent) {
    indent = indent || '  ';
    var out = '', san = '', depth = 0, i = 0, n = src.length;
    function nl() { return '\n' + new Array(depth + 1).join(indent); }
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
    }
    try { JSON.parse(san); } catch (e) { return { ok: false, text: src, error: e.message }; }
    return { ok: true, text: out };
  }

  /** Split pretty JSON into [{t, v}] where t in key|string|number|bool|null|punct|text. */
  function tokenizeJson(text) {
    var re = /("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}\[\],:])/g;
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
  /** Best-effort XML/HTML indenter. */
  function formatXml(src, indent) {
    indent = indent || '  ';
    var tokens = src.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>|[^<]+/g) || [];
    var lines = [], depth = 0, rawUntil = null;
    function pad() { return new Array(Math.max(0, depth) + 1).join(indent); }
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (rawUntil) { // inside <script>/<style>/<pre>: keep verbatim
        if (new RegExp('^</' + rawUntil + '\\s*>', 'i').test(t)) { rawUntil = null; depth--; lines.push(pad() + t); }
        else lines.push(t.replace(/^\n+|\s+$/g, ''));
        continue;
      }
      if (t[0] !== '<') {
        var txt = t.trim();
        if (txt) lines.push(pad() + txt.replace(/\s*\n\s*/g, ' '));
        continue;
      }
      if (/^<\//.test(t)) { depth--; lines.push(pad() + t); continue; }
      if (/^<(!|\?)/.test(t) || /\/>$/.test(t) || VOID.test(t)) { lines.push(pad() + t); continue; }
      var open = pad() + t;
      var nm = /^<([\w:-]+)/.exec(t);
      var close = nm && tokens[i + 2] && new RegExp('^</' + nm[1] + '\\s*>', 'i').test(tokens[i + 2]);
      if (close && tokens[i + 1] && tokens[i + 1][0] !== '<' && tokens[i + 1].trim() && !/\n/.test(tokens[i + 1].trim())) {
        lines.push(open + tokens[i + 1].trim() + tokens[i + 2]); i += 2; continue;
      }
      lines.push(open);
      depth++;
      if (nm && /^(script|style|pre|textarea)$/i.test(nm[1])) rawUntil = nm[1];
    }
    return lines.join('\n');
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(bytes < 10240 ? 2 : 1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  return { formatJson: formatJson, tokenizeJson: tokenizeJson, formatXml: formatXml, formatSize: formatSize };
});
