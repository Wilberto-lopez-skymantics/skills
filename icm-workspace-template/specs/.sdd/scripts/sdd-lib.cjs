'use strict';
/**
 * Shared helpers for the SDD tooling (sdd.cjs, oracle.cjs).
 * Zero dependencies — requires Node.js >= 18.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseYaml } = require('./yaml-lite.cjs');

const TOOL_VERSION = '2026.10.21-v3.5';

// ========== Paths ==========

function defaultRoot() {
  // scripts/ → .sdd/ → specs/ → project root
  return path.resolve(__dirname, '..', '..', '..');
}

function projectPaths(root) {
  const specs = path.join(root, 'specs');
  const sdd = path.join(specs, '.sdd');
  // Pipeline configuration travels with the tools (so --root can point at any project or example);
  // project state lives in the project.
  const toolConfig = path.resolve(__dirname, '..', '_config');
  return {
    root,
    specs,
    sdd,
    config: toolConfig,
    schemas: path.join(toolConfig, 'schemas'),
    matrix: path.join(toolConfig, 'contract-matrix.json'),
    entrypoint: path.join(toolConfig, 'entrypoint.md'),
    state: path.join(sdd, '_config', 'sdd-state.json'),
    contracts: path.join(specs, 'contracts'),
    manifest: path.join(specs, 'contracts', 'manifest.json'),
    fixtures: path.join(specs, 'fixtures'),
    cases: path.join(specs, 'fixtures', 'cases'),
    oracleConfig: path.join(specs, 'fixtures', 'oracle.config.json'),
    uiFixtures: path.join(specs, 'fixtures', 'ui'),
    lock: path.join(specs, 'spec.lock.json'),
    logs: path.join(specs, 'logs'),
    oracleLogs: path.join(specs, 'logs', 'oracle'),
    transitions: path.join(specs, 'logs', 'transitions.jsonl'),
    activity: path.join(specs, 'logs', 'activity.jsonl'),
    spec: path.join(specs, 'SPEC.md'),
    design: path.join(specs, 'DESIGN.md'),
    decisionLog: path.join(specs, 'DECISION_LOG.md'),
    phases: path.join(specs, 'IMPLEMENTATION_PHASES.md'),
    wireframes: path.join(specs, 'wireframes'),
  };
}

function rel(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/** A path as the file system has it: the nearest part of it that exists by its real name (case and links resolved), and the rest as written. */
function realPath(file) {
  let cur = path.resolve(file);
  const rest = [];
  while (!fs.existsSync(cur)) {
    const up = path.dirname(cur);
    if (up === cur) break;
    rest.unshift(path.basename(cur));
    cur = up;
  }
  try { cur = fs.realpathSync.native(cur); } catch { /* as written */ }
  return path.join(cur, ...rest);
}

/**
 * Whether `inner` is `outer` or lies under it, as the file system sees the two: `specs/Fixtures/x` is inside
 * `specs/fixtures` wherever the case of a letter does not tell two names apart, and so is a link into it.
 */
function isInside(outer, inner) {
  const [a, b] = [realPath(outer), realPath(inner)];
  const same = process.platform === 'win32' || process.platform === 'darwin' ? s => s.toLowerCase() : s => s;
  return same(b) === same(a) || same(b).startsWith(same(a.endsWith(path.sep) ? a : a + path.sep));
}

// ========== CLI args ==========

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    if (eq > 0) { out.flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const name = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out.flags[name] = next; i++; }
    else out.flags[name] = true;
  }
  return out;
}

// ========== JSON ==========

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { throw new Error(`cannot read ${file}: ${e.code || e.message}`); }
  try { return JSON.parse(text.replace(/^﻿/, '')); }
  catch (e) { throw new Error(`invalid JSON in ${file}: ${e.message}`); }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

/**
 * The tools' diary, specs/logs/activity.jsonl: one line per report a tool writes. Which command, on what, how many
 * cases, how many of them not green, and how long the command had run when it wrote the report. `sdd.cjs metrics`
 * adds the lines up per stage. For the reader: no gate reads it, and a line that cannot be written fails nothing.
 */
function logActivity(p, tool, cmd, fields = {}) {
  try {
    fs.mkdirSync(path.dirname(p.activity), { recursive: true });
    fs.appendFileSync(p.activity, JSON.stringify({ ts: new Date().toISOString(), tool, cmd, ms: Math.round(process.uptime() * 1000), ...fields }) + '\n');
  } catch { /* a diary never fails the command it describes */ }
}

/** The lines of that diary, oldest first. A line that cannot be read is left out. */
function readActivity(p) {
  let text = '';
  try { text = fs.readFileSync(p.activity, 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap(l => {
    try { const a = JSON.parse(l); return isPlainObject(a) && typeof a.ts === 'string' && typeof a.cmd === 'string' ? [a] : []; } catch { return []; }
  });
}

/** A span of time in its two largest units: 42s, 12m 5s, 1h 12m, 2d 3h. '·' where there is none to give. */
function span(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '·';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/**
 * The time a run of the oracle took: as `span` says it from a minute on (7m 42s), and below that with what tells two
 * short runs apart (0.21s, 29.1s). '·' where there is none to give.
 */
function runTime(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '·';
  if (ms < 9995) return `${(ms / 1000).toFixed(2)}s`;
  return ms < 59500 ? `${(ms / 1000).toFixed(1)}s` : span(ms);
}

function jsonType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v; // string | number | boolean | object
}

function deepEqual(a, b) {
  if (a === b) return true;
  const ta = jsonType(a);
  if (ta !== jsonType(b)) return false;
  if (ta === 'array') return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (ta === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

// ========== JSON Schema (draft 2020-12 subset) ==========
// Supports: type, const, enum, pattern, minLength, maxLength, minimum, maximum,
// items, minItems, maxItems, uniqueItems, required, properties, patternProperties,
// additionalProperties, minProperties, propertyNames, allOf, anyOf, oneOf, not, $ref (#/...).

function validateSchema(schema, data) {
  const errs = [];
  checkSchema(schema, data, '$', schema, errs);
  return errs;
}

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`unsupported $ref ${ref}`);
  const target = ref.slice(2).split('/').reduce(
    (o, k) => (o == null ? undefined : o[k.replace(/~1/g, '/').replace(/~0/g, '~')]), root);
  if (target === undefined) throw new Error(`unresolvable $ref ${ref}`);
  return target;
}

function checkSchema(s, d, p, root, errs) {
  if (s === true || s === undefined) return;
  if (s === false) { errs.push(`${p}: not allowed`); return; }
  if (s.$ref) checkSchema(resolveRef(root, s.$ref), d, p, root, errs);
  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    const t = jsonType(d);
    const ok = types.some(x => x === t || (x === 'integer' && t === 'number' && Number.isInteger(d)));
    if (!ok) { errs.push(`${p}: expected ${types.join('|')}, got ${t}`); return; }
  }
  if (Object.prototype.hasOwnProperty.call(s, 'const') && !deepEqual(s.const, d)) {
    errs.push(`${p}: must equal ${JSON.stringify(s.const)}`);
  }
  if (s.enum && !s.enum.some(e => deepEqual(e, d))) {
    errs.push(`${p}: must be one of ${s.enum.map(e => JSON.stringify(e)).join(', ')}`);
  }
  if (typeof d === 'string') {
    const len = [...d].length;
    if (s.minLength !== undefined && len < s.minLength) errs.push(`${p}: shorter than ${s.minLength}`);
    if (s.maxLength !== undefined && len > s.maxLength) errs.push(`${p}: longer than ${s.maxLength}`);
    if (s.pattern && !new RegExp(s.pattern, 'u').test(d)) errs.push(`${p}: must match /${s.pattern}/`);
  }
  if (typeof d === 'number') {
    if (s.minimum !== undefined && d < s.minimum) errs.push(`${p}: must be >= ${s.minimum}`);
    if (s.maximum !== undefined && d > s.maximum) errs.push(`${p}: must be <= ${s.maximum}`);
  }
  if (Array.isArray(d)) {
    if (s.minItems !== undefined && d.length < s.minItems) errs.push(`${p}: needs at least ${s.minItems} item(s)`);
    if (s.maxItems !== undefined && d.length > s.maxItems) errs.push(`${p}: allows at most ${s.maxItems} item(s)`);
    if (s.items) d.forEach((x, i) => checkSchema(s.items, x, `${p}[${i}]`, root, errs));
    if (s.uniqueItems && d.some((x, i) => d.findIndex(y => deepEqual(x, y)) !== i)) errs.push(`${p}: items must be unique`);
  }
  if (jsonType(d) === 'object') {
    for (const r of s.required || []) {
      if (!Object.prototype.hasOwnProperty.call(d, r)) errs.push(`${p}: missing required property "${r}"`);
    }
    const props = s.properties || {};
    const pats = Object.entries(s.patternProperties || {}).map(([k, v]) => [new RegExp(k, 'u'), v]);
    for (const [k, v] of Object.entries(d)) {
      const cp = `${p}.${k}`;
      let matched = false;
      if (Object.prototype.hasOwnProperty.call(props, k)) { matched = true; checkSchema(props[k], v, cp, root, errs); }
      for (const [re, ps] of pats) if (re.test(k)) { matched = true; checkSchema(ps, v, cp, root, errs); }
      if (!matched && s.additionalProperties !== undefined) {
        if (s.additionalProperties === false) errs.push(`${cp}: unknown property`);
        else checkSchema(s.additionalProperties, v, cp, root, errs);
      }
    }
    if (s.minProperties !== undefined && Object.keys(d).length < s.minProperties) {
      errs.push(`${p}: needs at least ${s.minProperties} propert(ies)`);
    }
    if (s.propertyNames) for (const k of Object.keys(d)) checkSchema(s.propertyNames, k, `${p}{${k}}`, root, errs);
  }
  if (s.allOf) s.allOf.forEach(x => checkSchema(x, d, p, root, errs));
  if (s.anyOf || s.oneOf) {
    const alts = s.anyOf || s.oneOf;
    const results = alts.map(x => { const e = []; checkSchema(x, d, p, root, e); return e; });
    const passing = results.filter(e => e.length === 0).length;
    if (passing === 0) {
      const best = results.reduce((a, b) => (b.length < a.length ? b : a));
      errs.push(`${p}: does not match any allowed shape; closest mismatch:`);
      errs.push(...best.map(e => `    ${e}`));
    } else if (s.oneOf && passing > 1) {
      errs.push(`${p}: matches more than one exclusive shape`);
    }
  }
  if (s.not) {
    const e = [];
    checkSchema(s.not, d, p, root, e);
    if (e.length === 0) errs.push(`${p}: matches a forbidden shape`);
  }
}

function loadSchema(paths, name) {
  return readJson(path.join(paths.schemas, name));
}

// ========== Matchers (oracle expectations) ==========

const TYPE_PATTERNS = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  uuidv4: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  uuidv7: /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  // Equivalence Profile SER-2: RFC 3339, UTC, millisecond precision, Z suffix.
  datetime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  rfc3339: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  base64: /^[A-Za-z0-9+/]*={0,2}$/,
  base64url: /^[A-Za-z0-9_-]*$/,
  email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  uri: /^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/,
};
/** The types an identifier can have, most specific first, and how each is written inside a $regex (oracle-standard.md §Matching). */
const ID_TYPES = ['uuidv7', 'uuidv4', 'uuid'];
const idPattern = type => TYPE_PATTERNS[type].source.slice(1, -1);
const JSON_TYPES = ['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'];
const MATCHER_KEYS = ['$type', '$regex', '$any', '$oneOf', '$absent', '$eq'];
// Matchers that declare a value as a permitted degree of freedom (masked in `oracle diff`).
const VARIABLE_MATCHER_KEYS = ['$type', '$regex', '$any', '$oneOf'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isMatcher(v) {
  if (!isPlainObject(v)) return false;
  const keys = Object.keys(v);
  return keys.length > 0 && keys.every(k => MATCHER_KEYS.includes(k));
}

function isVariableMatcher(v) {
  return isMatcher(v) && Object.keys(v).some(k => VARIABLE_MATCHER_KEYS.includes(k));
}

/** Static validation of matcher syntax inside an expectation value. */
function lintMatchers(value, at, errs) {
  if (Array.isArray(value)) { value.forEach((x, i) => lintMatchers(x, `${at}[${i}]`, errs)); return; }
  if (!isPlainObject(value)) return;
  const keys = Object.keys(value);
  const dollar = keys.filter(k => k.startsWith('$'));
  if (dollar.length && dollar.length !== keys.length) {
    errs.push(`${at}: mixes matcher keys (${dollar.join(', ')}) with literal keys; wrap literals in {"$eq": ...}`);
    return;
  }
  if (dollar.length) {
    if (dollar.includes('$unspecified')) { errs.push(`${at}: unresolved {"$unspecified": ...} — a spec gap; fix the spec, then write the derived value`); return; }
    for (const k of dollar) if (!MATCHER_KEYS.includes(k)) errs.push(`${at}: unknown matcher "${k}"`);
    if (value.$type !== undefined && !JSON_TYPES.includes(value.$type) && !TYPE_PATTERNS[value.$type]) {
      errs.push(`${at}: unknown $type "${value.$type}" (allowed: ${[...JSON_TYPES, ...Object.keys(TYPE_PATTERNS)].join(', ')})`);
    }
    if (value.$regex !== undefined) {
      // A {{template}} is rendered, and escaped, before the pattern is used: it is text, not pattern syntax.
      try { new RegExp(String(value.$regex).replace(/\{\{\s*[^{}]+?\s*\}\}/g, 'x'), 'u'); } catch (e) { errs.push(`${at}: invalid $regex: ${e.message}`); }
    }
    if (value.$oneOf !== undefined) {
      if (!Array.isArray(value.$oneOf) || value.$oneOf.length < 2) errs.push(`${at}: $oneOf needs an array of >= 2 alternatives`);
      else value.$oneOf.forEach((x, i) => lintMatchers(x, `${at}.$oneOf[${i}]`, errs));
    }
    if (value.$absent !== undefined && value.$absent !== true) errs.push(`${at}: $absent must be true`);
    if (value.$any !== undefined && value.$any !== true) errs.push(`${at}: $any must be true`);
    return;
  }
  for (const [k, v] of Object.entries(value)) lintMatchers(v, `${at}.${k}`, errs);
}

/**
 * The integer a JSON number is, as plain digits write it (profile SER-15: an optional minus sign and digits), or
 * null: a number with a fraction, or one outside ±(2^53−1) (SER-13), which has no form to be held to. Read from
 * the text digit by digit: 1.0000000000000000001 is no integer, though a double reads it as 1.
 */
function plainInteger(token) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!m) return null;
  const exponent = Number(m[4] || 0);
  if (Math.abs(exponent) > 400) return null;
  let digits = m[2] + (m[3] || '');
  let scale = (m[3] || '').length - exponent; // the value is `digits` over ten to the power of `scale`
  if (scale < 0) { digits += '0'.repeat(-scale); scale = 0; }
  if (scale > digits.length) digits = '0'.repeat(scale - digits.length) + digits;
  if (/[1-9]/.test(digits.slice(digits.length - scale))) return null;
  const whole = digits.slice(0, digits.length - scale).replace(/^0+(?=\d)/, '') || '0';
  if (whole.length > 16 || !Number.isSafeInteger(Number(whole))) return null;
  return whole === '0' ? '0' : m[1] + whole;
}

/**
 * The integers of a JSON text that are not written in plain digits (SER-15): { <place>: <the number as written> },
 * or null where there is none. A place is the path below the root as `matchJson` and `oracle diff` write one
 * (`.items[0].count`; `` where the text is one number). `text` is JSON that `JSON.parse` has read: this reads no
 * value, it finds where each number stands.
 */
function integersNotPlain(text) {
  const found = {};
  const end = text.length;
  let i = 0;
  let shared = false;
  const blank = () => { while (i < end && (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t')) i++; };
  const string = () => {
    const from = i++;
    while (i < end && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    return text.slice(from, ++i);
  };
  const under = at => { for (const k of Object.keys(found)) if (k === at || k.startsWith(`${at}.`) || k.startsWith(`${at}[`)) delete found[k]; };
  const value = at => {
    blank();
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      const close = ch === '{' ? '}' : ']';
      const seen = new Set();
      i++;
      for (let n = 0; i < end; n++) {
        blank();
        if (text[i] === close) break; // an empty object or array
        let place = `${at}[${n}]`;
        if (ch === '{') {
          const name = JSON.parse(string());
          if (name.includes('.') || name.includes('[')) shared = true;
          place = `${at}.${name}`;
          blank();
          i++; // the colon
          // A name given twice: the last one is the member, as JSON.parse reads it.
          if (seen.has(place)) under(place);
          seen.add(place);
        }
        value(place);
        blank();
        if (text[i] !== ',') break;
        i++;
      }
      i++; // the closing bracket
      return;
    }
    if (ch === '"') { string(); return; }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const from = i;
      while (i < end && '+-.eE0123456789'.includes(text[i])) i++;
      const token = text.slice(from, i);
      const plain = plainInteger(token);
      if (plain !== null && plain !== token) found[at] = token;
      return;
    }
    while (i < end && text[i] >= 'a' && text[i] <= 'z') i++; // true, false, null
  };
  value('');
  if (shared && Object.keys(found).length) {
    // A member name with a dot or a bracket in it can write the path of another place ("a.b" beside "a": {"b"}).
    // A path that two values of the text share says nothing of either: it is left out.
    const times = new Map();
    const walk = (v, at) => {
      times.set(at, (times.get(at) || 0) + 1);
      if (Array.isArray(v)) v.forEach((x, n) => walk(x, `${at}[${n}]`));
      else if (v !== null && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], `${at}.${k}`);
    };
    walk(JSON.parse(text), '');
    for (const k of Object.keys(found)) if (times.get(k) !== 1) delete found[k];
  }
  return Object.keys(found).length ? found : null;
}

/**
 * What a step that holds a number says of how the response wrote it (SER-15): a failure where `opts.written`
 * ({ <path>: <the number as written> }, by the paths this comparison writes) has it as an integer not in plain
 * digits. `deep`: every number below `at` as well (a literal that encloses them).
 */
function notPlain(opts, at, out, deep = false) {
  const written = opts && opts.written;
  if (!written) return;
  const places = deep ? Object.keys(written).filter(k => k === at || k.startsWith(`${at}.`) || k.startsWith(`${at}[`)) : [at];
  for (const place of places) {
    if (!Object.prototype.hasOwnProperty.call(written, place)) continue;
    out.push({ path: place, reason: `an integer written ${written[place]}, not in plain digits (SER-15)`, expected: Number(plainInteger(written[place])), written: written[place] });
  }
}

function typeMatches(t, v) {
  if (t === 'integer') return Number.isInteger(v);
  if (JSON_TYPES.includes(t)) return jsonType(v) === t;
  const re = TYPE_PATTERNS[t];
  return typeof v === 'string' && !!re && re.test(v);
}

function applyMatcher(m, actual, at, out, opts = { mode: 'exact' }) {
  const before = out.length;
  // Object properties and headers handle $absent before reaching here, so a value exists at this point.
  if (m.$absent) out.push({ path: at, reason: 'expected to be absent', actual });
  if ('$eq' in m && !deepEqual(m.$eq, actual)) out.push({ path: at, reason: 'value mismatch', expected: m.$eq, actual });
  if (m.$type !== undefined && !typeMatches(m.$type, actual)) out.push({ path: at, reason: `expected $type ${m.$type}`, actual });
  if (m.$regex !== undefined && (typeof actual !== 'string' || !new RegExp(m.$regex, 'u').test(actual))) {
    out.push({ path: at, reason: `expected to match /${m.$regex}/`, actual });
  }
  if (m.$oneOf !== undefined && !m.$oneOf.some(alt => matchJson(alt, actual, opts, at).length === 0)) {
    // An alternative that the value meets, and only the way a number is written does not: that is what is wrong.
    const byValue = opts.written ? m.$oneOf.find(alt => matchJson(alt, actual, { ...opts, written: null }, at).length === 0) : undefined;
    if (byValue !== undefined) matchJson(byValue, actual, opts, at, out);
    else out.push({ path: at, reason: 'matches none of $oneOf', expected: m.$oneOf, actual });
  }
  // A matcher that holds a number holds it to how an integer is written (SER-15): $eq with all it encloses, $type
  // where it names a number. $any holds nothing; a $oneOf holds what its alternatives hold.
  if (out.length === before && ('$eq' in m || (typeof actual === 'number' && (m.$type === 'integer' || m.$type === 'number')))) notPlain(opts, at, out, '$eq' in m);
}

/**
 * Compare an expectation (with matchers) against an actual JSON value.
 * mode 'exact': objects must have exactly the expected keys. mode 'subset': extra keys allowed.
 * Arrays always compare length and order.
 */
function matchJson(expected, actual, opts, at = '$', out = []) {
  if (isMatcher(expected)) { applyMatcher(expected, actual, at, out, opts); return out; }
  const et = jsonType(expected);
  const tt = jsonType(actual);
  if (et === 'array') {
    if (tt !== 'array') { out.push({ path: at, reason: `expected array, got ${tt}`, actual }); return out; }
    if (expected.length !== actual.length) {
      out.push({ path: at, reason: `expected ${expected.length} item(s), got ${actual.length}`, actual });
      return out;
    }
    expected.forEach((e, i) => matchJson(e, actual[i], opts, `${at}[${i}]`, out));
    return out;
  }
  if (et === 'object') {
    if (tt !== 'object') { out.push({ path: at, reason: `expected object, got ${tt}`, actual }); return out; }
    for (const [k, e] of Object.entries(expected)) {
      const cp = `${at}.${k}`;
      const present = Object.prototype.hasOwnProperty.call(actual, k);
      if (isMatcher(e) && e.$absent) {
        if (present) out.push({ path: cp, reason: 'expected property to be absent', actual: actual[k] });
        continue;
      }
      if (!present) { out.push({ path: cp, reason: 'missing property', expected: e }); continue; }
      matchJson(e, actual[k], opts, cp, out);
    }
    if (opts.mode !== 'subset') {
      for (const k of Object.keys(actual)) {
        if (!Object.prototype.hasOwnProperty.call(expected, k)) out.push({ path: `${at}.${k}`, reason: 'unexpected property', actual: actual[k] });
      }
    }
    return out;
  }
  if (expected !== actual) out.push({ path: at, reason: 'value mismatch', expected, actual });
  else if (typeof actual === 'number') notPlain(opts, at, out);
  return out;
}

/** Collect concrete paths whose expectation is a variable matcher (permitted degrees of freedom). */
function variablePathsOf(expected, at = '$', out = new Set()) {
  if (isVariableMatcher(expected)) { out.add(at); return out; }
  if (Array.isArray(expected)) expected.forEach((e, i) => variablePathsOf(e, `${at}[${i}]`, out));
  else if (isPlainObject(expected) && !isMatcher(expected)) {
    for (const [k, v] of Object.entries(expected)) variablePathsOf(v, `${at}.${k}`, out);
  }
  return out;
}

/** Compile a JSONPath-like pattern: $.a.b, $..key, $.items[*].id, $.*.x */
function compilePathPattern(pat) {
  if (typeof pat !== 'string' || !pat.startsWith('$')) throw new Error(`invalid path pattern "${pat}" (must start with $)`);
  const body = pat.slice(1);
  const tokens = body.match(/\.\.[^.[\]]+|\.[^.[\]]+|\[\*\]|\[\d+\]/g) || [];
  if (tokens.join('') !== body) throw new Error(`invalid path pattern "${pat}"`);
  let re = '^\\$';
  for (const t of tokens) {
    if (t.startsWith('..')) re += '(?:\\.[^.\\[]+|\\[\\d+\\])*\\.' + escapeRegex(t.slice(2));
    else if (t === '.*') re += '\\.[^.\\[]+';
    else if (t.startsWith('.')) re += '\\.' + escapeRegex(t.slice(1));
    else if (t === '[*]') re += '\\[\\d+\\]';
    else re += escapeRegex(t);
  }
  return new RegExp(re + '$');
}

// ========== Templates ==========

function newGenerator() {
  return { named: new Map(), seq: [], idx: 0, replay: false };
}

function resolveToken(tok, vars, gen) {
  if (tok === '$uuid' || tok.startsWith('$uuid:')) {
    const name = tok.slice(6);
    if (name) {
      if (!gen.named.has(name)) gen.named.set(name, crypto.randomUUID());
      return gen.named.get(name);
    }
    if (gen.replay && gen.idx < gen.seq.length) return gen.seq[gen.idx++];
    const v = crypto.randomUUID();
    gen.seq.push(v);
    gen.idx++;
    return v;
  }
  if (tok.startsWith('$env:')) {
    const name = tok.slice(5);
    // The environment of the target a request goes to, where the oracle gives one (targets.<name>.env over the
    // environment of the command): a credential may differ from build to build.
    // The process environment last: a target's is a copy of it, and on Windows only the original is read whatever the letter case of a name.
    const env = (gen && gen.env) || process.env;
    const value = env[name] !== undefined ? env[name] : process.env[name];
    if (value === undefined) throw new Error(`environment variable ${name} is not set`);
    // Remembered by its value, out of whatever is written of the generator: what is printed of a request names it (hideEnv).
    if (gen) {
      if (!gen.envRead) Object.defineProperty(gen, 'envRead', { value: new Map(), enumerable: false });
      gen.envRead.set(String(value), name);
    }
    return value;
  }
  if (!Object.prototype.hasOwnProperty.call(vars, tok)) throw new Error(`unknown variable {{${tok}}}`);
  return vars[tok];
}

/**
 * A text about a request (the error it ended in) with every environment value the requests of `gen` read written
 * as the name it has there: `{{$env:NAME}}`. Such a value is a credential as a rule, and a request can carry one
 * in its path. A value shorter than `min` characters is left: it is met in too many places to be one.
 */
function hideEnv(text, gen, min = 4) {
  const read = gen && gen.envRead ? [...gen.envRead].filter(([value]) => value.length >= min).sort((a, b) => b[0].length - a[0].length) : [];
  return read.reduce((s, [value, name]) => s.split(value).join(`{{$env:${name}}}`), String(text));
}

/** Render {{var}}, {{$uuid:name}}, {{$uuid}}, {{$env:NAME}} (from gen.env, else the environment of the process). A whole-string token keeps the value's JSON type. */
function renderTemplate(value, vars, gen) {
  if (typeof value === 'string') {
    const whole = value.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);
    if (whole) return resolveToken(whole[1], vars, gen);
    return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, tok) => {
      const v = resolveToken(tok, vars, gen);
      return typeof v === 'string' ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(value)) return value.map(v => renderTemplate(v, vars, gen));
  if (isPlainObject(value)) {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = renderTemplate(v, vars, gen);
    return o;
  }
  return value;
}

/** Render an expectation: like renderTemplate, but values substituted into a $regex are regex-escaped. */
function renderExpect(value, vars, gen) {
  if (isMatcher(value) && typeof value.$regex === 'string') {
    const { $regex, ...rest } = value;
    const re = $regex.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, tok) => {
      const v = resolveToken(tok, vars, gen);
      return escapeRegex(typeof v === 'string' ? v : JSON.stringify(v));
    });
    return { ...renderExpect(rest, vars, gen), $regex: re };
  }
  if (Array.isArray(value)) return value.map(v => renderExpect(v, vars, gen));
  if (isPlainObject(value)) {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = renderExpect(v, vars, gen);
    return o;
  }
  return renderTemplate(value, vars, gen);
}

/** Names referenced by {{name}} tokens (excluding $-generators). */
function templateVars(value, out = new Set()) {
  if (typeof value === 'string') {
    for (const m of value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) if (!m[1].startsWith('$')) out.add(m[1]);
  } else if (Array.isArray(value)) value.forEach(v => templateVars(v, out));
  else if (isPlainObject(value)) Object.values(value).forEach(v => templateVars(v, out));
  return out;
}

/** Expand ${VAR} and ${VAR:-default} from an env object. */
function interpolateEnv(value, env) {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name, dflt) => {
      if (env[name] !== undefined && env[name] !== '') return env[name];
      if (dflt !== undefined) return dflt;
      throw new Error(`environment variable ${name} is not set`);
    });
  }
  if (Array.isArray(value)) return value.map(v => interpolateEnv(v, env));
  if (isPlainObject(value)) {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = interpolateEnv(v, env);
    return o;
  }
  return value;
}

function getPath(obj, expr) {
  const tokens = [];
  expr.replace(/\[(\d+)\]|([^.[\]]+)/g, (_, idx, key) => { tokens.push(idx !== undefined ? Number(idx) : key); return ''; });
  let cur = obj;
  for (const t of tokens) {
    if (cur == null) return undefined;
    cur = cur[t];
  }
  return cur;
}

// ========== Lock (frozen set) ==========

// Spec content: hashed per file into lock.files.
const FROZEN_FILES = ['specs/SPEC.md', 'specs/DESIGN.md', 'specs/CODING_STANDARDS.md'];
// specs/spec/ holds optional spec modules (SPEC.md stays the index and links each one).
const FROZEN_DIRS = ['specs/spec', 'specs/contracts', 'specs/fixtures', 'specs/wireframes'];
// The pipeline: frozen too, but pinned as ONE lock entry (lock.pipeline = { version, hash }) so an
// upgrade shows as a one-line version change rather than a list of every file under specs/.sdd/.
const PIPELINE_DIR = 'specs/.sdd';
const FROZEN_EXCLUDE = new Set(['specs/.sdd/_config/sdd-state.json']);
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'node_modules', '.git']);

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (IGNORED_NAMES.has(e.name)) continue;
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) walk(fp, out);
    else if (e.isFile()) out.push(fp);
  }
}

/** Spec content files (project-relative, sorted): the per-file part of the lock. */
function frozenFiles(root) {
  const files = [];
  for (const f of FROZEN_FILES) {
    const fp = path.join(root, f);
    if (fs.existsSync(fp)) files.push(fp);
  }
  for (const d of FROZEN_DIRS) walk(path.join(root, d), files);
  return files.map(f => rel(root, f)).filter(r => !FROZEN_EXCLUDE.has(r)).sort();
}

/** Pipeline files (project-relative, sorted): everything under specs/.sdd except the state file. */
function pipelineFiles(root) {
  const files = [];
  walk(path.join(root, PIPELINE_DIR), files);
  return files.map(f => rel(root, f)).filter(r => !FROZEN_EXCLUDE.has(r)).sort();
}

/** The template version from WORKSPACE_ROUTING.md's `<!-- version: … -->` comment. */
function pipelineVersion(root) {
  let text = '';
  try { text = fs.readFileSync(path.join(root, PIPELINE_DIR, 'WORKSPACE_ROUTING.md'), 'utf8'); } catch { return 'unknown'; }
  const m = text.match(/<!--\s*version:\s*(.+?)\s*-->/);
  return m ? m[1] : 'unknown';
}

/** Whether a lock-file path belongs to the pipeline (old-format locks listed them one by one). */
function isPipelinePath(f) {
  return f === PIPELINE_DIR || f.startsWith(PIPELINE_DIR + '/');
}

// ========== Spec text (SPEC.md + modules) ==========

/** SPEC.md first, then every specs/spec/**\/*.md module, as project-relative paths. */
function specFiles(root) {
  const out = [];
  if (fs.existsSync(path.join(root, 'specs/SPEC.md'))) out.push('specs/SPEC.md');
  const mods = [];
  walk(path.join(root, 'specs/spec'), mods);
  for (const f of mods.map(f => rel(root, f)).filter(f => f.endsWith('.md')).sort()) out.push(f);
  return out;
}

/** The whole spec as one text (modules appended to SPEC.md) — for invariants, placeholders, headings. */
function specText(root) {
  return specFiles(root).map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
}

function normalizeEol(buf) {
  if (buf.includes(0)) return buf; // binary: hash as-is
  const out = Buffer.alloc(buf.length);
  let j = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) continue;
    out[j++] = buf[i];
  }
  return out.subarray(0, j);
}

function hashFile(fp) {
  return crypto.createHash('sha256').update(normalizeEol(fs.readFileSync(fp))).digest('hex');
}

function manifestHash(files) {
  const h = crypto.createHash('sha256');
  for (const f of Object.keys(files).sort()) h.update(`${f}\0${files[f]}\n`);
  return h.digest('hex');
}

/** One pin for the whole pipeline: its version and a hash over the sorted file list and their hashes. */
function pipelineState(root) {
  const files = {};
  for (const r of pipelineFiles(root)) files[r] = hashFile(path.join(root, r));
  return { version: pipelineVersion(root), hash: manifestHash(files) };
}

/** The lock hash: the spec files plus the pipeline pin as one entry. */
function lockHash(files, pipeline) {
  return manifestHash({ ...files, [PIPELINE_DIR]: pipeline.hash });
}

function currentLockState(root) {
  const files = {};
  for (const r of frozenFiles(root)) files[r] = hashFile(path.join(root, r));
  const pipeline = pipelineState(root);
  return { files, pipeline, hash: lockHash(files, pipeline) };
}

/**
 * Compare the lock with the frozen set. `added`/`removed`/`modified` list spec files only;
 * `pipeline` reports the pin as one line: { changed, from, to, legacy }.
 * An old-format lock (per-file pipeline hashes, no `pipeline` entry) is read as a modified pipeline.
 */
function verifyLock(root) {
  const p = projectPaths(root);
  if (!fs.existsSync(p.lock)) return { exists: false, valid: false, added: [], removed: [], modified: [], pipeline: { changed: false, from: null, to: pipelineVersion(root), legacy: false } };
  const lock = readJson(p.lock);
  const lockFiles = lock.files && typeof lock.files === 'object' ? lock.files : {};
  const legacy = !lock.pipeline || typeof lock.pipeline !== 'object';
  const current = currentLockState(root);
  const added = [];
  const removed = [];
  const modified = [];
  const specFilesInLock = Object.fromEntries(Object.entries(lockFiles).filter(([f]) => !isPipelinePath(f)));
  for (const f of Object.keys(current.files)) {
    if (!(f in specFilesInLock)) added.push(f);
    else if (specFilesInLock[f] !== current.files[f]) modified.push(f);
  }
  for (const f of Object.keys(specFilesInLock)) if (!(f in current.files)) removed.push(f);
  const pipeline = legacy
    ? { changed: true, from: 'unpinned', to: current.pipeline.version, legacy: true }
    : { changed: lock.pipeline.hash !== current.pipeline.hash, from: lock.pipeline.version, to: current.pipeline.version, legacy: false };
  const intact = legacy ? lock.hash === manifestHash(lockFiles) : lock.hash === lockHash(lockFiles, lock.pipeline);
  return {
    exists: true,
    valid: intact && !added.length && !removed.length && !modified.length && !pipeline.changed,
    intact,
    lock,
    current,
    added,
    removed,
    modified,
    pipeline,
  };
}

/** The pipeline change as one line (`pipeline 2026.10.20-v3.4 → 2026.10.21-v3.5`), or null when unchanged. */
function pipelineLine(v) {
  if (!v || !v.pipeline || !v.pipeline.changed) return null;
  const { from, to, legacy } = v.pipeline;
  if (legacy) return `pipeline unpinned → ${to} (the lock predates the pipeline pin; it listed the pipeline file by file)`;
  return from === to ? `pipeline ${to} (files changed, same version)` : `pipeline ${from} → ${to}`;
}

// ========== Fixtures (oracle cases) ==========

function listFiles(dir) {
  const files = [];
  walk(dir, files);
  return files.sort();
}

function listJsonFiles(dir) {
  return listFiles(dir).filter(f => f.endsWith('.json'));
}

/** Load and schema-validate all case files. Returns { cases, errors }. */
function loadCases(paths) {
  const errors = [];
  const cases = [];
  if (!fs.existsSync(paths.cases)) return { cases, errors, files: [] };
  const schema = loadSchema(paths, 'oracle-cases.schema.json');
  // Validate the file envelope, then each case on its own, so one malformed case does not hide the others.
  const fileSchema = { ...schema, properties: { ...schema.properties, cases: { type: 'array', minItems: 1 } } };
  const caseSchema = { $ref: '#/$defs/case', $defs: schema.$defs };
  const files = listJsonFiles(paths.cases);
  for (const file of files) {
    const r = rel(paths.root, file);
    let data;
    try { data = readJson(file); } catch (e) { errors.push(e.message); continue; }
    const errs = validateSchema(fileSchema, data);
    if (errs.length) { errors.push(...errs.map(e => `${r}: ${e}`)); continue; }
    data.cases.forEach((c, i) => {
      const cerrs = validateSchema(caseSchema, c);
      if (cerrs.length) errors.push(...cerrs.map(e => `${r}: ${e.replace(/^\$/, `$.cases[${i}]`)}`));
      else cases.push({ ...c, suite: data.suite, file: r });
    });
  }
  return { cases, errors, files };
}

const ENV_TOKEN = /\{\{\s*\$env:[A-Za-z_][A-Za-z0-9_]*\s*\}\}/;

/** What the schema cannot say about `principals`: a credential comes from the environment, and two principals are two. */
function principalErrors(cfg) {
  const errs = [];
  const principals = isPlainObject(cfg.principals) ? cfg.principals : {};
  for (const [who, headers] of Object.entries(principals)) {
    for (const [name, value] of Object.entries(isPlainObject(headers) ? headers : {})) {
      if (typeof value === 'string' && !ENV_TOKEN.test(value)) errs.push(`$.principals.${who}.${name}: holds no {{$env:NAME}}. A credential is a value of the environment of whoever runs the oracle and is never written into the frozen set: write e.g. "Bearer {{$env:ORACLE_${who.toUpperCase()}_TOKEN}}" and set that variable where the oracle runs`);
    }
  }
  const sent = h => JSON.stringify(Object.entries(isPlainObject(h) ? h : {}).map(([k, v]) => [k.toLowerCase(), String(v).trim()]).sort());
  if (isPlainObject(principals.first) && isPlainObject(principals.second) && sent(principals.first) === sent(principals.second)) {
    errs.push('$.principals.second: sends the same headers as principals.first. A second principal is another one: give it a credential of its own, or leave it out where the system has one principal');
  }
  return errs;
}

function loadOracleConfig(paths) {
  const cfg = readJson(paths.oracleConfig);
  const errs = validateSchema(loadSchema(paths, 'oracle-config.schema.json'), cfg);
  if (isPlainObject(cfg)) errs.push(...principalErrors(cfg));
  return { cfg, errors: errs.map(e => `${rel(paths.root, paths.oracleConfig)}: ${e}`) };
}

function stepKind(step) {
  return ['http', 'query', 'run', 'parallel'].filter(k => k in step);
}

/** Hash a file, or every file under a directory (relative names + contents). */
function hashTree(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return hashFile(target);
  const h = crypto.createHash('sha256');
  for (const f of listFiles(target)) h.update(`${rel(target, f)}\0${hashFile(f)}\n`);
  return h.digest('hex');
}

// ========== Stage 03 logs that more than one tool reads ==========

const SWARM_FILE = 'specs/logs/03-swarm.md';
const RULINGS_FILE = 'specs/logs/03-rulings.md';

/** `## 🔄 Iteration N` headings in the append-only swarm log: one per Red Team round, across every iteration so far. */
function swarmHeadings(root) {
  const file = path.join(root, SWARM_FILE);
  return fs.existsSync(file) ? (fs.readFileSync(file, 'utf8').match(/^##\s+(?:🔄\s*)?Iteration\s+\d+/gm) || []).length : 0;
}

/** Rounds of the current iteration: headings logged since the transition that opened it (01, 01b or 00 records the count it found). */
function swarmRounds(paths) {
  const rows = fs.existsSync(paths.transitions) ? fs.readFileSync(paths.transitions, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
  const opened = rows.filter(t => typeof t.swarmHeadings === 'number').pop();
  return Math.max(0, swarmHeadings(paths.root) - (opened ? opened.swarmHeadings : 0));
}

// ========== Baseline (the observations of the certified build) ==========

const BASELINE_FILE = 'baseline.json';

/**
 * Keep the observations of an `oracle.cjs repeat` report as the baseline of its lock: what the certified build
 * answered to every case and probe. The next run on the same lock is compared with it.
 */
function keepBaseline(p, report, certifiedAt) {
  const from = path.join(p.oracleLogs, report.observed.file);
  if (hashFile(from) !== report.observed.hash) throw new Error(`${rel(p.root, from)} is not the file the repeat report was written with`);
  const seen = readJson(from);
  const file = path.join(p.oracleLogs, BASELINE_FILE);
  fs.writeFileSync(file, JSON.stringify({
    tool: 'sdd-oracle',
    toolVersion: TOOL_VERSION,
    mode: 'baseline',
    target: report.target,
    lockHash: report.lockHash,
    lockVersion: report.lockVersion,
    fixturesHash: report.fixturesHash,
    observedAt: report.finishedAt,
    certifiedAt,
    cases: seen.cases,
  }) + '\n');
  return { file, hash: hashFile(file) };
}

// ========== UI reference (the captured screen states of a browser project) ==========

const UI_REFERENCE_SUFFIX = '.aria.json';

/** What a record of a rendered screen state lacks (an observation of ui-observe.cjs, or a capture of ui-capture.cjs), or null. */
function uiRecordProblem(o) {
  if (!isPlainObject(o)) return 'not an object';
  if (typeof o.name !== 'string' || !o.name) return 'no "name"';
  if (typeof o.aria !== 'string') return 'no "aria" (the ARIA snapshot, as text)';
  if (!Array.isArray(o.testids) || o.testids.some(t => typeof t !== 'string')) return 'no "testids" list';
  return null;
}

/**
 * The captured screen states in a wireframes folder: `<name>.aria.json`, written by ui-capture.cjs next to each
 * wireframe from the same rendering (the shape of an observation: name, path, testids, aria). Frozen with the
 * wireframes, they are what one build is compared with (oracle.cjs diff-ui --reference).
 * `missing`: wireframes (`<name>.html`) that have no such file, so nothing a build can be compared with.
 */
function loadUiReferences(dir) {
  const out = { dir, refs: [], errors: [], missing: [] };
  if (!fs.existsSync(dir)) return out;
  const names = fs.readdirSync(dir).sort();
  for (const f of names.filter(n => n.endsWith(UI_REFERENCE_SUFFIX))) {
    const name = f.slice(0, -UI_REFERENCE_SUFFIX.length);
    let data;
    try { data = readJson(path.join(dir, f)); } catch (e) { out.errors.push(`${f}: ${/^invalid JSON/.test(e.message) ? 'invalid JSON' : 'cannot be read'}`); continue; }
    const bad = uiRecordProblem(data) || (data.name !== name ? `names the state "${data.name}" (a capture is named as its file)` : null);
    if (bad) out.errors.push(`${f}: ${bad}`);
    else out.refs.push({ name, file: path.join(dir, f), data });
  }
  const held = new Set(names);
  for (const f of names.filter(n => n.endsWith('.html'))) {
    const name = f.slice(0, -'.html'.length);
    if (!held.has(name + UI_REFERENCE_SUFFIX)) out.missing.push(name);
  }
  return out;
}

/**
 * Rendered text the spec declares variable (oracle.config.json#uiVariableText, mirroring SPEC §9): one regular
 * expression per entry. Every match in a rendered line is compared as one placeholder, on both sides of a comparison.
 * A pattern that matches the empty string would be a placeholder between every two characters: refused.
 */
function compileUiVariableText(list) {
  const patterns = [];
  const errors = [];
  for (const src of Array.isArray(list) ? list : []) {
    let re;
    try { re = new RegExp(src, 'g'); } catch (e) { errors.push(`uiVariableText ${JSON.stringify(src)}: ${e.message}`); continue; }
    if (re.test('')) { errors.push(`uiVariableText ${JSON.stringify(src)}: matches the empty string, so it would declare every line variable`); continue; }
    patterns.push(re);
  }
  return { patterns, errors };
}

/** What a comparison with the captures depends on besides the observations: the captures themselves and the declared variable text. */
function uiReferenceHash(refs, variableText) {
  const h = crypto.createHash('sha256');
  for (const r of refs) h.update(`${r.name}\0${hashFile(r.file)}\n`);
  h.update(JSON.stringify(Array.isArray(variableText) ? variableText : []));
  return h.digest('hex');
}

/** Is `file` inside the frozen set of `root` (a frozen file, or under a frozen directory)? */
function inFrozenSet(root, file) {
  const r = rel(root, file);
  return FROZEN_FILES.includes(r) || FROZEN_DIRS.some(d => r.startsWith(`${d}/`));
}

// ========== OpenAPI (operations & declared responses) ==========

const HTTP_METHODS = new Set(['get', 'put', 'post', 'patch', 'delete', 'head', 'options', 'trace']);

/** Resolve local JSON references (#/components/...) one level; follows chains. */
function deref(doc, node, depth = 0) {
  let cur = node;
  while (isPlainObject(cur) && typeof cur.$ref === 'string') {
    if (depth++ > 32) throw new Error(`$ref chain too deep at ${cur.$ref}`);
    cur = resolveRef(doc, cur.$ref);
  }
  return cur;
}

function opsFromDoc(doc) {
  const ops = [];
  for (const [p, rawItem] of Object.entries(doc.paths || {})) {
    const item = deref(doc, rawItem) || {};
    for (const [m, op] of Object.entries(item)) {
      if (!HTTP_METHODS.has(m.toLowerCase()) || !isPlainObject(op)) continue;
      ops.push({
        method: m.toUpperCase(),
        path: p,
        operationId: op.operationId || null,
        statuses: Object.keys(op.responses || {}),
        op,
        pathParams: (item.parameters || []).map(x => deref(doc, x)),
      });
    }
  }
  return ops;
}

function loadOpenApi(file, root) {
  const text = fs.readFileSync(file, 'utf8');
  let doc;
  let parser;
  // Always the bundled parser: the contract must parse identically on every machine, whatever node_modules holds.
  if (file.endsWith('.json')) { doc = JSON.parse(text); parser = 'json'; }
  else { doc = parseYaml(text); parser = 'yaml-lite'; }
  if (!isPlainObject(doc) || !/^3\./.test(String(doc.openapi || ''))) throw new Error('not an OpenAPI 3.x document (missing "openapi: 3.x")');
  return { doc, ops: opsFromDoc(doc), parser };
}

function pathTemplateRegex(tpl) {
  const parts = tpl.split(/(\{[^}]+\})/);
  const params = parts.filter(x => /^\{[^}]+\}$/.test(x)).length;
  const re = parts.map(x => (/^\{[^}]+\}$/.test(x) ? '[^/]+' : escapeRegex(x))).join('');
  return { re: new RegExp(`^${re}$`), params };
}

/** Find the OpenAPI operation a request (method + concrete or templated path) targets. */
function matchOperation(ops, method, reqPath) {
  const p = String(reqPath).split('?')[0].replace(/\{\{[^{}]+\}\}/g, 'X');
  const candidates = ops
    .filter(o => o.method === String(method).toUpperCase())
    .map(o => ({ o, t: pathTemplateRegex(o.path) }))
    .filter(x => x.t.re.test(p))
    .sort((a, b) => a.t.params - b.t.params);
  return candidates.length ? candidates[0].o : null;
}

function statusCovers(declared, status) {
  if (/^[1-5]XX$/i.test(declared)) return Math.floor(status / 100) === Number(declared[0]);
  return Number(declared) === status;
}

// ========== Citations & generated cases ==========

/** `recorded:<target>@<time>` marks an observation of a running build. It shows where a value came from, never why it is right. */
function isRecordedCitation(d) {
  return /^recorded:/.test(String(d));
}

/** Citations that derive a value from the spec set (SPEC, contracts, profile); recorded observations excluded. */
function specCitations(c) {
  return (c.derivedFrom || []).filter(d => !isRecordedCitation(d));
}

const CONTRACT_CITATION = /^(openapi|errors|statecharts|schema|cli|storage|levels|api)\b/;
const PROFILE_CITATION = /^profile [A-Z]+-[0-9]+\b/;

/**
 * A profile-family case written by a generator script (Stage 04): tagged "generated", cites at least one
 * profile rule, and cites nothing but profile rules and contracts. A SPEC.md citation means domain behavior,
 * which always needs an independent prediction, so such a case never qualifies.
 */
function isGeneratedProfileCase(c) {
  if (!c || c.probe || !(c.tags || []).includes('generated')) return false;
  const cites = c.derivedFrom || [];
  return cites.some(d => PROFILE_CITATION.test(d)) && cites.every(d => PROFILE_CITATION.test(d) || CONTRACT_CITATION.test(d));
}

/** Whether a spec-only author predicts the case: a probe has no expectations, a generated profile case is graded against the prototype. */
const needsPrediction = c => !c.probe && !isGeneratedProfileCase(c);

/**
 * The request-only form of a case, which a spec-only author is given to predict: no expectation, no citation, no
 * note, and a neutral title (the original often states the expected outcome).
 */
function stripCase(c) {
  const steps = c.steps.map(({ expect, note, ...rest }) => rest);
  const reqs = steps.map(st => (st.http ? `${st.http.method} ${st.http.path}` : st.parallel ? `${st.parallel.length} concurrent requests` : st.query ? 'query' : 'run'));
  return { id: c.id, title: `Predict: ${reqs.join(' → ')}`, ...(c.phase !== undefined ? { phase: c.phase } : {}), ...(c.setup ? { setup: c.setup } : {}), steps };
}

const SKELETON_DESCRIPTION = 'Request-only skeleton for an independent prediction: add "expect" to every step and "derivedFrom" citations to every case, using only SPEC.md, specs/contracts/ and the Equivalence Profile. State the full response: the status, every contractual header the response carries (profile HTTP-10; a header you do not name is predicted absent) and the whole body — never "bodyMatch": "subset". Write {"$unspecified": "<what is missing>"} where those files do not determine a value.';

// Contractual response headers (Equivalence Profile HTTP-10); a project adds its own in oracle.config.json#observedHeaders.
const CONTRACT_HEADERS = ['content-type', 'location', 'etag', 'allow', 'retry-after', 'idempotent-replay'];

const CONTRACT_TARGET = /^(openapi|errors|statecharts|schema|cli|storage|levels|api)\s+(\S+)(?:\s+(\S+))?/;
/** Citation kinds that name a source in the frozen set. A decision row says why and a recording says where from. */
const SOURCE_KINDS = ['section', 'invariant', 'profile', 'contract'];

/**
 * What one derivedFrom entry names: a list of targets, each with a `kind` and a normalized `key`
 * (oracle-standard.md §Citations). Words after the recognized part are free text.
 *   section    SPEC §5.2 · SPEC.md §5.2 · spec/orders.md §5.3
 *   invariant  SPEC V3 · SPEC §8 V3 · V3
 *   profile    profile PAGE-1
 *   contract   openapi createNote 201 · errors NOT_FOUND · statecharts note.publish · schema notes · cli add
 *   decision   DEC007: the reason for a value, never its source (DECISION_LOG.md is outside the frozen set)
 *   recorded   recorded:<target>@<time>: where a value was observed
 *   unknown    anything else: free text, which no tool can check
 */
function citationTargets(d) {
  const s = String(d).trim();
  if (isRecordedCitation(s)) return [{ kind: 'recorded', key: s }];
  let m = /^(DEC\d+)\b/.exec(s);
  if (m) return [{ kind: 'decision', id: m[1], key: m[1] }];
  m = /^profile\s+([A-Z]+-\d+)\b/.exec(s);
  if (m) return [{ kind: 'profile', id: m[1], key: `profile ${m[1]}` }];
  m = /^(?:SPEC(?:\.md)?|(?:specs\/)?(spec\/[\w./-]+\.md))\s+(.+)$/.exec(s);
  if (m || /^V\d+\b/.test(s)) {
    const file = (m && m[1]) || null;
    const rest = m ? m[2] : s;
    const out = [];
    const sec = /§\s*(\d+(?:\.\d+)*)/.exec(rest);
    if (sec) out.push({ kind: 'section', file, n: sec[1], key: `${file || 'SPEC'} §${sec[1]}` });
    for (const v of rest.match(/\bV\d+\b/g) || []) out.push({ kind: 'invariant', id: v, key: `SPEC ${v}` });
    if (out.length) return out;
  }
  m = CONTRACT_TARGET.exec(s);
  if (m) {
    const status = m[3] && /^(?:\d{3}|[1-5]XX|default)$/i.test(m[3]) ? m[3] : null;
    return [{ kind: 'contract', contract: m[1], name: m[2], status, key: `${m[1]} ${m[2]}${status ? ` ${status}` : ''}` }];
  }
  return [{ kind: 'unknown', key: s }];
}

// ========== Spec text parsing ==========

function parseInvariants(text) {
  const ids = new Set();
  for (const m of text.matchAll(/^\s*[-*]\s+(?:\*\*)?(V\d+)\b/gm)) ids.add(m[1]);
  return [...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

function parsePhases(text) {
  return [...new Set([...text.matchAll(/^##\s+Phase\s+(\d+)\b/gm)].map(m => Number(m[1])))].sort((a, b) => a - b);
}

// ========== Stages (compatible with the SDD VS Code extension's numeric state: active stage = lastCompletedStep + 1) ==========

const STAGES = {
  '00': { num: 0, name: '00_backprop' },
  '01': { num: 1, name: '01_brainstorming' },
  '01b': { num: 1, name: '01b_adoption' }, // shares 1 with 01: an alternative entry, stepName tells them apart
  '02': { num: 2, name: '02_prototype' },
  '03': { num: 3, name: '03_hardening' },
  '04': { num: 4, name: '04_writing_implementation_phases' },
  '05': { num: 5, name: '05_development_swarm' },
  '06': { num: 6, name: '06_visual_acceptance_testing' },
  '07': { num: 7, name: '07_verification_before_completion' },
};

function normalizeStage(input) {
  if (input === undefined || input === true) return null;
  const s = String(input).toLowerCase().trim();
  const m = s.match(/^0?([0-7])(b)?(?:_[a-z_]+)?$/);
  if (!m) return null;
  const key = `0${m[1]}${m[2] || ''}`;
  return STAGES[key] ? key : null;
}

module.exports = {
  TOOL_VERSION,
  defaultRoot,
  projectPaths,
  rel,
  isInside,
  parseArgs,
  readJson,
  writeJson,
  logActivity,
  readActivity,
  span,
  runTime,
  jsonType,
  deepEqual,
  escapeRegex,
  validateSchema,
  loadSchema,
  TYPE_PATTERNS,
  ID_TYPES,
  idPattern,
  isPlainObject,
  parseYaml,
  isMatcher,
  isVariableMatcher,
  lintMatchers,
  matchJson,
  plainInteger,
  integersNotPlain,
  variablePathsOf,
  compilePathPattern,
  newGenerator,
  hideEnv,
  renderTemplate,
  renderExpect,
  templateVars,
  interpolateEnv,
  getPath,
  listFiles,
  frozenFiles,
  pipelineFiles,
  pipelineVersion,
  pipelineState,
  pipelineLine,
  hashFile,
  specFiles,
  specText,
  currentLockState,
  manifestHash,
  verifyLock,
  loadCases,
  loadOracleConfig,
  principalErrors,
  stepKind,
  hashTree,
  SWARM_FILE,
  RULINGS_FILE,
  swarmHeadings,
  swarmRounds,
  BASELINE_FILE,
  keepBaseline,
  UI_REFERENCE_SUFFIX,
  uiRecordProblem,
  loadUiReferences,
  compileUiVariableText,
  uiReferenceHash,
  inFrozenSet,
  loadOpenApi,
  deref,
  HTTP_METHODS,
  matchOperation,
  statusCovers,
  isRecordedCitation,
  specCitations,
  isGeneratedProfileCase,
  needsPrediction,
  stripCase,
  SKELETON_DESCRIPTION,
  CONTRACT_HEADERS,
  citationTargets,
  SOURCE_KINDS,
  parseInvariants,
  parsePhases,
  STAGES,
  normalizeStage,
};
