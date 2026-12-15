const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/graphql');
const { normalizeRequest, resolveModel, buildSpec, autoHeaders, bodyError, collectUnresolved, requestFingerprint } = require('../lib/request');
const fixture = require('./fixtures/introspection.json');

const gqlReq = (g, extra) => normalizeRequest(Object.assign({ method: 'POST', url: 'http://h.test/graphql', body: { mode: 'graphql', graphql: g } }, extra));
const schema = () => { const r = G.parseIntrospection(fixture); assert.ok(r.ok, r.error); return r.schema; };

/* ------------------------------------------------------------ body building */

test('payload: query only; variables parsed; operationName only when non-empty', () => {
  assert.deepStrictEqual(JSON.parse(G.buildGraphqlPayload({ query: '{ a }' }).text), { query: '{ a }' });
  assert.strictEqual(G.buildGraphqlPayload({ query: '{ a }' }).text, '{"query":"{ a }"}');
  const p = G.buildGraphqlPayload({ query: 'query Q($id: ID!) { u(id: $id) }', variables: '{ "id": 7, "tags": ["a"] }', operationName: ' Q ' });
  assert.ok(p.ok);
  assert.deepStrictEqual(JSON.parse(p.text), { query: 'query Q($id: ID!) { u(id: $id) }', variables: { id: 7, tags: ['a'] }, operationName: 'Q' });
  assert.deepStrictEqual(Object.keys(JSON.parse(p.text)), ['query', 'variables', 'operationName']);
});

test('payload: empty / whitespace / null variables are omitted; {} is kept', () => {
  ['', '   \n', undefined, 'null'].forEach((v) => assert.ok(!('variables' in JSON.parse(G.buildGraphqlPayload({ query: 'q', variables: v }).text)), String(v)));
  assert.deepStrictEqual(JSON.parse(G.buildGraphqlPayload({ query: 'q', variables: '{}' }).text).variables, {});
  assert.ok(!('operationName' in JSON.parse(G.buildGraphqlPayload({ query: 'q', operationName: '  ' }).text)));
});

test('payload: invalid variables JSON / non-object -> ok:false with a clear error', () => {
  const bad = G.buildGraphqlPayload({ query: 'q', variables: '{ "id": }' });
  assert.strictEqual(bad.ok, false); assert.match(bad.error, /^Variables are not valid JSON: /);
  assert.match(G.buildGraphqlPayload({ query: 'q', variables: '[1]' }).error, /must be a JSON object/);
  assert.match(G.buildGraphqlPayload({ query: 'q', variables: '5' }).error, /must be a JSON object/);
  assert.match(G.buildGraphqlPayload({ query: 'q', variables: '{{id}}' }).error, /not valid JSON/); // unresolved variable
});

test('request model: graphql defaults, spec, auto Content-Type, manual Content-Type respected', () => {
  assert.deepStrictEqual(normalizeRequest({ url: 'x', body: { mode: 'raw', raw: 'a' } }).body.graphql, { query: '', variables: '', operationName: '' }); // legacy request
  const m = gqlReq({ query: '{ a }', variables: '{"x":1}' });
  const spec = buildSpec(resolveModel(m, {}));
  assert.strictEqual(spec.method, 'POST'); assert.strictEqual(spec.body.mode, 'raw');
  assert.deepStrictEqual(JSON.parse(spec.body.raw), { query: '{ a }', variables: { x: 1 } });
  assert.deepStrictEqual(spec.headers.filter((h) => /content-type/i.test(h[0])), [['Content-Type', 'application/json']]);
  assert.deepStrictEqual(autoHeaders(m).map((h) => h.key), ['Content-Type']);
  const manual = gqlReq({ query: '{ a }' }, { headers: [{ key: 'content-type', value: 'application/graphql+json', enabled: true }] });
  assert.deepStrictEqual(buildSpec(resolveModel(manual, {})).headers.filter((h) => /content-type/i.test(h[0])), [['content-type', 'application/graphql+json']]);
  assert.strictEqual(buildSpec(resolveModel(gqlReq({ query: '{ a }' }, { method: 'GET' }), {})).method, 'GET'); // method select is the user's choice
});

test('{{vars}} resolve inside query and variables text before the variables are parsed', () => {
  const m = gqlReq({ query: 'query { user(id: "{{uid}}") { name } }', variables: '{ "id": "{{uid}}", "n": {{n}} }', operationName: '{{op}}' });
  assert.deepStrictEqual(collectUnresolved(m, {}).sort(), ['n', 'op', 'uid']);
  assert.ok(bodyError(resolveModel(m, {})) !== ''); // unresolved -> invalid JSON -> blocked
  const r = resolveModel(m, { uid: 'u1', n: '5', op: 'Q' });
  assert.strictEqual(bodyError(r), '');
  assert.deepStrictEqual(JSON.parse(buildSpec(r).body.raw), { query: 'query { user(id: "u1") { name } }', variables: { id: 'u1', n: 5 }, operationName: 'Q' });
  assert.match(bodyError(resolveModel(gqlReq({ query: 'q', variables: '{bad' }), {})), /not valid JSON/);
  assert.strictEqual(bodyError(resolveModel(normalizeRequest({ url: 'x' }), {})), '');
});

test('fingerprint covers graphql fields; a request without them equals a fresh one', () => {
  const a = gqlReq({ query: '{ a }' });
  assert.notStrictEqual(requestFingerprint(a), requestFingerprint(gqlReq({ query: '{ b }' })));
  assert.notStrictEqual(requestFingerprint(a), requestFingerprint(gqlReq({ query: '{ a }', variables: '{}' })));
  assert.notStrictEqual(requestFingerprint(a), requestFingerprint(gqlReq({ query: '{ a }', operationName: 'X' })));
  const legacy = { method: 'GET', url: 'http://a', body: { mode: 'none' } };
  assert.strictEqual(requestFingerprint(legacy), requestFingerprint(normalizeRequest({ url: 'http://a' })));
});

/* ------------------------------------------------------------ responses */

test('graphqlErrorMessages: only a non-empty top-level errors array counts', () => {
  assert.deepStrictEqual(G.graphqlErrorMessages('{"data":null,"errors":[{"message":"boom"},{"message":"two"},{"x":1}]}'), ['boom', 'two', '{"x":1}']);
  assert.deepStrictEqual(G.graphqlErrorMessages('{"data":{"a":1},"errors":[]}'), []);
  assert.deepStrictEqual(G.graphqlErrorMessages('{"data":{"errors":[{"message":"nested"}]}}'), []);
  assert.deepStrictEqual(G.graphqlErrorMessages('{"errors":"nope"}'), []);
  assert.deepStrictEqual(G.graphqlErrorMessages('[{"errors":[1]}]'), []);
  assert.deepStrictEqual(G.graphqlErrorMessages('<html>"errors"'), []);
  assert.deepStrictEqual(G.graphqlErrorMessages(''), []);
  assert.deepStrictEqual(G.graphqlErrorMessages(null), []);
});

/* ------------------------------------------------------------ introspection */

test('introspection: types, fields, args, return types, descriptions, enums, unions, inputs', () => {
  const s = schema();
  assert.strictEqual(s.queryType, 'Query'); assert.strictEqual(s.mutationType, 'Mutation'); assert.strictEqual(s.subscriptionType, null);
  assert.strictEqual(s.typeCount, 11);
  assert.ok(!('__Schema' in s.types));
  const q = s.types.Query;
  const users = q.fields.find((f) => f.name === 'users');
  assert.strictEqual(users.type, '[User!]!'); assert.strictEqual(users.named, 'User'); assert.strictEqual(users.description, 'List users');
  assert.deepStrictEqual(users.args.map((a) => [a.name, a.type, a.required, a.defaultValue]), [['limit', 'Int', false, '10'], ['role', 'Role', false, '']]);
  const user = q.fields.find((f) => f.name === 'user');
  assert.deepStrictEqual(user.args.map((a) => [a.name, a.type, a.required, a.description]), [['id', 'ID!', true, 'User id']]);
  assert.strictEqual(q.fields.find((f) => f.name === 'search').type, '[SearchResult!]');
  assert.strictEqual(q.fields.find((f) => f.name === 'legacyPing').deprecated, true);
  assert.deepStrictEqual(s.types.Role.enumValues.map((v) => [v.name, v.description]), [['ADMIN', 'Everything'], ['GUEST', '']]);
  assert.deepStrictEqual(s.types.SearchResult.possibleTypes, ['User', 'Post']);
  assert.deepStrictEqual(s.types.CreateUserInput.inputFields.map((f) => [f.name, f.type, f.required]), [['name', 'String!', true], ['role', 'Role', false]]);
  assert.strictEqual(s.types.User.description, 'A person');
  assert.deepStrictEqual(G.rootTypes(s).map((r) => [r.label, r.name]), [['Query', 'Query'], ['Mutation', 'Mutation']]);
});

test('introspection: JSON text, unwrapped {__schema} and error cases', () => {
  assert.ok(G.parseIntrospection(JSON.stringify(fixture)).ok);
  assert.ok(G.parseIntrospection({ __schema: fixture.data.__schema }).ok);
  assert.match(G.parseIntrospection('<html>').error, /not JSON/);
  assert.match(G.parseIntrospection([]).error, /not a JSON object/);
  assert.match(G.parseIntrospection({ data: null, errors: [{ message: 'introspection is disabled' }] }).error, /introspection is disabled/);
  assert.match(G.parseIntrospection({ data: {} }).error, /No __schema/);
  assert.match(G.parseIntrospection({ data: { __schema: { types: [] } } }).error, /incomplete/);
  assert.match(G.parseIntrospection({ data: { __schema: { queryType: { name: 'Q' }, types: [{ kind: 'OBJECT', name: 'Other' }] } } }).error, /query type "Q" is missing/);
});

test('schemaKey: origin + path only; invalid -> empty', () => {
  assert.strictEqual(G.schemaKey('https://Api.Example.com:8443/graphql?x=1#h'), 'https://api.example.com:8443/graphql');
  assert.strictEqual(G.schemaKey('http://h.test'), 'http://h.test/');
  assert.strictEqual(G.schemaKey('not a url'), '');
  assert.strictEqual(G.schemaKey(''), '');
});

test('pruneSchemas: newest N kept, byte cap enforced, oversized dropped, input untouched', () => {
  const mk = (n, size) => ({ fetchedAt: n, size, schema: { queryType: 'Q', types: {} } });
  const store = {}; for (let i = 1; i <= 7; i++) store['k' + i] = mk(i, 10);
  const out = G.pruneSchemas(store, 5, 1000);
  assert.deepStrictEqual(Object.keys(out).sort(), ['k3', 'k4', 'k5', 'k6', 'k7']);
  assert.strictEqual(Object.keys(store).length, 7);
  const big = { a: mk(3, 600), b: mk(2, 600), c: mk(1, 300) };
  assert.deepStrictEqual(Object.keys(G.pruneSchemas(big, 5, 1000)).sort(), ['a', 'c']); // b would push past the cap, older c still fits
  assert.deepStrictEqual(Object.keys(G.pruneSchemas({ x: mk(1, 2000) }, 5, 1000)), []);
  assert.deepStrictEqual(G.pruneSchemas(null, 5, 10), {});
  assert.deepStrictEqual(Object.keys(G.pruneSchemas({ x: { fetchedAt: 1, schema: { a: 1 } }, y: { fetchedAt: 2 } }, 5, 1000)), ['x']); // size computed when missing; entries without schema dropped
});

/* ------------------------------------------------------------ skeletons */

test('fieldSkeleton: required args only, scalar/enum selection of the return type, depth 1', () => {
  const s = schema();
  assert.strictEqual(G.fieldSkeleton(s, 'Query', 'user'), 'user(id: $id) { id name role }'); // nick deprecated, posts has a required arg, friends is an object
  assert.strictEqual(G.fieldSkeleton(s, 'Query', 'users'), 'users { id name role }');        // optional args left out
  assert.strictEqual(G.fieldSkeleton(s, 'Query', 'search'), 'search(term: $term) { __typename }'); // union
  assert.strictEqual(G.fieldSkeleton(s, 'Query', 'version'), 'version');                       // scalar: no braces
  assert.strictEqual(G.fieldSkeleton(s, 'Mutation', 'createUser'), 'createUser(input: $input) { id name role }');
  assert.strictEqual(G.fieldSkeleton(s, 'Query', 'nope'), '');
  assert.strictEqual(G.fieldSkeleton(s, 'Nope', 'user'), '');
});

/* ------------------------------------------------------------ autocomplete scanner */

const at = (src) => { const pos = src.indexOf('|'); return G.fieldsAtCursor(src.replace('|', ''), pos, schema()); };
const names = (r) => r && r.fields.map((f) => f.name);

test('fieldsAtCursor: root, prefix filtering, nested through args and list types', () => {
  assert.deepStrictEqual([at('{ us|').typeName, ...names(at('{ us|'))], ['Query', 'user', 'users']);
  assert.strictEqual(at('{ us|').prefix, 'us');
  assert.deepStrictEqual(names(at('{ user(id: 1) { na| } }')), ['name']);
  assert.strictEqual(at('{ user(id: 1) { na| } }').typeName, 'User');
  assert.deepStrictEqual(names(at('{ user(id: 1) { | } }')), ['id', 'name', 'role', 'nick', 'posts', 'friends', '__typename']);
  assert.strictEqual(at('{ users { friends { | } } }').typeName, 'User');
  assert.strictEqual(at('{ users { friends { posts(first: 3) { | } } } }').typeName, 'Post');
  assert.deepStrictEqual(names(at('{ VER| }')), ['version']); // prefix match is case-insensitive
  assert.strictEqual(at('{ users { id } | }').typeName, 'Query'); // back at the root after a closed selection
});

test('fieldsAtCursor: operations, aliases, fragments, variable definitions', () => {
  assert.strictEqual(at('mutation { createUser(input: {name: "x"}) { | } }').typeName, 'User');
  assert.strictEqual(at('mutation { | }').typeName, 'Mutation');
  assert.deepStrictEqual(names(at('mutation { cr| }')), ['createUser']);
  assert.strictEqual(at('query Q($id: ID!, $r: Role = ADMIN) { | }').typeName, 'Query');
  assert.strictEqual(at('{ me: user(id: 1) { | } }').typeName, 'User');
  assert.strictEqual(at('{ search(term: "a") { ... on Post { | } } }').typeName, 'Post');
  assert.strictEqual(at('{ search(term: "a") { ... on User { | } } }').typeName, 'User');
  assert.strictEqual(at('{ users { ... { | } } }').typeName, 'User');
  assert.strictEqual(at('{ users { ...Frag friends @include(if: $x) { | } } }').typeName, 'User');
  assert.strictEqual(at('fragment F on User { | }').typeName, 'User');
  assert.deepStrictEqual(names(at('{ search(term: "a") { | } }')), ['__typename']); // union: only __typename
});

test('fieldsAtCursor: braces/parens in strings and comments, and no-context positions', () => {
  assert.strictEqual(at('{ user(id: "}{)(") { | } }').typeName, 'User');
  assert.strictEqual(at('{ user(id: """a } b""") { | } }').typeName, 'User');
  assert.strictEqual(at('{ # { ( "\n  | }').typeName, 'Query');
  assert.strictEqual(at('{ user(id: |'), null);            // inside an argument list
  assert.strictEqual(at('{ user(id: "ab|'), null);          // inside a string
  assert.strictEqual(at('{ # comment |'), null);            // inside a comment
  assert.strictEqual(at('| { a }'), null);                  // outside any selection set
  assert.strictEqual(at('{ users { id } } |'), null);
  assert.strictEqual(at('{ version { | } }'), null);        // scalar: nothing to select
  assert.strictEqual(at('{ nope { | } }'), null);           // unknown field
  assert.strictEqual(at('{ users { ... on | } }'), null);   // type condition position
  assert.strictEqual(at('{ users { ...| } }'), null);
  assert.strictEqual(at('{ users { id @| } }'), null);      // directive name
  assert.strictEqual(at('{ users { id } } } |'), null);     // unbalanced closing braces do not throw
  assert.strictEqual(G.fieldsAtCursor('{ a }', 2, null), null);
  assert.strictEqual(G.fieldsAtCursor(undefined, 0, schema()), null);
});

/* ---- schemas that do not have the expected shape (issue #28) ---- */

const rawSchema = (queryName, types) => ({ data: { __schema: { queryType: { name: queryName }, types } } });

test('parseIntrospection: a root type named like an Object.prototype member is not found', () => {
  for (const name of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
    const r = G.parseIntrospection(rawSchema(name, []));
    assert.strictEqual(r.ok, false, name);
    assert.match(r.error, /missing from its types/);
  }
  // a real type with such a name still works
  const ok = G.parseIntrospection(rawSchema('constructor', [{ name: 'constructor', kind: 'OBJECT', fields: [{ name: 'a', type: { kind: 'SCALAR', name: 'Int' } }] }]));
  assert.ok(ok.ok, ok.error);
  assert.deepStrictEqual(G.rootTypes(ok.schema).map((r) => r.type.fields.length), [1]);
});

test('parseIntrospection: entries that are not objects are skipped, and no JSON value makes it throw', () => {
  const r = G.parseIntrospection(rawSchema('Q', [null, 5, 'x', {
    name: 'Q', kind: 'OBJECT',
    fields: [null, 7, { name: 'f', args: [null, 'a', { name: 'id', type: { kind: 'SCALAR', name: 'ID' } }], type: { kind: 'OBJECT', name: 'Q' } }],
    inputFields: [null], enumValues: [null, { name: 'A' }], possibleTypes: [null, 3],
  }]));
  assert.ok(r.ok, r.error);
  const q = r.schema.types.Q;
  assert.deepStrictEqual(q.fields.map((f) => f.name), ['f']);
  assert.deepStrictEqual(q.fields[0].args.map((a) => a.name), ['id']);
  assert.deepStrictEqual([q.inputFields.length, q.enumValues.length, q.possibleTypes.length], [0, 1, 0]);
  for (const v of [null, 1, 'x', [], {}, { data: null }, { data: { __schema: 5 } }, { __schema: { queryType: 'Q', types: {} } }, rawSchema('Q', [{ name: 'Q', fields: 'no' }])]) {
    assert.doesNotThrow(() => G.parseIntrospection(v));
  }
});

test('a field whose type is named like an Object.prototype member resolves to nothing', () => {
  const r = G.parseIntrospection(rawSchema('Q', [{ name: 'Q', kind: 'OBJECT', fields: [{ name: 'f', type: { kind: 'OBJECT', name: 'valueOf' } }] }]));
  assert.ok(r.ok, r.error);
  assert.strictEqual(G.schemaType(r.schema, 'valueOf'), null);
  assert.strictEqual(G.schemaType(r.schema, 'Q').name, 'Q');
  assert.strictEqual(G.fieldSkeleton(r.schema, 'valueOf', 'f'), '');
  assert.strictEqual(G.fieldSkeleton(r.schema, 'Q', 'f'), 'f { __typename }');
  assert.strictEqual(G.fieldsAtCursor('{ f { ', 6, r.schema), null);
});

test('isUsableSchema: what the app may keep from a stored workspace', () => {
  assert.strictEqual(G.isUsableSchema(schema()), true);
  assert.strictEqual(G.isUsableSchema(JSON.parse(JSON.stringify(schema()))), true); // as read back from workspace.json
  const type = (o) => Object.assign({ name: 'Q', kind: 'OBJECT', description: '', fields: [], inputFields: [], enumValues: [], possibleTypes: [] }, o);
  assert.strictEqual(G.isUsableSchema({ queryType: 'Q', types: { Q: type() } }), true);
  for (const bad of [
    null, 5, [], {},
    { queryType: 'toString', mutationType: null, subscriptionType: null, typeCount: 0, types: {} }, // what 0.5.0 stored for the hostile answer
    { queryType: 'Q', types: [] },
    { queryType: 'Q', types: { Q: null } },
    { queryType: 'Q', types: { Q: type({ fields: 'x' }) } },
    { queryType: 'Q', types: { Q: type({ fields: [null] }) } },
    { queryType: 'Q', types: { Q: type({ fields: [{ name: 'f' }] }) } }, // a field without its args list
    { queryType: 'Q', types: { Q: type(), R: type({ kind: 5 }) } },
    { queryType: 'Q', mutationType: 'constructor', types: { Q: type() } },
  ]) assert.strictEqual(G.isUsableSchema(bad), false, JSON.stringify(bad));
});

/* Issue 38: GraphQL variables keep numbers a double cannot hold. */
test('buildGraphqlPayload sends big integers and long decimals in variables as written', () => {
  const G = require('../lib/graphql');
  const p = G.buildGraphqlPayload({ query: 'query($id: ID!){ n(id:$id){ id } }', variables: '{\n  "id": 12345678901234567890,\n  "ids": [9007199254740993, 2],\n  "amount": 0.12345678901234567890\n}' });
  assert.strictEqual(p.ok, true);
  assert.strictEqual(p.text, '{"query":"query($id: ID!){ n(id:$id){ id } }","variables":{"id":12345678901234567890,"ids":[9007199254740993,2],"amount":0.12345678901234567890}}');
  // The usual rules still hold.
  assert.strictEqual(G.buildGraphqlPayload({ query: 'q', variables: '12345678901234567890' }).ok, false);
  assert.strictEqual(G.buildGraphqlPayload({ query: 'q', variables: '[12345678901234567890]' }).ok, false);
  assert.match(G.buildGraphqlPayload({ query: 'q', variables: '{"id":12345678901234567890' }).error, /^Variables are not valid JSON: /);
  assert.match(G.buildGraphqlPayload({ query: 'q', variables: '{12345678901234567890: 1}' }).error, /^Variables are not valid JSON: /); // a number is not a key
  assert.strictEqual(G.parseGraphqlRequestBody('{"query":"q","variables":{12345678901234567890:1}}'), null);
  assert.strictEqual(G.buildGraphqlPayload({ query: 'q', variables: '{"id":7}' }).text, '{"query":"q","variables":{"id":7}}');
});
test('cURL import of a GraphQL body keeps big numbers in the variables', () => {
  const G = require('../lib/graphql');
  const g = G.parseGraphqlRequestBody('{"query":"q","variables":{"id":12345678901234567890}}');
  assert.strictEqual(g.variables, '{\n  "id": 12345678901234567890\n}');
  assert.strictEqual(G.buildGraphqlPayload(g).text, '{"query":"q","variables":{"id":12345678901234567890}}');
});

test('issue 49: fields, arguments, input fields and enum values without a name are left out, not listed as "undefined"', () => {
  const G = require('../lib/graphql');
  const str = { kind: 'SCALAR', name: 'String' };
  const r = G.parseIntrospection({ __schema: { queryType: { name: 'Query' }, types: [
    { kind: 'OBJECT', name: 'Query', fields: [
      { name: 'ok', type: str, args: [{ name: 'a', type: str }, { type: str }, { name: 7, type: str }, { name: '', type: str }] },
      { type: str }, { name: null, type: str }, { name: '', type: str }, { name: 42, type: str }
    ] },
    { kind: 'INPUT_OBJECT', name: 'In', inputFields: [{ name: 'x', type: str }, { type: str }] },
    { kind: 'ENUM', name: 'E', enumValues: [{ name: 'A' }, {}, { name: null }] },
    str
  ] } });
  assert.strictEqual(r.ok, true, r.error);
  assert.deepStrictEqual(r.schema.types.Query.fields.map((f) => f.name), ['ok']);
  assert.deepStrictEqual(r.schema.types.Query.fields[0].args.map((a) => a.name), ['a']);
  assert.deepStrictEqual(r.schema.types.In.inputFields.map((f) => f.name), ['x']);
  assert.deepStrictEqual(r.schema.types.E.enumValues.map((v) => v.name), ['A']);
  assert.ok(!JSON.stringify(r.schema).includes('undefined') && !JSON.stringify(r.schema).includes('"null"'));
});
