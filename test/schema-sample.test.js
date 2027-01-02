'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { within } = require('./slow');
const S = require('../lib/schema-sample');
const make = (doc) => S.createSampler(S.createRefs(doc || {}));
const value = (schema, doc) => JSON.parse(JSON.stringify(make(doc).sample(schema).value));

test('references inside the file are followed, others are not', () => {
  const r = S.createRefs({ a: { 'x/y': { type: 'string' } }, l1: { $ref: '#/l2' }, l2: { $ref: '#/l1' } });
  assert.deepStrictEqual(r.resolve({ $ref: '#/a/x~1y' }).value, { type: 'string' });
  assert.strictEqual(r.resolve({ $ref: '#/a/x%2Fy' }).problem, 'missing');
  assert.strictEqual(r.resolve({ $ref: 'other.json#/a' }).problem, 'external');
  assert.strictEqual(r.resolve({ $ref: 'https://evil.example/a' }).problem, 'external');
  assert.strictEqual(r.resolve({ $ref: '#/constructor' }).problem, 'missing');
  assert.strictEqual(r.resolve({ $ref: '#/l1' }).problem, 'loop');
});
test('a value given by the schema wins, in this order', () => {
  assert.strictEqual(value({ type: 'string', example: 'e', default: 'd' }), 'e');
  assert.strictEqual(value({ type: 'string', examples: ['x'], default: 'd' }), 'x');
  assert.strictEqual(value({ default: 'd', const: 'c' }), 'd');
  assert.strictEqual(value({ const: 'c', enum: ['n'] }), 'c');
  assert.strictEqual(value({ enum: ['n', 'm'] }), 'n');
});
test('values by type', () => {
  const cases = [[{ type: 'string' }, 'string'], [{ type: 'integer' }, 0], [{ type: 'integer', minimum: 5 }, 5], [{ type: 'number', maximum: -2 }, -2],
    [{ type: 'boolean' }, false], [{ type: ['null', 'integer'] }, 0], [{ type: 'array', items: { type: 'integer' } }, [0]], [{}, 'string'],
    [{ type: 'string', format: 'date' }, '2026-01-01'], [{ type: 'string', format: 'date-time' }, '2026-01-01T00:00:00Z'],
    [{ type: 'string', format: 'uuid' }, '00000000-0000-4000-8000-000000000000'], [{ type: 'string', format: 'email' }, 'user@example.com'],
    [{ type: 'string', format: 'uri' }, 'https://example.com']];
  cases.forEach(([schema, want]) => assert.deepStrictEqual(value(schema), want));
});
test('objects, allOf and anyOf', () => {
  assert.deepStrictEqual(value({ properties: { id: { type: 'integer', readOnly: true }, t: { type: 'string' } } }), { t: 'string' });
  assert.deepStrictEqual(value({ allOf: [{ properties: { a: { type: 'integer' } } }, { properties: { b: { type: 'boolean' } } }] }), { a: 0, b: false });
  assert.strictEqual(value({ anyOf: [{ type: 'null' }, { type: 'integer' }] }), 0);
});
test('a schema that contains itself stops', () => {
  const doc = { N: { type: 'object', required: ['v'], properties: { v: { type: 'integer' }, next: { $ref: '#/N' }, all: { type: 'array', items: { $ref: '#/N' } } } } };
  assert.deepStrictEqual(value({ $ref: '#/N' }, doc), { v: 0, all: [] });
});
test('__proto__ is an ordinary property name', () => {
  const schema = JSON.parse('{"properties":{"__proto__":{"type":"integer"}}}');
  assert.strictEqual(JSON.stringify(make().sample(schema).value), '{"__proto__":0}');
  assert.strictEqual({}.type, undefined);
});
test('a schema that doubles at each level is given up quickly', () => {
  const doc = {};
  for (let i = 0; i < 40; i++) doc['L' + i] = { properties: { a: { $ref: '#/L' + (i + 1) }, b: { $ref: '#/L' + (i + 1) } } };
  doc.L40 = { type: 'string' };
  within(200, () => assert.strictEqual(make(doc).sample({ $ref: '#/L0' }).ok, false));
});
test('wrong types never throw', () => {
  [null, 3, 'x', [], { properties: [] }, { properties: { a: null } }, { allOf: {} }, { anyOf: [] }, { items: 3, type: 'array' }, { enum: {} }, { type: {} }, { $ref: 3 }]
    .forEach((s) => assert.doesNotThrow(() => make().sample(s)));
});
test('measure stops at the limit', () => {
  assert.strictEqual(make().measure({ a: 1 }), '{"a":1}'.length);
  assert.strictEqual(make().measure('x'.repeat(70000)), Infinity);
});

test('fields lists the properties of an object, with allOf and required', () => {
  const doc = { A: { required: ['a'], properties: { a: { type: 'string' }, id: { readOnly: true } } } };
  const got = make(doc).fields({ allOf: [{ $ref: '#/A' }, { properties: { b: { type: 'integer' } } }] });
  assert.deepStrictEqual(got.list.map((f) => [f.name, f.required]), [['a', true], ['b', false]]);
  [null, 3, [], { $ref: '#/none' }, { properties: 3 }].forEach((s) => assert.deepStrictEqual(make().fields(s).list, []));
});
test('a number keeps to limits it must not reach', () => {
  const n = (s) => make().sample({ type: 'number', ...s }).value, i = (s) => make().sample({ type: 'integer', ...s }).value;
  assert.deepStrictEqual([n({ exclusiveMinimum: 0 }), i({ exclusiveMinimum: 5 }), i({ minimum: 0, exclusiveMinimum: true }), i({ exclusiveMaximum: 0 }), n({ exclusiveMinimum: 0, exclusiveMaximum: 1 })], [1, 6, 1, -1, 0.5]);
});
