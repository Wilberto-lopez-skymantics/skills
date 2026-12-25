'use strict';
/**
 * profile-cases.cjs — derive graded cases from the contracts and the Equivalence Profile
 * (used by `oracle.cjs gen-profile-cases`).
 *
 * A profile-family case needs nothing from SPEC.md: the request comes from the contract and the answer from a
 * profile rule. This file holds those rules once, so no project writes them again and no author who has seen a
 * prototype writes them at all:
 *   - a rule engine that answers one request as the profile does, as far as the profile decides it
 *     (HTTP-9 steps 1, 2, 4 to 6, 8 and 10: route, authentication, content type, parse, validation with every
 *     violation sorted, lookup, preconditions). It grades the probes of probes.cjs whose answer it decides;
 *   - scenarios for the rules that need more than one request: full representations (HTTP-1), string
 *     normalization (SER-9), idempotency (IDEM-3 to IDEM-6), optimistic concurrency (OCC-3, OCC-4), merge patch
 *     (HTTP-2), delete, statechart transitions and pagination (PAGE-1 to PAGE-5).
 *
 * The generator never guesses. A response member it cannot derive is left out and the step compares as a subset;
 * a family whose answer needs SPEC.md is not generated, and the output says which and why. A project turns a
 * case off in `oracle.config.json#profileCases.exclude` (with its reason), and a rule the project overrides
 * (`manifest.profileOverrides`) drops every case that cites it.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./sdd-lib.cjs');
const P = require('./probes.cjs');

/** Bumped whenever the same contracts would yield other cases. `sdd.cjs check` compares only files of this version. */
const GENERATOR_VERSION = 1;
const FILE = 'generated-profile.json';
const SUITE = 'generated-profile';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID7 = '[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
/** Schema keywords the validation rules of ERR-3 do not name: a request schema that uses one is not predicted. */
const UNSUPPORTED = ['oneOf', 'anyOf', 'not', 'if', 'patternProperties', 'multipleOf', 'exclusiveMinimum', 'exclusiveMaximum', 'uniqueItems', 'minProperties', 'maxProperties', 'dependentRequired', 'dependentSchemas', 'propertyNames', 'contains', 'prefixItems'];
const LABELS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'];
/** The response headers HTTP-10 makes contractual: the ones a generated step states. */
const KNOWN_HEADERS = ['content-type', 'location', 'etag', 'allow', 'retry-after', 'idempotent-replay'];
/** The five kinds of If-Match that are not the current strong tag (OCC-3), for a resource at version 1. */
const NOT_THE_TAG = [['a tag of another version', '"v2"'], ['a weak tag', 'W/"v1"'], ['the wildcard', '*'], ['an unquoted value', 'v1'], ['a list of tags', '"v1", "v2"']];

const NEEDS_AUTH = 'needs authentication and oracle.config.json#principals.first is not set';

/** The profile does not decide this answer: the request is left to the probes, or the family is not generated. */
class Undecided extends Error {}
/** This family cannot be generated from these contracts; the message says why and goes into the output. */
class Skip extends Error {}

const lc = s => String(s).toLowerCase();
const label = n => LABELS[n] || `Item ${n + 1}`;
const isTemplate = v => /\{\{[^{}]+\}\}/.test(String(v));
const esc = k => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const codePoints = s => [...s].length;

/** Everything the generator reads, from a project's paths. */
function loadContext(p) {
  const manifest = L.readJson(p.manifest);
  const art = manifest.artifacts || {};
  if (!art.openapi) throw new Error('gen-profile-cases needs an openapi artifact in specs/contracts/manifest.json');
  const { doc, ops } = L.loadOpenApi(path.join(p.contracts, art.openapi), p.root);
  const read = name => (art[name] && fs.existsSync(path.join(p.contracts, art[name])) ? L.readJson(path.join(p.contracts, art[name])) : null);
  const cfg = fs.existsSync(p.oracleConfig) ? L.readJson(p.oracleConfig) : {};
  // Cases this generator did not write: they say in which phase an operation is first built.
  const hand = L.loadCases(p).cases.filter(c => !c.probe && c.suite !== SUITE);
  return { doc, ops, errors: read('errors'), statecharts: read('statecharts'), manifest, cfg, hand };
}

/**
 * Returns { cases, notGenerated: [{ what, why }], graded: Set of the titles of the probes these cases grade,
 * phases: the phase in which each operation is first built, unphased: operations for which no phase is known,
 * unusedExcludes: exclusions that matched no case }.
 */
function generate(ctx) {
  const { doc, ops } = ctx;
  const cfg = ctx.cfg || {};
  const opts = cfg.profileCases || {};
  const catalogue = new Map(((ctx.errors && ctx.errors.errors) || []).map(e => [e.code, e]));
  const typeBase = (ctx.errors && ctx.errors.typeBaseUri) || '';
  const overridden = new Map(((ctx.manifest && ctx.manifest.profileOverrides) || []).map(o => [o.rule, o.decision]));
  const delayed = Number((cfg.buildEnv || {}).SDD_MUTATION_DELAY_MS || 0) > 0;
  // A header the project adds to the contractual ones (observedHeaders) has no value the profile knows.
  const observed = new Set((cfg.observedHeaders || []).map(lc).filter(h => !KNOWN_HEADERS.includes(h)));
  const unstated = new Set();
  // The first principal sends every generated request that needs credentials; the second one sends only its probes.
  const principals = P.principalsOf(cfg);
  const auth = principals.first;
  const nonEmpty = new Set(opts.nonEmptyCollections || []);
  const notGenerated = [];
  const drafts = [];

  // ---------- the contract, as the rules read it ----------

  const templates = [...new Set(ops.map(o => o.path))].sort();
  const templateRegex = t => new RegExp('^' + t.split(/(\{[^}]+\})/).map(x => (/^\{[^}]+\}$/.test(x) ? '[^/]+' : L.escapeRegex(x))).join('') + '$');
  const paramCount = t => (t.match(/\{[^}]+\}/g) || []).length;
  /** The declared path a request path names, the most specific first; null when it names none (HTTP-4, HTTP-5). */
  const route = reqPath => {
    const concrete = String(reqPath).replace(/\{\{[^{}]+\}\}/g, 'X');
    return templates.filter(t => templateRegex(t).test(concrete)).sort((a, b) => paramCount(a) - paramCount(b))[0] || null;
  };
  const methodsOf = t => ops.filter(o => o.path === t).map(o => o.method).sort();
  const paramsOf = o => {
    const m = new Map();
    for (const x of [...o.pathParams, ...((o.op.parameters || []).map(y => L.deref(doc, y)))]) m.set(`${x.in}:${lc(x.name)}`, x);
    return [...m.values()];
  };
  const declaresBody = o => !!L.deref(doc, o.op.requestBody);
  const bodySchemaOf = o => {
    const media = (L.deref(doc, o.op.requestBody) || {}).content || {};
    return media['application/json'] && media['application/json'].schema ? P.flatten(doc, media['application/json'].schema) : null;
  };
  const responseSchemaOf = (o, status) => {
    const r = L.deref(doc, (o.op.responses || {})[status]) || {};
    return r.content && r.content['application/json'] && r.content['application/json'].schema ? P.flatten(doc, r.content['application/json'].schema) : null;
  };
  const componentOf = (o, node) => {
    const m = node && typeof node.$ref === 'string' && /#\/components\/schemas\/([^/]+)$/.exec(node.$ref);
    return m ? `openapi ${m[1]}` : `openapi ${o.operationId}`;
  };
  const requestComponent = o => componentOf(o, (((L.deref(doc, o.op.requestBody) || {}).content || {})['application/json'] || {}).schema);
  const declares = (o, status) => o.statuses.some(d => L.statusCovers(d, status));
  const needsKey = o => o.method === 'POST' && o.op['x-idempotency'] !== 'exempt';
  const secured = o => P.secured(doc, o);
  const takesIfMatch = o => paramsOf(o).some(x => x.in === 'header' && lc(x.name) === 'if-match');
  /** A request header as the profile reads it: trimmed, and absent when empty (HTTP-11). */
  const header = (http, name) => {
    const k = Object.keys(http.headers || {}).find(x => lc(x) === lc(name));
    const v = k === undefined ? '' : String(http.headers[k]).trim();
    return v === '' ? undefined : v;
  };
  const sentEmpty = (http, name) => Object.keys(http.headers || {}).some(x => lc(x) === lc(name)) && header(http, name) === undefined;

  const problem = (code, instance, errors = [], headers = {}) => {
    const e = catalogue.get(code);
    if (!e) throw new Skip(`errors.json has no ${code}`);
    return {
      status: e.status,
      headers: { 'content-type': 'application/problem+json', ...headers },
      body: { type: typeBase + code, title: e.title, status: e.status, detail: { $type: 'string' }, instance, code, retryable: e.retryable, errors },
    };
  };

  // ---------- one request, answered as the profile answers it ----------

  const supported = (schema, depth = 0) => {
    const s = P.flatten(doc, schema);
    if (depth > 8 || UNSUPPORTED.some(k => k in s) || L.isPlainObject(s.additionalProperties)) return false;
    return Object.values(s.properties || {}).every(x => supported(x, depth + 1)) && (!s.items || supported(s.items, depth + 1));
  };
  const formatHolds = (format, v) => {
    if (isTemplate(v)) return true;
    if (format === 'uuid') return UUID.test(v);
    if (P.FIXED[format] === v) return true;
    throw new Undecided(`a value of format ${format}`);
  };
  /** The first failing keyword of a scalar that has the right type, in the order of ERR-3. */
  const scalarIssue = (s, v) => {
    if (typeof v === 'string' && s.format && !formatHolds(s.format, v)) return 'format';
    if (Array.isArray(s.enum) && !s.enum.includes(v)) return 'enum';
    if ('const' in s && s.const !== v) return 'const';
    if (typeof v === 'number') {
      if (s.minimum !== undefined && v < s.minimum) return 'minimum';
      if (s.maximum !== undefined && v > s.maximum) return 'maximum';
    }
    if (typeof v === 'string') {
      if (s.minLength !== undefined && codePoints(v) < s.minLength) return 'minLength';
      if (s.maxLength !== undefined && codePoints(v) > s.maxLength) return 'maxLength';
      if (s.pattern) throw new Undecided('a pattern');
    }
    return null;
  };
  /** Every violation of a body, once per member (ERR-3); strings are normalized before they are validated (SER-9). */
  const bodyViolations = (schema, value, pointer, out) => {
    const s = P.flatten(doc, schema);
    const t = P.typeOf(s);
    if (value === null) {
      if (t !== undefined && t !== 'null' && !P.nullable(s)) out.push({ in: 'body', pointer, issue: 'type' });
      return;
    }
    const jt = L.jsonType(value);
    if (!(t === undefined || t === jt || (t === 'integer' && jt === 'number' && Number.isInteger(value)))) {
      out.push({ in: 'body', pointer, issue: 'type' });
      return;
    }
    if (jt === 'object') {
      for (const k of s.required || []) if (!(k in value)) out.push({ in: 'body', pointer: `${pointer}/${esc(k)}`, issue: 'required' });
      for (const [k, v] of Object.entries(value)) {
        if (s.properties && k in s.properties) bodyViolations(s.properties[k], v, `${pointer}/${esc(k)}`, out);
        else out.push({ in: 'body', pointer: `${pointer}/${esc(k)}`, issue: 'additionalProperties' });
      }
    } else if (jt === 'array') {
      if (s.minItems !== undefined && value.length < s.minItems) out.push({ in: 'body', pointer, issue: 'minItems' });
      else if (s.maxItems !== undefined && value.length > s.maxItems) out.push({ in: 'body', pointer, issue: 'maxItems' });
      value.forEach((v, i) => bodyViolations(s.items || {}, v, `${pointer}/${i}`, out));
    } else {
      const issue = scalarIssue(s, jt === 'string' ? value.normalize('NFC') : value);
      if (issue) out.push({ in: 'body', pointer, issue });
    }
  };
  const queryViolations = (o, query, out) => {
    const declared = new Map(paramsOf(o).filter(x => x.in === 'query').map(x => [x.name, x]));
    for (const [name, raw] of Object.entries(query || {})) {
      const d = declared.get(name);
      if (!d) { out.push({ in: 'query', pointer: name, issue: 'additionalProperties' }); continue; }
      const text = String(raw);
      if (isTemplate(text)) continue;
      // PAGE-1: a cursor is opaque. Only the one value no build can have issued is known to be invalid.
      if (name === 'cursor') {
        if (text !== P.INVALID_CURSOR) throw new Undecided('a cursor');
        out.push({ in: 'query', pointer: name, issue: 'format' });
        continue;
      }
      const s = P.flatten(doc, d.schema || {});
      const t = P.typeOf(s);
      let v = text;
      if (t === 'integer' || t === 'number') {
        // SER-14: in a query a number is read by its form: an optional minus sign and ASCII digits, a fraction only for `number`
        if (!(t === 'integer' ? /^-?[0-9]+$/ : /^-?[0-9]+(\.[0-9]+)?$/).test(text)) { out.push({ in: 'query', pointer: name, issue: 'type' }); continue; }
        v = Number(text);
      } else if (t === 'boolean') {
        if (text !== 'true' && text !== 'false') { out.push({ in: 'query', pointer: name, issue: 'type' }); continue; }
        v = text === 'true';
      } else if (t !== 'string' && t !== undefined) throw new Undecided(`a query parameter of type ${t}`);
      const issue = scalarIssue(s, v);
      if (issue) out.push({ in: 'query', pointer: name, issue });
    }
    for (const d of declared.values()) if (d.required && !(d.name in (query || {}))) out.push({ in: 'query', pointer: d.name, issue: 'required' });
  };
  const headerViolations = (o, http, out) => {
    const seen = new Set();
    const hold = (name, required, schema) => {
      if (seen.has(lc(name))) return;
      seen.add(lc(name));
      const v = header(http, name);
      if (v === undefined) { if (required) out.push({ in: 'header', pointer: lc(name), issue: 'required' }); return; }
      const s = P.flatten(doc, schema || {});
      if (P.typeOf(s) !== 'string' && P.typeOf(s) !== undefined) throw new Undecided('a header that is not a string');
      const issue = scalarIssue(s, v);
      if (issue) out.push({ in: 'header', pointer: lc(name), issue });
    };
    if (needsKey(o)) hold('Idempotency-Key', true, { type: 'string', format: 'uuid' }); // IDEM-1
    for (const d of paramsOf(o).filter(x => x.in === 'header')) hold(d.name, !!d.required, d.schema);
  };
  const inOrder = errors => errors.sort((a, b) => (a.in !== b.in ? (a.in < b.in ? -1 : 1) : a.pointer !== b.pointer ? (a.pointer < b.pointer ? -1 : 1) : a.issue < b.issue ? -1 : a.issue > b.issue ? 1 : 0));

  /**
   * HTTP-9 steps 1, 2 and 4 to 6. Returns { expect, cites } when one of them answers, { passes: operation } when
   * the request goes on to step 7; throws Undecided where the contract leaves the profile without an answer.
   * `who`: who sends the request, where a probe says so ('nobody' | 'unclear' | 'second'). Any other request is
   * the first principal's when it carries every header of that principal, and nobody's when it does not.
   */
  const early = (http, who) => {
    const t = route(http.path);
    if (!t) return { expect: problem('NOT_FOUND', http.path), cites: ['profile HTTP-5', 'profile ERR-1', 'errors NOT_FOUND'] };
    const o = ops.find(x => x.path === t && x.method === http.method);
    if (!o) return { expect: problem('METHOD_NOT_ALLOWED', http.path, [], { allow: methodsOf(t).join(', ') }), cites: ['profile HTTP-5', 'profile ERR-1', 'errors METHOD_NOT_ALLOWED', `openapi ${t}`] };
    if (secured(o)) {
      if (who === 'unclear') throw new Undecided('a credential the profile does not say how to read');
      const sender = who || (auth && Object.keys(auth).every(k => header(http, k) !== undefined) ? 'first' : 'nobody');
      if (sender === 'nobody') return { expect: problem('UNAUTHENTICATED', http.path), cites: ['profile HTTP-9 step 2', 'profile ERR-1', 'errors UNAUTHENTICATED'] };
    }
    let value;
    if (declaresBody(o)) {
      if (!bodySchemaOf(o)) throw new Undecided('a request body that is not application/json');
      const type = header(http, 'Content-Type') || (http.body !== undefined ? 'application/json' : undefined);
      if (type === undefined) throw new Undecided('a request without a content type');
      if (lc(type).split(';')[0].trim() !== 'application/json') return { expect: problem('UNSUPPORTED_MEDIA_TYPE', http.path), cites: ['profile HTTP-3', 'profile HTTP-9 step 4', 'profile ERR-1', 'errors UNSUPPORTED_MEDIA_TYPE'] };
      const raw = http.rawBody !== undefined ? http.rawBody : JSON.stringify(http.body);
      try {
        if (String(raw).trim() === '') throw new SyntaxError('empty');
        value = JSON.parse(raw);
      } catch {
        return { expect: problem('MALFORMED_REQUEST', http.path), cites: ['profile HTTP-3', 'profile HTTP-9 step 5', 'profile ERR-1', 'errors MALFORMED_REQUEST'] };
      }
    }
    const errors = [];
    headerViolations(o, http, errors);
    queryViolations(o, http.query, errors);
    const schema = bodySchemaOf(o);
    if (schema) {
      if (!supported(schema)) throw new Undecided('a request schema with keywords outside ERR-3');
      bodyViolations(schema, value, '', errors);
    }
    if (!errors.length) return { passes: o };
    const cites = ['profile HTTP-9 step 6', 'profile ERR-3', 'profile ERR-1', 'errors VALIDATION_ERROR'];
    if (errors.some(e => e.issue === 'additionalProperties')) cites.push('profile SER-8');
    if (errors.some(e => e.in === 'header' && e.pointer === 'idempotency-key')) cites.push('profile IDEM-1');
    if (errors.some(e => e.in === 'header' && e.issue === 'required' && sentEmpty(http, e.pointer))) cites.push('profile HTTP-11');
    if (errors.some(e => e.in === 'query' && (e.pointer === 'limit' || e.pointer === 'cursor'))) cites.push('profile PAGE-1');
    if (errors.some(e => e.in === 'body' && /Length$/.test(e.issue))) cites.push('profile SER-9');
    if (schema && errors.some(e => e.in === 'body')) cites.push(requestComponent(o));
    return { expect: problem('VALIDATION_ERROR', http.path, inOrder(errors)), cites };
  };

  /**
   * HTTP-9 steps 8 and 10 for a request that passed step 6, in the one world a probe runs in: nothing exists but,
   * where `fresh` is given, one resource at version 1 that the path names through {{fresh.variable}}.
   * Returns { expect, cites }, or null when the request succeeds (a success is stated by a scenario).
   */
  const late = (o, http, fresh) => {
    if (!paramCount(o.path)) return null;
    if (!fresh || !http.path.includes(`{{${fresh.variable}}}`)) {
      return { expect: problem('NOT_FOUND', http.path), cites: ['profile HTTP-9 step 8', 'profile ERR-1', 'errors NOT_FOUND'] };
    }
    if (!['PUT', 'PATCH', 'DELETE'].includes(o.method)) return null;
    if (!fresh.resource || !fresh.resource.versioned || o.path !== fresh.resource.itemPath) throw new Undecided('a mutation of something that is not a versioned resource');
    const tag = header(http, 'If-Match');
    if (tag === undefined) return { expect: problem('PRECONDITION_REQUIRED', http.path), cites: ['profile OCC-3', 'profile HTTP-9 step 10', 'profile ERR-1', 'errors PRECONDITION_REQUIRED', ...(sentEmpty(http, 'If-Match') ? ['profile HTTP-11'] : [])] };
    if (tag !== '"v1"') return { expect: problem('PRECONDITION_FAILED', http.path), cites: ['profile OCC-3', 'profile HTTP-9 step 10', 'profile ERR-1', 'errors PRECONDITION_FAILED'] };
    return null;
  };

  // ---------- resources: what a collection holds and how the contract lets a case make one ----------

  const isFree = s => P.typeOf(s) === 'string' && !s.enum && !s.format && !s.pattern && !('const' in s);
  const fit = (text, s) => {
    let v = [...text];
    while (v.length < (s.minLength || 0)) v.push('x');
    if (s.maxLength !== undefined) v = v.slice(0, s.maxLength);
    return v.join('');
  };
  /** Whether a string schema takes the value: its limits count the code points of the normalized value (SER-9). */
  const holds = (s, v) => {
    const n = codePoints(v.normalize('NFC'));
    return n >= (s.minLength || 0) && (s.maxLength === undefined || n <= s.maxLength);
  };
  const machines =(ctx.statecharts && ctx.statecharts.machines) || [];
  const resources = [];
  for (const create of ops.filter(o => o.method === 'POST' && o.statuses.includes('201') && !paramCount(o.path) && o.operationId)) {
    const R = responseSchemaOf(create, '201');
    if (!R || !R.properties || !R.properties.id) continue;
    const Q = bodySchemaOf(create);
    const itemPath = templates.find(t => t.startsWith(`${create.path}/`) && /^\{[^}/]+\}$/.test(t.slice(create.path.length + 1))) || null;
    const at = (method, p) => ops.find(o => o.method === method && o.path === p && o.operationId) || null;
    const actions = itemPath ? ops.filter(o => o.method === 'POST' && o.operationId && o.path.startsWith(`${itemPath}/`) && !paramCount(o.path.slice(itemPath.length))) : [];
    const mine = new Set([create, ...actions, ...['GET', 'PUT', 'PATCH', 'DELETE'].map(m => itemPath && at(m, itemPath))].filter(Boolean).map(o => o.operationId));
    const name = create.path.split('/').pop();
    const machine = machines.find(m => (m.transitions || []).some(t => mine.has(t.operationId))) || machines.find(m => m.entity === name) || null;
    const stateField = machine ? Object.keys(R.properties).find(k => {
      const e = P.flatten(doc, R.properties[k]).enum;
      return Array.isArray(e) && sameSet(e, machine.states.map(s => s.id)) && !(Q && Q.properties && k in Q.properties);
    }) || null : null;
    const fields = Object.entries(R.properties).map(([field, raw]) => {
      const s = P.flatten(doc, raw);
      const t = P.typeOf(s);
      if (field === 'id') return { name: field, kind: 'id', s };
      if (field === stateField) return { name: field, kind: 'state', s };
      if (Q && Q.properties && field in Q.properties) {
        const q = P.flatten(doc, Q.properties[field]);
        const scalar = ['string', 'integer', 'number', 'boolean'].includes(P.typeOf(q));
        return scalar && P.typeOf(q) === t && P.confident(doc, q) ? { name: field, kind: 'input', s: q } : { name: field, kind: 'open', s };
      }
      if (field === 'version' && t === 'integer') return { name: field, kind: 'version', s };
      if (t === 'string' && s.format === 'date-time' && !P.nullable(s)) return { name: field, kind: 'timestamp', s };
      return { name: field, kind: 'open', s };
    });
    const res = {
      name, collection: create.path, create, R, Q, itemPath, actions, machine, stateField, fields,
      get: itemPath && at('GET', itemPath), put: itemPath && at('PUT', itemPath), patch: itemPath && at('PATCH', itemPath), del: itemPath && at('DELETE', itemPath),
      list: at('GET', create.path),
      versioned: fields.some(f => f.kind === 'version'),
      open: fields.filter(f => f.kind === 'open').map(f => f.name),
      startsEmpty: !nonEmpty.has(create.path),
    };
    // A case of another family ends with a look at the collection only where that page is the profile's and can be asked for.
    res.listable = !!res.list && res.startsEmpty && !overridden.has('PAGE-2') && !(secured(res.list) && !auth);
    // An optional member with a declared default: a body that omits it and one that spells it out make the same resource.
    res.defaulted = fields.filter(f => f.kind === 'input' && 'default' in f.s && !((Q && Q.required) || []).includes(f.name));
    if (Q && (!P.confident(doc, Q) || !supported(Q))) res.unusable = `the request schema of ${create.operationId} has a pattern, a format or a keyword the generator cannot fill`;
    resources.push(res);
  }
  const resourceAt = o => resources.find(r => r.itemPath && (o.path === r.itemPath || o.path.startsWith(`${r.itemPath}/`))) || null;

  /** A body with every member the generator can fill, so that no undeclared default decides the answer. */
  const fullBody = (res, name) => {
    const body = {};
    for (const [k, raw] of Object.entries((res.Q && res.Q.properties) || {})) {
      const s = P.flatten(doc, raw);
      if (!P.confident(doc, s)) continue;
      body[k] = isFree(s) ? fit(`${name} ${k}`, s) : P.sample(doc, s);
    }
    return body;
  };
  /** The input members as stored: normalized (SER-9), a declared default where the body omits the member. */
  const stored = (res, body) => {
    const values = {};
    for (const f of res.fields.filter(x => x.kind === 'input')) {
      if (f.name in body) values[f.name] = typeof body[f.name] === 'string' ? body[f.name].normalize('NFC') : body[f.name];
      else if ('default' in f.s) values[f.name] = f.s.default;
    }
    return values;
  };
  const idMatcher = s => (s.format === 'uuid' ? { $type: 'uuidv7' } : P.typeOf(s) === 'integer' ? { $type: 'integer' } : { $type: 'string' });
  const locationOf = res => ({ $regex: `^${L.escapeRegex(res.collection)}/${P.flatten(doc, res.R.properties.id).format === 'uuid' ? UUID7 : '[^/]+'}$` });

  const request = (o, r = {}) => {
    if (secured(o) && !auth) throw new Skip(`${o.operationId} ${NEEDS_AUTH}`);
    const headers = {};
    if (secured(o)) Object.assign(headers, auth);
    if (needsKey(o) && r.key !== null) headers['Idempotency-Key'] = r.key;
    Object.assign(headers, r.headers || {});
    const http = { method: o.method, path: r.path || o.path };
    if (r.query && Object.keys(r.query).length) http.query = r.query;
    if (Object.keys(headers).length) http.headers = headers;
    if (r.rawBody !== undefined) http.rawBody = r.rawBody;
    else if (r.body !== undefined) http.body = r.body;
    return http;
  };

  // ---------- drafts ----------

  const opsOfSteps = steps => steps.flatMap(s => (s.http ? [s.http] : s.parallel || [])).map(h => ops.find(o => o.path === route(h.path) && o.method === h.method)).filter(Boolean);
  const answers = (step, f) => {
    const pairs = step.http ? [[step.http, step.expect]] : step.parallel.map((h, i) => [h, step.expect.responses[i]]);
    for (const [http, expect] of pairs) {
      const o = ops.find(x => x.path === route(http.path) && x.method === http.method);
      if (o && expect) f(o, expect);
    }
  };
  /**
   * A step that states headers states every contractual one its response carries. Where the response declares a
   * header that only this project makes contractual, the generator cannot: the step states none, and the output says so.
   */
  const unstate = step => answers(step, (o, expect) => {
    const responses = o.op.responses || {};
    const key = String(expect.status) in responses ? String(expect.status) : Object.keys(responses).find(k => L.statusCovers(k, expect.status));
    const own = Object.keys((L.deref(doc, responses[key]) || {}).headers || {}).map(lc).filter(h => observed.has(h));
    if (!expect.headers || !own.length) return;
    delete expect.headers;
    unstated.add(`${o.operationId} ${expect.status} (${own.join(', ')})`);
  });
  /**
   * What a step leans on whatever its family: the operation outcome it states, the envelope and the catalogue
   * entry of a problem, the content type, and the set of contractual headers where it states one. A family adds
   * the rules it is about. A rule the project overrides drops every case that cites it, so nothing is left out here.
   */
  const leansOn = steps => {
    const out = new Set();
    for (const step of steps) {
      for (const e of step.http ? [step.expect] : step.expect.responses) {
        if (!e) continue;
        if (L.isPlainObject(e.body) && typeof e.body.code === 'string' && Array.isArray(e.body.errors)) for (const c of ['profile ERR-1', 'profile HTTP-3', `errors ${e.body.code}`]) out.add(c);
        if (e.status === 204) for (const c of ['profile HTTP-1', 'profile HTTP-3']) out.add(c);
        if (e.headers) out.add('profile HTTP-10');
      }
      answers(step, (o, expect) => out.add(`openapi ${o.operationId} ${expect.status}`));
    }
    return [...out];
  };
  const draft = d => {
    d.steps.forEach(unstate);
    drafts.push({ covers: [], grades: [], ...d, cites: [...new Set([...d.cites, ...leansOn(d.steps)])], ops: d.ops || [...new Set(opsOfSteps(d.steps))] });
  };
  const attempt = (what, build) => {
    try { build(); } catch (e) {
      if (!(e instanceof Skip)) throw e;
      notGenerated.push({ what, why: e.message });
    }
  };
  /**
   * Hold a finished step to its contract: the status is one its operation declares. Concurrent responses are
   * matched in any order, so the status of one may belong to the other request: both come from the same operation.
   */
  const settle = step => answers(step, (o, expect) => { if (!declares(o, expect.status)) throw new Skip(`${o.operationId} does not declare ${expect.status}`); });

  /** One case in the making, on one resource: its steps, and the state each created resource is in. */
  const scenario = res => {
    if (res.unusable) throw new Skip(res.unusable);
    if (secured(res.create) && !auth) throw new Skip(`${res.create.operationId} ${NEEDS_AUTH}`);
    const steps = [];
    let keys = 0;
    let made = 0;
    const S = { steps };
    const used = new Set();
    const lean = (...rules) => { for (const r of rules) used.add(`profile ${r}`); };
    /** A resource as a response shows it: whole, every declared member present, with its id, timestamps and version. */
    const shown = () => lean('HTTP-1', 'SER-7', ...(P.flatten(doc, res.R.properties.id).format === 'uuid' ? ['SER-3'] : []), ...(res.fields.some(f => f.kind === 'timestamp') ? ['SER-2'] : []), ...(res.versioned ? ['OCC-1'] : []));
    S.key = () => `{{$uuid:k${++keys}}}`;
    S.item = h => res.itemPath.replace(/\{[^}]+\}/, `{{${h.variable}}}`);
    S.pathOf = (o, h) => S.item(h) + o.path.slice(res.itemPath.length);
    const partial = h => res.open.length > 0 || res.fields.some(f => f.kind === 'input' && !(f.name in h.values));
    S.repr = h => {
      const body = {};
      for (const f of res.fields) {
        if (f.kind === 'id') body[f.name] = h.known ? `{{${h.variable}}}` : idMatcher(f.s);
        else if (f.kind === 'input') { if (f.name in h.values) body[f.name] = h.values[f.name]; }
        else if (f.kind === 'state') body[f.name] = h.state;
        else if (f.kind === 'version') body[f.name] = h.version;
        else if (f.kind === 'timestamp') body[f.name] = h.stamps[f.name] ? `{{${h.stamps[f.name]}}}` : { $type: 'datetime' };
      }
      return body;
    };
    S.ok = (h, status, headers = {}) => (shown(), lean('HTTP-3', ...(res.versioned ? ['OCC-2'] : [])), {
      status,
      headers: { 'content-type': 'application/json', ...(res.versioned ? { etag: `"v${h.version}"` } : {}), ...headers },
      body: S.repr(h),
      ...(partial(h) ? { bodyMatch: 'subset' } : {}),
    });
    /** Keep what the response of this step says about the resource: its id, and the timestamps a later read must repeat. */
    S.keep = (step, h) => {
      const capture = step.capture || (step.capture = {});
      if (!h.known) { capture[h.variable] = 'body.id'; h.known = true; }
      for (const f of res.fields) {
        if (f.kind !== 'timestamp' || h.stamps[f.name]) continue;
        h.stamps[f.name] = `${h.variable}_${f.name}${h.changes ? `_${h.changes}` : ''}`;
        capture[h.stamps[f.name]] = `body.${f.name}`;
      }
      return step;
    };
    /** A successful mutation: the version moves by one (OCC-1) and every timestamp but created_at may have moved. */
    S.moved = h => {
      if (res.versioned) h.version++;
      h.changes++;
      for (const f of res.fields) if (f.kind === 'timestamp' && f.name !== 'created_at') delete h.stamps[f.name];
      return h;
    };
    S.unborn = body => ({ variable: `r${++made}`, values: stored(res, body), version: 1, changes: 0, state: res.machine ? res.machine.initial : undefined, stamps: {}, known: false });
    S.push = step => { steps.push(step); return step; };
    /** Create a resource. `arrange`: only the status is held, the case is about what follows. */
    S.create = (name, o = {}) => {
      const body = o.body || fullBody(res, name);
      const h = S.unborn(body);
      // `raw`: { headers, rawBody }, the same body as the text a step sends for it
      const step = { ...(o.note ? { note: o.note } : {}), http: request(res.create, { ...(o.raw || { body }), key: o.key || S.key() }) };
      step.expect = o.arrange ? { status: 201 } : S.ok(h, 201, { location: locationOf(res) });
      S.push(S.keep(step, h));
      return h;
    };
    S.read = (h, note) => { if (res.get) S.push({ ...(note ? { note } : {}), http: request(res.get, { path: S.item(h) }), expect: S.ok(h, 200) }); };
    S.gone = (h, note) => { if (res.get) S.push({ ...(note ? { note } : {}), http: request(res.get, { path: S.item(h) }), expect: problem('NOT_FOUND', S.item(h)) }); };
    /** A request on one resource. The key and the current tag are filled in where the operation needs them. */
    S.send = (o, h, r = {}) => {
      const headers = {};
      const tag = r.ifMatch !== undefined ? r.ifMatch : res.versioned && ['PUT', 'PATCH', 'DELETE'].includes(o.method) ? `"v${h.version}"` : null;
      if (tag !== null) headers['If-Match'] = tag;
      return request(o, { path: S.pathOf(o, h), key: r.key || (needsKey(o) ? S.key() : null), headers: { ...headers, ...(r.headers || {}) }, body: r.body, rawBody: r.rawBody, query: r.query });
    };
    S.page = (query, items, more, o = {}) => {
      lean('PAGE-2', 'HTTP-3', ...(query && ('limit' in query || 'cursor' in query) ? ['PAGE-1'] : []), ...(query && 'cursor' in query ? ['PAGE-4'] : []), ...(items.length > 1 ? ['PAGE-3'] : []));
      if (items.length) shown();
      const step = { ...(o.note ? { note: o.note } : {}), http: request(res.list, { query }) };
      step.expect = { status: 200, headers: { 'content-type': 'application/json' }, body: { data: items.map(S.repr), pagination: { next_cursor: more ? { $type: 'string' } : null, has_more: !!more } }, ...(items.some(partial) ? { bodyMatch: 'subset' } : {}) };
      if (o.cursor) step.capture = { [o.cursor]: 'body.pagination.next_cursor' };
      return S.push(step);
    };
    S.done = (title, cites, covers = [], grades = []) => {
      steps.forEach(settle);
      draft({ title, steps, cites: [...new Set([...cites, ...used])], covers, grades });
    };
    return S;
  };

  // ---------- families: routes and the health endpoint ----------

  attempt('an undeclared path: 404', () => {
    let unknown = '/profile-unknown-path';
    while (route(unknown)) unknown += '-x';
    const { expect, cites } = early({ method: 'GET', path: unknown });
    draft({ title: 'A path the contract does not declare is 404 (HTTP-5)', steps: [{ http: { method: 'GET', path: unknown }, expect }], cites, ops: 'earliest' });
  });
  for (const t of templates) {
    attempt(`${t}: trailing slash and undeclared methods`, () => {
      const methods = methodsOf(t);
      const concrete = t.replace(/\{[^}]+\}/g, P.NONEXISTENT_UUID);
      const steps = [];
      const cites = new Set();
      const grades = [];
      const add = (note, http) => {
        const verdict = early(http);
        steps.push({ note, http, expect: verdict.expect });
        for (const c of verdict.cites) cites.add(c);
      };
      if (methods.includes('GET') && !route(`${concrete}/`)) {
        add('the same path with a trailing slash is another path (HTTP-4)', { method: 'GET', path: `${concrete}/` });
        cites.add('profile HTTP-4');
        grades.push(`${t}: trailing slash variant: 404 (HTTP-4)`);
      }
      for (const m of P.METHOD_ORDER.filter(x => !methods.includes(x))) {
        add(`${m} is not declared for this path: 405, and Allow lists the declared methods in alphabetical order`, { method: m, path: concrete });
        grades.push(`${t}: undeclared method ${m}: 405 + Allow (HTTP-5)`);
      }
      if (steps.length) draft({ title: `${t}: a trailing slash is 404 and an undeclared method is 405 with Allow (HTTP-4, HTTP-5)`, steps, cites: [...cites], grades, ops: ops.filter(o => o.path === t) });
    });
  }
  const health = ops.find(o => o.method === 'GET' && o.path === '/healthz' && o.operationId);
  if (health) draft({ title: `${health.operationId}: the health endpoint answers ok (HTTP-6)`, steps: [{ http: { method: 'GET', path: '/healthz' }, expect: { status: 200, headers: { 'content-type': 'application/json' }, body: { status: 'ok' } } }], cites: ['profile HTTP-6', 'profile HTTP-3', `openapi ${health.operationId} 200`], grades: [`${health.operationId}: baseline request`] });

  // ---------- families: every probe whose answer the profile decides ----------

  const copy = (http, change) => { const h = JSON.parse(JSON.stringify(http)); h.headers = h.headers || {}; change(h); if (!Object.keys(h.headers).length) delete h.headers; return h; };
  const unknownQuery = h => { h.query = { ...(h.query || {}), probe_unknown: '1' }; };
  const titled = (probes, re) => (probes.find(x => re.test(x.title)) || {}).http || null;
  const BASELINE = /^(valid )?baseline request( without body)?$/;
  const NOWHERE = /^baseline request on a nonexistent id/;

  /**
   * Requests the probe list does not hold, each one a clause of a rule: a key in upper case (IDEM-1), a body that
   * is not an object (ERR-3: the pointer of the whole body), and the order of validation, lookup and precondition
   * shown on a request that fails two of them (HTTP-9).
   */
  const beyondProbes = (o, probes, fresh) => {
    const out = [];
    const base = titled(probes, BASELINE);
    if (!base) return out;
    const nowhere = titled(probes, NOWHERE);
    const schema = bodySchemaOf(o);
    if (needsKey(o)) out.push({ title: 'an Idempotency-Key in upper case is malformed: a key is a lowercase UUID (IDEM-1)', http: copy(base, h => { h.headers['Idempotency-Key'] = '0190A000-0000-7000-8000-00000000ABCD'; }), cites: ['profile SER-10'] });
    if (schema && P.typeOf(schema) === 'object') {
      for (const [what, value] of [['an array', []], ['a string', 'text'], ['null', null]]) out.push({ title: `a body that is ${what}, not an object: one violation, at the root (ERR-3)`, http: copy(base, h => { h.body = value; }) });
    }
    if (nowhere) out.push({ title: 'unknown query parameter on an id that names nothing: validation comes before the lookup (HTTP-9 steps 6 to 8)', http: copy(nowhere, unknownQuery), cites: ['profile HTTP-9 steps 6-8'] });
    if (fresh && fresh.resource && fresh.resource.versioned && o.path === fresh.resource.itemPath && ['PUT', 'PATCH', 'DELETE'].includes(o.method)) {
      out.push({ title: 'unknown query parameter without If-Match: validation comes before the precondition (HTTP-9 steps 6 to 10)', http: copy(base, h => { for (const k of Object.keys(h.headers)) if (lc(k) === 'if-match') delete h.headers[k]; unknownQuery(h); }), cites: ['profile HTTP-9 steps 6-10'] });
    }
    return out;
  };

  const sorted = [...ops].filter(o => o.operationId).sort((a, b) => (a.path === b.path ? P.METHOD_ORDER.indexOf(a.method) - P.METHOD_ORDER.indexOf(b.method) : a.path < b.path ? -1 : 1));
  // What a secured operation answers to a request without credentials, or with credentials spoiled in one respect,
  // is among its probes (probes.cjs): HTTP-9 step 2 decides each of them, so each is a step of the first group.
  const GROUPS = {
    credentials: 'a request that authenticates nobody is 401, whatever else is wrong with it (HTTP-9 step 2)',
    validation: 'a request the contract does not allow is 422 with every violation, in order (HTTP-9 step 6, ERR-3)',
    // the probes that say so themselves (`group`), where the answer is the 422 they are about
    numbers: 'a number in the query is plain digits, and no other way of writing one is a number (SER-14)',
    media: 'the content type is checked first, then the body is parsed (HTTP-9 steps 4 and 5)',
    lookup: 'the resource is looked up before its preconditions are checked (HTTP-9 steps 8 and 10)',
  };
  const groupOf = status => (status === 401 ? 'credentials' : status === 422 ? 'validation' : [400, 415].includes(status) ? 'media' : 'lookup');
  for (const o of sorted) {
    const pathParams = paramsOf(o).filter(x => x.in === 'path');
    // Where making the resource needs credentials, the first principal makes it: without one there is no creator.
    const creator = P.creatorFor(doc, ops, o, pathParams, principals);
    const fresh = creator ? { variable: 'rid', resource: resourceAt(o) } : null;
    const groups = { credentials: [], validation: [], numbers: [], media: [], lookup: [] };
    const unanswered = new Map();
    let undeclared = 0;
    let n = 0;
    const answer = probe => {
      // A probe with steps of its own around its request compares a sequence: no one answer of it is the profile's.
      if (probe.lead || probe.trail) return;
      // Each step of a grouped case gets a key of its own: a probe is one request, never a replay of another.
      const http = JSON.parse(JSON.stringify(probe.http).split('{{$uuid:key}}').join(`{{$uuid:k${++n}}}`));
      let verdict = null;
      try {
        const first = early(http, probe.as);
        // Past validation, what the second principal finds on a resource of the first is SPEC's to say (HTTP-9 steps 8 and 9).
        verdict = !first.passes ? first : probe.as === 'second' ? null : late(o, http, fresh);
      } catch (e) {
        if (e instanceof Skip) unanswered.set(e.message, (unanswered.get(e.message) || 0) + 1);
        else if (!(e instanceof Undecided)) throw e;
      }
      if (!verdict) return;
      if (!declares(o, verdict.expect.status)) { undeclared++; return; }
      const group = probe.group && verdict.expect.status === 422 ? probe.group : groupOf(verdict.expect.status);
      groups[group].push({ step: { note: probe.title, http, expect: verdict.expect }, cites: [...verdict.cites, ...(probe.cites || [])], grade: probe.probe ? `${o.operationId}: ${probe.title}` : null });
    };
    // The probes of a secured operation carry the first principal's headers, or say who sends them (probes.cjs).
    const probes = P.probesForOperation(doc, o, ops, principals).map(x => ({ ...x, probe: true }));
    if (secured(o) && !auth) {
      // Without a principal only the requests that need none have an answer: the ones without credentials.
      for (const probe of probes.filter(x => x.as === 'nobody')) answer(probe);
      notGenerated.push({ what: `${o.operationId}: every case but the one without credentials`, why: `the operation ${NEEDS_AUTH}` });
    } else for (const probe of [...probes, ...beyondProbes(o, probes, fresh)]) answer(probe);
    const maker = P.lockedMaker(doc, ops, o, pathParams, principals);
    if (maker && !secured(o)) notGenerated.push({ what: `${o.operationId}: every request on a resource that exists`, why: `${maker.operationId}, which makes the resource, ${NEEDS_AUTH}` });
    if (undeclared) notGenerated.push({ what: `${o.operationId}: ${undeclared} request(s) the profile answers`, why: `with a status ${o.operationId} does not declare (profile HTTP-8: every operation enumerates its responses)` });
    for (const [why, count] of unanswered) notGenerated.push({ what: `${o.operationId}: ${count} request(s) the profile answers`, why });
    for (const [group, entries] of Object.entries(groups)) {
      if (!entries.length) continue;
      // An operation without preconditions only shows the lookup.
      const title = `${o.operationId}: ${group === 'lookup' && entries.every(e => e.step.expect.status === 404) ? 'an id that names no resource is 404, well-formed or not (HTTP-9 step 8)' : GROUPS[group]}`;
      const usesResource = entries.some(e => JSON.stringify(e.step.http).includes('{{rid}}'));
      const setup = usesResource ? [{ ...creator.step, expect: { status: 201 } }] : [];
      draft({ title, steps: [...setup, ...entries.map(e => e.step)], cites: [...new Set(entries.flatMap(e => e.cites)), `openapi ${o.operationId} ${entries[0].step.expect.status}`], grades: entries.map(e => e.grade).filter(Boolean) });
    }
  }

  // ---------- families: one resource ----------

  for (const res of resources) {
    const cid = res.create.operationId;
    const component = requestComponent(res.create);
    const occ = res.versioned ? ['profile OCC-1', 'profile OCC-2'] : [];
    const whole = [`openapi ${cid} 201`, 'profile SER-3', 'profile SER-7', 'profile HTTP-10', ...occ];
    /** Another body for the same operation: one member changed. */
    const another = body => {
      const f = res.fields.find(x => x.kind === 'input' && x.name in body && isFree(x.s)) || res.fields.find(x => x.kind === 'input' && x.name in body && P.typeOf(x.s) === 'boolean');
      if (!f) throw new Skip(`${cid} has no member the generator can change and keep valid`);
      return { ...body, [f.name]: typeof body[f.name] === 'boolean' ? !body[f.name] : fit(`Changed ${f.name}`, f.s) };
    };

    attempt(`${cid}: create and read back`, () => {
      const S = scenario(res);
      const a = S.create(label(0));
      S.read(a, 'a read returns what was stored: the same id and the same timestamps');
      S.done(`${cid}: a created resource is returned in full with Location${res.versioned ? ' and ETag' : ''}, and reads back the same (HTTP-1)`, ['profile HTTP-1', 'profile HTTP-3', ...whole, ...(res.get ? [`openapi ${res.get.operationId} 200`] : [])]);
    });

    for (const f of res.fields.filter(x => x.kind === 'input' && isFree(x.s))) {
      attempt(`${cid}: "${f.name}" round-trips`, () => {
        const S = scenario(res);
        const min = f.s.minLength || 0;
        const max = f.s.maxLength;
        const fits = v => holds(f.s, v);
        const values = [];
        if (fits(P.ROUND_TRIP)) values.push(['surrounding whitespace and non-ASCII characters are kept', P.ROUND_TRIP]);
        if (fits(' '.repeat(Math.max(min, 1)))) values.push(['spaces only are a value: nothing is trimmed', ' '.repeat(Math.max(min, 1))]);
        if (fits(P.NFD_SAMPLE)) values.push(['a decomposed (NFD) value is stored and returned composed (NFC)', P.NFD_SAMPLE]);
        if (max !== undefined && max >= 1 && max <= 20000) {
          values.push([`exactly maxLength (${max}) is allowed`, 'x'.repeat(max)]);
          values.push(['the limit counts code points, not UTF-16 units: maxLength astral characters are allowed', '\u{1F600}'.repeat(max)]);
          values.push(['the limit counts the normalized value: maxLength decomposed characters are allowed', 'e\u0301'.repeat(max)]);
        }
        if (!values.length) throw new Skip(`no round-trip value fits the length limits of "${f.name}"`);
        values.forEach(([note, v], i) => S.create(label(i), { note, body: { ...fullBody(res, label(i)), [f.name]: v } }));
        S.done(`${cid}: "${f.name}" is normalized to NFC, never trimmed, and its length is counted in code points (SER-9)`, ['profile SER-9', 'profile HTTP-1', component, ...whole]);
      });
    }

    // A number written another way (SER-14): in a body it counts by its value, so it is the same member, and under
    // one key the same request (IDEM-3). An integer where the request has one, else a number.
    const numeric = ['integer', 'number'].map(t => res.fields.find(x => x.kind === 'input' && P.typeOf(x.s) === t && !x.s.enum && !('const' in x.s))).find(Boolean) || null;
    if (numeric) {
      attempt(`${cid}: the form of "${numeric.name}"`, () => {
        const S = scenario(res);
        const kind = P.typeOf(numeric.s);
        const keyed = needsKey(res.create);
        const MARK = '@number@';
        const plainOf = body => JSON.stringify(body[numeric.name]);
        /** The body as the text a client sends, with the number written as `text`. */
        const raw = (body, text) => ({ headers: { 'Content-Type': 'application/json' }, rawBody: JSON.stringify({ ...body, [numeric.name]: MARK }).split(JSON.stringify(MARK)).join(text) });
        const body = fullBody(res, label(0));
        const plain = plainOf(body);
        if (!/^-?[0-9]+(\.[0-9]+)?$/.test(plain)) throw new Skip(`the sample value of "${numeric.name}" (${plain}) is not written in plain digits`);
        // The same value written two other ways: a fraction that adds nothing, and an exponent of zero.
        const fraction = text => (text.includes('.') ? `${text}0` : `${text}.0`);
        const exponent = text => `${text}e0`;
        const key = keyed ? S.key() : undefined;
        // The answers show the member. Where its value is an integer they are held to how one is written (SER-15):
        // a build that keeps the float its parser made of 1.0 answers 1.0. A project that overrides SER-15 keeps
        // this case, without that citation: its numbers are compared by their value, which is all the steps state.
        const integral = /^-?[0-9]+$/.test(plain) && !overridden.has('SER-15');
        const a = S.create(label(0), { body, key, raw: raw(body, fraction(plain)), note: `"${numeric.name}" is written ${fraction(plain)}: a number counts by its value, and this one is the ${kind} ${plain}${integral ? `, which the answer writes ${plain} (SER-15)` : ''}` });
        let b = null;
        if (keyed) {
          const replay = () => S.ok(a, 201, { location: `${res.collection}/{{${a.variable}}}`, 'idempotent-replay': 'true' });
          S.push({ note: `written ${plain} under the same key it is the same number, so the same request: the stored response (IDEM-3)`, http: request(res.create, { body, key }), expect: replay() });
          S.push({ note: `and so it is written ${exponent(plain)}`, http: request(res.create, { ...raw(body, exponent(plain)), key }), expect: replay() });
        } else {
          const second = fullBody(res, label(1));
          b = S.create(label(1), { body: second, raw: raw(second, exponent(plainOf(second))), note: `and written ${exponent(plainOf(second))}` });
        }
        const cites = [];
        if (numeric.s.maximum < 1e20) {
          const http = request(res.create, { body: { ...body, [numeric.name]: 1e20 }, key: keyed ? S.key() : undefined });
          const verdict = early(http);
          S.push({ note: 'more digits than an integer type holds are still a number: above the maximum, neither a malformed body nor another type', http, expect: verdict.expect });
          cites.push(...verdict.cites);
        }
        S.read(a);
        if (b) S.read(b);
        S.done(`${cid}: "${numeric.name}" written ${fraction(plain)} or ${exponent(plain)} is the ${kind} ${plain}${keyed ? ', and under one key the same request' : ''} (SER-14)`, ['profile SER-14', ...(integral ? ['profile SER-15'] : []), ...(keyed ? ['profile IDEM-3', 'profile IDEM-6'] : []), ...cites, component, ...whole]);
      });
    }

    if (needsKey(res.create)) {
      attempt(`${cid}: replay`, () => {
        const S = scenario(res);
        const key = S.key();
        const body = fullBody(res, label(0));
        const a = S.create(label(0), { body, key });
        const replay = () => S.ok(a, 201, { location: `${res.collection}/{{${a.variable}}}`, 'idempotent-replay': 'true' });
        S.push({ note: 'the same key and the same body: the stored response, marked as a replay', http: request(res.create, { body, key }), expect: replay() });
        if (Object.keys(body).length) {
          S.push({
            note: 'the fingerprint is taken from the canonical body (IDEM-3): another member order and other whitespace are the same request',
            http: request(res.create, { key, headers: { 'Content-Type': 'application/json' }, rawBody: JSON.stringify(Object.fromEntries(Object.entries(body).reverse()), null, 2) }),
            expect: replay(),
          });
        }
        if (res.listable) S.page(undefined, [a], false, { note: 'the replays created nothing' });
        S.done(`${cid}: a request repeated with its key gets the stored response, and runs once (IDEM-6)`, ['profile IDEM-6', 'profile IDEM-3', 'profile HTTP-1', ...whole]);
      });

      attempt(`${cid}: key reused with another body`, () => {
        const S = scenario(res);
        const key = S.key();
        const body = fullBody(res, label(0));
        const a = S.create(label(0), { body, key });
        S.push({ http: request(res.create, { body: another(body), key }), expect: problem('IDEMPOTENCY_KEY_MISMATCH', res.collection) });
        S.read(a, 'the first resource is as it was');
        if (res.listable) S.page(undefined, [a], false, { note: 'and nothing else was created' });
        S.done(`${cid}: a key reused with another body is 422, and nothing changes (IDEM-4)`, ['profile IDEM-4', 'profile IDEM-3', 'profile ERR-1', 'errors IDEMPOTENCY_KEY_MISMATCH', `openapi ${cid} 422`, ...whole]);
      });

      for (const d of res.defaulted.slice(0, 1)) {
        attempt(`${cid}: default of "${d.name}"`, () => {
          const S = scenario(res);
          const key = S.key();
          const body = fullBody(res, label(0));
          delete body[d.name];
          const a = S.create(label(0), { body, key, note: `"${d.name}" is omitted: the resource holds the default the contract declares` });
          S.push({ note: 'spelling the default out makes it another body: the fingerprint is of the body as sent (IDEM-3)', http: request(res.create, { body: { ...body, [d.name]: d.s.default }, key }), expect: problem('IDEMPOTENCY_KEY_MISMATCH', res.collection) });
          S.read(a);
          S.done(`${cid}: an omitted "${d.name}" takes its declared default, and the default spelled out under the same key is another request (IDEM-3)`, ['profile IDEM-3', 'profile IDEM-4', 'profile ERR-1', 'errors IDEMPOTENCY_KEY_MISMATCH', component, `openapi ${cid} 422`, ...whole]);
        });
      }

      // A string the server normalizes: the value as sent and the value as stored make the same resource, and are two bodies.
      const strings = res.fields.filter(x => x.kind === 'input' && isFree(x.s));
      const composed = P.NFD_SAMPLE.normalize('NFC');
      const normalized = strings.find(x => holds(x.s, P.NFD_SAMPLE)) || null;
      if (strings.length && !normalized) notGenerated.push({ what: `${cid}: one key with a string sent decomposed, then composed (IDEM-3)`, why: `no string member of the request schema takes the decomposed sample (${codePoints(composed)} code points once composed)` });
      if (normalized) {
        attempt(`${cid}: normalization of "${normalized.name}"`, () => {
          const S = scenario(res);
          const key = S.key();
          const body = { ...fullBody(res, label(0)), [normalized.name]: P.NFD_SAMPLE };
          const a = S.create(label(0), { body, key, note: `"${normalized.name}" is sent decomposed (NFD): the resource holds it composed (NFC)` });
          S.push({ note: 'the body exactly as it was sent is the same request: the stored response, which holds the composed value', http: request(res.create, { body, key }), expect: S.ok(a, 201, { location: `${res.collection}/{{${a.variable}}}`, 'idempotent-replay': 'true' }) });
          S.push({ note: 'the composed value under the same key is another body: the fingerprint is of the body as sent, before it is normalized (IDEM-3)', http: request(res.create, { body: { ...body, [normalized.name]: composed }, key }), expect: problem('IDEMPOTENCY_KEY_MISMATCH', res.collection) });
          S.read(a);
          S.done(`${cid}: "${normalized.name}" sent decomposed is stored composed, and the composed value under the same key is another request (IDEM-3)`, ['profile IDEM-3', 'profile IDEM-4', 'profile IDEM-6', 'profile SER-9', 'profile ERR-1', 'errors IDEMPOTENCY_KEY_MISMATCH', component, `openapi ${cid} 422`, ...whole]);
        });
      }

      const other = res.actions.find(o => needsKey(o) && !declaresBody(o) && !(secured(o) && !auth));
      if (other) {
        attempt(`${cid}: key reused on ${other.operationId}`, () => {
          const S = scenario(res);
          const key = S.key();
          const a = S.create(label(0), { key });
          S.push({ note: 'the fingerprint includes the method and the path (IDEM-3): the key of the create is not free for another operation', http: S.send(other, a, { key }), expect: problem('IDEMPOTENCY_KEY_MISMATCH', S.pathOf(other, a)) });
          S.read(a, 'the second operation did not run');
          S.done(`${other.operationId}: a key already used by ${cid} is 422, and the operation does not run (IDEM-2, IDEM-4)`, ['profile IDEM-2', 'profile IDEM-3', 'profile IDEM-4', 'profile ERR-1', 'errors IDEMPOTENCY_KEY_MISMATCH', `openapi ${other.operationId} 422`, ...whole]);
        });
      }

      if (!delayed) notGenerated.push({ what: `${cid}: two requests with one key at the same time (IDEM-4, IDEM-5)`, why: 'buildEnv.SDD_MUTATION_DELAY_MS is not set in oracle.config.json, so concurrent requests have no fixed outcome (profile ENV-5)' });
      else {
        attempt(`${cid}: in flight`, () => {
          const S = scenario(res);
          const key = S.key();
          const body = fullBody(res, label(0));
          const a = S.unborn(body);
          S.push({ parallel: [request(res.create, { body, key }), request(res.create, { body, key })], expect: { responses: [S.ok(a, 201, { location: locationOf(res) }), problem('IDEMPOTENCY_IN_FLIGHT', res.collection, [], { 'retry-after': '1' })] } });
          if (res.listable) S.page(undefined, [a], false, { note: 'one resource was created' });
          S.done(`${cid}: the same request twice at the same time: one creates, the other is 409 in flight with Retry-After (IDEM-5)`, ['profile IDEM-5', 'profile ENV-5', 'profile ERR-1', 'errors IDEMPOTENCY_IN_FLIGHT', `openapi ${cid} 409`, 'profile HTTP-1', ...whole]);
        });
        // Two bodies that differ and make the same resource (IDEM-3: the fingerprint is of the body as sent), so that
        // what the two requests answer does not depend on which arrives first: a default left out and spelled out,
        // else a string sent decomposed and composed.
        const byDefault = res.defaulted[0];
        const twins = !byDefault && !normalized ? null : body => {
          if (!byDefault) return { bodies: [{ ...body, [normalized.name]: P.NFD_SAMPLE }, { ...body, [normalized.name]: composed }], how: `"${normalized.name}" sent decomposed (NFD), and sent composed (NFC)`, cites: ['profile SER-9'] };
          const without = { ...body };
          delete without[byDefault.name];
          return { bodies: [without, { ...without, [byDefault.name]: byDefault.s.default }], how: `"${byDefault.name}" omitted, and its default spelled out`, cites: [] };
        };
        if (!twins) notGenerated.push({ what: `${cid}: two different bodies with one key at the same time (IDEM-4 before IDEM-5)`, why: 'the two bodies must describe the same resource for the outcome not to depend on which arrives first: that needs an optional member with a declared default, or a string member that takes the decomposed sample, and the request schema has neither' });
        else {
          attempt(`${cid}: mismatch before in flight`, () => {
            const S = scenario(res);
            const key = S.key();
            const { bodies, how, cites } = twins(fullBody(res, label(0)));
            const a = S.unborn(bodies[0]);
            S.push({
              note: `the two bodies differ and describe the same resource (${how}), so the pair of responses is the same whichever arrives first`,
              parallel: bodies.map(body => request(res.create, { body, key })),
              expect: { responses: [S.ok(a, 201, { location: locationOf(res) }), problem('IDEMPOTENCY_KEY_MISMATCH', res.collection)] },
            });
            if (res.listable) S.page(undefined, [a], false, { note: 'one resource was created' });
            S.done(`${cid}: two different bodies with one key at the same time: one creates, the other is 422 mismatch, never 409 in flight (IDEM-4)`, ['profile IDEM-4', 'profile IDEM-3', ...cites, 'profile ENV-5', 'profile ERR-1', 'errors IDEMPOTENCY_KEY_MISMATCH', component, `openapi ${cid} 422`, 'profile HTTP-1', ...whole]);
          });
        }
      }
    }

    // ----- optimistic concurrency, update and delete -----

    /** A body for an update that changes one member and is valid whatever the resource holds. */
    const change = o => {
      const schema = bodySchemaOf(o);
      const f = res.fields.find(x => x.kind === 'input' && isFree(x.s) && schema && schema.properties && x.name in schema.properties);
      if (o.method === 'PATCH') return f ? { [f.name]: fit(`Changed ${f.name}`, f.s) } : {};
      const body = fullBody(res, 'Changed');
      return body;
    };
    /** What an update leaves in the resource (HTTP-2: a patch merges, a put replaces). */
    const apply = (S, h, o, body) => {
      if (o.method === 'PATCH') { for (const [k, v] of Object.entries(body)) if (res.fields.some(f => f.kind === 'input' && f.name === k)) h.values[k] = typeof v === 'string' ? v.normalize('NFC') : v; }
      else h.values = stored(res, body);
      return S.moved(h);
    };
    for (const o of [res.patch, res.put, res.del].filter(Boolean)) {
      const oid = o.operationId;
      if (secured(o) && !auth) continue;
      if (res.versioned) {
        attempt(`${oid}: If-Match that is not the current tag`, () => {
          const S = scenario(res);
          const a = S.create(label(0), { arrange: true });
          const body = o.method === 'DELETE' ? undefined : change(o);
          for (const [what, tag] of NOT_THE_TAG) S.push({ note: `${what} is not the current strong tag`, http: S.send(o, a, { ifMatch: tag, body }), expect: problem('PRECONDITION_FAILED', S.item(a)) });
          S.read(a, 'nothing was changed');
          S.done(`${oid}: any If-Match other than the current strong tag is 412, and nothing changes (OCC-3)`, ['profile OCC-3', 'profile HTTP-9 step 10', 'profile ERR-1', 'errors PRECONDITION_FAILED', `openapi ${oid} 412`, ...(res.get ? [`openapi ${res.get.operationId} 200`, ...whole.slice(1)] : [])]);
        });
        if (!delayed) notGenerated.push({ what: `${oid}: two requests with the same If-Match at the same time (OCC-4)`, why: 'buildEnv.SDD_MUTATION_DELAY_MS is not set in oracle.config.json (profile ENV-5)' });
        else if (o.method !== 'PUT') {
          attempt(`${oid}: concurrent requests with one If-Match`, () => {
            const S = scenario(res);
            const a = S.create(label(0), { arrange: true });
            if (o.method === 'DELETE') {
              const http = () => S.send(o, a);
              S.push({ parallel: [http(), http()], expect: { responses: [{ status: 204, headers: {}, body: { $absent: true } }, problem('NOT_FOUND', S.item(a))] } });
              S.gone(a);
              S.done(`${oid}: the same delete twice at the same time: one deletes, the other finds nothing (ENV-5)`, ['profile ENV-5', 'profile HTTP-9 step 8', 'profile HTTP-1', 'profile HTTP-3', 'profile ERR-1', 'errors NOT_FOUND', `openapi ${oid} 204`, `openapi ${oid} 404`]);
            } else {
              const body = change(o);
              const http = () => S.send(o, a, { ifMatch: '"v1"', body });
              const requests = [http(), http()];
              apply(S, a, o, body);
              S.push({ parallel: requests, expect: { responses: [S.ok(a, 200), problem('PRECONDITION_FAILED', S.item(a))] } });
              S.read(a, 'the resource was changed once');
              S.done(`${oid}: the same update twice at the same time with one If-Match: one wins, the other is 412 (OCC-4)`, ['profile OCC-4', 'profile OCC-3', 'profile ENV-5', 'profile HTTP-1', 'profile ERR-1', 'errors PRECONDITION_FAILED', `openapi ${oid} 200`, `openapi ${oid} 412`, ...whole.slice(1)]);
            }
          });
        }
      }
    }
    if (res.patch && !(secured(res.patch) && !auth)) {
      const pid = res.patch.operationId;
      attempt(`${pid}: merge patch`, () => {
        const S = scenario(res);
        const body = change(res.patch);
        if (!Object.keys(body).length) throw new Skip(`${pid} takes no member the generator can change and keep valid`);
        const a = S.create(label(0));
        const http = S.send(res.patch, a, { body });
        apply(S, a, res.patch, body);
        S.push(S.keep({ note: 'the member named is changed, every other member is as it was', http, expect: S.ok(a, 200) }, a));
        S.read(a);
        S.done(`${pid}: a patch changes the members it names and nothing else${res.versioned ? ', and the version moves by one' : ''} (HTTP-2)`, ['profile HTTP-2', 'profile HTTP-1', `openapi ${pid} 200`, ...whole]);
      });
      const schema = bodySchemaOf(res.patch) || {};
      if (res.versioned && !(schema.required || []).length && supported(schema)) {
        attempt(`${pid}: empty patch`, () => {
          const S = scenario(res);
          const a = S.create(label(0));
          const http = S.send(res.patch, a, { body: {} });
          S.moved(a);
          S.push(S.keep({ note: 'no member changes; the version still moves by one', http, expect: S.ok(a, 200) }, a));
          S.read(a);
          S.done(`${pid}: an empty patch is a successful mutation: the version moves by one (OCC-1)`, ['profile OCC-1', 'profile OCC-2', 'profile HTTP-2', 'profile HTTP-1', `openapi ${pid} 200`, ...whole]);
        });
      }
    }
    if (res.put) notGenerated.push({ what: `${res.put.operationId}: a successful full replacement (HTTP-2)`, why: 'not generated by this version of the generator: write it as a domain case' });
    // A member that may hold no value: when it holds none is a rule of the domain more often than of the contract.
    const holdsNull = res.fields.filter(f => P.nullable(P.flatten(doc, res.R.properties[f.name]))).map(f => `"${f.name}"`);
    if (holdsNull.length) notGenerated.push({ what: `${cid}: ${holdsNull.join(', ')} returned as null while ${holdsNull.length === 1 ? 'it has' : 'they have'} no value, and cleared by null in a patch (SER-7, HTTP-2)`, why: 'not generated by this version of the generator: write it as a domain case' });
    if (res.del && !(secured(res.del) && !auth)) {
      const did = res.del.operationId;
      attempt(`${did}: delete`, () => {
        const S = scenario(res);
        const a = S.create(label(0), { arrange: true });
        S.push({ http: S.send(res.del, a), expect: { status: 204, headers: {}, body: { $absent: true } } });
        S.gone(a, 'the resource is gone');
        S.push({ note: 'a second delete finds nothing: the lookup comes before the precondition', http: S.send(res.del, a), expect: problem('NOT_FOUND', S.item(a)) });
        if (res.listable) S.page(undefined, [], false, { note: 'and the collection no longer lists it' });
        S.done(`${did}: delete answers 204 without a body or a content type, and the resource is gone (HTTP-1)`, ['profile HTTP-1', 'profile HTTP-3', 'profile HTTP-10', 'profile HTTP-9 step 8', 'profile ERR-1', 'errors NOT_FOUND', `openapi ${did} 204`, `openapi ${did} 404`]);
      });
    }

    // ----- statechart transitions -----

    const usable = t => { const o = res.actions.find(x => x.operationId === t.operationId); return o && !declaresBody(o) && !(secured(o) && !auth) ? o : null; };
    const transitions = ((res.machine && res.machine.transitions) || []).filter(usable);
    /** The transitions that take a new resource to `state`, shortest first; null when the generator cannot get there. */
    const wayTo = state => {
      const seen = new Map([[res.machine.initial, []]]);
      const queue = [res.machine.initial];
      while (queue.length) {
        const at = queue.shift();
        if (at === state) return seen.get(at);
        for (const t of transitions) if ([].concat(t.from).includes(at) && !seen.has(t.to)) { seen.set(t.to, [...seen.get(at), t]); queue.push(t.to); }
      }
      return null;
    };
    for (const t of (res.machine && res.machine.transitions) || []) {
      if (!t.operationId) continue;
      const o = usable(t);
      if (!o) { notGenerated.push({ what: `transition ${t.id}`, why: `${t.operationId} is not an action of ${res.collection} without a request body that the generator can call` }); continue; }
      const oid = o.operationId;
      const from = [].concat(t.from).find(s => wayTo(s));
      if (!res.stateField || from === undefined) { notGenerated.push({ what: `transition ${t.id}`, why: !res.stateField ? `no member of the ${cid} response holds the states of machine ${res.machine.id}` : 'no chain of generated transitions reaches a state it starts from' }); continue; }
      /** A resource in the state the transition starts from. */
      const ready = S => {
        const a = S.create(label(0), { arrange: true });
        for (const step of wayTo(from)) { S.push({ http: S.send(usable(step), a), expect: { status: 200 } }); a.state = step.to; S.moved(a); }
        return a;
      };
      const fire = (S, a, r = {}) => {
        const http = S.send(o, a, r);
        a.state = t.to;
        S.moved(a);
        return S.push(S.keep({ ...(r.note ? { note: r.note } : {}), http, expect: S.ok(a, 200) }, a));
      };
      const moves = [`statecharts ${t.id}`, 'profile HTTP-1', `openapi ${oid} 200`, ...whole.slice(1)];

      attempt(`${oid}: ${t.id}`, () => {
        const S = scenario(res);
        const a = ready(S);
        fire(S, a);
        S.read(a);
        S.done(`${oid}: ${t.id} moves a ${from} resource to ${t.to}${res.versioned ? ', and the version moves by one' : ''}`, moves, [`transition:${t.id}`]);
      });
      if (![].concat(t.from).includes(t.to)) {
        attempt(`${oid}: ${t.id} where it is not allowed`, () => {
          const S = scenario(res);
          const a = ready(S);
          fire(S, a);
          S.push({ http: S.send(o, a), expect: problem(res.machine.illegalTransitionError, S.pathOf(o, a)) });
          const cites = [`statecharts ${res.machine.id}`, `statecharts ${t.id}`, 'profile HTTP-9 step 11', 'profile ERR-1', `errors ${res.machine.illegalTransitionError}`, `openapi ${oid} 409`, ...moves];
          if (res.versioned && takesIfMatch(o)) {
            S.push({ note: 'the precondition is checked before the state: a tag of another version is 412, not 409', http: S.send(o, a, { ifMatch: `"v${a.version + 1}"` }), expect: problem('PRECONDITION_FAILED', S.pathOf(o, a)) });
            cites.push('profile HTTP-9 steps 10-11', 'profile OCC-3', 'errors PRECONDITION_FAILED', `openapi ${oid} 412`);
          }
          S.read(a, 'the resource is as the first request left it');
          S.done(`${oid}: ${t.id} on a ${t.to} resource is an illegal transition, and nothing changes (HTTP-9 step 11)`, cites, [`illegal:${res.machine.id}`]);
        });
      }
      if (needsKey(o)) {
        attempt(`${oid}: replay`, () => {
          const S = scenario(res);
          const a = ready(S);
          const key = S.key();
          fire(S, a, { key });
          S.push({ note: 'the same key again: the stored response, marked as a replay', http: S.send(o, a, { key }), expect: S.ok(a, 200, { 'idempotent-replay': 'true' }) });
          S.read(a, 'the operation ran once');
          S.done(`${oid}: a request repeated with its key gets the stored response, and runs once (IDEM-6)`, ['profile IDEM-6', 'profile HTTP-10', ...moves]);
        });
        const edit = res.patch && !(secured(res.patch) && !auth) ? change(res.patch) : null;
        if (from === res.machine.initial && res.versioned && takesIfMatch(o) && edit && Object.keys(edit).length) {
          attempt(`${oid}: stored error`, () => {
            const S = scenario(res);
            const a = S.create(label(0), { arrange: true });
            const key = S.key();
            const stale = () => S.send(o, a, { key, ifMatch: '"v2"' });
            S.push({ note: 'the resource is at version 1: the tag of version 2 is refused', http: stale(), expect: problem('PRECONDITION_FAILED', S.pathOf(o, a)) });
            const http = S.send(res.patch, a, { body: edit });
            apply(S, a, res.patch, edit);
            S.push(S.keep({ note: 'the resource moves to version 2', http, expect: S.ok(a, 200) }, a));
            S.push({ note: 'the same request with the same key would now succeed: it gets the stored 412, marked as a replay', http: stale(), expect: problem('PRECONDITION_FAILED', S.pathOf(o, a), [], { 'idempotent-replay': 'true' }) });
            S.read(a, 'the operation did not run');
            S.done(`${oid}: a stored error is replayed, not run again (IDEM-6)`, ['profile IDEM-6', 'profile OCC-3', 'profile HTTP-10', 'profile HTTP-2', 'profile ERR-1', 'errors PRECONDITION_FAILED', `openapi ${oid} 412`, `openapi ${res.patch.operationId} 200`, ...whole.slice(1)]);
          });
        }
      }
      if (res.versioned && takesIfMatch(o)) {
        attempt(`${oid}: If-Match on an action`, () => {
          const S = scenario(res);
          const a = ready(S);
          S.push({ note: 'If-Match is optional on an action; where it is sent it is held like any other', http: S.send(o, a, { ifMatch: `"v${a.version + 1}"` }), expect: problem('PRECONDITION_FAILED', S.pathOf(o, a)) });
          S.read(a, 'nothing was changed');
          fire(S, a, { ifMatch: `"v${a.version}"`, note: 'with the current tag the action runs' });
          S.done(`${oid}: an If-Match sent with an action is enforced (OCC-3)`, ['profile OCC-3', 'profile HTTP-9 step 10', 'profile ERR-1', 'errors PRECONDITION_FAILED', `openapi ${oid} 412`, ...moves]);
        });
      }
      attempt(`${oid}: stray body`, () => {
        const S = scenario(res);
        const a = ready(S);
        fire(S, a, { headers: { 'Content-Type': 'text/plain' }, rawBody: 'ignored', note: 'the operation declares no request body: a body and its content type are ignored' });
        S.done(`${oid}: a body sent to an operation that declares none is ignored (HTTP-3)`, ['profile HTTP-3', ...moves], [], [`${oid}: stray body with non-JSON content type on a body-less operation (HTTP-3)`]);
      });
    }

    // ----- the collection -----

    if (res.list && !(secured(res.list) && !auth)) {
      const lid = res.list.operationId;
      const listed = responseSchemaOf(res.list, '200');
      const query = new Map(paramsOf(res.list).filter(x => x.in === 'query').map(x => [x.name, P.flatten(doc, x.schema || {})]));
      const items = listed && listed.properties && listed.properties.data && P.flatten(doc, P.flatten(doc, listed.properties.data).items || {});
      const paged = items && JSON.stringify(items) === JSON.stringify(res.R) && listed.properties.pagination && query.has('limit') && query.has('cursor');
      const pages = [`openapi ${lid} 200`, 'profile PAGE-2', ...whole.slice(1)];
      if (!paged) notGenerated.push({ what: `${lid}: every pagination case`, why: `its 200 response is not the PAGE-2 envelope of what ${cid} returns, or it does not declare limit and cursor (PAGE-1)` });
      else if (!res.startsEmpty) notGenerated.push({ what: `${lid}: every case that states a whole page`, why: `${res.collection} is listed in oracle.config.json#profileCases.nonEmptyCollections: what it holds after the reset hook is not in the contracts` });
      else {
        attempt(`${lid}: empty collection`, () => {
          const S = scenario(res);
          S.page(undefined, [], false);
          const grades = [`${lid}: baseline request`];
          const bounds = query.get('limit');
          for (const [what, n] of [['smallest', bounds.minimum], ['largest', bounds.maximum]]) {
            if (!Number.isInteger(n)) continue;
            S.page({ limit: n }, [], false, { note: `the ${what} limit the contract declares is allowed (PAGE-1: the range is inclusive)` });
            grades.push(`${lid}: limit=${n} (PAGE-1)`);
          }
          S.done(`${lid}: an empty collection is an empty page, never null (PAGE-2)`, ['profile SER-7', 'profile PAGE-1', `openapi ${lid} limit`, ...pages], [], secured(res.list) ? [] : grades);
        });
        attempt(`${lid}: traversal`, () => {
          const S = scenario(res);
          const [a, b, c] = [0, 1, 2].map(i => S.create(label(i), { arrange: true }));
          S.page({ limit: 1 }, [c], true, { cursor: 'first', note: 'the newest item comes first' });
          S.page({ limit: 1, cursor: '{{first}}' }, [b], true, { cursor: 'second' });
          S.page({ limit: 1, cursor: '{{second}}' }, [a], false, { note: 'the page that ends at the last item says so: no next cursor' });
          S.page({ limit: 1, cursor: '{{first}}' }, [b], true, { note: 'the same cursor again: the same page' });
          S.page({ limit: 2 }, [c, b], true);
          S.page({ limit: 3 }, [c, b, a], false, { note: 'a page that holds exactly the last item has no next cursor either' });
          S.done(`${lid}: pages are newest first, next_cursor visits every item once, and has_more looks one item ahead (PAGE-2, PAGE-3, PAGE-4)`, ['profile PAGE-1', 'profile PAGE-3', 'profile PAGE-4', 'profile SER-3', ...pages]);
        });
        // SER-14: a leading zero changes nothing. A reader that takes it for octal refuses 08, where 8 is no digit, or reads 0.
        attempt(`${lid}: leading zeros`, () => {
          const S = scenario(res);
          const [a, b, c] = [0, 1, 2].map(i => S.create(label(i), { arrange: true }));
          const top = query.get('limit').maximum;
          S.page({ limit: '02' }, [c, b], true, { note: 'a limit written 02 is the number 2: a leading zero changes nothing' });
          if (top === undefined || top >= 8) S.page({ limit: '08' }, [c, b, a], false, { note: 'and 08 is the number 8: a leading zero does not make it octal' });
          S.done(`${lid}: a limit written with a leading zero is the same number (SER-14)`, ['profile SER-14', 'profile PAGE-1', `openapi ${lid} limit`, ...pages]);
        });
        const size = query.get('limit').default;
        if (Number.isInteger(size) && size >= 1 && size <= 25) {
          attempt(`${lid}: default page size`, () => {
            const S = scenario(res);
            const all = Array.from({ length: size + 1 }, (_, i) => S.create(label(i), { arrange: true }));
            S.page(undefined, all.slice(1).reverse(), true, { cursor: 'next', note: `without limit a page holds ${size} items` });
            S.page({ cursor: '{{next}}' }, [all[0]], false, { note: 'also when it starts at a cursor' });
            S.done(`${lid}: without limit a page holds ${size} items (PAGE-1)`, ['profile PAGE-1', 'profile PAGE-3', 'profile PAGE-4', `openapi ${lid} limit`, ...pages]);
          });
        } else notGenerated.push({ what: `${lid}: the page size without limit (PAGE-1)`, why: 'limit declares no default, or one above 25 (a case would create that many resources)' });

        const stateFilter = res.stateField && query.has(res.stateField) ? res.stateField : null;
        for (const name of [...query.keys()].filter(k => k !== 'limit' && k !== 'cursor' && k !== stateFilter)) notGenerated.push({ what: `${lid}: the filter "${name}" (PAGE-5)`, why: 'this version of the generator states only a filter on the state member of a statechart: write it as a domain case' });
        if (stateFilter) {
          const initial = res.machine.initial;
          const elsewhere = res.machine.states.map(s => s.id).find(s => s !== initial);
          const leave = transitions.find(t => [].concat(t.from).includes(initial) && t.to !== initial);
          attempt(`${lid}: a cursor under another filter`, () => {
            if (elsewhere === undefined) throw new Skip(`machine ${res.machine.id} has one state`);
            const S = scenario(res);
            const [, b, c] = [0, 1, 2].map(i => S.create(label(i), { arrange: true }));
            S.page({ limit: 1 }, [c], true, { cursor: 'first' });
            S.page({ limit: 1, [stateFilter]: initial, cursor: '{{first}}' }, [b], true, { note: 'the cursor holds only a position: with a filter added, the page continues from there' });
            S.page({ [stateFilter]: elsewhere, cursor: '{{first}}' }, [], false, { note: 'and under a filter nothing matches, nothing follows' });
            S.done(`${lid}: a cursor holds only a position: under another filter it continues from there (PAGE-2)`, ['profile PAGE-4', 'profile PAGE-5', 'profile PAGE-3', `openapi ${lid} ${stateFilter}`, ...pages]);
          });
          attempt(`${lid}: filter "${stateFilter}"`, () => {
            if (!leave) throw new Skip(`no generated transition leaves the initial state of machine ${res.machine.id}, so every resource a case can make has the same ${stateFilter}`);
            const S = scenario(res);
            const [a, b] = [0, 1].map(i => S.create(label(i), { arrange: true }));
            S.push({ http: S.send(usable(leave), b), expect: { status: 200 } });
            b.state = leave.to;
            S.moved(b);
            S.page({ [stateFilter]: leave.to }, [b], false, { note: 'only the items whose value is the one given' });
            S.page({ [stateFilter]: initial }, [a], false);
            S.page(undefined, [b, a], false, { note: 'without the filter, both' });
            const cased = initial.replace(/[a-z]/, ch => ch.toUpperCase());
            if (cased !== initial && !res.machine.states.some(s => s.id === cased)) {
              const verdict = early(request(res.list, { query: { [stateFilter]: cased } }));
              S.push({ note: 'enum values are case-sensitive (SER-10)', http: request(res.list, { query: { [stateFilter]: cased } }), expect: verdict.expect });
            }
            S.done(`${lid}: "${stateFilter}" keeps the items whose value is exactly the one given (PAGE-5)`, ['profile PAGE-5', 'profile PAGE-3', 'profile SER-10', 'profile ERR-3', 'profile ERR-1', 'errors VALIDATION_ERROR', `openapi ${lid} ${stateFilter}`, `openapi ${lid} 422`, `statecharts ${leave.id}`, ...pages]);
          });
        }
      }
    }
  }
  for (const o of ops.filter(x => x.method === 'POST' && x.statuses.includes('201') && paramCount(x.path) && x.operationId)) {
    notGenerated.push({ what: `${o.operationId}: every case that needs a resource`, why: 'the collection lies under another resource: this version of the generator creates only top-level resources' });
  }

  if (unstated.size) notGenerated.push({ what: `the headers of the generated steps that answer ${[...unstated].sort().join(' · ')}`, why: 'the contract declares a header there that oracle.config.json#observedHeaders makes contractual, and the profile does not say its value. These steps state no headers, so nothing holds the headers of those responses: state them in a domain case' });

  // ---------- phases, exclusions, ids ----------

  const firstPhase = new Map();
  for (const c of ctx.hand || []) {
    if (c.phase === undefined) continue;
    for (const o of opsOfSteps(c.steps)) if (o.operationId) firstPhase.set(o.operationId, Math.min(firstPhase.get(o.operationId) ?? Infinity, c.phase));
  }
  for (const [id, n] of Object.entries(opts.phases || {})) firstPhase.set(id, n);
  const unphased = new Set();
  const phaseOf = d => {
    if (d.ops === 'earliest') return firstPhase.size ? Math.min(...firstPhase.values()) : undefined;
    const missing = d.ops.filter(o => !firstPhase.has(o.operationId));
    for (const o of missing) unphased.add(o.operationId);
    return missing.length || !d.ops.length ? undefined : Math.max(...d.ops.map(o => firstPhase.get(o.operationId)));
  };
  const excludes = (opts.exclude || []).map(x => ({ ...x, re: new RegExp('^' + String(x.title).split('*').map(L.escapeRegex).join('.*') + '$') }));
  const prefix = opts.idPrefix || 'PROF';
  const cases = [];
  const graded = new Set();
  // A family may send more requests than the probe list holds: only what names a probe is a probe it grades.
  const probeTitles = new Set(P.generateProbes(doc, ops, principals).map(c => c.title));
  drafts.forEach((d, i) => {
    const id = `${prefix}-${String(i + 1).padStart(3, '0')}`;
    const rule = d.cites.map(c => /^profile ([A-Z]+-[0-9]+)\b/.exec(c)).filter(Boolean).map(m => m[1]).find(r => overridden.has(r));
    if (rule) { notGenerated.push({ what: d.title, why: `the project overrides ${rule} (manifest.profileOverrides, ${overridden.get(rule)}): what the override means for this case is a domain case` }); return; }
    const excluded = excludes.find(x => x.re.test(d.title));
    if (excluded) { excluded.used = true; notGenerated.push({ what: d.title, why: `excluded in oracle.config.json#profileCases: ${excluded.reason}` }); return; }
    const phase = phaseOf(d);
    for (const g of d.grades) if (probeTitles.has(g)) graded.add(g);
    cases.push({ id, title: d.title, ...(phase !== undefined ? { phase } : {}), ...(d.covers.length ? { covers: d.covers } : {}), derivedFrom: d.cites, tags: ['generated', 'profile'], steps: d.steps });
  });
  const phases = Object.fromEntries([...firstPhase].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1)));
  return { cases, notGenerated, graded, phases, unphased: [...unphased].sort(), unusedExcludes: excludes.filter(x => !x.used).map(x => x.title) };
}

/** The case file the generator writes for a project. */
function build(p) {
  const result = generate(loadContext(p));
  const file = {
    suite: SUITE,
    description: 'Generated by `oracle.cjs gen-profile-cases` from the contracts and the Equivalence Profile. Do not edit by hand: regenerate after a change to the contracts, to oracle.config.json or to the phase of a case (`sdd.cjs check` compares this file with what the generator derives). To change what a case expects, exclude it in oracle.config.json#profileCases with the reason and write a domain case that cites SPEC.md.',
    generator: { command: 'oracle.cjs gen-profile-cases', version: GENERATOR_VERSION, notGenerated: result.notGenerated },
    cases: result.cases,
  };
  return { ...result, file };
}

/**
 * How specs/fixtures/cases/generated-profile.json stands against what the generator derives now:
 *   absent      there is no such file;
 *   foreign     it has no `generator` block: a project script wrote it, and nothing here can compare it;
 *   version     another version of the generator wrote it: it stays valid as frozen, and is not compared;
 *   unreadable | underivable   it cannot be read, or the generator fails on the inputs as they are now;
 *   differs     it is not what the generator derives now (`differing`: the ids of the cases that differ);
 *   current     it is exactly that (`made`: the generator's result).
 */
function fileState(p) {
  const file = path.join(p.cases, FILE);
  if (!fs.existsSync(file)) return { kind: 'absent', file };
  let data;
  try { data = L.readJson(file); } catch (e) { return { kind: 'unreadable', file, error: e.message }; }
  if (!L.isPlainObject(data.generator) || typeof data.generator.version !== 'number') return { kind: 'foreign', file, data };
  if (data.generator.version !== GENERATOR_VERSION) return { kind: 'version', file, data };
  let made;
  try { made = build(p); } catch (e) { return { kind: 'underivable', file, data, error: e.message }; }
  const now = new Map(made.file.cases.map(c => [c.id, c]));
  const then = new Map((Array.isArray(data.cases) ? data.cases : []).map(c => [c.id, c]));
  const differing = [...new Set([...now.keys(), ...then.keys()])].filter(id => !L.deepEqual(now.get(id), then.get(id))).sort();
  if (differing.length || !L.deepEqual(made.file.generator, data.generator)) return { kind: 'differs', file, data, made, differing };
  return { kind: 'current', file, data, made };
}

/**
 * The probes `oracle.cjs gen-probes` writes for a project: every probe of the contract (probes.cjs) but the ones a
 * generated profile case already sends together with its expected answer. Such a probe measures nothing more:
 * `diff` and `repeat` compare the case as they would the probe, and `run` asserts it as well. Only a file that
 * is what the generator derives now grades anything: beside any other, every probe is kept (`stale` says why).
 * A probe keeps its id either way: ids are given before any probe is left out.
 */
function probesFor(p, state = fileState(p)) {
  const manifest = L.readJson(p.manifest);
  if (!manifest.artifacts || !manifest.artifacts.openapi) throw new Error('gen-probes needs an openapi artifact in specs/contracts/manifest.json');
  const { doc, ops } = L.loadOpenApi(path.join(p.contracts, manifest.artifacts.openapi), p.root);
  const principals = P.principalsOf(fs.existsSync(p.oracleConfig) ? L.readJson(p.oracleConfig) : {});
  const all = P.generateProbes(doc, ops, principals);
  const graded = state.kind === 'current' ? state.made.graded : new Set();
  const stale = { version: `was written by generator version ${state.data && state.data.generator && state.data.generator.version}`, unreadable: 'cannot be read', underivable: `cannot be derived again (${state.error})`, differs: 'is not what gen-profile-cases derives now' }[state.kind] || null;
  const cases = all.filter(c => !graded.has(c.title));
  // What a secured contract adds, family by family: how many probes it yields, and how many of them the file keeps.
  const families = P.FAMILIES.map(family => ({ family, derived: all.filter(c => c.tags[2] === family).length, kept: cases.filter(c => c.tags[2] === family).length }));
  return { all, ops, cases, stale, families, secured: ops.filter(o => P.secured(doc, o)).length, notes: P.credentialNotes(doc, ops, principals) };
}

/**
 * What `oracle.cjs mechanical` ran, as one value: the derived cases without their phase. A phase says when a case
 * joins a build's verification, not what it sends or expects, and Stage 03 runs the cases before any is known.
 */
function derivedHash(cases) {
  return crypto.createHash('sha256').update(JSON.stringify({ version: GENERATOR_VERSION, cases: cases.map(({ phase, ...c }) => c) })).digest('hex');
}

module.exports = { GENERATOR_VERSION, FILE, SUITE, loadContext, generate, build, fileState, probesFor, derivedHash };
