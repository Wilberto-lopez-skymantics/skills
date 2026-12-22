'use strict';
/**
 * predictor.cjs — the workspace of a spec-only author (`sdd.cjs export --predictor`, `sdd.cjs import --predictor`).
 *
 * An interpretation diff is worth the independence of its authors. An author who can read the prototype, a
 * recording of its answers, another author's prediction or the log of the session that produced them confirms
 * those answers instead of checking the spec, and in the project's own directory each of them is one listing
 * away. So the author gets a folder of its own, outside the project, that holds:
 *   - what a builder is given to read: SPEC.md and its modules, the contracts, the Equivalence Profile;
 *   - what the requests run against: oracle.config.json, the seed data and the library adapters of
 *     specs/fixtures/ (never specs/fixtures/cases/, which holds the expectations);
 *   - how a prediction is written: the oracle standard and the case schema;
 *   - the requests, with every expectation, citation and telling title removed by this tool (predict/*.json).
 * Nothing else is copied, so nothing else has to be kept out by an instruction.
 *
 * `import` brings the prediction back as working files under specs/changes/ and keeps a receipt in
 * specs/logs/oracle/. `oracle.cjs diff-expect` finds the receipt by the content of the prediction and says, for
 * each side, whether it was written in such a folder and from which text of the spec. A prediction edited in the
 * project after the import no longer matches its receipt. `--author` keeps with the receipt who wrote it, as the
 * person who ran the import declared it: the tool cannot see a model or a session, so it repeats the words and
 * says they are a declaration (`sdd.cjs proof-facts`).
 *
 * A prediction is made once. `export` keeps the one an author wrote in the workspace, and carries over the one an
 * earlier import left in the project (the Stage 03 sample into Stage 04, the last freeze into an iteration),
 * while it still stands: the same requests, the same text behind every citation, the same environment for the
 * requests to run against (basis.cjs). The receipt keeps what the author was given of each, so that a later
 * export can tell. A prediction that no longer stands goes back to the author as a bare request, and so does one
 * of which no record says what it was read from: a folder or an import of a version of the tools that kept or
 * took in a prediction whatever had changed, a folder whose files are not the exported ones any more.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./sdd-lib.cjs');
const B = require('./basis.cjs');

const MANIFEST = 'predictor.json';
const KIND = 'predictor-workspace';
const PREDICT_DIR = 'predict';
/** The brief is written under every name an agent session loads on its own. */
const ENTRY_FILES = ['AGENTS.md', 'CLAUDE.md', '.cursorrules'];
const RECEIPT_PREFIX = 'predicted-';
/** Pipeline files a prediction is written with: the profile and its error table, the case format and its schema. */
const REFERENCES = ['references/systems-standards.md', 'canonical-errors.json', 'references/oracle-standard.md', 'schemas/oracle-cases.schema.json'];
/** The sections of the oracle standard the brief sends the author to (a test holds the standard to these names). */
const STANDARD_SECTIONS = ['Citations', 'Case anatomy', 'Steps', 'Matching', 'Templates', 'Interpretation diff (`diff-expect`)'];
/** What a case's requests run against. specs/fixtures/cases (the expectations) and specs/fixtures/ui are never copied. */
const FIXTURE_DIRS = ['specs/fixtures/seed', 'specs/fixtures/adapters'];

const exists = f => fs.existsSync(f);
const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const pathKey = f => (process.platform === 'win32' ? f.toLowerCase() : f);
const listed = (items, max = 3) => `${items.slice(0, max).join(', ')}${items.length > max ? `, … (${items.length})` : ''}`;
const owns = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** A file is written over or removed whatever its attributes: a read-only file of the project is copied with them. */
const writable = f => { try { const { mode } = fs.statSync(f); if (!(mode & 0o200)) fs.chmodSync(f, (mode & 0o777) | 0o200); } catch { /* not there, or not this user's: the write that follows says so */ } };
/**
 * Why a file cannot be written where it is to lie, with what to do about it; null when it can. Its place is taken
 * by something that is not a file, a directory above it is not one, or it is held (open elsewhere, not this
 * user's to write).
 */
function blocked(file) {
  const stat = f => { try { return fs.statSync(f); } catch { return null; } };
  const st = stat(file);
  if (st) {
    if (!st.isFile()) return 'is not a file: move it away';
    writable(file);
    try { fs.closeSync(fs.openSync(file, 'r+')); } catch (e) { return `cannot be written (${e.code || e.message}): close what holds it open, or make it writable`; }
    return null;
  }
  for (let d = path.dirname(file); ; d = path.dirname(d)) {
    const s = stat(d);
    if (s) return s.isDirectory() ? null : `cannot be written, ${d} is not a directory: move that away`;
    if (path.dirname(d) === d) return null;
  }
}
/** A short wait: a file another program has just looked at (a scanner, an indexer) is free a moment later. */
const pause = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
/**
 * Put a file of an existing workspace in its place whole: it is written beside that place and moved there, so a
 * run cut short leaves the file as it was or as it will be, and never a part of it.
 */
function replaceJson(file, data) {
  const beside = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
  L.writeJson(beside, data);
  for (let tries = 0; ; tries++) {
    try { fs.renameSync(beside, file); return; } catch (e) {
      if (tries < 20 && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { pause(50); continue; }
      fs.rmSync(beside, { force: true });
      throw e;
    }
  }
}
/** Whether `inner` is `outer` or lies under it. */
function within(outer, inner) {
  const a = pathKey(path.resolve(outer));
  const b = pathKey(path.resolve(inner));
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

/**
 * A path a manifest or a receipt may name: relative, and never a step out of its directory. The workspace is
 * written to by its author, so what its manifest names is checked before anything is read, copied or removed.
 */
const safeRel = f => typeof f === 'string' && f.length > 0 && !path.isAbsolute(f) && !/^[A-Za-z]:/.test(f) && f.split(/[\\/]/).every(s => s && s !== '.' && s !== '..');
const isCase = c => L.isPlainObject(c) && typeof c.id === 'string' && Array.isArray(c.steps) && c.steps.every(L.isPlainObject);

/** A request the command does not carry out: the caller prints the message and exits. */
class Refusal extends Error {}
const refuse = msg => { throw new Refusal(msg); };

// ========== What the author is given ==========

/** The files of the project a spec-only author reads, as { rel: path in the workspace, from: path on disk }. */
function inputs(p) {
  const out = [];
  for (const f of L.specFiles(p.root)) out.push({ rel: f, from: path.join(p.root, f) });
  for (const f of L.listFiles(p.contracts)) out.push({ rel: L.rel(p.root, f), from: f });
  if (exists(p.oracleConfig)) out.push({ rel: L.rel(p.root, p.oracleConfig), from: p.oracleConfig });
  for (const d of FIXTURE_DIRS) for (const f of L.listFiles(path.join(p.root, d))) out.push({ rel: L.rel(p.root, f), from: f });
  // The pipeline's own references travel with the tools (the example projects have no specs/.sdd of their own).
  for (const r of REFERENCES) if (exists(path.join(p.config, r))) out.push({ rel: `specs/.sdd/_config/${r}`, from: path.join(p.config, r) });
  return out;
}

const hashes = list => Object.fromEntries(list.map(i => [i.rel, L.hashFile(i.from)]));
/** A workspace as `inputs` reads a project: the same files lie in it under the same names. */
const layout = dir => ({ root: dir, contracts: path.join(dir, 'specs', 'contracts'), oracleConfig: path.join(dir, 'specs', 'fixtures', 'oracle.config.json'), config: path.join(dir, 'specs', '.sdd', '_config') });

/** The input files that are not, in the project now, what a workspace was given: changed, added or removed. */
function changedSince(p, given) {
  const now = hashes(inputs(p));
  return [...new Set([...Object.keys(given || {}), ...Object.keys(now)])].filter(f => (given || {})[f] !== now[f]).sort();
}

// ========== Requests ==========

const canon = v => (Array.isArray(v) ? v.map(canon) : L.isPlainObject(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v);
/** What identifies the requests of a case: its setup and its steps without expectations, whatever the member order. */
const fingerprint = c => crypto.createHash('sha256').update(JSON.stringify(canon({ setup: c.setup || null, steps: L.stripCase(c).steps }))).digest('hex');
const predicted = c => (c.derivedFrom || []).length > 0 && c.steps.every(s => s.expect !== undefined);
/** What an author wrote for a case: its citations and the expectation of every step. */
const predictionHash = c => crypto.createHash('sha256').update(JSON.stringify(canon({ derivedFrom: c.derivedFrom || [], expect: c.steps.map(s => (s.expect === undefined ? null : s.expect)) }))).digest('hex');

/**
 * The cases of a directory or of one file as request-only skeletons, by file name. Probes and generated profile
 * cases are left out: the first have no expectations, the second are graded against the prototype.
 */
function skeletons(p, target) {
  const abs = path.resolve(target);
  if (!exists(abs)) refuse(`--requests ${target}: no such file or directory`);
  const isDir = fs.statSync(abs).isDirectory();
  const loaded = L.loadCases({ ...p, cases: isDir ? abs : path.dirname(abs) });
  if (loaded.errors.length) refuse(`invalid case files in ${target}:\n  ${loaded.errors.join('\n  ')}`);
  const files = new Map();
  const ids = new Set();
  let skipped = 0;
  for (const c of loaded.cases) {
    const file = path.resolve(p.root, c.file);
    if (!isDir && pathKey(file) !== pathKey(abs)) continue;
    if (!L.needsPrediction(c)) { skipped++; continue; }
    if (ids.has(c.id)) refuse(`--requests ${target}: case id ${c.id} occurs twice`);
    ids.add(c.id);
    const name = isDir ? L.rel(abs, file) : path.basename(file);
    if (!files.has(name)) files.set(name, { suite: c.suite, cases: [] });
    files.get(name).cases.push(L.stripCase(c));
  }
  if (!ids.size) refuse(`--requests ${target}: no case to predict there${skipped ? ` (${skipped} probe(s) and generated profile case(s) are not predicted)` : ''}`);
  return { files, skipped };
}

// ========== The workspace ==========

function readManifest(dir) {
  const file = path.join(dir, MANIFEST);
  if (!exists(file)) refuse(`${dir} is not a predictor workspace (no ${MANIFEST}): create one with sdd.cjs export --predictor <dir> --requests <cases>`);
  let m;
  try { m = L.readJson(file); } catch (e) { refuse(`${file}: ${e.message}`); }
  const sound = L.isPlainObject(m) && m.kind === KIND && L.isPlainObject(m.inputs) && Object.keys(m.inputs).every(safeRel)
    && L.isPlainObject(m.requests) && Array.isArray(m.requests.files) && m.requests.files.every(safeRel) && L.isPlainObject(m.requests.cases)
    // an update that did not finish names, by case, what it was putting into the folder
    && (m.unfinished === undefined || (L.isPlainObject(m.unfinished) && L.isPlainObject(m.unfinished.carried) && Object.values(m.unfinished.carried).every(v => Array.isArray(v) && v.every(h => typeof h === 'string'))));
  if (!sound) refuse(`${file} is not as sdd.cjs export --predictor writes it: export a new workspace`);
  // What it names is read, written over and removed as a file.
  const other = [...Object.keys(m.inputs).map(f => path.join(dir, f)), ...m.requests.files.map(f => path.join(dir, PREDICT_DIR, f))].find(f => exists(f) && !isFile(f));
  if (other) refuse(`${other} is not a file, and ${MANIFEST} names it as one: export a new workspace`);
  return m;
}

/** Why a prediction of before this version is not kept or carried: no record says what it was read from. */
const UNREAD = {
  updated: 'the folder was brought up to date by an earlier version of the tools, which kept a prediction whatever had changed',
  taken: 'an earlier version of the tools took it into the folder on its requests alone',
  imported: 'it was imported from a folder that an earlier version of the tools had brought up to date or filled from an earlier import: no record says what it was read from',
  unfinished: 'it was taken in by an update that did not finish: name its import again with --predictions',
};

/** The cases the author has in the workspace, by id, as they stand in predict/ (predicted or not). */
function written(dir, manifest) {
  const byId = new Map();
  for (const name of manifest.requests.files) {
    const file = path.join(dir, PREDICT_DIR, name);
    if (!exists(file)) continue;
    let data;
    try { data = L.readJson(file); } catch (e) { refuse(`${file} does not parse (${e.message.split('\n')[0]}): repair or delete it, then run the command again`); }
    for (const c of (data && Array.isArray(data.cases) ? data.cases : [])) if (isCase(c)) byId.set(c.id, c);
  }
  return byId;
}

/**
 * The predictions of a directory that an earlier import wrote, by case id. Any other directory is refused: a
 * workspace takes in only what came out of one, or a recording, the frozen cases or a file edited beside the
 * prototype would hand the author the answers.
 */
function imported(p, dir) {
  const abs = path.resolve(dir);
  if (!exists(abs) || !fs.statSync(abs).isDirectory()) refuse(`--predictions ${dir}: no such directory`);
  const rel = L.rel(p.root, abs);
  const receipt = receiptOf(p, L.hashTree(abs), rel);
  if (!receipt) refuse(`--predictions ${dir}: not written by sdd.cjs import --predictor, or changed since. A workspace takes in only predictions that came out of one: a recording, the frozen cases or a file edited in the project would hand the author the answers`);
  const loaded = L.loadCases({ ...p, cases: abs });
  if (loaded.errors.length) refuse(`invalid case files in ${dir}:\n  ${loaded.errors.join('\n  ')}`);
  // What its author was given (kept by the import), whether any of those files has changed since, and who that
  // import declared as its author, with the declarations of the imports it had carried cases over from itself.
  const then = B.stored(receipt.basis);
  return {
    // named as its import named it, however the directory was typed here
    dir: typeof receipt.out === 'string' && pathKey(receipt.out) === pathKey(rel) ? receipt.out : rel,
    found: byRequests(loaded.cases),
    then,
    // An import without that record says what its author was given by the files of its folder alone, and only
    // where that folder was exported once and took nothing in.
    unread: !then && (receipt.updatedAt || receipt.carried) ? UNREAD.imported : null,
    moved: changedSince(p, receipt.inputs).length > 0,
    author: declared(receipt.author),
    through: carriedThrough(receipt.carried),
  };
}

/**
 * The earlier imports a set of predictions was carried over from, each with what that import declared of its
 * author (null: no declaration is on record) and the cases that came through it (null: the record does not say
 * which, so any of them may have). `carried`: the member of a receipt, or of a workspace's manifest.
 */
function carriedThrough(carried) {
  if (!L.isPlainObject(carried)) return [];
  // a record of before the declarations were kept names the imports, and no author for them
  const list = Array.isArray(carried.by) ? carried.by : typeof carried.from === 'string' ? carried.from.split(', ').map(from => ({ from })) : [];
  return list.filter(x => L.isPlainObject(x) && typeof x.from === 'string' && x.from)
    .map(x => ({ from: x.from, author: declared(x.author), cases: Array.isArray(x.cases) ? x.cases.filter(id => typeof id === 'string') : null }));
}

/** The same imports as who wrote the carried cases: { from, author }. */
const carriedBy = carried => carriedThrough(carried).map(({ from, author }) => ({ from, author }));

/**
 * Predictions by what they predict: a case goes to the one of its id when that one has the same requests, else to
 * any one with the same requests (the sampled request of Stage 03 filed under the id of its suite in Stage 04).
 */
function byRequests(list) {
  const byId = new Map(list.map(c => [c.id, c]));
  const byPrint = new Map();
  for (const c of list) {
    const print = fingerprint(c);
    if (!byPrint.has(print) || (predicted(c) && !predicted(byPrint.get(print)))) byPrint.set(print, c);
  }
  const same = (id, print) => { const c = byId.get(id); return c && fingerprint(c) === print ? c : byPrint.get(print) || null; };
  return { byId, same, prints: new Set(byPrint.keys()), all: list };
}

/**
 * `--predictions <dir>[,<dir>…]`: each directory once, in the order given. A path that holds a comma itself (the
 * project lies under a directory named with one) is still one directory: of the ways to read the list, the one
 * that names a directory with the most of it is taken.
 */
function predictionDirs(value) {
  if (typeof value !== 'string') return [];
  const seen = new Set();
  const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
  const parts = value.split(',');
  const dirs = [];
  for (let i = 0; i < parts.length;) {
    let j = parts.length;
    while (j > i + 1 && !isDir(parts.slice(i, j).join(',').trim())) j--;
    dirs.push(parts.slice(i, j).join(',').trim());
    i = j;
  }
  // "a, b" reaches this command as two words, and the second is not part of the list
  if (dirs.some(d => !d)) refuse(`--predictions ${value}: directories are separated by a comma and nothing else (--predictions specs/changes/interp/b,specs/changes/oracle-b)`);
  return dirs.filter(d => { const k = pathKey(path.resolve(d)); if (seen.has(k)) return false; seen.add(k); return true; });
}

function brief({ modules, hasConfig, seed, adapters, cases, files, headers, filled }) {
  const rows = [
    [`\`specs/SPEC.md\`${modules ? ` and \`specs/spec/\` (${modules} module(s))` : ''}`, 'the specification'],
    ['`specs/contracts/`', 'the machine contracts: operations, schemas, errors, lifecycles'],
    ['`specs/.sdd/_config/references/systems-standards.md`', 'the Equivalence Profile, cited as `profile HTTP-9`, `profile ERR-2`, …; `specs/.sdd/_config/canonical-errors.json` is its error table'],
    ['`specs/.sdd/_config/references/oracle-standard.md`', `how a case is written: read ${STANDARD_SECTIONS.map(s => `§${s.replace(/ \(.*$/, '')}`).join(', ')}; the rest is about tools you do not run. \`specs/.sdd/_config/schemas/oracle-cases.schema.json\` is the schema`],
  ];
  if (hasConfig) rows.push(['`specs/fixtures/oracle.config.json`', 'what every request runs against: the hooks a case names in `setup` (`defaultSetup` when it names none), the environment every build is started with (`buildEnv`), the headers the project adds to the contract (`observedHeaders`), the values declared free (`variablePaths`)']);
  if (seed) rows.push(['`specs/fixtures/seed/`', 'the data the hooks load before a case']);
  if (adapters) rows.push(['`specs/fixtures/adapters/`', 'the adapter a `run` step calls: what goes in, what comes out']);
  rows.push([`\`${PREDICT_DIR}/*.json\``, `the ${cases} request(s) to predict, in ${files} file(s)`]);
  return `# Spec-only prediction

You are the spec-only author of an interpretation diff. Your prediction is compared with another, independent reading of the same specification. Every difference is a place the specification does not decide, and finding those places is the purpose. An agreement reached by looking at anyone else's answer is worth nothing.

## What you may read

Everything in this folder, and nothing outside it.

| Path | What it is |
|---|---|
${rows.map(r => `| ${r[0]} | ${r[1]} |`).join('\n')}

Read no other directory, no parent directory, no conversation, no memory, no running system. If you have seen a build of this system, its code, a recording of its answers or another prediction of these requests, say so and stop: you cannot write this prediction.

## What you write

In \`${PREDICT_DIR}/*.json\`, for every case:

1. \`expect\` on **every** step and \`derivedFrom\` on the case. Change nothing else: not the id, the title, the setup or a request.
2. The **full response**: the status, every contractual header the response carries, the whole body. Never \`"bodyMatch": "subset"\`. Contractual headers here: ${headers.map(h => `\`${h}\``).join(', ')}. One you do not name is predicted absent.
3. A literal value wherever the files pin one. A matcher (\`$type\`, \`$regex\`, …) only where the files declare the value free: SPEC §9 Equivalence Boundary${hasConfig ? ', `variablePaths`' : ''}. A free value that is the same one an earlier step saw is that step's \`{{name}}\`; an id inside other text (a \`Location\`, an \`instance\`) is written in one of the two ways of §Matching, and no other.
4. Where the files do not decide a value: \`{"$unspecified": "<what is missing>"}\`. Never the likely answer, never a convention the files do not state. Saying so is a result, not a failure.
5. \`derivedFrom\`: the sections, invariants, contract entries and profile rules the answer follows from, in the forms of §Citations.

${filled ? `
${filled} of the ${cases} case(s) already carry a prediction, made earlier in a folder like this one. Leave those as they are, unless you are told which cases to predict again: derive those from the files as they are now, not from what the case said before.
` : ''}
When every case is predicted, say so and stop. Write no answer anywhere but in those files.
`;
}

/**
 * Create the workspace, or bring an existing one up to date: the input files as they are in the project now, and
 * the requests of `requests` (those already in the workspace when it is not given). A prediction the author has
 * written is kept while it stands: its case has the same requests, every text it cites is the text the author
 * read, and its requests run against what they ran against then (basis.cjs). `predictions` names directories of
 * earlier imports (specs/changes/…) whose predictions are carried over on the same condition, so Stage 04 does
 * not predict the sample again, and an iteration predicts its new cases and not the whole oracle. A prediction
 * that no longer stands is not handed back: its case is a bare request again.
 */
function exportWorkspace(p, { dir, requests, predictions, update }) {
  if (typeof dir !== 'string') refuse('export --predictor requires a target directory: sdd.cjs export --predictor <dir> --requests <dir|file>');
  const out = path.resolve(dir);
  if (within(p.root, out)) refuse(`${out} is inside the project: there the prototype, its recordings and the logs are one directory up. Name a directory outside it (a sibling such as ../${path.basename(p.root)}-predictor, or a temporary directory)`);
  if (within(out, p.root)) refuse(`${out} contains the project: name a directory of its own`);
  const before = update ? readManifest(out) : null;
  if (!update && exists(out) && fs.readdirSync(out).length) refuse(`${out} exists and is not empty (use --update to bring a predictor workspace up to date: the predictions in it are kept)`);
  if (!update && typeof requests !== 'string') refuse('export --predictor requires --requests <dir|file>: the cases to predict (this command removes their expectations, citations and titles)');
  if (!exists(p.spec)) refuse('no specs/SPEC.md: there is nothing to predict from');

  const prior = byRequests(before ? [...written(out, before).values()] : []);
  const marked = before && L.isPlainObject(before.requests.carried) ? before.requests.carried : {};
  // An update that did not finish leaves the manifest it began with, and in it what it was putting into each
  // case that was not written under that id in the folder: a prediction of an earlier import, or one the folder
  // held under another id. The files of the folder were not brought up to date by then, and the marks of the
  // folder are still those of before: what the run did not reach is read as it was.
  const unfinished = before && before.unfinished ? before.unfinished : null;
  const pending = unfinished ? unfinished.carried : {};
  const sources = predictionDirs(predictions).map(d => imported(p, d));
  if (predictions !== undefined && !sources.length) refuse('--predictions takes the directory of an earlier import (specs/changes/…), or several separated by commas');
  let wanted;
  let skipped = 0;
  if (typeof requests === 'string') ({ files: wanted, skipped } = skeletons(p, requests));
  else {
    // --update without --requests: the same requests, read back from the workspace. They are the author's files
    // by now, so each case is held to the requests that were exported: an altered one is not taken as the new request.
    wanted = new Map();
    const again = `name the cases again with --requests <dir|file>${unfinished ? ' (the last update of this workspace did not finish: give that command again)' : ''}`;
    const ids = new Set();
    for (const name of before.requests.files) {
      const file = path.join(out, PREDICT_DIR, name);
      if (!exists(file)) refuse(`${file} is missing: ${again}`);
      const data = L.readJson(file);
      if (!L.isPlainObject(data) || !Array.isArray(data.cases) || !data.cases.every(isCase)) refuse(`${file} is no longer a case file: ${again}`);
      for (const c of data.cases) {
        if (before.requests.cases[c.id] !== fingerprint(c) || ids.has(c.id)) refuse(`${file}: the requests of ${c.id} are not the ones that were exported: ${again}`);
        ids.add(c.id);
      }
      wanted.set(name, { suite: data.suite, cases: data.cases.map(L.stripCase) });
    }
    const lost = Object.keys(before.requests.cases).filter(id => !ids.has(id));
    if (lost.length) refuse(`${path.join(out, PREDICT_DIR)}: ${lost.join(', ')} missing: ${again}`);
  }

  // What a prediction is held to: the project as it is now, against what its author was given. The author of
  // this workspace was given the files that were exported into it, and the files that lie there are read as
  // those. That holds for a file that is still the exported one, and for one changed there (`altered`) while the
  // project still has it as it was exported: a prediction then stands only on text that is, in the folder, the
  // text of the project. Where the project has changed it too, or a file was put into the folder (`added`), what
  // was exported is on record nowhere (`lost`).
  const list = inputs(p);
  const given = hashes(list);
  const now = B.reading(B.read(p.root, p.config));
  const held = f => (isFile(path.join(out, f)) ? L.hashFile(path.join(out, f)) : undefined);
  const altered = before ? Object.keys(before.inputs).filter(f => held(f) !== before.inputs[f]).sort() : [];
  const added = before ? inputs(layout(out)).map(i => i.rel).filter(f => !(f in before.inputs)).sort() : [];
  const lost = [...altered.filter(f => given[f] !== before.inputs[f]), ...added];
  const own = before ? { then: B.reading(B.read(out, layout(out).config)), moved: Object.keys({ ...before.inputs, ...given }).some(f => (f in before.inputs ? held(f) : undefined) !== given[f]) } : null;
  /** Whether an author has written anything for the case: a citation, or the expectation of a step. */
  const begun = c => (c.derivedFrom || []).length > 0 || c.steps.some(s => s.expect !== undefined);
  /**
   * Why this folder cannot say what a prediction in it was read from; null when it can. A folder this version
   * wrote says so of all of them (`held`: at every write a prediction stayed only while it stood). An earlier
   * version kept every prediction when it brought a folder up to date, and took one in on its requests alone.
   */
  const unread = c => {
    if (lost.length) return `what its author was given is not on record: ${listed(lost)} ${lost.length > 1 ? 'are' : 'is'} not, in the folder, what was exported`;
    const h = predictionHash(c);
    // Put there by an update that did not finish, and not what the folder held under this id before it: the
    // manifest of an unfinished update still has the mark and the requests of before for an id of before.
    const asBefore = marked[c.id] === h && before.requests.cases[c.id] === fingerprint(c);
    if (!asBefore && owns(pending, c.id) && pending[c.id].includes(h)) return UNREAD.unfinished;
    if (before.held === true) return null;
    if (before.updatedAt) return UNREAD.updated;
    return marked[c.id] === h ? UNREAD.taken : null;
  };
  /** Why a prediction no longer stands; null while it does. */
  const lapsed = {
    own: c => unread(c) || B.stands(c, own.then, now, own.moved),
    carried: (s, c) => s.unread || (s.then ? B.stands(c, s.then, now, s.moved) : s.moved ? 'it was imported before the tools kept what a prediction cites, and files have changed since' : null),
  };
  // The earlier imports the carried cases of this workspace came through: what each declared of its author, and
  // which cases. A case that is predicted again in the folder came through none.
  const earlier = before ? carriedThrough({ by: before.requests.carriedBy, from: before.requests.carriedFrom }) : [];
  const through = new Map();
  const came = (id, x) => {
    const key = JSON.stringify([x.from, x.author]);
    if (!through.has(key)) through.set(key, { from: x.from, author: x.author, cases: [] });
    if (!through.get(key).cases.includes(id)) through.get(key).cases.push(id);
  };

  // A prediction goes to the case with the same requests: the author's own in this workspace first, then the one
  // an earlier import left in the project. It is taken while it stands, and never in part once it does not.
  const kept = [];
  const carriedIn = [];
  const open = [];
  const cases = {};
  const carried = {};
  const filesOut = [];
  for (const [name, f] of wanted) {
    const filled = f.cases.map(sk => {
      const print = fingerprint(sk);
      cases[sk.id] = print;
      const mine = prior.same(sk.id, print);
      const mineLapsed = mine && begun(mine) ? lapsed.own(mine) : null;
      let from = mine && mineLapsed === null ? mine : null;
      let source = null;
      let why = mineLapsed;
      if (!(from && predicted(from))) {
        for (const s of sources) {
          const ext = s.found.same(sk.id, print);
          if (!ext || !predicted(ext)) continue;
          const no = lapsed.carried(s, ext);
          if (no === null) { from = ext; source = s; break; }
          if (!why) why = no;
        }
      }
      const c = {
        id: sk.id,
        title: sk.title,
        ...(sk.phase !== undefined ? { phase: sk.phase } : {}),
        ...(from && (from.derivedFrom || []).length ? { derivedFrom: from.derivedFrom } : {}),
        ...(sk.setup ? { setup: sk.setup } : {}),
        steps: sk.steps.map((st, i) => (from && from.steps[i].expect !== undefined ? { ...st, expect: from.steps[i].expect } : st)),
      };
      if (!predicted(c)) {
        // predicted once, for other requests: under this id, here or in an earlier import
        const other = [prior, ...sources.map(s => s.found)].some(x => x.byId.has(sk.id) && fingerprint(x.byId.get(sk.id)) !== print);
        // what the author began here and still stands is said first: it is left in the case
        open.push({ id: sk.id, why: from && begun(from) ? 'not finished' : why || (mine ? 'not finished' : other ? 'its requests changed' : before || sources.length ? 'new' : '') });
      } else if (source) {
        carriedIn.push(sk.id);
        carried[sk.id] = predictionHash(c);
        came(sk.id, { from: source.dir, author: source.author });
        for (const x of source.through) if (!x.cases || x.cases.includes(from.id)) came(sk.id, x);
      } else {
        kept.push(sk.id);
        // carried in by an earlier run and left as it came: still not written here
        if (marked[from.id] === predictionHash(c)) {
          carried[sk.id] = marked[from.id];
          for (const x of earlier) if (!x.cases || x.cases.includes(from.id)) came(sk.id, x);
        }
      }
      return c;
    });
    filesOut.push({ name, data: { suite: f.suite, description: L.SKELETON_DESCRIPTION, cases: filled } });
  }
  const dropped = [...prior.byId.keys()].filter(id => !(id in cases) && !Object.values(cases).includes(fingerprint(prior.byId.get(id))));
  // Predictions of an earlier import that no case here asks for: a sampled request that was changed or left out.
  const asked = new Set(Object.values(cases));
  const unused = sources.map(s => ({ dir: s.dir, ids: s.found.all.filter(c => predicted(c) && !asked.has(fingerprint(c))).map(c => c.id) })).filter(u => u.ids.length);
  // Where the carried predictions of this workspace came from, and who wrote them as each of those imports
  // declared it: the author of this workspace wrote the others.
  const by = [...through.values()];

  // Nothing was written until here: a refusal above leaves an existing workspace as it was.
  const manifestFile = path.join(out, MANIFEST);
  const stamp = new Date().toISOString();
  const manifest = {
    tool: 'sdd',
    kind: KIND,
    toolVersion: L.TOOL_VERSION,
    exportedAt: before ? before.exportedAt : stamp,
    ...(before ? { updatedAt: stamp } : {}),
    // every prediction in the folder was written there, or was kept or taken in while it stood
    held: true,
    inputs: given,
    requests: { files: filesOut.map(f => f.name), cases, ...(Object.keys(carried).length ? { carried, carriedFrom: [...new Set(by.map(x => x.from))].join(', '), carriedBy: by } : {}) },
  };
  let cfg = null;
  if (exists(p.oracleConfig)) { try { cfg = L.readJson(p.oracleConfig); } catch { /* an unreadable configuration adds no header */ } }
  const has = prefix => list.some(i => i.rel.startsWith(prefix));
  const text = brief({
    modules: L.specFiles(p.root).length - 1,
    hasConfig: has('specs/fixtures/oracle.config.json'),
    seed: has('specs/fixtures/seed/'),
    adapters: has('specs/fixtures/adapters/'),
    cases: Object.keys(cases).length,
    files: filesOut.length,
    headers: [...new Set([...L.CONTRACT_HEADERS, ...((cfg && Array.isArray(cfg.observedHeaders) ? cfg.observedHeaders : []).map(h => String(h).toLowerCase()))])],
    filled: kept.length + carriedIn.length,
  });
  /** What the author reads: the files of the project as they are now, and the brief. */
  const toRead = () => {
    for (const i of list) {
      const dst = path.join(out, i.rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(i.from, dst);
    }
    for (const f of ENTRY_FILES) fs.writeFileSync(path.join(out, f), text);
  };
  if (!before) {
    toRead();
    for (const f of filesOut) L.writeJson(path.join(out, PREDICT_DIR, f.name), f.data);
    // a new folder is a workspace once everything else is in it
    L.writeJson(manifestFile, manifest);
  } else {
    // An existing workspace holds its author's work. It is changed only when every file of it can be written,
    // each file of that work is put in its place whole, and the order leaves the folder readable wherever a run
    // is cut short:
    //   1. the manifest says that an update has begun and what it puts into each case that was not written
    //      there under that id, and names the files and the requests of before with the new ones: no prediction
    //      of another author ever lies in the folder as one written there, or as one read from the files of the
    //      folder. The marks of before stay, and the requests of before under their ids, for what the run does
    //      not reach;
    //   2. the predictions reach their files, none that lapsed among them, while the files they were read from
    //      still lie in the folder; only then do the files no longer asked for go;
    //   3. the manifest is written as it will stand: it says of every prediction left that it stood;
    //   4. the files to read are brought up to date. One not reached yet reads as a file changed in the folder.
    const gone = Object.keys(before.inputs).filter(f => !(f in given)).map(f => path.join(out, f));
    const names = [...new Set([...before.requests.files, ...manifest.requests.files])];
    for (const f of [...list.map(i => path.join(out, i.rel)), ...gone, ...names.map(f => path.join(out, PREDICT_DIR, f)), ...ENTRY_FILES.map(f => path.join(out, f)), manifestFile]) {
      const why = blocked(f);
      if (why) refuse(`${f} ${why}. Nothing in the workspace was changed: run the command again afterwards`);
    }
    // what this run puts there, with what an unfinished run before it had put: a case may lie there as either left it
    const putting = { ...pending };
    for (const [id, h] of Object.entries(carried)) putting[id] = [...new Set([...(owns(putting, id) ? putting[id] : []), h])];
    try {
      replaceJson(manifestFile, { ...before, unfinished: { carried: putting }, requests: { ...before.requests, files: names, cases: { ...cases, ...before.requests.cases } } });
      for (const f of filesOut) replaceJson(path.join(out, PREDICT_DIR, f.name), f.data);
      for (const name of before.requests.files) if (!manifest.requests.files.includes(name)) fs.rmSync(path.join(out, PREDICT_DIR, name), { force: true });
      replaceJson(manifestFile, manifest);
      for (const f of gone) fs.rmSync(f, { force: true });
      toRead();
    } catch (e) {
      // a write the system refuses (the disk is full, a file is held) is said as that, not as a fault of the tool
      if (typeof e.code !== 'string') throw e;
      refuse(`the workspace was not brought up to date: ${e.message}. Give the command again: every prediction that stands is still in the workspace, or in the import it was to be taken from`);
    }
  }
  return {
    out,
    updated: !!before,
    unfinished: !!unfinished,
    inputs: list.map(i => i.rel),
    changed: before ? [...new Set([...Object.keys(before.inputs), ...Object.keys(given)])].filter(f => before.inputs[f] !== given[f]).sort() : [],
    altered,
    added,
    lost,
    files: filesOut.map(f => f.name),
    cases: Object.keys(cases),
    kept,
    carriedIn,
    // the earlier imports that were named, whether or not one of their predictions was taken
    carriedFrom: sources.length ? sources.map(s => s.dir).join(', ') : null,
    unused,
    open,
    dropped,
    skipped,
  };
}

// ========== Back into the project ==========

const receiptFile = (p, outRel) => path.join(p.oracleLogs, `${RECEIPT_PREFIX}${outRel.replace(/^specs\/changes\//, '').split('/').map(s => s.replace(/[^A-Za-z0-9.-]/g, '-')).join('__')}.json`);

/**
 * Copy the author's prediction into a directory under specs/changes/ and write its receipt. Refused, with every
 * reason, while the prediction is not complete or is not a prediction of the requests that were exported.
 * Returns { problems } when refused for that reason, the receipt otherwise. `author`: who wrote the prediction,
 * in the words of whoever runs the import (kept as declared, on one line).
 */
function importPrediction(p, { dir, out, author }) {
  if (typeof dir !== 'string') refuse('import --predictor requires the workspace: sdd.cjs import --predictor <dir> --out <dir under specs/changes/>');
  const ws = path.resolve(dir);
  const manifest = readManifest(ws);
  if (typeof out !== 'string') refuse('import --predictor requires --out <dir>: a directory under specs/changes/ (for example specs/changes/oracle/b)');
  const dst = path.resolve(out);
  const changes = path.join(p.specs, 'changes');
  if (!within(changes, dst) || pathKey(dst) === pathKey(path.resolve(changes))) refuse(`--out ${out}: a prediction is a working file. Name a directory under specs/changes/ (for example specs/changes/oracle/b)`);
  const outRel = L.rel(p.root, dst);

  const problems = [];
  // An update that did not finish had taken cases in before the files to read were brought up to date.
  if (manifest.unfinished) problems.push('the last update of this workspace did not finish: give that command again (sdd.cjs export --predictor <dir> --update, with the --requests and --predictions it had)');
  for (const [f, h] of Object.entries(manifest.inputs)) {
    const file = path.join(ws, f);
    if (!exists(file)) problems.push(`${f} is gone from the workspace`);
    else if (L.hashFile(file) !== h) problems.push(`${f} was changed in the workspace: a prediction is derived from the files as they were exported`);
  }
  // A file put beside the exported ones would be read as one of them.
  for (const f of inputs(layout(ws)).map(i => i.rel)) if (!(f in manifest.inputs)) problems.push(`${f} was put into the workspace and is not a file of this export: remove it`);
  const predictDir = path.join(ws, PREDICT_DIR);
  const loaded = L.loadCases({ ...p, cases: predictDir });
  const nameOf = c => L.rel(predictDir, path.resolve(p.root, c.file));
  for (const e of loaded.errors) problems.push(e);
  const expected = new Set(manifest.requests.files);
  for (const f of loaded.files.map(f => L.rel(predictDir, f))) if (!expected.has(f)) problems.push(`${PREDICT_DIR}/${f} is not a file of this export: remove it`);
  for (const f of expected) if (!exists(path.join(predictDir, f))) problems.push(`${PREDICT_DIR}/${f} is missing`);
  const seen = new Set();
  const unfinished = [];
  const marked = L.isPlainObject(manifest.requests.carried) ? manifest.requests.carried : {};
  const intact = new Set(); // carried in, and left as they came
  for (const c of loaded.cases) {
    if (!expected.has(nameOf(c))) continue;
    const want = manifest.requests.cases[c.id];
    if (!want) { problems.push(`${c.id} (${PREDICT_DIR}/${nameOf(c)}) is not a request of this export`); continue; }
    if (seen.has(c.id)) { problems.push(`${c.id} occurs twice`); continue; }
    seen.add(c.id);
    if (fingerprint(c) !== want) problems.push(`${c.id}: its requests are not the ones that were exported (the id, the setup and every request stay as given)`);
    else if (!predicted(c)) unfinished.push(c.id);
    else if (marked[c.id] === predictionHash(c)) intact.add(c.id);
  }
  // A case whose file does not pass the schema is reported by the schema error, not as missing.
  if (!loaded.errors.length) for (const id of Object.keys(manifest.requests.cases)) if (!seen.has(id)) problems.push(`${id} is missing from ${PREDICT_DIR}/`);
  if (unfinished.length) problems.push(`not predicted yet (\`expect\` on every step and \`derivedFrom\` on the case; {"$unspecified": "…"} where the files do not decide): ${unfinished.join(', ')}`);
  if (problems.length) return { problems };

  // Replace what an earlier import wrote there, and nothing else.
  const rf = receiptFile(p, outRel);
  let earlier = null;
  if (exists(rf)) { try { earlier = L.readJson(rf); } catch { earlier = null; } }
  const mine = new Set(earlier && earlier.out === outRel && Array.isArray(earlier.files) ? earlier.files.filter(safeRel) : []);
  const others = L.listFiles(dst).map(f => L.rel(dst, f)).filter(f => !mine.has(f));
  if (others.length) refuse(`--out ${out} holds ${others.length} file(s) this command did not write (${others.slice(0, 3).join(', ')}${others.length > 3 ? ', …' : ''}): name an empty directory`);
  for (const f of mine) fs.rmSync(path.join(dst, f), { force: true });
  for (const f of expected) {
    fs.mkdirSync(path.dirname(path.join(dst, f)), { recursive: true });
    fs.copyFileSync(path.join(predictDir, f), path.join(dst, f));
  }
  // The imports the carried cases came through, with the cases that still are as they came.
  const through = carriedThrough({ by: manifest.requests.carriedBy, from: manifest.requests.carriedFrom })
    .map(x => (x.cases ? { ...x, cases: x.cases.filter(id => intact.has(id)) } : x)).filter(x => !x.cases || x.cases.length);
  // Whether the files of the folder are what every prediction in it was read from: so in a folder this version
  // wrote (`held`), and in one of an earlier version that was exported once and took nothing in.
  const known = manifest.held === true || (!manifest.updatedAt && !intact.size);
  const receipt = {
    tool: 'sdd',
    kind: 'prediction',
    toolVersion: L.TOOL_VERSION,
    importedAt: new Date().toISOString(),
    exportedAt: manifest.exportedAt,
    ...(manifest.updatedAt ? { updatedAt: manifest.updatedAt } : {}),
    workspace: dir,
    out: outRel,
    files: [...expected].sort(),
    cases: seen.size,
    // predictions that an earlier import left in the project and this workspace took in as they were; `checked`:
    // each was taken in while what it cites and runs against was what its author had been given; `by`: who wrote
    // them, as the imports they came through declared it, and which of them came through each
    ...(intact.size ? { carried: {
      cases: intact.size,
      from: through.length ? [...new Set(through.map(x => x.from))].join(', ') : null,
      ...(manifest.held === true ? { checked: true } : {}),
      ...(Array.isArray(manifest.requests.carriedBy) && through.length ? { by: through.map(x => ({ from: x.from, author: x.author, ...(x.cases ? { cases: x.cases } : {}) })) } : {}),
    } } : {}),
    // who wrote it, as declared at this import: no tool can check it
    ...(declared(author) ? { author: declared(author) } : {}),
    hash: L.hashTree(dst),
    inputs: manifest.inputs,
    // What these predictions stand on, read from the files their author was given (the workspace's, which the
    // checks above found to be the exported ones): the text behind every citation, and what the requests run
    // against. A later export carries a prediction over only while the project still says the same of it. Not
    // kept where those files are not known to be what every prediction was read from.
    ...(known ? { basis: B.snapshot(B.read(ws, layout(ws).config), loaded.cases.filter(c => expected.has(nameOf(c)))) } : {}),
  };
  L.writeJson(rf, receipt);
  return { receipt, receiptFile: rf, changed: changedSince(p, manifest.inputs), unrecorded: !known };
}

/**
 * The receipt of the import that wrote exactly the files with this content hash (`L.hashTree`); null when there
 * is none. Two imports may have written the same bytes (two authors who agree to the letter): the one that wrote
 * into `out`, a directory of the project, is taken first, then the latest.
 */
function receiptOf(p, hash, out) {
  if (!hash || !exists(p.oracleLogs)) return null;
  const found = fs.readdirSync(p.oracleLogs)
    .filter(f => f.startsWith(RECEIPT_PREFIX) && f.endsWith('.json'))
    .map(f => { try { return L.readJson(path.join(p.oracleLogs, f)); } catch { return null; } })
    .filter(r => L.isPlainObject(r) && r.kind === 'prediction' && r.hash === hash)
    .sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
  return (out && found.find(r => typeof r.out === 'string' && pathKey(r.out) === pathKey(out))) || found[0] || null;
}

/**
 * Where a set of predictions came from, by its content hash: the receipt of the import that wrote exactly these
 * files, with the input files that have changed in the project since the author was given them. null when no
 * import wrote them, or when they were edited afterwards. `out`: the directory of the project they lie in, when
 * that is known (two imports may hold the same bytes, and each has its own author and its own folder).
 */
function provenance(p, hash, out) {
  const found = receiptOf(p, hash, out);
  if (!found) return null;
  return { out: found.out, workspace: found.workspace, importedAt: found.importedAt, exportedAt: found.exportedAt, cases: found.cases, carried: found.carried || null, author: declared(found.author), changed: changedSince(p, found.inputs) };
}

/**
 * The imports that two spec-only sides of one comparison both hold predictions of: one side took cases over from
 * the other's directory, or both from the same earlier import. For those cases the two sides are one reading, and
 * their agreement says nothing. `a`, `b`: what `provenance` says of each side (null: no receipt, nothing known).
 */
function sharedReading(a, b) {
  if (!a || !b) return [];
  const of = x => [x.out, ...carriedBy(x.carried).map(y => y.from)].filter(d => typeof d === 'string' && d);
  // one directory, however its letters were typed where the file system does not tell them apart
  const other = new Set(of(b).map(pathKey));
  return [...new Set(of(a).filter(d => other.has(pathKey(d))))].sort();
}

/** A declared author as one line of at most 200 characters; null when nothing was declared. */
function declared(author) {
  if (typeof author !== 'string') return null;
  const text = author.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 200) : null;
}

/** What `carriedNote` adds for a prediction that was carried over while it stood. */
const CARRIED_CHECKED = ', where what each cites and runs against had not changed';

/** "; N of M case(s) carried over from an earlier import (…)" for a prediction that did not come whole from its workspace. */
function carriedNote(from) {
  return from && from.carried ? `; ${from.carried.cases} of ${from.cases} case(s) carried over from ${String(from.carried.from).includes(', ') ? 'earlier imports' : 'an earlier import'}${from.carried.from ? ` (${from.carried.from})` : ''}${from.carried.checked === true ? CARRIED_CHECKED : ''}` : '';
}

module.exports = { MANIFEST, PREDICT_DIR, ENTRY_FILES, REFERENCES, STANDARD_SECTIONS, RECEIPT_PREFIX, Refusal, inputs, changedSince, exportWorkspace, importPrediction, provenance, carriedNote, carriedBy, sharedReading };
