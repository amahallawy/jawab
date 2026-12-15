/* Request history: capped, newest-first list, day grouping, filtering. UMD-lite. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var CAP = 300;
  var MAX_BYTES = 15 * 1024 * 1024; // keep the stored document safely under the 20 MB store limit

  /** Bytes of a string once written as UTF-8, which is how the store measures and writes a document. */
  function utf8Length(s) {
    if (!/[\u0080-\uffff]/.test(s)) return s.length; // plain ASCII: one byte each
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c < 0xdc00 && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) < 0xe000) { n += 4; i++; } // a surrogate pair
      else n += 3; // the rest of the BMP; half a surrogate pair is written as U+FFFD, also three bytes
    }
    return n;
  }

  var sizes = new WeakMap(); // entry object -> bytes of its JSON. Entries are never changed in place, so each is measured once.
  function entryBytes(e) {
    var known = e !== null && typeof e === 'object' ? sizes.get(e) : undefined;
    if (known !== undefined) return known;
    var text = JSON.stringify(e);
    var n = utf8Length(text === undefined ? 'null' : text);
    if (e !== null && typeof e === 'object') sizes.set(e, n);
    return n;
  }

  /**
   * The first `cap` entries, fewer when their JSON would be more than maxBytes of UTF-8: the oldest (last) go first.
   * One entry is always kept.
   */
  function trimHistory(list, cap, maxBytes) {
    var out = (list || []).slice(0, cap || CAP);
    var limit = maxBytes || MAX_BYTES;
    var total = 2; // "[" and "]"
    for (var i = 0; i < out.length; i++) {
      total += entryBytes(out[i]) + (i ? 1 : 0); // and the comma before it
      if (total > limit && i > 0) return out.slice(0, i);
    }
    return out;
  }

  /** New list with entry first, capped to `cap` (and to maxBytes of JSON, in UTF-8, by dropping the oldest). */
  function addEntry(list, entry, cap, maxBytes) {
    return trimHistory([entry].concat(list || []), cap, maxBytes);
  }

  function removeEntry(list, id) {
    return (list || []).filter(function (e) { return e.id !== id; });
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function dayKey(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /** 'Today' / 'Yesterday' / 'YYYY-MM-DD' in local time. */
  function dayLabel(ts, now) {
    var k = dayKey(ts), n = new Date(now);
    if (k === dayKey(n.getTime())) return 'Today';
    var y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
    if (k === dayKey(y.getTime())) return 'Yesterday';
    return k;
  }

  /** [{label, entries}] preserving the (newest-first) order of the input. */
  function groupByDay(entries, now) {
    var groups = [], byLabel = {};
    (entries || []).forEach(function (e) {
      var label = dayLabel(e.ts, now);
      if (!byLabel[label]) { byLabel[label] = { label: label, entries: [] }; groups.push(byLabel[label]); }
      byLabel[label].entries.push(e);
    });
    return groups;
  }

  /** Case-insensitive match on method / URL / status text. Empty query matches everything. */
  function matches(entry, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var r = entry.request || {};
    return [r.method, r.url, entry.status].some(function (v) { return v !== undefined && v !== null && String(v).toLowerCase().indexOf(q) >= 0; });
  }

  /** The ISO text of a stored timestamp, or null when it is not a number a date can hold (a hand-edited file): toISOString throws on those (issue 49). */
  function isoTime(ts) {
    if (typeof ts !== 'number') return null;
    var d = new Date(ts);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }

  return { isoTime: isoTime, HISTORY_CAP: CAP, addEntry: addEntry, trimHistory: trimHistory, removeEntry: removeEntry, dayLabel: dayLabel, groupByDay: groupByDay, historyMatches: matches };
});
