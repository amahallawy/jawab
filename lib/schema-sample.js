/*
 * References inside an OpenAPI document, and sample values built from its schemas. The document is untrusted: nothing it
 * names is fetched or opened, names from it are looked up as own properties only, and what a small schema can grow into is
 * limited (a schema can refer to others that each refer to more).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var MAX_VALUES = 1000;      // most schemas visited for one sample
  var MAX_LEVELS = 20;        // deepest nesting in one sample
  var MAX_CHAIN = 50;         // most references followed one after another
  var MAX_TEXT = 64 * 1024;   // most characters one body may hold

  function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function own(o, key) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined; }

  /** The value at a pointer such as "#/components/schemas/Book", or undefined. */
  function atPointer(doc, ref) {
    var text;
    try { text = decodeURIComponent(ref.slice(1)); } catch (e) { return undefined; }
    if (text === '') return doc;
    if (text.charAt(0) !== '/') return undefined;
    var steps = text.slice(1).split('/'), at = doc;
    for (var i = 0; i < steps.length && at !== undefined; i++) at = own(at, steps[i].replace(/~1/g, '/').replace(/~0/g, '~'));
    return at;
  }

  /**
   * resolve(node) gives {value}, or {value: null, problem: 'external'|'missing'|'loop', ref}. A node without a $ref is its own
   * value. count(n), here and in createSampler, is told of every piece of work, and may throw to end it.
   */
  function createRefs(doc, count) {
    var known = new Map(), found = new Map(); // by reference text: thousands of operations share a few, and chains their steps
    count = count || function () {};
    function at(ref) {
      count(1);
      if (!found.has(ref)) found.set(ref, atPointer(doc, ref));
      return found.get(ref);
    }
    function follow(first) {
      var ref = first, seen = new Set();
      for (;;) {
        if (ref.charAt(0) !== '#') return { value: null, problem: 'external', ref: ref };
        if (seen.has(ref) || seen.size >= MAX_CHAIN) return { value: null, problem: 'loop', ref: ref };
        seen.add(ref);
        var target = at(ref);
        if (target === undefined) return { value: null, problem: 'missing', ref: ref };
        var next = isObject(target) ? own(target, '$ref') : undefined;
        if (typeof next !== 'string') return { value: target };
        ref = next;
      }
    }
    return {
      resolve: function (node) {
        var ref = isObject(node) ? own(node, '$ref') : undefined;
        if (typeof ref !== 'string') return { value: node };
        if (!known.has(ref)) known.set(ref, follow(ref));
        return known.get(ref);
      }
    };
  }

  var TEXT_BY_FORMAT = {
    'date': '2026-01-01', 'date-time': '2026-01-01T00:00:00Z', 'uuid': '00000000-0000-4000-8000-000000000000',
    'email': 'user@example.com', 'uri': 'https://example.com', 'url': 'https://example.com'
  };

  /** {given: true, value} when the schema itself says what a value looks like. onlyMeant: not by a list of allowed values. */
  function givenValue(schema, onlyMeant) {
    if (!isObject(schema)) return { given: false };
    var examples = own(schema, 'examples'), list = onlyMeant ? null : own(schema, 'enum');
    if (own(schema, 'example') !== undefined) return { given: true, value: schema.example };
    if (Array.isArray(examples) && examples.length) return { given: true, value: examples[0] };
    if (own(schema, 'default') !== undefined) return { given: true, value: schema.default };
    if (own(schema, 'const') !== undefined) return { given: true, value: schema.const };
    if (Array.isArray(list) && list.length) return { given: true, value: list[0] };
    return { given: false };
  }

  function sampleNumber(schema) {
    var low = limit('minimum', 'exclusiveMinimum', -Infinity, Math.max), high = limit('maximum', 'exclusiveMaximum', Infinity, Math.min);
    var whole = own(schema, 'type') !== 'number';
    /** An exclusive limit is a number in 3.1, and in 3.0 true beside the ordinary one. */
    function limit(word, exclusive, none, pick) {
      var a = own(schema, word), b = own(schema, exclusive);
      a = typeof a === 'number' ? a : none;
      var at = typeof b === 'number' ? pick(a, b) : a;
      return { at: at, open: b === true || (typeof b === 'number' && at === b) };
    }
    function fits(n) {
      return Number.isFinite(n) && (low.open ? n > low.at : n >= low.at) && (high.open ? n < high.at : n <= high.at) && (!whole || Number.isInteger(n));
    }
    var found = [0, high.at < 0 ? high.at : low.at, Math.floor(low.at) + 1, Math.ceil(high.at) - 1, (low.at + high.at) / 2].filter(fits);
    return found.length ? found[0] : 0;
  }

  /** The type to build: the one named, the first that is not "null" in a list, else what the other keywords imply. */
  function typeOf(schema, count) {
    var type = own(schema, 'type');
    if (Array.isArray(type)) count(type.length);
    if (Array.isArray(type)) type = type.find(function (t) { return typeof t === 'string' && t !== 'null'; });
    if (typeof type === 'string') return type;
    if (isObject(own(schema, 'properties'))) return 'object';
    return own(schema, 'items') !== undefined ? 'array' : 'string';
  }

  function createSampler(refs, count) {
    count = count || function () {};
    var samples = new Map(), fieldLists = new Map(), sizes = new Map();
    var SKIP = {}; // stands for a schema that is already being built, or cannot be found: the caller leaves it out

    /** asFields: the properties of an object schema, one by one, instead of a value. */
    function build(root, asFields) {
      var left = MAX_VALUES, open = new Set(), problems = new Set(), required = new Set(), readLists = new Set();
      function visit() { count(1); if (--left < 0) { var e = new Error('too big'); e.isTooBig = true; throw e; } }

      /** Puts the properties of a schema, and of the parts of its allOf, into props. Later ones win. */
      function collect(schema, props, level) {
        var parts = own(schema, 'allOf'), listed = own(schema, 'properties'), names = own(schema, 'required');
        if (Array.isArray(names) && !readLists.has(names)) { // parts can share one long list
          readLists.add(names);
          count(names.length);
          names.forEach(function (n) { if (typeof n === 'string') required.add(n); });
        }
        if (Array.isArray(parts)) {
          parts.forEach(function (part) {
            visit();
            var r = refs.resolve(part);
            if (r.problem) { problems.add(r.ref); return; }
            if (!isObject(r.value) || open.has(r.value) || level >= MAX_LEVELS) return;
            open.add(r.value);
            collect(r.value, props, level + 1);
            open.delete(r.value);
          });
        }
        if (isObject(listed)) {
          var all = Object.keys(listed);
          count(all.length);
          all.forEach(function (name) { visit(); props.set(name, listed[name]); });
        }
      }

      /** The first schema of a oneOf, anyOf or allOf that can be followed and is not "null". */
      function firstOption(list) {
        for (var i = 0; i < list.length; i++) {
          visit();
          var r = refs.resolve(list[i]);
          if (isObject(r.value) && own(r.value, 'type') !== 'null') return list[i];
        }
        return undefined;
      }

      function value(node, level) {
        visit();
        var r = refs.resolve(node);
        if (r.problem) { problems.add(r.ref); return SKIP; }
        if (!isObject(r.value)) return 'string';
        if (open.has(r.value)) return SKIP;
        var given = givenValue(node); // a reference may have a value of its own beside it
        if (!given.given) given = givenValue(r.value);
        if (given.given) return given.value;
        open.add(r.value);
        var out = make(r.value, level);
        open.delete(r.value);
        return out;
      }

      function makeObject(props, level) {
        var out = Object.create(null); // so that "__proto__" is a name like any other
        if (level >= MAX_LEVELS) return out;
        props.forEach(function (child, name) {
          if (own(child, 'readOnly') === true || own(refs.resolve(child).value, 'readOnly') === true) return;
          var v = value(child, level + 1);
          if (v !== SKIP) out[name] = v;
        });
        return out;
      }

      function make(schema, level) {
        var props = new Map(), type = typeOf(schema, count), options = [];
        collect(schema, props, level);
        if (props.size) return makeObject(props, level);
        ['oneOf', 'anyOf', 'allOf'].forEach(function (word) {
          if (!options.length && Array.isArray(own(schema, word))) options = schema[word];
        });
        var option = firstOption(options);
        if (option !== undefined) return value(option, level);
        if (type === 'object') return makeObject(props, level);
        if (type === 'array') {
          if (level >= MAX_LEVELS) return [];
          var item = own(schema, 'items') === undefined ? 'string' : value(schema.items, level + 1);
          return item === SKIP ? [] : [item];
        }
        if (type === 'integer' || type === 'number') return sampleNumber(schema);
        if (type === 'boolean') return false;
        if (type === 'null') return null;
        var format = own(schema, 'format');
        return (typeof format === 'string' && own(TEXT_BY_FORMAT, format)) || 'string';
      }

      function listFields() {
        var r = refs.resolve(root), props = new Map(), list = [];
        if (r.problem) problems.add(r.ref);
        for (var schema = r.value; isObject(schema) && !open.has(schema);) { // with no properties of its own: the first option that has them
          open.add(schema);
          collect(schema, props, 0);
          if (props.size) break;
          var options = own(schema, 'oneOf') || own(schema, 'anyOf');
          schema = refs.resolve(Array.isArray(options) ? firstOption(options) : undefined).value;
        }
        props.forEach(function (child, name) {
          if (own(child, 'readOnly') !== true) list.push({ name: name, schema: child, required: required.has(name) });
        });
        return { ok: true, list: list, problems: Array.from(problems) };
      }

      try {
        if (asFields) return listFields();
        var v = value(root, 0);
        return { ok: true, value: v === SKIP ? null : v, problems: Array.from(problems) };
      } catch (e) {
        if (e.isTooBig) return { ok: false };
        throw e;
      }
    }

    /** The length of a value's JSON text, or Infinity past MAX_TEXT. It stops there: a huge value is never written out. */
    function size(v) {
      var total = 0;
      function text(s) { count(Math.ceil(Math.min(s.length, MAX_TEXT) / 10)); total += s.length > MAX_TEXT ? Infinity : JSON.stringify(s).length; }
      function walk(x, level) {
        if (level > 200) total = Infinity;
        if (total > MAX_TEXT) return;
        count(1);
        if (typeof x === 'string') text(x);
        else if (Array.isArray(x)) {
          total += 2 + Math.max(0, x.length - 1);
          for (var i = 0; i < x.length && total <= MAX_TEXT; i++) walk(x[i], level + 1);
        } else if (x !== null && typeof x === 'object') {
          var names = 0;
          total += 2;
          for (var key in x) { // not Object.keys: that lists every name of a huge object first
            if (total > MAX_TEXT) break;
            if (!Object.prototype.hasOwnProperty.call(x, key)) continue;
            total += names++ ? 2 : 1; // the colon, and a comma after the first
            text(key);
            walk(x[key], level + 1);
          }
        } else total += String(x).length;
      }
      walk(v, 0);
      return total > MAX_TEXT ? Infinity : total;
    }

    /** fn(), remembered under key when that is an object: one schema or example can serve thousands of operations. */
    function remembered(store, key, fn) {
      if (key === null || typeof key !== 'object') return fn();
      if (!store.has(key)) store.set(key, fn());
      return store.get(key);
    }

    return {
      sample: function (schema) { return remembered(samples, (!givenValue(schema).given && refs.resolve(schema).value) || schema, function () { return build(schema); }); },
      fields: function (schema) { return remembered(fieldLists, refs.resolve(schema).value || schema, function () { return build(schema, true); }); },
      measure: function (v) { return remembered(sizes, v, function () { return size(v); }); }
    };
  }

  return { createRefs: createRefs, createSampler: createSampler, givenValue: givenValue };
});
