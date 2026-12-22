#!/usr/bin/env node
'use strict';
/**
 * oracle.cjs — the single, implementation-agnostic grader for SDD projects. Zero dependencies (Node.js >= 18).
 *
 *   node specs/.sdd/scripts/oracle.cjs run    [--target default] [--phase N] [--case ID,ID] [--suite S] [--bail]
 *   node specs/.sdd/scripts/oracle.cjs run    --failed [--target default] [--bail]
 *   node specs/.sdd/scripts/oracle.cjs diff   [--a a] [--b b] [--phase N] [--case ID,ID] [--suite S]
 *   node specs/.sdd/scripts/oracle.cjs repeat [--target default] [--twin T] [--phase N] [--case ID,ID] [--suite S]
 *   node specs/.sdd/scripts/oracle.cjs unnoticed [--target default]
 *   node specs/.sdd/scripts/oracle.cjs record --target T --out FILE [--cases-dir DIR] [--case ID,ID] [--suite S]
 *   node specs/.sdd/scripts/oracle.cjs diff-ui --a OBS.jsonl --reference [DIR]
 *   node specs/.sdd/scripts/oracle.cjs diff-ui --a OBS_A.jsonl --b OBS_B.jsonl --b-root DIR
 *   node specs/.sdd/scripts/oracle.cjs reset [--target default]
 *   node specs/.sdd/scripts/oracle.cjs env
 *   node specs/.sdd/scripts/oracle.cjs gen-profile-cases [--out FILE] [--dry-run]
 *   node specs/.sdd/scripts/oracle.cjs gen-probes [--out FILE]
 *   node specs/.sdd/scripts/oracle.cjs mechanical [--target default] [--case ID,ID] [--bail]
 *   node specs/.sdd/scripts/oracle.cjs diff-expect --a DIR|FILE --b DIR|FILE [--label NAME]
 *   node specs/.sdd/scripts/oracle.cjs strip-expect --from DIR|FILE --out DIR
 *   node specs/.sdd/scripts/oracle.cjs demo --keep VERSION [--cases-dir DIR] [--gap MS] [--replace]
 *   node specs/.sdd/scripts/oracle.cjs demo --replay [VERSION] [--target default]
 *   node specs/.sdd/scripts/oracle.cjs demo --show [VERSION]
 *   node specs/.sdd/scripts/oracle.cjs demo --requests FILE [--of VERSION]
 *
 * run    — grade one build against every expectation in specs/fixtures/cases/ (probe cases skipped).
 *          --failed: only the cases that did not pass in the last run on that target. A look while a failure
 *          is being fixed, never evidence: the whole run that follows is.
 * diff   — run the same cases (probes included) against two independent builds and report every
 *          observation that differs outside the declared degrees of freedom.
 * repeat — observe ONE build twice over the same cases (probes included): on one instance, or on two instances
 *          of it with --twin. Reports every observation that differs outside the declared degrees of freedom,
 *          then compares with the observations kept when this lock was last certified (the baseline).
 *          Two observations of one build are not a second build: the report is never L2 evidence.
 * unnoticed — offline, after `repeat`: alter the responses it kept, one thing at a time (a field left out, a value
 *          changed, two items swapped, a header added), and grade each altered copy as `run` grades a response.
 *          Lists every alteration that passes and that SPEC §9 does not declare free: a value a step states
 *          loosely, and what no step that receives such a response states at all.
 * record — characterize an existing build: fill in missing expectations from what it actually does
 *          (adopted codebases, Stage 04). Writes to --out, never into the frozen fixtures.
 * diff-ui — compare UI observations (ARIA snapshots + test ids) recorded by ui-observe.cjs. With --reference: the
 *          observations of ONE build with the captured screen states of the frozen wireframes (`<name>.aria.json`,
 *          default folder specs/wireframes): every captured state must be rendered as it was captured. With --b:
 *          the observations of two builds with each other, every observation point of the suite.
 * reset  — bring a target to the state every case starts from (the `defaultSetup` hooks of oracle.config.json).
 *          The UI captures and the generated UI tests start from it (ui-capture.cjs --reset, ui-observe.cjs).
 * env    — print the frozen build environment (oracle.config.json#buildEnv) as shell exports; every graded
 *          build must be started with it.
 * gen-profile-cases — derive the graded cases that the contracts and the Equivalence Profile decide without SPEC.md
 *               (specs/fixtures/cases/generated-profile.json): routes, validation, idempotency, preconditions, pagination.
 * gen-probes  — derive edge-case probe cases from the OpenAPI contract (specs/fixtures/cases/generated-probes.json).
 *               An operation with `security` is probed as oracle.config.json#principals: every probe as the first
 *               one, and three families more (no credentials, its credential spoiled, the second principal on
 *               what the first one made). A credential is {{$env:NAME}} in a request, read per target.
 * mechanical  — Stage 03, before any case exists: derive the profile cases from the contracts as they are now and
 *               grade the prototype against them. Writes no case, only its report: what the contracts and the
 *               profile decide is checked here, before a Red Team persona looks for it, and again after each round.
 * diff-expect — interpretation diff: compare two independently written sets of expectations for the same
 *          requests. Every disagreement, every value only one side states, every {"$unspecified": ...} and
 *          every uncited case is a gap.
 * strip-expect — write request-only skeletons (no expectations, citations or revealing titles) for
 *          an independent author to predict.
 * demo   — the demo of a project without screens (Stage 02), kept. --keep sends the requests of the demo
 *          (specs/changes/demo/: cases without expectations), prints each with what the prototype answers and keeps
 *          that as a version: specs/logs/demo/<version>.json and .md, what the user was shown. Each case is sent
 *          twice, no sooner than --gap apart: what is another value the second time varies, and only that is held
 *          loosely later. --replay sends the requests of a kept version again and lists every answer that is not
 *          what that version shows (Stage 03, after each round; Stage 04, before the freeze). --show prints a kept
 *          version again and sends nothing. --requests writes its requests as request-only cases, where Stage 04
 *          starts its request design. A version is a working file: never a case of the oracle, never evidence,
 *          outside the frozen set.
 *
 * run, mechanical, diff and repeat end with one line on where the time of the cases went: the setup hooks, a
 * process each, and the steps, which hold what the target took to answer.
 *
 * Global flag: --root <project-dir> (default: three levels above this script).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { performance } = require('perf_hooks');
const crypto = require('crypto');
const L = require('./sdd-lib.cjs');
const profileCases = require('./profile-cases.cjs');
const PR = require('./predictor.cjs');
const A = require('./alterations.cjs');
const DM = require('./demo.cjs');

const USAGE = `Usage:
  oracle.cjs run     [--target default] [--phase N] [--case ID,ID] [--suite S] [--bail] [--verbose]
  oracle.cjs run     --failed [--target default] [--bail] [--verbose]
  oracle.cjs diff    [--a a] [--b b] --b-root DIR [--phase N] [--case ID,ID] [--suite S]
  oracle.cjs repeat  [--target default] [--twin T] [--phase N] [--case ID,ID] [--suite S]
  oracle.cjs unnoticed [--target default]
  oracle.cjs record  --target T --out FILE [--cases-dir DIR] [--case ID,ID] [--suite S]
  oracle.cjs diff-ui --a OBS.jsonl --reference [DIR]
  oracle.cjs diff-ui --a OBS_A.jsonl --b OBS_B.jsonl --b-root DIR
  oracle.cjs reset   [--target default]
  oracle.cjs env
  oracle.cjs gen-profile-cases [--out FILE] [--dry-run]
  oracle.cjs gen-probes  [--out FILE]
  oracle.cjs mechanical [--target default] [--case ID,ID] [--bail] [--verbose]
  oracle.cjs diff-expect --a DIR|FILE --b DIR|FILE [--label NAME]
  oracle.cjs strip-expect --from DIR|FILE --out DIR
  oracle.cjs demo    --keep VERSION [--cases-dir DIR] [--gap MS] [--replace]
  oracle.cjs demo    --replay [VERSION] [--target default]
  oracle.cjs demo    --show [VERSION]
  oracle.cjs demo    --requests FILE [--of VERSION]`;

// Contractual response headers (Equivalence Profile HTTP-10). `diff` compares only these, plus headers a
// step's expectation names and oracle.config.json#observedHeaders; every other header is non-contractual.
const CONTRACT_HEADERS = L.CONTRACT_HEADERS;
/** The contractual response headers of a project: the HTTP-10 set plus the ones SPEC adds (oracle.config.json#observedHeaders). */
const contractualHeaders = cfg => [...new Set([...CONTRACT_HEADERS, ...((cfg && cfg.observedHeaders) || [])])];
const RECORDED_HEADERS = ['content-type', 'location', 'etag', 'retry-after', 'idempotent-replay', 'allow'];

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

function short(v) {
  const s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v);
  if (s === undefined) return 'undefined';
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
}

// ========== Loading ==========

function loadProject(p, casesDir) {
  if (!fs.existsSync(p.oracleConfig)) fail('missing specs/fixtures/oracle.config.json');
  const { cfg, errors } = L.loadOracleConfig(p);
  const loaded = L.loadCases(casesDir ? { ...p, cases: path.resolve(casesDir) } : p);
  const all = [...errors, ...loaded.errors];
  if (all.length) fail(`Invalid fixtures (run \`node specs/.sdd/scripts/sdd.cjs check\` for details):\n  ${all.join('\n  ')}`);
  if (!loaded.cases.length) fail(`no cases in ${casesDir || 'specs/fixtures/cases/'} (browser-only projects are graded by specs/fixtures/ui/ and \`oracle.cjs diff-ui\`)`);
  const variablePaths = (cfg.variablePaths || []).map(L.compilePathPattern);
  return { cfg, cases: loaded.cases, variablePaths };
}

/** Phase of a probe = the earliest phase whose non-probe cases exercise every operation the probe touches. */
function probePhases(p, cases) {
  let ops = [];
  try {
    const manifest = L.readJson(p.manifest);
    if (manifest.artifacts && manifest.artifacts.openapi) ops = L.loadOpenApi(path.join(p.contracts, manifest.artifacts.openapi), p.root).ops;
  } catch { ops = []; }
  const opsOf = c => c.steps.flatMap(s => (s.http ? [s.http] : s.parallel || [])).map(h => L.matchOperation(ops, h.method, h.path)).filter(Boolean);
  const first = new Map();
  for (const c of cases) {
    if (c.probe || c.phase === undefined) continue;
    for (const o of opsOf(c)) first.set(o, Math.min(first.get(o) ?? Infinity, c.phase));
  }
  return c => {
    const touched = opsOf(c);
    return touched.length ? Math.max(...touched.map(o => first.get(o) ?? Infinity)) : Infinity;
  };
}

function selectCases(cases, flags, { includeProbes }, p) {
  let out = cases.filter(c => includeProbes || !c.probe);
  let filtered = false;
  if (flags.phase !== undefined) {
    const n = Number(flags.phase);
    if (!Number.isInteger(n)) fail('--phase must be an integer');
    const phaseOf = p ? probePhases(p, cases) : () => Infinity;
    // Cumulative: earlier phases are regressions. Probes join once every operation they touch has been built.
    out = out.filter(c => (c.probe ? phaseOf(c) <= n : c.phase !== undefined && c.phase <= n));
    filtered = true;
  }
  if (typeof flags.case === 'string') {
    const ids = new Set(flags.case.split(',').map(s => s.trim()));
    out = out.filter(c => ids.has(c.id));
    filtered = true;
  }
  if (typeof flags.suite === 'string') {
    out = out.filter(c => c.suite === flags.suite);
    filtered = true;
  }
  return { selected: out, filtered };
}

function resolveTarget(cfg, name) {
  const t = cfg.targets[name];
  if (!t) fail(`unknown target "${name}" (oracle.config.json targets: ${Object.keys(cfg.targets).join(', ')})`);
  let env;
  let baseUrl;
  try {
    env = { ...process.env, ...L.interpolateEnv(t.env || {}, process.env) };
    baseUrl = t.baseUrl !== undefined ? L.interpolateEnv(t.baseUrl, env).replace(/\/+$/, '') : null;
  } catch (e) {
    fail(`target "${name}": ${e.message}`);
  }
  return { name, env, baseUrl };
}

function lockInfo(p) {
  const v = L.verifyLock(p.root);
  if (!v.exists) return { lockHash: null, lockValid: false, lockVersion: null };
  return { lockHash: v.lock.hash, lockValid: v.valid, lockVersion: v.lock.lockVersion };
}

// ========== Execution ==========

function runCommand(p, def, env, { extraEnv, stdin, timeoutMs, sql } = {}) {
  const fullEnv = { ...env, ...L.interpolateEnv(def.env || {}, env), ...(extraEnv || {}) };
  const cmd = L.interpolateEnv(def.cmd, fullEnv);
  let args = L.interpolateEnv(def.args || [], fullEnv);
  if (sql !== undefined) args = args.map(a => a.split('{{sql}}').join(sql));
  const res = spawnSync(cmd, args, {
    cwd: p.root,
    env: fullEnv,
    input: stdin,
    timeout: timeoutMs || def.timeoutMs || 60000,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw new Error(`${cmd}: ${res.error.code === 'ETIMEDOUT' ? 'timed out' : res.error.message}`);
  return { exitCode: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

/**
 * Whether a number is held to how it is written (profile SER-15: an integer in plain digits). A project that
 * overrides the rule (contracts/manifest.json#profileOverrides, SPEC §11) writes its numbers its own way: the
 * oracle then keeps no form, and run, diff, repeat and unnoticed compare every number by its value alone.
 */
let plainIntegers = true;
function readOverrides(p) {
  try { plainIntegers = !(L.readJson(p.manifest).profileOverrides || []).some(o => L.isPlainObject(o) && o.rule === 'SER-15'); } catch { plainIntegers = true; }
}
/** The integers of a JSON text that are not written in plain digits, by their place below the root; null where there is none. */
function writtenIn(text) {
  if (!plainIntegers) return null;
  try { return L.integersNotPlain(text); } catch { return null; }
}
/** The same under the name a comparison gives the root (`body`, `stdoutJson`, `$`); null where no form is held. */
const writtenUnder = (written, root) => (plainIntegers && L.isPlainObject(written) ? Object.fromEntries(Object.entries(written).map(([place, text]) => [root + place, text])) : null);
const writtenAs = (map, at) => (map && Object.prototype.hasOwnProperty.call(map, at) ? map[at] : undefined);

function normalizeContentType(v) {
  // JSON has no charset parameter semantics (RFC 8259); treat "; charset=utf-8" as absent.
  return String(v).toLowerCase().replace(/\s*;\s*charset=utf-8\s*$/, '').trim();
}

/**
 * One HTTP exchange on a fresh connection (no keep-alive: a server closing an idle socket while the
 * client reuses it causes spurious resets) with no Accept-Encoding (no transparent compression).
 */
function httpStep(target, req, timeoutMs) {
  if (!target.baseUrl) return Promise.reject(new Error(`target "${target.name}" has no baseUrl`));
  const qs = req.query ? `?${new URLSearchParams(Object.entries(req.query).map(([k, v]) => [k, String(v)]))}` : '';
  const headers = { ...(req.headers || {}) };
  let body;
  if (req.rawBody !== undefined) body = req.rawBody;
  else if (req.body !== undefined) {
    body = JSON.stringify(req.body);
    if (!Object.keys(headers).some(h => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  }
  if (body !== undefined) headers['Content-Length'] = Buffer.byteLength(body);
  const url = new URL(target.baseUrl + req.path + qs);
  const lib = url.protocol === 'https:' ? require('https') : require('http');
  return new Promise((resolve, reject) => {
    const r = lib.request(url, { method: req.method, headers, agent: false, timeout: timeoutMs }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        const h = {};
        for (const [k, v] of Object.entries(res.headers)) {
          const val = Array.isArray(v) ? v.join(', ') : String(v);
          h[k] = k === 'content-type' ? normalizeContentType(val) : val;
        }
        let parsed = text === '' ? null : text;
        let written = null;
        if (text !== '' && /json/.test(h['content-type'] || '')) {
          try { parsed = JSON.parse(text); written = writtenIn(text); } catch { parsed = text; }
        }
        const answered = { status: res.statusCode, headers: h, body: parsed };
        // How the body wrote each integer that it did not write in plain digits (SER-15). It is part of the
        // observation: compared, kept and copied with it, and absent where every integer is plain.
        if (written) answered.written = written;
        // What the response carried, byte for byte, for whoever keeps an answer as it was sent (demo). No part of
        // the observation: it is not compared, not written and not copied with it.
        Object.defineProperty(answered, 'raw', { value: raw, enumerable: false });
        resolve(answered);
      });
      res.on('error', e => reject(new Error(`${req.method} ${req.path}: ${e.code || e.message}`)));
    });
    r.on('timeout', () => r.destroy(Object.assign(new Error(`timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' })));
    r.on('error', e => reject(new Error(`${req.method} ${req.path}: ${e.code === 'ETIMEDOUT' ? `timed out after ${timeoutMs}ms` : e.code || e.message}`)));
    if (body !== undefined) r.write(body);
    r.end();
  });
}

async function waitReady(cfg, target) {
  const r = cfg.readiness;
  if (!r || !r.http || !target.baseUrl) return;
  const deadline = Date.now() + (r.timeoutMs || 30000);
  const want = r.http.expectStatus || 200;
  let last = 'no response';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(target.baseUrl + r.http.path, { method: r.http.method || 'GET', signal: AbortSignal.timeout(2000) });
      if (res.status === want) return;
      last = `status ${res.status}`;
    } catch (e) {
      last = (e.cause && e.cause.code) || e.message;
    }
    await new Promise(res => setTimeout(res, 500));
  }
  fail(`target "${target.name}" not ready at ${target.baseUrl}${r.http.path} (${last})`);
}

async function executeStep(p, cfg, target, step, vars, gen) {
  const timeoutMs = cfg.timeoutMs || 10000;
  if (step.http) {
    return { kind: 'http', obs: await httpStep(target, L.renderTemplate(step.http, vars, gen), timeoutMs) };
  }
  if (step.parallel) {
    // Requests are sent concurrently; responses are kept in request order.
    const reqs = L.renderTemplate(step.parallel, vars, gen);
    return { kind: 'parallel', obs: { responses: await Promise.all(reqs.map(r => httpStep(target, r, timeoutMs))) } };
  }
  if (step.query) {
    if (!cfg.adapters || !cfg.adapters.sql) throw new Error('query step without adapters.sql');
    const sql = L.renderTemplate(step.query.sql, vars, gen);
    const res = runCommand(p, cfg.adapters.sql, target.env, { sql, timeoutMs });
    if (res.exitCode !== 0) throw new Error(`sql adapter exited ${res.exitCode}: ${res.stderr.trim().slice(0, 300)}`);
    let rows;
    try { rows = JSON.parse(res.stdout.trim() || '[]'); } catch { throw new Error(`sql adapter did not print a JSON array: ${short(res.stdout)}`); }
    if (!Array.isArray(rows)) throw new Error('sql adapter must print a JSON array of rows');
    return { kind: 'query', obs: { rows } };
  }
  const run = L.renderTemplate(step.run, vars, gen);
  const res = runCommand(p, { cmd: run.cmd, args: run.args || [] }, target.env, { extraEnv: run.env, stdin: run.stdin, timeoutMs: run.timeoutMs || timeoutMs });
  let stdoutJson;
  try { stdoutJson = JSON.parse(res.stdout); } catch { stdoutJson = undefined; }
  const written = stdoutJson === undefined ? null : writtenIn(res.stdout);
  return { kind: 'run', obs: { exitCode: res.exitCode, stdout: res.stdout, stderr: res.stderr, stdoutJson, ...(written ? { written } : {}) } };
}

/**
 * One http response against its expectation. Headers are stated as a set, as a body is matched exactly: where
 * the expectation has `headers`, every contractual header the response carries is named there (profile HTTP-10:
 * each appears where its rule requires and nowhere else). An expectation without `headers` says nothing about them.
 */
function assertHttp(exp, obs, out, contractual, prefix = '') {
  const opts = { mode: exp.bodyMatch || 'exact', written: writtenUnder(obs.written, `${prefix}body`) };
  const one = (e, actual, at) => L.matchJson(e, actual, opts, prefix + at, out);
  if (exp.status !== undefined) one(exp.status, obs.status, 'status');
  const named = new Set();
  for (const [h, e] of Object.entries(exp.headers || {})) {
    const name = h.toLowerCase();
    named.add(name);
    const present = Object.prototype.hasOwnProperty.call(obs.headers, name);
    if (L.isMatcher(e) && e.$absent) {
      if (present) out.push({ path: `${prefix}headers.${name}`, reason: 'expected header to be absent', actual: obs.headers[name] });
      continue;
    }
    if (!present) { out.push({ path: `${prefix}headers.${name}`, reason: 'missing header', expected: e }); continue; }
    one(name === 'content-type' && typeof e === 'string' ? normalizeContentType(e) : e, obs.headers[name], `headers.${name}`);
  }
  if (exp.headers !== undefined) {
    for (const name of contractual) {
      if (named.has(name) || !Object.prototype.hasOwnProperty.call(obs.headers, name)) continue;
      out.push({ path: `${prefix}headers.${name}`, reason: 'contractual header the expectation does not name (HTTP-10: it appears only where its rule requires)', actual: obs.headers[name] });
    }
  }
  if ('body' in exp) {
    if (L.isMatcher(exp.body) && exp.body.$absent) {
      if (obs.body !== null) out.push({ path: `${prefix}body`, reason: 'expected no body', actual: obs.body });
    } else one(exp.body, obs.body, 'body');
  }
  return out;
}

/**
 * Order-insensitive assignment of expected responses to observed ones (backtracking; n <= 8): the response each
 * expectation takes, or null where there is no such assignment.
 */
function assignResponses(expList, responses, contractual) {
  const used = new Array(responses.length).fill(false);
  const taken = [];
  const tryFrom = i => {
    if (i === expList.length) return true;
    for (let j = 0; j < responses.length; j++) {
      if (used[j] || assertHttp(expList[i], responses[j], [], contractual).length) continue;
      used[j] = true;
      taken[i] = j;
      if (tryFrom(i + 1)) return true;
      used[j] = false;
    }
    return false;
  };
  return tryFrom(0) ? taken : null;
}
/** Where an observed step wrote an integer another way than in plain digits: [the path a failure names, the number as written]. */
function writtenPlaces(s) {
  const under = (obs, root) => Object.entries(writtenUnder(obs && obs.written, root) || {});
  if (s.kind === 'http') return under(s.obs, 'body');
  if (s.kind === 'parallel') return s.obs.responses.flatMap((r, j) => under(r, `responses[${j}].body`));
  return s.kind === 'run' ? under(s.obs, 'stdoutJson') : [];
}

function assertStep(kind, expect, obs, vars, gen, contractual) {
  const exp = L.renderExpect(expect, vars, gen);
  const opts = { mode: exp.bodyMatch || 'exact' };
  const out = [];
  const one = (e, actual, at) => L.matchJson(e, actual, opts, at, out);
  if (kind === 'parallel') {
    const expList = exp.responses || [];
    if (expList.length !== obs.responses.length) out.push({ path: 'responses', reason: `expected ${expList.length} responses, got ${obs.responses.length}` });
    else if (!assignResponses(expList, obs.responses, contractual)) {
      // The answers may match in everything but how an integer is written (SER-15): that is said where it is,
      // on the first assignment that holds by value. Every such assignment has one: none holds with the forms.
      const byValue = obs.responses.some(r => r.written) ? assignResponses(expList, obs.responses.map(r => ({ ...r, written: null })), contractual) : null;
      if (byValue) byValue.forEach((j, i) => assertHttp(expList[i], obs.responses[j], out, contractual, `responses[${j}].`));
      else out.push({ path: 'responses', reason: 'no order-insensitive assignment of responses matches the expectations', actual: obs.responses.map(r => ({ status: r.status, body: r.body })) });
    }
    return out;
  }
  if (kind === 'http') assertHttp(exp, obs, out, contractual);
  else if (kind === 'query') {
    if ('rows' in exp) one(exp.rows, obs.rows, 'rows');
  } else {
    if (exp.exitCode !== undefined) one(exp.exitCode, obs.exitCode, 'exitCode');
    if ('stdout' in exp) one(exp.stdout, obs.stdout, 'stdout');
    if ('stderr' in exp) one(exp.stderr, obs.stderr, 'stderr');
    if ('stdoutJson' in exp) {
      if (obs.stdoutJson === undefined) out.push({ path: 'stdoutJson', reason: 'stdout is not valid JSON', actual: obs.stdout });
      else L.matchJson(exp.stdoutJson, obs.stdoutJson, { ...opts, written: writtenUnder(obs.written, 'stdoutJson') }, 'stdoutJson', out);
    }
  }
  return out;
}

function capture(step, obs, vars) {
  for (const [name, expr] of Object.entries(step.capture || {})) {
    const v = L.getPath(obs, expr);
    if (v === undefined) throw new Error(`capture ${name}: "${expr}" not found in the observation`);
    vars[name] = v;
  }
}

/**
 * The environment variables the selected cases send ({{$env:NAME}}, a credential as a rule) that a target does
 * not have: said once, before the cases that would each end in the same error.
 */
function warnUnsetEnv(selected, ...targets) {
  const sent = new Map();
  for (const c of selected) {
    for (const name of new Set([...JSON.stringify(c.steps).matchAll(/\{\{\s*\$env:([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map(m => m[1]))) sent.set(name, (sent.get(name) || 0) + 1);
  }
  for (const t of targets) {
    const missing = [...sent.keys()].filter(name => t.env[name] === undefined && process.env[name] === undefined).sort();
    if (missing.length) console.log(`⚠ not set in the environment of target "${t.name}": ${missing.map(name => `${name} (sent by ${sent.get(name)} case(s))`).join(', ')}. Each of those cases ends in an error. A variable that oracle.config.json#principals names holds the credential of that principal: set it where the oracle runs, or for this target alone in targets.${t.name}.env`);
  }
}

/**
 * Where the time of the cases goes. A setup hook is a process the oracle starts before a case; a step is a request,
 * a query or a command, and its time is what the target took to answer: in an http build that is started as
 * `buildEnv` says, the delay of ENV-5 on every write that passes validation is in it.
 */
const SPENT = { setup: { n: 0, ms: 0 }, step: { n: 0, ms: 0 } };
const spend = (kind, since) => { SPENT[kind].n++; SPENT[kind].ms += performance.now() - since; };
const took = L.runTime;
/**
 * The line a command ends with. `what`: the cases it ran, as it counts them; `began`: performance.now() before the
 * first. The delay is named as `buildEnv` has it: what the build was started with is not something the oracle sees.
 */
function spentLine(cfg, what, began) {
  const delay = Number(L.isPlainObject(cfg.buildEnv) ? cfg.buildEnv.SDD_MUTATION_DELAY_MS : NaN);
  return `time: ${took(performance.now() - began)} for ${what}: ${took(SPENT.setup.ms)} in ${SPENT.setup.n} setup hook(s), a process each, and ${took(SPENT.step.ms)} in ${SPENT.step.n} step(s)${delay > 0 ? `; started as buildEnv says, the build waits ${delay} ms on every write that passes validation (SDD_MUTATION_DELAY_MS, ENV-5)` : ''}`;
}

/** mode: 'assert' (stop at first failing step) | 'observe' (no assertions; for diff/record). */
async function runCase(p, cfg, target, c, mode, gen) {
  const result = { id: c.id, title: c.title, suite: c.suite, phase: c.phase, status: 'pass', failures: [], steps: [] };
  const vars = {};
  // {{$env:NAME}} is read as the target has it: its own `env` over the environment of this command. Kept out of
  // whatever is written of a generator: an environment holds credentials.
  Object.defineProperty(gen, 'env', { value: target.env, enumerable: false, configurable: true, writable: true });
  try {
    for (const h of c.setup || cfg.defaultSetup || []) {
      const began = performance.now();
      const res = runCommand(p, cfg.hooks[h], target.env);
      spend('setup', began);
      if (res.exitCode !== 0) throw new Error(`setup hook "${h}" exited ${res.exitCode}: ${res.stderr.trim().slice(0, 300)}`);
    }
    for (let i = 0; i < c.steps.length; i++) {
      const step = c.steps[i];
      const before = { ...vars };
      const began = performance.now();
      let done;
      // A step that ends in an error took its time too: a target that does not answer is waited for.
      try { done = await executeStep(p, cfg, target, step, vars, gen); } finally { spend('step', began); }
      const { kind, obs } = done;
      const entry = { kind, obs, before, after: before, step };
      result.steps.push(entry);
      if (mode === 'assert' && step.expect) {
        const failures = assertStep(kind, step.expect, obs, vars, gen, contractualHeaders(cfg));
        if (failures.length) {
          result.status = 'fail';
          result.failures = failures.map(f => ({ step: i + 1, stepId: step.id || null, ...f }));
          break;
        }
      }
      capture(step, obs, vars);
      entry.after = { ...vars };
    }
  } catch (e) {
    result.status = 'error';
    // An error names the request it is about, and a request can carry a credential in its path: named, never printed.
    result.error = L.hideEnv(e.message, gen);
  }
  result.vars = vars;
  return result;
}

// ========== run ==========

/** Grade the selected cases on one target: one line per case, one per failure. `--bail` stops at the first case that does not pass. */
async function gradeCases(p, cfg, target, selected, flags) {
  const results = [];
  for (const c of selected) {
    const r = await runCase(p, cfg, target, c, 'assert', L.newGenerator());
    results.push(r);
    const mark = r.status === 'pass' ? '✓' : r.status === 'fail' ? '✗' : '!';
    console.log(`${mark} ${r.id} ${r.title}`);
    if (r.status === 'error') console.log(`    error: ${r.error}`);
    for (const f of r.failures) {
      console.log(`    step ${f.step}${f.stepId ? ` (${f.stepId})` : ''} ${f.path}: ${f.reason}${'expected' in f ? `; expected ${short(f.expected)}` : ''}${'actual' in f ? `; got ${short(f.actual)}` : ''}`);
    }
    if (flags.verbose && r.status !== 'pass') {
      const last = r.steps[r.steps.length - 1];
      if (last) console.log(`    observation: ${short(last.obs)}`);
    }
    if (flags.bail && r.status !== 'pass') break;
  }
  return results;
}

/**
 * `run --failed`: of the cases `run` grades, the ones that did not pass in the last run on this target, in the order
 * the oracle runs them. That run is what specs/logs/oracle/run-<target>.json holds, whole or not: a rerun that still
 * fails leaves the next one what is left to fix. [] when that run left nothing to rerun.
 */
function failedBefore(p, target, cases) {
  const file = path.join(p.oracleLogs, `run-${target.name}.json`);
  let last = null;
  try { last = L.readJson(file); } catch { /* no run yet, or a report that cannot be read: refused below */ }
  if (!L.isPlainObject(last) || !Array.isArray(last.results)) fail(`--failed reruns the cases that did not pass in the last run on "${target.name}", and ${L.rel(p.root, file)} holds no run: run without --failed first`);
  const not = last.results.filter(r => L.isPlainObject(r) && r.status !== 'pass').map(r => String(r.id));
  const when = `the last run on "${target.name}" (${typeof last.finishedAt === 'string' ? last.finishedAt : 'no date'}, ${last.results.length} case(s))`;
  if (!not.length) {
    console.log(`nothing to rerun: every case of ${when} passed`);
    return [];
  }
  const again = cases.filter(c => not.includes(c.id));
  const gone = not.filter(id => !again.some(c => c.id === id));
  const some = ids => (ids.length > 5 ? `${ids.slice(0, 5).join(', ')} + ${ids.length - 5} more` : ids.join(', '));
  if (!again.length) fail(`--failed: none of the ${not.length} case(s) that did not pass in ${when} is among the cases now (${some(gone)}): run without --failed`);
  console.log(`--failed: the ${again.length} case(s) that did not pass in ${when}${gone.length ? `; no longer among the cases: ${some(gone)}` : ''}`);
  return again;
}

async function cmdRun(p, args) {
  const { cfg, cases } = loadProject(p);
  const failedOnly = args.flags.failed !== undefined;
  if (failedOnly && args.flags.failed !== true) fail(`--failed takes no value ("${args.flags.failed}"): it reruns what did not pass in the last run on the target. To name cases: --case ID,ID`);
  const named = ['phase', 'case', 'suite'].filter(f => args.flags[f] !== undefined);
  if (failedOnly && named.length) fail(`--failed takes its cases from the last run on the target: leave out ${named.map(f => `--${f}`).join(' and ')}`);
  const picked = selectCases(cases, args.flags, { includeProbes: false });
  if (!picked.selected.length) fail('no cases selected');
  const target = resolveTarget(cfg, typeof args.flags.target === 'string' ? args.flags.target : 'default');
  const selected = failedOnly ? failedBefore(p, target, picked.selected) : picked.selected;
  if (!selected.length) return 0;
  const filtered = picked.filtered || failedOnly;
  const lock = lockInfo(p);
  if (!lock.lockHash) console.log('⚠ no spec.lock.json yet: results cannot serve as stage evidence until the frozen set is locked');
  else if (!lock.lockValid) console.log('⚠ frozen set modified since the last freeze: results will not count as evidence (sdd.cjs verify)');
  warnUnsetEnv(selected, target);
  await waitReady(cfg, target);
  const startedAt = new Date().toISOString();
  const began = performance.now();
  const results = await gradeCases(p, cfg, target, selected, args.flags);
  const time = spentLine(cfg, `${results.length} case(s)`, began);
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'run',
    target: target.name,
    baseUrl: target.baseUrl,
    ...lock,
    // Binds the run to the exact oracle it graded (the only binding available before the first freeze).
    fixturesHash: fs.existsSync(p.cases) ? L.hashTree(p.cases) : null,
    filtered: filtered || !!args.flags.bail,
    filters: { phase: args.flags.phase, case: args.flags.case, suite: args.flags.suite, failed: failedOnly || undefined },
    startedAt,
    finishedAt: new Date().toISOString(),
    total: selected.length,
    passed: results.filter(r => r.status === 'pass').length,
    failed: results.filter(r => r.status === 'fail').length,
    errored: results.filter(r => r.status === 'error').length,
    results: results.map(({ steps, vars, ...r }) => r),
  };
  const out = path.join(p.oracleLogs, `run-${target.name}.json`);
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'run', { on: target.name, filtered: report.filtered, cases: report.total, failing: report.failed + report.errored });
  console.log(`\n${report.passed}/${report.total} passed, ${report.failed} failed, ${report.errored} errored on "${target.name}"${filtered ? ' (filtered run: not stage evidence)' : ''} → ${L.rel(p.root, out)}`);
  console.log(time);
  return report.failed || report.errored ? 1 : 0;
}

// ========== diff ==========

function normalizeWithVars(s, vars) {
  let out = s;
  const entries = Object.entries(vars)
    .filter(([, v]) => typeof v === 'string' && v.length >= 4)
    .sort((a, b) => b[1].length - a[1].length);
  for (const [k, v] of entries) out = out.split(v).join(`{{${k}}}`);
  return out;
}

// Server-generated UUIDs in headers (e.g. Location of a new resource) are declared variable by profile SER-3.
// Bodies are NOT normalized this way: there, an id is compared through captured variables or variablePaths.
const ANY_UUID_G = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const ISO_G = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})/g;
const ISO_ONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
/**
 * The captured variables a declared-variable value names: those whose value it is, whole. A longer string that
 * contains a captured id (a cursor one build writes in clear and another encodes, a link) is an opaque value.
 * A captured timestamp names a moment, not an entity: whether a later timestamp of the same build equals it
 * depends on when the steps ran (two steps on either side of an ENV-6 truncation boundary differ, two steps
 * inside one do not).
 */
function entitiesNamed(value, vars) {
  if (ISO_ONE.test(value)) return '';
  return Object.keys(vars).filter(k => vars[k] === value).sort().join(',');
}
function normalizeHeader(v, vars) {
  return normalizeWithVars(v, vars).replace(ANY_UUID_G, '<uuid>');
}

function diffJson(a, b, at, ctx, out) {
  const masked = ctx.exact.has(at) || ctx.patterns.some(re => re.test(at));
  const ta = L.jsonType(a);
  const tb = L.jsonType(b);
  if (masked) {
    if (ta !== tb) { out.push({ path: at, reason: `type differs on a declared-variable field (${ta} vs ${tb})`, a, b }); return; }
    // A declared-variable value may differ, but if it names a captured entity both builds must name the same one
    // (otherwise masking $..id would hide e.g. a list returned in a different order).
    if (ta === 'string' && entitiesNamed(a, ctx.varsA) !== entitiesNamed(b, ctx.varsB)) {
      out.push({ path: at, reason: 'declared-variable field refers to different entities', a, b });
    }
    // The value of a declared-variable number may differ. That an integer is written as one may not (SER-15):
    // where both values are integers, and one build wrote its own in plain digits and the other did not.
    if (ta === 'number' && Number.isSafeInteger(a) && Number.isSafeInteger(b) && (writtenAs(ctx.writtenA, at) === undefined) !== (writtenAs(ctx.writtenB, at) === undefined)) {
      out.push({ path: at, reason: 'declared-variable number is written in plain digits by one of the two only (SER-15)', a: writtenAs(ctx.writtenA, at) || String(a), b: writtenAs(ctx.writtenB, at) || String(b) });
    }
    return;
  }
  if (ta !== tb) { out.push({ path: at, reason: `type differs (${ta} vs ${tb})`, a, b }); return; }
  if (ta === 'array') {
    if (a.length !== b.length) { out.push({ path: at, reason: `length differs (${a.length} vs ${b.length})`, a, b }); return; }
    a.forEach((x, i) => diffJson(x, b[i], `${at}[${i}]`, ctx, out));
    return;
  }
  if (ta === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const ina = Object.prototype.hasOwnProperty.call(a, k);
      const inb = Object.prototype.hasOwnProperty.call(b, k);
      if (!ina || !inb) out.push({ path: `${at}.${k}`, reason: `property only in ${ina ? 'A' : 'B'}`, a: a[k], b: b[k] });
      else diffJson(a[k], b[k], `${at}.${k}`, ctx, out);
    }
    return;
  }
  if (ta === 'string') {
    if (normalizeWithVars(a, ctx.varsA) !== normalizeWithVars(b, ctx.varsB)) out.push({ path: at, reason: 'value differs', a, b });
    return;
  }
  if (a !== b) out.push({ path: at, reason: 'value differs', a, b });
  // One value, written two ways: A and B are the number as each wrote it (SER-15).
  else if (ta === 'number' && writtenAs(ctx.writtenA, at) !== writtenAs(ctx.writtenB, at)) {
    out.push({ path: at, reason: 'the number is written differently (SER-15)', a: writtenAs(ctx.writtenA, at) || String(a), b: writtenAs(ctx.writtenB, at) || String(b) });
  }
}

/** Stable, key-sorted JSON with declared degrees of freedom masked, for pairing concurrent responses. */
function canonicalMasked(v, at, patterns) {
  if (patterns.some(re => re.test(at))) return '"<var>"';
  if (Array.isArray(v)) return `[${v.map((x, i) => canonicalMasked(x, `${at}[${i}]`, patterns)).join(',')}]`;
  if (L.isPlainObject(v)) return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonicalMasked(v[k], `${at}.${k}`, patterns)}`).join(',')}}`;
  if (typeof v === 'string') return JSON.stringify(v.replace(ANY_UUID_G, '<uuid>').replace(ISO_G, '<datetime>'));
  return JSON.stringify(v);
}

function canonicalResponseKey(r, patterns) {
  return `${r.status} ${canonicalMasked(r.body, '$', patterns)}`;
}

function diffStep(sa, sb, variablePaths, observedHeaders) {
  const out = [];
  if (sa.kind === 'parallel') {
    // Concurrent responses are compared as a multiset: sort each build's responses canonically, then pair them.
    const key = r => canonicalResponseKey(r, variablePaths);
    const ra = [...sa.obs.responses].sort((x, y) => key(x).localeCompare(key(y)));
    const rb = [...sb.obs.responses].sort((x, y) => key(x).localeCompare(key(y)));
    if (ra.length !== rb.length) return [{ where: 'responses', path: 'responses', reason: `response count differs (${ra.length} vs ${rb.length})` }];
    ra.forEach((r, i) => {
      const pa = { kind: 'http', obs: r, after: sa.after, step: { expect: {} } };
      const pb = { kind: 'http', obs: rb[i], after: sb.after, step: { expect: {} } };
      for (const d of diffStep(pa, pb, variablePaths, observedHeaders)) out.push({ ...d, where: `responses[${i}].${d.where}` });
    });
    return out;
  }
  const expect = sa.step.expect || {};
  // Normalize with variables captured up to and including this step (e.g. the id of the resource just created).
  const ctx = exactPaths => ({ exact: exactPaths, patterns: variablePaths, varsA: sa.after, varsB: sb.after, writtenA: writtenUnder(sa.obs.written, '$'), writtenB: writtenUnder(sb.obs.written, '$') });
  const tag = (where, list) => list.map(d => ({ where, ...d }));
  if (sa.kind === 'http') {
    if (sa.obs.status !== sb.obs.status) out.push({ where: 'status', path: 'status', reason: 'status differs', a: sa.obs.status, b: sb.obs.status });
    const expHeaders = Object.fromEntries(Object.entries(expect.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    for (const h of new Set([...observedHeaders, ...Object.keys(expHeaders)])) {
      if (sa.obs.headers[h] === undefined && sb.obs.headers[h] === undefined) continue;
      const va = sa.obs.headers[h];
      const vb = sb.obs.headers[h];
      // A variable matcher declares the value of a header free, not its presence.
      if (va === undefined || vb === undefined) out.push({ where: 'header', path: h, reason: `header only in ${va === undefined ? 'B' : 'A'}`, a: va, b: vb });
      else if (!L.isVariableMatcher(expHeaders[h]) && normalizeHeader(va, sa.after) !== normalizeHeader(vb, sb.after)) out.push({ where: 'header', path: h, reason: 'header differs', a: va, b: vb });
    }
    const d = [];
    diffJson(sa.obs.body, sb.obs.body, '$', ctx(L.variablePathsOf(expect.body === undefined ? null : expect.body)), d);
    out.push(...tag('body', d));
  } else if (sa.kind === 'query') {
    const d = [];
    diffJson(sa.obs.rows, sb.obs.rows, '$', ctx(L.variablePathsOf(expect.rows === undefined ? null : expect.rows)), d);
    out.push(...tag('rows', d));
  } else {
    if (sa.obs.exitCode !== sb.obs.exitCode) out.push({ where: 'exitCode', path: 'exitCode', reason: 'exit code differs', a: sa.obs.exitCode, b: sb.obs.exitCode });
    if (sa.obs.stdoutJson !== undefined && sb.obs.stdoutJson !== undefined) {
      const d = [];
      diffJson(sa.obs.stdoutJson, sb.obs.stdoutJson, '$', ctx(L.variablePathsOf(expect.stdoutJson === undefined ? null : expect.stdoutJson)), d);
      out.push(...tag('stdoutJson', d));
    } else if (!L.isVariableMatcher(expect.stdout) && normalizeWithVars(sa.obs.stdout, sa.after) !== normalizeWithVars(sb.obs.stdout, sb.after)) {
      out.push({ where: 'stdout', path: 'stdout', reason: 'stdout differs', a: sa.obs.stdout, b: sb.obs.stdout });
    }
    // stderr is diagnostic free text (Equivalence Profile CLI-3) and is not compared.
  }
  return out;
}

async function cmdDiff(p, args) {
  const { cfg, cases, variablePaths } = loadProject(p);
  const { selected, filtered } = selectCases(cases, args.flags, { includeProbes: true }, p);
  if (!selected.length) fail('no cases selected');
  const bLock = bLockInfo(p, args);
  const A = resolveTarget(cfg, typeof args.flags.a === 'string' ? args.flags.a : 'a');
  const B = resolveTarget(cfg, typeof args.flags.b === 'string' ? args.flags.b : 'b');
  if (sameInstance(A, B)) fail(`targets "${A.name}" and "${B.name}" resolve to the same build (${A.baseUrl}); point them at two independent builds (to observe one build twice: oracle.cjs repeat)`);
  const observedHeaders = contractualHeaders(cfg);
  const lock = lockInfo(p);
  warnUnsetEnv(selected, A, B);
  await waitReady(cfg, A);
  await waitReady(cfg, B);
  const startedAt = new Date().toISOString();
  const began = performance.now();
  const divergences = [];
  const errors = [];
  let divergentCases = 0;
  for (const c of selected) {
    const genA = L.newGenerator();
    const ra = await runCase(p, cfg, A, c, 'observe', genA);
    const genB = { named: genA.named, seq: genA.seq, idx: 0, replay: true }; // identical generated inputs
    const rb = await runCase(p, cfg, B, c, 'observe', genB);
    if (ra.status === 'error' || rb.status === 'error') {
      // A step that errors on one build but not the other is itself a divergence of observable behavior.
      errors.push({ case: c.id, a: ra.error || null, b: rb.error || null });
      console.log(`! ${c.id} ${c.title}\n    A: ${ra.error || 'ok'}\n    B: ${rb.error || 'ok'}`);
      continue;
    }
    const caseDivs = diffRuns(c, ra, rb, variablePaths, observedHeaders);
    if (caseDivs.length) {
      divergentCases++;
      divergences.push(...caseDivs);
      console.log(`≠ ${c.id} ${c.title}`);
      for (const d of caseDivs) console.log(`    step ${d.step} ${d.where} ${d.path}: ${d.reason}; A=${short(d.a)} B=${short(d.b)}`);
    } else {
      console.log(`= ${c.id} ${c.title}`);
    }
  }
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'diff',
    a: A.name,
    b: B.name,
    aBaseUrl: A.baseUrl,
    bBaseUrl: B.baseUrl,
    ...lock,
    ...bLock,
    filtered,
    filters: { phase: args.flags.phase, case: args.flags.case, suite: args.flags.suite },
    startedAt,
    finishedAt: new Date().toISOString(),
    totalCases: selected.length,
    divergentCases,
    errored: errors.length,
    divergences,
    errors,
  };
  const out = path.join(p.oracleLogs, `diff-${A.name}-${B.name}.json`);
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'diff', { on: `${A.name}, ${B.name}`, filtered: !!filtered, cases: selected.length, failing: divergentCases + errors.length });
  console.log(`\n${selected.length} case(s): ${divergentCases} divergent, ${errors.length} errored → ${L.rel(p.root, out)}`);
  console.log(spentLine(cfg, `${selected.length} case(s), each on "${A.name}" and on "${B.name}"`, began));
  if (divergentCases || errors.length) console.log('Every divergence is an unconstrained degree of freedom: route to Stage 00 (class C, spec gap).');
  return divergentCases || errors.length ? 1 : 0;
}

function bLockInfo(p, args) {
  if (typeof args.flags['b-root'] !== 'string') {
    console.log('⚠ no --b-root: build B\'s workspace lock is unknown, so this diff cannot serve as L2 evidence');
    return { bRoot: null, bLockHash: null, bLockValid: false };
  }
  const bRoot = path.resolve(args.flags['b-root']);
  // The lock of this workspace always equals itself: it would make two instances of build A look like a second build.
  if (bRoot === path.resolve(p.root)) fail('--b-root is this workspace. Build B lives in its own exported workspace (sdd.cjs export); two instances of one build are not a second build. To observe one build twice: oracle.cjs repeat [--twin <target>]');
  const v = L.verifyLock(bRoot);
  return { bRoot, bLockHash: v.exists ? v.lock.hash : null, bLockValid: v.valid };
}

// ========== repeat ==========

function sameInstance(a, b) {
  return a.baseUrl === b.baseUrl && JSON.stringify(a.env) === JSON.stringify(b.env);
}

/** Every difference between two observation runs of one case, outside the declared degrees of freedom. */
function diffRuns(c, ra, rb, variablePaths, observedHeaders) {
  const out = [];
  for (let i = 0; i < Math.min(ra.steps.length, rb.steps.length); i++) {
    for (const d of diffStep(ra.steps[i], rb.steps[i], variablePaths, observedHeaders)) out.push({ case: c.id, step: i + 1, ...d });
  }
  return out;
}

/**
 * The observations kept when this build was last certified (sdd.cjs transition --completed 07), if this run can be
 * compared with them: same intact lock, same target. Across a change of the frozen set the cases themselves are
 * the regression guard, so a baseline of another lock is not compared.
 */
function loadBaseline(p, lock, target) {
  const file = path.join(p.oracleLogs, L.BASELINE_FILE);
  if (!fs.existsSync(file)) return { base: null, why: `no baseline to compare with: ${L.rel(p.root, file)} does not exist (the certification, sdd.cjs transition --completed 07, writes it)` };
  let base;
  try { base = L.readJson(file); } catch (e) { return { base: null, why: `baseline not compared: ${L.rel(p.root, file)} is unreadable (${e.message})` }; }
  if (!lock.lockHash || !lock.lockValid) return { base: null, why: 'baseline not compared: the frozen set is not on an intact lock' };
  if (base.lockHash !== lock.lockHash) return { base: null, why: `baseline not compared: it belongs to lock ${String(base.lockHash).slice(0, 12)}, and the frozen set changed since (across that change the cases are the regression guard)` };
  if (base.target !== target.name) return { base: null, why: `baseline not compared: it was observed on target "${base.target}"` };
  return { base, why: null };
}

/** What a case sends, as one value: kept responses belong to the requests they answered, whatever the expectations become. */
function requestsHash(c) {
  const steps = c.steps.map(({ expect, note, id, ...rest }) => rest);
  return crypto.createHash('sha256').update(JSON.stringify({ setup: c.setup || null, steps })).digest('hex');
}

async function cmdRepeat(p, args) {
  const { cfg, cases, variablePaths } = loadProject(p);
  const { selected, filtered } = selectCases(cases, args.flags, { includeProbes: true }, p);
  if (!selected.length) fail('no cases selected');
  const A = resolveTarget(cfg, typeof args.flags.target === 'string' ? args.flags.target : 'default');
  const twin = typeof args.flags.twin === 'string' ? resolveTarget(cfg, args.flags.twin) : null;
  if (twin && sameInstance(A, twin)) fail(`--twin "${twin.name}" resolves to the same instance as "${A.name}" (${A.baseUrl}). Omit --twin to observe one instance twice, or point it at a second instance of the build on its own empty storage`);
  const B = twin || A;
  const observedHeaders = contractualHeaders(cfg);
  const lock = lockInfo(p);
  const { base, why } = loadBaseline(p, lock, A);
  warnUnsetEnv(selected, ...(twin ? [A, twin] : [A]));
  await waitReady(cfg, A);
  if (twin) await waitReady(cfg, twin);
  console.log(`A = "${A.name}" observed once; B = the same requests ${twin ? `on "${twin.name}", a second instance of the same build` : 'again on the same instance'}.${base ? ` In lines marked "since certification", A = the baseline kept ${base.certifiedAt} and B = now.` : ''}\n`);
  const startedAt = new Date().toISOString();
  const began = performance.now();
  const divergences = [];
  const errors = [];
  const observed = {};
  const since = { divergences: [], cases: new Set(), compared: 0, missing: [] };
  let divergentCases = 0;
  for (const c of selected) {
    const kept = base ? base.cases[c.id] : null;
    // With a baseline, send the generated inputs of the baseline run again, so the two compare value for value.
    const genA = kept ? { named: new Map(kept.gen.named), seq: [...kept.gen.seq], idx: 0, replay: true } : L.newGenerator();
    const ra = await runCase(p, cfg, A, c, 'observe', genA);
    const rb = await runCase(p, cfg, B, c, 'observe', { named: genA.named, seq: genA.seq, idx: 0, replay: true });
    if (ra.status === 'error' || rb.status === 'error') {
      // A request that one observation answers and the other does not is itself a difference in behaviour.
      errors.push({ case: c.id, a: ra.error || null, b: rb.error || null });
      console.log(`! ${c.id} ${c.title}\n    A: ${ra.error || 'ok'}\n    B: ${rb.error || 'ok'}`);
      continue;
    }
    observed[c.id] = { requests: requestsHash(c), gen: { named: [...genA.named], seq: genA.seq }, steps: ra.steps.map(s => ({ kind: s.kind, obs: s.obs, after: s.after })) };
    const twice = diffRuns(c, ra, rb, variablePaths, observedHeaders);
    let then = [];
    if (base && !kept) since.missing.push(c.id);
    if (kept) {
      since.compared++;
      then = kept.steps.length === ra.steps.length
        ? diffRuns(c, { steps: kept.steps.map((s, i) => ({ ...s, step: c.steps[i] })) }, ra, variablePaths, observedHeaders)
        : [{ case: c.id, step: 0, where: 'steps', path: 'steps', reason: `number of steps differs (${kept.steps.length} vs ${ra.steps.length})` }];
    }
    if (twice.length) { divergentCases++; divergences.push(...twice); }
    if (then.length) { since.cases.add(c.id); since.divergences.push(...then); }
    console.log(`${twice.length || then.length ? '≠' : '='} ${c.id} ${c.title}`);
    // The report keeps every difference; the terminal shows the first few of a case (a changed status changes the whole body).
    const show = (list, mark) => {
      for (const d of list.slice(0, 4)) console.log(`    ${mark}step ${d.step} ${d.where} ${d.path}: ${d.reason}; A=${short(d.a)} B=${short(d.b)}`);
      if (list.length > 4) console.log(`    ${mark}… ${list.length - 4} more in the report`);
    };
    show(twice, '');
    show(then, 'since certification: ');
  }
  const finishedAt = new Date().toISOString();
  const time = spentLine(cfg, `${selected.length} case(s), each observed twice`, began);
  const fixturesHash = fs.existsSync(p.cases) ? L.hashTree(p.cases) : null;
  // The first observation of every case, kept beside the report: the certification gate turns it into the baseline.
  const observedFile = path.join(p.oracleLogs, `observed-${A.name}.json`);
  fs.mkdirSync(p.oracleLogs, { recursive: true });
  fs.writeFileSync(observedFile, JSON.stringify({ target: A.name, lockHash: lock.lockHash, fixturesHash, observedAt: finishedAt, cases: observed }) + '\n');
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'repeat',
    target: A.name,
    twin: twin ? twin.name : null,
    baseUrl: A.baseUrl,
    twinBaseUrl: twin ? twin.baseUrl : null,
    ...lock,
    // Bind the report to the exact requests and masks it used (the only binding there is before the first freeze).
    fixturesHash,
    configHash: L.hashTree(p.oracleConfig),
    filtered,
    filters: { phase: args.flags.phase, case: args.flags.case, suite: args.flags.suite },
    startedAt,
    finishedAt,
    totalCases: selected.length,
    divergentCases,
    errored: errors.length,
    divergences,
    errors,
    baseline: base ? { lockHash: base.lockHash, observedAt: base.observedAt, certifiedAt: base.certifiedAt, comparedCases: since.compared, divergentCases: since.cases.size, divergences: since.divergences, missing: since.missing } : null,
    baselineNote: why,
    observed: { file: path.basename(observedFile), hash: L.hashFile(observedFile), cases: Object.keys(observed).length },
  };
  const out = path.join(p.oracleLogs, `repeat-${A.name}.json`);
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'repeat', { on: twin ? `${A.name}, ${twin.name}` : A.name, filtered: !!filtered, cases: selected.length, failing: divergentCases + errors.length });
  console.log(`\n${selected.length} case(s) observed twice on "${A.name}"${twin ? ` and "${twin.name}"` : ''}: ${divergentCases} divergent, ${errors.length} errored${filtered ? ' (filtered: not stage evidence)' : ''} → ${L.rel(p.root, out)}`);
  console.log(time);
  if (base) console.log(`since certification (baseline kept ${base.certifiedAt}): ${since.compared} compared, ${since.cases.size} divergent${since.missing.length ? `, ${since.missing.length} not in the baseline` : ''}`);
  else console.log(why);
  if (divergentCases || errors.length) console.log('One build gave two different observations: a value that varies without being declared variable (SPEC §9 and variablePaths), nondeterminism in the build, or a reset hook that leaves state behind.');
  if (since.cases.size) console.log('The build no longer answers as it did when this lock was certified. A change that leaves the frozen set alone leaves the behaviour alone: undo it, or pin the new behaviour (Stage 00). Where the oracle run is still green, no case pins what changed.');
  return divergentCases || errors.length || since.cases.size ? 1 : 0;
}

// ========== unnoticed ==========

/**
 * What no case would notice (oracle-standard.md §What no case would notice): the responses `repeat` kept, each
 * altered in one respect at a time and graded by the assertion code of `run`. Sends nothing.
 */
function cmdUnnoticed(p, args) {
  const { cfg, cases, variablePaths } = loadProject(p);
  const name = typeof args.flags.target === 'string' ? args.flags.target : 'default';
  if (!cfg.targets[name]) fail(`unknown target "${name}" (oracle.config.json targets: ${Object.keys(cfg.targets).join(', ')})`);
  const file = path.join(p.oracleLogs, `observed-${name}.json`);
  const again = 'node specs/.sdd/scripts/oracle.cjs repeat keeps what the build answers to every case; this command then reads that file and sends nothing';
  if (!fs.existsSync(file)) fail(`no kept responses of target "${name}": ${L.rel(p.root, file)} does not exist. ${again}`);
  let kept;
  try { kept = L.readJson(file); } catch (e) { fail(`${L.rel(p.root, file)} is unreadable (${e.message}). ${again}`); }
  if (!L.isPlainObject(kept) || !L.isPlainObject(kept.cases)) fail(`${L.rel(p.root, file)} holds no kept responses. ${again}`);
  let ops = [];
  try {
    const manifest = L.readJson(p.manifest);
    if (manifest.artifacts && manifest.artifacts.openapi) ops = L.loadOpenApi(path.join(p.contracts, manifest.artifacts.openapi), p.root).ops;
  } catch { ops = []; }
  const contractual = contractualHeaders(cfg);
  const fixturesHash = L.hashTree(p.cases);
  const responsesOf = s => (s.kind === 'http' ? [s.obs] : s.kind === 'parallel' ? s.obs.responses : []);
  // Without a contract, the statuses a response could be instead are the ones this build was seen to answer with.
  const seen = [...new Set(Object.values(kept.cases).flatMap(k => (k.steps || []).flatMap(responsesOf)).map(r => r.status))].sort((a, b) => a - b);
  const templateOf = s => String(s).replace(/\{\{[^{}]+\}\}/g, '{}').replace(/\s+/g, ' ').trim().slice(0, 80);
  const methods = [...new Set(ops.map(o => o.method))];
  // A request that no operation answers (another method, an unknown path): the path as the contract writes it where
  // the contract has it, else as it was sent with its ids taken out. Requests that differ in an id are one kind.
  const routeOf = reqPath => {
    const sent = String(reqPath).split('?')[0];
    const known = methods.map(m => L.matchOperation(ops, m, sent)).find(Boolean);
    return known ? known.path : templateOf(sent.replace(new RegExp(ANY_UUID.source, 'g'), '{}').replace(/\/\d+(?=\/|$)/g, '/{}'));
  };
  const isFree = at => variablePaths.some(re => re.test(at));
  const result = A.findUnnoticed(cases.filter(c => !c.probe), kept, {
    headerNames: contractual,
    isFree,
    // Two things about a value at a path declared free are not free. Which entity an id names (SER-3): an id that
    // an earlier step captured is altered. And a stored moment: a timestamp is altered where it is the same field
    // of the same object as an earlier step captured and nothing was sent since that could change it. Any other
    // free value that equals a captured one (a cursor, a text, a moment that only coincides) is left alone.
    names: (v, vars, site) => {
      if (WHOLE_UUID.test(v)) return entitiesNamed(v, vars);
      if (!isTimestamp(v) || site.key === undefined || site.entity === undefined) return '';
      return capturesBefore(site.c, site.k, site.i, isFree)
        .filter(x => x.value === v && x.key === site.key && x.entity === site.entity && !x.changedSince)
        .map(x => x.name).sort().join(',');
    },
    usable: (c, k) => {
      if (k.requests) return k.requests === requestsHash(c) ? null : 'its requests changed since its responses were kept';
      return kept.fixturesHash === fixturesHash ? null : 'the cases changed since its responses were kept, and that file does not say which requests they answer';
    },
    // A step's expectation as `run` holds a response against it: its templates filled in from what the case captured.
    expectation: (c, i, vars, k) => {
      try { return L.renderExpect(c.steps[i].expect, vars, { named: new Map(k.gen.named), seq: [...k.gen.seq], idx: 0, replay: true }); } catch { return c.steps[i].expect; }
    },
    // What `run` does with one step: the assertions, then the captures (a capture that finds nothing fails the case).
    grade: (c, i, obs, vars, k) => {
      const step = c.steps[i];
      try {
        const failures = assertStep(k.steps[i].kind, step.expect, obs, vars, { named: new Map(k.gen.named), seq: [...k.gen.seq], idx: 0, replay: true }, contractual);
        if (failures.length) return failures[0];
        capture(step, obs, { ...vars });
        return null;
      } catch (e) {
        return { path: 'step', reason: e.message };
      }
    },
    group: (c, i, n, response) => {
      const step = c.steps[i];
      const req = step.http || (step.parallel && step.parallel[n]);
      if (req) {
        const op = ops.length ? L.matchOperation(ops, req.method, req.path) : null;
        const declared = op ? op.statuses.filter(s => /^\d{3}$/.test(s)).map(Number) : [];
        const label = op && op.operationId ? `op:${op.operationId}:${response.status}` : `${String(req.method).toUpperCase()} ${routeOf(req.path)} → ${response.status}`;
        return { label, statuses: declared.length ? declared : seen };
      }
      if (step.query) return { label: `query ${templateOf(step.query.sql)}`, statuses: [] };
      return { label: `run ${templateOf([step.run.cmd, ...(step.run.args || [])].join(' '))} → exit ${response.exitCode}`, statuses: [] };
    },
  });
  const out = path.join(p.oracleLogs, `unnoticed-${name}.json`);
  const complete = !result.without.length && !result.skipped.length;
  L.writeJson(out, {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'unnoticed',
    target: name,
    ...lockInfo(p),
    fixturesHash,
    configHash: L.hashTree(p.oracleConfig),
    observed: { file: path.basename(file), hash: L.hashFile(file), observedAt: kept.observedAt || null, fixturesHash: kept.fixturesHash || null },
    createdAt: new Date().toISOString(),
    cases: { graded: result.graded.length, withoutResponses: result.without, skipped: result.skipped },
    complete,
    alterations: { tried: result.tried, noticed: result.noticed, unnoticed: result.unnoticed, leftAsDeclaredFree: result.left },
    unnoticed: result.lines,
  });
  L.logActivity(p, 'oracle', 'unnoticed', { on: name, filtered: false, cases: result.graded.length, failing: result.lines.length });
  console.log(`Responses kept by \`oracle.cjs repeat\` on "${name}"${kept.observedAt ? ` (${kept.observedAt})` : ''}: ${L.rel(p.root, file)}. Nothing is sent: each response is altered in one respect at a time and graded as \`oracle.cjs run\` grades it.\n`);
  for (const s of result.skipped) console.log(`! ${s.case}: ${s.reason}`);
  if (result.without.length) console.log(`! ${result.without.length} graded case(s) have no kept responses: ${result.without.slice(0, 8).join(', ')}${result.without.length > 8 ? ', …' : ''}`);
  for (const e of result.lines) {
    // One step can receive the altered value in several places (every item of a list): it is named once.
    const steps = [...new Map(e.steps.map(s => [`${s.case} step ${s.step}`, `${s.case} step ${s.step} (${s.why})`])).values()];
    const who = e.stated ? `stated loosely in ${steps.length} step(s)` : `stated in none of the ${steps.length} step(s) that receive it`;
    console.log(`≈ ${e.group}  ${e.path}: ${e.says}${e.covers > 1 ? ` [${e.covers} alterations]` : ''} — ${who}: ${steps.slice(0, 3).join(', ')}${steps.length > 3 ? ', …' : ''}`);
  }
  if (!result.graded.length) {
    console.log(`\nNo case could be graded against the kept responses. ${again}`);
    return 1;
  }
  console.log(`${result.lines.length || !complete ? '\n' : ''}${result.tried} alteration(s) of the kept responses of ${result.graded.length} case(s): ${result.noticed} noticed, ${result.unnoticed} not${result.lines.length !== result.unnoticed ? ` (${result.lines.length} line(s) above)` : ''}; ${result.left} value(s) left alone as declared free (SPEC §9, variablePaths) → ${L.rel(p.root, out)}`);
  if (result.lines.length) console.log('Each line is a place where a second build could answer differently and pass every case. Stated loosely: state the value in each step the line names. Stated in no step: state it in one step that receives such a response. Or declare it free: SPEC §9 and oracle.config.json#variablePaths. A request that no case sends is not on this list.');
  if (!complete) console.log('Incomplete: the cases marked ! were not altered. Their own steps are not on the list, and what a line says no step states may be stated by one of them. Make them pass (oracle.cjs run), keep their responses (oracle.cjs repeat, unfiltered), then this again.');
  return 0;
}

// ========== diff-ui ==========

/** The observations of one run of the frozen UI suite (ui-observe.cjs): the records by name, the names recorded more than once, and the runs the records name. */
function readObservations(file) {
  const full = path.resolve(file);
  if (!fs.existsSync(full)) fail(`${file}: no such observation file. Run the frozen UI suite with SDD_UI_OBS_FILE=${file} (oracle-standard.md §UI specs)`);
  const byName = new Map();
  const dupes = new Set();
  const runs = new Set();
  fs.readFileSync(full, 'utf8').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    let o;
    try { o = JSON.parse(line); } catch { fail(`${file}, line ${i + 1}: not a record of ui-observe.cjs (one JSON object per line)`); }
    const bad = L.uiRecordProblem(o);
    if (bad) fail(`${file}, line ${i + 1}: ${bad}`);
    if (byName.has(o.name)) dupes.add(o.name);
    byName.set(o.name, o);
    runs.add(o.run === undefined ? '(unnamed)' : String(o.run));
  });
  return { file: full, byName, dupes: [...dupes], runs: [...runs] };
}

/**
 * How rendered text is compared: what the project declares variable (oracle.config.json#uiVariableText, mirroring
 * SPEC §9) is one placeholder, then ids and timestamps are. Line by line: a declared pattern never spans two lines.
 */
function uiNormalizer(p) {
  let declared = [];
  if (fs.existsSync(p.oracleConfig)) {
    try { declared = L.readJson(p.oracleConfig).uiVariableText || []; } catch (e) { fail(e.message); }
  }
  const { patterns, errors } = L.compileUiVariableText(declared);
  if (errors.length) fail(`oracle.config.json: ${errors.join('\n  ')}`);
  const text = s => patterns.reduce((t, re) => t.replace(re, '<variable>'), String(s)).replace(ANY_UUID_G, '<uuid>').replace(ISO_G, '<datetime>');
  return { text, lines: s => String(s).split('\n').map(text), declared };
}

/** Where two renderings of one state differ: the URL path, the test ids in document order, the lines of the ARIA snapshot. */
function compareUi(a, b, norm) {
  const out = [];
  if (norm.text(a.path) !== norm.text(b.path)) out.push({ where: 'path', a: a.path, b: b.path });
  if (JSON.stringify(a.testids) !== JSON.stringify(b.testids)) out.push({ where: 'testids', a: a.testids, b: b.testids });
  const la = norm.lines(a.aria);
  const lb = norm.lines(b.aria);
  const i = la.findIndex((l, k) => l !== lb[k]);
  if (i >= 0 || la.length !== lb.length) {
    const k = i >= 0 ? i : Math.min(la.length, lb.length);
    out.push({ where: 'aria', line: k + 1, a: la[k], b: lb[k], la, lb });
  }
  return out;
}

/** The lines only `la` has and the lines only `lb` has, each with its number (longest common subsequence); null when the two are too long for it. */
function lineDiff(la, lb) {
  const n = la.length;
  const m = lb.length;
  if (n * m > 4e6) return null;
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = la[i] === lb[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const onlyA = [];
  const onlyB = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (la[i] === lb[j]) { i++; j++; } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) onlyA.push({ line: i + 1, text: la[i++] });
    else onlyB.push({ line: j + 1, text: lb[j++] });
  }
  while (i < n) onlyA.push({ line: i + 1, text: la[i++] });
  while (j < m) onlyB.push({ line: j + 1, text: lb[j++] });
  return { onlyA, onlyB };
}

const someOf = (list, n = 6) => `${list.slice(0, n).join(', ')}${list.length > n ? `, … (${list.length})` : ''}`;

/** A difference between a captured state and what a build renders there, said for the one who has to fix the build or the capture. */
function againstCapture(d) {
  if (d.where === 'path') return { where: 'path', reason: `the build is at ${d.b}, the capture was taken at ${d.a}`, capture: d.a, build: d.b };
  if (d.where === 'testids') {
    const count = list => list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
    const cap = count(d.a);
    const got = count(d.b);
    const fewer = [...cap].filter(([id, k]) => (got.get(id) || 0) < k).map(([id, k]) => (k > 1 || got.get(id) ? `${id} (${got.get(id) || 0} of ${k})` : id));
    const more = [...got].filter(([id, k]) => (cap.get(id) || 0) < k).map(([id, k]) => (k > 1 || cap.get(id) ? `${id} (${k}, captured ${cap.get(id) || 0})` : id));
    const at = d.a.findIndex((x, i) => x !== d.b[i]);
    const reason = fewer.length || more.length
      ? [fewer.length ? `not rendered: ${someOf(fewer)}` : '', more.length ? `not in the capture: ${someOf(more)}` : ''].filter(Boolean).join('; ')
      : `the same test ids in another order, from position ${at + 1} (capture ${d.a[at]}, build ${d.b[at]})`;
    return { where: 'testids', reason: `data-testid sequence differs — ${reason}`, capture: d.a, build: d.b };
  }
  const diff = lineDiff(d.la, d.lb);
  const n = k => `${k} line${k === 1 ? '' : 's'}`;
  const reason = diff
    ? `ARIA snapshot differs — ${[diff.onlyA.length ? `${n(diff.onlyA.length)} of the capture not rendered` : '', diff.onlyB.length ? `${n(diff.onlyB.length)} rendered that the capture does not have` : ''].filter(Boolean).join(', ')}`
    : `ARIA snapshot differs at line ${d.line}`;
  const first = diff ? { capture: diff.onlyA[0] || null, build: diff.onlyB[0] || null } : { capture: { line: d.line, text: d.a }, build: { line: d.line, text: d.b } };
  return { where: 'aria', reason, capture: first.capture, build: first.build, ...(diff ? { notRendered: diff.onlyA.slice(0, 20), notCaptured: diff.onlyB.slice(0, 20) } : {}) };
}

/**
 * One build against the captured screen states: what a frozen wireframe shows (its test ids in order, its roles,
 * names and text) is what a build renders in that state, outside what the spec declares variable. The report is
 * about one build and its reference: it never serves the L2 gate, which reads a comparison of two builds.
 */
function diffUiReference(p, args, norm) {
  const dir = path.resolve(p.root, typeof args.flags.reference === 'string' ? args.flags.reference : 'specs/wireframes');
  const shown = L.rel(p.root, dir);
  const loaded = L.loadUiReferences(dir);
  if (loaded.errors.length) fail(`${shown}: ${loaded.errors.length} captured state(s) cannot be read as a reference; capture each again (ui-capture.cjs):\n  ${loaded.errors.join('\n  ')}`);
  if (!loaded.refs.length) fail(`${shown}: no captured state (<name>.aria.json). ui-capture.cjs writes one next to each wireframe; a wireframe an older version captured is captured again`);
  const obs = readObservations(args.flags.a);
  const targets = [...new Set([...obs.byName.values()].map(o => o.target || 'default'))];
  if (targets.length > 1) fail(`${args.flags.a} holds observations of more than one target (${targets.join(', ')}): one run observes one build`);
  if (obs.runs.length > 1) fail(`${args.flags.a} holds observations of more than one run of the suite (${someOf(obs.runs, 3)}): two runs wrote to it at the same time, or one run did under two names (SDD_UI_RUN). Run the suite again, alone`);
  const label = String(targets[0] || 'default').replace(/[^A-Za-z0-9_-]/g, '_');
  const startedAt = new Date().toISOString();
  const captured = new Set(loaded.refs.map(r => r.name));
  const divergences = [];
  for (const n of obs.dupes.filter(x => captured.has(x))) divergences.push({ case: n, where: 'name', reason: 'observed twice in one run; names are unique (two tests share the name, or the file was not emptied between two runs: delete it, run the suite again)' });
  const versions = new Set();
  for (const ref of loaded.refs) {
    const seen = obs.byName.get(ref.name);
    if (!seen) { divergences.push({ case: ref.name, where: 'presence', reason: 'captured state was not observed: its test did not run, or stopped before `observe` (generated-wireframes.spec.ts is generated again after a capture is added: ui-specgen.cjs)' }); continue; }
    const found = compareUi(ref.data, seen, norm);
    for (const d of found) divergences.push({ case: ref.name, ...againstCapture(d) });
    if (found.length && ref.data.playwright && seen.playwright && ref.data.playwright !== seen.playwright) versions.add(`captured with ${ref.data.playwright}, observed with ${seen.playwright}`);
  }
  const divergent = new Set(divergences.map(d => d.case));
  const line = x => (x && typeof x === 'object' && 'text' in x ? `${String(x.line).padStart(4)}: ${x.text}` : short(x));
  for (const d of divergences) {
    console.log(`≠ ${d.case} ${d.where}: ${d.reason}`);
    if (d.where === 'aria') {
      if (d.capture) console.log(`    capture ${line(d.capture)}`);
      if (d.build) console.log(`    build   ${line(d.build)}`);
    }
  }
  const unreferenced = [...obs.byName.keys()].filter(n => !captured.has(n)).sort();
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'diff-ui-reference',
    label,
    a: args.flags.a,
    reference: shown,
    referenceHash: L.uiReferenceHash(loaded.refs, norm.declared),
    ...lockInfo(p),
    filtered: false,
    startedAt,
    finishedAt: new Date().toISOString(),
    totalCases: loaded.refs.length,
    divergentCases: divergent.size,
    errored: 0,
    observed: { file: L.rel(p.root, obs.file), hash: L.hashFile(obs.file), records: obs.byName.size },
    unreferenced,
    withoutReference: loaded.missing,
    variableText: norm.declared,
    divergences,
  };
  const out = path.join(p.oracleLogs, `uiref-${label}.json`);
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'diff-ui', { on: `reference (${label})`, filtered: false, cases: loaded.refs.length, failing: divergent.size });
  if (versions.size) console.log(`\nPlaywright: ${[...versions].join('; ')}. Two versions can write one page as different snapshot lines: observe with the version the captures name before reading a line above as a difference of the build.`);
  if (loaded.missing.length) console.log(`${versions.size ? '' : '\n'}⚠ ${loaded.missing.length} wireframe(s) have no reference and are compared with nothing (${someOf(loaded.missing)}): captured by an older ui-capture.cjs; capture them again`);
  console.log(`\n${loaded.refs.length} captured state(s): ${divergent.size} divergent → ${L.rel(p.root, out)}${unreferenced.length ? ` (${unreferenced.length} other observation(s) of the run have no capture: two builds are compared on them, diff-ui --b)` : ''}`);
  if (divergent.size) console.log(`A captured state the build renders otherwise is one of four things. The build is wrong: fix the code. The state was not reached as it was captured: what it shows was not there after the reset and the setup module of the capture (ui-capture.cjs --reset; a setup that creates what the state shows). A value varies by nature (a date of today, a count of minutes): SPEC §9 and oracle.config.json#uiVariableText declare it. The capture is older than the last change of the prototype: capture it again. ${report.lockHash ? 'The frozen set is locked: the last three are a Spec Change Request (Stage 00), not an edit' : 'Before the freeze the last three are an edit'}.`);
  return divergent.size ? 1 : 0;
}

async function cmdDiffUi(p, args) {
  const reference = args.flags.reference !== undefined;
  if (typeof args.flags.a !== 'string' || reference === (typeof args.flags.b === 'string')) fail('diff-ui requires --a <observations.jsonl> and one of: --reference [DIR] (one build against the captured screen states, default specs/wireframes) | --b <observations B.jsonl> --b-root DIR (two builds)');
  const norm = uiNormalizer(p);
  if (reference) return diffUiReference(p, args, norm);
  const A = readObservations(args.flags.a);
  const B = readObservations(args.flags.b);
  const startedAt = new Date().toISOString();
  const divergences = [];
  for (const [file, dupes] of [['A', A.dupes], ['B', B.dupes]]) for (const n of dupes) divergences.push({ case: n, where: 'name', reason: `observation name recorded twice in ${file}; names must be unique` });
  const names = [...new Set([...A.byName.keys(), ...B.byName.keys()])].sort();
  const reasons = { path: () => 'URL path differs', testids: () => 'data-testid sequence differs', aria: d => `ARIA snapshot differs at line ${d.line}` };
  for (const n of names) {
    const a = A.byName.get(n);
    const b = B.byName.get(n);
    if (!a || !b) { divergences.push({ case: n, where: 'presence', reason: `observed only in ${a ? 'A' : 'B'}` }); continue; }
    for (const d of compareUi(a, b, norm)) divergences.push({ case: n, where: d.where, reason: reasons[d.where](d), a: d.a, b: d.b });
  }
  const divergent = new Set(divergences.map(d => d.case));
  for (const d of divergences) console.log(`≠ ${d.case} ${d.where}: ${d.reason}${'a' in d ? `; A=${short(d.a)} B=${short(d.b)}` : ''}`);
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'diff-ui',
    a: args.flags.a,
    b: args.flags.b,
    ...lockInfo(p),
    ...bLockInfo(p, args),
    filtered: false,
    startedAt,
    finishedAt: new Date().toISOString(),
    totalCases: names.length,
    divergentCases: divergent.size,
    errored: 0,
    divergences,
  };
  const out = path.join(p.oracleLogs, 'uidiff-a-b.json');
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'diff-ui', { on: 'a, b', filtered: false, cases: names.length, failing: divergent.size });
  console.log(`\n${names.length} UI observation(s): ${divergent.size} divergent → ${L.rel(p.root, out)}`);
  return divergent.size ? 1 : 0;
}

// ========== reset ==========

/**
 * The state every case starts from, for whoever needs it outside a case: a UI capture, and the test that reaches a
 * captured state again. The hooks are the ones `run` executes before a case that names no `setup` of its own.
 */
function cmdReset(p, args) {
  if (!fs.existsSync(p.oracleConfig)) fail('reset: missing specs/fixtures/oracle.config.json (its "defaultSetup" hooks are what brings a target to its starting state)');
  const { cfg, errors } = L.loadOracleConfig(p);
  if (errors.length) fail(`reset: invalid oracle.config.json (run \`node specs/.sdd/scripts/sdd.cjs check\` for details):\n  ${errors.join('\n  ')}`);
  const hooks = cfg.defaultSetup || [];
  if (!hooks.length) {
    console.log('oracle.config.json names no "defaultSetup" hook: nothing to reset (a build that keeps its state in the browser starts every test with empty storage)');
    return 0;
  }
  const target = resolveTarget(cfg, typeof args.flags.target === 'string' ? args.flags.target : 'default');
  for (const h of hooks) {
    if (!cfg.hooks || !cfg.hooks[h]) fail(`reset: "defaultSetup" names the hook "${h}", which oracle.config.json does not define`);
    let res;
    try { res = runCommand(p, cfg.hooks[h], target.env); } catch (e) { fail(`reset: hook "${h}" on target "${target.name}": ${e.message}`); }
    if (res.exitCode !== 0) fail(`reset: hook "${h}" on target "${target.name}" exited ${res.exitCode}: ${res.stderr.trim().slice(0, 300)}`);
  }
  console.log(`target "${target.name}": ${hooks.join(', ')} ran (the state every oracle case starts from)`);
  return 0;
}

// ========== env ==========

function cmdEnv(p) {
  const { cfg } = L.loadOracleConfig(p);
  const env = L.interpolateEnv(cfg.buildEnv || {}, process.env);
  for (const [k, v] of Object.entries(env)) console.log(`export ${k}='${String(v).replace(/'/g, `'\\''`)}'`);
  if (!Object.keys(env).length) console.error('# oracle.config.json declares no buildEnv');
  return 0;
}

// ========== gen-profile-cases ==========

function cmdGenProfileCases(p, args) {
  let made;
  try { made = profileCases.build(p); } catch (e) { fail(e.message); }
  const { file, cases, notGenerated, phases, unphased, unusedExcludes } = made;
  // A dry run shows what the command will state before any case exists: Stage 04 designs requests only for the rest.
  if (unphased.length && !args.flags['dry-run']) {
    fail(`no phase is known for ${unphased.join(', ')}: a generated case joins the phase in which every operation it calls is built, and no hand-written case in specs/fixtures/cases/ calls ${unphased.length === 1 ? 'this operation' : 'these operations'}. State the phase in specs/fixtures/oracle.config.json: "profileCases": { "phases": { "${unphased[0]}": <N> } }`);
  }
  if (!cases.length && !args.flags['dry-run']) fail('the contracts yield no profile case (--dry-run lists the reasons)');
  const kept = path.join(p.cases, profileCases.FILE);
  const out = typeof args.flags.out === 'string' ? path.resolve(args.flags.out) : kept;
  // Among the fixtures the file has one name: `sdd.cjs check` compares that file with what this command derives, and no other.
  if (out !== kept && path.dirname(out) === path.resolve(p.cases)) fail(`--out ${L.rel(p.root, out)}: among the fixtures this command writes ${L.rel(p.root, kept)} only (sdd.cjs check compares that file with what the command derives). --out is for a copy to read, outside specs/fixtures/cases/`);
  const steps = cases.reduce((n, c) => n + c.steps.length, 0);
  if (!args.flags['dry-run'] && fs.existsSync(out)) {
    let old = null;
    try { old = L.readJson(out); } catch { /* unreadable: not written by this command */ }
    if (!old || !old.generator) fail(`${L.rel(p.root, out)} exists and was not written by this command (it has no "generator" block). A project script writes generated-profile-<name>.json: rename that file, then run this command again`);
  }
  if (!args.flags['dry-run']) L.writeJson(out, file);
  console.log(`${cases.length} profile case(s), ${steps} step(s)${args.flags['dry-run'] ? ' (dry run: nothing written)' : ` → ${L.rel(p.root, out)}`}`);
  if (args.flags['dry-run']) for (const c of cases) console.log(`  ${c.id}  phase ${c.phase === undefined ? '?' : c.phase}  [${c.steps.length}]  ${c.title}`);
  console.log(`phases (an operation's first phase: oracle.config.json#profileCases.phases, else the earliest hand-written case that calls it): ${Object.entries(phases).map(([id, n]) => `${id} ${n}`).join(' · ') || 'none known yet'}`);
  if (unphased.length) console.log(`no phase yet for ${unphased.join(', ')}: the file is written once each has one, from a hand-written case that calls the operation or from oracle.config.json: "profileCases": { "phases": { "${unphased[0]}": <N> } }`);
  if (notGenerated.length) {
    console.log(`not generated (${notGenerated.length}); each one is a domain case to write by hand, or a reason to read:`);
    for (const n of notGenerated) console.log(`  - ${n.what}: ${n.why}`);
  }
  for (const t of unusedExcludes) console.log(`⚠ oracle.config.json#profileCases.exclude: "${t}" matches no generated case`);
  if (!args.flags['dry-run']) {
    if (out === kept) console.log('next: oracle.cjs run --suite generated-profile against the prototype (every case passes, or is triaged: Stage 04 Part A step 4), then oracle.cjs gen-probes');
    if (out === kept && L.verifyLock(p.root).exists) console.log('note: this changes the frozen set; re-freeze with user approval (Class 1 iteration or SCR).');
  }
  return 0;
}

// ========== mechanical ==========

/** How many passes the report remembers: the Stage 03 gate reads which pass came before which round. */
const MECHANICAL_HISTORY = 50;
const MECHANICAL_TRIAGE = 'a prototype bug (fix it now) · an answer SPEC decides otherwise (oracle.config.json#profileCases.exclude with the reason; a whole rule: SPEC §11 + manifest.profileOverrides) · a spec gap (specs/GAPS.md) · a generator bug (exclude it, with the reason)';

/**
 * Stage 03: what the contracts and the Equivalence Profile decide without SPEC.md, checked against the prototype
 * before a persona looks for it. The cases are the ones `gen-profile-cases` derives from the contracts as they are
 * now. None is written: Stage 04 writes generated-profile.json once each operation has a phase, and a pass needs
 * none. So it runs before any other case exists, and again after every change.
 */
async function cmdMechanical(p, args) {
  let manifest;
  try { manifest = L.readJson(p.manifest); } catch (e) { fail(`mechanical: ${e.message}`); }
  if (!manifest.artifacts || !manifest.artifacts.openapi) fail('mechanical: the pass runs the profile cases that derive from an OpenAPI contract, and specs/contracts/manifest.json names none. For a cli or a library the profile-family cases are the project\'s own script (Stage 04 Part A step 4): Stage 03 has no pass to run');
  if (!fs.existsSync(p.oracleConfig)) fail('mechanical: missing specs/fixtures/oracle.config.json. The pass needs what reaches and resets the prototype: "targets": { "default": { "baseUrl": "…" } }, a "reset" hook named in "defaultSetup", "readiness", "buildEnv" (the SPEC §12 values the prototype is started with; SDD_MUTATION_DELAY_MS for the races) and, for a secured API, "principals": { "first": { "<header>": "… {{$env:NAME}}" } }. Stage 04 completes the file');
  let cfg;
  try {
    const loaded = L.loadOracleConfig(p);
    if (loaded.errors.length) fail(`mechanical: invalid oracle configuration:\n  ${loaded.errors.join('\n  ')}`);
    cfg = loaded.cfg;
  } catch (e) { fail(`mechanical: ${e.message}`); }
  let made;
  try { made = profileCases.build(p); } catch (e) { fail(`mechanical: ${e.message}`); }
  const derived = made.file.cases.map(c => ({ ...c, suite: profileCases.SUITE }));
  const unstated = `${made.notGenerated.length} line(s) are not generated (oracle.cjs gen-profile-cases --dry-run lists each with its reason)`;
  if (!derived.length) {
    console.log(`the contracts yield no profile case; ${unstated}. The mechanical pass has nothing to run`);
    return 0;
  }
  const { selected, filtered } = selectCases(derived, { case: args.flags.case }, { includeProbes: false });
  if (!selected.length) fail('no cases selected');
  const target = resolveTarget(cfg, typeof args.flags.target === 'string' ? args.flags.target : 'default');
  warnUnsetEnv(selected, target);
  await waitReady(cfg, target);
  const startedAt = new Date().toISOString();
  const began = performance.now();
  const results = await gradeCases(p, cfg, target, selected, args.flags);
  const time = spentLine(cfg, `${results.length} case(s)`, began);
  const count = status => results.filter(r => r.status === status).length;
  const rulings = path.join(p.root, L.RULINGS_FILE);
  const out = path.join(p.oracleLogs, `mechanical-${target.name}.json`);
  let earlier = [];
  try { const kept = L.readJson(out).history; if (Array.isArray(kept)) earlier = kept; } catch { /* the first pass, or a report that cannot be read: the history starts here */ }
  const pass = { finishedAt: new Date().toISOString(), round: L.swarmRounds(p), total: selected.length, passed: count('pass'), failed: count('fail'), errored: count('error'), filtered: filtered || !!args.flags.bail };
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'mechanical',
    target: target.name,
    baseUrl: target.baseUrl,
    generatorVersion: profileCases.GENERATOR_VERSION,
    // What the pass ran, and where in the stage: the Stage 03 gate takes the latest pass only while all four still hold.
    casesHash: profileCases.derivedHash(made.file.cases),
    configHash: L.hashTree(p.oracleConfig),
    rulingsHash: fs.existsSync(rulings) ? L.hashFile(rulings) : null,
    rounds: L.swarmHeadings(p.root),
    round: pass.round,
    filtered: pass.filtered,
    filters: { case: args.flags.case },
    startedAt,
    finishedAt: pass.finishedAt,
    derived: derived.length,
    notGenerated: made.notGenerated.length,
    total: pass.total,
    passed: pass.passed,
    failed: pass.failed,
    errored: pass.errored,
    results: results.map(({ steps, vars, ...r }) => r),
    history: [...earlier, pass].slice(-MECHANICAL_HISTORY),
  };
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'mechanical', { on: target.name, filtered: !!pass.filtered, cases: pass.total, failing: pass.failed + pass.errored });
  const bad = report.failed || report.errored;
  console.log(`\nmechanical pass on "${target.name}", ${pass.round ? `after round ${pass.round}` : 'before round 1'}: ${report.passed}/${report.total} profile case(s) pass${bad ? `, ${report.failed} failed, ${report.errored} errored` : ''}${pass.filtered ? ' (filtered: not the pass the Stage 03 gate reads)' : ''} → ${L.rel(p.root, out)}`);
  console.log(time);
  if (bad) console.log(`each case that does not pass is one of: ${MECHANICAL_TRIAGE}. Then run the pass again.`);
  if (made.notGenerated.length) console.log(`${unstated}: what they name stays with the Red Team, and with the domain cases of Stage 04`);
  if (made.notGenerated.some(n => /principals\.first is not set/.test(n.why))) console.log('⚠ a secured operation gets only its cases without credentials until oracle.config.json#principals.first is set');
  if (made.notGenerated.some(n => /SDD_MUTATION_DELAY_MS is not set/.test(n.why))) console.log('⚠ two requests at the same time (a key in flight, two writers with one If-Match) get their cases once oracle.config.json#buildEnv.SDD_MUTATION_DELAY_MS is set and the prototype is started with it (ENV-5)');
  for (const t of made.unusedExcludes) console.log(`⚠ oracle.config.json#profileCases.exclude: "${t}" matches no generated case`);
  return bad ? 1 : 0;
}

// ========== gen-probes ==========

function cmdGenProbes(p, args) {
  let made;
  try { made = profileCases.probesFor(p); } catch (e) { fail(e.message); }
  const { all, cases, ops, stale, families, notes } = made;
  if (!cases.length) fail('every probe of this contract is graded by a generated profile case: nothing to write');
  const out = typeof args.flags.out === 'string' ? path.resolve(args.flags.out) : path.join(p.cases, 'generated-probes.json');
  L.writeJson(out, {
    suite: 'generated',
    description: 'Generated by `oracle.cjs gen-probes` from the OpenAPI contract. Do not edit by hand; regenerate after contract changes. Probes run only in `oracle diff` and `oracle repeat`. A probe whose answer the profile decides is not here: `oracle.cjs gen-profile-cases` states it as a graded case. To assert another one, copy it into a hand-written suite under a new id with derivedFrom citations.',
    cases,
  });
  console.log(`${cases.length} probe(s) for ${ops.length} operation(s) → ${L.rel(p.root, out)}${all.length > cases.length ? ` (${all.length - cases.length} more are graded by ${profileCases.FILE} and left out)` : ''}`);
  if (made.secured) {
    // What `security` in the contract adds: three families, and how many of each the profile leaves to the probes.
    const said = { 'no-credentials': 'without credentials', 'malformed-credentials': 'with credentials spoiled in one respect', 'second-principal': 'as the second principal, on what the first one made' };
    const derived = families.filter(f => f.derived);
    console.log(`credentials, on ${made.secured} operation(s) with \`security\`: ${derived.length ? derived.map(f => `${f.derived} ${said[f.family]}${f.kept < f.derived ? ` (${f.kept} in the file)` : ''}`).join(' · ') : 'no probe'}`);
    if (families.some(f => f.family === 'second-principal' && f.kept)) console.log('what the second principal may see or do with what the first one made is for SPEC to say (404, 403 or the resource): these probes compare two observations of it, and only a domain case that cites SPEC.md holds a build to the answer');
  }
  for (const note of notes) console.log(`⚠ ${note}`);
  if (stale) console.log(`⚠ specs/fixtures/cases/${profileCases.FILE} ${stale}: every probe is kept. Run gen-profile-cases first, then gen-probes again`);
  if (L.verifyLock(p.root).exists) console.log('note: this changes the frozen set; re-freeze with user approval (Class 1 iteration or SCR).');
  return 0;
}

// ========== diff-expect ==========

function isUnspecified(v) {
  return L.isPlainObject(v) && Object.prototype.hasOwnProperty.call(v, '$unspecified');
}

/** Canonical form for comparing predictions: {"$eq": x} is just x; header names are case-insensitive. */
/**
 * A regex that can only match one exact string (anchored, no metacharacters) is that literal in disguise. A
 * {{template}} in it is text as well: it is rendered, and escaped, before the pattern is used. A pattern that is
 * one template and nothing else is left as it is: as a string, a lone template keeps the JSON type of its value.
 */
function literalOfRegex(src) {
  const m = String(src).match(/^\^((?:[^\\.*+?()[\]{}|$^]|\\[.*+?()[\]{}|$^\\\/-]|\{\{\s*[^{}]+?\s*\}\})*)\$$/);
  if (!m || /^\{\{\s*[^{}]+?\s*\}\}$/.test(m[1])) return null;
  return m[1].replace(/\\(.)/g, '$1');
}

/**
 * How an identifier is spelled inside a $regex, read as one token per id type: the pattern of its type
 * (oracle-standard.md §Matching), and two earlier spellings of "a UUID" — what `record` wrote before it wrote
 * the pattern of the type, and the standard's former example.
 */
const ID_SPELLINGS = [
  ...L.ID_TYPES.map(type => [L.idPattern(type), `<${type}>`]),
  ['[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<uuid>'],
  ['[0-9a-f-]{36}', '<uuid>'],
];

/** A pattern as two authors can spell it and mean the same: an escaped slash is a slash, an identifier is its type. */
function canonicalRegex(src) {
  let s = String(src).replace(/\\(.)/g, (pair, ch) => (ch === '/' ? '/' : pair));
  for (const [text, token] of ID_SPELLINGS) s = s.split(text).join(token);
  return s;
}

/**
 * Notational differences between two authors are not disagreements: `{"$eq": x}` is x, an anchored literal
 * regex is its literal, a pattern is read without regard to how a slash or an identifier is spelled in it, the
 * order of `$oneOf` alternatives does not matter, and a content type is read the way the grader reads it (case
 * and "; charset=utf-8" ignored).
 */
function normalizePrediction(v, key) {
  if (L.isMatcher(v) && Object.keys(v).length === 1 && '$eq' in v) return normalizePrediction(v.$eq);
  if (L.isMatcher(v) && Object.keys(v).length === 1 && typeof v.$regex === 'string') {
    const literal = literalOfRegex(v.$regex);
    return literal !== null ? literal : { $regex: canonicalRegex(v.$regex) };
  }
  if (L.isMatcher(v) && Object.keys(v).length === 1 && Array.isArray(v.$oneOf)) {
    return { $oneOf: [...v.$oneOf].map(x => normalizePrediction(x)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) };
  }
  if (Array.isArray(v)) return v.map(x => normalizePrediction(x));
  if (L.isPlainObject(v) && !L.isMatcher(v) && !isUnspecified(v)) {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      const name = key === 'headers' ? k.toLowerCase() : k;
      o[name] = key === 'headers' && name === 'content-type' && typeof x === 'string' ? normalizeContentType(x) : normalizePrediction(x, k);
    }
    return o;
  }
  return v;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isAbsent = v => L.isMatcher(v) && v.$absent === true;
const NO_LESS = Object.freeze({ a: false, b: false });
/** "bodyMatch" says how to match, not what was observed: it is never compared as a value. */
const withoutMode = e => { const { bodyMatch, ...rest } = e; return rest; };
/** Paths compare without regard to case where the file system does (Windows). */
const pathKey = f => (process.platform === 'win32' ? f.toLowerCase() : f);

/**
 * Which side may state less than the full response in this expectation. Only a case recorded from a build
 * or read from the frozen oracle may say "bodyMatch": "subset" (Stage 04 Part C asks for its justification).
 * A spec-only prediction states the full response, so "subset" there is a gap of its own: if it excused
 * silence, a prediction of nothing would agree with everything.
 */
function statesLess(a, b, at, gaps, ctx) {
  const less = { a: false, b: false };
  for (const [key, side, e] of [['a', 'A', a], ['b', 'B', b]]) {
    if (!L.isPlainObject(e) || e.bodyMatch !== 'subset') continue;
    if (ctx.may[key]) less[key] = true;
    else gaps.push({ path: `${at}.bodyMatch`, reason: `${side} is a spec-only prediction and must state the full response: "bodyMatch": "subset" is only for a case recorded from a build or read from specs/fixtures/cases` });
  }
  return less;
}

/**
 * One http expectation vs another. A value one side states and the other does not is a gap, except where
 * the silent side is a recorded or frozen "subset" case (body keys), the stated value is {"$absent": true}
 * (saying nothing and saying "absent" agree), or the header is outside the contract (naming it is optional).
 */
function compareHttpExpect(a, b, at, gaps, ctx) {
  const less = statesLess(a, b, at, gaps, ctx);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'bodyMatch' || k === 'headers') continue;
    const ina = has(a, k);
    const inb = has(b, k);
    if (ina && inb) { compareExpect(a[k], b[k], `${at}.${k}`, gaps, less); continue; }
    if (isAbsent(ina ? a[k] : b[k])) continue;
    gaps.push({ path: `${at}.${k}`, reason: `only ${ina ? 'A' : 'B'} expects ${k}`, a: a[k], b: b[k] });
  }
  const ha = a.headers || {};
  const hb = b.headers || {};
  for (const h of new Set([...Object.keys(ha), ...Object.keys(hb)])) {
    const ina = has(ha, h);
    const inb = has(hb, h);
    if (ina && inb) { compareExpect(ha[h], hb[h], `${at}.headers.${h}`, gaps); continue; }
    if (isAbsent(ina ? ha[h] : hb[h]) || !ctx.contractual.has(h)) continue;
    gaps.push({ path: `${at}.headers.${h}`, reason: `only ${ina ? 'A' : 'B'} expects this contractual header (a header a side does not name is predicted absent)`, a: ha[h], b: hb[h] });
  }
}

/** Concurrent responses are a multiset: use the pairing with the fewest gaps. */
function compareResponses(ra, rb, at, gaps, ctx) {
  if (!Array.isArray(ra) || !Array.isArray(rb) || ra.length !== rb.length) { gaps.push({ path: at, reason: 'different numbers of concurrent responses', a: ra, b: rb }); return; }
  let best = null;
  const used = new Array(rb.length).fill(false);
  const pick = (i, acc) => {
    if (best && acc.length >= best.length) return;
    if (i === ra.length) { best = acc; return; }
    for (let j = 0; j < rb.length; j++) {
      if (used[j]) continue;
      const g = [];
      compareHttpExpect(ra[i], rb[j], `${at}[${i}]`, g, ctx);
      used[j] = true;
      pick(i + 1, acc.concat(g));
      used[j] = false;
    }
  };
  pick(0, []);
  gaps.push(...best);
}

/**
 * Compare two independently written expectations. Any disagreement is a gap. `less` names the side that may
 * leave object keys unstated (see statesLess); it does not reach into arrays, whose items compare in full.
 */
function compareExpect(a, b, at, gaps, less = NO_LESS) {
  if (isUnspecified(a) || isUnspecified(b)) {
    gaps.push({ path: at, reason: 'UNSPECIFIED: the spec does not determine this value', a: isUnspecified(a) ? a.$unspecified : a, b: isUnspecified(b) ? b.$unspecified : b });
    return;
  }
  if (L.isMatcher(a) || L.isMatcher(b)) {
    if (L.deepEqual(a, b)) return;
    const va = L.isVariableMatcher(a);
    const vb = L.isVariableMatcher(b);
    const reason = va !== vb
      ? `${va ? 'A' : 'B'} declares a degree of freedom that ${va ? 'B' : 'A'} pins to a value`
      : 'the two authors declare different freedoms';
    gaps.push({ path: at, reason, a, b });
    return;
  }
  const ta = L.jsonType(a);
  const tb = L.jsonType(b);
  if (ta !== tb) { gaps.push({ path: at, reason: `different types (${ta} vs ${tb})`, a, b }); return; }
  if (ta === 'array') {
    if (a.length !== b.length) { gaps.push({ path: at, reason: `different lengths (${a.length} vs ${b.length})`, a, b }); return; }
    a.forEach((x, i) => compareExpect(x, b[i], `${at}[${i}]`, gaps));
    return;
  }
  if (ta === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const ina = has(a, k);
      const inb = has(b, k);
      if (ina && inb) { compareExpect(a[k], b[k], `${at}.${k}`, gaps, less); continue; }
      // One side says nothing about this key. That agrees with {"$absent": true}, and it is excused where
      // the silent side may state less (a recorded or frozen "subset" case). Anywhere else it is a gap.
      if (isAbsent(ina ? a[k] : b[k]) || (ina ? less.b : less.a)) continue;
      gaps.push({ path: `${at}.${k}`, reason: `only ${ina ? 'A' : 'B'} expects this`, a: a[k], b: b[k] });
    }
    return;
  }
  if (a !== b) gaps.push({ path: at, reason: 'different values', a, b });
}

/** How many values an expectation states: each literal, matcher or empty container under status, headers, body, rows, … */
function countStated(expect) {
  const count = v => {
    if (Array.isArray(v)) return v.length ? v.reduce((n, x) => n + count(x), 0) : 1;
    if (L.isPlainObject(v) && !L.isMatcher(v) && !isUnspecified(v)) {
      const keys = Object.keys(v).filter(k => k !== 'bodyMatch');
      return keys.length ? keys.reduce((n, k) => n + count(v[k]), 0) : 1;
    }
    return 1;
  };
  return Object.keys(expect).filter(k => k !== 'bodyMatch').reduce((n, k) => n + count(expect[k]), 0);
}

/** Headers SPEC declares contractual beyond HTTP-10 (oracle.config.json#observedHeaders); none before Stage 04 writes the config. */
function configuredHeaders(p) {
  if (!fs.existsSync(p.oracleConfig)) return [];
  try { return (L.loadOracleConfig(p).cfg.observedHeaders || []).map(h => String(h).toLowerCase()); } catch { return []; }
}

function loadCaseSet(p, target) {
  const abs = path.resolve(target);
  const dir = fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
  const loaded = L.loadCases({ ...p, cases: dir });
  const cases = fs.statSync(abs).isDirectory() ? loaded.cases : loaded.cases.filter(c => path.resolve(p.root, c.file) === abs);
  if (loaded.errors.length) fail(`Invalid case files in ${target}:\n  ${loaded.errors.join('\n  ')}`);
  const fixtures = pathKey(path.resolve(p.cases));
  return { cases, hash: L.hashTree(abs), inFixtures: pathKey(abs) === fixtures || pathKey(abs).startsWith(fixtures + path.sep) };
}

function cmdDiffExpect(p, args) {
  if (typeof args.flags.a !== 'string' || typeof args.flags.b !== 'string') fail('diff-expect requires --a <dir|file> --b <dir|file>');
  const A = loadCaseSet(p, args.flags.a);
  const B = loadCaseSet(p, args.flags.b);
  const fixturesHash = fs.existsSync(p.cases) ? L.hashTree(p.cases) : null;
  // Who may state less than the full response (statesLess): a side read from the frozen oracle, by path or by
  // content, and any single case recorded from a build. Everything else is a spec-only prediction.
  const frozen = s => s.inFixtures || (fixturesHash !== null && s.hash === fixturesHash);
  const recorded = c => (c.derivedFrom || []).some(L.isRecordedCitation);
  const contractual = new Set([...CONTRACT_HEADERS, ...configuredHeaders(p)]);
  // What each side is: the frozen oracle, a recording of a build, or a spec-only prediction. For a prediction,
  // where it was written: the receipt of `sdd.cjs import --predictor` that wrote exactly these files, if any.
  const kindOf = s => (frozen(s) ? 'oracle' : s.cases.some(recorded) ? 'recording' : 'prediction');
  const sides = { a: kindOf(A), b: kindOf(B) };
  const lies = target => L.rel(p.root, path.resolve(target));
  const from = { a: sides.a === 'prediction' ? PR.provenance(p, A.hash, lies(args.flags.a)) : null, b: sides.b === 'prediction' ? PR.provenance(p, B.hash, lies(args.flags.b)) : null };
  // Two predictions that hold cases of one import (one side took them over from the other, or both from a third)
  // are one reading for those cases.
  const oneReading = sides.a === 'prediction' && sides.b === 'prediction' ? PR.sharedReading(from.a, from.b) : [];
  const stated = { a: 0, b: 0 };
  const byA = new Map(A.cases.map(c => [c.id, c]));
  const byB = new Map(B.cases.map(c => [c.id, c]));
  const gaps = [];
  const ids = [...new Set([...byA.keys(), ...byB.keys()])].sort();
  let compared = 0;
  let skippedGenerated = 0;
  for (const id of ids) {
    const a = byA.get(id);
    const b = byB.get(id);
    if (!a || !b) {
      if ((a || b).probe && !(a || b).steps.some(s => s.expect)) continue; // probe without expectations on one side only
      // Generated profile cases get their second interpretation from `oracle run` against the prototype, not from B.
      if (a && L.isGeneratedProfileCase(a)) { skippedGenerated++; continue; }
      gaps.push({ case: id, path: '', reason: `case only in ${a ? 'A' : 'B'}` });
      continue;
    }
    if (!a.steps.some(s => s.expect) && !b.steps.some(s => s.expect)) continue;
    compared++;
    const ctx = { may: { a: frozen(A) || recorded(a), b: frozen(B) || recorded(b) }, contractual };
    for (const [side, c] of [['A', a], ['B', b]]) {
      if (!(c.derivedFrom || []).length) gaps.push({ case: id, path: '', reason: `${side} cites no source (derivedFrom): an uncited prediction is a guess even if both agree` });
      else if (!L.specCitations(c).length) gaps.push({ case: id, path: '', reason: `${side} cites only recorded observations: a recorded value says what a build did, not why the spec requires it — cite SPEC, contracts or the profile` });
      else if (L.specCitations(c).flatMap(L.citationTargets).every(t => t.kind === 'decision')) gaps.push({ case: id, path: '', reason: `${side} cites only decision rows: a decision says why a value was chosen, and a builder who reads only the frozen set never sees it — cite SPEC, contracts or the profile` });
    }
    if (a.steps.length !== b.steps.length) { gaps.push({ case: id, path: 'steps', reason: `different step counts (${a.steps.length} vs ${b.steps.length})` }); continue; }
    a.steps.forEach((sa, i) => {
      const sb = b.steps[i];
      const reqA = { http: sa.http, query: sa.query, run: sa.run, parallel: sa.parallel, capture: sa.capture };
      const reqB = { http: sb.http, query: sb.query, run: sb.run, parallel: sb.parallel, capture: sb.capture };
      if (!L.deepEqual(JSON.parse(JSON.stringify(reqA)), JSON.parse(JSON.stringify(reqB)))) {
        gaps.push({ case: id, path: `steps[${i}]`, reason: 'requests differ: both authors must predict the SAME requests' });
        return;
      }
      if (!sa.expect && !sb.expect) return;
      const g = [];
      const ea = sa.expect ? normalizePrediction(sa.expect) : null;
      const eb = sb.expect ? normalizePrediction(sb.expect) : null;
      const at = `steps[${i}].expect`;
      if (ea) stated.a += countStated(ea);
      if (eb) stated.b += countStated(eb);
      if (!ea || !eb) g.push({ path: at, reason: `only ${ea ? 'A' : 'B'} has expectations for this step` });
      else if (sa.parallel) compareResponses(ea.responses, eb.responses, `${at}.responses`, g, ctx);
      else if (sa.http) compareHttpExpect(ea, eb, at, g, ctx);
      else compareExpect(withoutMode(ea), withoutMode(eb), at, g, statesLess(ea, eb, at, g, ctx)); // query / run steps
      for (const x of g) gaps.push({ case: id, ...x });
    });
  }
  const divergent = new Set(gaps.map(g => g.case));
  for (const g of gaps) console.log(`≠ ${g.case} ${g.path}: ${g.reason}${'a' in g || 'b' in g ? `; A=${short(g.a)} B=${short(g.b)}` : ''}`);
  const label = typeof args.flags.label === 'string' ? args.flags.label : 'latest';
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: 'diff-expect',
    label,
    a: args.flags.a,
    b: args.flags.b,
    aHash: A.hash,
    bHash: B.hash,
    identical: A.hash === B.hash,
    fixturesHash,
    aIsFixtures: A.hash === fixturesHash,
    sides,
    predictions: from,
    ...(oneReading.length ? { oneReading } : {}),
    finishedAt: new Date().toISOString(),
    totalCases: compared,
    // Values each side states in the compared cases: a prediction that says little shows here as well as in the gaps.
    statedValues: stated,
    skippedGenerated,
    divergentCases: divergent.size,
    gaps,
  };
  const out = path.join(p.oracleLogs, `expectdiff-${label}.json`);
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'diff-expect', { on: label, filtered: false, cases: compared, failing: divergent.size });
  console.log(`\n${compared} case(s) compared: ${divergent.size} with gaps, ${gaps.length} gap(s); A states ${stated.a} value(s), B states ${stated.b}${skippedGenerated ? `; ${skippedGenerated} generated profile case(s) skipped (graded against the prototype by oracle run)` : ''} → ${L.rel(p.root, out)}`);
  if (gaps.length) console.log('Resolve every gap in the SPEC (Stage 03 before freeze, Stage 00 after) — never by picking one author\'s answer. Where only one side expects a value, the other side states its own prediction from the spec; it never copies.');
  if (A.hash === B.hash) console.log('⚠ A and B are byte-identical: this is not an independent prediction and will not satisfy the stage gates.');
  else if (oneReading.length) console.log(`⚠ A and B both hold predictions of ${oneReading.join(', ')}: one side took cases over from the other's import, or both from the same one. For those cases the two sides are one reading, and this will not satisfy the stage gates. Each author predicts in a folder of its own, which takes in only that author's earlier import (--predictions).`);
  for (const side of ['a', 'b']) {
    if (sides[side] !== 'prediction') continue;
    const S = side.toUpperCase();
    const f = from[side];
    if (!f) console.log(`${S}: not imported from a predictor workspace (sdd.cjs export --predictor, then import --predictor): the tool cannot tell what its author could read.`);
    else if (f.changed.length) console.log(`${S}: written in a predictor workspace (${f.workspace}), from an earlier text: ${f.changed.join(', ')} changed since${PR.carriedNote(f)}. sdd.cjs export --predictor ${f.workspace} --update, the author predicts the affected cases again, then import again.`);
    else console.log(`${S}: written in a predictor workspace (${f.workspace}), from the files as they are now${PR.carriedNote(f)}.`);
  }
  return gaps.length ? 1 : 0;
}

// ========== strip-expect ==========

function cmdStripExpect(p, args) {
  if (typeof args.flags.from !== 'string' || typeof args.flags.out !== 'string') fail('strip-expect requires --from <dir|file> --out <dir>');
  const src = path.resolve(args.flags.from);
  const outDir = path.resolve(args.flags.out);
  const files = fs.statSync(src).isDirectory() ? L.listFiles(src).filter(f => f.endsWith('.json')) : [src];
  let n = 0;
  for (const f of files) {
    const data = L.readJson(f);
    // Probes have no expectations; generated profile cases are not predicted by B (see diff-expect).
    const cases = (data.cases || []).filter(L.needsPrediction).map(L.stripCase);
    n += cases.length;
    if (!cases.length) continue;
    L.writeJson(path.join(outDir, path.relative(fs.statSync(src).isDirectory() ? src : path.dirname(src), f)), { suite: data.suite, description: L.SKELETON_DESCRIPTION, cases });
  }
  console.log(`${n} request-only case(s) → ${L.rel(p.root, outDir)}`);
  return 0;
}

// ========== record ==========

const ANY_UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
const WHOLE_UUID = new RegExp(`^${ANY_UUID.source}$`);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const isTimestamp = v => L.TYPE_PATTERNS.datetime.test(v) || L.TYPE_PATTERNS.rfc3339.test(v);
/** Text as a pattern that matches only that text. A slash needs no escape, and a spec-only author writes none. */
const patternOfText = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * A step that can have changed what the build holds: a command, or a request that is not a read. A request the
 * build answered from its idempotency store (`Idempotent-Replay: true`) was not carried out a second time.
 */
function changes(step, obs) {
  if (step.run) return true;
  const sent = step.http ? [step.http] : step.parallel || [];
  const answers = step.http ? [obs] : obs.responses || [];
  return sent.some((h, n) => !SAFE_METHODS.has(String(h.method).toUpperCase()) && !(answers[n] && answers[n].headers['idempotent-replay'] === 'true'));
}

/**
 * What is known about each value the case captured before step `i`: the field it was read from, the object that
 * field belongs to (by its `id`), whether the value is one the spec leaves free (`whole`) or a text that carries
 * one (`free`: the path of a created resource, captured from its Location), and whether a request sent since then
 * can have changed anything. Only strings are kept: a number is equal to too many things to be named by a capture.
 */
function capturesBefore(c, run, i, isFree) {
  const known = new Map();
  for (let j = 0; j < i; j++) {
    for (const [name, expr] of Object.entries(c.steps[j].capture || {})) {
      const obs = run.steps[j].obs;
      const value = L.getPath(obs, expr);
      known.delete(name);
      if (typeof value !== 'string') continue;
      const cut = expr.endsWith(']') ? -1 : expr.lastIndexOf('.');
      const owner = cut > 0 ? L.getPath(obs, expr.slice(0, cut)) : null;
      const at = /^(body|rows|stdoutJson)(?=[.[]|$)/.test(expr) ? expr.replace(/^(body|rows|stdoutJson)/, () => '$') : null;
      const declared = at !== null && isFree(at);
      known.set(name, {
        name,
        value,
        key: cut > 0 ? expr.slice(cut + 1) : undefined,
        entity: L.isPlainObject(owner) && typeof owner.id === 'string' ? owner.id : undefined,
        whole: declared || WHOLE_UUID.test(value) || isTimestamp(value),
        free: declared || ANY_UUID.test(value) || isTimestamp(value),
        changedSince: c.steps.slice(j + 1, i + 1).some((step, n) => changes(step, run.steps[j + 1 + n].obs)),
      });
    }
  }
  return [...known.values()];
}

/**
 * An observed value as an expectation (oracle-standard.md §Prototype recording). The aim is what a spec-only
 * author writes for the same response, so that the interpretation diff shows where the spec is open and not
 * where two notations differ:
 *  - a value the project declares free (variablePaths) is the captured value it is the same as, else the matcher of its type;
 *  - a string that carries captured values is the template string, and one that carries a new id is a pattern;
 *  - everything else is itself, also where an earlier step captured it: the spec pins it, so it is written out.
 * `at` is the path of the value in a body, in rows or in stdoutJson ($…), null anywhere else; `owner` is the object it is a member of.
 */
function generalize(value, ctx, at = null, key, owner) {
  if (typeof value === 'string') return generalizeString(value, ctx, at, key, owner);
  if (at !== null && value !== null && ctx.isFree(at)) return { $type: Number.isInteger(value) ? 'integer' : L.jsonType(value) };
  if (Array.isArray(value)) return value.map((v, i) => generalize(v, ctx, at === null ? null : `${at}[${i}]`, undefined, value));
  if (L.isPlainObject(value)) {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = generalize(v, ctx, at === null ? null : `${at}.${k}`, k, value);
    return o;
  }
  return value;
}

function generalizeString(value, ctx, at, key, owner) {
  const free = at !== null && ctx.isFree(at);
  // The same value as a captured one. The capture of a value the spec pins (an ETag, a title) never stands in for
  // it: a spec-only author writes that value out.
  const equal = ctx.captures.filter(c => c.value === value && (free || c.whole));
  if (equal.length) {
    const sameObject = c => c.entity === undefined || !L.isPlainObject(owner) || typeof owner.id !== 'string' || owner.id === c.entity;
    const sameField = c => c.key !== undefined && c.key === key;
    // Two timestamps are equal whenever they fall into one step of the frozen granularity (ENV-6), so an equal
    // timestamp is the captured one only as the same field of the same object, or while nothing was changed since.
    const same = isTimestamp(value)
      ? equal.find(c => sameObject(c) && sameField(c)) || equal.find(c => sameObject(c) && !c.changedSince)
      : equal.find(sameField) || equal[0];
    if (same) return `{{${same.name}}}`;
  }
  const type = ['uuidv7', 'uuid', 'datetime', 'rfc3339'].find(t => L.TYPE_PATTERNS[t].test(value));
  if (type) return { $type: type };
  if (free) return { $type: 'string' };
  // A string that carries values the spec leaves free: captured ones (the path of a note created earlier), new
  // ids (the Location of a created resource), or both.
  let s = value;
  // The shortest first: a captured id is named before a captured path that contains it ("/notes/{{noteId}}", and
  // "{{loc}}" only where the id itself was not captured).
  for (const c of [...ctx.captures].sort((a, b) => a.value.length - b.value.length)) {
    if (c.free && !isTimestamp(c.value) && c.value.length >= 4) s = s.split(c.value).join(`\u0000${c.name}\u0000`);
  }
  const parts = s.split(/(\u0000[^\u0000]+\u0000)/);
  const captured = part => part.startsWith('\u0000');
  const template = part => `{{${part.slice(1, -1)}}}`;
  const text = parts.filter(part => !captured(part));
  const newId = text.some(part => ANY_UUID.test(part));
  if (parts.length === 1 && !newId) return value;
  // Captured values only: the template string says it exactly. (Text that holds "{{" itself cannot be written that way.)
  if (!newId && !text.some(part => part.includes('{{'))) return parts.map(part => (captured(part) ? template(part) : part)).join('');
  // A new id: an anchored pattern, the id as the pattern of its type (§Matching), captured values as templates
  // (rendered, and escaped, before the pattern is used).
  const idPattern = id => (L.TYPE_PATTERNS.uuidv7.test(id) ? L.idPattern('uuidv7') : L.TYPE_PATTERNS.uuid.test(id) ? L.idPattern('uuid') : ANY_UUID.source);
  const pattern = part => part.split(new RegExp(`(${ANY_UUID.source})`)).map((piece, n) => (n % 2 ? idPattern(piece) : patternOfText(piece))).join('');
  return { $regex: `^${parts.map(part => (captured(part) ? template(part) : pattern(part))).join('')}$` };
}

/**
 * What one observed response states: its status, the contractual headers it carries (`names`) and its body.
 * A response without contractual headers states `{}`, and one without a body states that it has none: both are
 * observations, and `oracle run` holds a build to them (an expectation without `headers` or `body` holds it to nothing there).
 */
function synthesizeHttp(obs, ctx, names) {
  const headers = {};
  for (const h of names) if (obs.headers[h] !== undefined) headers[h] = generalize(obs.headers[h], ctx, null, h, obs.headers);
  return { status: obs.status, headers, body: obs.body !== null ? generalize(obs.body, ctx, '$') : { $absent: true } };
}

function synthesizeExpect(s, names, ctx) {
  if (s.kind === 'http') return synthesizeHttp(s.obs, ctx, names);
  // Concurrent responses are graded as a multiset, so the order they are written in carries no meaning.
  if (s.kind === 'parallel') return { responses: s.obs.responses.map(r => synthesizeHttp(r, ctx, names)) };
  if (s.kind === 'query') return { rows: generalize(s.obs.rows, ctx, '$') };
  const e = { exitCode: s.obs.exitCode };
  if (s.obs.stdoutJson !== undefined) e.stdoutJson = generalize(s.obs.stdoutJson, ctx, '$');
  else e.stdout = generalize(s.obs.stdout, ctx);
  return e;
}

async function cmdRecord(p, args) {
  if (typeof args.flags.target !== 'string' || typeof args.flags.out !== 'string') fail('record requires --target <name> and --out <file>');
  const outFile = path.resolve(args.flags.out);
  if (L.isInside(p.fixtures, outFile)) fail('record never writes into specs/fixtures/ (frozen); write elsewhere, review, then move the cases in before freezing');
  const { cfg, cases, variablePaths } = loadProject(p, typeof args.flags['cases-dir'] === 'string' ? args.flags['cases-dir'] : null);
  const { selected, filtered } = selectCases(cases, args.flags, { includeProbes: true });
  const target = resolveTarget(cfg, args.flags.target);
  warnUnsetEnv(selected, target);
  await waitReady(cfg, target);
  const stamp = new Date().toISOString();
  const isFree = at => variablePaths.some(re => re.test(at));
  // Every contractual header the response carries is recorded: the HTTP-10 set and the ones SPEC adds
  // (observedHeaders). diff-expect reads a header that a side does not name as "absent".
  const names = [...new Set([...RECORDED_HEADERS, ...(cfg.observedHeaders || [])])];
  const recorded = [];
  // An expectation states a number by its value. How the target wrote it is said here, once.
  const forms = [];
  for (const c of selected) {
    const r = await runCase(p, cfg, target, c, 'observe', L.newGenerator());
    if (r.status === 'error') { console.log(`! ${c.id}: ${r.error} (skipped)`); continue; }
    r.steps.forEach((s, i) => { for (const [at, text] of writtenPlaces(s)) forms.push(`${c.id} step ${i + 1} ${at}, written ${text}`); });
    const { probe, file, suite, ...rest } = c;
    const steps = c.steps.map((step, i) => (step.expect ? step : { ...step, expect: synthesizeExpect(r.steps[i], names, { isFree, captures: capturesBefore(c, r, i, isFree) }) }));
    recorded.push({
      ...rest,
      phase: c.phase || 1,
      derivedFrom: [...(c.derivedFrom || []), `recorded:${target.name}@${stamp}`],
      steps,
    });
    console.log(`● ${c.id} recorded (${c.steps.filter(s => !s.expect).length} expectation(s) filled)`);
  }
  L.writeJson(outFile, { suite: 'recorded', description: `Characterization of target "${target.name}" at ${stamp}. Review every expectation: recorded behavior includes existing bugs.`, cases: recorded });
  // A case the target could not be observed on was skipped above: it is the one count of this command that is not green.
  L.logActivity(p, 'oracle', 'record', { on: target.name, filtered, cases: selected.length, failing: selected.length - recorded.length });
  console.log(`\nWrote ${recorded.length} case(s) → ${outFile}`);
  if (forms.length) console.log(`⚠ "${target.name}" wrote an integer another way than in plain digits in ${forms.length} place(s); the first: ${forms[0]}. The profile asks for plain digits (SER-15: 1, never 1.0), and a recorded expectation holds a build to that: it fails on this target wherever it states such a number. A project that keeps the form overrides SER-15 (contracts/manifest.json#profileOverrides, SPEC §11): numbers are then compared by their value alone.`);
  return 0;
}

// ========== demo ==========

/** How many replays the report remembers. */
const DEMO_HISTORY = 50;
/**
 * The least time between the two observations of a case when a version is kept (ms). A value read from the clock
 * at the grain of a second (a token that carries its time of issue, a time in seconds) is another one after it:
 * it is found to vary before anyone is shown the version, and a later replay does not take it for a change.
 */
const DEMO_GAP_MS = 1100;
const DEMO_GAP_MAX_MS = 600000;
/**
 * A value that is a moment "follows the clock" when, counted from the moment its case was sent, it is the same at
 * the two observations of a version to within the first span (ms). A replay then holds it to that distance, to
 * within the second span: wide enough for a slow run and a clock that is a little off, far too narrow for a time
 * that is no longer read from the clock (1970-01-01) or is written in another zone.
 */
const DEMO_CLOCK_SAME_MS = 60000;
const DEMO_CLOCK_MS = 900000;
/**
 * A moment that is the same at the two observations of a version, and no further than this from the time its case
 * ran (ms), is read from a clock that steps slowly: a build started as the profile's ENV-6 has it gives its
 * timestamps to the minute. It is not seen to move, and it will have moved by the next replay: a replay takes the
 * value that was kept or, where it is another one, holds it to the clock like a moment that was seen to move.
 */
const DEMO_NEAR_MS = 90000;
const DEMO_CONFIG = '"targets": { "default": { "baseUrl": "…" } } (a cli: "env" that locates the executable), a "reset" hook named in "defaultSetup", and "readiness"';
const DEMO_NEXT = 'the next demo is a new version, with a row of its own in specs/logs/02-prototype.md';
const DEMO_VARIABLE = 'A value that is another one by nature and was the same at the two observations of the version (a date, a random pick): declare its path in oracle.config.json#variablePaths, and a replay holds it to what it is and to the places that repeat it.';
const DEMO_COUNTS = 'A line "then the same value as <place> → now another" on two whole numbers is a change where the two name one thing (a note, and the note a read of it answers with). Where they count two kinds of things (the ids of notes and of comments, one more of each at every run), they only ran side by side when the version was kept, something has since moved one of them alone, and nothing has changed: say so to the user and keep the next version, which no longer holds the two together (a text that carries the number is listed with it). A `reset` that puts such counts back keeps them from varying at all.';
const ISO_STAMP = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})';
const ISO_WHOLE = new RegExp(`^${ISO_STAMP}$`);
const ISO_SPLIT = new RegExp(`(${ISO_STAMP})`);
const ISO_ALL = new RegExp(ISO_STAMP, 'g');
const UUID_ALL = new RegExp(ANY_UUID.source, 'g');
const NO_TOKENS = new Map();
/** A JSON text as its strings and its numbers, each as it is written. */
const JSON_LEXEME = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const DAY_MS = 86400000;
/**
 * A text that is a date and time as an answer writes one: ISO 8601 (a date alone too), or the date of an HTTP
 * header. Nothing looser counts: read by `Date.parse` alone, "note 5" is a day in 2001.
 */
const MOMENT_TEXT = /^(?:\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?|(?:[A-Za-z]{3}, )?\d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} (?:GMT|UTC|[+-]\d{4}))$/;
const NUL = String.fromCharCode(0);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const zoneOf = t => (t.endsWith('Z') ? 'Z' : 'offset');
const kindOf = v => (v === undefined ? 'absent' : v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v);
/** A place of an answer as the words of a line (body.items[0].title). `at`, its keys, is what the tool goes by: a key with a dot in it stays one key. */
const placeOf = at => at.reduce((s, k) => (typeof k === 'number' ? `${s}[${k}]` : s ? `${s}.${k}` : String(k)), '');
const placeKey = (step, at) => `${step} ${JSON.stringify(at)}`;
const tieKey = v => `${typeof v} ${v}`;
/** What a comparison leaves out, said where its result is printed: a value the project declares variable is held to what it is and to the places that repeat it, not to its value. */
const demoFree = cfg => ((cfg.variablePaths || []).length ? ` Not held to its value: what oracle.config.json#variablePaths declares variable (${cfg.variablePaths.join(', ')}).` : '');

/** Whether every number of a JSON text reads back as it is written: 10.50, 1e3 and an integer past 2^53 do not. */
const readsBack = text => (text.match(JSON_LEXEME) || []).every(x => x[0] === '"' || String(Number(x)) === x);

/**
 * An answer as a demo keeps it. What reading it as JSON does not give back as it was written is kept as the text it
 * is: a body that is one JSON text or the JSON `null` (read as JSON, `"pong"` is the text pong and `null` is no
 * body), and a body with a number such as 10.50 or one past 2^53. A body that is no text is kept as its size and
 * its hash. A reader is shown what the prototype sent, and a replay compares that.
 */
function demoAnswer(kind, obs) {
  const body = o => {
    // A demo keeps a body whose numbers do not read back as the text it is (below): the text says how each was written.
    delete o.written;
    const raw = o.raw;
    if (!Buffer.isBuffer(raw) || !raw.length) return;
    const text = raw.toString('utf8');
    if (text.includes(NUL) || !Buffer.from(text, 'utf8').equals(raw)) o.body = `(not text: ${raw.length} byte(s), sha256 ${crypto.createHash('sha256').update(raw).digest('hex')})`;
    else if (o.body === null || typeof o.body === 'string' ? o.body !== text : !readsBack(text)) o.body = text;
  };
  if (kind === 'http') body(obs);
  else if (kind === 'parallel') obs.responses.forEach(body);
  else if (kind === 'run') {
    delete obs.written;
    if (obs.stdoutJson !== undefined && !readsBack(obs.stdout)) delete obs.stdoutJson;
  }
  return obs;
}

/**
 * What is kept of an answer, with every value its requests read from the environment (`{{$env:NAME}}`, 8
 * characters or more: a credential as a rule) written as the name it has there, wherever the answer repeats it.
 * A transcript is a file of the project: it holds no credential the project did not write down itself.
 */
function demoHide(v, gen) {
  if (!gen.envRead || !gen.envRead.size) return v;
  const walk = x => (typeof x === 'string' ? L.hideEnv(x, gen, 8)
    : Array.isArray(x) ? x.map(walk)
      : L.isPlainObject(x) ? Object.fromEntries(Object.entries(x).map(([k, y]) => [walk(k), walk(y)])) : x);
  return walk(v);
}

/** The requests of a case sent once, each answer as a demo keeps it. */
async function demoRun(p, cfg, target, c, gen) {
  const r = await runCase(p, cfg, target, c, 'observe', gen);
  for (const s of r.steps) {
    s.obs = demoHide(demoAnswer(s.kind, s.obs), gen);
    s.after = demoHide(s.after, gen);
  }
  return r;
}

/** A place as a `variablePaths` pattern is matched against it ($.items[0].id), or null: such a pattern is about a body, the rows of a query, or what a command printed as JSON. */
function declaredPath(at) {
  const root = at[0] === 'responses' ? 2 : 0;
  if (!['body', 'rows', 'stdoutJson'].includes(at[root])) return null;
  return at.slice(root + 1).reduce((s, k) => (typeof k === 'number' ? `${s}[${k}]` : `${s}.${k}`), '$');
}

/**
 * Whether a value can be said to be "the same one" as the value of another place: an id can. A value read from the
 * clock cannot (two of them are equal whenever they fall into one tick, and no longer when a tick falls between
 * the two), and so neither can a text with a timestamp in it. Nor can a boolean. `at`: when the answers were
 * observed (ms).
 */
function tieable(v, at) {
  if (typeof v === 'number') return !(Math.abs(v - at) < 3660 * DAY_MS || Math.abs(v * 1000 - at) < 3660 * DAY_MS);
  if (typeof v !== 'string' || !v || ISO_SPLIT.test(v)) return false;
  const t = MOMENT_TEXT.test(v) ? Date.parse(v) : NaN;
  return !(Number.isFinite(t) && Math.abs(t - at) < 2 * DAY_MS);
}

/**
 * A value as a moment (ms), where it is one: a text that is a date and time (MOMENT_TEXT), or a number of seconds
 * or of milliseconds within ten years of `ref`. Else null.
 */
function instantOf(v, ref) {
  if (typeof v === 'number') return Math.abs(v - ref) < 3660 * DAY_MS ? v : Math.abs(v * 1000 - ref) < 3660 * DAY_MS ? v * 1000 : null;
  if (typeof v !== 'string' || v.length > 64 || !MOMENT_TEXT.test(v)) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * A value that the texts of later answers may carry: one line, long enough not to be met by accident, and nothing
 * read from the clock (two such values are the same whenever they fall into one tick, and that says nothing).
 * `at`: when it was observed (ms). Such a text is named wherever it stands (`demoCanon`).
 */
const carried = (v, at) => typeof v === 'string' && v.length >= 4 && v.length <= 256 && !v.includes('\n') && tieable(v, at);
/**
 * A number that the texts of later answers may carry: a whole one that is no moment (an id that counts up, carried
 * as `/notes/17`). It is short enough to stand in a text by accident (`page 1`), and to be what two places gave by
 * accident, so where a text carries one, and the number of which place, is learned from the two observations of
 * a version (`demoSpots`, `demoReadings`).
 */
const counted = (v, at) => Number.isSafeInteger(v) && v >= 0 && tieable(v, at);
/** A number is looked for in a text while it stands there no more often than an id is repeated, and of the numbers known the first so many. */
const DEMO_NUMBER_TIMES = 32;
const DEMO_NUMBERS = 64;
const isDigit = ch => ch >= '0' && ch <= '9';
/** Whether the digits at text[from, to) are a piece of a longer number there: 15 in 150, 5 in 1.5 or in 1,500. */
const inNumber = (text, from, to) => {
  const [before, after] = [text[from - 1] || '', text[to] || ''];
  if (isDigit(before) || isDigit(after)) return true;
  if ((before === '.' || before === ',') && isDigit(text[from - 2] || '')) return true;
  return (after === '.' || after === ',') && isDigit(text[to + 1] || '');
};
/** Whether text[from, to) begins or ends inside a run of digits: the "/notes/1" that "/notes/10" begins with is a piece of another address. */
const cutsNumber = (text, from, to) => (isDigit(text[from] || '') && isDigit(text[from - 1] || '')) || (isDigit(text[to - 1] || '') && isDigit(text[to] || ''));

/**
 * Where the numbers that earlier places gave stand in a text as numbers of their own (`gave`: number → the places
 * that gave it, in the order of the requests): [{ from, to, labels }], in the order of the text. Never inside an
 * id or a timestamp.
 */
function demoNumbers(text, gave) {
  const tokens = [...text.matchAll(UUID_ALL), ...text.matchAll(ISO_ALL)].map(m => [m.index, m.index + m[0].length]).sort((x, y) => x[0] - y[0]);
  const out = [];
  let numbers = 0;
  for (const [value, labels] of gave) {
    if (++numbers > DEMO_NUMBERS) break;
    const needle = String(value);
    const found = [];
    let t = 0;
    for (let i = text.indexOf(needle); i >= 0 && found.length <= DEMO_NUMBER_TIMES; i = text.indexOf(needle, i + needle.length)) {
      const to = i + needle.length;
      if (inNumber(text, i, to)) continue;
      while (t < tokens.length && tokens[t][1] <= i) t++;
      if (t < tokens.length && tokens[t][0] < to) continue;
      found.push({ from: i, to, labels });
    }
    if (found.length <= DEMO_NUMBER_TIMES) out.push(...found);
  }
  return out.sort((x, y) => x.from - y.from);
}

/** The numbers of `demoNumbers` by the line they stand in: line → [{ from, to, labels }], counted within that line. */
function demoSpots(text, gave) {
  const out = new Map();
  if (!gave.size) return out;
  let [line, start] = [0, 0];
  for (const s of demoNumbers(text, gave)) {
    for (let next = text.indexOf('\n', start); next >= 0 && next < s.from; next = text.indexOf('\n', start)) { line++; start = next + 1; }
    if (!out.has(line)) out.set(line, []);
    out.get(line).push({ from: s.from - start, to: s.to - start, labels: s.labels });
  }
  return out;
}

/** What a version says of the numbers its text carries (`numbers`: [[line, from, length, place]]), by line; null where it says nothing. */
function spotsOf(numbers) {
  if (!Array.isArray(numbers) || !numbers.length) return null;
  const out = new Map();
  for (const x of numbers) {
    if (!Array.isArray(x) || ![x[0], x[1], x[2]].every(n => Number.isInteger(n) && n >= 0) || typeof x[3] !== 'string') continue;
    if (!out.has(x[0])) out.set(x[0], []);
    out.get(x[0]).push({ from: x[1], to: x[1] + x[2], label: x[3] });
  }
  for (const list of out.values()) list.sort((p, q) => p.from - q.from);
  return out.size ? out : null;
}

/** The numbers a text carries by line (`spots`), as places of the whole text: [{ from, to, label }]. Only where the text has digits there. */
function spotsIn(text, spots) {
  const out = [];
  let start = 0;
  text.split('\n').forEach((line, n) => {
    for (const s of spots.get(n) || []) {
      if (s.to <= line.length && /^\d+$/.test(line.slice(s.from, s.to))) out.push({ from: start + s.from, to: start + s.to, label: s.label });
    }
    start += line.length + 1;
  });
  return out;
}

/**
 * The lines of `demoCanon` with every number the version carries (['#', place, digits]) written as `say(place)`
 * gives it (as the version has it where that gives null), as one text with what stands around it.
 */
function demoFill(lines, say) {
  return lines.map(line => {
    const out = [];
    for (const piece of line) {
      let s = piece;
      if (typeof piece !== 'string') {
        if (piece[0] !== '#') { out.push(piece); continue; }
        s = say(piece[1]);
        if (s === null) s = piece[2];
      }
      if (typeof out[out.length - 1] === 'string') out[out.length - 1] += s;
      else if (s) out.push(s);
    }
    return out;
  });
}

/** Whether a line has these digits as a number of their own. */
const standsIn = (line, digits) => {
  for (let i = line.indexOf(digits); i >= 0; i = line.indexOf(digits, i + 1)) if (!inNumber(line, i, i + digits.length)) return true;
  return false;
};

/**
 * The ways to read the numbers of a line (`options`: for each of them, the places that may have given it): for
 * each number a place, or null (a number that only stands there). The readings that take the most numbers from a
 * place come first, the one that takes none is left out, and there are no more than a few hundred.
 */
function demoReadings(options) {
  let lists = options.map(o => [...o, null]);
  const size = () => lists.reduce((n, l) => n * l.length, 1);
  if (size() > 512) lists = lists.map(l => (l.length > 2 ? [l[0], null] : l));
  if (size() > 512) return lists.some(l => l[0] !== null) ? [lists.map(l => l[0])] : [];
  let out = [[]];
  for (const l of lists) out = out.flatMap(done => l.map(x => [...done, x]));
  const places = r => r.filter(x => x !== null).length;
  return out.filter(places).sort((x, y) => places(y) - places(x));
}

/** The address the requests went to, as an answer can hold it (a Location, a link): [[text, name]], the whole address first. */
function demoBase(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl) return [];
  const out = [[baseUrl, 'base']];
  try { const host = new URL(baseUrl).host; if (host) out.push([host, 'host']); } catch { /* not an address a URL has: only as it is written */ }
  return out;
}

/** The pieces of a text (`segs`: texts, and marks already set) with every `needle` in a text replaced by `mark`. A mark is a list, so no text can be taken for one. */
const cutAt = (segs, needle, mark) => segs.flatMap(s => (typeof s === 'string' ? s.split(needle).flatMap((piece, n) => (n ? [mark, piece] : [piece])) : [s]));
/** A text with the address its requests went to taken out: two texts that differ only in that address are the same under it. */
const unbased = (text, base) => base.reduce((segs, [needle, name]) => cutAt(segs, needle, [name]), [text]);

/**
 * A text as a comparison reads it: its lines, each a list of pieces. A piece is a text, or a mark:
 *   ['base'] or ['host']    the address the requests went to (`base`);
 *   ['=', place]            a value that is new at every run and that another place of the answers gave (`known`:
 *                           value → that place; `skip`: a place whose own value is read as it is written);
 *   ['id', text]            an id (a UUID), with the text it has;
 *   ['time', zone, text]    a timestamp, whether it is written with Z or with an offset, and the text it has;
 *   ['#', place, digits]    the number such a place gave, where the version is known to carry it (`carries`:
 *                           [{ from, to, label }]): `demoFill` writes it as that place gives it at another run.
 * Two texts that differ only in the address, or in the value such a place gave, read the same.
 */
function demoCanon(text, known, base, skip, carries = null) {
  const tokens = [];
  for (const m of text.matchAll(UUID_ALL)) tokens.push({ from: m.index, to: m.index + m[0].length, mark: ['id', m[0]] });
  for (const m of text.matchAll(ISO_ALL)) tokens.push({ from: m.index, to: m.index + m[0].length, mark: ['time', zoneOf(m[0]), m[0]] });
  tokens.sort((a, b) => a.from - b.from);
  const spans = [];
  const taken = (from, to) => spans.some(s => from < s.to && s.from < to);
  // Never a piece of an id or of a timestamp: a short value is met inside one by accident.
  const splits = (from, to) => tokens.some(t => from < t.to && t.from < to && !(from <= t.from && t.to <= to));
  // What the version is known to carry is that, whatever else its digits could be read as.
  for (const s of carries || []) {
    if (s.from >= 0 && s.from < s.to && s.to <= text.length && !taken(s.from, s.to)) spans.push({ from: s.from, to: s.to, mark: ['#', s.label, text.slice(s.from, s.to)] });
  }
  // Nor a piece of a longer number: "/notes/1" is not what "/notes/10" begins with.
  const name = (needle, mark) => {
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
      const to = i + needle.length;
      if (!taken(i, to) && !splits(i, to) && !cutsNumber(text, i, to)) spans.push({ from: i, to, mark });
    }
  };
  for (const [needle, mark] of base) name(needle, [mark]);
  // The shortest first: an id is named before a path that contains it.
  for (const [value, place] of [...known].filter(k => k[1] !== skip).sort((a, b) => a[0].length - b[0].length)) name(value, ['=', place]);
  const named = [...spans];
  for (const t of tokens) if (!named.some(s => t.from < s.to && s.from < t.to)) spans.push(t);
  spans.sort((a, b) => a.from - b.from);
  const lines = [[]];
  const put = s => s.split('\n').forEach((piece, n) => { if (n) lines.push([]); if (piece) lines[lines.length - 1].push(piece); });
  let at = 0;
  for (const s of spans) {
    if (s.from < at) continue;
    put(text.slice(at, s.from));
    lines[lines.length - 1].push(s.mark);
    at = s.to;
  }
  put(text.slice(at));
  return lines;
}

/**
 * What two observations of one line differ in, where they read alike: the ids and the timestamps of the line that
 * are another one each time, [[n, then, now]] (n: which of its ids and timestamps, counted from 0), and with them
 * its timestamps that are the same both times (whether such a one is read from a slow clock is the caller's to
 * say). null: the two differ in something else, and the line is one that is new at every run.
 */
function demoLineLoose(A, B) {
  if (A.length !== B.length) return null;
  const loose = [];
  let n = -1;
  for (let i = 0; i < A.length; i++) {
    const [x, y] = [A[i], B[i]];
    if (typeof x === 'string' || typeof y === 'string') { if (x !== y) return null; continue; }
    if (x[0] !== y[0]) return null;
    if (x[0] === '=') { if (x[1] !== y[1]) return null; continue; }
    if (x[0] !== 'id' && x[0] !== 'time') continue;
    n++;
    if (x[x.length - 1] === y[y.length - 1]) { if (x[0] === 'time') loose.push([n, x, y]); continue; }
    if (x[0] === 'time' && x[1] !== y[1]) return null;
    loose.push([n, x, y]);
  }
  return loose;
}

/**
 * Whether a line reads now (`B`) as the kept one (`A`). `loose`: its ids and timestamps that are not held to their
 * value (n → { clock: how far such a timestamp was from the moment its case was sent, or null; steady: it was the
 * same at both observations of the version }): each is held to its form, and `onClock(entry, then, now)` says
 * whether a timestamp still follows the clock. Every other piece is held to what it is.
 */
function demoLineSame(A, B, loose, onClock) {
  if (A.length !== B.length) return false;
  let n = -1;
  for (let i = 0; i < A.length; i++) {
    const [x, y] = [A[i], B[i]];
    if (typeof x === 'string' || typeof y === 'string') { if (x !== y) return false; continue; }
    if (x[0] !== y[0]) return false;
    if (x[0] === '=') { if (x[1] !== y[1]) return false; continue; }
    if (x[0] !== 'id' && x[0] !== 'time') continue;
    n++;
    if (!loose.has(n)) { if (x[x.length - 1] !== y[y.length - 1]) return false; continue; }
    if (x[0] === 'time' && (x[1] !== y[1] || !onClock(loose.get(n), x[2], y[2]))) return false;
  }
  return true;
}

/** A line as `demoCanon` reads it, for a reader: the value another place gave is named by that place, and an id or a timestamp that is new at every run (`loose`) by what it is. */
function demoSaid(line, loose) {
  let n = -1;
  return line.map(s => {
    if (typeof s === 'string') return s;
    if (s[0] === '=') return `<step ${s[1]}>`;
    if (s[0] !== 'id' && s[0] !== 'time') return `<${s[0]}>`;
    n++;
    return loose.has(n) ? `<${s[0]}>` : s[s.length - 1];
  }).join('');
}

/**
 * A difference between two observations of one version that a value can have by nature: another text, another
 * number or another boolean in the same place. The outcome itself (a status, an exit code) never is one, and
 * neither is a value that is there once and not the next time.
 */
function demoSoft(d) {
  const kind = kindOf(d.then);
  if (!['value', 'text'].includes(d.why) || kind !== kindOf(d.now) || !['string', 'number', 'boolean'].includes(kind)) return false;
  return !(d.at.length === (d.at[0] === 'responses' ? 3 : 1) && ['status', 'exitCode'].includes(d.at[d.at.length - 1]));
}

/**
 * The answers of one case now (`now`: a run of its requests) held to the answers kept (`kept`: { steps, varies }):
 * every value that is not what the kept answer shows, one entry each ({ case, step, path, at, why, then, now }).
 * A value is held exactly, except
 *  - at a place whose value was another one at the two observations made when the version was kept (`varies`), and
 *  - at a place the project declares variable (oracle.config.json#variablePaths), from the moment it does.
 * Such a place is held to what it is (a number stays a number, an id an id, a timestamp a timestamp written the
 * same way), a moment that followed the clock to the clock (`at`: when the answers given now were observed, ms),
 * a text to its lines that did not differ, and to the other places of the case it had the same value as: the id a
 * later answer repeats is the id the first one gave, whatever its form. Nothing is read as a pattern: what an
 * answer holds is data. `soft` (the two observations of a version, before it is known what varies): among the
 * answers to requests sent together, a pairing counts when all it leaves are differences a value has by nature.
 * `steady`: also give the values that are the same on both sides and are a moment, or a text with a timestamp in
 * it, each with its place ([{ step, at, value }]): what `demoApart` reads for a clock that steps slowly.
 */
function demoCompare(c, kept, now, cfg, isFree, { baseThen = null, baseNow = null, keptAt = null, at: nowAt = null, soft = false, steady = false } = {}) {
  const names = contractualHeaders(cfg);
  const entries = kept.varies || [];
  const stored = new Map(entries.map(v => [placeKey(v.step, v.at), v]));
  const [basesThen, basesNow] = [demoBase(baseThen), demoBase(baseNow)];
  const clock = Date.parse(keptAt) || Date.now();
  // What the walk has met so far, in the order of the requests: the value each loose place has now, the values that
  // are new at every run (each with the place that gave it first), the places a value can be tied to, the ids of this
  // run and, where asked for (`steady`), the moments that are the same on both sides.
  let st = { now: new Map(), knownThen: new Map(), knownNow: new Map(), given: new Map(), seenThen: new Map(), idsNow: new Map(), loose: 0, steady: [] };
  const save = () => ({ now: new Map(st.now), knownThen: new Map(st.knownThen), knownNow: new Map(st.knownNow), given: new Map(st.given), seenThen: new Map(st.seenThen), idsNow: new Map(st.idsNow), loose: st.loose, steady: [...st.steady] });
  const know = (a, b, place) => {
    // What such a place gives now, by its name: a text of the version that carries its number is read with this one.
    st.given.set(place, b);
    if (carried(a, clock) && !st.knownThen.has(a)) st.knownThen.set(a, place);
    if (carried(b, nowAt === null ? clock : nowAt) && !st.knownNow.has(b)) st.knownNow.set(b, place);
  };
  const entryOf = (step, at, a) => {
    const e = stored.get(placeKey(step, at));
    if (e) return e;
    const declared = declaredPath(at);
    if (declared === null || a === null || a === undefined || !isFree(declared)) return null;
    return { declared: true, whole: typeof a === 'object', form: typeof a !== 'string' ? null : WHOLE_UUID.test(a) ? 'id' : ISO_WHOLE.test(a) ? 'time' : null };
  };

  /** Two values of one kind (two texts, two numbers, two booleans) at one place. */
  const scalar = (a, b, at, e, step, out) => {
    const text = typeof a === 'string';
    if (!e) {
      // Held to its value. The address the requests went to is the one thing a text may differ in.
      if (a === b) {
        if (steady && (instantOf(a, clock) !== null || (text && ISO_SPLIT.test(a)))) st.steady.push({ step, at, value: a });
        return;
      }
      if (text && baseThen !== baseNow && JSON.stringify(unbased(a, basesThen)) === JSON.stringify(unbased(b, basesNow))) return;
      // Two moments, each close to the time it was given at: most likely read from a clock whose grain is coarser
      // than the two observations of the version were apart. Said with the change, for the reader to declare it.
      const [ma, mb] = nowAt === null ? [null, null] : [instantOf(a, clock), instantOf(b, nowAt)];
      const timely = ma !== null && mb !== null && Math.abs(ma - clock) < 2 * DAY_MS && Math.abs(mb - nowAt) < 2 * DAY_MS;
      out.push({ at, why: text ? 'text' : 'value', then: a, now: b, ...(timely ? { timely: true } : {}) });
      return;
    }
    st.loose++;
    const place = { step, at, path: placeOf(at) };
    st.now.set(placeKey(step, at), b);
    // The name this place has where a later text carries its value. Its own text is read as it is written.
    const label = `${step} ${place.path}`;
    know(a, b, label);
    const declared = declaredPath(at);
    let found = null;
    if (e.form === 'id' && !WHOLE_UUID.test(b)) found = { why: 'form', form: 'id' };
    else if (e.form === 'time' && (!ISO_WHOLE.test(b) || zoneOf(a) !== zoneOf(b))) found = { why: 'form', form: 'time' };
    else if (typeof e.clock === 'number' && nowAt !== null && !(declared !== null && isFree(declared)) && !(e.steady && a === b)) {
      // A moment that followed the clock: as far from the moment its case was sent as it was. A number is read in the unit the kept one has.
      // One that was the same at both observations of the version (`steady`) may also be the very value that was kept.
      const moment = text ? Date.parse(b) : b * (Math.abs(a - clock) < 3660 * DAY_MS ? 1 : 1000);
      if (!(Math.abs(moment - nowAt - e.clock) <= DEMO_CLOCK_MS)) found = { why: 'clock', was: e.clock, is: Number.isFinite(moment) ? Math.round(moment - nowAt) : null };
    }
    // The places of the case it had the same value as: by both observations made when the version was kept, and
    // for a place that is only declared variable by the kept answers alone.
    const ties = tieable(a, clock);
    let same = e.same || null;
    if (!same && e.declared && ties) same = st.seenThen.get(tieKey(a)) || null;
    if (ties && !st.seenThen.has(tieKey(a))) st.seenThen.set(tieKey(a), place);
    if (!found && same) {
      const was = st.now.get(placeKey(same.step, same.at));
      // Two whole numbers, as numbers or as texts of digits, may name one thing, or be two counts that only ran side
      // by side when the version was kept: the line says both readings.
      const counts = [a, b, was].every(n => Number.isSafeInteger(n) || (typeof n === 'string' && /^\d{1,15}$/.test(n)));
      if (was !== undefined && was !== b) found = { why: 'tie', same: { step: same.step, at: same.at, path: same.path || placeOf(same.at) }, ...(counts ? { counts: true } : {}) };
    } else if (!found && e.fresh && st.idsNow.has(b)) found = { why: 'fresh', same: st.idsNow.get(b) };
    else if (!found && text && !e.form && Array.isArray(e.lines)) {
      // A text: its lines that did not differ when the version was kept. In such a line an id or a timestamp that
      // was another one at each observation is held to its form (a timestamp that followed the clock, to the
      // clock too), and every other piece to what it is.
      // Where the version carries the number an earlier place gave (`numbers`: the 17 of `/notes/17`), its text is
      // read with the number that place has now. The answer given now is read as it is written.
      // The text of the version is read as it was written then, and only then are those numbers written anew.
      const spots = spotsOf(e.numbers);
      const asKept = demoCanon(a, st.knownThen, basesThen, label, spots && spotsIn(a, spots));
      const numberNow = name => (['number', 'string'].includes(typeof st.given.get(name)) ? String(st.given.get(name)) : null);
      const [la, lb] = [spots ? demoFill(asKept, numberNow) : asKept, demoCanon(b, st.knownNow, basesNow, label)];
      const free = new Set(e.lines);
      const loose = new Map();
      for (const [n, k, c, how] of e.tokens || []) loose.set(n, (loose.get(n) || new Map()).set(k, { clock: typeof c === 'number' ? c : null, steady: how === 'steady' }));
      const timed = nowAt !== null && !(declared !== null && isFree(declared));
      const onClock = (l, was, t) => !timed || l.clock === null || (l.steady && was === t) || Math.abs(Date.parse(t) - nowAt - l.clock) <= DEMO_CLOCK_MS;
      const apart = la.length === lb.length ? la.map((l, n) => n).filter(n => !free.has(n) && !demoLineSame(la[n], lb[n], loose.get(n) || NO_TOKENS, onClock)) : null;
      if (apart && apart.length) {
        const n = apart[0];
        const mine = loose.get(n) || NO_TOKENS;
        // The line as the comparison reads it; where the two read alike that way, as they are written.
        // For the reader a carried number is named by the place that gave it, as a carried text is.
        const told = spots ? demoFill(asKept, name => `<step ${name}>`) : la;
        let [then, now] = [demoSaid(told[n], mine), demoSaid(lb[n], mine)];
        if (then === now) [then, now] = [demoSaid(told[n], NO_TOKENS), demoSaid(lb[n], NO_TOKENS)];
        found = { why: 'text', free: e.lines, lines: apart, shown: { line: n, then, now } };
      } else if (!apart) found = { why: 'text', free: e.lines };
    }
    if (e.form === 'id' && !st.idsNow.has(b)) st.idsNow.set(b, place);
    if (found) out.push({ at, then: a, now: b, ...found });
  };

  const walk = (a, b, at, step, out) => {
    const e = entryOf(step, at, a);
    const [ka, kb] = [kindOf(a), kindOf(b)];
    if (e && e.whole) {
      // Declared variable as a whole: held to being what it is (an object, a list).
      st.loose++;
      if (ka !== kb) out.push({ at, why: kb === 'absent' ? 'value' : 'kind', then: a, now: b });
      return;
    }
    if (ka !== kb) {
      if (e) st.loose++;
      out.push({ at, why: e && kb !== 'absent' ? 'kind' : 'value', then: a, now: b });
      return;
    }
    if (ka === 'array') {
      if (a.length !== b.length) { out.push({ at, why: 'items', then: a, now: b }); return; }
      a.forEach((x, n) => walk(x, b[n], [...at, n], step, out));
    } else if (ka === 'object') {
      for (const k of Object.keys(a)) walk(a[k], own(b, k) ? b[k] : undefined, [...at, k], step, out);
      for (const k of Object.keys(b)) if (!own(a, k)) out.push({ at: [...at, k], why: 'value', then: undefined, now: b[k] });
    } else if (ka !== 'absent' && ka !== 'null') scalar(a, b, at, e, step, out);
  };

  /** One answer held to the kept one, part by part. `prefix`: where the answer is inside the step (one of several sent together). */
  const answer = (kind, a, b, prefix, step) => {
    // The values that are new at every run are known before a text of this answer is read: a Location names the id the body gives.
    for (const e of entries) {
      if (e.step !== step || !prefix.every((k, n) => e.at[n] === k)) continue;
      const rel = e.at.slice(prefix.length);
      know(DM.getAt(a, rel), DM.getAt(b, rel), `${step} ${e.path}`);
    }
    let out = [];
    const part = (name, x, y) => walk(x, y, [...prefix, name], step, out);
    if (kind === 'http') {
      part('status', a.status, b.status);
      for (const h of names) walk((a.headers || {})[h], (b.headers || {})[h], [...prefix, 'headers', h], step, out);
      part('body', a.body === undefined ? null : a.body, b.body === undefined ? null : b.body);
    } else if (kind === 'query') part('rows', a.rows, b.rows);
    else {
      part('exitCode', a.exitCode, b.exitCode);
      if (a.stdoutJson !== undefined && b.stdoutJson !== undefined) {
        const [n, loose] = [out.length, st.loose];
        part('stdoutJson', a.stdoutJson, b.stdoutJson);
        // The same value written otherwise (another indentation): held wherever no value of the output is loose.
        if (out.length === n && st.loose === loose && a.stdout !== b.stdout) out.push({ at: [...prefix, 'stdout'], why: 'written', then: a.stdout, now: b.stdout });
      } else part('stdout', a.stdout, b.stdout);
    }
    // Another outcome is another answer: what it carries is listed whole and once, not as every member the first one had.
    const depth = prefix.length;
    if (out.some(d => d.at.length === depth + 1 && ['status', 'exitCode'].includes(d.at[depth]))) {
      const whole = new Set();
      out = out.flatMap(d => {
        const name = d.at[depth];
        if (!['body', 'stdoutJson'].includes(name) || d.at.length === depth + 1) return [d];
        if (whole.has(name)) return [];
        whole.add(name);
        return [{ at: [...prefix, name], why: 'value', then: a[name] === undefined ? null : a[name], now: b[name] === undefined ? null : b[name] }];
      });
    }
    return out;
  };

  const brief = list => (Array.isArray(list) ? list.map(r => ({ status: r.status, body: r.body })) : list);
  const fits = soft ? list => list.every(demoSoft) : list => !list.length;
  /** Requests sent together are answered as a set: any pairing of the answers with the kept ones that leaves no difference is the same. */
  const together = (A, B, step) => {
    if (!Array.isArray(A) || !Array.isArray(B) || A.length !== B.length) return [{ at: ['responses'], why: 'set', then: brief(A), now: brief(B) }];
    const start = save();
    const used = new Array(B.length).fill(false);
    const pair = n => {
      if (n === A.length) return [];
      for (let j = 0; j < B.length; j++) {
        if (used[j]) continue;
        const here = save();
        const found = answer('http', A[n], B[j], ['responses', n], step);
        if (fits(found)) {
          used[j] = true;
          const rest = pair(n + 1);
          if (rest) return [...found, ...rest];
          used[j] = false;
        }
        st = here;
      }
      return null;
    };
    const paired = pair(0);
    if (paired) return paired;
    // No pairing fits: the answers are told apart in the order of the requests.
    st = start;
    return A.flatMap((r, n) => answer('http', r, B[n], ['responses', n], step));
  };

  const changes = [];
  for (let i = 0; i < Math.min(kept.steps.length, now.steps.length); i++) {
    const [k, n] = [kept.steps[i], now.steps[i]];
    const found = k.kind === 'parallel' ? together(k.obs.responses, n.obs.responses, i + 1) : answer(k.kind, k.obs, n.obs, [], i + 1);
    for (const d of found) changes.push({ case: c.id, step: i + 1, path: placeOf(d.at), ...d });
  }
  return { changes, steady: st.steady };
}

/**
 * What two observations of one case tell of it (`first` is the one kept; `second` was made no sooner than the gap,
 * with the same requests and the same generated values): the places whose value is another one each time
 * (`varies`), and what makes the case one that cannot be kept (`broken`: another outcome, another shape, a text
 * with another number of lines). Each place that varies says what a replay holds it to:
 *   form   "id" | "time": both values are an id (a UUID), or a timestamp written the same way;
 *   lines  for any other text, its lines that are new at every run (counted from 0), and
 *   tokens in its other lines, the ids and timestamps that are: [line, which of the line's, distance from the
 *          clock where it followed it];
 *   same   the first earlier place that had the same value at both observations (an id that an answer repeats);
 *   fresh  an id that at both observations was the id of no earlier place;
 *   clock  for a moment that followed the clock, how far it was from the moment its case was sent (ms).
 * And one kind of place whose value did not differ: a moment that is the same both times and close to the time its
 * case ran (DEMO_NEAR_MS) is read from a clock that steps slowly. It is listed with `steady` (inside a text: as a
 * token that ends in "steady") and its `clock`: a replay takes the value that was kept, or one that follows the clock.
 * `ran1`, `ran2`: from when to when each observation was made ({ from, to }, ms).
 */
function demoApart(c, first, second, cfg, baseUrl, ran1, ran2) {
  const [at1, at2] = [ran1.to, ran2.to];
  const near = t => [ran1, ran2].every(r => t >= r.from - DEMO_NEAR_MS && t <= r.to + DEMO_NEAR_MS);
  const opts = { baseThen: baseUrl, baseNow: baseUrl, keptAt: new Date(at1).toISOString() };
  const never = () => false;
  const { changes: raw, steady } = demoCompare(c, { steps: first.steps, varies: [] }, second, cfg, never, { ...opts, soft: true, steady: true });
  if (!raw.every(demoSoft)) return { varies: [], broken: raw };
  const base = demoBase(baseUrl);
  const [known1, known2] = [new Map(), new Map()];
  // The numbers the places that vary gave at the first observation (number → those places), and what each place
  // that varies gave at the second one, by its name.
  const [gave1, given2] = [new Map(), new Map()];
  const prior = [];
  const varies = [];
  let step = 0;
  for (const d of raw) {
    const label = `${d.step} ${d.path}`;
    if (d.step !== step) {
      // What the answers of a step give is known before a text of that step is read, as a replay reads it.
      step = d.step;
      for (const x of raw) {
        if (x.step !== step) continue;
        if (carried(x.then, at1) && !known1.has(x.then)) known1.set(x.then, `${x.step} ${x.path}`);
        if (carried(x.now, at2) && !known2.has(x.now)) known2.set(x.now, `${x.step} ${x.path}`);
        if (counted(x.then, at1)) gave1.set(x.then, [...(gave1.get(x.then) || []), `${x.step} ${x.path}`]);
        given2.set(`${x.step} ${x.path}`, x.now);
      }
    }
    const e = { step: d.step, path: d.path, at: d.at, second: d.now };
    if (typeof d.then === 'string') {
      if (WHOLE_UUID.test(d.then) && WHOLE_UUID.test(d.now)) e.form = 'id';
      else if (ISO_WHOLE.test(d.then) && ISO_WHOLE.test(d.now) && zoneOf(d.then) === zoneOf(d.now)) e.form = 'time';
      else {
        const [la, lb] = [demoCanon(d.then, known1, base, label), demoCanon(d.now, known2, base, label)];
        // Another number of lines is another answer.
        if (la.length !== lb.length) return { varies: [], broken: raw };
        e.lines = [];
        const tokens = [];
        // Where a line carries the number an earlier place gave: where the second observation has, in its place,
        // the number that place had then. A number that only happens to stand in the line stays as it is written.
        const spots = demoSpots(d.then, gave1);
        const [written, written2] = spots.size ? [d.then.split('\n'), d.now.split('\n')] : [null, null];
        const numbers = [];
        const second = name => (counted(given2.get(name), at2) ? String(given2.get(name)) : null);
        const carrying = n => {
          // For each number of the line, the places that may have given it: those whose number of the second
          // observation stands in the line of the second observation. Places that gave the same number both
          // times are one place here, the first of them.
          const options = spots.get(n).map(s => {
            const seen = new Set();
            return s.labels.filter(l => {
              const v = second(l);
              if (v === null || seen.has(v) || !standsIn(written2[n], v)) return false;
              seen.add(v);
              return true;
            });
          });
          for (const reading of demoReadings(options)) {
            const chosen = spots.get(n).map((s, i) => ({ from: s.from, to: s.to, label: reading[i] })).filter(s => s.label !== null);
            const found = demoLineLoose(demoFill(demoCanon(written[n], known1, base, label, chosen), second)[0], lb[n]);
            if (found) { for (const s of chosen) numbers.push([n, s.from, s.to - s.from, s.label]); return found; }
          }
          return null;
        };
        la.forEach((line, n) => {
          const loose = (spots.has(n) && carrying(n)) || demoLineLoose(line, lb[n]);
          if (!loose) { e.lines.push(n); return; }
          for (const [k, x, y] of loose) {
            const [t1, t2] = x[0] === 'time' ? [Date.parse(x[2]), Date.parse(y[2])] : [NaN, NaN];
            // The same timestamp both times: held to what it is, unless it is close to the time the case ran.
            if (x[0] === 'time' && x[2] === y[2]) { if (near(t1)) tokens.push([n, k, Math.round(t1 - at1), 'steady']); continue; }
            tokens.push(Math.abs((t1 - at1) - (t2 - at2)) <= DEMO_CLOCK_SAME_MS ? [n, k, Math.round(t1 - at1)] : [n, k]);
          }
        });
        if (tokens.length) e.tokens = tokens;
        if (numbers.length) e.numbers = numbers;
      }
    }
    const [m1, m2] = [instantOf(d.then, at1), instantOf(d.now, at2)];
    if (m1 !== null && m2 !== null && Math.abs((m1 - at1) - (m2 - at2)) <= DEMO_CLOCK_SAME_MS) e.clock = Math.round(m1 - at1);
    if (tieable(d.then, at1) && tieable(d.now, at2)) {
      const tied = prior.find(x => x.v1 === d.then && x.v2 === d.now);
      if (tied) e.same = tied.place;
      else if (e.form === 'id' && !prior.some(x => x.id && (x.v1 === d.then || x.v2 === d.now))) e.fresh = true;
      prior.push({ place: { step: d.step, path: d.path, at: d.at }, v1: d.then, v2: d.now, id: e.form === 'id' });
    }
    varies.push(e);
  }
  // A moment that did not differ and is close to the time its case ran: a whole value, or a timestamp inside a text.
  const knownAt = n => {
    const known = new Map();
    for (const x of raw) if (x.step <= n && carried(x.then, at1) && !known.has(x.then)) known.set(x.then, `${x.step} ${x.path}`);
    return known;
  };
  for (const s of steady) {
    const e = { step: s.step, path: placeOf(s.at), at: s.at, steady: true };
    const whole = instantOf(s.value, at1);
    if (whole !== null) {
      if (!near(whole)) continue;
      if (typeof s.value === 'string' && ISO_WHOLE.test(s.value)) e.form = 'time';
      e.clock = Math.round(whole - at1);
    } else {
      const tokens = [];
      demoCanon(s.value, knownAt(s.step), base, `${s.step} ${e.path}`).forEach((line, n) => {
        let k = -1;
        for (const piece of line) {
          if (typeof piece === 'string' || (piece[0] !== 'id' && piece[0] !== 'time')) continue;
          k++;
          const t = piece[0] === 'time' ? Date.parse(piece[2]) : NaN;
          if (near(t)) tokens.push([n, k, Math.round(t - at1), 'steady']);
        }
      });
      if (!tokens.length) continue;
      Object.assign(e, { lines: [], tokens });
    }
    varies.push(e);
  }
  // In the order of the requests (within a step: what differed, then what was the same).
  varies.sort((x, y) => x.step - y.step);
  // From here on what varies is held loosely. What the two observations still differ in is no value that varies.
  const again = demoCompare(c, { steps: first.steps, varies }, second, cfg, never, { ...opts, at: at2 }).changes;
  return again.length ? { varies: [], broken: again } : { varies, broken: [] };
}

/** The oracle configuration as a demo needs it: what reaches the prototype and what brings it back to its starting state. */
function demoConfig(p) {
  if (!fs.existsSync(p.oracleConfig)) fail(`demo: missing specs/fixtures/oracle.config.json. A demo that can be sent again needs what reaches the prototype and what brings it back to its starting state, and nothing else yet: ${DEMO_CONFIG}. Stage 03 adds what its mechanical pass needs, and Stage 04 completes the file`);
  let loaded;
  try { loaded = L.loadOracleConfig(p); } catch (e) { fail(`demo: ${e.message}`); }
  if (loaded.errors.length) fail(`demo: invalid oracle configuration:\n  ${loaded.errors.join('\n  ')}`);
  let patterns;
  try { patterns = (loaded.cfg.variablePaths || []).map(L.compilePathPattern); } catch (e) { fail(`demo: oracle.config.json variablePaths: ${e.message}`); }
  return { cfg: loaded.cfg, isFree: at => patterns.some(re => re.test(at)) };
}

/** The requests of a demo as they are written now: cases, and no expectation in any. */
function demoCases(p, args) {
  const dir = typeof args.flags['cases-dir'] === 'string' ? path.resolve(args.flags['cases-dir']) : path.join(p.root, DM.REQUESTS_DIR);
  const where = L.rel(p.root, dir);
  const isDir = fs.existsSync(dir) && fs.statSync(dir).isDirectory();
  if (!isDir || !L.listFiles(dir).some(f => f.endsWith('.json'))) fail(`demo: no requests in ${where}/. Write there what the user is to be shown, as cases without "expect" (oracle-standard.md §Demo transcript), e.g. ${where}/demo.json: { "suite": "demo", "cases": [{ "id": "DEMO-001", "title": "Create a note, then read it", "steps": [{ "http": { "method": "POST", "path": "/notes", "body": { "title": "Milk" } }, "capture": { "noteId": "body.id" } }, { "http": { "method": "GET", "path": "/notes/{{noteId}}" } }] }] }`);
  const loaded = L.loadCases({ ...p, cases: dir });
  if (loaded.errors.length) fail(`demo: invalid requests (the case format: oracle-standard.md §Case anatomy):\n  ${loaded.errors.join('\n  ')}`);
  const stated = loaded.cases.filter(c => c.steps.some(s => s.expect !== undefined)).map(c => c.id);
  if (stated.length) fail(`demo: ${stated.join(', ')} ${stated.length === 1 ? 'states' : 'state'} an expectation ("expect"). A demo shows what the prototype does and expects nothing: take it out. What a build must answer is written in Stage 04, from SPEC.md, and held against a second reading`);
  const ids = loaded.cases.map(c => c.id);
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (twice.length) fail(`demo: more than one case in ${where}/ has the id ${twice.join(', ')}`);
  return { cases: loaded.cases, where };
}

/** The transitions on record, oldest first (sdd.cjs transition). */
function demoTransitions(p) {
  let text = '';
  try { text = fs.readFileSync(p.transitions, 'utf8'); } catch { return []; }
  const rows = text.split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
  return rows.filter(t => L.isPlainObject(t) && typeof t.ts === 'string');
}

/** The last acceptance of a prototype on record (sdd.cjs transition --completed 02), or null. */
const lastAcceptance = p => demoTransitions(p).filter(t => t.completed === L.STAGES['02'].name).pop() || null;

/** Where in Stage 03 an observation of the prototype was made: a gate takes it only while no round and no ruling followed. */
function demoMoment(p) {
  const rulings = path.join(p.root, L.RULINGS_FILE);
  return { rounds: L.swarmHeadings(p.root), round: L.swarmRounds(p), rulingsHash: fs.existsSync(rulings) ? L.hashFile(rulings) : null };
}

/** `demo --keep <version>`: send the requests, print what the user is shown, keep it as that version. */
async function demoKeep(p, args) {
  const version = args.flags.keep;
  if (typeof version !== 'string' || !DM.VERSION.test(version)) fail('demo --keep needs the name of the version the user is about to see, as its row of specs/logs/02-prototype.md names it: --keep v0 (letters, digits, ".", "_" and "-")');
  if (args.flags.target !== undefined && args.flags.target !== 'default') fail(`demo --keep keeps what the prototype answered, and the prototype is target "default" (given: --target ${args.flags.target}). A replay can be sent elsewhere for a look: demo --replay --target <name>`);
  const gap = args.flags.gap === undefined ? DEMO_GAP_MS : Number(args.flags.gap);
  if (args.flags.gap === true || !Number.isInteger(gap) || gap < 0 || gap > DEMO_GAP_MAX_MS) fail(`demo --keep --gap needs the least time between the two observations of a case, in milliseconds from 0 to ${DEMO_GAP_MAX_MS} (default ${DEMO_GAP_MS}: after it, a value read from the clock at the grain of a second is another one, and is found to vary)`);
  const { cfg, isFree } = demoConfig(p);
  const { cases, where } = demoCases(p, args);
  const file = DM.fileOf(p, version);
  const all = DM.versions(p);
  const alike = all.versions.find(v => v.version !== version && v.version.toLowerCase() === version.toLowerCase());
  if (alike) fail(`demo: ${version} and ${alike.version}, which is kept, differ only in the case of their letters: where a file system does not tell the two apart they are one file. Name the version otherwise`);
  if (fs.existsSync(file)) {
    const held = all.versions.find(v => v.version === version) || null;
    if (!held) fail(`demo: ${L.rel(p.root, file)} exists and is not a transcript this tool wrote, so it is not written over. If it was a version, restore it from version control; if not, move it out of ${DM.KEPT_DIR}/`);
    const latest = all.versions[all.versions.length - 1];
    if (!args.flags.replace) fail(`demo: ${version} is kept already (${held.keptAt}). What the user saw is not written over: ${DEMO_NEXT} (a later slice that counts its versions from v0 again names them apart: s2-v0). Only where nobody has seen it yet: --replace`);
    if (latest.version !== version) fail(`demo: ${version} is not the latest version kept (${latest.version} is). Only the latest one can be kept again, and only where nobody has seen it yet: ${DEMO_NEXT}`);
    const accepted = lastAcceptance(p);
    if (accepted && held.keptAt <= accepted.ts) fail(`demo: ${version} was on file when ${accepted.approvedBy || 'the user'} accepted the prototype (${accepted.ts}). What was accepted is not written over: ${DEMO_NEXT}`);
    const ended = demoTransitions(p).filter(t => t.ts >= held.keptAt).pop();
    if (ended) fail(`demo: ${version} was on file when a stage ended (${ended.completed || 'a transition'}, ${ended.ts}). What a stage ended with is not written over: ${DEMO_NEXT}`);
  }
  const target = resolveTarget(cfg, 'default');
  warnUnsetEnv(cases, target);
  await waitReady(cfg, target);
  const before = all.versions.filter(v => v.version !== version).pop() || null;
  const prev = before ? DM.read(before.file) : null;
  const brief = c => ({ id: c.id, title: c.title });
  const since = prev ? { version: prev.version, compared: 0, changes: [], added: [], dropped: [], resent: [] } : null;
  const observed = {};
  const refused = [];
  const sent = [];
  // Every case once: what the user is shown.
  for (const c of cases) {
    const requests = requestsHash(c);
    const then = prev && own(prev.observed, c.id) ? prev.observed[c.id] : null;
    const comparable = !!then && then.requests === requests;
    // The requests the version before sent: its generated values are sent again, so that the two compare value for value.
    const gen = comparable ? { named: new Map(then.gen.named), seq: [...then.gen.seq], idx: 0, replay: true } : L.newGenerator();
    const from = Date.now();
    const first = await demoRun(p, cfg, target, c, gen);
    if (first.status === 'error') { refused.push(`! ${c.id} ${c.title}\n    error: ${first.error}`); continue; }
    sent.push({ c, requests, then, comparable, gen, first, ran: { from, to: Date.now() } });
  }
  // And once more, with the values the first run generated and no sooner than the gap. What differs now is a value
  // that varies by nature, or the build or its reset hook is not what a replay needs: found here, before anyone is
  // shown the version.
  for (const { c, requests, then, comparable, gen, first, ran } of sent) {
    const wait = gap - (Date.now() - ran.to);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    const from = Date.now();
    const second = await demoRun(p, cfg, target, c, { named: gen.named, seq: gen.seq, idx: 0, replay: true });
    if (second.status === 'error') { refused.push(`! ${c.id} ${c.title}\n    sent a second time, it ended in an error: ${second.error}`); continue; }
    const { varies, broken } = demoApart(c, first, second, cfg, target.baseUrl, ran, { from, to: Date.now() });
    if (broken.length) {
      // A case that is refused is told by everything its two runs differ in, an id and a timestamp aside: those are new at every run.
      const byForm = d => demoSoft(d) && typeof d.then === 'string' && DM.sameBut(d.then) === DM.sameBut(d.now);
      const told = broken.some(d => !byForm(d)) ? broken.filter(d => !byForm(d)) : broken;
      refused.push(`✗ ${c.id} ${c.title}\n${told.map(d => `    ${DM.changeLine(d, ['sent once', 'sent again'])}`).join('\n')}`);
      continue;
    }
    observed[c.id] = { requests, gen: { named: [...gen.named], seq: gen.seq }, steps: first.steps.map(s => ({ kind: s.kind, obs: s.obs, after: s.after })), varies };
    if (!prev) continue;
    if (!then) since.added.push(brief(c));
    else if (!comparable) since.resent.push(brief(c));
    else {
      since.compared += c.steps.length;
      since.changes.push(...demoCompare(c, then, first, cfg, isFree, { baseThen: prev.baseUrl, baseNow: target.baseUrl, keptAt: prev.keptAt, at: ran.to }).changes);
    }
  }
  if (refused.length) {
    refused.forEach(l => console.log(l));
    const noReset = (cfg.defaultSetup || []).length ? '' : ' (oracle.config.json names none in "defaultSetup": every case starts from what the one before left)';
    console.log(`\ndemo ${version} is not kept: ${refused.length} of ${cases.length} case(s) cannot be sent twice with the same result, so a later replay could not tell a change of the prototype from this. An error: the prototype is not running, or a request is not what it takes. Two results: the \`reset\` hook leaves state behind${noReset}, or the prototype decides something at random. Fix it, then keep the version again.`);
    return 1;
  }
  if (prev) since.dropped = prev.cases.filter(c => !own(observed, c.id)).map(brief);
  const t = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: DM.MODE,
    version,
    keptAt: new Date().toISOString(),
    target: target.name,
    baseUrl: target.baseUrl,
    from: where,
    gapMs: gap,
    ...demoMoment(p),
    headers: contractualHeaders(cfg),
    cases: cases.map(({ suite, file: from, ...c }) => c),
    observed,
    since,
  };
  L.writeJson(file, t);
  // The page is made from the file as it reads back: it is the page that file gives, to whoever checks one against the other.
  const page = DM.page(DM.read(file));
  fs.writeFileSync(DM.pageOf(p, version), `${page}\n`);
  L.logActivity(p, 'oracle', 'demo', { on: target.name, cases: cases.length, failing: 0 });
  console.log(page);
  const answers = DM.answersOf(t);
  const varying = DM.variesOf(t).length;
  console.log(`\ndemo ${version} kept: ${cases.length} case(s), ${answers} request(s) with their answers → ${L.rel(p.root, file)} (the same to read: ${L.rel(p.root, DM.pageOf(p, version))})`);
  if (since) {
    const changed = DM.changedIn(since);
    const also = [[since.added, 'new'], [since.dropped, 'no longer shown'], [since.resent, 'sent otherwise, not compared']].filter(([list]) => list.length).map(([list, what]) => `${list.length} case(s) ${what}`);
    console.log(`since ${since.version}: ${changed ? `${changed} of ${since.compared} answer(s) changed` : `the ${since.compared} answer(s) compared are the same`}${also.length ? `; ${also.join(', ')}` : ''} (§ Since ${since.version}, above).${demoFree(cfg)}`);
  }
  if (varying) console.log(`⚠ ${varying} value(s) were not the same at two observations of this version (§ What varies, above): a replay holds each to what it is (a number stays a number), and a text to the lines that did not differ. A value that varies by nature is for SPEC §9 to declare (Stage 03) and for oracle.config.json#variablePaths; anything else that varies is nondeterminism to fix`);
  console.log('Show the user this version as it is printed here and add its row to the Versions table of specs/logs/02-prototype.md. `oracle.cjs demo --replay` sends these requests again and lists every answer that changed.');
  return 0;
}

/** The version `name` (null: the latest one kept), read; refused where there is none. */
function demoVersion(p, name) {
  const all = DM.versions(p);
  const latest = all.versions[all.versions.length - 1] || null;
  const v = name ? all.versions.find(x => x.version === name) : latest;
  if (!v) fail(name ? `demo: no version "${name}" is kept (${all.versions.length ? `kept: ${all.versions.map(x => x.version).join(', ')}` : `nothing in ${DM.KEPT_DIR}/`})` : `demo: no version is kept in ${DM.KEPT_DIR}/ (oracle.cjs demo --keep <version> keeps one)`);
  return { v, t: DM.read(v.file), latest };
}

/** `demo --replay [version]`: the requests of a kept version again, every answer held to the one that version shows. */
async function demoReplay(p, args) {
  const { cfg, isFree } = demoConfig(p);
  const { v, t, latest } = demoVersion(p, typeof args.flags.replay === 'string' ? args.flags.replay : null);
  const target = resolveTarget(cfg, typeof args.flags.target === 'string' ? args.flags.target : 'default');
  warnUnsetEnv(t.cases, target);
  await waitReady(cfg, target);
  const startedAt = new Date().toISOString();
  const answers = DM.answersOf(t);
  console.log(`demo ${t.version}, kept ${t.keptAt}: its ${answers} request(s) sent again to "${target.name}". "then" is what ${t.version} shows, "now" what the prototype answers.${demoFree(cfg)}\n`);
  const changes = [];
  const errors = [];
  let unanswered = 0;
  for (const c of t.cases) {
    const kept = t.observed[c.id];
    const r = await demoRun(p, cfg, target, c, { named: new Map(kept.gen.named), seq: [...kept.gen.seq], idx: 0, replay: true });
    const found = demoCompare(c, kept, r, cfg, isFree, { baseThen: t.baseUrl, baseNow: target.baseUrl, keptAt: t.keptAt, at: Date.now() }).changes;
    changes.push(...found);
    if (r.status === 'error') {
      errors.push({ case: c.id, error: r.error });
      unanswered += c.steps.length - r.steps.length;
    }
    console.log(`${r.status === 'error' ? '!' : found.length ? '≠' : '='} ${c.id} ${c.title}`);
    for (const d of found.slice(0, 8)) console.log(`    ${DM.changeLine(d)}`);
    if (found.length > 8) console.log(`    … ${found.length - 8} more in the report`);
    if (r.status === 'error') console.log(`    error: ${r.error}`);
  }
  const finishedAt = new Date().toISOString();
  const changed = new Set(changes.map(d => `${d.case} ${d.step}`)).size;
  const varying = DM.variesOf(t).length;
  // The latest version is the one a stage answers for: its report has the plain name, and a look back at an earlier version leaves it alone.
  const out = path.join(p.oracleLogs, `${DM.REPORT_PREFIX}${target.name}${v.version === latest.version ? '' : `-at-${v.version}`}.json`);
  let earlier = [];
  try { const held = L.readJson(out).history; if (Array.isArray(held)) earlier = held; } catch { /* the first replay, or a report that cannot be read: the history starts here */ }
  const moment = demoMoment(p);
  const pass = { finishedAt, version: t.version, round: moment.round, answers, changed, errored: errors.length };
  const report = {
    tool: 'sdd-oracle',
    toolVersion: L.TOOL_VERSION,
    mode: DM.REPLAY_MODE,
    target: target.name,
    baseUrl: target.baseUrl,
    // The version it compared with, as that file was: a gate takes the report only for the latest version kept.
    version: t.version,
    versionKeptAt: t.keptAt,
    versionHash: L.hashFile(v.file),
    ...moment,
    startedAt,
    finishedAt,
    cases: t.cases.length,
    answers,
    same: answers - changed - unanswered,
    changed,
    unanswered,
    errored: errors.length,
    varies: varying,
    // What this comparison did not hold to its value, besides what varied when the version was kept.
    variablePaths: cfg.variablePaths || [],
    changes,
    errors,
    history: [...earlier, pass].slice(-DEMO_HISTORY),
  };
  L.writeJson(out, report);
  L.logActivity(p, 'oracle', 'demo', { on: target.name, cases: t.cases.length, failing: new Set([...changes.map(d => d.case), ...errors.map(e => e.case)]).size });
  console.log(`\n${answers} answer(s): ${report.same} as ${t.version} shows, ${changed} changed, ${unanswered} not given${errors.length ? ` (${errors.length} case(s) ended in an error)` : ''}${varying ? `; ${varying} value(s) held loosely (each was not the same at two observations when ${t.version} was kept)` : ''} → ${L.rel(p.root, out)}`);
  if (v.version !== latest.version) console.log(`${t.version} is not the latest version kept (${latest.version} is): this is a look back, and no gate reads it.`);
  if (target.name !== 'default') console.log(`Sent to target "${target.name}", not to the prototype (target "default"): this is a look, and no gate reads it.`);
  const bad = changed || errors.length;
  if (bad) console.log(`A change nobody meant is a regression: fix the prototype, then replay. A change that is meant is the user's to see: show them these lines, then keep what the prototype answers now as the next version (oracle.cjs demo --keep <version>), with its row in specs/logs/02-prototype.md. ${DEMO_VARIABLE}${changes.some(d => d.counts) ? ` ${DEMO_COUNTS}` : ''}`);
  return bad ? 1 : 0;
}

/** `demo --show [version]`: the exchange of a kept version as it was printed, and its page written again where it is missing or is no longer what the transcript gives. Sends nothing. */
function demoShow(p, args) {
  const { v, t } = demoVersion(p, typeof args.flags.show === 'string' ? args.flags.show : null);
  const state = DM.pageState(p, v.version);
  const page = DM.page(t);
  const file = DM.pageOf(p, v.version);
  if (state !== 'ok') fs.writeFileSync(file, `${page}\n`);
  console.log(page);
  console.log(`\ndemo ${t.version}, kept ${t.keptAt}: shown as it was kept, nothing sent.${state === 'ok' ? '' : ` ${L.rel(p.root, file)} ${state === 'missing' ? 'was missing' : 'was not what the transcript gives'}: written again from ${v.rel}.`}`);
  return 0;
}

/** `demo --requests <file>`: the requests of a kept version as request-only cases, where Stage 04 starts its request design. */
function demoRequests(p, args) {
  if (typeof args.flags.requests !== 'string') fail('demo --requests needs the file to write, e.g. --requests specs/changes/oracle/requests/demo.json');
  const outFile = path.resolve(args.flags.requests);
  if (L.isInside(p.fixtures, outFile)) fail('demo --requests never writes into specs/fixtures/: the requests of a demo are where the request design of Stage 04 starts (specs/changes/oracle/requests/), and a case reaches the fixtures with an expectation that two readings agree on');
  if (fs.existsSync(outFile)) fail(`demo: ${L.rel(p.root, outFile)} exists. The request design goes on in that file; to start it again from the demo, remove the file first`);
  const { t } = demoVersion(p, typeof args.flags.of === 'string' ? args.flags.of : null);
  L.writeJson(outFile, {
    suite: 'demo',
    description: `The requests of demo ${t.version} (kept ${t.keptAt}), without what the prototype answered: where the request design of Stage 04 starts (Part A step 2). Move each case to the file of its suite under the id that suite gives it (they come as the demo named them; a walk over several rows of the Outcome Table may be split, one case per row), then add a case for every row the demo did not show.`,
    cases: t.cases.map(L.stripCase),
  });
  console.log(`${t.cases.length} request-only case(s) of demo ${t.version} → ${L.rel(p.root, outFile)}: no answer in them, and titles that say only what is sent`);
  return 0;
}

/** `demo` alone: the versions kept, the one that was on file at the last acceptance, the latest replay. */
function demoList(p) {
  const all = DM.versions(p);
  if (!all.versions.length) console.log(`no version of a demo is kept in ${DM.KEPT_DIR}/. For an API or a CLI: write what the user is to be shown in ${DM.REQUESTS_DIR}/*.json (cases without "expect"), then \`oracle.cjs demo --keep v0\`.`);
  else {
    const accepted = lastAcceptance(p);
    const onFile = accepted ? all.versions.filter(v => v.keptAt <= accepted.ts).pop() : null;
    console.log(`demo: ${all.versions.length} version(s) kept in ${DM.KEPT_DIR}/`);
    for (const v of all.versions) console.log(`  ${v.version}  kept ${v.keptAt}: ${v.cases} case(s), ${v.answers} answer(s)${v.since ? `; ${v.since.changed} changed since ${v.since.version}` : ''}${v.varies ? `; ${v.varies} value(s) vary` : ''}${onFile && onFile.version === v.version ? `  ← on file when ${accepted.approvedBy || 'the user'} accepted the prototype (${accepted.ts})` : ''}`);
    let rep = null;
    try { rep = L.readJson(path.join(p.oracleLogs, `${DM.REPORT_PREFIX}default.json`)); } catch { rep = null; }
    console.log(rep && rep.mode === DM.REPLAY_MODE ? `  latest replay: ${rep.version} at ${rep.finishedAt}: ${rep.changed} of ${rep.answers} answer(s) changed, ${rep.errored} case(s) ended in an error` : '  no replay on record (oracle.cjs demo --replay)');
  }
  for (const f of all.unreadable) console.log(`⚠ ${f}: not the transcript of a demo (the tool writes these files; a version is kept with oracle.cjs demo --keep)`);
  return 0;
}

function cmdDemo(p, args) {
  const asked = ['keep', 'replay', 'requests', 'show'].filter(k => args.flags[k] !== undefined);
  if (asked.length > 1) fail(`demo: one of --keep, --replay, --requests and --show at a time (given: ${asked.map(k => `--${k}`).join(', ')})`);
  if (asked[0] === 'keep') return demoKeep(p, args);
  if (asked[0] === 'replay') return demoReplay(p, args);
  if (asked[0] === 'requests') return demoRequests(p, args);
  if (asked[0] === 'show') return demoShow(p, args);
  return demoList(p);
}

// ========== main ==========

async function main() {
  const args = L.parseArgs(process.argv.slice(2));
  const root = typeof args.flags.root === 'string' ? path.resolve(args.flags.root) : L.defaultRoot();
  const p = L.projectPaths(root);
  const commands = { run: cmdRun, diff: cmdDiff, repeat: cmdRepeat, unnoticed: cmdUnnoticed, record: cmdRecord, 'diff-ui': cmdDiffUi, reset: cmdReset, env: cmdEnv, 'gen-profile-cases': cmdGenProfileCases, 'gen-probes': cmdGenProbes, mechanical: cmdMechanical, 'diff-expect': cmdDiffExpect, 'strip-expect': cmdStripExpect, demo: cmdDemo };
  const cmd = commands[args._[0]];
  if (!cmd) { console.log(USAGE); return args._[0] ? 2 : 0; }
  readOverrides(p);
  return cmd(p, args);
}

// Exit quietly when stdout is closed early (e.g. piped into `head`).
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(process.exitCode || 0); throw e; });

main().then(code => { process.exitCode = code; }, e => { console.error(e.stack || e.message); process.exitCode = 2; });
