#!/usr/bin/env node
'use strict';
/**
 * The notes-service reference build behind credentials (tests/auth-probes.test.cjs).
 *
 * The example has one anonymous actor (its SPEC §3). Here a throwaway copy of it gets `security` in its contract
 * and principals in its oracle configuration, and this build answers for it:
 *   - every operation but getHealth takes `Authorization: Bearer <token>`. Anything else is 401 UNAUTHENTICATED,
 *     after the route and before everything else (HTTP-9 steps 1 and 2);
 *   - a principal has notes of its own. What one made, another does not find: 404, as for a note that never
 *     was (HTTP-9 step 8), and no list shows it;
 *   - an Idempotency-Key belongs to its principal (IDEM-2).
 * A principal is a whole notes service of its own behind the one address, so no rule of the notes is written
 * twice. Like the build it wraps, this is a stand-in for grading, not a certified build.
 *
 *   prepare(instances, options)   a throwaway secured copy of the example, its oracle pointed at instances of
 *                                 this build
 *   start(instances, defaults)    the instances alone, in this process, each on a port the system picks
 *   VARIANTS                      one deliberate defect each
 *   node secured-notes.cjs --variants
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const reference = require('./notes-service.cjs');

const TEMPLATE = path.resolve(__dirname, '../..');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const BUILD = path.join(__dirname, 'notes-service.cjs');
const L = require(path.join(TEMPLATE, 'specs/.sdd/scripts/sdd-lib.cjs'));

/** One deliberate defect each: a build that gets exactly this wrong, and the rule it breaks. */
const VARIANTS = {
  // who a request is from (HTTP-9 step 2)
  'token-without-scheme': 'a token sent without its scheme authenticates (HTTP-9 step 2)',
  'token-prefix': 'a credential that begins with a known token authenticates (HTTP-9 step 2)',
  'any-scheme': 'a known token authenticates under any scheme (HTTP-9 step 2)',
  'unknown-token-is-guest': 'a token nobody has authenticates a principal of its own (HTTP-9 step 2)',
  'empty-authorization-400': 'an empty Authorization header is a malformed request, not an absent header (HTTP-11)',
  'scheme-case-sensitive': 'the scheme is matched letter for letter: "bearer" authenticates nobody (RFC 9110 section 11.1)',
  // where authentication stands among the checks (HTTP-9 steps 1 to 8)
  'authentication-before-route': 'a path or a method the contract does not have answers 401 without credentials (HTTP-9 steps 1, 2)',
  'media-type-before-authentication': 'a body of the wrong content type answers 415 without credentials (HTTP-9 steps 2, 4)',
  'validation-before-authentication': 'a request the contract does not allow answers 422 without credentials (HTTP-9 steps 2, 6)',
  'lookup-before-authentication': 'a note that does not exist answers 404 without credentials (HTTP-9 steps 2, 8)',
  // what one principal has to do with what another made (HTTP-9 steps 6 to 9, IDEM-2; the rest is SPEC)
  'ownership-before-validation': 'a request for the note of another principal answers 404 before it is validated (HTTP-9 steps 6, 8)',
  'notes-shared': 'every principal reads, changes and lists the notes of every other (SPEC: a note belongs to who made it)',
  'keys-shared': 'an Idempotency-Key is remembered for all principals together: one of them gets the stored answer of another (IDEM-2)',
};

const UNAUTHENTICATED = { code: 'UNAUTHENTICATED', title: 'Authentication required', status: 401, retryable: false, description: 'No credentials, or credentials no principal has.' };

/**
 * `tokens`: { <token>: <principal> }. Everything else is an option of the notes build each principal gets.
 * Returns { server, reset } as that build does.
 */
function createSecured({ variant = null, tokens = {}, ...options } = {}) {
  if (variant && !VARIANTS[variant]) throw new Error(`unknown variant "${variant}" (--variants lists them)`);
  const wrong = name => variant === name;
  // Requests that are nobody's: a route the contract does not have, and getHealth.
  const anonymous = reference.createService(options);
  const shared = { notes: new Map(), keys: new Map() };
  const stores = new Map(); // principal → { notes, keys, service }
  const storeOf = who => {
    if (!stores.has(who)) {
      const store = { notes: wrong('notes-shared') ? shared.notes : new Map(), keys: wrong('keys-shared') ? shared.keys : new Map() };
      store.service = reference.createService({ ...options, notes: store.notes, keys: store.keys });
      stores.set(who, store);
    }
    return stores.get(who);
  };

  /** The principal a request is from, or null. HTTP-11: a value is trimmed, and an empty header is no header. */
  const authenticate = req => {
    const value = req.headers.authorization === undefined ? '' : String(req.headers.authorization).trim();
    if (value === '') return null;
    const known = token => (Object.prototype.hasOwnProperty.call(tokens, token) ? tokens[token] : null);
    // RFC 9110 section 11.1: the scheme is matched whatever its letter case, the credential exactly.
    const sent = (wrong('scheme-case-sensitive') ? /^Bearer +(\S+)$/ : wrong('any-scheme') ? /^\S+ +(\S+)$/ : /^bearer +(\S+)$/i).exec(value);
    if (!sent) return wrong('token-without-scheme') ? known(value) : null;
    if (known(sent[1])) return known(sent[1]);
    if (wrong('token-prefix')) { const begun = Object.keys(tokens).find(token => sent[1].startsWith(token)); if (begun) return tokens[begun]; }
    return wrong('unknown-token-is-guest') ? `guest ${sent[1]}` : null;
  };

  const problem = (res, { code, title, status }, instance, detail) => {
    const out = JSON.stringify({ type: reference.TYPE_BASE + code, title, status, detail, instance, code, retryable: false, errors: [] });
    // WWW-Authenticate is what RFC 9110 asks of a 401; the profile does not make it contractual (HTTP-10).
    res.writeHead(status, { 'Content-Type': 'application/problem+json', ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}), 'Content-Length': Buffer.byteLength(out) });
    res.end(out);
  };

  const server = require('http').createServer((req, res) => {
    const at = req.url.split('?')[0];
    const route = reference.ROUTES.find(r => r.path.test(at));
    const op = route ? route.ops[req.method] : undefined;
    const id = route ? (route.path.exec(at) || [])[1] : undefined;
    const pass = service => service.server.emit('request', req, res);
    // HTTP-9 (1) route: what the contract does not have is answered before anybody is asked who they are.
    if (!op && !wrong('authentication-before-route')) return pass(anonymous);
    if (op === 'getHealth') return pass(anonymous);
    // (2) authentication
    const who = authenticate(req);
    if (!who) {
      const type = String(req.headers['content-type'] || '').trim();
      if (wrong('media-type-before-authentication') && type !== '' && !/^application\/json\s*(;|$)/i.test(type)) return pass(anonymous);
      if (wrong('validation-before-authentication') && req.url.includes('?')) return pass(anonymous);
      if (wrong('lookup-before-authentication') && id !== undefined) return pass(anonymous);
      req.resume();
      if (wrong('empty-authorization-400') && req.headers.authorization !== undefined && String(req.headers.authorization).trim() === '') {
        return problem(res, { code: 'MALFORMED_REQUEST', title: 'Malformed request', status: 400 }, at, 'Authorization is empty.');
      }
      return problem(res, UNAUTHENTICATED, at, 'No principal is authenticated.');
    }
    if (!op) return pass(storeOf(who).service);
    // (8) a note another principal made is not found, and that is said where the lookup stands: after validation.
    if (wrong('ownership-before-validation') && id !== undefined && !storeOf(who).notes.has(id) && [...stores.values()].some(store => store.notes.has(id))) {
      req.resume();
      return problem(res, { code: 'NOT_FOUND', title: 'Not found', status: 404 }, at, 'No such note.');
    }
    return pass(storeOf(who).service);
  });
  const reset = () => { anonymous.reset(); for (const store of stores.values()) store.service.reset(); shared.notes.clear(); shared.keys.clear(); };
  return { server, reset };
}

/** Named instances in this process: notes-service's start(), with this build behind each address. */
const start = (instances, defaults = {}) => reference.start(instances, { ...defaults, create: createSecured });

/** The example's contract with a bearer token on every operation but getHealth, and the 401 each one then declares. */
function secure(doc) {
  doc.security = [{ bearer: [] }];
  doc.components.securitySchemes = { bearer: { type: 'http', scheme: 'bearer' } };
  for (const item of Object.values(doc.paths)) {
    for (const op of Object.values(item)) {
      if (!L.isPlainObject(op) || !op.operationId) continue;
      if (op.operationId === 'getHealth') op.security = [];
      else op.responses['401'] = { $ref: '#/components/responses/Problem' };
    }
  }
  return doc;
}

/**
 * A throwaway copy of the example, secured, whose oracle targets are the given instances of this build.
 * `instances`: { <target>: { variant, tokens: { first, second }, env } }: the credentials an instance knows its
 * two principals by. Every instance has its own, and they reach the oracle as the credentials of two builds do:
 * the configuration names a variable for each target (targets.<name>.env) and holds no value; the values are in
 * the environment the oracle is started with. `env` replaces what the configuration says for that target (`{}`:
 * nothing but the reset address). A target named `default` is added unless the caller names one.
 * `principals`: which of them oracle.config.json declares ('both' | 'first' | 'none'). `contract(doc)` changes
 * the secured contract before anything is derived from it.
 * The copy holds what the generators derive and nothing else: the example's own cases are an anonymous actor's.
 * Returns { root, urls, tokens: every credential in use, oracle(...args) → { code, out }, json(rel), write(rel,
 * value), made: the output of the two generators, report(name), cases(file), close() }.
 */
async function prepare(instances, { principals = 'both', contract = () => {}, generate = true } = {}) {
  for (const options of Object.values(instances)) if (options.variant && !VARIANTS[options.variant]) throw new Error(`unknown variant "${options.variant}" (--variants lists them)`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-secured-'));
  try { return await secureCopy(root, instances, { principals, contract, generate }); } catch (e) { fs.rmSync(root, { recursive: true, force: true }); throw e; }
}

/** prepare(), in a folder that exists: the caller removes it when this throws. */
async function secureCopy(root, instances, { principals, contract, generate }) {
  const at = rel => path.join(root, rel);
  fs.cpSync(EXAMPLE, at('specs'), { recursive: true });
  const json = rel => JSON.parse(fs.readFileSync(at(rel), 'utf8'));
  const write = (rel, value) => fs.writeFileSync(at(rel), JSON.stringify(value, null, 2));

  const { doc } = L.loadOpenApi(at('specs/contracts/openapi.yaml'), root);
  secure(doc);
  contract(doc);
  write('specs/contracts/openapi.json', doc);
  fs.rmSync(at('specs/contracts/openapi.yaml'));
  const manifest = json('specs/contracts/manifest.json');
  manifest.artifacts.openapi = 'openapi.json';
  write('specs/contracts/manifest.json', manifest);
  const errors = json('specs/contracts/errors.json');
  errors.errors.push(UNAUTHENTICATED);
  write('specs/contracts/errors.json', errors);
  for (const file of fs.readdirSync(at('specs/fixtures/cases'))) fs.rmSync(at(`specs/fixtures/cases/${file}`));

  const config = json('specs/fixtures/oracle.config.json');
  // Concurrency is not what this copy is for: without the ENV-5 delay no case of it is derived, and a run is short.
  delete config.buildEnv.SDD_MUTATION_DELAY_MS;
  const named = { default: {}, ...instances };
  const tokensOf = name => ({ first: `first-token-of-${name}`, second: `second-token-of-${name}`, ...(named[name].tokens || {}) });
  // What the oracle is started with: one variable for each credential, under a name the configuration refers to.
  const variable = (name, who) => `NOTES_T${Object.keys(named).indexOf(name)}_${who.toUpperCase()}`;
  const secrets = Object.fromEntries(Object.keys(named).flatMap(name => Object.entries(tokensOf(name)).map(([who, token]) => [variable(name, who), token])));
  const running = await start(
    Object.fromEntries(Object.keys(named).map(name => [name, { variant: named[name].variant || null, tokens: Object.fromEntries(Object.entries(tokensOf(name)).map(([who, token]) => [token, who])) }])),
    { granularityMs: Number(config.buildEnv.SDD_TIMESTAMP_GRANULARITY_MS) },
  );
  config.targets = Object.fromEntries(Object.keys(named).map(name => [name, {
    baseUrl: running.urls[name],
    env: { NOTES_RESET_URL: running.resets[name], ...(named[name].env || { NOTES_FIRST_TOKEN: `\${${variable(name, 'first')}}`, NOTES_SECOND_TOKEN: `\${${variable(name, 'second')}}` }) },
  }]));
  config.hooks = { reset: { cmd: process.execPath, args: [BUILD, '--reset', '${NOTES_RESET_URL}'] } };
  const header = who => ({ Authorization: `Bearer {{$env:NOTES_${who}_TOKEN}}` });
  if (principals !== 'none') config.principals = { first: header('FIRST'), ...(principals === 'both' ? { second: header('SECOND') } : {}) };
  config.profileCases = { phases: { getHealth: 1, listNotes: 1, createNote: 1, getNote: 1, updateNote: 1, deleteNote: 1, publishNote: 1 } };
  write('specs/fixtures/oracle.config.json', config);

  // The instances answer from this process, so the oracle must not block it: spawn, never spawnSync.
  const oracle = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ORACLE, ...args, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...secrets } });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
  const close = async () => { await running.close(); fs.rmSync(root, { recursive: true, force: true }); };
  const made = {};
  if (generate) {
    try {
      made.profile = await oracle('gen-profile-cases');
      made.probes = await oracle('gen-probes');
      if (made.profile.code !== 0 || made.probes.code !== 0) throw new Error(`the generators did not run:\n${made.profile.out}\n${made.probes.out}`);
    } catch (e) { await running.close(); throw e; }
  }
  return {
    root, urls: running.urls, tokens: Object.values(secrets), oracle, json, write, made, close,
    cases: file => json(`specs/fixtures/cases/${file}`).cases,
    report: name => json(`specs/logs/oracle/${name}.json`),
  };
}

if (require.main === module) {
  if (process.argv.includes('--variants')) for (const [name, defect] of Object.entries(VARIANTS)) console.log(`${name.padEnd(34)} ${defect}`);
  else { console.error('usage: secured-notes.cjs --variants   (tests/auth-probes.test.cjs runs the oracle on this build)'); process.exitCode = 2; }
}

module.exports = { VARIANTS, UNAUTHENTICATED, createSecured, start, secure, prepare };
