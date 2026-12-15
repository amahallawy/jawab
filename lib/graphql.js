/*
 * GraphQL helpers: request body building, introspection parsing into a compact schema model, field skeletons,
 * a brace-depth scanner for autocomplete, and response error counting. Pure; UMD-lite.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }
  function isPlain(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  var hasOwn = Object.prototype.hasOwnProperty;
  /** Entries of a list that are objects; anything else a server put there is skipped. [] when it is not a list. */
  function objects(list) { return Array.isArray(list) ? list.filter(isPlain) : []; }
  /** The entries of a schema list that have a name. One without (a broken introspection answer) was listed as "undefined" (issue 49). */
  function named(list) { return objects(list).filter(function (x) { return typeof x.name === 'string' && x.name !== ''; }); }

  /* ------------------------------------------------------------ request body */

  /**
   * gql = {query, variables (JSON text), operationName}; expects {{vars}} to be resolved already.
   * -> {ok, text} with the JSON request body, or {ok:false, error} when the variables text is not a JSON object.
   * Empty variables text is omitted; operationName is only sent when non-empty.
   */
  function buildGraphqlPayload(gql) {
    gql = gql || {};
    var payload = { query: String(gql.query == null ? '' : gql.query) };
    var vtext = String(gql.variables == null ? '' : gql.variables).trim();
    if (vtext !== '') {
      var parsed;
      // Parsed and written back with numbers as typed: a 64-bit id must not be rounded on its way to the server.
      try { parsed = lib('format').parseJsonExact(vtext); } catch (e) { return { ok: false, text: '', error: 'Variables are not valid JSON: ' + e.message }; }
      if (parsed !== null) {
        if (!isPlain(parsed) || lib('format').isExactNumber(parsed)) return { ok: false, text: '', error: 'Variables must be a JSON object, e.g. {"id": 1}' };
        payload.variables = parsed;
      }
    }
    var op = String(gql.operationName == null ? '' : gql.operationName).trim();
    if (op) payload.operationName = op;
    return { ok: true, text: lib('format').stringifyJsonExact(payload), error: '' };
  }

  /** cURL import: {query, variables, operationName} (variables as pretty JSON text) when this JSON body is a plain GraphQL request, else null. */
  function parseGraphqlRequestBody(text) {
    var o;
    try { o = lib('format').parseJsonExact(String(text)); } catch (e) { return null; }
    if (!isPlain(o) || typeof o.query !== 'string') return null;
    var extra = Object.keys(o).filter(function (k) { return k !== 'query' && k !== 'variables' && k !== 'operationName'; });
    if (extra.length) return null; // e.g. "extensions": converting would silently drop it, so keep such bodies raw
    if (o.variables != null && (!isPlain(o.variables) || lib('format').isExactNumber(o.variables))) return null;
    if (o.operationName != null && typeof o.operationName !== 'string') return null;
    return {
      query: o.query,
      variables: o.variables == null ? '' : lib('format').stringifyJsonExact(o.variables, 2),
      operationName: o.operationName || ''
    };
  }

  /** Messages of a non-empty top-level "errors" array in a response body (text), else []. */
  function graphqlErrorMessages(bodyText) {
    var t = String(bodyText == null ? '' : bodyText);
    if (t.length > 5000000 || t.indexOf('"errors"') < 0 || !/^\s*\{/.test(t)) return [];
    var o;
    try { o = JSON.parse(t); } catch (e) { return []; }
    if (!isPlain(o) || !Array.isArray(o.errors)) return [];
    return o.errors.map(function (e) { return e && typeof e.message === 'string' ? e.message : JSON.stringify(e).slice(0, 200); });
  }

  /* ------------------------------------------------------------ introspection */

  var INTROSPECTION_QUERY = [
    'query IntrospectionQuery {',
    '  __schema {',
    '    queryType { name } mutationType { name } subscriptionType { name }',
    '    types { ...FullType }',
    '  }',
    '}',
    'fragment FullType on __Type {',
    '  kind name description',
    '  fields(includeDeprecated: true) { name description args { ...InputValue } type { ...TypeRef } isDeprecated }',
    '  inputFields { ...InputValue }',
    '  interfaces { ...TypeRef }',
    '  enumValues(includeDeprecated: true) { name description isDeprecated }',
    '  possibleTypes { ...TypeRef }',
    '}',
    'fragment InputValue on __InputValue { name description type { ...TypeRef } defaultValue }',
    'fragment TypeRef on __Type { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } } }'
  ].join('\n');

  var MAX_WRAP = 32; // NON_NULL / LIST wrappers followed around a type; the introspection query itself asks for 8
  function typeString(t, depth) {
    depth = depth || 0;
    if (!isPlain(t) || depth > MAX_WRAP) return '?';
    if (t.kind === 'NON_NULL') return typeString(t.ofType, depth + 1) + '!';
    if (t.kind === 'LIST') return '[' + typeString(t.ofType, depth + 1) + ']';
    return typeof t.name === 'string' && t.name ? t.name : '?';
  }
  function namedType(t) {
    for (var i = 0; isPlain(t) && !t.name && t.ofType && i <= MAX_WRAP; i++) t = t.ofType;
    return isPlain(t) && typeof t.name === 'string' ? t.name : '';
  }
  function text(s) { return typeof s === 'string' ? s.trim() : ''; }

  function inputValue(v) {
    return {
      name: String(v.name), description: text(v.description), type: typeString(v.type), named: namedType(v.type),
      required: isPlain(v.type) && v.type.kind === 'NON_NULL' && (v.defaultValue === null || v.defaultValue === undefined),
      defaultValue: typeof v.defaultValue === 'string' ? v.defaultValue : ''
    };
  }

  /**
   * Introspection result (parsed object or JSON text; with or without the {data:} wrapper) -> {ok, schema} | {ok:false, error}.
   * schema = {queryType, mutationType, subscriptionType, typeCount, types: {Name: {name, kind, description, fields, inputFields, enumValues, possibleTypes}}}
   * with fields = [{name, description, type, named, deprecated, args:[{name, description, type, named, required, defaultValue}]}].
   */
  function parseIntrospection(input) {
    var o = input;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { return { ok: false, error: 'Response is not JSON' }; } }
    if (!isPlain(o)) return { ok: false, error: 'Response is not a JSON object' };
    var sch = isPlain(o.data) && o.data.__schema ? o.data.__schema : o.__schema;
    if (!isPlain(sch)) {
      var msg = Array.isArray(o.errors) && o.errors[0] && o.errors[0].message ? ': ' + String(o.errors[0].message).slice(0, 200) : '';
      return { ok: false, error: 'No __schema in the response' + msg + (msg ? '' : ' (introspection may be disabled)') };
    }
    if (!Array.isArray(sch.types) || !isPlain(sch.queryType) || !sch.queryType.name) return { ok: false, error: 'Schema is incomplete (no types or query type)' };
    var types = {}, count = 0;
    sch.types.forEach(function (t) {
      if (!isPlain(t) || typeof t.name !== 'string' || t.name.indexOf('__') === 0) return;
      var out = { name: t.name, kind: String(t.kind || ''), description: text(t.description), fields: [], inputFields: [], enumValues: [], possibleTypes: [] };
      named(t.fields).forEach(function (f) {
        out.fields.push({
          name: f.name, description: text(f.description), type: typeString(f.type), named: namedType(f.type), deprecated: !!f.isDeprecated,
          args: named(f.args).map(inputValue)
        });
      });
      named(t.inputFields).forEach(function (f) { out.inputFields.push(inputValue(f)); });
      named(t.enumValues).forEach(function (v) { out.enumValues.push({ name: v.name, description: text(v.description), deprecated: !!v.isDeprecated }); });
      objects(t.possibleTypes).forEach(function (p) { var n = namedType(p); if (n) out.possibleTypes.push(n); });
      if (!hasOwn.call(types, t.name)) count++;
      types[t.name] = out;
    });
    function rootName(r) { return isPlain(r) && typeof r.name === 'string' && hasOwn.call(types, r.name) ? r.name : null; }
    var q = rootName(sch.queryType);
    if (!q) return { ok: false, error: 'Schema query type "' + sch.queryType.name + '" is missing from its types' };
    return { ok: true, schema: { queryType: q, mutationType: rootName(sch.mutationType), subscriptionType: rootName(sch.subscriptionType), typeCount: count, types: types } };
  }

  /** Key a schema is stored under: origin + path of the (resolved) URL; query string and hash are ignored. '' when not an absolute URL. */
  function schemaKey(url) {
    try { var u = new URL(String(url)); return u.origin + u.pathname; } catch (e) { return ''; }
  }

  /**
   * store = {key: {fetchedAt, size?, schema}} -> new store holding at most maxCount entries and maxBytes of JSON,
   * keeping the most recently fetched. An entry that alone exceeds maxBytes is dropped.
   */
  function pruneSchemas(store, maxCount, maxBytes) {
    var list = Object.keys(store || {}).filter(function (k) { return store[k] && store[k].schema; }).map(function (k) {
      var e = store[k];
      return { key: k, entry: e, size: typeof e.size === 'number' ? e.size : JSON.stringify(e.schema).length };
    }).sort(function (a, b) { return (b.entry.fetchedAt || 0) - (a.entry.fetchedAt || 0); });
    var out = {}, total = 0, n = 0;
    list.forEach(function (x) {
      if (n >= maxCount || total + x.size > maxBytes) return;
      out[x.key] = x.entry; total += x.size; n++;
    });
    return out;
  }

  /* ------------------------------------------------------------ explorer helpers */

  /** The type called `name` in a parsed schema, or null. Only the schema's own types: "toString" is not one because every object has it. */
  function schemaType(schema, name) {
    return schema && isPlain(schema.types) && typeof name === 'string' && hasOwn.call(schema.types, name) && isPlain(schema.types[name]) ? schema.types[name] : null;
  }

  /**
   * Is this a schema model as parseIntrospection builds it? Checked before a schema read back from workspace.json is used:
   * the explorer and autocomplete walk these lists without looking again.
   */
  function isUsableSchema(schema) {
    if (!isPlain(schema) || !isPlain(schema.types) || !schemaType(schema, schema.queryType)) return false;
    var roots = [schema.mutationType, schema.subscriptionType];
    for (var r = 0; r < roots.length; r++) if (roots[r] != null && !schemaType(schema, roots[r])) return false;
    function str(v) { return typeof v === 'string'; }
    function valueOk(a) { return isPlain(a) && str(a.name) && str(a.type) && str(a.named) && str(a.description) && str(a.defaultValue); }
    return Object.keys(schema.types).every(function (k) {
      var t = schema.types[k];
      return isPlain(t) && str(t.name) && str(t.kind) && str(t.description) &&
        Array.isArray(t.fields) && t.fields.every(function (f) { return isPlain(f) && str(f.name) && str(f.type) && str(f.named) && str(f.description) && Array.isArray(f.args) && f.args.every(valueOk); }) &&
        Array.isArray(t.inputFields) && t.inputFields.every(valueOk) &&
        Array.isArray(t.enumValues) && t.enumValues.every(function (v) { return isPlain(v) && str(v.name) && str(v.description); }) &&
        Array.isArray(t.possibleTypes) && t.possibleTypes.every(str);
    });
  }

  function kindOf(schema, name) { var t = schemaType(schema, name); return t ? t.kind : ''; }
  function isLeaf(schema, name) { var k = kindOf(schema, name); return k === 'SCALAR' || k === 'ENUM'; }
  function requiredArgs(f) { return f.args.filter(function (a) { return a.required; }); }

  /** Root operation types present in the schema: [{label:'Query', name:'Query', type}] */
  function rootTypes(schema) {
    return [['Query', schema.queryType], ['Mutation', schema.mutationType], ['Subscription', schema.subscriptionType]]
      .filter(function (r) { return r[1] && schemaType(schema, r[1]); })
      .map(function (r) { return { label: r[0], name: r[1], type: schemaType(schema, r[1]) }; });
  }

  /**
   * `fieldName(arg: $arg) { scalarA scalarB }` for a field of `typeName`. Only REQUIRED arguments are listed (the others are
   * optional and an undeclared $variable would make the query invalid). The selection holds the scalar / enum fields of the
   * return type that need no arguments (depth 1, deprecated skipped, max 25); no braces when the field itself is a scalar / enum.
   */
  function fieldSkeleton(schema, typeName, fieldName) {
    var t = schemaType(schema, typeName);
    var f = t && t.fields.filter(function (x) { return x.name === fieldName; })[0];
    if (!f) return '';
    var out = f.name;
    var req = requiredArgs(f);
    if (req.length) out += '(' + req.map(function (a) { return a.name + ': $' + a.name; }).join(', ') + ')';
    if (isLeaf(schema, f.named)) return out;
    var rt = schemaType(schema, f.named), names = [];
    if (rt && (rt.kind === 'OBJECT' || rt.kind === 'INTERFACE')) {
      names = rt.fields.filter(function (x) { return !x.deprecated && !requiredArgs(x).length && isLeaf(schema, x.named); }).map(function (x) { return x.name; }).slice(0, 25);
    }
    return out + ' { ' + (names.length ? names.join(' ') : '__typename') + ' }';
  }

  /* ------------------------------------------------------------ autocomplete scanner */

  function fieldNamed(schema, typeName, field) {
    var t = schemaType(schema, typeName);
    var f = t && t.fields.filter(function (x) { return x.name === field; })[0];
    return f ? f.named : null;
  }

  /**
   * Which type's fields can be suggested at `pos` in `query`? Brace-depth scan (no real parser): tracks `{` / `}`, skips (...)
   * argument lists, strings and # comments, and resolves each opened selection set from the operation keyword, the field name
   * in front of it, or `... on Type` / `fragment X on Type`.
   * -> null (no suggestion context) or {typeName, prefix, fields:[{name, type, description}]} filtered by the partial word before pos.
   */
  function fieldsAtCursor(query, pos, schema) {
    if (!schema || !schema.types) return null;
    query = String(query || '');
    pos = Math.max(0, Math.min(pos, query.length));
    var ps = pos;
    while (ps > 0 && /[A-Za-z0-9_]/.test(query[ps - 1])) ps--;
    var prefix = query.slice(ps, pos);
    if (/^[0-9]/.test(prefix)) return null;
    var before = query.slice(0, ps);
    if (/[$@.]$/.test(before) || /\.\.\.\s*(on\s+)?$/.test(before) || /\bfragment\s+\w+\s+on\s+$/.test(before) || /\bfragment\s+$/.test(before)) return null;

    var stack = [], paren = 0, i = 0, n = ps;
    var pendingField = null, pendingType = null, pendingOp = null, spread = false, expectType = false, fragment = false;
    function reset() { pendingField = pendingType = pendingOp = null; spread = expectType = fragment = false; }
    while (i < n) {
      var c = query[i];
      if (c === '#') { while (i < n && query[i] !== '\n') i++; if (i >= n) return null; continue; }
      if (c === '"') {
        if (query.substr(i, 3) === '"""') {
          var e3 = query.indexOf('"""', i + 3);
          if (e3 < 0 || e3 + 3 > n) return null;
          i = e3 + 3;
        } else {
          i++;
          while (i < n && query[i] !== '"') i += query[i] === '\\' ? 2 : 1;
          if (i >= n) return null;
          i++;
        }
        continue;
      }
      if (c === '(') { paren++; i++; continue; }
      if (c === ')') { paren = Math.max(0, paren - 1); i++; continue; }
      if (paren > 0) { i++; continue; }
      if (c === '{') {
        var type = null, top = stack.length ? stack[stack.length - 1] : null;
        if (pendingType) type = pendingType;
        else if (spread) type = top ? top.type : null;
        else if (!top) type = pendingOp === 'mutation' ? schema.mutationType : pendingOp === 'subscription' ? schema.subscriptionType : schema.queryType;
        else if (pendingField) type = fieldNamed(schema, top.type, pendingField);
        stack.push({ type: type || null });
        reset(); i++; continue;
      }
      if (c === '}') { stack.pop(); reset(); i++; continue; }
      if (c === '.' && query.substr(i, 3) === '...') { spread = true; pendingField = null; i += 3; continue; }
      if (c === '@' || c === '$') { i++; while (i < n && /[A-Za-z0-9_]/.test(query[i])) i++; continue; }
      if (/[A-Za-z_]/.test(c)) {
        var j = i + 1;
        while (j < n && /[A-Za-z0-9_]/.test(query[j])) j++;
        var name = query.slice(i, j);
        i = j;
        if (expectType) { pendingType = name; expectType = false; spread = false; }
        else if (name === 'on' && (spread || fragment)) expectType = true;
        else if (spread) { spread = false; } // fragment spread: ...Name
        else if (!stack.length) {
          if (name === 'query' || name === 'mutation' || name === 'subscription') pendingOp = name;
          else if (name === 'fragment') fragment = true;
        } else pendingField = name;
        continue;
      }
      i++;
    }
    if (paren > 0 || !stack.length) return null;
    var cur = stack[stack.length - 1].type;
    var t = schemaType(schema, cur);
    if (!t || ['OBJECT', 'INTERFACE', 'UNION'].indexOf(t.kind) < 0) return null; // scalars / enums take no selection
    var lower = prefix.toLowerCase();
    var fields = (t.kind === 'OBJECT' || t.kind === 'INTERFACE' ? t.fields : []).map(function (f) {
      return { name: f.name, type: f.type, description: f.description };
    }).concat([{ name: '__typename', type: 'String!', description: 'Name of the object type' }]).filter(function (f) {
      return lower === '' || f.name.toLowerCase().indexOf(lower) === 0;
    });
    return { typeName: cur, prefix: prefix, fields: fields };
  }

  return {
    GRAPHQL_INTROSPECTION_QUERY: INTROSPECTION_QUERY,
    buildGraphqlPayload: buildGraphqlPayload, parseGraphqlRequestBody: parseGraphqlRequestBody, graphqlErrorMessages: graphqlErrorMessages,
    parseIntrospection: parseIntrospection, schemaKey: schemaKey, pruneSchemas: pruneSchemas, schemaType: schemaType, isUsableSchema: isUsableSchema,
    rootTypes: rootTypes, fieldSkeleton: fieldSkeleton, fieldsAtCursor: fieldsAtCursor
  };
});
