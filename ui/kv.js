/*
 * Key/value row editor with a permanent trailing empty row.
 * Rows are plain objects mutated in place; opts.typed adds a Text/File selector (form-data);
 * opts.secrets adds a lock toggle per row (row.secret) and shows secret values as password inputs with a reveal button.
 * Editing never rebuilds other rows, so focus is never lost while typing.
 */
function createKV(initialRows, opts) {
  opts = opts || {};
  var rows = initialRows;
  var body = h('div', { class: 'kv-body' });
  var head = h('div', { class: 'kv-row kv-head' },
    h('span'), h('span', { text: 'Key' }), h('span', { text: 'Value' }), opts.typed ? h('span', { text: 'Type' }) : null,
    opts.secrets ? h('span') : null, opts.secrets ? h('span', { text: 'Secret', title: 'Secret values are masked for MCP agents' }) : null, h('span'));
  var el = h('div', { class: 'kv' + (opts.typed ? ' typed' : '') + (opts.secrets ? ' secrets' : '') }, head, body);

  function isEmpty(r) { return !r.key && !r.value && !r.path; }
  function newRow() {
    var r = opts.typed ? { key: '', value: '', type: 'text', path: '', enabled: true } : { key: '', value: '', enabled: true };
    if (opts.secrets) r.secret = false;
    return r;
  }
  function changed() { if (opts.onChange) opts.onChange(rows); }

  function ensureTrailing() {
    if (!rows.length || !isEmpty(rows[rows.length - 1])) {
      var r = newRow();
      rows.push(r);
      body.appendChild(buildRow(r));
    }
  }

  function buildRow(r) {
    var rowEl = h('div', { class: 'kv-row' + (r.enabled === false ? ' off' : '') });
    var valueCell = h('span', { class: 'kv-val' });
    var revealed = false, revealBtn = null, lockBtn = null;

    /** A variable row an MCP client changed carries a mark; editing it here is the review, so the mark (and the confirm step it causes) goes away. */
    function reviewed() {
      if (!opts.secrets || !r.modifiedBy) return;
      mcpClearVarMark(r);
      rowEl.classList.remove('mcp-mod'); rowEl.removeAttribute('title');
    }
    function afterEdit() {
      reviewed();
      rowEl.classList.toggle('empty', isEmpty(r));
      if (rows[rows.length - 1] === r) ensureTrailing();
      changed();
    }
    function renderValue() {
      clear(valueCell);
      if (opts.typed && r.type === 'file') {
        valueCell.appendChild(h('button', {
          class: 'btn file-btn', title: r.path || 'Choose a file',
          text: r.path ? basename(r.path) : 'Choose file\u2026',
          onclick: function () {
            window.api.pickFile().then(function (f) {
              if (!f) return;
              r.path = f.path; r.value = '';
              renderValue(); afterEdit();
            }, function (e) { toast('File picker failed: ' + e.message, 'error'); });
          }
        }));
      } else {
        valueCell.appendChild(h('input', {
          type: opts.secrets && r.secret && !revealed ? 'password' : 'text', value: r.value || '', placeholder: 'Value', spellcheck: false, autocomplete: 'off',
          oninput: function (e) { r.value = e.target.value; afterEdit(); }
        }));
      }
    }

    var cb = h('input', {
      type: 'checkbox', checked: r.enabled !== false, title: 'Enabled',
      onchange: function (e) { reviewed(); r.enabled = e.target.checked; rowEl.classList.toggle('off', !r.enabled); changed(); }
    });
    var keyIn = h('input', {
      type: 'text', value: r.key || '', placeholder: 'Key', spellcheck: false,
      oninput: function (e) { r.key = e.target.value; afterEdit(); }
    });
    if (opts.secrets && r.modifiedBy === 'mcp') {
      rowEl.classList.add('mcp-mod');
      rowEl.title = 'Changed by an MCP client' + (typeof r.previousValue === 'string' ? ' (was: ' + (r.previousValue || 'empty') + ')' : '') + '. Edit this row to confirm you reviewed it.';
    }
    rowEl.appendChild(cb);
    rowEl.appendChild(keyIn);
    renderValue();
    rowEl.appendChild(valueCell);
    if (opts.secrets) {
      revealBtn = h('button', {
        class: 'icon-btn kv-reveal', text: '👁', title: 'Show / hide the value', hidden: !r.secret,
        onclick: function () { revealed = !revealed; revealBtn.classList.toggle('on', revealed); renderValue(); }
      });
      lockBtn = h('button', {
        class: 'icon-btn kv-lock' + (r.secret ? ' on' : ''), text: r.secret ? '🔒' : '🔓',
        title: 'Secret: masked for MCP agents and hidden here until revealed',
        onclick: function () {
          r.secret = !r.secret; revealed = false;
          lockBtn.classList.toggle('on', r.secret); lockBtn.textContent = r.secret ? '🔒' : '🔓';
          revealBtn.hidden = !r.secret; revealBtn.classList.remove('on');
          renderValue(); afterEdit();
        }
      });
      rowEl.appendChild(revealBtn);
      rowEl.appendChild(lockBtn);
    }
    if (opts.typed) {
      rowEl.appendChild(h('select', {
        class: 'kv-type', onchange: function (e) { r.type = e.target.value; renderValue(); afterEdit(); }
      }, h('option', { value: 'text', text: 'Text', selected: r.type !== 'file' }), h('option', { value: 'file', text: 'File', selected: r.type === 'file' })));
    }
    rowEl.appendChild(h('button', {
      class: 'icon-btn kv-del', text: '\u00d7', title: 'Delete row',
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
    rows.forEach(function (r) {
      if (opts.typed && !r.type) r.type = 'text';
      body.appendChild(buildRow(r));
    });
    ensureTrailing();
  }

  setRows(rows);
  return { el: el, setRows: setRows, getRows: function () { return rows; } };
}
