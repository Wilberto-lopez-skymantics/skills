'use strict';
/**
 * probes.cjs — derive edge-case probe cases from an OpenAPI document (used by `oracle.cjs gen-probes`).
 *
 * Probes carry requests only. `oracle diff` sends them to two builds and compares what comes back,
 * so every probe widens the surface on which equivalence is measured without anyone writing
 * expectations. The inputs target the places independent builders typically diverge: missing,
 * extra, null and wrong-typed fields, length and range boundaries (counted in code points),
 * whitespace/Unicode round-trips, malformed bodies, content types, idempotency keys, preconditions,
 * pagination parameters, malformed path ids, trailing slashes and undeclared methods — each one
 * tied to the Equivalence Profile rule it exercises.
 *
 * An operation with `security` is probed as the principals of oracle.config.json#principals: every probe above is
 * sent as the first one, and three families more ask what authentication and authorization leave open: a request
 * without credentials, one whose credentials are spoiled in one respect, and one from the second principal to
 * what the first one made. A credential is a value of the environment at the moment a request is sent: this file
 * handles the text around it and never the value.
 */
const L = require('./sdd-lib.cjs');

const FIXED = {
  uuid: '0190a000-0000-7000-8000-00000000a001',
  'date-time': '2026-01-01T00:00:00.000Z',
  date: '2026-01-01',
  email: 'probe@example.com',
  uri: 'https://example.com/probe',
};
const NONEXISTENT_UUID = '0190a000-0000-7000-8000-00000000ffff';
const ROUND_TRIP = '  Ünïcødé ✓  ';
const NFD_SAMPLE = 'Cafe\u0301 probe'; // "e" + combining acute: NFC turns it into "é" (SER-9)
/**
 * Text that the number parser of some language takes for the number `v`, and that is no number in a query string
 * (SER-14: an optional minus sign and ASCII digits, with a fraction only where the contract declares `number`).
 * [how it is written, the text, the one type it is wrong for].
 */
const NUMBER_FORMS = [
  ['with a fraction, even a zero one', v => `${v}.0`, 'integer'],
  ['with an exponent', v => `${v}e0`],
  ['with a plus sign', v => `+${v}`],
  ['with a space before it', v => ` ${v}`],
  ['in hexadecimal', v => `0x${v}`],
  ['with an underscore between its digits', v => `${v}_0`],
  ['in the digits of another script', () => '\u0661'], // ARABIC-INDIC DIGIT ONE
  ['empty', () => ''],
];
const METHOD_ORDER = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const INVALID_CURSOR = '!!not-a-cursor!!';
/** What stands where a credential of the environment stood, in a request that is to authenticate nobody. */
const NO_CREDENTIAL = 'probe-not-a-credential';
const ENV_TOKEN = /\{\{\s*\$env:[A-Za-z_][A-Za-z0-9_]*\s*\}\}/g;
/** The families a secured operation adds, as the tag of their probes. */
const FAMILIES = ['no-credentials', 'malformed-credentials', 'second-principal'];
const lc = s => String(s).toLowerCase();

/** An operation that needs credentials: `security` on it or on the document, with no alternative that asks for none. */
function secured(doc, o) {
  const s = o.op.security !== undefined ? o.op.security : doc.security;
  return Array.isArray(s) && s.length > 0 && !s.some(x => L.isPlainObject(x) && !Object.keys(x).length);
}

/**
 * Where the contract puts the credentials of an operation: the request headers its security schemes name
 * (lowercase), each with the http scheme names declared for it. `elsewhere` lists the schemes whose credential
 * travels in no header (an apiKey in the query, mutual TLS): no probe can leave that one out or spoil it.
 * `alternatives`: one entry for each security requirement, any one of which lets a request in: the headers it
 * needs, and whether headers are all it needs.
 */
function credentialHeaders(doc, o) {
  const requirements = o.op.security !== undefined ? o.op.security : doc.security;
  const declared = (doc.components && doc.components.securitySchemes) || {};
  const headers = new Map();
  const elsewhere = new Set();
  const alternatives = [];
  const put = (name, scheme) => {
    if (!headers.has(name)) headers.set(name, new Set());
    if (scheme) headers.get(name).add(scheme);
    return name;
  };
  for (const alternative of Array.isArray(requirements) ? requirements : []) {
    const needs = new Set();
    let complete = true;
    for (const id of Object.keys(L.isPlainObject(alternative) ? alternative : {})) {
      const s = L.deref(doc, declared[id]) || {};
      if (s.type === 'http') needs.add(put('authorization', lc(s.scheme || '')));
      else if (s.type === 'oauth2' || s.type === 'openIdConnect') needs.add(put('authorization', 'bearer'));
      else if (s.type === 'apiKey' && s.in === 'header' && s.name) needs.add(put(lc(s.name)));
      else if (s.type === 'apiKey' && s.in === 'cookie') needs.add(put('cookie'));
      else { elsewhere.add(id); complete = false; }
    }
    alternatives.push({ headers: [...needs], complete });
  }
  return { headers, elsewhere: [...elsewhere], alternatives };
}

/**
 * The credential headers of a principal that a probe of this operation can spoil: the ones its security schemes
 * name, less any whose loss leaves the request another credential the contract takes as well (one requirement
 * or another, and the principal sends both): that request is still somebody's.
 */
function spoilable(doc, o, principal) {
  const { headers: named, alternatives } = credentialHeaders(doc, o);
  const sent = new Set(Object.keys(principal || {}).map(lc));
  const spare = name => alternatives.some(a => a.complete && a.headers.length && a.headers.every(h => h !== lc(name) && sent.has(h)));
  const mine = Object.keys(principal || {}).filter(name => named.has(lc(name)));
  return { named, headers: mine.filter(name => !spare(name)), spared: mine.filter(spare) };
}

/**
 * The principals of oracle.config.json as the generators read them: { first, second }, each the request headers
 * that make a request that principal's, or null. A second principal is one only beside a first.
 * Throws on a principal the generators must not write out: a header value that is no text, or one that holds a
 * credential where the name of an environment variable goes. What they derive is frozen.
 */
function principalsOf(cfg) {
  const declared = (cfg && L.isPlainObject(cfg.principals) && cfg.principals) || {};
  for (const [who, sends] of Object.entries(declared)) {
    if (!L.isPlainObject(sends) || Object.values(sends).some(v => typeof v !== 'string')) throw new Error(`oracle.config.json#principals.${who}: a principal is a set of request headers, each one a text that names an environment variable ({{$env:NAME}})`);
  }
  const refused = L.principalErrors({ principals: declared });
  if (refused.length) throw new Error(`oracle.config.json: ${refused[0]}`);
  const headers = h => (L.isPlainObject(h) && Object.keys(h).length ? h : null);
  const first = headers(declared.first);
  return { first, second: first ? headers(declared.second) : null };
}

/**
 * One credential header of a principal, spoiled in one respect at a time. `as: 'nobody'`: the request authenticates
 * nobody, and HTTP-9 step 2 answers it. `as: 'unclear'`: the profile does not say how the header is read, so the
 * request stays a probe. `schemes`: the http scheme names the contract declares for this header.
 */
function credentialVariants(name, template, schemes) {
  const scheme = lc(name) === 'authorization' ? /^([A-Za-z][A-Za-z0-9!#$%&'*+.^_`|~-]*) +(\S.*)$/.exec(template) : null;
  const tokens = [...template.matchAll(ENV_TOKEN)];
  const last = tokens[tokens.length - 1];
  const end = last ? last.index + last[0].length : template.length;
  const out = [
    { title: `an empty ${name} is no credentials (HTTP-11, HTTP-9 step 2)`, value: '', as: 'nobody', cites: ['profile HTTP-11'] },
    { title: `${name} with a credential no principal has: 401 (HTTP-9 step 2)`, value: tokens.length ? template.replace(ENV_TOKEN, NO_CREDENTIAL) : scheme ? `${scheme[1]} ${NO_CREDENTIAL}` : NO_CREDENTIAL, as: 'nobody' },
    { title: `${name} with one character after the credential: 401 (HTTP-9 step 2)`, value: `${template.slice(0, end)}x${template.slice(end)}`, as: 'nobody' },
  ];
  if (scheme && schemes.includes(lc(scheme[1]))) {
    const [, word, rest] = scheme;
    const other = lc(word) === 'basic' ? 'Bearer' : 'Basic';
    const cased = word === word.toLowerCase() ? word.toUpperCase() : word.toLowerCase();
    out.push({ title: `${name} with the scheme and no credential: 401 (HTTP-9 step 2)`, value: word, as: 'nobody' });
    out.push({ title: `${name} with the credential and no scheme: 401 (HTTP-9 step 2)`, value: rest, as: 'nobody' });
    out.push({ title: `${name} with the credential under the scheme ${other}: 401 (HTTP-9 step 2)`, value: `${other} ${rest}`, as: 'nobody' });
    out.push({ title: `${name} with the scheme written "${cased}": a scheme name is case-insensitive (RFC 9110 section 11.1)`, value: `${cased} ${rest}`, as: 'unclear' });
  }
  return out;
}

function typeOf(s) {
  if (Array.isArray(s.type)) return s.type.find(t => t !== 'null');
  if (s.type) return s.type;
  if (s.properties) return 'object';
  if (s.items) return 'array';
  return undefined;
}

function nullable(s) {
  return s.nullable === true || (Array.isArray(s.type) && s.type.includes('null'));
}

/** Merge allOf branches into one object schema (properties + required). */
function flatten(doc, schema) {
  const s = L.deref(doc, schema) || {};
  if (!Array.isArray(s.allOf)) return s;
  const parts = s.allOf.map(x => flatten(doc, x));
  return {
    ...s,
    type: 'object',
    properties: Object.assign({}, ...parts.map(x => x.properties || {}), s.properties || {}),
    required: [...new Set([...parts.flatMap(x => x.required || []), ...(s.required || [])])],
  };
}

function sample(doc, schema, depth = 0) {
  const s = flatten(doc, schema);
  if (depth > 6) return null;
  if ('example' in s) return s.example;
  if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
  if ('const' in s) return s.const;
  if ('default' in s) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (s.oneOf || s.anyOf) return sample(doc, (s.oneOf || s.anyOf)[0], depth + 1);
  switch (typeOf(s)) {
    case 'object': {
      const o = {};
      for (const k of s.required || []) o[k] = sample(doc, (s.properties || {})[k] || {}, depth + 1);
      return o;
    }
    case 'array': {
      if (s.maxItems === 0) return [];
      const n = Math.max(s.minItems || 1, 1);
      return Array.from({ length: Math.min(n, s.maxItems ?? n) }, () => sample(doc, s.items || {}, depth + 1));
    }
    case 'string': {
      if (s.format && FIXED[s.format]) return FIXED[s.format];
      let v = 'probe';
      while ([...v].length < (s.minLength || 0)) v += 'x';
      if (s.maxLength !== undefined) v = [...v].slice(0, s.maxLength).join('');
      return v;
    }
    case 'integer':
    case 'number': {
      const lo = s.minimum ?? (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : undefined);
      const hi = s.maximum ?? (s.exclusiveMaximum !== undefined ? s.exclusiveMaximum - 1 : undefined);
      return lo !== undefined ? lo : hi !== undefined ? Math.min(1, hi) : 1;
    }
    case 'boolean':
      return false;
    case 'null':
      return null;
    default:
      return 'probe';
  }
}

function idFor(doc, param) {
  const s = L.deref(doc, param.schema) || {};
  if (s.format === 'uuid') return NONEXISTENT_UUID;
  if (typeOf(s) === 'integer' || typeOf(s) === 'number') return '999999999';
  return 'probe-nonexistent';
}

function wrongTypeFor(t) {
  return { string: 12345, integer: 'not-a-number', number: 'not-a-number', boolean: 'yes', array: 'not-an-array', object: 'not-an-object' }[t];
}

/** Can sample() produce a value this schema surely accepts? (No patterns or unknown formats anywhere required.) */
function confident(doc, schema, depth = 0) {
  const s = flatten(doc, schema);
  if (depth > 6) return false;
  if (s.pattern || (s.format && !FIXED[s.format])) return false;
  if ('example' in s || 'const' in s || 'default' in s || Array.isArray(s.enum)) return true;
  const t = typeOf(s);
  if (t === 'object') return (s.required || []).every(k => confident(doc, (s.properties || {})[k] || {}, depth + 1));
  if (t === 'array') return confident(doc, s.items || {}, depth + 1);
  return true;
}

/**
 * How a case makes a resource in a collection: POST on it declaring 201 whose response has an "id". Where that
 * operation needs credentials the first principal makes the resource (`locked`), and without one nobody can:
 * `needsPrincipal` then names the operation, and there is no step.
 */
function creatorAt(doc, ops, collection, principals = {}) {
  const create = ops.find(x => x.method === 'POST' && x.path === collection && x.statuses.includes('201'));
  if (!create) return null;
  const resp = L.deref(doc, (create.op.responses || {})['201']) || {};
  const rs = resp.content && resp.content['application/json'] ? flatten(doc, resp.content['application/json'].schema || {}) : {};
  if (!rs.properties || !rs.properties.id) return null;
  const media = (L.deref(doc, create.op.requestBody) || {}).content || {};
  const bs = media['application/json'] && media['application/json'].schema;
  if (bs && !confident(doc, bs)) return null;
  const locked = secured(doc, create);
  if (locked && !principals.first) return { step: null, create, locked, needsPrincipal: create };
  const http = { method: 'POST', path: collection };
  const headers = locked ? { ...principals.first } : {};
  if (create.op['x-idempotency'] !== 'exempt') headers['Idempotency-Key'] = '{{$uuid:setup}}';
  if (Object.keys(headers).length) http.headers = headers;
  if (bs) http.body = sample(doc, bs);
  return { step: { id: 'setup', note: `creates the resource via ${create.operationId}`, http, capture: { rid: 'body.id' } }, create, locked };
}

/**
 * For an item operation (/things/{id}/...), find how to create a real resource first: the collection's creator
 * (creatorAt). Null when the contract shows none, or when making one needs a principal that is not declared.
 */
function creatorFor(doc, ops, o, pathParams, principals = {}) {
  if (pathParams.length !== 1) return null;
  const idx = o.path.indexOf(`/{${pathParams[0].name}}`);
  if (idx <= 0) return null;
  const made = creatorAt(doc, ops, o.path.slice(0, idx), principals);
  if (!made || !made.step) return null;
  return { ...made, param: pathParams[0].name, itemPath: o.path.slice(0, idx + pathParams[0].name.length + 3) };
}

/** The operation that would make the resource of an item operation, when only a missing principal keeps a case from using it. */
function lockedMaker(doc, ops, o, pathParams, principals = {}) {
  if (pathParams.length !== 1) return null;
  const idx = o.path.indexOf(`/{${pathParams[0].name}}`);
  const made = idx > 0 ? creatorAt(doc, ops, o.path.slice(0, idx), principals) : null;
  return (made && made.needsPrincipal) || null;
}

/**
 * The probes of one operation: [{ title, http, family?, group?, as?, cites?, lead?, trail? }]. A probe of a secured
 * operation says who sends it (`as`: 'nobody' | 'unclear' | 'second'; no `as`: the first principal, where one is
 * declared) and may carry the steps that come before and after its request.
 */
function probesForOperation(doc, o, ops, principals = {}) {
  const out = [];
  const add = (title, http, more) => out.push({ title, http, ...(more || {}) });
  const op = o.op;
  const params = new Map();
  for (const p of [...o.pathParams, ...(op.parameters || []).map(x => L.deref(doc, x))]) params.set(`${p.in}:${p.name}`, p);
  const all = [...params.values()];
  const pathParams = all.filter(p => p.in === 'path');
  const query = all.filter(p => p.in === 'query');
  const headers = all.filter(p => p.in === 'header');
  const media = (L.deref(doc, op.requestBody) || {}).content || {};
  const bodySchema = media['application/json'] && media['application/json'].schema ? flatten(doc, media['application/json'].schema) : null;
  const needsKey = o.method === 'POST' && op['x-idempotency'] !== 'exempt';
  const versioned = ['PUT', 'PATCH', 'DELETE'].includes(o.method);

  const sec = secured(doc, o);
  const first = sec ? principals.first || null : null;
  const second = first ? principals.second || null : null;
  // The headers that make a request somebody's: the ones the security schemes name and the ones a principal sends.
  // A probe takes them off, spoils one, or puts another principal's on; none is ever a sampled value.
  const own = new Set(sec ? [...credentialHeaders(doc, o).headers.keys(), ...Object.keys(principals.first || {}), ...Object.keys(principals.second || {})].map(lc) : []);
  const plain = h => Object.fromEntries(Object.entries(h || {}).filter(([k]) => !own.has(lc(k))));

  const creator = creatorFor(doc, ops, o, pathParams, principals);
  let missingPath = o.path;
  for (const p of pathParams) missingPath = missingPath.split(`{${p.name}}`).join(idFor(doc, p));
  missingPath = missingPath.replace(/\{[^}]+\}/g, 'probe-nonexistent');
  // Probes target a real resource when the contract shows how to create one; otherwise a nonexistent id.
  const basePath = creator ? o.path.split(`{${creator.param}}`).join('{{rid}}') : missingPath;
  const baseHeaders = first ? { ...first } : {};
  if (needsKey) baseHeaders['Idempotency-Key'] = '{{$uuid:key}}';
  for (const h of headers) {
    if (h.required && h.name.toLowerCase() !== 'idempotency-key' && !own.has(lc(h.name))) baseHeaders[h.name] = String(sample(doc, h.schema || {}));
  }
  if (versioned) baseHeaders['If-Match'] = '"v1"';
  const baseQuery = {};
  for (const q of query) if (q.required) baseQuery[q.name] = sample(doc, q.schema || {});
  const base = bodySchema ? sample(doc, bodySchema) : undefined;
  const req = over => {
    const r = { method: o.method, path: basePath };
    if (over.nonexistent) r.path = missingPath;
    const qs = over.query || baseQuery;
    if (Object.keys(qs).length) r.query = qs;
    const hs = over.headers || baseHeaders;
    if (Object.keys(hs).length) r.headers = hs;
    if (over.rawBody !== undefined) r.rawBody = over.rawBody;
    else if (over.body !== undefined) r.body = over.body;
    else if (base !== undefined && !over.noBody) r.body = base;
    if (over.path) r.path = over.path;
    return r;
  };
  if (pathParams.length && creator) add('baseline request on a nonexistent id: 404 (HTTP-9 step 8)', req({ nonexistent: true }));

  if (bodySchema) {
    add('valid baseline request', req({}));
    if (L.isPlainObject(base) && bodySchema.properties) {
      for (const k of bodySchema.required || []) {
        const b = { ...base };
        delete b[k];
        add(`missing required "${k}" (ERR-3)`, req({ body: b }));
      }
      for (const [k, raw] of Object.entries(bodySchema.properties)) {
        const ps = flatten(doc, raw);
        const t = typeOf(ps);
        const wrong = wrongTypeFor(t);
        if (wrong !== undefined) add(`wrong type for "${k}" (ERR-3)`, req({ body: { ...base, [k]: wrong } }));
        if (!nullable(ps)) add(`null for non-nullable "${k}" (ERR-3)`, req({ body: { ...base, [k]: null } }));
        if (t === 'string') {
          if (ps.maxLength !== undefined) {
            add(`"${k}" exactly maxLength ${ps.maxLength}`, req({ body: { ...base, [k]: 'x'.repeat(ps.maxLength) } }));
            add(`"${k}" maxLength+1`, req({ body: { ...base, [k]: 'x'.repeat(ps.maxLength + 1) } }));
            add(`"${k}" maxLength counted in astral code points (SER-9)`, req({ body: { ...base, [k]: '😀'.repeat(ps.maxLength) } }));
          }
          if (ps.minLength) add(`"${k}" minLength-1`, req({ body: { ...base, [k]: 'x'.repeat(ps.minLength - 1) } }));
          const n = [...ROUND_TRIP].length;
          if (!ps.format && !ps.pattern && !ps.enum && (ps.maxLength ?? n) >= n && (ps.minLength || 0) <= n) {
            add(`"${k}" with surrounding whitespace and non-ASCII round-trips unchanged (SER-9)`, req({ body: { ...base, [k]: ROUND_TRIP } }));
            if ((ps.maxLength ?? 99) >= [...NFD_SAMPLE.normalize('NFC')].length) add(`"${k}" in NFD form is normalized to NFC (SER-9)`, req({ body: { ...base, [k]: NFD_SAMPLE } }));
            if (ps.maxLength !== undefined) add(`"${k}" maxLength counted after NFC normalization (SER-9)`, req({ body: { ...base, [k]: 'e\u0301'.repeat(ps.maxLength) } }));
          }
          if (ps.format === 'uuid') add(`"${k}" malformed uuid (ERR-3 format)`, req({ body: { ...base, [k]: 'not-a-uuid' } }));
        }
        if (t === 'integer' || t === 'number') {
          if (ps.maximum !== undefined) add(`"${k}" = maximum+1`, req({ body: { ...base, [k]: ps.maximum + 1 } }));
          if (ps.minimum !== undefined) add(`"${k}" = minimum-1`, req({ body: { ...base, [k]: ps.minimum - 1 } }));
          if (t === 'integer') add(`"${k}" non-integer number`, req({ body: { ...base, [k]: 1.5 } }));
        }
        if (Array.isArray(ps.enum)) add(`"${k}" not in enum`, req({ body: { ...base, [k]: '__probe_invalid__' } }));
      }
      add('unknown extra property (SER-8)', req({ body: { ...base, probe_unknown_field: 1 } }));
      if ((bodySchema.required || []).length) {
        const b = { ...base, probe_unknown_field: 1 };
        delete b[bodySchema.required[0]];
        add('two violations at once: errors[] content and order (ERR-3)', req({ body: b }));
      }
    }
    add('empty body with JSON content type (HTTP-3)', req({ rawBody: '', headers: { ...baseHeaders, 'Content-Type': 'application/json' } }));
    add('malformed JSON (HTTP-9 step 5)', req({ rawBody: '{', headers: { ...baseHeaders, 'Content-Type': 'application/json' } }));
    add('non-JSON content type (HTTP-3)', req({ rawBody: 'probe', headers: { ...baseHeaders, 'Content-Type': 'text/plain' } }));
    add('malformed body AND wrong content type: precedence (HTTP-9)', req({ rawBody: '{', headers: { ...baseHeaders, 'Content-Type': 'text/plain' } }));
  } else if (['POST', 'PUT', 'PATCH'].includes(o.method)) {
    add('baseline request without body', req({ noBody: true }));
    add('stray body with non-JSON content type on a body-less operation (HTTP-3)', req({ rawBody: 'probe', headers: { ...baseHeaders, 'Content-Type': 'text/plain' } }));
  } else {
    add('baseline request', req({}));
  }

  if (needsKey) {
    const h = { ...baseHeaders };
    delete h['Idempotency-Key'];
    add('missing Idempotency-Key (IDEM-1)', req({ headers: h }));
    add('malformed Idempotency-Key (IDEM-1)', req({ headers: { ...baseHeaders, 'Idempotency-Key': 'not-a-uuid' } }));
    add('empty Idempotency-Key is treated as absent (HTTP-11)', req({ headers: { ...baseHeaders, 'Idempotency-Key': '' } }));
    if (bodySchema && (bodySchema.required || []).length) {
      const b = { ...(L.isPlainObject(base) ? base : {}) };
      delete b[bodySchema.required[0]];
      add('missing Idempotency-Key AND invalid body: one errors[] (HTTP-9 step 6)', req({ headers: h, body: b }));
    }
  }
  if (versioned) {
    const h = { ...baseHeaders };
    delete h['If-Match'];
    add('missing If-Match on a nonexistent resource: 404 before 428 (HTTP-9)', req({ headers: h, nonexistent: true }));
    if (creator) add('missing If-Match on an existing resource: 428 (OCC-3)', req({ headers: h }));
    add('empty If-Match is treated as absent (HTTP-11)', req({ headers: { ...baseHeaders, 'If-Match': '' } }));
    add('weak If-Match tag (OCC-3)', req({ headers: { ...baseHeaders, 'If-Match': 'W/"v1"' } }));
    add('If-Match: * (OCC-3)', req({ headers: { ...baseHeaders, 'If-Match': '*' } }));
  }
  for (const q of query) {
    const qs = flatten(doc, q.schema || {});
    if (q.name === 'limit') {
      for (const v of [0, 1, 100, 101, 'abc']) add(`limit=${v} (PAGE-1)`, req({ query: { ...baseQuery, limit: v } }));
    } else if (q.name === 'cursor') {
      add('invalid cursor (PAGE-1)', req({ query: { ...baseQuery, cursor: INVALID_CURSOR } }));
    } else {
      const t = typeOf(qs);
      if (t === 'integer' || t === 'number') add(`query "${q.name}" not a number`, req({ query: { ...baseQuery, [q.name]: 'abc' } }));
      if (Array.isArray(qs.enum)) add(`query "${q.name}" not in enum`, req({ query: { ...baseQuery, [q.name]: '__probe_invalid__' } }));
      if (t === 'boolean') add(`query "${q.name}" not a boolean`, req({ query: { ...baseQuery, [q.name]: 'maybe' } }));
    }
    // SER-14: in a query a number is read by its form. The generator of profile cases makes one case of these.
    const kind = typeOf(qs);
    if ((kind === 'integer' || kind === 'number') && !qs.enum && !('const' in qs)) {
      const v = String(sample(doc, qs));
      const numbers = { group: 'numbers', cites: ['profile SER-14'] };
      // The forms start from the sample as plain digits write it; a sample they do not write (1e+21) has none.
      for (const [how, write, only] of /^-?[0-9]+(\.[0-9]+)?$/.test(v) ? NUMBER_FORMS : []) {
        if (only && only !== kind) continue;
        add(`query "${q.name}" written "${write(v)}", ${how}: not ${kind === 'integer' ? 'an integer' : 'a number'} (SER-14)`, req({ query: { ...baseQuery, [q.name]: write(v) } }), numbers);
      }
      if (qs.maximum < 1e20) add(`query "${q.name}" written with 21 digits: above its maximum, however many digits there are (SER-14)`, req({ query: { ...baseQuery, [q.name]: `1${'0'.repeat(20)}` } }), numbers);
      if (/^[0-9]+$/.test(v)) add(`query "${q.name}" written "0${v}", with a leading zero: the same number (SER-14)`, req({ query: { ...baseQuery, [q.name]: `0${v}` } }), numbers);
    }
  }
  add('unknown query parameter (SER-8)', req({ query: { ...baseQuery, probe_unknown: '1' } }));
  if (pathParams.length) {
    let bad = o.path;
    for (const p of pathParams) bad = bad.split(`{${p.name}}`).join('not-a-valid-id');
    add('malformed path id: 404 (HTTP-9 step 8)', req({ path: bad }));
  }
  if (!sec) return out;

  const anonymous = over => req({ ...over, headers: plain(over.headers || baseHeaders) });
  const bySecond = over => req({ ...over, headers: { ...second, ...plain(over.headers || baseHeaders) } });
  // A request that is to be refused before anything is looked up needs no resource: on an item it names nothing.
  const where = pathParams.length ? { nonexistent: true } : {};
  const unknown = { ...baseQuery, probe_unknown: '1' };

  // 1. Without credentials: 401, whatever else is wrong with the request (HTTP-9 step 2).
  const nobody = cites => ({ family: FAMILIES[0], as: 'nobody', cites });
  add(pathParams.length ? 'no credentials, on an id that names nothing: authentication comes before the lookup (HTTP-9 steps 2 to 8)' : 'no credentials: 401 (HTTP-9 step 2)', anonymous(where), nobody(pathParams.length ? ['profile HTTP-9 steps 2-8'] : []));
  add('no credentials and an unknown query parameter: authentication comes before validation (HTTP-9 steps 2 to 6)', anonymous({ ...where, query: unknown }), nobody(['profile HTTP-9 steps 2-6']));
  if (bodySchema) add('no credentials and a content type the operation does not take: authentication comes before the content type (HTTP-9 steps 2 to 4)', anonymous({ ...where, rawBody: 'not json', headers: { ...baseHeaders, 'Content-Type': 'text/plain' } }), nobody(['profile HTTP-9 steps 2-4']));
  if (creator) add('no credentials, on a resource that exists: 401, as on an id that names nothing (HTTP-9 steps 2 to 8)', anonymous({}), nobody(['profile HTTP-9 steps 2-8']));

  // 2. Credentials spoiled in one respect, in each header the security schemes of the operation name.
  if (first) {
    const { named, headers: mine } = spoilable(doc, o, first);
    for (const name of mine) {
      const template = first[name];
      for (const v of credentialVariants(name, template, [...named.get(lc(name))])) {
        add(v.title, req({ ...where, headers: { ...baseHeaders, [name]: v.value } }), { family: FAMILIES[1], as: v.as, cites: v.cites || [] });
      }
    }
  }

  // 3. The second principal, on what the first one made. What it may see or do there is not in the profile:
  //    SPEC says 404, 403 or the resource, so these stay probes. Only the order of the checks is the profile's.
  if (second) {
    const other = more => ({ family: FAMILIES[2], as: 'second', ...(more || {}) });
    if (creator && creator.locked) {
      const reader = ops.find(x => x.method === 'GET' && x.path === creator.itemPath);
      const mutates = !['GET', 'HEAD', 'OPTIONS'].includes(o.method);
      const read = mutates && reader ? { method: 'GET', path: creator.itemPath.split(`{${creator.param}}`).join('{{rid}}') } : null;
      if (read && secured(doc, reader)) read.headers = { ...principals.first };
      add(mutates
        ? `as a second principal, on a resource the first one made${read ? ', and what the first one reads afterwards' : ''}: what it may do there is for SPEC to say (HTTP-9 steps 8 and 9)`
        : 'as a second principal, on a resource the first one made: what it may see there is for SPEC to say (HTTP-9 steps 8 and 9)',
      bySecond({}), other(read ? { trail: [{ note: 'the first principal reads the resource afterwards', http: read }] } : {}));
      if (versioned) {
        const h = { ...baseHeaders };
        delete h['If-Match'];
        add('as a second principal without If-Match, on a resource the first one made: the lookup and the authorization come before the precondition (HTTP-9 steps 8 to 10)', bySecond({ headers: h }), other());
      }
      add('as a second principal with an unknown query parameter, on a resource the first one made: validation comes before the lookup and the authorization (HTTP-9 steps 6 to 9)', bySecond({ query: unknown }), other({ cites: ['profile HTTP-9 steps 6-9'] }));
    }
    if (!pathParams.length) {
      const made = creatorAt(doc, ops, o.path, principals);
      if (o.method === 'GET' && made && made.step && made.locked) {
        add('as a second principal, after the first one made a resource: whether the list shows it is for SPEC to say', bySecond({}), other({ lead: [made.step] }));
      }
      if (o.method === 'POST' && needsKey && (!bodySchema || confident(doc, bodySchema))) {
        const mine = { note: 'the first principal sends the request', http: req({}) };
        if (made && made.step && made.create === o) mine.capture = { rid: 'body.id' };
        add('as a second principal, with the Idempotency-Key the first one used: a key belongs to its principal (IDEM-2)', bySecond({}), other({ lead: [mine] }));
      }
    }
  }
  return out;
}

/**
 * What the credentials of a contract keep the probes from asking, one line each (`oracle.cjs gen-probes` prints
 * them): a secured operation and no principal, a credential that travels in no header, no second principal.
 */
function credentialNotes(doc, ops, principals = {}) {
  const locked = ops.filter(o => secured(doc, o));
  const name = o => o.operationId || `${o.method} ${o.path}`;
  const some = list => `${list.slice(0, 4).map(name).join(', ')}${list.length > 4 ? ', …' : ''}`;
  if (!locked.length) return principals.first ? ['oracle.config.json#principals is set and no operation of the contract has `security`: no request carries a credential'] : [];
  if (!principals.first) return [`${locked.length} operation(s) need credentials (${some(locked)}) and oracle.config.json#principals.first is not set: their probes are sent without any, so each one asks only whether authentication comes first (HTTP-9 step 2)`];
  const notes = [];
  const sent = Object.keys(principals.first).map(lc);
  const unnamed = locked.filter(o => !sent.some(h => credentialHeaders(doc, o).headers.has(h)));
  if (unnamed.length) {
    const wanted = [...new Set(unnamed.flatMap(o => [...credentialHeaders(doc, o).headers.keys()]))];
    notes.push(`no probe with malformed credentials for ${some(unnamed)}: ${wanted.length ? `the security schemes there name the header(s) ${wanted.join(', ')}, and principals.first sets none of them` : 'the security schemes there put no credential in a header (an apiKey in the query, mutual TLS), and a principal is a set of headers'}`);
  }
  const spared = locked.filter(o => spoilable(doc, o, principals.first).spared.length);
  if (spared.length) notes.push(`no probe spoils ${[...new Set(spared.flatMap(o => spoilable(doc, o, principals.first).spared))].join(', ')} for ${some(spared)}: the contract takes one credential or another there and principals.first sends both, so a request with one of them spoiled is still somebody's`);
  if (!principals.second) notes.push('oracle.config.json#principals.second is not set: no probe is sent as a second principal, so nothing here compares what one principal may see or do with what another made (a system with one principal has no such question)');
  return notes;
}

/**
 * Generate the probe case file for every operation, deterministically ordered. `principals`: { first, second }
 * as principalsOf() gives them; without them a secured operation is probed without credentials.
 */
function generateProbes(doc, ops, principals = {}) {
  const sorted = [...ops].sort((a, b) => (a.path === b.path ? METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method) : a.path < b.path ? -1 : 1));
  const items = [];
  for (const o of sorted) {
    const creator = creatorFor(doc, ops, o, [...o.pathParams, ...((o.op.parameters || []).map(x => L.deref(doc, x)))].filter(p => p.in === 'path'), principals);
    for (const p of probesForOperation(doc, o, ops, principals)) {
      const usesRid = JSON.stringify(p.http).includes('{{rid}}');
      const steps = [...(p.lead || (usesRid && creator ? [creator.step] : [])), { http: p.http }, ...(p.trail || [])];
      items.push({ op: o.operationId || `${o.method} ${o.path}`, title: p.title, family: p.family, steps });
    }
  }
  // Per path: trailing slash (HTTP-4) and one undeclared method (HTTP-5).
  const byPath = new Map();
  for (const o of sorted) {
    if (!byPath.has(o.path)) byPath.set(o.path, []);
    byPath.get(o.path).push(o.method);
  }
  for (const [p, methods] of byPath) {
    const concrete = p.replace(/\{[^}]+\}/g, NONEXISTENT_UUID);
    if (methods.includes('GET')) items.push({ op: p, title: 'trailing slash variant: 404 (HTTP-4)', steps: [{ http: { method: 'GET', path: `${concrete}/` } }] });
    const undeclared = ['PUT', 'DELETE', 'PATCH', 'POST', 'GET'].find(m => !methods.includes(m));
    if (undeclared) items.push({ op: p, title: `undeclared method ${undeclared}: 405 + Allow (HTTP-5)`, steps: [{ http: { method: undeclared, path: concrete } }] });
  }
  return items.map((it, i) => ({
    id: `GEN-${String(i + 1).padStart(3, '0')}`,
    title: `${it.op}: ${it.title}`,
    probe: true,
    tags: ['generated', it.op, ...(it.family ? [it.family] : [])],
    steps: it.steps,
  }));
}

module.exports = {
  generateProbes, probesForOperation, creatorFor, creatorAt, lockedMaker, secured, credentialHeaders, credentialVariants, credentialNotes, spoilable, principalsOf,
  sample, flatten, typeOf, nullable, confident,
  FIXED, NONEXISTENT_UUID, ROUND_TRIP, NFD_SAMPLE, NUMBER_FORMS, METHOD_ORDER, INVALID_CURSOR, NO_CREDENTIAL, FAMILIES,
};
