/*
 * Time limits for tests of code that must not take quadratic time. A limit is written for a machine of normal speed; when
 * the machine is slow at that moment, as a CI runner can be, it is stretched by as much as a fixed piece of work is slower
 * there. Code whose time grows with the square of its input is over such a limit many times, however fast the machine is.
 */
const assert = require('node:assert');

const NORMAL_MS = 40; // what the work below takes on an ordinary computer, with some room
const MAX_SLOWNESS = 15;

/** A fixed piece of the kind of work the tests time: strings, a regular expression, a Map, JSON. */
function work() {
  const t0 = performance.now();
  const names = Array.from({ length: 30000 }, (_, i) => 'v' + i);
  const text = names.map((n) => '{{' + n + '}}').join('');
  const seen = new Map();
  for (const m of text.matchAll(/\{\{(\w+)\}\}/g)) seen.set(m[1], m.index);
  const back = JSON.parse(JSON.stringify([...seen]));
  assert.strictEqual(back.length, names.length);
  return performance.now() - t0;
}

/** How many times slower than normal this machine is now, from 1 to MAX_SLOWNESS. */
function slowness() {
  const times = [work(), work(), work()].sort((a, b) => a - b);
  return Math.min(MAX_SLOWNESS, Math.max(1, times[1] / NORMAL_MS));
}

/**
 * Fails when took ms is over the limit ms, stretched by factor. Without one, how slow the machine is gets measured now. The
 * stretched limit is never over most: a wait set by a timer is as long on a slow machine, so a limit that must tell a
 * short wait from a long one stays below the long one.
 */
function assertUnder(took, ms, what, factor = slowness(), most = Infinity) {
  assert.ok(took < Math.min(ms * factor, most), (what ? what + ': ' : '') + 'took ' + Math.round(took) + ' ms (limit ' + ms + ' ms, on a machine ' + factor.toFixed(1) + ' times slower than normal' + (most < Infinity ? ', and never over ' + most + ' ms' : '') + ')');
}

/** Starts timing. The result's under(ms, what) fails when more than ms has passed. For work of the test's own: it measures the machine first, which takes a moment. */
function startClock(measure = slowness) {
  const before = measure(), t0 = performance.now();
  return { under(ms, what, most) { const took = performance.now() - t0; assertUnder(took, ms, what, Math.max(before, measure()), most); } };
}

/** Runs fn and gives its result; fails when it takes longer than ms three times in a row. Only for an fn that can be repeated. */
function within(ms, fn, what, measure) {
  for (let attempt = 1; ; attempt++) {
    const clock = startClock(measure), out = fn();
    try { clock.under(ms, what); return out; } catch (e) { if (attempt === 3) throw e; }
  }
}

module.exports = { startClock, assertUnder, within, slowness, MAX_SLOWNESS };
