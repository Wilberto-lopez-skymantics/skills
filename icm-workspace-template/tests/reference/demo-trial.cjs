#!/usr/bin/env node
'use strict';
/**
 * A randomized trial of the demo transcript (`oracle.cjs demo`, oracle-standard.md §Demo transcript), run by hand:
 *
 *   node tests/reference/demo-trial.cjs [prototypes=30] [seed=1] [changes=12] [at once=3] [--verbose]
 *
 * Each prototype answers over HTTP with values drawn at random: constant ones, what the request sent, an id (a
 * UUID, a prefixed text, a large number, a number that counts up, or two numbers of which one begins like the
 * other), values that are new at every run, moments read from the clock, a count no reset puts back, and texts
 * that carry the ids. Its demo is kept once. Then it is replayed
 *   - unchanged, also with the counting ids beginning anew: a replay that lists anything is a FALSE CHANGED;
 *   - with one value changed in a way the standard says a replay lists (`changes` of them, drawn at random): a
 *     replay that lists nothing is a FALSE SAME.
 * What is found is printed with the seed of its prototype, and the exit code is then 1. Prototype i of a run has
 * the seed `seed + i`, so `demo-trial.cjs 1 <that seed> <changes>` runs it alone; what the seed does not decide is
 * what no prototype decides either (a random id, the clock). `--verbose` prints what every replay listed.
 *
 * The trial takes minutes, so no suite test runs it: `tests/demo-transcript.test.cjs` holds, one case each, what
 * it has found. Nothing is written into the repository: every prototype has a temporary project
 * (sdd-demo-trial-*), removed at the end.
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ORACLE = path.join(__dirname, '..', '..', 'specs', '.sdd', 'scripts', 'oracle.cjs');
const USAGE = 'node tests/reference/demo-trial.cjs [prototypes=30] [seed=1] [changes=12] [at once=3] [--verbose]';
const argv = process.argv.slice(2);
const VERBOSE = argv.includes('--verbose');
const [N = 30, SEED = 1, CHANGES = 12, AT_ONCE = 3] = argv.filter(a => a !== '--verbose').map(Number);
if (![N, SEED, CHANGES, AT_ONCE].every(n => Number.isInteger(n) && n >= 0) || AT_ONCE < 1) {
  console.error(USAGE);
  process.exit(2);
}

/** Numbers in [0, 1) that a seed gives again (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const shuffled = (r, list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

// What an answer is made of: objects, lists, and leaves. A leaf is a constant text, number, boolean or null (cs,
// cn, cb, cz), what the request sent (echo), a UUID that is new at every answer (fresh), the id of the thing (id),
// the clock as a timestamp, in seconds and in milliseconds (iso, sec, ms), the moment the thing was made
// (created), or a count no reset puts back (counter).
const TEXTS = ['open', '', 'true', '0', 'null', '2020-01-01', 'Mon, 01 Jan 2024 00:00:00 GMT', '0b9f6a52-3c1e-4d2a-9f00-000000000001', '{{id}}', '$eq', 'ünï©ode ✓', 'a  b', ' lead', '12.50', '2020-01-01T00:00:00Z', 'http://example.com/x', 'two\nlines'];
const NUMBERS = [0, 1, -1, 3.5, 42, 1e6, 123456789012, 0.1];
const NAMES = ['name', 'a.b', '$eq', 'created_at', 'n', 'x y', '0', 'data', 'kind', 'meta', 'items', 'ref', 'at', 'self'];
const LEAVES = ['cs', 'cs', 'cn', 'cb', 'cz', 'echo', 'fresh', 'id', 'iso', 'sec', 'ms', 'created', 'counter'];
// How a prototype makes its ids. `serial` counts up, and `serial10` gives the second thing an id that begins with
// the id of the first (1 and 13).
const IDS = ['uuid', 'prefixed', 'number', 'serial', 'serial10'];

function genNode(r, depth) {
  const x = r();
  if (depth < 2 && x < 0.12) return { k: 'obj', fields: genFields(r, depth + 1, 1 + Math.floor(r() * 3)) };
  if (depth < 2 && x < 0.22) return { k: 'arr', items: Array.from({ length: 1 + Math.floor(r() * 3) }, () => genNode(r, depth + 1)) };
  const k = pick(r, LEAVES);
  if (k === 'cs') return { k, v: pick(r, TEXTS) };
  if (k === 'cn') return { k, v: pick(r, NUMBERS) };
  if (k === 'cb') return { k, v: r() < 0.5 };
  return { k };
}
function genFields(r, depth, n) {
  return shuffled(r, NAMES).slice(0, n).map(name => [name, genNode(r, depth)]);
}
/** The body of an answer about a thing: its id under `id` (the first answer) or under `owner`, and members drawn at random. */
const genTree = (r, first) => ({ k: 'obj', fields: [...(first ? [['id', { k: 'id' }]] : []), ...genFields(r, 0, 3 + Math.floor(r() * 5)), ...(first ? [] : [['owner', { k: 'id' }]])] });

/** A tree as the prototype answers it for the thing `e`. `ctx.counter`: the count no reset puts back. */
function build(node, e, ctx) {
  switch (node.k) {
    case 'obj': return Object.fromEntries(node.fields.map(([name, n]) => [name, build(n, e, ctx)]));
    case 'arr': return node.items.map(n => build(n, e, ctx));
    case 'cs': case 'cn': case 'cb': return node.v;
    case 'cz': return null;
    case 'echo': return e.name;
    case 'fresh': return crypto.randomUUID();
    case 'id': return e.id;
    case 'iso': return new Date().toISOString();
    case 'sec': return Math.floor(Date.now() / 1000);
    case 'ms': return Date.now();
    case 'created': return e.created;
    case 'counter': return ++ctx.counter;
    default: throw new Error(`no such kind: ${node.k}`);
  }
}
/** The label of a thing: lines that carry its id, a moment, a count and what the request sent, and numbers that only look like an id. */
const labelOf = (e, ctx) => [`Thing ${e.id}`, `created ${e.created}`, 'status: open', `seen ${++ctx.counter} time(s)`, `ref ${e.name}`, 'page 1 of 3', '2 item(s), total 12.50', `Thing ${e.id} is 1 of 3 (v2)`];
/** The label of the second thing: both ids, and both addresses. */
const followsOf = (e, f) => [`Thing ${f.id} follows ${e.id}`, `see /v1/things/${e.id} and /v1/things/${f.id}`, '2 of 2'];

/** Every place of a tree with the changes of it that a replay is to list: [{ step, path, kind, what, to | del | add | rev }]. */
function candidates(tree, step, ids, otherId) {
  const out = [];
  const walk = (node, at) => {
    const add = (what, to) => out.push({ step, path: at, kind: node.k, what, to });
    if (node.k === 'obj') {
      node.fields.forEach(([name, n]) => walk(n, [...at, name]));
      if (at.length) out.push({ step, path: [...at, node.fields[0][0]], kind: 'member', what: 'a member taken out', del: true });
      out.push({ step, path: at, kind: 'obj', what: 'a member added', add: true });
      return;
    }
    if (node.k === 'arr') {
      node.items.forEach((n, i) => walk(n, [...at, i]));
      out.push({ step, path: at, kind: 'arr', what: 'an item added', add: true });
      out.push({ step, path: [...at, 0], kind: 'item', what: 'an item taken out', del: true });
      // The other way round is another answer only where the order shows: constants that do not read the same backwards.
      const constant = node.items.every(n => ['cs', 'cn', 'cb', 'cz'].includes(n.k));
      const values = JSON.stringify(node.items.map(n => build(n, {}, {})));
      if (constant && values !== JSON.stringify(node.items.map(n => build(n, {}, {})).reverse())) out.push({ step, path: at, kind: 'arr', what: 'the items the other way round', rev: true });
      return;
    }
    switch (node.k) {
      case 'cs': add('another text', old => `${old}!`); add('a number where a text was', () => 7); break;
      case 'cn': add('another number', old => old + 1); add('a text where a number was', old => String(old)); break;
      case 'cb': add('the other truth value', old => !old); break;
      case 'cz': add('0 where null was', () => 0); break;
      case 'echo': add('not what the request sent', old => `${old}~`); break;
      case 'fresh': add('no id', () => 'not-an-id'); if (ids === 'uuid') add('the id of the thing where an id of its own was', (old, e) => e.id); break;
      case 'id': add('the id of another thing', (old, e) => otherId(e)); break;
      case 'iso': add('1970', () => '1970-01-01T00:00:00.000Z'); add('no timestamp', () => 'soon'); break;
      case 'sec': add('0 seconds', () => 0); break;
      case 'ms': add('0 ms', () => 0); break;
      case 'created': add('a day earlier', old => new Date(Date.parse(old) - 86400000).toISOString()); break;
      case 'counter': add('a text where a count was', old => String(old)); break;
      default: break;
    }
  };
  walk(tree, []);
  return out;
}

/** An answer with one change of `candidates` made to it. */
function changed(value, m, e) {
  const copy = JSON.parse(JSON.stringify(value));
  let holder = { root: copy };
  let key = 'root';
  for (const k of m.path) { holder = holder[key]; key = k; }
  if (m.del) { if (Array.isArray(holder)) holder.splice(key, 1); else delete holder[key]; }
  else if (m.add) { if (Array.isArray(holder[key])) holder[key].push(null); else holder[key].zz_added = 1; }
  else if (m.rev) holder[key].reverse();
  else holder[key] = m.to(holder[key], e);
  return copy;
}

const RESET = String.raw`'use strict';
const http = require('http');
const r = http.request(process.argv[2], { method: 'POST', agent: false }, res => { res.resume(); res.on('end', () => process.exit(res.statusCode < 300 ? 0 : 1)); });
r.on('error', e => { console.error(e.message); process.exit(1); });
r.end();
`;

/** A prototype whose answers `answer(req, state, mode)` decides: `state` is what its reset empties, `mode` what the trial sets between two runs. */
async function prototype(answer) {
  let state = {};
  const mode = {};
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = req.url.split('?')[0];
      if (url === '/__reset') { state = {}; res.writeHead(204); res.end(); return; }
      if (url === '/__health') { res.writeHead(200); res.end('ok'); return; }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body;
      try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
      let out;
      try { out = answer({ method: req.method, path: url, body }, state, mode) || { status: 404, body: { error: 'no such route' } }; } catch (e) { out = { status: 500, text: String(e.stack) }; }
      const headers = { ...(out.headers || {}) };
      if (out.text === undefined && !headers['content-type']) headers['content-type'] = 'application/json';
      res.writeHead(out.status || 200, headers);
      res.end(out.text !== undefined ? out.text : JSON.stringify(out.body));
    });
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const close = () => new Promise(resolve => { srv.close(() => resolve()); if (srv.closeAllConnections) srv.closeAllConnections(); });
  return { url: `http://127.0.0.1:${srv.address().port}`, mode, close };
}

/** A project that holds only what a demo needs, and `oracle.cjs demo` on it. */
function project(url, cases) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-demo-trial-'));
  const write = (rel, content) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  };
  write('reset.cjs', RESET);
  write('specs/fixtures/oracle.config.json', {
    targets: { default: { baseUrl: url, env: { RESET_JS: path.join(root, 'reset.cjs'), RESET_URL: `${url}/__reset` } } },
    hooks: { reset: { cmd: 'node', args: ['${RESET_JS}', '${RESET_URL}'] } },
    defaultSetup: ['reset'],
    readiness: { http: { path: '/__health' } },
  });
  write('specs/changes/demo/demo.json', { suite: 'demo', cases });
  const demo = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ORACLE, 'demo', ...args, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) { stream.setEncoding('utf8'); stream.on('data', c => { out += c; }); }
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
  return { demo, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** What a replay said of the answers: its lines per case and per value, and its count. */
const outcome = out => out.split('\n').filter(l => /^[=≠!✗⚠] |^ {4}\S|answer\(s\)|is not kept/.test(l)).join('\n');

/** One prototype: kept, replayed unchanged, replayed with one change at a time. → { found: [kind], replays } */
async function trial(index, seed) {
  const r = rng(seed);
  const ids = pick(r, IDS);
  const trees = { 1: genTree(r, true), 2: genTree(r, false) };
  const ctx = { counter: Math.floor(r() * 4) };
  let serial = Math.floor(r() * 6);
  const counting = ids === 'serial' || ids === 'serial10';
  const random = { uuid: () => crypto.randomUUID(), prefixed: () => `thing_${crypto.randomBytes(5).toString('hex')}`, number: () => 1000000 + crypto.randomInt(800000000) };
  const newId = () => (counting ? ++serial : random[ids]());
  const secondId = e => (ids === 'serial10' ? e.id * 10 + 3 : newId());
  const otherId = e => (counting ? e.id + 57 : random[ids]());

  // `mode.change`: the one change of this replay ({ step, ... }), made where that step is answered.
  const srv = await prototype((req, state, mode) => {
    const m = mode.change || null;
    const at = step => (m && m.step === step ? m : null);
    const text = lines => ({ status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, text: lines.join('\n') });
    if (req.method === 'POST' && req.path === '/things' && state.e) {
      state.f = { id: secondId(state.e) };
      const how = at(4) ? at(4).special : null;
      const [e, f] = [state.e.id, state.f.id];
      return { status: 201, headers: { location: `/v1/things/${how === 'location' ? e : f}` }, body: { id: f, after: how === 'after' ? f : e, link: `/v1/things/${how === 'link' ? f : e}` } };
    }
    if (req.method === 'POST' && req.path === '/things') {
      state.e = { id: newId(), name: req.body.name, created: new Date().toISOString() };
      const how = at(1) ? at(1).special : null;
      const body = at(1) && !how ? changed(build(trees[1], state.e, ctx), at(1), state.e) : build(trees[1], state.e, ctx);
      const named = how === 'nowhere' ? 'elsewhere' : how === 'location' ? otherId(state.e) : state.e.id;
      return { status: how === 'status' ? 200 : 201, headers: { location: `/v1/things/${named}` }, body };
    }
    if (!state.e || req.method !== 'GET') return null;
    if (/^\/things\/[^/]+$/.test(req.path)) {
      const body = build(trees[2], state.e, ctx);
      return { status: 200, body: at(2) ? changed(body, at(2), state.e) : body };
    }
    if (state.f && req.path === `/things/${state.f.id}/label`) {
      const lines = followsOf(state.e, state.f);
      // The last request of a run. From one run to the next the count moves on by more than any id does: it can be
      // the id of a thing at one run by accident, and never at two runs in a row. Two counts that run side by side
      // are one value to any observer of two runs (oracle-standard.md §Demo transcript), and no finding.
      ctx.counter += 7;
      return text(at(5) ? at(5).lines(lines, state.e, state.f) : lines);
    }
    if (/^\/things\/[^/]+\/label$/.test(req.path)) {
      const lines = labelOf(state.e, ctx);
      return text(at(3) ? at(3).lines(lines, state.e) : lines);
    }
    return null;
  });
  const p = project(srv.url, [{ id: 'DEMO-001', title: 'Two things and their labels', steps: [
    { http: { method: 'POST', path: '/things', body: { name: 'Anvil', ref: '{{$uuid:ref}}' } }, capture: { id: 'body.id' } },
    { http: { method: 'GET', path: '/things/{{id}}' } },
    { http: { method: 'GET', path: '/things/{{id}}/label' } },
    { http: { method: 'POST', path: '/things', body: { name: 'Bellows' } }, capture: { second: 'body.id' } },
    { http: { method: 'GET', path: '/things/{{second}}/label' } },
  ] }]);

  const found = [];
  let replays = 0;
  const said = (kind, what, res) => {
    found.push(kind);
    console.log(`\n##### ${kind}: prototype ${index} (seed ${seed}, ids: ${ids}): ${what}\n${outcome(res.out) || res.out.slice(0, 1200)}\n  first answer:  ${JSON.stringify(trees[1])}\n  second answer: ${JSON.stringify(trees[2])}`);
  };
  const unchanged = async what => {
    const res = await p.demo('--replay');
    replays++;
    if (res.code !== 0) said('FALSE CHANGED', `${what}, exit ${res.code}`, res);
  };
  const line = (n, to) => (lines, e, f) => lines.map((x, i) => (i === n ? to(e, f) : x));
  try {
    const kept = await p.demo('--keep', 'v0');
    if (kept.code !== 0) { said('NOT KEPT', `exit ${kept.code}`, kept); return { found, replays }; }
    await unchanged('the first replay of what was kept');
    await unchanged('the second replay of what was kept');
    const all = [
      ...candidates(trees[1], 1, ids, otherId), ...candidates(trees[2], 2, ids, otherId),
      { step: 1, special: 'status', what: 'status 200 where 201 was' },
      { step: 1, special: 'nowhere', what: 'a Location that names nothing' },
      { step: 1, special: 'location', what: 'a Location that names another thing' },
      { step: 3, what: 'label: another status line', lines: line(2, () => 'status: closed') },
      { step: 3, what: 'label: the id of another thing', lines: line(0, e => `Thing ${otherId(e)}`) },
      { step: 3, what: 'label: page 2 where page 1 was', lines: line(5, () => 'page 2 of 3') },
      { step: 3, what: 'label: 3 items where 2 were', lines: line(6, () => '3 item(s), total 12.50') },
      { step: 3, what: 'label: the id of another thing in the last line', lines: line(7, e => `Thing ${otherId(e)} is 1 of 3 (v2)`) },
      { step: 3, what: 'label: 2 of 3 where 1 of 3 was', lines: line(7, e => `Thing ${e.id} is 2 of 3 (v2)`) },
      { step: 3, what: 'label: made in 1970', lines: line(1, () => 'created 1970-01-01T00:00:00.000Z') },
      { step: 3, what: 'label: not what the request sent', lines: line(4, () => 'ref Hammer') },
      { step: 3, what: 'label: a line added', lines: lines => [...lines, 'more'] },
      { step: 3, what: 'label: a line taken out', lines: lines => lines.filter((x, i) => i !== 2) },
      { step: 4, special: 'location', what: 'second thing: a Location that names the first thing' },
      { step: 4, special: 'after', what: 'second thing: "after" names itself' },
      { step: 4, special: 'link', what: 'second thing: the link names itself' },
      { step: 5, what: 'second label: the two ids the other way round', lines: line(0, (e, f) => `Thing ${e.id} follows ${f.id}`) },
      { step: 5, what: 'second label: the address of the first is the address of the second', lines: line(1, (e, f) => `see /v1/things/${f.id} and /v1/things/${f.id}`) },
      { step: 5, what: 'second label: 1 of 2 where 2 of 2 was', lines: line(2, () => '1 of 2') },
    ];
    for (const m of shuffled(r, all).slice(0, CHANGES)) {
      srv.mode.change = m;
      const res = await p.demo('--replay');
      delete srv.mode.change;
      replays++;
      const where = m.path ? `step ${m.step} body${m.path.map(k => (typeof k === 'number' ? `[${k}]` : `.${k}`)).join('')} (${m.kind})` : `step ${m.step}`;
      if (VERBOSE) console.log(`\n--- prototype ${index} (ids: ${ids}) ${where}: ${m.what} → exit ${res.code}\n${outcome(res.out)}`);
      if (res.code === 0) said('FALSE SAME', `${where}: ${m.what}`, res);
      else if (res.code !== 1) said('REPLAY FAILED', `${where}: ${m.what}, exit ${res.code}`, res);
      else if (/^! /m.test(res.out)) said('REPLAY IN ERROR', `${where}: ${m.what}`, res);
    }
    await unchanged('a replay after the changes');
    // The ids count again from where a restart may leave them: 1, 2, 3, and across 9 → 10 and 99 → 100.
    for (const from of [0, 1, 2, 8, 98]) {
      serial = from;
      await unchanged(`a replay with the ids counting again from ${from + 1}`);
    }
  } finally {
    await srv.close();
    p.close();
  }
  return { found, replays };
}

(async () => {
  const started = Date.now();
  const todo = Array.from({ length: N }, (_, i) => i);
  const found = {};
  let replays = 0;
  const worker = async () => {
    for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
      const res = await trial(i, SEED + i).catch(e => {
        console.log(`\n##### CRASH: prototype ${i} (seed ${SEED + i}): ${e.stack}`);
        return { found: ['CRASH'], replays: 0 };
      });
      replays += res.replays;
      for (const kind of res.found) found[kind] = (found[kind] || 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  const kinds = Object.entries(found);
  console.log(`\n${N} prototype(s) from seed ${SEED}: ${replays} replay(s) in ${Math.round((Date.now() - started) / 1000)} s, ${kinds.length ? kinds.map(([kind, n]) => `${n} ${kind}`).join(', ') : 'nothing found'}`);
  process.exitCode = kinds.length ? 1 : 0;
})();
