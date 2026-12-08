/* Tiny DOM helpers. Everything is built with createElement/textContent: no innerHTML anywhere. */
function h(tag, props) {
  var el = document.createElement(tag);
  Object.keys(props || {}).forEach(function (k) {
    var v = props[k];
    if (v === null || v === undefined || v === false) return;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
    else if (k === 'attrs') Object.keys(v).forEach(function (a) { el.setAttribute(a, v[a]); });
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  });
  for (var i = 2; i < arguments.length; i++) appendKids(el, arguments[i]);
  return el;
}
function appendKids(el, kid) {
  if (kid === null || kid === undefined || kid === false) return;
  if (Array.isArray(kid)) kid.forEach(function (k) { appendKids(el, k); });
  else el.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
}
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
function debounce(fn, ms) {
  var t;
  return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); };
}
function basename(p) { return String(p || '').split(/[\\/]/).pop(); }

function copyText(text) {
  function fallback() {
    var ta = h('textarea', { value: text, style: 'position:fixed;opacity:0' });
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
  }
  return Promise.resolve(fallback());
}

var toastTimer;
function toast(msg, kind) {
  var el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'show ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.className = ''; }, kind === 'error' ? 4000 : 2200);
}

/** Make Tab insert two spaces in a textarea. */
function enableTabIndent(ta) {
  ta.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Modal dialog. Returns {el, close}. content: Node; actions: [{label, primary, onClick -> return false to stay open}] */
function openModal(opts) {
  var root = document.getElementById('modal-root');
  var prevFocus = document.activeElement;
  var closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    if (opts.onClose) opts.onClose();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  }
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
  var footer = h('div', { class: 'modal-foot' }, (opts.actions || []).map(function (a) {
    return h('button', {
      class: 'btn' + (a.primary ? ' primary' : ''), text: a.label,
      onclick: function () { if (!a.onClick || a.onClick() !== false) close(); }
    });
  }));
  var box = h('div', { class: 'modal' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-head' }, h('span', { text: opts.title }), h('button', { class: 'icon-btn', text: '\u00d7', title: 'Close', onclick: close })),
    h('div', { class: 'modal-body' }, opts.content), footer);
  var overlay = h('div', { class: 'overlay', onmousedown: function (e) { if (e.target === overlay) close(); } }, box);
  root.appendChild(overlay);
  document.addEventListener('keydown', onKey, true);
  return { el: box, close: close };
}
