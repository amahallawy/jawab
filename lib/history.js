/* Request history: capped, newest-first list, day grouping, filtering. UMD-lite. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var CAP = 300;
  var MAX_BYTES = 15 * 1024 * 1024; // keep the stored document safely under the 20 MB store limit

  /** New list with entry first, capped to `cap` (and to maxBytes of JSON by dropping the oldest). */
  function addEntry(list, entry, cap, maxBytes) {
    var out = [entry].concat(list || []).slice(0, cap || CAP);
    var limit = maxBytes || MAX_BYTES;
    while (out.length > 1 && JSON.stringify(out).length > limit) out.pop();
    return out;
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

  return { HISTORY_CAP: CAP, addEntry: addEntry, removeEntry: removeEntry, dayLabel: dayLabel, groupByDay: groupByDay, historyMatches: matches };
});
