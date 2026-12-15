const test = require('node:test');
const assert = require('node:assert');
const { resolveVars, findUnresolved, buildVarMap } = require('../lib/vars');

test('resolves simple variables', () => {
  assert.strictEqual(resolveVars('{{host}}/api/{{v}}', { host: 'http://x', v: '2' }), 'http://x/api/2');
});
test('trims whitespace inside braces', () => {
  assert.strictEqual(resolveVars('{{  a }}-{{b  }}', { a: '1', b: '2' }), '1-2');
});
test('unknown variables are left as-is', () => {
  assert.strictEqual(resolveVars('{{a}} {{nope}}', { a: 'x' }), 'x {{nope}}');
  assert.strictEqual(resolveVars('{{ nope }}', {}), '{{ nope }}');
});
test('empty-string value is a defined value; non-strings handled', () => {
  assert.strictEqual(resolveVars('a{{e}}b', { e: '' }), 'ab');
  assert.strictEqual(resolveVars(undefined, {}), '');
});
test('values are not re-expanded', () => {
  assert.strictEqual(resolveVars('{{a}}', { a: '{{b}}', b: 'x' }), '{{b}}');
});
test('findUnresolved returns unique unknown names', () => {
  assert.deepStrictEqual(findUnresolved('{{a}}{{b}}{{ b }}{{c}}', { a: '1' }), ['b', 'c']);
  assert.deepStrictEqual(findUnresolved('none', {}), []);
});
test('buildVarMap: later sets override, disabled rows skipped', () => {
  const m = buildVarMap([{ key: 'a', value: '1' }, { key: 'b', value: '2' }], [{ key: 'a', value: '9' }, { key: 'b', value: 'x', enabled: false }, { key: '', value: 'z' }]);
  assert.deepStrictEqual(m, { a: '9', b: '2' });
});

/* ---- "{{" followed by a long run of spaces (issue #31) ---- */

const { mcpVarNames } = require('../lib/mcpmarks');
function within(ms, fn) {
  const t0 = Date.now(); const out = fn(); const took = Date.now() - t0;
  assert.ok(took < ms, 'took ' + took + ' ms (limit ' + ms + ')');
  return out;
}

test('an unclosed "{{" before a long run of whitespace takes linear time', () => {
  const spaces = ' '.repeat(100000);
  // The first input is small on purpose: on the old pattern it comes back after a few seconds and fails with a message;
  // the larger ones would not come back at all.
  for (const src of ['{{' + ' '.repeat(3000) + 'x', '{{' + spaces + 'x', 'http://h.test/?q={{' + spaces, '{{' + ' \n\t'.repeat(40000) + 'name', '{{'.repeat(50000) + spaces, ('{{' + ' '.repeat(2000) + 'a ').repeat(50)]) {
    assert.strictEqual(within(1000, () => resolveVars(src, { x: '1' })), src); // nothing to resolve: returned as it came
    assert.deepStrictEqual(within(1000, () => findUnresolved(src, {})), []);
    assert.deepStrictEqual(within(1000, () => mcpVarNames(src)), []);
  }
  const closed = '{{' + spaces + 'x' + spaces + '}}';
  assert.strictEqual(within(1000, () => resolveVars(closed, { x: 'v' })), 'v');
  assert.deepStrictEqual(within(1000, () => findUnresolved(closed, {})), ['x']);
  assert.deepStrictEqual(within(1000, () => mcpVarNames(closed)), ['x']);
});

test('variable names: spaces around the name are ignored, spaces inside are kept, braces never match', () => {
  const vars = { a: '1', 'a b': '2', 'é': '3' };
  assert.strictEqual(resolveVars('{{a}}|{{ a }}|{{\ta\n}}|{{a b}}|{{  a b  }}|{{\u00a0é\u00a0}}', vars), '1|1|1|2|2|3');
  assert.strictEqual(resolveVars('{{}}|{{ }}|{{{a}}}|{{a}|{a}}|{{ {{a}} }}|{{a{b}}', vars), '{{}}|{{ }}|{1}|{{a}|{a}}|{{ 1 }}|{{a{b}}');
  assert.deepStrictEqual(findUnresolved('{{ x }}{{x}}{{ y z }}{{}}{{ }}{{a}}', vars), ['x', 'y z']);
  assert.deepStrictEqual(mcpVarNames('{{ x }}{{x}}{{ y z }}{{}}{{ }}{{{q}}}'), ['x', 'y z', 'q']);
});

test('issue 49: cleanVarRows keeps the rows that are objects and drops the rest', () => {
  const { cleanVarRows } = require('../lib/vars');
  const a = { key: 'a', value: '1', enabled: true }, b = { key: 'b' };
  const rows = [a, null, 'text', 7, [a], undefined, b];
  const out = cleanVarRows(rows);
  assert.deepStrictEqual(out, [a, b]); assert.strictEqual(out[0], a, 'the rows themselves are kept, not copied');
  const fine = [a, b];
  assert.strictEqual(cleanVarRows(fine), fine, 'a list that is already fine comes back as it is');
  for (const v of [null, undefined, 'x', {}, 3]) assert.deepStrictEqual(cleanVarRows(v), []);
  assert.deepStrictEqual(buildVarMap(cleanVarRows([null, a])), { a: '1' });
});

/* ---- many distinct variable names (issue 58) ---- */

/** Run fn, fail when it takes longer than ms (issue 58: these inputs took seconds before the fix). */
function within58(ms, fn) {
  const t0 = Date.now(); const out = fn(); const took = Date.now() - t0;
  assert.ok(took < ms, 'took ' + took + ' ms (limit ' + ms + ')');
  return out;
}

const { mcpMarkedVarsUsed } = require('../lib/mcpmarks');
const { normalizeRequest, collectUnresolved } = require('../lib/request');

test('80,000 distinct {{names}}: findUnresolved, mcpVarNames, collectUnresolved, mcpMarkedVarsUsed take linear time (issue 58)', () => {
  const names = Array.from({ length: 80000 }, (_, i) => 'v' + i); // 80,000: the old code took about 9 s, far over the bound
  const text = names.map((n) => '{{' + n + '}}').join('') + '{{v0}}{{ v1 }}';
  assert.deepStrictEqual(within58(1000, () => findUnresolved(text, {})), names);
  assert.deepStrictEqual(within58(1000, () => mcpVarNames(text)), names);
  const model = normalizeRequest({ method: 'POST', url: 'http://h/{{v0}}', body: { mode: 'raw', raw: text } });
  assert.deepStrictEqual(within58(1000, () => collectUnresolved(model, {})), names);
  // One global row per name, plus env rows: the row lookup must not scan every row for every name.
  const globals = names.map((n) => ({ key: n, value: 'g' }));
  globals.push({ key: ' v79999 ', value: 'x', modifiedBy: 'mcp', modifiedAt: 1 });
  const env = names.slice(0, 40000).map((n) => ({ key: n, value: 'e' }));
  env.push({ key: 'v5', value: 'y', modifiedBy: 'mcp', modifiedAt: 2, previousValue: 'old' });
  const target = { url: 'http://h/' + text }; // only the URL, token URL and file paths are targets
  assert.deepStrictEqual(within58(1000, () => mcpMarkedVarsUsed(target, globals, env)),
    [{ name: 'v5', modifiedAt: 2, previousValue: 'old' }, { name: 'v79999', modifiedAt: 1 }]);
});

test('mcpMarkedVarsUsed finds the same row as mcpVarRow on generated variable lists (issue 58)', () => {
  const { mcpVarRow } = require('../lib/mcpmarks');
  let seed = 5880; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
  const keys = ['a', ' a', 'a ', 'b', 'c', '', ' ', '__proto__', 'constructor', 0, 1, null];
  const gen = () => Array.from({ length: rnd(7) }, () => {
    if (!rnd(8)) return [null, 'x', 5][rnd(3)];
    const r = { key: keys[rnd(keys.length)], value: 'v' + rnd(9) };
    if (!rnd(3)) r.enabled = [false, true, undefined, 0][rnd(4)];
    if (rnd(2)) { r.modifiedBy = 'mcp'; r.modifiedAt = rnd(5); if (rnd(2)) r.previousValue = 'p' + rnd(9); if (!rnd(3)) r.secret = true; }
    return r;
  });
  const url = 'http://h/{{a}}{{b}}{{ c }}{{__proto__}}{{constructor}}{{0}}{{1}}';
  for (let i = 0; i < 3000; i++) {
    const globals = gen(), env = rnd(4) ? gen() : undefined;
    const expected = [];
    for (const n of ['a', 'b', 'c', '__proto__', 'constructor', '0', '1']) {
      const row = mcpVarRow(n, globals, env);
      if (row && row.modifiedBy === 'mcp') {
        const o = { name: n, modifiedAt: typeof row.modifiedAt === 'number' ? row.modifiedAt : 0 };
        if (typeof row.previousValue === 'string' && row.secret !== true) o.previousValue = row.previousValue;
        expected.push(o);
      }
    }
    assert.deepStrictEqual(mcpMarkedVarsUsed({ url }, globals, env), expected, JSON.stringify({ globals, env }));
  }
});

test('de-duplication keeps the first appearance and odd names, defined names left out (issue 58)', () => {
  const text = '{{b}}{{a}}{{ b }}{{__proto__}}{{constructor}}{{__proto__}}{{}}{{ }}{{def}}{{a}}';
  assert.deepStrictEqual(findUnresolved(text, { def: '1' }), ['b', 'a', '__proto__', 'constructor']);
  assert.deepStrictEqual(mcpVarNames(text), ['b', 'a', '__proto__', 'constructor', 'def']);
  const model = normalizeRequest({ method: 'GET', url: 'http://h/{{a}}', headers: [{ key: '{{c}}', value: '{{a}}{{d}}' }] });
  assert.deepStrictEqual(collectUnresolved(model, {}), ['a', 'c', 'd']);
});
