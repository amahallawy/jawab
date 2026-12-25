const test = require('node:test');
const assert = require('node:assert');
const { startClock, assertUnder, within, slowness, MAX_SLOWNESS } = require('./slow');

const burn = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };
const speed = (n) => () => n; // stands in for measuring the machine

test('a limit fails work that takes too long, and says by how much', () => {
  assert.throws(() => within(20, () => burn(60), 'parse', speed(1)), /^AssertionError.*parse: took \d+ ms \(limit 20 ms, on a machine 1\.0 times slower than normal\)/);
  const clock = startClock(speed(1)); burn(60);
  assert.throws(() => clock.under(20), /took/);
});
test('on a slow machine the same work is within the limit, but not work that is many times over it', () => {
  assert.strictEqual(within(20, () => { burn(60); return 'result'; }, '', speed(30)), 'result');
  assert.throws(() => within(5, () => burn(60), '', speed(3)), /took/);
});
test('a limit is not stretched over the most it may be', () => {
  assertUnder(1500, 1000, '', 5, 1900);
  assert.throws(() => assertUnder(2000, 1000, 'wait', 5, 1900), /wait: took 2000 ms \(limit 1000 ms, .* never over 1900 ms\)/);
  assert.throws(() => assertUnder(1100, 1000, '', 1, 1900), /took/);
});
test('how slow the machine is stays between 1 and the maximum', () => {
  const n = slowness();
  assert.ok(n >= 1 && n <= MAX_SLOWNESS, String(n));
});
test('one slow moment is not a failure, three in a row are', () => {
  let runs = 0;
  assert.strictEqual(within(40, () => { if (++runs < 3) burn(80); return runs; }, '', speed(1)), 3);
  runs = 0;
  assert.throws(() => within(20, () => { runs++; burn(60); }, '', speed(1)));
  assert.strictEqual(runs, 3);
});
