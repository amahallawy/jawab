/*
 * "Vars" tab: rows that copy a value out of the response into a variable (see lib/extract.js).
 * Same pattern as createKV: plain row objects mutated in place, permanent trailing empty row, no rebuild while typing.
 */
function createExtractTable(initialRows, opts) {
  opts = opts || {};
  var rows = initialRows;
  var body = h('div', { class: 'kv-body' });
  var head = h('div', { class: 'kv-row vx-row kv-head' },
    h('span'), h('span', { text: T('extract.variable') }), h('span', { text: T('extract.source') }), h('span', { text: T('extract.path') }), h('span', { text: T('extract.saveTo') }), h('span'));
  var el = h('div', { class: 'kv vx' }, head, body);

  var SOURCES = [['json', T('extract.jsonBody')], ['header', T('common.header')], ['status', T('extract.statusCode')], ['cookie', T('extract.cookie')]];
  var PLACEHOLDER = { json: T('extract.jsonPlaceholder'), header: T('extract.headerPlaceholder'), status: T('extract.statusPlaceholder'), cookie: T('extract.cookiePlaceholder') };

  function isEmpty(r) { return !r.variable && !r.expr; }
  function newRow() { return { enabled: true, variable: '', source: 'json', expr: '', scope: 'environment' }; }
  function changed() { if (opts.onChange) opts.onChange(rows); }

  function ensureTrailing() {
    if (!rows.length || !isEmpty(rows[rows.length - 1])) {
      var r = newRow();
      rows.push(r);
      body.appendChild(buildRow(r));
    }
  }

  function buildRow(r) {
    if (!r.source) r.source = 'json';
    if (!r.scope) r.scope = 'environment';
    var rowEl = h('div', { class: 'kv-row vx-row' + (r.enabled === false ? ' off' : '') });
    function afterEdit() {
      rowEl.classList.toggle('empty', isEmpty(r));
      if (rows[rows.length - 1] === r) ensureTrailing();
      changed();
    }
    var exprIn = h('input', {
      type: 'text', class: 'vx-expr', dir: 'ltr', value: r.expr || '', spellcheck: false, placeholder: PLACEHOLDER[r.source], disabled: r.source === 'status',
      oninput: function (e) { r.expr = e.target.value; afterEdit(); }
    });
    rowEl.appendChild(h('input', {
      type: 'checkbox', checked: r.enabled !== false, title: T('common.enabled'),
      onchange: function (e) { r.enabled = e.target.checked; rowEl.classList.toggle('off', !r.enabled); changed(); }
    }));
    rowEl.appendChild(h('input', {
      type: 'text', class: 'vx-name', dir: 'ltr', value: r.variable || '', placeholder: T('extract.variablePlaceholder'), spellcheck: false,
      oninput: function (e) { r.variable = e.target.value; afterEdit(); }
    }));
    rowEl.appendChild(h('select', {
      class: 'vx-source', onchange: function (e) {
        r.source = e.target.value;
        setProp(exprIn, 'placeholder', PLACEHOLDER[r.source]); exprIn.disabled = r.source === 'status';
        afterEdit();
      }
    }, SOURCES.map(function (s) { return h('option', { value: s[0], text: s[1], selected: r.source === s[0] }); })));
    rowEl.appendChild(exprIn);
    rowEl.appendChild(h('select', {
      class: 'vx-scope', title: T('extract.storedTitle'), onchange: function (e) { r.scope = e.target.value; afterEdit(); }
    }, h('option', { value: 'environment', text: T('extract.environment'), selected: r.scope !== 'globals' }),
    h('option', { value: 'globals', text: T('env.globals'), selected: r.scope === 'globals' })));
    rowEl.appendChild(h('button', {
      class: 'icon-btn kv-del', text: '×', title: T('common.deleteRow'),
      onclick: function () {
        var i = rows.indexOf(r);
        if (i >= 0) rows.splice(i, 1);
        rowEl.remove();
        ensureTrailing();
        changed();
      }
    }));
    rowEl.classList.toggle('empty', isEmpty(r));
    return rowEl;
  }

  function setRows(newRows) {
    rows = newRows;
    clear(body);
    rows.forEach(function (r) { body.appendChild(buildRow(r)); });
    ensureTrailing();
  }

  setRows(rows);
  return { el: el, setRows: setRows, getRows: function () { return rows; } };
}
