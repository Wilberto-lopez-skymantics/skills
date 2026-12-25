#!/usr/bin/env node
'use strict';
/**
 * demo.cjs — the demo of a project without screens, kept as a transcript (oracle-standard.md §Demo transcript).
 * Used by `oracle.cjs demo` and by the gates of `sdd.cjs`; zero dependencies (Node.js >= 18).
 *
 * At a demo of an API or a CLI the user is shown requests and what the prototype answers. `oracle.cjs demo --keep`
 * sends the requests of specs/changes/demo/ (the case format, without expectations) and keeps what it prints:
 * specs/logs/demo/<version>.json (the requests, the answers, the generated values that were sent) and
 * <version>.md (the same, to read). `oracle.cjs demo --replay` sends the requests of a kept version again and
 * lists every answer that is no longer what the user saw.
 *
 * Here: where a version is kept, how it reads back, and how an exchange is written for a person. Sending and
 * comparing are oracle.cjs's: the code that sends a case and the code that compares two answers are there.
 * A transcript is a working file. It is outside the frozen set, and no build made from the frozen set sees it.
 */
const fs = require('fs');
const path = require('path');
const L = require('./sdd-lib.cjs');

/** Where the requests of a demo are written, and where the tool keeps each version of it. */
const REQUESTS_DIR = 'specs/changes/demo';
const KEPT_DIR = 'specs/logs/demo';
/** A version as its row of specs/logs/02-prototype.md names it (v0, v1, s2-v0): also the name of its two files. */
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const MODE = 'demo';
const REPLAY_MODE = 'demo-replay';
/** The reports of a replay: specs/logs/oracle/demo-<target>.json, and demo-<target>-at-<version>.json for a version that is not the latest. */
const REPORT_PREFIX = 'demo-';

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const keptDir = p => path.join(p.root, KEPT_DIR);
const fileOf = (p, version) => path.join(keptDir(p), `${version}.json`);
const pageOf = (p, version) => path.join(keptDir(p), `${version}.md`);
/** The value at a place of an answer: `at` is the keys that lead to it (["body", "items", 0, "id"]). */
const getAt = (v, at) => at.reduce((cur, k) => (cur !== null && typeof cur === 'object' ? cur[k] : undefined), v);

/** What a file lacks to be the transcript of a version, or null. */
function problem(t) {
  if (!L.isPlainObject(t)) return 'not an object';
  if (t.mode !== MODE) return `no "mode": "${MODE}"`;
  if (typeof t.version !== 'string' || !VERSION.test(t.version)) return 'no "version"';
  if (typeof t.keptAt !== 'string' || !Number.isFinite(Date.parse(t.keptAt))) return 'no "keptAt"';
  if (!Array.isArray(t.cases) || !t.cases.length || !L.isPlainObject(t.observed)) return 'no "cases" with what was "observed"';
  for (const c of t.cases) {
    if (!L.isPlainObject(c) || typeof c.id !== 'string' || !Array.isArray(c.steps)) return 'a case without "id" or "steps"';
    const o = has(t.observed, c.id) ? t.observed[c.id] : null;
    if (!L.isPlainObject(o) || !Array.isArray(o.steps) || o.steps.length !== c.steps.length) return `${c.id}: not one answer per request`;
    if (o.steps.some(s => !L.isPlainObject(s) || typeof s.kind !== 'string' || !L.isPlainObject(s.obs) || !L.isPlainObject(s.after))) return `${c.id}: an answer without "kind", "obs" or "after"`;
    if (!L.isPlainObject(o.gen) || !Array.isArray(o.gen.named) || !Array.isArray(o.gen.seq)) return `${c.id}: no generated values ("gen")`;
    const place = v => L.isPlainObject(v) && Number.isInteger(v.step) && v.step >= 1 && v.step <= o.steps.length && typeof v.path === 'string' && Array.isArray(v.at) && v.at.every(k => typeof k === 'string' || Number.isInteger(k));
    // What a replay reads of such a place besides: the lines of a text it holds to nothing, the ids and timestamps of
    // its other lines, and where a line carries the number an earlier place gave ([line, from, length, place]).
    const count = n => Number.isInteger(n) && n >= 0;
    const carried = v => v.numbers === undefined || (Array.isArray(v.numbers) && v.numbers.every(x => Array.isArray(x) && count(x[0]) && count(x[1]) && count(x[2]) && typeof x[3] === 'string'));
    const read = v => (v.lines === undefined || (Array.isArray(v.lines) && v.lines.every(count))) && (v.tokens === undefined || (Array.isArray(v.tokens) && v.tokens.every(x => Array.isArray(x) && count(x[0]) && count(x[1])))) && carried(v);
    if (!Array.isArray(o.varies) || o.varies.some(v => !place(v) || (v.same !== undefined && !place(v.same)) || !read(v))) return `${c.id}: "varies" is not a list of { step, path, at }`;
  }
  return null;
}

/** The transcript in `file`. Throws on a file that is not one. */
function read(file) {
  const t = L.readJson(file);
  const why = problem(t);
  if (why) throw new Error(`${file}: not the transcript of a demo (${why})`);
  return t;
}

/** How many requests a version sent, each with its answer. */
const answersOf = t => t.cases.reduce((n, c) => n + c.steps.length, 0);
/**
 * Every place of a version whose value was another one at the two observations made when it was kept, with where
 * it is: `first` is the value kept, `second` the one seen next. A replay holds such a place to what it is and
 * never to its value.
 */
const looseOf = t => t.cases.flatMap(c => t.observed[c.id].varies.map(v => ({ case: c.id, ...v, first: getAt(t.observed[c.id].steps[v.step - 1].obs, v.at) })));
/**
 * Whether such a place needs no word to a reader: an id or a timestamp (new at every run, as its form says), a
 * moment that follows the clock (`clock`), a value another place of the case gave first (`same`), a text that
 * differs only in those (`lines`: none of its own).
 */
const explained = v => !!(v.form || v.same || typeof v.clock === 'number' || (Array.isArray(v.lines) && !v.lines.length));
/** The places of a version that vary and that a reader is told of: a number, a text, a line of what a command printed. */
const variesOf = t => looseOf(t).filter(v => !explained(v));
/** How many answers of the comparison `since` (what a version says about the one before it) changed. */
const changedIn = since => new Set((since.changes || []).map(d => `${d.case} ${d.step}`)).size;

/**
 * The versions kept, oldest first: { versions: [{ version, keptAt, file, rel, target, cases, answers, varies, since,
 * rounds, rulingsHash }], unreadable: [rel] }. `varies`: how many values a reader is told vary. `since`: the version
 * it was compared with when it was kept and how many answers had changed. `rounds` and `rulingsHash`: where in
 * Stage 03 it was kept (a gate reads them). A file of that folder that is no transcript is listed and never read as one.
 */
function versions(p) {
  const out = { versions: [], unreadable: [] };
  const dir = keptDir(p);
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const file = path.join(dir, name);
    try {
      const t = read(file);
      if (`${t.version}.json` !== name) throw new Error('named otherwise than the version it holds');
      const since = L.isPlainObject(t.since) ? { version: t.since.version, compared: t.since.compared, changed: changedIn(t.since), added: (t.since.added || []).length, dropped: (t.since.dropped || []).length, resent: (t.since.resent || []).length } : null;
      out.versions.push({ version: t.version, keptAt: t.keptAt, file, rel: L.rel(p.root, file), target: t.target, cases: t.cases.length, answers: answersOf(t), varies: variesOf(t).length, since, rounds: t.rounds, rulingsHash: t.rulingsHash });
    } catch { out.unreadable.push(L.rel(p.root, file)); }
  }
  out.versions.sort((a, b) => String(a.keptAt).localeCompare(String(b.keptAt)) || a.version.localeCompare(b.version));
  return out;
}

// ========== Two answers, told apart ==========

const UUID_G = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const ISO_G = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;
/** A text with every id and every timestamp written as a word: two texts that differ only there are the same under it. */
const sameBut = s => s.replace(UUID_G, '<id>').replace(ISO_G, '<time>');

const LIMIT = 160;
const cut = s => (s.length > LIMIT ? `${s.slice(0, LIMIT - 3)}...` : s);
function short(v) {
  const s = JSON.stringify(v);
  return s === undefined ? 'undefined' : cut(s);
}
/** Two values that are written next to each other, each as much of it as a line holds: where both are long, the part where they first differ. */
function shortPair(a, b) {
  const [sa, sb] = [a, b].map(v => { const s = JSON.stringify(v); return s === undefined ? 'undefined' : s; });
  let i = 0;
  while (i < sa.length && i < sb.length && sa[i] === sb[i]) i++;
  if (i < LIMIT - 40 || (sa.length <= LIMIT && sb.length <= LIMIT)) return [cut(sa), cut(sb)];
  const from = i - 40;
  const part = s => `...${s.slice(from, from + LIMIT - 6)}${s.length > from + LIMIT - 6 ? '...' : ''}`;
  return [part(sa), part(sb)];
}

const say = (v, at) => (v === undefined ? 'absent' : v === null && at === 'body' ? '(no body)' : null);
/** The lines of a text as a reader counts them: the line break a text ends with starts no line of its own. */
const readerLines = s => (s.endsWith('\n') ? s.slice(0, -1) : s).split('\n');

/**
 * Two texts as the words that tell them apart: the first line that is not the same, an id written <id> and a
 * timestamp <time> where the lines differ besides those. → { line (from 1, null for a text of one line), text,
 * plain: the difference is one a reader sees in the two quoted lines }. `free`: lines the comparison did not
 * hold; `differing`: the lines it found to differ, where it says so (both counted from 0).
 */
function textChange(then, now, words, free, differing) {
  const [la, lb] = [readerLines(then), readerLines(now)];
  const many = la.length > 1 || lb.length > 1;
  const skip = new Set(la.length === lb.length && Array.isArray(free) ? free : []);
  const all = [...Array(Math.max(la.length, lb.length)).keys()].filter(i => !skip.has(i));
  // The lines the comparison found to differ, where it says so: a line it holds the same (a value known from
  // another answer is in it) is not shown as a difference because it reads otherwise.
  const found = Array.isArray(differing) && la.length === lb.length ? differing.filter(i => all.includes(i)) : [];
  const pool = found.length ? found : all;
  let apart = pool.filter(i => la[i] === undefined || lb[i] === undefined || sameBut(la[i]) !== sameBut(lb[i]));
  const besides = apart.length > 0;
  if (!besides) apart = found.length ? found : all.filter(i => la[i] !== lb[i]);
  if (!apart.length) {
    // Line for line the same: the two differ in the line break at their end, or in nothing a line shows.
    const ends = s => (s.endsWith('\n') ? 'it ends with a line break' : 'it does not end with a line break');
    const [a, b] = shortPair(then, now);
    return then.endsWith('\n') !== now.endsWith('\n')
      ? { line: null, text: `${words[0]} ${ends(then)} → ${words[1]} ${ends(now)}`, plain: true }
      : { line: null, text: `${words[0]} ${a} → ${words[1]} ${b}`, plain: false };
  }
  const i = apart[0];
  // A line break written \r\n leaves its first half at the end of every line: said only where one side has it.
  const bare = la[i] !== undefined && lb[i] !== undefined && la[i].endsWith('\r') && lb[i].endsWith('\r') ? l => l.slice(0, -1) : l => l;
  const word = l => (besides ? sameBut(bare(l)) : bare(l));
  const [a, b] = la[i] === undefined || lb[i] === undefined ? [la[i], lb[i]].map(l => (l === undefined ? 'no such line' : short(word(l)))) : shortPair(word(la[i]), word(lb[i]));
  const more = la.length !== lb.length ? ` (${la.length} line(s) ${words[0]}, ${lb.length} ${words[1]})` : apart.length > 1 ? ` (and ${apart.length - 1} more line(s))` : '';
  return { line: many ? i + 1 : null, text: `${words[0]} ${a} → ${words[1]} ${b}${more}`, plain: besides };
}

const KIND_WORDS = { string: 'a text', number: 'a number', boolean: 'a boolean', object: 'an object', array: 'a list' };
const kindWord = v => KIND_WORDS[Array.isArray(v) ? 'array' : typeof v] || 'what it was';
/** How far a moment is from the moment its case was sent (ms; null: it no longer reads as a moment), in words. */
function span(ms) {
  if (ms === null || ms === undefined) return 'no time that can be read';
  const n = Math.abs(ms);
  if (n < 1000) return 'the same second';
  const [q, unit] = n < 120000 ? [n / 1000, 's'] : n < 7200000 ? [n / 60000, 'min'] : n < 172800000 ? [n / 3600000, 'h'] : [n / 86400000, 'day(s)'];
  return `${Math.round(q)} ${unit} ${ms < 0 ? 'earlier' : 'later'}`;
}
const clockWords = d => `it followed the clock — counted from the moment its case was sent: then ${span(d.was)}, now ${span(d.is)}`;
const TIMELY = 'each is close to the time it was given at: if it is read from the clock, declare its path in oracle.config.json#variablePaths';
const COUNTS = 'both are whole numbers: a change where they name one thing, and none where they count two kinds of things that only ran side by side when the version was kept';

/**
 * One changed value as a line: `step 2 status: then 200 → now 204`. `then` is what the kept version shows.
 * `words`: what the two sides are called, where they are not a kept answer and the one given now. `why` says what
 * kind of difference the comparison found (oracle.cjs demoCompare): another value ("value", and "text" for two
 * texts), another number of items, a value that is no longer what it was ("kind", "form"), a moment that no longer
 * follows the clock ("clock"), a value that is no longer the one another place gave ("tie") or that is now one
 * another place gave ("fresh"), the same JSON value written otherwise ("written"), answers to requests sent
 * together that are not the same set ("set").
 */
function changeLine(d, words = ['then', 'now']) {
  const place = d.same ? `step ${d.same.step} ${d.same.path}` : '';
  let line = null;
  let text;
  let why = '';
  if (d.why === 'tie') {
    text = `${words[0]} the same value as ${place} → ${words[1]} another (${short(d.now)})`;
    if (d.counts) why = COUNTS;
  }
  else if (d.why === 'fresh') text = `${words[0]} an id of its own → ${words[1]} the same value as ${place}`;
  else if (d.why === 'items' && Array.isArray(d.then) && Array.isArray(d.now)) text = `${words[0]} ${d.then.length} item(s) → ${words[1]} ${d.now.length} item(s)`;
  else if (typeof d.then === 'string' && typeof d.now === 'string') {
    // Where the comparison says how it read the first line that differs (`shown`: a value another place gave is
    // named by that place), the line is quoted that way; where the two read alike so, as the texts are.
    const said = d.shown && d.shown.then !== d.shown.now ? d.shown : null;
    const bare = said && said.then.endsWith('\r') && said.now.endsWith('\r') ? l => l.slice(0, -1) : l => l;
    const [a, b] = said ? shortPair(bare(said.then), bare(said.now)) : [];
    const t = said
      ? { line: readerLines(d.then).length > 1 || readerLines(d.now).length > 1 ? said.line + 1 : null, text: `${words[0]} ${a} → ${words[1]} ${b}${Array.isArray(d.lines) && d.lines.length > 1 ? ` (and ${d.lines.length - 1} more line(s))` : ''}`, plain: true }
      : textChange(d.then, d.now, words, d.free, d.lines);
    line = t.line;
    text = t.text;
    if (d.why === 'form') why = d.form === 'id' ? 'no longer an id' : 'no longer a timestamp written as it was';
    else if (d.why === 'clock') why = clockWords(d);
    else if (d.why === 'written') why = 'the same JSON value, written otherwise';
    // A text that is new at every run and is still listed: the two lines read alike, and what differs is which id or which form of timestamp one of them holds.
    else if (!t.plain && d.free !== undefined) why = 'an id or a timestamp in it is not as it was';
    else if (d.timely) why = TIMELY;
  } else {
    const [a, b] = shortPair(d.then, d.now);
    text = `${words[0]} ${say(d.then, d.path) || a} → ${words[1]} ${say(d.now, d.path) || b}`;
    if (d.why === 'kind') why = `no longer ${kindWord(d.then)}`;
    else if (d.why === 'form') why = d.form === 'id' ? 'no longer an id' : 'no longer a timestamp written as it was';
    else if (d.why === 'clock') why = clockWords(d);
    else if (d.why === 'set') why = 'the answers to the requests sent together are not the same set';
    else if (d.timely) why = TIMELY;
  }
  const where = [d.path, line ? `line ${line}` : ''].filter(Boolean).join(' ');
  return `step ${d.step} ${where ? `${where}: ` : ''}${text}${why ? ` (${why})` : ''}`;
}

/** What a version says about the one before it (`since`: { version, compared, changes, added, dropped, resent }), one line each. */
function sinceLines(since) {
  if (!L.isPlainObject(since)) return [];
  const out = [];
  for (const d of since.changes || []) out.push(`≠ ${d.case} ${changeLine(d)}`);
  for (const c of since.added || []) out.push(`+ ${c.id} ${c.title}: not shown at ${since.version}`);
  for (const c of since.dropped || []) out.push(`− ${c.id} ${c.title}: shown at ${since.version}, not shown now`);
  for (const c of since.resent || []) out.push(`~ ${c.id} ${c.title}: its requests are not the ones ${since.version} sent, so its answers are not compared`);
  if (!out.length) out.push(`= every answer ${since.version} showed is the same (${since.compared} compared)`);
  return out;
}

/** The values a reader is told vary, one line each (a text: one line per line of it that varied). */
function variesLines(t) {
  return variesOf(t).flatMap(v => {
    const at = `≈ ${v.case} step ${v.step} ${v.path}`;
    if (typeof v.first === 'string' && typeof v.second === 'string' && Array.isArray(v.lines)) {
      const [la, lb] = [readerLines(v.first), readerLines(v.second)];
      const lines = v.lines.filter(i => i < la.length && i < lb.length);
      if ((la.length > 1 || lb.length > 1) && lines.length) return lines.map(i => `${at} line ${i + 1}: ${short(la[i])} at one observation, ${short(lb[i])} at the next`);
    }
    const [a, b] = shortPair(v.first, v.second);
    return [`${at}: ${say(v.first, v.path) || a} at one observation, ${say(v.second, v.path) || b} at the next`];
  });
}

// ========== An exchange, written for a person ==========

/**
 * A request as the user is shown it: a captured value and a generated id are filled in, so that the id a request
 * names is the one the answer above it gave and the key that was sent is the key that is read. `seq`: the unnamed
 * generated values of the case in the order they were sent ({ list, idx }; without it an unnamed {{$uuid}} stays
 * as it is written). An environment value ({{$env:NAME}}: a credential, as a rule) always stays a name: it is not
 * for a file.
 */
function shown(value, vars, named, seq) {
  const of = tok => {
    if (tok === '$uuid' || tok === '$uuid:') return seq && seq.idx < seq.list.length ? [seq.list[seq.idx++]] : null;
    if (tok.startsWith('$uuid:')) return named.has(tok.slice(6)) ? [named.get(tok.slice(6))] : null;
    if (tok.startsWith('$')) return null;
    return has(vars, tok) ? [vars[tok]] : null;
  };
  if (typeof value === 'string') {
    const whole = value.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);
    if (whole) { const v = of(whole[1]); return v ? v[0] : value; }
    return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (all, tok) => { const v = of(tok); return !v ? all : typeof v[0] === 'string' ? v[0] : JSON.stringify(v[0]); });
  }
  if (Array.isArray(value)) return value.map(v => shown(v, vars, named, seq));
  if (L.isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shown(v, vars, named, seq)]));
  return value;
}

const jsonLines = v => { const one = JSON.stringify(v); return (one === undefined ? 'undefined' : one.length <= 100 ? one : JSON.stringify(v, null, 2)).split('\n'); };
/** A text as its lines; the one line break a text ends with is not a line of its own. */
const textLines = s => String(s).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
const labelled = (label, lines) => lines.map((l, i) => `${i ? ' '.repeat(label.length) : label}${l}`);

function httpRequest(req) {
  const qs = req.query && Object.keys(req.query).length ? `?${new URLSearchParams(Object.entries(req.query).map(([k, v]) => [k, String(v)]))}` : '';
  return [
    `${req.method} ${req.path}${qs}`,
    ...Object.entries(req.headers || {}).map(([k, v]) => `${k}: ${v}`),
    ...(req.rawBody !== undefined ? textLines(req.rawBody) : req.body !== undefined ? jsonLines(req.body) : []),
  ];
}

/** The status, the contractual headers the response carried (`names`, in that order) and the body. */
function httpAnswer(obs, names) {
  const headers = L.isPlainObject(obs.headers) ? obs.headers : {};
  return [
    String(obs.status),
    ...names.filter(h => headers[h] !== undefined).map(h => `${h}: ${headers[h]}`),
    ...(obs.body === null || obs.body === undefined ? ['(no body)'] : typeof obs.body === 'string' ? textLines(obs.body) : jsonLines(obs.body)),
  ];
}

const word = a => (/^[A-Za-z0-9_@%+=:,./${}-]+$/.test(a) ? a : JSON.stringify(a));
function runRequest(run) {
  return [
    `$ ${[run.cmd, ...(run.args || [])].map(word).join(' ')}`,
    ...Object.entries(run.env || {}).map(([k, v]) => `env ${k}=${v}`),
    ...(run.stdin !== undefined ? labelled('stdin: ', textLines(run.stdin)) : []),
  ];
}

/** The exit code, what the command printed as it printed it, and what it wrote to stderr (shown, never compared). */
function runAnswer(obs) {
  return [
    `exit ${obs.exitCode}`,
    ...(obs.stdout ? textLines(obs.stdout) : ['(no output)']),
    ...(obs.stderr ? labelled('stderr: ', textLines(obs.stderr)) : []),
  ];
}

/** One step: what was sent (→) and what came back (←), the number of the step before the first line. */
function stepLines(n, step, entry, vars, named, names, seq) {
  const mark = `${n} `;
  const pad = ' '.repeat(mark.length);
  const lay = (arrow, lines, first) => lines.map((l, i) => `${i ? `${pad}  ` : `${first ? mark : pad}${arrow} `}${l}`);
  const obs = entry.obs;
  let sent;
  let got;
  if (step.http) {
    sent = httpRequest(shown(step.http, vars, named, seq));
    got = httpAnswer(obs, names);
  } else if (step.parallel) {
    const each = (list, lines) => list.flatMap((x, i) => labelled(`${i + 1}) `, lines(x)));
    sent = [`${step.parallel.length} requests at the same time`, ...each(shown(step.parallel, vars, named, seq), httpRequest)];
    got = ['their answers, in the order of the requests', ...each(Array.isArray(obs.responses) ? obs.responses : [], r => httpAnswer(r, names))];
  } else if (step.query) {
    sent = labelled('query: ', textLines(shown(step.query.sql, vars, named, seq)));
    got = [`${Array.isArray(obs.rows) ? obs.rows.length : 0} row(s)`, ...jsonLines(obs.rows)];
  } else {
    sent = runRequest(shown(step.run, vars, named, seq));
    got = runAnswer(obs);
  }
  return [...(typeof step.note === 'string' && step.note ? textLines(step.note).map(l => `${pad}# ${l}`) : []), ...lay('→', sent, true), ...lay('←', got, false)];
}

/** Lines as a fenced block whose fence is longer than any run of backticks inside. */
function fenced(lines) {
  const runs = lines.join('\n').match(/`+/g) || [];
  const fence = '`'.repeat(Math.max(3, ...runs.map(r => r.length + 1)));
  return [`${fence}text`, ...lines, fence];
}

/** The transcript as a page to read (Markdown, without a line break at its end): what the user was shown, request by request. */
function page(t) {
  const names = Array.isArray(t.headers) ? t.headers : L.CONTRACT_HEADERS;
  const out = [
    `# Demo ${t.version}`,
    '',
    `Kept ${t.keptAt} from \`${t.from}\` on target "${t.target}"${t.baseUrl ? ` (${t.baseUrl})` : ''}: ${t.cases.length} case(s), ${answersOf(t)} request(s), each with what the prototype answered. This is what the user was shown. None of it is an expectation: what a build must answer is derived from SPEC.md in Stage 04.`,
    '',
  ];
  if (L.isPlainObject(t.since)) out.push(`## Since ${t.since.version}`, '', ...fenced(sinceLines(t.since)), '');
  const varies = variesLines(t);
  if (varies.length) out.push('## What varies', '', 'The same requests, sent twice when this version was kept, gave another value here. A replay holds such a value to what it is (a number stays a number), and such a line of a text to nothing.', '', ...fenced(varies), '');
  for (const c of t.cases) {
    const o = t.observed[c.id];
    const named = new Map(o.gen.named);
    const seq = { list: o.gen.seq, idx: 0 };
    const lines = [];
    c.steps.forEach((step, i) => {
      if (i) lines.push('');
      lines.push(...stepLines(i + 1, step, o.steps[i], i ? o.steps[i - 1].after : {}, named, names, seq));
    });
    out.push(`## ${c.id} ${c.title}`, '', ...fenced(lines), '');
  }
  return out.join('\n').replace(/\n+$/, '');
}

/**
 * Whether the page of a version is the one its transcript gives: "ok", "missing" or "edited". The page is what a
 * person reads to recall what they were shown, so a gate takes a version only with it (`oracle.cjs demo --show`
 * writes it again from the transcript).
 */
function pageState(p, version) {
  const file = pageOf(p, version);
  if (!fs.existsSync(file)) return 'missing';
  let t;
  try { t = read(fileOf(p, version)); } catch { return 'ok'; }
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === `${page(t)}\n`.replace(/\r\n/g, '\n') ? 'ok' : 'edited';
}

module.exports = { REQUESTS_DIR, KEPT_DIR, VERSION, MODE, REPLAY_MODE, REPORT_PREFIX, keptDir, fileOf, pageOf, getAt, problem, read, versions, answersOf, looseOf, variesOf, explained, changedIn, sameBut, shown, changeLine, sinceLines, variesLines, page, pageState };
