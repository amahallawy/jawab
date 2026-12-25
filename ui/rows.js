/*
 * A list of rows worked with the keyboard: Collections and History. One row at a time is in the Tab order, with its button after it.
 * Up, Down, Home and End walk the rows, Enter and Space do what a click does, Right and Left open and close a row that has
 * aria-expanded, or go to its first row and its parent (by aria-level).
 */
var Rows = (function () {
  /** list: the element whose children with data-id are the rows. label: its name, a message. toggle(id, on): open or close a row; false when it cannot now. */
  function attach(list, label, toggle) {
    var current = null, at = 0; // the row in the Tab order, and its place, for when it goes while it has the focus

    function items() { return [].filter.call(list.children, function (el) { return el.hasAttribute('data-id'); }); }
    function rowOf(el) { return items().filter(function (r) { return r.contains(el); })[0] || null; }
    function byId(id) { return items().filter(function (r) { return r.getAttribute('data-id') === id; })[0] || null; }
    function buttonOf(row) { return row.querySelector('button'); }

    function setCurrent(row) {
      var all = items();
      current = row ? row.getAttribute('data-id') : null;
      at = Math.max(0, all.indexOf(row));
      all.forEach(function (r) {
        r.tabIndex = r === row ? 0 : -1;
        buttonOf(r).tabIndex = r === row ? 0 : -1;
      });
    }
    function go(row) { if (row) { setCurrent(row); row.focus(); } }

    /** Runs draw, which builds the list again, and keeps the focus: on the same row or its button, or on the row that took its place. */
    function redraw(draw) {
      var active = document.activeElement, held = list.contains(active), was = held ? rowOf(active) : null;
      if (was) setCurrent(was);
      var onButton = !!was && active === buttonOf(was);
      draw();
      var all = items();
      if (all.length) { list.setAttribute('role', 'tree'); list.removeAttribute('tabindex'); setProp(list, 'aria-label', label); }
      else { list.removeAttribute('role'); list.tabIndex = -1; setProp(list, 'aria-label', null); } // no rows: the list itself can hold the focus
      var same = current === null ? null : byId(current);
      setCurrent(same || all[held ? Math.min(at, all.length - 1) : 0] || null);
      if (held) focus(onButton && !!same);
    }
    /** Focuses the current row, or its button; the list when it has no rows. */
    function focus(onButton) {
      var row = current === null ? null : byId(current);
      (row ? onButton ? buttonOf(row) : row : list).focus({ preventScroll: true }); // the person may have scrolled away from it
    }

    list.addEventListener('focusin', function (e) { var row = rowOf(e.target); if (row) setCurrent(row); });
    list.addEventListener('keydown', function (e) {
      var row = rowOf(e.target);
      if (!row || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (e.target !== row && e.target !== buttonOf(row)) return; // a name being typed
      var all = items(), i = all.indexOf(row), key = e.key;
      if (key === 'ArrowDown') go(all[i + 1]);
      else if (key === 'ArrowUp') go(all[i - 1]);
      else if (key === 'Home') go(all[0]);
      else if (key === 'End') go(all[all.length - 1]);
      else if (key === 'Enter' || key === ' ') {
        if (e.target !== row) return; // the button's own
        if (!e.repeat) row.click();
      } else if ((key === 'ArrowRight' || key === 'ArrowLeft') && e.target === row) {
        var inward = (key === 'ArrowRight') !== (getComputedStyle(list).direction === 'rtl');
        var open = row.getAttribute('aria-expanded'), level = +row.getAttribute('aria-level');
        if (inward) {
          if (open === 'false') toggle(current, true);
          else if (all[i + 1] && +all[i + 1].getAttribute('aria-level') > level) go(all[i + 1]);
        } else if (open !== 'true' || toggle(current, false) === false) {
          go(all.slice(0, i).reverse().filter(function (r) { return +r.getAttribute('aria-level') < level; })[0]);
        }
      } else return;
      e.preventDefault();
    });

    return { redraw: redraw, focus: focus, select: function (id) { var row = byId(id); if (row) setCurrent(row); } };
  }
  return { attach: attach };
})();
