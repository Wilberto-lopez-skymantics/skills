#!/usr/bin/env node
'use strict';
/**
 * A reference build of the notes-service example (specs/.sdd/_config/examples/notes-service).
 *
 * It is here to test the grader. The example's oracle must pass on it, fail on each of its broken variants,
 * and find nothing that tells two instances of it apart (tests/oracle-reference.test.cjs).
 * It is a stand-in for grading, not a certified build: SPEC §6 names PostgreSQL and this build keeps its notes
 * in memory. The oracle sees only what SPEC §9 declares observable (status, contractual headers, JSON bodies),
 * and CI has no database.
 *
 *   node notes-service.cjs [--port N] [--control-port N] [--variant NAME] [--dialect alt]
 *   node notes-service.cjs --reset URL      the oracle's reset hook: empty one running instance
 *   node notes-service.cjs --variants       the broken variants, as JSON
 *
 * Environment (SPEC §12): PORT, SDD_MUTATION_DELAY_MS, SDD_TIMESTAMP_GRANULARITY_MS.
 * On start it prints one line of JSON: {"url": "<the service>", "reset": "<URL for --reset>"}.
 *
 * `--dialect alt` changes only what the spec leaves free: the key order of JSON objects, the charset parameter,
 * the wording of `detail`, the form of a cursor, and headers outside the contract.
 */

const http = require('http');
const crypto = require('crypto');

/** One deliberate defect each: a build that gets exactly this wrong, and the rule it breaks. */
const VARIANTS = {
  // representation
  'no-nfc': 'strings are validated, stored and returned as sent, without NFC normalization (SER-9)',
  'utf16-length': 'length limits count UTF-16 code units, not code points (SER-9)',
  'max-length-exclusive': 'a value of exactly the maximum length is refused (openapi maxLength)',
  'trim-title': 'surrounding whitespace is trimmed from title (SER-9)',
  'blank-title-rejected': 'a title of whitespace only is refused (SER-9: no trimming)',
  'body-null': 'an omitted body is stored and returned as null (SPEC §5.1)',
  'extra-field': 'a note carries a field the contract does not declare (openapi Note)',
  // validation and evaluation order
  'first-violation-only': 'a validation error lists only the first violation (HTTP-9 step 6)',
  'violations-unsorted': 'errors[] is in the order the checks ran, not sorted (ERR-3)',
  'unknown-query-ignored': 'unknown query parameters are ignored (SER-8)',
  'unknown-property-ignored': 'unknown properties of a request body are ignored (SER-8)',
  'non-object-body-crash': 'a body that is not a JSON object is an unhandled fault, not a type violation (ERR-3)',
  'enum-case-insensitive': 'the status filter accepts its values in any letter case (SER-10)',
  'parse-before-media-type': 'a malformed body answers 400 before the content type is checked (HTTP-9 steps 4, 5)',
  'lookup-before-validation': 'an unknown note answers 404 before the request is validated (HTTP-9 steps 6, 8)',
  'precondition-before-lookup': 'If-Match is checked before the note is looked up (HTTP-9 steps 8, 10)',
  'state-before-precondition': 'the state of a note is checked before If-Match (HTTP-9 steps 10 to 12)',
  'empty-header-present': 'a header sent with an empty value counts as present (HTTP-11)',
  'trailing-slash': 'a trailing slash is accepted (HTTP-4)',
  'method-404': 'an undeclared method on a known path answers 404 (HTTP-5)',
  'allow-unsorted': 'Allow lists the methods in the order of the contract file (HTTP-5)',
  'problem-as-json': 'errors are sent as application/json (HTTP-3)',
  'wrong-title': 'a problem carries its own title text, not the one in errors.json (ERR-1)',
  'instance-with-query': 'the instance of a problem includes the query string (ERR-1)',
  // idempotency
  'key-optional-on-publish': 'publishNote runs without an Idempotency-Key (IDEM-1)',
  'uppercase-key-accepted': 'an Idempotency-Key in upper case is accepted (IDEM-1)',
  'replay-runs-again': 'a replayed request runs again: a replayed create makes a second note (IDEM-6, V4)',
  'replay-unmarked': 'a replay does not carry Idempotent-Replay (IDEM-6)',
  'errors-not-stored': 'an error answer to a keyed request is not stored, so its replay runs again (IDEM-6)',
  'mismatch-ignored': 'a key reused with another body replays the first response (IDEM-4)',
  'key-per-path': 'a key is remembered per path: reused on another operation, it is new (IDEM-2, IDEM-4)',
  'fingerprint-after-defaults': 'the fingerprint is taken after defaults are filled in: a body that spells out a default is the same request (IDEM-3)',
  'fingerprint-after-normalization': 'the fingerprint is taken after strings are normalized: a body sent decomposed and the same body sent composed are the same request (IDEM-3)',
  'in-flight-waits': 'a request whose key is in flight waits for the first one and replays it (IDEM-5)',
  'in-flight-before-mismatch': 'a key in flight answers 409 also when the second request differs (IDEM-4)',
  'no-retry-after': 'the in-flight answer carries no Retry-After (IDEM-5)',
  // optimistic concurrency and headers
  'last-write-wins': 'a stale If-Match is accepted (OCC-3, OCC-4)',
  'weak-etag-accepted': 'a weak If-Match is accepted when its version is current (OCC-3)',
  'wildcard-etag-accepted': 'If-Match: * is accepted (OCC-3)',
  'unquoted-etag-accepted': 'an unquoted If-Match is accepted when its version is current (OCC-3)',
  'etag-list-accepted': 'a list of tags in If-Match is accepted when it holds the current one (OCC-3)',
  'publish-ignores-if-match': 'publishNote ignores If-Match (OCC-3)',
  'no-etag': 'single-note responses carry no ETag (OCC-2)',
  'etag-on-list': 'the collection response carries an ETag (HTTP-10)',
  'no-location': 'createNote answers without Location (HTTP-1)',
  'absolute-location': 'Location is an absolute URL, not the path of the note (HTTP-1)',
  'location-on-update': 'updateNote and publishNote answer with a Location header, which belongs to 201 (HTTP-10)',
  'allow-on-404': 'an unknown note answers 404 with an Allow header, which belongs to 405 (HTTP-10)',
  // lifecycle
  'publish-twice': 'publishing a published note answers 200 again (SPEC §5.2)',
  'publish-no-bump': 'publishNote leaves the version as it is (V1)',
  'stray-body-rejected': 'publishNote reads a request body although it declares none (HTTP-3)',
  'edit-published': 'a published note can still be edited (V2)',
  'empty-patch-no-bump': 'an empty patch leaves the version as it is (SPEC §5.2, OCC-1)',
  'patch-replaces': 'a patch replaces the note: a field it omits goes back to its default (HTTP-2)',
  'delete-200': 'deleteNote answers 200 with the deleted note (HTTP-1)',
  'delete-keeps': 'deleteNote answers 204 and keeps the note (SPEC §6)',
  'delete-published-refused': 'a published note cannot be deleted (SPEC §4, DEC003)',
  // pagination
  'no-tiebreak': 'listNotes sorts by created_at alone: notes created in the same instant keep their insertion order (PAGE-3)',
  'no-lookahead': 'has_more is true whenever a page is full, without looking for a next note (PAGE-2)',
  'cursor-inclusive': 'the page after a cursor starts with the note the cursor points at (PAGE-4)',
  'cursor-bound-to-filter': 'a cursor is refused when the filter differs from the one it was made with (PAGE-2)',
  'cursor-not-checked': 'an invalid cursor starts from the first page (PAGE-1)',
  'clamp-limit': 'an out-of-range limit is clamped, not refused (PAGE-1)',
  'default-limit-10': 'a page holds 10 notes when no limit is given (PAGE-1)',
  'filter-ignored': 'the status filter is ignored (PAGE-5)',
  // the form of a number in the query (SER-14)
  'limit-by-value': 'limit is read by its value, with the number parser of the language: 20.0, 20e0, 0x20 and a signed or padded 20 are numbers, and an empty value is 0 (SER-14)',
  'limit-any-digits': 'limit is read with a parser that takes a sign, spaces around the number, underscores between its digits and the digits of another script (SER-14)',
  'empty-limit-absent': 'a limit sent empty counts as not sent (SER-14)',
  'long-limit-not-a-number': 'a limit with more digits than an integer type holds is not a number, instead of above the maximum (SER-14)',
  'limit-octal': 'a limit written with a leading zero is read as octal: 08 is refused (SER-14)',
  'limit-no-leading-zero': 'a limit written with a leading zero is refused, as a JSON number would be (SER-14)',
  // the form of a number in a response (SER-15)
  'version-as-float': 'the version of a note is written as a float: 1.0, where an integer is written in plain digits (SER-15)',
};

/**
 * The same for the build with a number in its request body (`rank: true`; tests/reference/ranked-notes.cjs has
 * the contract that goes with it). The example sends no number in a body, so none of its cases can notice these.
 * The last one is about the answer: what the build read as the integer, it writes back as the float it kept.
 */
const RANKED_VARIANTS = {
  'integer-as-written': 'an integer written with a fraction or an exponent is refused: 1.0 and 1e0 are not the integer 1 (SER-14)',
  'fraction-dropped': 'a number with a fraction is taken for the integer below it: 1.5 is 1 (SER-14)',
  'fingerprint-as-written': 'the fingerprint holds a number as it was written: 1 after 1.0 under one key is another request (IDEM-3, SER-14)',
  'long-integer-not-a-number': 'an integer with more digits than an integer type holds is a type violation, instead of above the maximum (SER-14)',
  'float-kept': 'a rank sent as 1.0 or 1e0 is kept as the float the parser gave, and written back 1.0 (SER-15)',
};

const TYPE_BASE = 'https://errors.notes.example/';
/** errors.json: code → [status, title, retryable]. */
const ERRORS = {
  MALFORMED_REQUEST: [400, 'Malformed request', false],
  NOT_FOUND: [404, 'Not found', false],
  METHOD_NOT_ALLOWED: [405, 'Method not allowed', false],
  INVALID_STATE_TRANSITION: [409, 'Invalid state transition', false],
  IDEMPOTENCY_IN_FLIGHT: [409, 'Request with this idempotency key is in progress', true],
  NOTE_NOT_EDITABLE: [409, 'Note is not editable', false],
  PRECONDITION_FAILED: [412, 'Precondition failed', false],
  UNSUPPORTED_MEDIA_TYPE: [415, 'Unsupported media type', false],
  VALIDATION_ERROR: [422, 'Validation failed', false],
  IDEMPOTENCY_KEY_MISMATCH: [422, 'Idempotency key reused with a different request', false],
  PRECONDITION_REQUIRED: [428, 'Precondition required', false],
  INTERNAL_ERROR: [500, 'Internal error', false],
};

/** openapi.yaml: path → method → operationId, in the order of the file. */
const ROUTES = [
  { path: /^\/healthz$/, ops: { GET: 'getHealth' } },
  { path: /^\/notes$/, ops: { GET: 'listNotes', POST: 'createNote' } },
  { path: /^\/notes\/([^/]+)$/, ops: { GET: 'getNote', PATCH: 'updateNote', DELETE: 'deleteNote' } },
  { path: /^\/notes\/([^/]+)\/publish$/, ops: { POST: 'publishNote' } },
];
const HAS_BODY = new Set(['createNote', 'updateNote']);
const NEEDS_KEY = new Set(['createNote', 'publishNote']);
const MUTATES = new Set(['createNote', 'updateNote', 'deleteNote', 'publishNote']);
const QUERY = { listNotes: ['limit', 'cursor', 'status'] };
const FIELDS = { title: { min: 1, max: 100 }, body: { min: 0, max: 10000 } };
const RANK = { min: 1, max: 5 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sleep = ms => new Promise(done => setTimeout(done, ms));
/** Code-point order (SER-11). */
const compare = (a, b) => {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].codePointAt(0) - y[i].codePointAt(0);
  return x.length - y.length;
};
/** Canonical JSON: keys sorted, no insignificant whitespace (IDEM-3). */
const canonical = v => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : isObject(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
    : JSON.stringify(v));
const reversed = v => (Array.isArray(v) ? v.map(reversed) : isObject(v) ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) : v);
/**
 * An integer as a parser reads it that takes a sign, spaces around the number, underscores between its digits and
 * the digits of another script (the Arabic-Indic ones stand for them all); null where that parser refuses the text.
 */
const anyDigits = text => {
  const t = text.trim().replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660));
  return /^[+-]?[0-9]+(_[0-9]+)*$/.test(t) ? Number(t.replace(/_/g, '')) : null;
};

/** UUIDv7, monotonic within the process: ids made later compare greater, also within one millisecond (SER-3). */
let lastMs = 0;
let counter = 0;
function uuidv7() {
  const now = Date.now();
  if (now > lastMs) { lastMs = now; counter = 0; } else if (++counter > 0xfff) { lastMs++; counter = 0; }
  const b = crypto.randomBytes(16);
  b.writeUIntBE(lastMs, 0, 6);
  b[6] = 0x70 | (counter >>> 8);
  b[7] = counter & 0xff;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * `resetKeepsKeys` is not a defect of the build: it stands for a reset hook that forgets one table, so that the
 * grader's own check of the reset (oracle.cjs repeat) has something to find.
 * `notes`: id → note, in creation order. `keys`: Idempotency-Key → { fingerprint, done: the stored answer, or null
 * while in flight, settled: Promise }. A caller that puts several services behind one address hands them in
 * (secured-notes.cjs: one service for each principal).
 * `rank`: a note has one more member, an integer from 1 to 5 that a create must send and a patch may send. It is
 * not in the example: it gives the grader a number in a request body to send in other forms (ranked-notes.cjs).
 */
function createService({ variant = null, dialect = 'plain', delayMs = 0, granularityMs = 0, resetKeepsKeys = false, rank = false, notes = new Map(), keys = new Map() } = {}) {
  if (variant && !VARIANTS[variant] && !(rank && RANKED_VARIANTS[variant])) throw new Error(`unknown variant "${variant}" (--variants lists them)`);
  const wrong = name => variant === name;
  const alt = dialect === 'alt';

  const JSON_TYPE = alt ? 'application/json; charset=utf-8' : 'application/json';
  const PROBLEM_TYPE = wrong('problem-as-json') ? JSON_TYPE : alt ? 'application/problem+json; charset=utf-8' : 'application/problem+json';
  const json = (status, body, headers = {}) => ({ status, headers: { 'Content-Type': JSON_TYPE, ...headers }, body });
  const problem = (code, instance, detail, { headers = {}, errors = [] } = {}) => {
    const [status, title, retryable] = ERRORS[code];
    return {
      status,
      headers: { 'Content-Type': PROBLEM_TYPE, ...headers },
      body: { type: TYPE_BASE + code, title: wrong('wrong-title') ? `${title}.` : title, status, detail: alt ? `[${code}] ${detail}` : detail, instance, code, retryable, errors },
    };
  };

  /** Server time, truncated as ENV-6 asks. */
  const clock = () => { const ms = Date.now(); return granularityMs > 0 ? Math.floor(ms / granularityMs) * granularityMs : ms; };
  const etag = note => `"v${note.version}"`;
  const tagged = note => (wrong('no-etag') ? {} : { ETag: etag(note) });
  const view = note => ({
    id: note.id,
    title: note.title,
    body: note.body,
    ...(rank ? { rank: note.rank } : {}),
    status: note.status,
    version: note.version,
    created_at: new Date(note.createdMs).toISOString(),
    updated_at: new Date(note.updatedMs).toISOString(),
    ...(wrong('extra-field') ? { deleted_at: null } : {}),
  });
  const nfc = v => (wrong('no-nfc') ? v : v.normalize('NFC'));
  const lengthOf = v => (wrong('utf16-length') ? v.length : Array.from(v).length);

  // A cursor holds only a position: the sort key of the last note returned (PAGE-2).
  const encodeCursor = (note, status) => {
    if (alt) return `${note.createdMs.toString(36)}.${note.id}`;
    return Buffer.from(JSON.stringify([note.createdMs, note.id, ...(wrong('cursor-bound-to-filter') ? [status] : [])])).toString('base64url');
  };
  const decodeCursor = value => {
    try {
      const [ms, id, filter] = alt ? [parseInt(value.split('.')[0], 36), value.split('.')[1]] : JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
      return Number.isSafeInteger(ms) && typeof id === 'string' && UUID.test(id) ? { ms, id, filter } : null;
    } catch { return null; }
  };

  async function handle(req, raw) {
    const cut = req.url.indexOf('?');
    const path = cut < 0 ? req.url : req.url.slice(0, cut);
    const query = new URLSearchParams(cut < 0 ? '' : req.url.slice(cut + 1));
    const fail = (code, detail, extra) => problem(code, wrong('instance-with-query') ? req.url : path, detail, extra);
    // HTTP-11: values are trimmed, and a header present with an empty value is an absent header.
    const header = name => {
      if (req.headers[name] === undefined) return undefined;
      const value = String(req.headers[name]).trim();
      return value === '' && !wrong('empty-header-present') ? undefined : value;
    };

    // HTTP-9 (1) route
    const routed = wrong('trailing-slash') && path.length > 1 ? path.replace(/\/$/, '') : path;
    const route = ROUTES.find(r => r.path.test(routed));
    if (!route) return fail('NOT_FOUND', 'No such path.');
    const op = route.ops[req.method];
    if (!op) {
      if (wrong('method-404')) return fail('NOT_FOUND', 'No such path.');
      const methods = Object.keys(route.ops);
      return fail('METHOD_NOT_ALLOWED', `${req.method} is not declared for this path.`, { headers: { Allow: (wrong('allow-unsorted') ? methods : methods.sort()).join(', ') } });
    }
    const id = (route.path.exec(routed) || [])[1];
    const missing = () => fail('NOT_FOUND', 'No such note.', wrong('allow-on-404') ? { headers: { Allow: 'DELETE, GET, PATCH' } } : undefined);
    if (wrong('lookup-before-validation') && id !== undefined && !notes.has(id)) return missing();

    // (4) content type, (5) body parse: only where the operation declares a request body (HTTP-3)
    const reads = HAS_BODY.has(op) || (op === 'publishNote' && wrong('stray-body-rejected') && raw !== '');
    let body;
    if (reads) {
      const parse = () => { if (raw === '') throw new Error('empty'); return JSON.parse(raw); };
      const isJson = /^application\/json\s*(;|$)/i.test(header('content-type') || '');
      if (wrong('parse-before-media-type')) {
        try { body = parse(); } catch { return fail('MALFORMED_REQUEST', 'The body is not JSON.'); }
        if (!isJson) return fail('UNSUPPORTED_MEDIA_TYPE', 'The body must be application/json.');
      } else {
        if (!isJson) return fail('UNSUPPORTED_MEDIA_TYPE', 'The body must be application/json.');
        try { body = parse(); } catch { return fail('MALFORMED_REQUEST', 'The body is not JSON.'); }
      }
    }

    // (6) schema validation of query, headers and body: every violation, in one answer
    const violations = [];
    const violate = (where, pointer, issue) => violations.push({ in: where, pointer, issue });
    const fields = {};
    let written = '';
    if (HAS_BODY.has(op)) {
      if (!isObject(body)) {
        if (wrong('non-object-body-crash')) throw new Error('the body is not an object');
        violate('body', '', 'type');
      } else {
        for (const name of Object.keys(FIELDS)) {
          if (!Object.prototype.hasOwnProperty.call(body, name)) {
            if (op === 'createNote' && name === 'title') violate('body', '/title', 'required');
          } else if (typeof body[name] !== 'string') violate('body', `/${name}`, 'type');
          else {
            // SER-9: normalize, then validate, store and return the normalized value; lengths in code points
            let value = nfc(body[name]);
            if (name === 'title' && wrong('trim-title')) value = value.trim();
            const length = name === 'title' && wrong('blank-title-rejected') ? lengthOf(value.trim()) : lengthOf(value);
            if (length < FIELDS[name].min) violate('body', `/${name}`, 'minLength');
            else if (length > FIELDS[name].max - (wrong('max-length-exclusive') ? 1 : 0)) violate('body', `/${name}`, 'maxLength');
            else fields[name] = value;
          }
        }
        if (rank) {
          // SER-14: a number counts by its value, however it was written. How it was written is what only a wrong build reads.
          written = (/"rank"\s*:\s*([^\s,}]+)/.exec(raw) || [])[1] || '';
          const value = body.rank;
          if (!Object.prototype.hasOwnProperty.call(body, 'rank')) {
            if (op === 'createNote') violate('body', '/rank', 'required');
          } else if (typeof value !== 'number'
            || !(Number.isInteger(value) || wrong('fraction-dropped'))
            || (wrong('integer-as-written') && !/^-?[0-9]+$/.test(written))
            || (wrong('long-integer-not-a-number') && !Number.isSafeInteger(Math.trunc(value)))) violate('body', '/rank', 'type');
          else if (Math.trunc(value) < RANK.min) violate('body', '/rank', 'minimum');
          else if (Math.trunc(value) > RANK.max) violate('body', '/rank', 'maximum');
          // `float-kept`: the value is the same number; what it is written back as is said where the body is sent.
          else fields.rank = wrong('float-kept') && /[.eE]/.test(written) ? `@float:${Math.trunc(value)}@` : Math.trunc(value);
        }
        if (!wrong('unknown-property-ignored')) {
          for (const name of Object.keys(body)) if (!FIELDS[name] && !(rank && name === 'rank')) violate('body', `/${name.replace(/~/g, '~0').replace(/\//g, '~1')}`, 'additionalProperties');
        }
      }
    }
    // IDEM-1: a lowercase UUID, required on every POST
    const key = header('idempotency-key');
    const keyed = NEEDS_KEY.has(op) && !(key === undefined && op === 'publishNote' && wrong('key-optional-on-publish'));
    if (keyed) {
      if (key === undefined) violate('header', 'idempotency-key', 'required');
      else if (!UUID.test(wrong('uppercase-key-accepted') ? key.toLowerCase() : key)) violate('header', 'idempotency-key', 'format');
    }
    let limit = wrong('default-limit-10') ? 10 : 20;
    let after = null;
    let status = null;
    if (!wrong('unknown-query-ignored')) {
      for (const name of new Set(query.keys())) if (!(QUERY[op] || []).includes(name)) violate('query', name, 'additionalProperties');
    }
    if (op === 'listNotes') {
      if (query.has('limit') && !(wrong('empty-limit-absent') && query.get('limit') === '')) {
        const text = query.get('limit');
        // SER-14: an optional minus sign and ASCII digits, read by form; the range is held on the value, however many digits
        const read = wrong('limit-by-value') ? (Number.isInteger(Number(text)) ? Number(text) : null)
          : wrong('limit-any-digits') ? anyDigits(text)
            : wrong('limit-octal') && /^-?0[0-9]+$/.test(text) ? (/^-?0[0-7]+$/.test(text) ? parseInt(text, 8) : null)
              : wrong('limit-no-leading-zero') && /^-?0[0-9]/.test(text) ? null
                : /^-?[0-9]+$/.test(text) && !(wrong('long-limit-not-a-number') && text.length > 18) ? Number(text) : null;
        if (read === null) violate('query', 'limit', 'type');
        else if (wrong('clamp-limit')) limit = Math.min(100, Math.max(1, read));
        else if (read < 1) violate('query', 'limit', 'minimum');
        else if (read > 100) violate('query', 'limit', 'maximum');
        else limit = read;
      }
      if (query.has('status')) {
        status = wrong('enum-case-insensitive') ? query.get('status').toLowerCase() : query.get('status');
        if (!['draft', 'published'].includes(status)) violate('query', 'status', 'enum');
      }
      if (query.has('cursor')) {
        after = decodeCursor(query.get('cursor'));
        if (after && wrong('cursor-bound-to-filter') && after.filter !== status) after = null;
        if (!after && !wrong('cursor-not-checked')) violate('query', 'cursor', 'format');
      }
    }
    if (violations.length) {
      // ERR-3: sorted by `in`, then `pointer`, then `issue`, in code-point order
      if (!wrong('violations-unsorted')) violations.sort((a, b) => compare(a.in, b.in) || compare(a.pointer, b.pointer) || compare(a.issue, b.issue));
      return fail('VALIDATION_ERROR', `${violations.length} violation(s).`, { errors: wrong('first-violation-only') ? violations.slice(0, 1) : violations });
    }

    // (7) idempotency: mismatch, in flight, replay (IDEM-3 to IDEM-6). A request refused before this step reserves nothing.
    let record = null;
    if (keyed) {
      // IDEM-3: method, path and the canonical JSON of the body as sent: its strings as they came, no default filled in
      const sent = op !== 'createNote' ? body
        : wrong('fingerprint-after-defaults') ? { body: '', ...body }
        : wrong('fingerprint-after-normalization') ? { ...body, ...fields }
        : body;
      const fingerprint = `${req.method} ${path} ${HAS_BODY.has(op) ? canonical(sent) : ''}${wrong('fingerprint-as-written') ? ` ${written}` : ''}`;
      const slot = wrong('key-per-path') ? `${path} ${key}` : key;
      const seen = keys.get(slot);
      if (seen) {
        const differs = seen.fingerprint !== fingerprint;
        const inFlight = () => fail('IDEMPOTENCY_IN_FLIGHT', 'The first request with this key is still running.', { headers: wrong('no-retry-after') ? {} : { 'Retry-After': '1' } });
        if (differs && !seen.done && wrong('in-flight-before-mismatch')) return inFlight();
        if (differs && !wrong('mismatch-ignored')) return fail('IDEMPOTENCY_KEY_MISMATCH', 'This key was used with another request.');
        if (!seen.done && wrong('in-flight-waits')) await seen.settled;
        if (!seen.done) return inFlight();
        if (!wrong('replay-runs-again')) return { ...seen.done, headers: { ...seen.done.headers, ...(wrong('replay-unmarked') ? {} : { 'Idempotent-Replay': 'true' }) } };
      } else {
        record = { fingerprint, done: null };
        record.settled = new Promise(done => { record.settle = done; });
        keys.set(slot, record);
        record.release = () => keys.delete(slot);
      }
    }

    // ENV-5: a mutating request that passed steps 1 to 7 waits, then runs steps 8 to 12 and its write as one step
    if (MUTATES.has(op) && delayMs > 0) await sleep(delayMs);
    const answer = act();
    if (record) {
      // IDEM-6: every answer below 500 is stored; a 5xx releases the key
      if (answer.status < (wrong('errors-not-stored') ? 400 : 500)) record.done = answer; else record.release();
      record.settle();
    }
    return answer;

    function act() {
      if (op === 'getHealth') return json(200, { status: 'ok' });
      if (op === 'listNotes') {
        const matching = [...notes.values()].filter(n => status === null || wrong('filter-ignored') || n.status === status);
        // PAGE-3: created_at DESC, id DESC. Ids are lowercase hex of one length, so string order is id order.
        matching.sort((a, b) => b.createdMs - a.createdMs || (wrong('no-tiebreak') ? 0 : a.id < b.id ? 1 : -1));
        // PAGE-4: the notes strictly after the cursor position
        const beyond = n => n.createdMs < after.ms || (n.createdMs === after.ms && (n.id < after.id || (wrong('cursor-inclusive') && n.id === after.id)));
        const rest = after ? matching.filter(beyond) : matching;
        const page = rest.slice(0, limit);
        const more = wrong('no-lookahead') ? page.length === limit : rest.length > limit;
        const pagination = { next_cursor: more && page.length ? encodeCursor(page[page.length - 1], status) : null, has_more: more };
        return json(200, { data: page.map(view), pagination }, wrong('etag-on-list') ? { ETag: '"list"' } : {});
      }
      if (op === 'createNote') {
        const now = clock();
        const note = { id: uuidv7(), title: fields.title, body: fields.body === undefined ? (wrong('body-null') ? null : '') : fields.body, ...(rank ? { rank: fields.rank } : {}), status: 'draft', version: 1, createdMs: now, updatedMs: now };
        notes.set(note.id, note);
        const location = `${wrong('absolute-location') ? `http://${req.headers.host}` : ''}/notes/${note.id}`;
        return json(201, view(note), { ...(wrong('no-location') ? {} : { Location: location }), ...tagged(note) });
      }

      // (8) lookup: an unknown id and a malformed id are the same 404
      const note = notes.get(id);
      const ifMatch = header('if-match');
      // (10) preconditions: required on PATCH and DELETE, optional on the publish action. Only the current strong
      // tag passes: a stale tag, `*`, a weak tag, an unquoted value and a list are all 412 (OCC-3).
      const precondition = () => {
        if (op === 'publishNote' && (ifMatch === undefined || wrong('publish-ignores-if-match'))) return null;
        if (ifMatch === undefined) return fail('PRECONDITION_REQUIRED', 'If-Match is required.');
        if (!note || ifMatch === etag(note) || wrong('last-write-wins')) return null;
        if (wrong('weak-etag-accepted') && ifMatch === `W/${etag(note)}`) return null;
        if (wrong('wildcard-etag-accepted') && ifMatch === '*') return null;
        if (wrong('unquoted-etag-accepted') && ifMatch === `v${note.version}`) return null;
        if (wrong('etag-list-accepted') && ifMatch.split(',').map(tag => tag.trim()).includes(etag(note))) return null;
        return fail('PRECONDITION_FAILED', 'If-Match is not the current version.');
      };
      // (11) state-machine guard of the publish action, (12) domain rule of the edit
      const state = () => {
        if (!note || note.status === 'draft') return null;
        if (op === 'publishNote') return wrong('publish-twice') ? json(200, view(note), tagged(note)) : fail('INVALID_STATE_TRANSITION', 'Only a draft can be published.');
        if (op === 'updateNote') return wrong('edit-published') ? null : fail('NOTE_NOT_EDITABLE', 'Only a draft can be edited.');
        return wrong('delete-published-refused') ? fail('NOTE_NOT_EDITABLE', 'Only a draft can be deleted.') : null;
      };
      if (wrong('precondition-before-lookup') && op !== 'getNote') { const refused = precondition(); if (refused) return refused; }
      if (!note) return missing();
      if (op === 'getNote') return json(200, view(note), tagged(note));
      const refused = wrong('state-before-precondition') ? state() || precondition() : precondition() || state();
      if (refused) return refused;

      if (op === 'deleteNote') {
        if (!wrong('delete-keeps')) notes.delete(id);
        return wrong('delete-200') ? json(200, view(note)) : { status: 204, headers: {}, body: undefined };
      }
      if (op === 'publishNote') {
        note.status = 'published';
        if (wrong('publish-no-bump')) return json(200, view(note), tagged(note));
      } else {
        // HTTP-2: JSON Merge Patch, so a member the patch omits keeps its value
        if (wrong('patch-replaces')) Object.assign(note, { body: '' }, fields);
        else Object.assign(note, fields);
        if (wrong('empty-patch-no-bump') && !Object.keys(fields).length) return json(200, view(note), tagged(note));
      }
      // OCC-1: every successful mutation adds exactly 1, also when no field changed
      note.version += 1;
      note.updatedMs = clock();
      return json(200, view(note), { ...tagged(note), ...(wrong('location-on-update') ? { Location: `/notes/${note.id}` } : {}) });
    }
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      handle(req, Buffer.concat(chunks).toString('utf8'))
        .catch(() => problem('INTERNAL_ERROR', req.url.split('?')[0], 'Unhandled fault.'))
        .then(answer => {
          const headers = { ...answer.headers, ...(alt ? { 'X-Request-Id': crypto.randomUUID(), 'Cache-Control': 'no-store' } : {}) };
          if (answer.body === undefined) { res.writeHead(answer.status, headers); res.end(); return; }
          let out = JSON.stringify(alt ? reversed(answer.body) : answer.body);
          // An integer as a build writes it that keeps it as a float. Done in the text: no value says how it is written.
          if (wrong('version-as-float')) out = out.replace(/"version":(\d+)/g, '"version":$1.0');
          if (wrong('float-kept')) out = out.replace(/"@float:(-?\d+)@"/g, '$1.0');
          res.writeHead(answer.status, { ...headers, 'Content-Length': Buffer.byteLength(out) });
          res.end(out);
        });
    });
  });
  return { server, reset: () => { notes.clear(); if (!resetKeepsKeys) keys.clear(); } };
}

/**
 * Start named instances in this process, each on a free port, plus one control port that empties them.
 * `instances`: { <name>: { variant, dialect, delayMs, granularityMs } }; `defaults` fills what an instance leaves out.
 * Returns { urls, resets, swap(name, options), close() }: the base URL and the reset URL of each instance, and
 * `swap`, which puts another build behind the same URL, as a new release of a service does.
 * `create`: what makes an instance, for a build that wraps this one (secured-notes.cjs).
 */
async function start(instances, { ports = {}, controlPort = 0, create = createService, ...defaults } = {}) {
  const listen = (server, port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server.address().port)); });
  const shut = server => new Promise(done => { server.close(done); if (server.closeAllConnections) server.closeAllConnections(); });
  const services = {};
  const urls = {};
  for (const [name, options] of Object.entries(instances)) {
    services[name] = create({ ...defaults, ...options });
    urls[name] = `http://127.0.0.1:${await listen(services[name].server, ports[name] || 0)}`;
  }
  const swap = async (name, options) => {
    await shut(services[name].server);
    services[name] = create({ ...defaults, ...options });
    await listen(services[name].server, Number(new URL(urls[name]).port));
  };
  const control = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.replace(/^\/reset\//, ''));
    const known = req.method === 'POST' && req.url.startsWith('/reset/') && Object.prototype.hasOwnProperty.call(services, name);
    if (known) services[name].reset();
    res.writeHead(known ? 204 : 404);
    res.end();
  });
  const base = `http://127.0.0.1:${await listen(control, controlPort)}`;
  const resets = Object.fromEntries(Object.keys(services).map(name => [name, `${base}/reset/${encodeURIComponent(name)}`]));
  const close = () => Promise.all([control, ...Object.values(services).map(s => s.server)].map(shut));
  return { urls, resets, swap, close };
}

/** The reset hook: POST to the reset URL of a running instance. */
function resetOver(url) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'POST', agent: false, timeout: 5000 }, res => { res.resume(); res.on('end', () => (res.statusCode === 204 ? resolve() : reject(new Error(`${url} answered ${res.statusCode}`)))); });
    req.on('timeout', () => req.destroy(new Error(`${url} did not answer`)));
    req.on('error', reject);
    req.end();
  });
}

async function main(argv) {
  const flag = name => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
  if (argv.includes('--variants')) { console.log(JSON.stringify(VARIANTS, null, 2)); return; }
  if (argv.includes('--reset')) { await resetOver(flag('reset')); return; }
  const env = name => Number(process.env[name] || 0);
  const running = await start(
    { default: { variant: flag('variant') || null, dialect: flag('dialect') || 'plain' } },
    { delayMs: env('SDD_MUTATION_DELAY_MS'), granularityMs: env('SDD_TIMESTAMP_GRANULARITY_MS'), ports: { default: Number(flag('port') || process.env.PORT || 3000) }, controlPort: Number(flag('control-port') || 0) },
  );
  console.log(JSON.stringify({ url: running.urls.default, reset: running.resets.default }));
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });

module.exports = { VARIANTS, RANKED_VARIANTS, ROUTES, TYPE_BASE, createService, start };
