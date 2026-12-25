#!/usr/bin/env node
/**
 * Tests for the workspace of a spec-only author: `sdd.cjs export --predictor`, `sdd.cjs import --predictor`, and
 * what `oracle.cjs diff-expect` says about where a prediction was written.
 * Black-box: each test runs the real CLIs with --root against a throwaway copy of the notes-service example.
 *
 *   node --test tests/*.test.cjs
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TEMPLATE = path.resolve(__dirname, '..');
const SCRIPTS = path.join(TEMPLATE, 'specs/.sdd/scripts');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(SCRIPTS, 'sdd-lib.cjs'));
const PR = require(path.join(SCRIPTS, 'predictor.cjs'));

/** A text no file of the workspace may contain: it is planted wherever an answer or the prototype lives. */
const CANARY = 'CANARY-7f3a91';

const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});

/**
 * A project before its freeze: the example's spec set, a prototype, a recording of its answers, logs, and a
 * sibling directory for predictor workspaces.
 */
function project(name = 'notes') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-pred-'));
  scratch.push(base);
  const root = path.join(base, name);
  fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  const at = rel => path.join(root, rel);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const json = rel => JSON.parse(fs.readFileSync(at(rel), 'utf8'));
  write('specs/.sdd/_config/sdd-state.json', JSON.stringify({ projectType: 'backend-service', lastCompletedStep: 2, stepName: '02_prototype' }));
  write('src/server.js', `// the prototype ${CANARY}\n`);
  write('specs/logs/02-prototype.md', `${fs.readFileSync(at('specs/logs/02-prototype.md'), 'utf8')}\n${CANARY}\n`);
  write('specs/DECISION_LOG.md', `${fs.readFileSync(at('specs/DECISION_LOG.md'), 'utf8')}\n${CANARY}\n`);
  // The recording: the frozen cases as a build answered them, each with its provenance and a telling title.
  const recorded = { suite: 'recorded', cases: [] };
  for (const f of ['create.json', 'list.json', 'publish.json', 'update.json']) {
    for (const c of json(`specs/fixtures/cases/${f}`).cases) {
      const { phase, ...rest } = c;
      recorded.cases.push({ ...rest, title: `${c.title} ${CANARY}`, derivedFrom: [...c.derivedFrom, `recorded:default@2026-12-01`], steps: c.steps.map((s, i) => (i ? s : { ...s, note: CANARY })) });
    }
  }
  write('specs/changes/oracle/recorded.json', JSON.stringify(recorded, null, 2));
  const run = (tool, ...args) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, tool), ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { base, root, at, write, json, read: rel => fs.readFileSync(at(rel), 'utf8'), sdd: (...a) => run('sdd.cjs', ...a), oracle: (...a) => run('oracle.cjs', ...a), ws: name => path.join(base, name) };
}

const filesOf = dir => L.listFiles(dir).map(f => L.rel(dir, f)).sort();
/** Every expectation and citation of the frozen cases, by case id: what an author who reads the spec well arrives at. */
function answers(p) {
  const byId = new Map();
  for (const f of ['create.json', 'list.json', 'publish.json', 'update.json']) for (const c of p.json(`specs/fixtures/cases/${f}`).cases) byId.set(c.id, c);
  return byId;
}
/** The setup and the requests of a case, without what an author or a recording adds to it. */
const requestsOf = c => JSON.stringify([c.setup || null, c.steps.map(({ expect, note, ...req }) => req)]);
/**
 * The author at work: fills every case of the workspace (or only `ids`), leaving the requests as given. A case
 * under an id of its own (a sampled request) is predicted as the frozen case with the same requests, or as the
 * one `as` names for it; `cite` adds a citation to the cases it names.
 */
function predict(p, ws, { ids = null, indent = 2, as = {}, cite = {} } = {}) {
  const byId = answers(p);
  const byRequests = new Map([...byId.values()].map(c => [requestsOf(c), c]));
  for (const f of filesOf(path.join(ws, 'predict'))) {
    const file = path.join(ws, 'predict', f);
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of d.cases) {
      if (ids && !ids.includes(c.id)) continue;
      const a = byId.get(as[c.id] || c.id) || byRequests.get(requestsOf(c));
      c.derivedFrom = [...a.derivedFrom.filter(x => !x.startsWith('recorded:')), ...(cite[c.id] || [])];
      c.steps.forEach((s, i) => { s.expect = a.steps[i].expect; });
    }
    fs.writeFileSync(file, JSON.stringify(d, null, indent));
  }
}
/** Stage 03 §5: the requests of the named frozen cases as a sample, under ids and titles of their own. → those ids. */
function sample(p, ids, change = () => {}) {
  const byId = answers(p);
  const cases = ids.map((id, i) => {
    const c = structuredClone(byId.get(id));
    change(c, i);
    return { id: `INTERP-${String(i + 1).padStart(3, '0')}`, title: `Predict: request ${i + 1}`, ...(c.setup ? { setup: c.setup } : {}), steps: c.steps.map(({ expect, note, ...req }) => req) };
  });
  p.write('specs/changes/interp/requests/sample.json', JSON.stringify({ suite: 'sample', cases }, null, 2));
  return cases.map(c => c.id);
}
/** The two authors of the sample: a workspace each, and an import that declares who wrote it. */
function sampleAuthors(p, options = {}) {
  for (const side of ['a', 'b']) {
    const ws = p.ws(`sample-${side}`);
    const e = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/interp/requests'));
    assert.equal(e.code, 0, e.out);
    predict(p, ws, options);
    const i = p.sdd('import', '--predictor', ws, '--out', p.at(`specs/changes/interp/${side}`), '--author', `model ${side.toUpperCase()}, a fresh session`);
    assert.equal(i.code, 0, i.out);
  }
}
/** Replace one text of a project file by another; the text must be there once. */
function edit(p, rel, from, to) {
  const text = p.read(rel);
  assert.equal(text.split(from).length, 2, `${rel}: "${from}" is there once`);
  p.write(rel, text.replace(from, to));
  return () => p.write(rel, text);
}
const DOMAIN = 15; // hand-written cases of the example; its generated cases and probes are never predicted
/** What the export says of the predictions it hands back to an author. */
const STANDS = /^ {2}A kept or carried prediction has the same requests, cites text that has not changed since its author read it, and runs against the same environment: the hooks of its case, the seed data, the adapters, the error table of the profile, and the buildEnv, principals and observedHeaders of oracle\.config\.json\. A change that decides a case without being cited by it \(a general rule added in another section\) is not followed here: name that case to the author as well\.$/m;
/** The cases of a workspace by id, as they stand in predict/. */
function inWorkspace(ws) {
  const byId = new Map();
  for (const f of filesOf(path.join(ws, 'predict'))) for (const c of JSON.parse(fs.readFileSync(path.join(ws, 'predict', f), 'utf8')).cases) byId.set(c.id, c);
  return byId;
}
const bare = c => c.derivedFrom === undefined && c.steps.every(s => s.expect === undefined);
/** The `to predict:` line of an export, as its entries. */
const toPredict = out => { const m = /^ {2}to predict: (.*)$/m.exec(out); return m ? m[1] : null; };
/** The imports carried cases came through, as who wrote them: without the cases each one gave. */
const who = by => by.map(({ from, author }) => ({ from, author }));

test('export --predictor: before any freeze, a folder with the spec side and the bare requests, and nothing that states an answer', () => {
  const p = project();
  assert.ok(!fs.existsSync(p.at('specs/spec.lock.json')), 'no freeze has happened');
  const cfg = p.json('specs/fixtures/oracle.config.json');
  p.write('specs/fixtures/oracle.config.json', JSON.stringify({ ...cfg, observedHeaders: ['x-total-count'] }, null, 2));
  p.write('specs/fixtures/seed/notes.sql', '-- seed\n');
  p.write('specs/spec/sharing.md', '# Sharing\n');
  const ws = p.ws('author');
  const e = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json'));
  assert.equal(e.code, 0, e.out);
  assert.match(e.out, new RegExp(`Exported the predictor workspace .*: 13 file\\(s\\) to read, ${DOMAIN} request\\(s\\) to predict in 1 file\\(s\\) under predict/`));
  assert.match(e.out, /Work only in .*author\. Read AGENTS\.md there first and do what it says\./);
  // exactly these files: nothing reaches the folder by being forgotten on a list of exclusions
  assert.deepEqual(filesOf(ws), [
    '.cursorrules', 'AGENTS.md', 'CLAUDE.md', 'predict/recorded.json', 'predictor.json',
    'specs/.sdd/_config/canonical-errors.json',
    'specs/.sdd/_config/references/oracle-standard.md',
    'specs/.sdd/_config/references/systems-standards.md',
    'specs/.sdd/_config/schemas/oracle-cases.schema.json',
    'specs/SPEC.md',
    'specs/contracts/errors.json', 'specs/contracts/manifest.json', 'specs/contracts/openapi.yaml', 'specs/contracts/schema.sql', 'specs/contracts/statecharts.json',
    'specs/fixtures/oracle.config.json', 'specs/fixtures/seed/notes.sql',
    'specs/spec/sharing.md',
  ].sort());
  // what the project holds beside them stays there
  for (const gone of ['src', 'specs/logs', 'specs/changes', 'specs/fixtures/cases', 'specs/DECISION_LOG.md', 'specs/GAPS.md', 'specs/IMPLEMENTATION_PHASES.md']) assert.ok(!fs.existsSync(path.join(ws, gone)), `${gone} is not in the workspace`);
  for (const f of filesOf(ws)) assert.ok(!fs.readFileSync(path.join(ws, f), 'utf8').includes(CANARY), `${f} carries nothing of the prototype, its recording or the logs`);
  // the requests: the recording without what it recorded
  const sk = JSON.parse(fs.readFileSync(path.join(ws, 'predict/recorded.json'), 'utf8'));
  assert.equal(sk.cases.length, DOMAIN);
  for (const c of sk.cases) {
    assert.deepEqual(Object.keys(c).filter(k => !['id', 'title', 'setup', 'steps'].includes(k)), [], `${c.id}: id, title, setup and steps only`);
    assert.match(c.title, /^Predict: /);
    for (const s of c.steps) assert.deepEqual(Object.keys(s).filter(k => ['expect', 'note'].includes(k)), [], `${c.id}: no expectation, no note`);
  }
  // the spec files are the project's, byte for byte
  for (const f of ['specs/SPEC.md', 'specs/contracts/openapi.yaml']) assert.ok(fs.readFileSync(path.join(ws, f)).equals(fs.readFileSync(p.at(f))), f);
  // the brief: one text under every entry-file name, with the headers this project holds a response to
  const brief = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  for (const f of PR.ENTRY_FILES) assert.equal(fs.readFileSync(path.join(ws, f), 'utf8'), brief, f);
  assert.match(brief, /Contractual headers here: `content-type`, `location`, `etag`, `allow`, `retry-after`, `idempotent-replay`, `x-total-count`\./);
  assert.match(brief, /`specs\/SPEC\.md` and `specs\/spec\/` \(1 module\(s\)\)/);
  assert.match(brief, /`specs\/fixtures\/seed\/`/);
  assert.doesNotMatch(brief, /adapters/, 'no adapter in this project');
  assert.match(brief, new RegExp(`the ${DOMAIN} request\\(s\\) to predict, in 1 file\\(s\\)`));
  assert.doesNotMatch(brief, /already carry a prediction/, 'nothing is predicted yet');
  // the folder does not say where the project is
  for (const f of filesOf(ws)) assert.ok(!fs.readFileSync(path.join(ws, f), 'utf8').includes(path.basename(p.base)), `${f} does not name the project's location`);
});

test('the brief sends the author to sections the oracle standard has', () => {
  const standard = fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/_config/references/oracle-standard.md'), 'utf8');
  const headings = new Set(standard.split(/\r?\n/).filter(l => /^#{2,3} /.test(l)).map(l => l.replace(/^#+ /, '').trim()));
  for (const s of PR.STANDARD_SECTIONS) assert.ok(headings.has(s), `oracle-standard.md has a section "${s}"`);
  for (const r of PR.REFERENCES) assert.ok(fs.existsSync(path.join(TEMPLATE, 'specs/.sdd/_config', r)), r);
});

test('export --predictor: refused inside the project, into a folder that holds something else, without requests, and for requests no author predicts', () => {
  const p = project();
  const req = p.at('specs/changes/oracle/recorded.json');
  let r = p.sdd('export', '--predictor', p.at('specs/changes/author'), '--requests', req);
  assert.equal(r.code, 2);
  assert.match(r.out, /is inside the project: there the prototype, its recordings and the logs are one directory up\. Name a directory outside it/);
  assert.ok(!fs.existsSync(p.at('specs/changes/author')));
  r = p.sdd('export', '--predictor', p.base, '--requests', req);
  assert.equal(r.code, 2);
  assert.match(r.out, /contains the project/);
  fs.mkdirSync(p.ws('taken'));
  fs.writeFileSync(path.join(p.ws('taken'), 'notes.txt'), 'mine\n');
  r = p.sdd('export', '--predictor', p.ws('taken'), '--requests', req);
  assert.equal(r.code, 2);
  assert.match(r.out, /exists and is not empty \(use --update to bring a predictor workspace up to date/);
  r = p.sdd('export', '--predictor', p.ws('taken'), '--update');
  assert.equal(r.code, 2);
  assert.match(r.out, /is not a predictor workspace \(no predictor\.json\)/);
  assert.deepEqual(filesOf(p.ws('taken')), ['notes.txt'], 'a refusal writes nothing');
  r = p.sdd('export', '--predictor', p.ws('author'));
  assert.equal(r.code, 2);
  assert.match(r.out, /requires --requests <dir\|file>/);
  r = p.sdd('export', '--predictor', p.ws('author'), '--requests', p.at('specs/fixtures/cases/generated-probes.json'));
  assert.equal(r.code, 2);
  assert.match(r.out, /no case to predict there \(26 probe\(s\) and generated profile case\(s\) are not predicted\)/);
  assert.ok(!fs.existsSync(p.ws('author')));
  // the directory may also follow the command, as it does for a build-B export
  r = p.sdd('export', p.ws('author'), '--predictor', '--requests', req);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(p.ws('author'), 'predictor.json')));
});

test('import --predictor: only a finished prediction of the exported requests comes back, into specs/changes and nowhere else', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases')).code, 0);
  assert.deepEqual(filesOf(path.join(ws, 'predict')), ['create.json', 'list.json', 'publish.json', 'update.json'], 'generated-profile.json and generated-probes.json hold nothing to predict');
  const out = p.at('specs/changes/oracle-b');
  // nothing predicted yet
  let r = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(r.code, 1);
  assert.match(r.out, /Not imported: 1 problem\(s\)/);
  assert.match(r.out, /✗ not predicted yet .*: NOTE-010, NOTE-011, /);
  assert.ok(!fs.existsSync(out), 'nothing is copied while the prediction is not complete');
  // part of it predicted: the rest is named
  predict(p, ws, { ids: ['NOTE-010', 'NOTE-053'] });
  r = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.out, /NOTE-010|NOTE-053/);
  assert.match(r.out, /NOTE-011/);
  predict(p, ws);
  // the author changed a request, added a case and a file of its own, and edited the spec it was given
  const file = path.join(ws, 'predict/create.json');
  const mine = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tampered = structuredClone(mine);
  tampered.cases[0].steps[0].http.body.title = 'another title';
  tampered.cases.push({ ...structuredClone(mine.cases[1]), id: 'NOTE-999' });
  fs.writeFileSync(file, JSON.stringify(tampered));
  fs.writeFileSync(path.join(ws, 'predict/extra.json'), JSON.stringify({ suite: 'extra', cases: [{ ...mine.cases[1], id: 'NOTE-998' }] }));
  fs.appendFileSync(path.join(ws, 'specs/SPEC.md'), '\nan edit\n');
  r = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(r.code, 1);
  assert.match(r.out, /✗ NOTE-010: its requests are not the ones that were exported/);
  assert.match(r.out, /✗ NOTE-999 \(predict\/create\.json\) is not a request of this export/);
  assert.match(r.out, /✗ predict\/extra\.json is not a file of this export: remove it/);
  assert.match(r.out, /✗ specs\/SPEC\.md was changed in the workspace/);
  assert.ok(!fs.existsSync(out));
  // repaired: member order and layout are the author's own, the requests are the ones given
  fs.writeFileSync(file, JSON.stringify({ cases: mine.cases.map(c => ({ steps: c.steps, derivedFrom: c.derivedFrom, title: c.title, phase: c.phase, id: c.id, ...(c.setup ? { setup: c.setup } : {}) })), suite: mine.suite }));
  fs.rmSync(path.join(ws, 'predict/extra.json'));
  fs.copyFileSync(p.at('specs/SPEC.md'), path.join(ws, 'specs/SPEC.md'));
  // a destination that is not a working directory, or that holds someone else's files, is refused
  const before = L.hashTree(p.at('specs/fixtures/cases'));
  for (const bad of [p.at('specs/fixtures/cases'), p.at('specs/changes'), p.ws('elsewhere')]) {
    r = p.sdd('import', '--predictor', ws, '--out', bad);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /a prediction is a working file\. Name a directory under specs\/changes\//);
  }
  r = p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle'));
  assert.equal(r.code, 2);
  assert.match(r.out, /holds 1 file\(s\) this command did not write \(recorded\.json\): name an empty directory/);
  assert.equal(L.hashTree(p.at('specs/fixtures/cases')), before, 'the frozen cases are untouched');
  assert.ok(fs.existsSync(p.at('specs/changes/oracle/recorded.json')));
  // imported
  r = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`Imported ${DOMAIN} prediction\\(s\\) in 4 file\\(s\\) → specs/changes/oracle-b \\(receipt: specs/logs/oracle/predicted-oracle-b\\.json\\)`));
  assert.deepEqual(filesOf(out), ['create.json', 'list.json', 'publish.json', 'update.json']);
  assert.ok(fs.readFileSync(path.join(out, 'create.json')).equals(fs.readFileSync(file)), 'the file as the author wrote it');
  const receipt = p.json('specs/logs/oracle/predicted-oracle-b.json');
  assert.equal(receipt.hash, L.hashTree(out));
  assert.equal(receipt.cases, DOMAIN);
  // a second import replaces what the first one wrote, and only that
  fs.rmSync(path.join(ws, 'predict/list.json'));
  r = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(r.code, 1);
  assert.match(r.out, /✗ predict\/list\.json is missing/);
  assert.deepEqual(filesOf(out), ['create.json', 'list.json', 'publish.json', 'update.json'], 'a refused import leaves the earlier one in place');
  // specs/changes/oracle/b and specs/changes/oracle-b keep a receipt each
  assert.equal(p.sdd('export', '--predictor', p.ws('second'), '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, p.ws('second'));
  r = p.sdd('import', '--predictor', p.ws('second'), '--out', p.at('specs/changes/oracle/b'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /receipt: specs\/logs\/oracle\/predicted-oracle__b\.json/);
  assert.equal(p.json('specs/logs/oracle/predicted-oracle-b.json').out, 'specs/changes/oracle-b');
});

test('diff-expect: says for each spec-only side whether it was written in a predictor workspace, and from which text', () => {
  const p = project();
  const ws = p.ws('author');
  const recorded = p.at('specs/changes/oracle/recorded.json');
  const out = p.at('specs/changes/oracle/b');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', recorded).code, 0);
  predict(p, ws);
  assert.equal(p.sdd('import', '--predictor', ws, '--out', out).code, 0);
  const diff = () => p.oracle('diff-expect', '--a', recorded, '--b', out, '--label', 'domain');
  let r = diff();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`${DOMAIN} case\\(s\\) compared: 0 with gaps`));
  assert.match(r.out, /^B: written in a predictor workspace \(.*author\), from the files as they are now\.$/m);
  assert.doesNotMatch(r.out, /^A: /m, 'a recording is not a prediction');
  let rep = p.json('specs/logs/oracle/expectdiff-domain.json');
  assert.deepEqual(rep.sides, { a: 'recording', b: 'prediction' });
  assert.equal(rep.predictions.a, null);
  assert.equal(rep.predictions.b.out, 'specs/changes/oracle/b');
  assert.deepEqual(rep.predictions.b.changed, []);
  // the spec moves on: the prediction is of the earlier text until the workspace is brought up to date
  const errors = p.read('specs/contracts/errors.json');
  p.write('specs/contracts/errors.json', errors.includes('\r\n') ? errors.replace(/\r\n/g, '\n') : errors.replace(/\n/g, '\r\n'));
  assert.match(diff().out, /from the files as they are now/, 'the same text with other line endings is the same text');
  p.write('specs/SPEC.md', `${p.read('specs/SPEC.md')}\nA later rule.\n`);
  r = diff();
  assert.match(r.out, /^B: written in a predictor workspace \(.*author\), from an earlier text: specs\/SPEC\.md changed since\. sdd\.cjs export --predictor .*author --update/m);
  assert.deepEqual(p.json('specs/logs/oracle/expectdiff-domain.json').predictions.b.changed, ['specs/SPEC.md']);
  r = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(r.code, 0);
  assert.match(r.out, /⚠ 1 file\(s\) changed in the project since the author was given them \(specs\/SPEC\.md\): the prediction reads the earlier text/);
  r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /files that changed since it was last written: specs\/SPEC\.md/);
  // the line was added after the last section, which no prediction cites: every one of them still stands
  assert.match(r.out, new RegExp(`predictions kept: ${DOMAIN}`));
  assert.match(r.out, /to predict: nothing new/);
  assert.match(r.out, STANDS);
  assert.ok(fs.readFileSync(path.join(ws, 'specs/SPEC.md'), 'utf8').includes('A later rule.'));
  assert.equal(p.sdd('import', '--predictor', ws, '--out', out).code, 0);
  assert.match(diff().out, /^B: written in a predictor workspace \(.*author\), from the files as they are now\.$/m);
  // the frozen cases as side A are the oracle, not a prediction
  r = p.oracle('diff-expect', '--a', p.at('specs/fixtures/cases'), '--b', out, '--label', 'final');
  assert.deepEqual(p.json('specs/logs/oracle/expectdiff-final.json').sides, { a: 'oracle', b: 'prediction' });
  // a prediction edited in the project is no longer the one that was imported
  p.write('specs/changes/oracle/b/recorded.json', p.read('specs/changes/oracle/b/recorded.json').replace('"NOTE-010"', '"NOTE-010" '));
  r = diff();
  assert.match(r.out, /^B: not imported from a predictor workspace \(sdd\.cjs export --predictor, then import --predictor\): the tool cannot tell what its author could read\.$/m);
  rep = p.json('specs/logs/oracle/expectdiff-domain.json');
  assert.equal(rep.predictions.b, null);
});

test('export --predictor --update: other requests keep the predictions whose requests did not change, and say what is left to predict', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, ws);
  const first = JSON.parse(fs.readFileSync(path.join(ws, 'predict/recorded.json'), 'utf8'));
  // Stage 04 step 7: the agreed cases are now the frozen ones, in their own files and with a phase. One gets
  // another request, one is new, one is filed under another id, one is gone; a contract changes in what no
  // prediction cites and a spec module is added.
  const create = p.json('specs/fixtures/cases/create.json');
  create.cases.find(c => c.id === 'NOTE-011').steps[0].http.body.title = 'A changed request';
  const added = structuredClone(create.cases.find(c => c.id === 'NOTE-012'));
  added.steps[0].http.body.title = 'A new request';
  create.cases.push({ ...added, id: 'NOTE-013' });
  create.cases.find(c => c.id === 'NOTE-019').id = 'NOTE-119';
  p.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2));
  const update = p.json('specs/fixtures/cases/update.json');
  update.cases = update.cases.filter(c => c.id !== 'NOTE-070');
  p.write('specs/fixtures/cases/update.json', JSON.stringify(update, null, 2));
  p.write('specs/contracts/errors.json', p.read('specs/contracts/errors.json').replace('{', '{ "note": "edited",'));
  p.write('specs/spec/sharing.md', '# Sharing\n');
  const r = p.sdd('export', '--predictor', ws, '--update', '--requests', p.at('specs/fixtures/cases'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Updated the predictor workspace .*: 12 file\(s\) to read, 15 request\(s\) to predict in 4 file\(s\) under predict\//);
  assert.match(r.out, /files that changed since it was last written: specs\/contracts\/errors\.json, specs\/spec\/sharing\.md/);
  assert.match(r.out, /predictions kept: 13; dropped, no longer asked: NOTE-070/);
  assert.equal(toPredict(r.out), 'NOTE-011 (its requests changed); NOTE-013 (new)');
  assert.match(r.out, STANDS);
  assert.deepEqual(filesOf(path.join(ws, 'predict')), ['create.json', 'list.json', 'publish.json', 'update.json'], 'the files of the new requests; predict/recorded.json is gone');
  assert.match(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'), /13 of the 15 case\(s\) already carry a prediction, made earlier in a folder like this one\. Leave those as they are, unless you are told which cases to predict again/);
  assert.ok(fs.existsSync(path.join(ws, 'specs/spec/sharing.md')));
  const now = inWorkspace(ws);
  const was = id => first.cases.find(c => c.id === id);
  assert.deepEqual(now.get('NOTE-010').steps.map(s => s.expect), was('NOTE-010').steps.map(s => s.expect), 'a kept prediction is the author\'s, value for value');
  assert.deepEqual(now.get('NOTE-010').derivedFrom, was('NOTE-010').derivedFrom);
  assert.equal(now.get('NOTE-010').phase, 2, 'with the phase the case has now');
  // the same requests under another id are the same prediction: it is neither new nor dropped
  assert.deepEqual(now.get('NOTE-119').steps.map(s => s.expect), was('NOTE-019').steps.map(s => s.expect));
  assert.deepEqual(now.get('NOTE-119').derivedFrom, was('NOTE-019').derivedFrom);
  assert.ok(!now.has('NOTE-019'));
  for (const id of ['NOTE-011', 'NOTE-013']) assert.ok(bare(now.get(id)), `${id}: to predict`);
  assert.equal(now.get('NOTE-011').steps[0].http.body.title, 'A changed request');
  // the import asks for the two that are left
  const out = p.at('specs/changes/oracle-b');
  let i = p.sdd('import', '--predictor', ws, '--out', out);
  assert.equal(i.code, 1);
  assert.match(i.out, /not predicted yet .*: NOTE-011, NOTE-013$/m);
  // a module removed from the project leaves the workspace; the requests stay when none are named
  fs.rmSync(p.at('specs/spec/sharing.md'));
  i = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(i.code, 0, i.out);
  assert.match(i.out, /11 file\(s\) to read, 15 request\(s\) to predict in 4 file\(s\)/);
  assert.match(i.out, /predictions kept: 13\n {2}to predict: NOTE-011, NOTE-013 \(each: not finished\)\n/);
  assert.ok(!fs.existsSync(path.join(ws, 'specs/spec/sharing.md')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ws, 'predictor.json'), 'utf8')).requests.files, ['create.json', 'list.json', 'publish.json', 'update.json']);
});

test('export --predictor --predictions: an iteration takes in what an earlier import left, and nothing else from the project', () => {
  const p = project();
  const first = p.ws('first');
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', first, '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, first);
  assert.equal(p.sdd('import', '--predictor', first, '--out', kept).code, 0);
  // The next iteration, on another machine: the first workspace is gone, its import is in the project.
  // One case is new, one has another request.
  const create = p.json('specs/fixtures/cases/create.json');
  create.cases.find(c => c.id === 'NOTE-011').steps[0].http.body.title = 'A changed request';
  const added = structuredClone(create.cases.find(c => c.id === 'NOTE-012'));
  added.steps[0].http.body.title = 'A new request';
  create.cases.push({ ...added, id: 'NOTE-013' });
  p.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2));
  const ws = p.ws('second');
  // the answers are never taken in: not the frozen cases, not a recording, not a prediction edited in the project
  for (const bad of [p.at('specs/fixtures/cases'), p.at('specs/changes/oracle'), `${kept},${p.at('specs/changes/oracle')}`]) {
    const r = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'), '--predictions', bad);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /not written by sdd\.cjs import --predictor, or changed since\. A workspace takes in only predictions that came out of one/);
    assert.ok(!fs.existsSync(ws));
  }
  let r = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'), '--predictions');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /--predictions takes the directory of an earlier import \(specs\/changes\/…\), or several separated by commas/);
  r = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'), '--predictions', kept);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /predictions kept: 0; carried over from specs\/changes\/oracle-b \(an earlier import\): 14\n {2}to predict: NOTE-011 \(its requests changed\); NOTE-013 \(new\)\n {2}of specs\/changes\/oracle-b, not among these requests: NOTE-011 \(a prediction goes to the case with the same setup and requests, whatever its id\)\n/);
  assert.match(r.out, STANDS);
  const now = inWorkspace(ws);
  assert.deepEqual(now.get('NOTE-010').steps.map(s => s.expect), answers(p).get('NOTE-010').steps.map(s => s.expect));
  assert.ok(bare(now.get('NOTE-011')), 'another request: the earlier prediction is not its prediction');
  // the author predicts the two that are left, and one carried case again, with another citation
  predict(p, ws, { ids: ['NOTE-011', 'NOTE-013'] });
  const publish = path.join(ws, 'predict/publish.json');
  const again = JSON.parse(fs.readFileSync(publish, 'utf8'));
  again.cases.find(c => c.id === 'NOTE-053').derivedFrom.push('SPEC §8');
  fs.writeFileSync(publish, JSON.stringify(again, null, 2));
  // bringing the workspace up to date keeps the marks: what was carried in and left as it came is still not written here
  assert.match(p.sdd('export', '--predictor', ws, '--update').out, /predictions kept: 16\n {2}to predict: nothing new/);
  r = p.sdd('import', '--predictor', ws, '--out', kept);
  assert.equal(r.code, 0, r.out);
  const left = p.json('specs/logs/oracle/predicted-oracle-b.json').carried;
  assert.deepEqual({ ...left, by: who(left.by) }, { cases: 13, from: 'specs/changes/oracle-b', checked: true, by: [{ from: 'specs/changes/oracle-b', author: null }] });
  assert.equal(left.by[0].cases.length, 13);
  assert.ok(left.by[0].cases.includes('NOTE-010') && !left.by[0].cases.includes('NOTE-053'), 'a case predicted again in the folder came through no import');
  r = p.oracle('diff-expect', '--a', p.at('specs/fixtures/cases'), '--b', kept, '--label', 'final');
  assert.match(r.out, /^B: written in a predictor workspace \(.*second\), from the files as they are now; 13 of 16 case\(s\) carried over from an earlier import \(specs\/changes\/oracle-b\), where what each cites and runs against had not changed\.$/m);
  // a prediction edited in the project is no longer what an import wrote: it is not taken in either
  p.write('specs/changes/oracle-b/list.json', `${p.read('specs/changes/oracle-b/list.json')}\n`);
  r = p.sdd('export', '--predictor', p.ws('third'), '--requests', p.at('specs/fixtures/cases'), '--predictions', kept);
  assert.equal(r.code, 2);
  assert.match(r.out, /not written by sdd\.cjs import --predictor, or changed since/);
});

test('a workspace is its author\'s: what its manifest names is checked, and an altered request is never taken as the request', () => {
  const p = project();
  const ws = p.ws('author');
  const req = p.at('specs/changes/oracle/recorded.json');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', req).code, 0);
  predict(p, ws);
  // the author alters a request: bringing the workspace up to date does not make it the request
  const file = path.join(ws, 'predict/recorded.json');
  const altered = JSON.parse(fs.readFileSync(file, 'utf8'));
  altered.cases[0].steps[0].http.body.title = 'another title';
  fs.writeFileSync(file, JSON.stringify(altered));
  let r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 2);
  assert.match(r.out, /the requests of NOTE-010 are not the ones that were exported: name the cases again with --requests <dir\|file>/);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).cases[0].steps[0].http.body.title, 'another title', 'a refusal writes nothing');
  // named again, the case is the project's request once more, and is to predict
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', req);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /predictions kept: 14\n {2}to predict: NOTE-010 \(its requests changed\)/);
  assert.notEqual(JSON.parse(fs.readFileSync(file, 'utf8')).cases[0].steps[0].http.body.title, 'another title');
  // a file of the author's that no longer parses is said, not skipped
  const sound = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, sound.slice(0, -20));
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', req);
  assert.equal(r.code, 2);
  assert.match(r.out, /recorded\.json does not parse .*: repair or delete it, then run the command again/);
  fs.writeFileSync(file, sound);
  // a manifest that names a file outside the workspace: nothing is read, copied or removed
  const manifestFile = path.join(ws, 'predictor.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const victim = p.at('specs/SPEC.md');
  const before = fs.readFileSync(victim);
  for (const bad of [
    { ...manifest, inputs: { ...manifest.inputs, '../notes/specs/SPEC.md': 'x' } },
    { ...manifest, requests: { ...manifest.requests, files: ['../../notes/specs/SPEC.md'] } },
    { ...manifest, inputs: { [victim]: 'x' } },
    { ...manifest, kind: 'something else' },
  ]) {
    fs.writeFileSync(manifestFile, JSON.stringify(bad));
    for (const cmd of [['export', '--predictor', ws, '--update'], ['import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b')]]) {
      r = p.sdd(...cmd);
      assert.equal(r.code, 2, r.out);
      assert.match(r.out, /predictor\.json is not as sdd\.cjs export --predictor writes it: export a new workspace/);
    }
  }
  assert.ok(fs.readFileSync(victim).equals(before));
  assert.ok(!fs.existsSync(p.at('specs/changes/oracle/b')));
});

test('Stage 03: two authors, a workspace each; the gate line says where both sides were written', () => {
  const p = project();
  const requests = p.at('specs/changes/interp/requests');
  // one request-only case per operation is the stage's minimum; the example's domain cases stand in for them
  const stripped = p.oracle('strip-expect', '--from', p.at('specs/fixtures/cases'), '--out', requests);
  assert.equal(stripped.code, 0, stripped.out);
  for (const side of ['a', 'b']) {
    const ws = p.ws(`author-${side}`);
    assert.equal(p.sdd('export', '--predictor', ws, '--requests', requests).code, 0);
    predict(p, ws, { indent: side === 'a' ? 2 : 1 }); // two authors do not lay a file out alike
    const i = p.sdd('import', '--predictor', ws, '--out', p.at(`specs/changes/interp/${side}`));
    assert.equal(i.code, 0, i.out);
  }
  const d = p.oracle('diff-expect', '--a', p.at('specs/changes/interp/a'), '--b', p.at('specs/changes/interp/b'), '--label', 'interp');
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /^A: written in a predictor workspace \(.*author-a\), from the files as they are now\.$/m);
  assert.match(d.out, /^B: written in a predictor workspace \(.*author-b\), from the files as they are now\.$/m);
  let t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, new RegExp(`✓ interpretation diff of the Outcome Table: ${DOMAIN} case\\(s\\), zero gaps; A was written in a predictor workspace, from the files as they are now; B was written in a predictor workspace, from the files as they are now`));
  // a prediction written in the project itself passes the gate as before, and the line says so
  fs.cpSync(p.at('specs/changes/interp/b'), p.at('specs/changes/interp/c'), { recursive: true });
  p.write('specs/changes/interp/c/create.json', `${p.read('specs/changes/interp/c/create.json')}\n`);
  assert.equal(p.oracle('diff-expect', '--a', p.at('specs/changes/interp/a'), '--b', p.at('specs/changes/interp/c'), '--label', 'interp').code, 0);
  t = p.sdd('transition', '--completed', '03').out;
  assert.match(t, /✓ interpretation diff of the Outcome Table: 15 case\(s\), zero gaps; A was written in a predictor workspace, from the files as they are now; B was not written in a predictor workspace \(sdd\.cjs export --predictor\)/);
  // a report written before the tool recorded the sides reads as it always did
  const rep = p.json('specs/logs/oracle/expectdiff-interp.json');
  delete rep.sides; delete rep.predictions;
  p.write('specs/logs/oracle/expectdiff-interp.json', JSON.stringify(rep));
  assert.match(p.sdd('transition', '--completed', '03').out, /✓ interpretation diff of the Outcome Table: 15 case\(s\), zero gaps\n/);
});

test('two sides that hold predictions of one import are one reading: diff-expect says so, and the Stage 03 gate refuses it', () => {
  const p = project();
  const requests = p.at('specs/changes/interp/requests');
  assert.equal(p.oracle('strip-expect', '--from', p.at('specs/fixtures/cases'), '--out', requests).code, 0);
  const dir = side => p.at(`specs/changes/interp/${side}`);
  let n = 0;
  /** An author of the sample in a new folder, which takes in the earlier imports named. */
  const author = (side, ...predictions) => {
    const ws = p.ws(`author-${side}-${++n}`);
    const e = p.sdd('export', '--predictor', ws, '--requests', requests, ...(predictions.length ? ['--predictions', predictions.join(',')] : []));
    assert.equal(e.code, 0, e.out);
    predict(p, ws, { indent: side === 'a' ? 2 : 1 }); // two authors do not lay a file out alike
    const i = p.sdd('import', '--predictor', ws, '--out', dir(side), '--author', `model ${side.toUpperCase()}`);
    assert.equal(i.code, 0, i.out);
  };
  const compared = () => {
    const d = p.oracle('diff-expect', '--a', dir('a'), '--b', dir('b'), '--label', 'interp');
    assert.equal(d.code, 0, d.out);
    return { diff: d.out, gate: p.sdd('transition', '--completed', '03').out, report: p.json('specs/logs/oracle/expectdiff-interp.json') };
  };
  const ONE = dirs => new RegExp(`^⚠ A and B both hold predictions of ${dirs}: one side took cases over from the other's import, or both from the same one\\. For those cases the two sides are one reading, and this will not satisfy the stage gates\\.`, 'm');
  const REFUSED = dirs => new RegExp(`✗ interpretation diff of the Outcome Table: A and B both hold predictions of ${dirs} — for those cases the two sides are one reading\\.`);
  const PASSED = /✓ interpretation diff of the Outcome Table: 15 case\(s\), zero gaps/;

  // two authors, a folder each
  author('a');
  author('b');
  let r = compared();
  assert.doesNotMatch(r.diff, /one reading/);
  assert.match(r.gate, PASSED);
  assert.equal(r.report.oneReading, undefined);
  // the folder of author a takes in what author b wrote: 15 agreements of b with b
  author('a', dir('b'));
  r = compared();
  assert.match(r.diff, ONE('specs/changes/interp/b'));
  assert.match(r.gate, REFUSED('specs/changes/interp/b'));
  assert.doesNotMatch(r.gate, PASSED);
  assert.deepEqual(r.report.oneReading, ['specs/changes/interp/b']);
  // a report of before the comparison said so is read by the receipts
  const { oneReading, ...older } = r.report;
  assert.ok(oneReading);
  p.write('specs/logs/oracle/expectdiff-interp.json', JSON.stringify(older));
  assert.match(p.sdd('transition', '--completed', '03').out, REFUSED('specs/changes/interp/b'));
  // author a predicts in a folder of its own again
  author('a');
  assert.match(compared().gate, PASSED);
  // the next round: each folder takes in its own author's import, and the two are still two readings
  author('a', dir('a'));
  author('b', dir('b'));
  r = compared();
  assert.doesNotMatch(r.diff, /one reading/);
  assert.match(r.gate, PASSED);
  assert.match(r.gate, /A was written in a predictor workspace, from the files as they are now; 15 of 15 case\(s\) carried over from an earlier import \(specs\/changes\/interp\/a\), where what each cites and runs against had not changed/);
  // both folders take in the prediction of the last freeze, which is one author's
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', p.ws('freeze'), '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, p.ws('freeze'));
  assert.equal(p.sdd('import', '--predictor', p.ws('freeze'), '--out', kept).code, 0);
  author('a');
  author('b');
  assert.match(compared().gate, PASSED);
  author('a', kept);
  author('b', kept);
  r = compared();
  assert.match(r.diff, ONE('specs/changes/oracle-b'));
  assert.match(r.gate, REFUSED('specs/changes/oracle-b'));
  // the comparison found it: the report says so also once a receipt is gone
  fs.rmSync(p.at('specs/logs/oracle/predicted-interp__a.json'));
  assert.match(p.sdd('transition', '--completed', '03').out, REFUSED('specs/changes/oracle-b'));
});

// ========== A prediction is made once: kept, or carried over, while it stands ==========

const SAMPLED = ['NOTE-010', 'NOTE-030', 'NOTE-053', 'NOTE-050']; // one request per operation: create, list, publish, update
const SAMPLE_B = [{ from: 'specs/changes/interp/b', author: 'model B, a fresh session' }];

test('Stage 04 takes in the Stage 03 sample: a sampled request is predicted once, and the receipt says who wrote it', () => {
  const p = project();
  // Stage 03 §5: the sample, two authors, zero gaps
  sample(p, SAMPLED);
  sampleAuthors(p);
  const d = p.oracle('diff-expect', '--a', p.at('specs/changes/interp/a'), '--b', p.at('specs/changes/interp/b'), '--label', 'interp');
  assert.match(d.out, /4 case\(s\) compared: 0 with gaps/);
  // the receipt keeps what the author was given: one hash per text a prediction cites, and what the requests run against
  const basis = p.json('specs/logs/oracle/predicted-interp__b.json').basis;
  assert.deepEqual(Object.keys(basis.cited), ['SPEC V2', 'SPEC V3', 'SPEC §5.1', 'SPEC §5.2', 'openapi createNote 201', 'openapi getNote 200',
    'profile ENV-6', 'profile HTTP-1', 'profile HTTP-10', 'profile HTTP-2', 'profile OCC-1', 'profile OCC-2', 'profile PAGE-1', 'profile PAGE-2', 'profile PAGE-3', 'profile PAGE-4', 'profile SER-3'].sort());
  assert.ok(Object.values(basis.cited).every(h => /^[0-9a-f]{64}$/.test(h)), 'a decision row and a recording are not a text to follow: neither is kept');
  assert.deepEqual(Object.keys(basis.environment), ['buildEnv', 'observedHeaders', 'principals', 'seed', 'adapters', 'errors', 'defaultSetup', 'hooks', 'sql']);
  assert.deepEqual([basis.environment.seed, basis.environment.defaultSetup, Object.keys(basis.environment.hooks)], [null, ['reset'], ['reset']]);

  // Stage 04 step 3: the request design was recorded; the sampled requests are among its cases, under the ids of their suites
  const recorded = p.at('specs/changes/oracle/recorded.json');
  const others = [...answers(p).keys()].filter(id => !SAMPLED.includes(id));
  const ws = p.ws('predictor');
  let r = p.sdd('export', '--predictor', ws, '--requests', recorded, '--predictions', p.at('specs/changes/interp/b'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0; carried over from specs\/changes\/interp\/b \(an earlier import\): 4$/m);
  assert.equal(toPredict(r.out), `${others.join(', ')} (each: new)`);
  assert.doesNotMatch(r.out, /not among these requests/);
  assert.match(r.out, STANDS);
  let now = inWorkspace(ws);
  for (const id of SAMPLED) {
    assert.deepEqual(now.get(id).steps.map(s => s.expect), answers(p).get(id).steps.map(s => s.expect), `${id}: the prediction of the sample, value for value`);
    assert.deepEqual(now.get(id).derivedFrom, answers(p).get(id).derivedFrom);
  }
  for (const id of others) assert.ok(bare(now.get(id)), `${id}: to predict`);
  assert.match(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'), /4 of the 15 case\(s\) already carry a prediction/);
  const manifest = JSON.parse(fs.readFileSync(path.join(ws, 'predictor.json'), 'utf8')).requests;
  assert.deepEqual(Object.keys(manifest.carried).sort(), [...SAMPLED].sort());
  assert.deepEqual([manifest.carriedFrom, who(manifest.carriedBy)], ['specs/changes/interp/b', SAMPLE_B]);
  assert.deepEqual(manifest.carriedBy[0].cases.slice().sort(), [...SAMPLED].sort(), 'each import with the cases that came through it');
  assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'predictor.json'), 'utf8')).held, true);

  // the two authors of the sample agreed to the letter: the import that is named is the one whose author is repeated
  assert.equal(p.read('specs/changes/interp/a/sample.json'), p.read('specs/changes/interp/b/sample.json'));
  assert.equal(p.sdd('export', '--predictor', p.ws('other'), '--requests', recorded, '--predictions', p.at('specs/changes/interp/a')).code, 0);
  assert.deepEqual(who(JSON.parse(fs.readFileSync(path.join(p.ws('other'), 'predictor.json'), 'utf8')).requests.carriedBy), [{ from: 'specs/changes/interp/a', author: 'model A, a fresh session' }]);

  // the author predicts what is left; the import says how many came from elsewhere, and who had written those
  predict(p, ws, { ids: others });
  r = p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b'), '--author', 'model C, a sub-agent');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^Author, as declared: "model C, a sub-agent" \(kept with the receipt; no tool can check it\)\.\n4 of them were carried over and not written in this workspace: they came through specs\/changes\/interp\/b, declared there as "model B, a fresh session"\. A declaration made here is of the others\.$/m);
  const carried = { cases: 4, from: 'specs/changes/interp/b', checked: true, by: SAMPLE_B };
  const carriedOf = receipt => { const c = p.json(receipt).carried; return { ...c, by: who(c.by) }; };
  assert.deepEqual(carriedOf('specs/logs/oracle/predicted-oracle__b.json'), carried);
  r = p.oracle('diff-expect', '--a', recorded, '--b', p.at('specs/changes/oracle/b'), '--label', 'domain');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^B: written in a predictor workspace \(.*predictor\), from the files as they are now; 4 of 15 case\(s\) carried over from an earlier import \(specs\/changes\/interp\/b\), where what each cites and runs against had not changed\.$/m);

  // step 7, on the frozen cases in their own files: nothing is predicted a third time, and the four are still the sample's
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', p.at('specs/fixtures/cases'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /predictions kept: 15\n {2}to predict: nothing new/);
  assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle-b'), '--author', 'model C, a sub-agent').code, 0);
  assert.deepEqual(carriedOf('specs/logs/oracle/predicted-oracle-b.json'), carried);
  assert.deepEqual(p.json('specs/logs/oracle/predicted-oracle-b.json').carried.by[0].cases.slice().sort(), [...SAMPLED].sort());
  now = inWorkspace(ws);
  assert.equal(now.get('NOTE-010').phase, 2);
});

test('a sample prediction is carried over only while it stands: the same requests, the same cited text, the same things to run against', () => {
  const p = project();
  sample(p, SAMPLED);
  sampleAuthors(p);
  const recorded = p.at('specs/changes/oracle/recorded.json');
  const others = [...answers(p).keys()].filter(id => !SAMPLED.includes(id));
  let n = 0;
  /** Stage 04 step 3c in a new folder → what the export said, and the cases it wrote. */
  const stage04 = () => {
    const ws = p.ws(`predictor-${++n}`);
    const r = p.sdd('export', '--predictor', ws, '--requests', recorded, '--predictions', p.at('specs/changes/interp/b'));
    assert.equal(r.code, 0, r.out);
    return { out: r.out, cases: inWorkspace(ws), carried: Number(/carried over from specs\/changes\/interp\/b \(an earlier import\): (\d+)$/m.exec(r.out)[1]) };
  };
  const config = p.read('specs/fixtures/oracle.config.json');
  const configured = change => p.write('specs/fixtures/oracle.config.json', JSON.stringify(change(JSON.parse(config)), null, 2));

  // Stage 03 went on after the sample: a section two of the predictions cite says something else
  let undo = edit(p, 'specs/SPEC.md', 'Hard delete in any state', 'Hard delete in any state but `published`');
  let r = stage04();
  assert.equal(r.carried, 2);
  assert.equal(toPredict(r.out), `${others.join(', ')} (each: new); NOTE-053, NOTE-050 (each: what it cites changed: SPEC §5.2)`);
  assert.deepEqual(SAMPLED.map(id => bare(r.cases.get(id))), [false, false, true, true], 'never in part: a prediction that does not stand is a bare request again');
  undo();

  // the file is another one, in a part none of the four cites: all are carried
  undo = edit(p, 'specs/SPEC.md', 'max 100).', 'max 50).');
  r = stage04();
  assert.equal(r.carried, 4);
  assert.equal(toPredict(r.out), `${others.join(', ')} (each: new)`);
  undo();

  // what every graded build is started with
  configured(c => ({ ...c, buildEnv: { ...c.buildEnv, SDD_TIMESTAMP_GRANULARITY_MS: '1000' } }));
  r = stage04();
  assert.equal(r.carried, 0);
  assert.equal(toPredict(r.out), `${SAMPLED.join(', ')} (each: what its requests run against changed: \`buildEnv\`); ${others.join(', ')} (each: new)`);
  // the hook every case starts from, and the data it leaves
  configured(c => ({ ...c, hooks: { reset: { ...c.hooks.reset, args: ['-c', 'true'] } } }));
  p.write('specs/fixtures/seed/notes.sql', '-- one note\n');
  r = stage04();
  assert.equal(r.carried, 0);
  assert.match(toPredict(r.out), /^NOTE-010, NOTE-030, NOTE-053, NOTE-050 \(each: what its requests run against changed: the seed data, the hook `reset`\); /);
  fs.rmSync(p.at('specs/fixtures/seed'), { recursive: true });
  // a declared degree of freedom is not part of it: the recording writes what it frees, so a prediction that says otherwise is a gap
  configured(c => ({ ...c, variablePaths: [...c.variablePaths, '$.version'], targets: { default: c.targets.default } }));
  assert.equal(stage04().carried, 4);
  p.write('specs/fixtures/oracle.config.json', config);

  // a sampled request that Stage 04 changed is another request: it is predicted, and the sample's prediction is named as left over
  const rec = p.json('specs/changes/oracle/recorded.json');
  rec.cases.find(c => c.id === 'NOTE-010').steps[0].http.body.title = 'Another title';
  p.write('specs/changes/oracle/recorded.json', JSON.stringify(rec, null, 2));
  r = stage04();
  assert.equal(r.carried, 3);
  assert.equal(toPredict(r.out), `NOTE-010, ${others.join(', ')} (each: new)`);
  assert.match(r.out, /^ {2}of specs\/changes\/interp\/b, not among these requests: INTERP-001 \(a prediction goes to the case with the same setup and requests, whatever its id\)$/m);
});

test('export --predictor --update: a prediction is kept while the text it cites and what its requests run against are what its author read', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, ws);
  const all = [...inWorkspace(ws).keys()];
  const update = () => { const r = p.sdd('export', '--predictor', ws, '--update'); assert.equal(r.code, 0, r.out); return r.out; };
  /** The update asks for exactly `ids` again, for the reason `why`; the author predicts them, and all stand. */
  const again = (ids, why) => {
    const out = update();
    assert.match(out, new RegExp(`^ {2}predictions kept: ${DOMAIN - ids.length}$`, 'm'), out);
    assert.equal(toPredict(out), ids.length === 1 ? `${ids[0]} (${why})` : `${ids.join(', ')} (each: ${why})`);
    for (const [id, c] of inWorkspace(ws)) assert.equal(bare(c), ids.includes(id), `${id}: ${ids.includes(id) ? 'a bare request again' : 'kept'}`);
    predict(p, ws, { ids });
    assert.match(update(), new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
  };
  // a section: the predictions that cite it, and no other
  edit(p, 'specs/SPEC.md', 'max 100).', 'max 50).');
  again(['NOTE-012', 'NOTE-019', 'NOTE-025', 'NOTE-037'], 'what it cites changed: SPEC §13');
  // an invariant
  edit(p, 'specs/SPEC.md', 'never creates a second note.', 'never creates a second note, whatever its body.');
  again(['NOTE-020'], 'what it cites changed: SPEC V4');
  // a schema of the contract: the operation that uses it, through the reference
  edit(p, 'specs/contracts/openapi.yaml', "body: { type: string, maxLength: 10000, default: '' }", "body: { type: string, maxLength: 5000, default: '' }");
  again(['NOTE-010'], 'what it cites changed: openapi createNote 201');
  // a rule of the profile that the project overrides from now on
  const manifest = p.json('specs/contracts/manifest.json');
  p.write('specs/contracts/manifest.json', JSON.stringify({ ...manifest, profileOverrides: [{ rule: 'OCC-3', override: 'publishNote requires If-Match', decision: 'DEC006' }] }, null, 2));
  again(['NOTE-065', 'NOTE-067'], 'what it cites changed: profile OCC-3');
  // what the requests run against: every prediction
  const cfg = p.json('specs/fixtures/oracle.config.json');
  p.write('specs/fixtures/oracle.config.json', JSON.stringify({ ...cfg, hooks: { reset: { ...cfg.hooks.reset, args: ['-c', 'true'] } } }, null, 2));
  again(all, 'what its requests run against changed: the hook `reset`');
  // a change in a part of a file that no prediction cites costs none
  edit(p, 'specs/SPEC.md', 'Out of scope (explicit): users', 'Out of scope (explicit): tags, users');
  assert.match(update(), /files that changed since it was last written: specs\/SPEC\.md\n {2}predictions kept: 15\n {2}to predict: nothing new/);
  // a citation no tool can follow: its prediction is kept while no file has changed, and asked for again once one has
  predict(p, ws, { ids: ['NOTE-070'], cite: { 'NOTE-070': ['the product owner, 3 March'] } });
  assert.match(update(), new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
  edit(p, 'specs/SPEC.md', 'tags, users', 'tags and users');
  again(['NOTE-070'], 'it cites what no tool can follow ("the product owner, 3 March"), and files have changed since');
  // a case the author has begun and not finished keeps what stands of it, and says so
  const file = path.join(ws, 'predict/recorded.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete d.cases.find(c => c.id === 'NOTE-011').steps[0].expect;
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  assert.equal(toPredict(update()), 'NOTE-011 (not finished)');
  assert.deepEqual(inWorkspace(ws).get('NOTE-011').derivedFrom, answers(p).get('NOTE-011').derivedFrom);
});

test('export --predictor --update: a file changed in the workspace itself is written again, and costs the predictions that cite what was changed', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, ws);
  const spec = path.join(ws, 'specs/SPEC.md');
  const given = fs.readFileSync(spec, 'utf8');
  // the author read another §13 than the project has: the import refuses, the update puts the file back
  fs.writeFileSync(spec, given.replace('max 100).', 'max 50).'));
  assert.match(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b')).out, /specs\/SPEC\.md was changed in the workspace: a prediction is derived from the files as they were exported/);
  let r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /files that changed since it was last written: none\n {2}⚠ changed in the workspace itself, and written again as the project has them: specs\/SPEC\.md\. A prediction was kept only where the text it cites was, in the workspace, the text of the project\.\n {2}predictions kept: 11\n/);
  assert.equal(toPredict(r.out), 'NOTE-012, NOTE-019, NOTE-025, NOTE-037 (each: what it cites changed: SPEC §13)');
  assert.equal(fs.readFileSync(spec, 'utf8'), given);
  // a change in a part no prediction cites costs none
  predict(p, ws, { ids: ['NOTE-012', 'NOTE-019', 'NOTE-025', 'NOTE-037'] });
  fs.appendFileSync(spec, '\nA note of the author.\n');
  r = p.sdd('export', '--predictor', ws, '--update');
  assert.match(r.out, /⚠ changed in the workspace itself[^\n]*\n {2}predictions kept: 15\n {2}to predict: nothing new/);
  assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b')).code, 0);
});

test('export --predictor --predictions: of several earlier imports, the first that has a standing prediction gives it', () => {
  const p = project();
  // the last freeze left its prediction in the project
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', p.ws('first'), '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, p.ws('first'));
  assert.equal(p.sdd('import', '--predictor', p.ws('first'), '--out', kept).code, 0);
  // the iteration: Stage 03 sampled two requests of its change and one the oracle already has, which its author cites otherwise
  sample(p, ['NOTE-012', 'NOTE-012', 'NOTE-010'], (c, i) => { if (i < 2) c.steps[0].http.body.title = `A new request ${i + 1}`; });
  sampleAuthors(p, { as: { 'INTERP-001': 'NOTE-012', 'INTERP-002': 'NOTE-012' }, cite: { 'INTERP-003': ['SPEC §8'] } });
  const create = p.json('specs/fixtures/cases/create.json');
  for (const [i, id] of ['NOTE-013', 'NOTE-014'].entries()) {
    const c = structuredClone(create.cases.find(x => x.id === 'NOTE-012'));
    c.steps[0].http.body.title = `A new request ${i + 1}`;
    create.cases.push({ ...c, id });
  }
  p.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2));
  const interp = p.at('specs/changes/interp/b');
  const ws = p.ws('second');
  let r = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'), '--predictions', `${kept}, ${interp}`);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0; carried over from specs\/changes\/oracle-b, specs\/changes\/interp\/b \(earlier imports\): 17\n {2}to predict: nothing new$/m);
  assert.doesNotMatch(r.out, /not among these requests/, 'the sampled request the oracle already has is asked for, whichever import gave its prediction');
  assert.deepEqual(inWorkspace(ws).get('NOTE-010').derivedFrom, answers(p).get('NOTE-010').derivedFrom, 'the first import named gives it');
  assert.deepEqual(inWorkspace(ws).get('NOTE-013').derivedFrom, answers(p).get('NOTE-012').derivedFrom);
  const by = [{ from: 'specs/changes/oracle-b', author: null }, ...SAMPLE_B];
  const manifest = JSON.parse(fs.readFileSync(path.join(ws, 'predictor.json'), 'utf8')).requests;
  assert.deepEqual([manifest.carriedFrom, who(manifest.carriedBy)], ['specs/changes/oracle-b, specs/changes/interp/b', by]);
  assert.deepEqual([manifest.carriedBy[0].cases.length, manifest.carriedBy[1].cases], [15, ['NOTE-013', 'NOTE-014']], 'each import with the cases that came through it');
  // a list typed with a space after the comma reaches the command as two words: neither half is taken for the whole
  r = p.sdd('export', '--predictor', p.ws('typed'), '--requests', p.at('specs/fixtures/cases'), '--predictions', `${kept},`, interp);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /^export --predictor: ".*" is not read: a flag takes one word \(--predictions takes its directories separated by a comma and nothing else\)$/m);
  r = p.sdd('export', '--predictor', p.ws('typed'), '--requests', p.at('specs/fixtures/cases'), '--predictions', `${kept},`);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /--predictions .*,: directories are separated by a comma and nothing else/);
  assert.ok(!fs.existsSync(p.ws('typed')));
  // on a file system that does not tell letters apart, the import is the one its receipt names, however the directory was typed
  if (process.platform === 'win32') {
    r = p.sdd('export', '--predictor', p.ws('cased'), '--requests', p.at('specs/fixtures/cases'), '--predictions', kept.replace(/oracle-b$/, 'ORACLE-B'));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /carried over from specs\/changes\/oracle-b \(an earlier import\): 15$/m);
  }
  // named the other way round, the sample gives the one it has
  r = p.sdd('export', '--predictor', p.ws('third'), '--requests', p.at('specs/fixtures/cases'), '--predictions', `${interp},${kept}`);
  assert.match(r.out, /carried over from specs\/changes\/interp\/b, specs\/changes\/oracle-b \(earlier imports\): 17$/m);
  assert.deepEqual(inWorkspace(p.ws('third')).get('NOTE-010').derivedFrom, [...answers(p).get('NOTE-010').derivedFrom, 'SPEC §8']);
  // nothing is left to predict: the import says that none of it was written here, and by whom it was
  r = p.sdd('import', '--predictor', ws, '--out', kept, '--author', 'model C, a sub-agent');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^17 of them were carried over and not written in this workspace: they came through specs\/changes\/oracle-b, with no declaration on record; specs\/changes\/interp\/b, declared there as "model B, a fresh session"\. A declaration made here is of the others\.$/m);
  const written = p.json('specs/logs/oracle/predicted-oracle-b.json').carried;
  assert.deepEqual({ ...written, by: who(written.by) }, { cases: 17, from: 'specs/changes/oracle-b, specs/changes/interp/b', checked: true, by });
  // the next export takes them from that import, and still knows whose they were
  r = p.sdd('export', '--predictor', p.ws('fourth'), '--requests', p.at('specs/fixtures/cases'), '--predictions', kept);
  assert.equal(r.code, 0, r.out);
  const fourth = JSON.parse(fs.readFileSync(path.join(p.ws('fourth'), 'predictor.json'), 'utf8')).requests.carriedBy;
  assert.deepEqual(who(fourth), [{ from: 'specs/changes/oracle-b', author: 'model C, a sub-agent' }, ...by]);
  assert.deepEqual(fourth.map(x => x.cases.length), [17, 15, 2], 'a case is said to have come through the imports it came through, and no other');
});

test('the imports carried cases came through are named with their cases: one whose cases were all predicted again is named no more', () => {
  const p = project();
  // two earlier imports by two authors, each of a few requests
  const earlier = { x: ['NOTE-010', 'NOTE-011', 'NOTE-012'], y: ['NOTE-065', 'NOTE-067'] };
  for (const [name, ids] of Object.entries(earlier)) {
    p.write(`specs/changes/${name}/requests/cases.json`, JSON.stringify({ suite: name, cases: ids.map(id => answers(p).get(id)) }, null, 2));
    const ws = p.ws(`sample-${name}`);
    assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at(`specs/changes/${name}/requests`)).code, 0);
    predict(p, ws);
    assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at(`specs/changes/${name}/b`), '--author', `model ${name.toUpperCase()}`).code, 0);
  }
  const ws = p.ws('stage4');
  let r = p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases'), '--predictions', `${p.at('specs/changes/x/b')},${p.at('specs/changes/y/b')}`);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/x\/b, specs\/changes\/y\/b \(earlier imports\): 5$/m);
  const through = () => JSON.parse(fs.readFileSync(path.join(ws, 'predictor.json'), 'utf8')).requests.carriedBy;
  assert.deepEqual(through(), [{ from: 'specs/changes/x/b', author: 'model X', cases: earlier.x }, { from: 'specs/changes/y/b', author: 'model Y', cases: earlier.y }]);
  predict(p, ws, { ids: [...answers(p).keys()].filter(id => !earlier.x.includes(id) && !earlier.y.includes(id)) });
  // The author predicts a carried case again in the folder, and the folder is imported as it is: that case is
  // written there, and no longer came through an import.
  const X = { from: 'specs/changes/x/b', author: 'model X', cases: earlier.x };
  const again = (name, ids) => {
    const copy = p.ws(name);
    fs.cpSync(ws, copy, { recursive: true });
    predict(p, copy, { ids, cite: Object.fromEntries(ids.map(id => [id, ['SPEC §8']])) });
    const i = p.sdd('import', '--predictor', copy, '--out', p.at(`specs/changes/${name}/b`), '--author', 'model Z');
    assert.equal(i.code, 0, i.out);
    return p.json(`specs/logs/oracle/predicted-${name}__b.json`).carried;
  };
  assert.deepEqual(again('one-again', ['NOTE-065']), { cases: 4, from: 'specs/changes/x/b, specs/changes/y/b', checked: true, by: [X, { from: 'specs/changes/y/b', author: 'model Y', cases: ['NOTE-067'] }] });
  assert.deepEqual(again('both-again', earlier.y), { cases: 3, from: 'specs/changes/x/b', checked: true, by: [X] }, 'an import none of whose cases is left as it came is named no more');
  // the section both cases of the second import cite changes: they are predicted again here, by the author of this folder
  edit(p, 'specs/SPEC.md', 'Hard delete in any state', 'Hard delete in any state but `published`');
  r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.equal(toPredict(r.out), 'NOTE-065, NOTE-067, NOTE-069, NOTE-053, NOTE-050, NOTE-070 (each: what it cites changed: SPEC §5.2)');
  assert.deepEqual(through(), [{ from: 'specs/changes/x/b', author: 'model X', cases: earlier.x }], 'no case is left that came through the second import');
  predict(p, ws, { ids: ['NOTE-065', 'NOTE-067', 'NOTE-069', 'NOTE-053', 'NOTE-050', 'NOTE-070'] });
  r = p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b'), '--author', 'model Z');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^3 of them were carried over and not written in this workspace: they came through specs\/changes\/x\/b, declared there as "model X"\. A declaration made here is of the others\.$/m);
  assert.deepEqual(p.json('specs/logs/oracle/predicted-oracle__b.json').carried, { cases: 3, from: 'specs/changes/x/b', checked: true, by: [{ from: 'specs/changes/x/b', author: 'model X', cases: earlier.x }] });
  // so a comparison with the second import is one of two readings, and one with the first is not
  const compared = side => p.oracle('diff-expect', '--a', p.at(`specs/changes/${side}/b`), '--b', p.at('specs/changes/oracle/b'), '--label', `with-${side}`).out;
  assert.doesNotMatch(compared('y'), /one reading/);
  assert.match(compared('x'), /^⚠ A and B both hold predictions of specs\/changes\/x\/b: /m);
});

test('export --predictor --predictions: an import of before the tools kept what a prediction cites is carried over while no file has changed', () => {
  const p = project();
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', p.ws('first'), '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, p.ws('first'));
  assert.equal(p.sdd('import', '--predictor', p.ws('first'), '--out', kept).code, 0);
  const all = [...answers(p).keys()];
  const receipt = 'specs/logs/oracle/predicted-oracle-b.json';
  const { basis, ...earlier } = p.json(receipt);
  assert.ok(basis && basis.cited && basis.environment);
  let n = 0;
  const carriedWith = written => {
    p.write(receipt, JSON.stringify(written, null, 2));
    const r = p.sdd('export', '--predictor', p.ws(`next-${++n}`), '--requests', p.at('specs/fixtures/cases'), '--predictions', kept);
    assert.equal(r.code, 0, r.out);
    return { out: r.out, carried: Number(/carried over from specs\/changes\/oracle-b \(an earlier import\): (\d+)$/m.exec(r.out)[1]) };
  };
  assert.equal(carriedWith(earlier).carried, 15, 'no file has changed: every prediction reads the text it was written from');
  // … but not where its folder had been brought up to date, or had taken predictions in itself: the files of that folder are not what each was read from
  for (const more of [{ updatedAt: earlier.importedAt }, { carried: { cases: 2, from: 'specs/changes/interp/b' } }]) {
    const c = carriedWith({ ...earlier, ...more });
    assert.equal(c.carried, 0);
    assert.equal(toPredict(c.out), `${all.join(', ')} (each: it was imported from a folder that an earlier version of the tools had brought up to date or filled from an earlier import: no record says what it was read from)`);
  }
  // one file changes, in a part no prediction cites
  fs.appendFileSync(p.at('specs/SPEC.md'), '\nA later rule.\n');
  let r = carriedWith(earlier);
  assert.equal(r.carried, 0);
  assert.equal(toPredict(r.out), `${all.join(', ')} (each: it was imported before the tools kept what a prediction cites, and files have changed since)`);
  // a record that is not one says nothing either
  assert.equal(carriedWith({ ...earlier, basis: { cited: basis.cited } }).carried, 0);
  // with the record, the same change costs nothing; without the hashes of one prediction, it costs that prediction
  assert.equal(carriedWith({ ...earlier, basis }).carried, 15);
  const { 'SPEC V4': v4, ...cited } = basis.cited;
  r = carriedWith({ ...earlier, basis: { ...basis, cited } });
  assert.equal(r.carried, 14);
  assert.equal(toPredict(r.out), 'NOTE-020 (what it cites changed: SPEC V4 (not there then))');
  assert.ok(v4);
});

test('import --predictor: the record is of the files the author read, also where the project changed before the prediction came back', () => {
  const p = project();
  const kept = p.at('specs/changes/oracle-b');
  const ws = p.ws('first');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, ws);
  // the project moves on while the author writes: its §13 is no longer the one of the folder
  edit(p, 'specs/SPEC.md', 'max 100).', 'max 50).');
  let r = p.sdd('import', '--predictor', ws, '--out', kept);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^⚠ 1 file\(s\) changed in the project since the author was given them \(specs\/SPEC\.md\)/m);
  // the next folder takes in what was read from a text that still stands, and asks for the rest
  r = p.sdd('export', '--predictor', p.ws('next'), '--requests', p.at('specs/fixtures/cases'), '--predictions', kept);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/oracle-b \(an earlier import\): 11$/m);
  assert.equal(toPredict(r.out), 'NOTE-012, NOTE-019, NOTE-025, NOTE-037 (each: what it cites changed: SPEC §13)');
});

test('a folder of before predictions were held to what they cite: what an earlier version took in or kept is asked for again, and its import keeps no record', () => {
  const p = project();
  const cases = p.at('specs/fixtures/cases');
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', p.ws('first'), '--requests', cases).code, 0);
  predict(p, p.ws('first'));
  assert.equal(p.sdd('import', '--predictor', p.ws('first'), '--out', kept, '--author', 'model A').code, 0);
  const all = [...answers(p).keys()].join(', ');
  /** The manifest of a folder as the earlier version wrote it: no word on whether its predictions were held, no declarations. */
  const asBefore = ws => {
    const file = path.join(ws, 'predictor.json');
    const { held, ...manifest } = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(held, true, 'a folder this version wrote says that every prediction in it stood when it was written');
    const { carriedBy, ...requests } = manifest.requests;
    fs.writeFileSync(file, JSON.stringify({ ...manifest, requests }, null, 2));
  };

  // 1. a folder the earlier version had filled from an import, on the requests alone
  const taken = p.ws('taken');
  assert.equal(p.sdd('export', '--predictor', taken, '--requests', cases, '--predictions', kept).code, 0);
  asBefore(taken);
  // imported as it is: the receipt names the import its cases came through and no author for it, does not say they were checked, and keeps no record of what they were read from
  let r = p.sdd('import', '--predictor', taken, '--out', p.at('specs/changes/oracle-c'), '--author', 'model B');
  assert.equal(r.code, 0, r.out);
  const receipt = p.json('specs/logs/oracle/predicted-oracle-c.json');
  assert.deepEqual([receipt.carried, receipt.basis], [{ cases: DOMAIN, from: 'specs/changes/oracle-b' }, undefined]);
  assert.match(r.out, /^15 of them were carried over and not written in this workspace: they came through specs\/changes\/oracle-b, with no declaration on record\. A declaration made here is of the others\.\nWhat these predictions were read from is not on record: [^\n]* A later export does not carry them over\.$/m);
  // so no later folder takes them from that import
  r = p.sdd('export', '--predictor', p.ws('later'), '--requests', cases, '--predictions', p.at('specs/changes/oracle-c'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/oracle-c \(an earlier import\): 0$/m);
  assert.equal(toPredict(r.out), `${all} (each: it was imported from a folder that an earlier version of the tools had brought up to date or filled from an earlier import: no record says what it was read from)`);
  // and this version, bringing the folder up to date, asks again for what was taken in
  r = p.sdd('export', '--predictor', taken, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0$/m);
  assert.equal(toPredict(r.out), `${all} (each: an earlier version of the tools took it into the folder on its requests alone)`);
  assert.ok([...inWorkspace(taken).values()].every(bare));

  // 2. a folder the earlier version had brought up to date: it kept every prediction, whatever had changed
  const updated = p.ws('updated');
  assert.equal(p.sdd('export', '--predictor', updated, '--requests', cases).code, 0);
  predict(p, updated);
  assert.equal(p.sdd('export', '--predictor', updated, '--update').code, 0);
  asBefore(updated);
  r = p.sdd('import', '--predictor', updated, '--out', p.at('specs/changes/oracle-d'));
  assert.equal(r.code, 0, r.out);
  assert.equal(p.json('specs/logs/oracle/predicted-oracle-d.json').basis, undefined);
  assert.match(r.out, /^What these predictions were read from is not on record: /m);
  r = p.sdd('export', '--predictor', updated, '--update');
  assert.match(r.out, /^ {2}predictions kept: 0$/m);
  assert.equal(toPredict(r.out), `${all} (each: the folder was brought up to date by an earlier version of the tools, which kept a prediction whatever had changed)`);
  // predicted again under this version, they are held from then on, and the import keeps its record
  predict(p, updated);
  assert.match(p.sdd('export', '--predictor', updated, '--update').out, new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
  r = p.sdd('import', '--predictor', updated, '--out', p.at('specs/changes/oracle-d'));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /not on record/);
  assert.ok(p.json('specs/logs/oracle/predicted-oracle-d.json').basis);

  // 3. a folder the earlier version exported once and never wrote again: its files are what its author read
  const once = p.ws('once');
  assert.equal(p.sdd('export', '--predictor', once, '--requests', cases).code, 0);
  predict(p, once);
  asBefore(once);
  r = p.sdd('import', '--predictor', once, '--out', p.at('specs/changes/oracle-e'));
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /not on record/);
  assert.ok(p.json('specs/logs/oracle/predicted-oracle-e.json').basis);
  assert.match(p.sdd('export', '--predictor', once, '--update').out, new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
});

test('export --predictor --update: where the folder no longer holds what was exported, and the project does not either, no prediction is kept', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, ws);
  const all = [...inWorkspace(ws).keys()].join(', ');
  // §5.2 changes in the project and the new SPEC.md is copied into the folder by hand: its predictions were read from the earlier text
  edit(p, 'specs/SPEC.md', 'Hard delete in any state', 'Hard delete in any state but `published`');
  fs.copyFileSync(p.at('specs/SPEC.md'), path.join(ws, 'specs/SPEC.md'));
  let r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}⚠ changed in the workspace itself, and written again as the project has them: specs\/SPEC\.md\.\n {2}⚠ no prediction of this workspace was kept: what its author was given is not on record\. specs\/SPEC\.md is not, in the workspace, what was exported, and the project has not kept that either\.\n {2}predictions kept: 0$/m);
  assert.equal(toPredict(r.out), `${all} (each: what its author was given is not on record: specs/SPEC.md is not, in the folder, what was exported)`);
  assert.ok([...inWorkspace(ws).values()].every(bare));
  // a file put into the folder beside the exported ones would be read as one of them: the import refuses it, and an update keeps nothing
  predict(p, ws);
  fs.mkdirSync(path.join(ws, 'specs/spec'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'specs/spec/more.md'), '### 5.2 Single note\n- another rule\n');
  r = p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ specs\/spec\/more\.md was put into the workspace and is not a file of this export: remove it/);
  r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}⚠ put into the workspace, and not exported into it: specs\/spec\/more\.md\. Remove specs\/spec\/more\.md: the project has no such file, and an import refuses the workspace with it\.\n {2}⚠ no prediction of this workspace was kept: [^\n]*\n {2}predictions kept: 0$/m);
  fs.rmSync(path.join(ws, 'specs/spec'), { recursive: true });
  predict(p, ws);
  assert.match(p.sdd('export', '--predictor', ws, '--update').out, new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
  assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b')).code, 0);
});

test('a workspace whose manifest names a directory where a file is read is refused, and nothing in it is touched', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, ws);
  const file = path.join(ws, 'predictor.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const before = filesOf(ws);
  const refused = () => {
    for (const args of [['export', '--predictor', ws, '--update'], ['import', '--predictor', ws, '--out', p.at('specs/changes/oracle/b')]]) {
      const r = p.sdd(...args);
      assert.equal(r.code, 2, r.out);
      assert.match(r.out, /is not a file, and predictor\.json names it as one: export a new workspace/);
      assert.doesNotMatch(r.out, /\n\s+at .*\.cjs:\d+/, 'a refusal, not a stack');
    }
    assert.deepEqual(filesOf(ws), before);
  };
  fs.writeFileSync(file, JSON.stringify({ ...manifest, inputs: { ...manifest.inputs, 'specs/contracts': manifest.inputs['specs/SPEC.md'] } }, null, 2));
  refused();
  fs.mkdirSync(path.join(ws, 'predict/more.json'));
  fs.writeFileSync(file, JSON.stringify({ ...manifest, requests: { ...manifest.requests, files: [...manifest.requests.files, 'more.json'] } }, null, 2));
  refused();
});

test('export --predictor --update: of two cases with the same requests, the one that was predicted gives its prediction', () => {
  const p = project();
  const ws = p.ws('author');
  const file = 'specs/changes/oracle/recorded.json';
  const rec = p.json(file);
  // one request filed twice, the copy first; the author predicts every case but the copy
  rec.cases.unshift({ ...structuredClone(rec.cases.find(c => c.id === 'NOTE-010')), id: 'NOTE-009' });
  p.write(file, JSON.stringify(rec, null, 2));
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at(file)).code, 0);
  predict(p, ws, { ids: [...answers(p).keys()] });
  assert.ok(bare(inWorkspace(ws).get('NOTE-009')));
  // the request design then files it once, under another id
  rec.cases = rec.cases.filter(c => c.id !== 'NOTE-009').map(c => (c.id === 'NOTE-010' ? { ...c, id: 'NOTE-110' } : c));
  p.write(file, JSON.stringify(rec, null, 2));
  const r = p.sdd('export', '--predictor', ws, '--update', '--requests', p.at(file));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
  assert.deepEqual(inWorkspace(ws).get('NOTE-110').derivedFrom, answers(p).get('NOTE-010').derivedFrom);
});

test('export --predictor --update --predictions: a case the author began takes the standing prediction of an earlier import, and is unfinished where that one no longer stands', () => {
  const p = project();
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', p.ws('first'), '--requests', p.at('specs/fixtures/cases')).code, 0);
  predict(p, p.ws('first'));
  assert.equal(p.sdd('import', '--predictor', p.ws('first'), '--out', kept).code, 0);
  // another author starts from the bare requests and begins two cases: a citation each, no answer yet
  const ws = p.ws('second');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/fixtures/cases')).code, 0);
  const file = path.join(ws, 'predict/create.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const id of ['NOTE-010', 'NOTE-012']) d.cases.find(c => c.id === id).derivedFrom = ['SPEC §5.1'];
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  // §13 changes: of the earlier import, the predictions that cite it no longer stand
  edit(p, 'specs/SPEC.md', 'max 100).', 'max 50).');
  const r = p.sdd('export', '--predictor', ws, '--update', '--predictions', kept);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0; carried over from specs\/changes\/oracle-b \(an earlier import\): 11$/m);
  assert.equal(toPredict(r.out), 'NOTE-012 (not finished); NOTE-019, NOTE-025, NOTE-037 (each: what it cites changed: SPEC §13)');
  const cases = inWorkspace(ws);
  assert.deepEqual(cases.get('NOTE-010').derivedFrom, answers(p).get('NOTE-010').derivedFrom, 'the finished prediction of the earlier import, in place of what was begun');
  assert.ok(cases.get('NOTE-010').steps.every(s => s.expect !== undefined));
  assert.deepEqual(cases.get('NOTE-012').derivedFrom, ['SPEC §5.1'], 'what the author began is left in the case');
  assert.ok(bare(cases.get('NOTE-019')));
});

test('export --predictor --update: what the author began is left while it stands, and is never handed back in part once it does not', () => {
  const p = project();
  const ws = p.ws('author');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
  predict(p, ws);
  // one case is left unfinished: its citations stand, the answer of its last step is missing
  const file = path.join(ws, 'predict/recorded.json');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const begun = d.cases.find(c => c.id === 'NOTE-065');
  delete begun.steps[begun.steps.length - 1].expect;
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  let r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.equal(toPredict(r.out), 'NOTE-065 (not finished)');
  assert.deepEqual(inWorkspace(ws).get('NOTE-065').derivedFrom, answers(p).get('NOTE-065').derivedFrom);
  // §5.2, which it cites, changes: what was begun was read from the earlier text
  edit(p, 'specs/SPEC.md', 'Hard delete in any state', 'Hard delete in any state but `published`');
  r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(toPredict(r.out), /^NOTE-065, .* \(each: what it cites changed: SPEC §5\.2\)$/);
  assert.ok(bare(inWorkspace(ws).get('NOTE-065')), 'neither its citations nor the answers it had');
});

test('a prediction is of its setup as much as of its requests: the same requests after other hooks are another case', () => {
  const p = project();
  sample(p, ['NOTE-010']);
  sampleAuthors(p);
  // the request design then sends the sampled request without the hooks every case runs by default
  sample(p, ['NOTE-010'], c => { c.setup = []; });
  const r = p.sdd('export', '--predictor', p.ws('next'), '--requests', p.at('specs/changes/interp/requests'), '--predictions', p.at('specs/changes/interp/b'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/interp\/b \(an earlier import\): 0$/m);
  assert.equal(toPredict(r.out), 'INTERP-001 (its requests changed)');
  assert.ok(bare(inWorkspace(p.ws('next')).get('INTERP-001')));
});

test('two imports that hold the same bytes are told apart by where they lie', () => {
  const p = project();
  const cases = p.at('specs/fixtures/cases');
  const author = side => {
    const ws = p.ws(`author-${side}`);
    assert.equal(p.sdd('export', '--predictor', ws, '--requests', cases).code, 0);
    predict(p, ws);
    assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at(`specs/changes/same/${side}`), '--author', `model ${side.toUpperCase()}`).code, 0);
  };
  // two authors who agree to the letter; the second was given a later text (a line after the last section, which costs no prediction)
  author('a');
  p.write('specs/SPEC.md', `${p.read('specs/SPEC.md')}\nA later rule.\n`);
  author('b');
  assert.equal(L.hashTree(p.at('specs/changes/same/a')), L.hashTree(p.at('specs/changes/same/b')));
  const compared = (dir, label) => {
    const r = p.oracle('diff-expect', '--a', cases, '--b', p.at(dir), '--label', label);
    assert.equal(r.code, 0, r.out);
    const from = p.json(`specs/logs/oracle/expectdiff-${label}.json`).predictions.b;
    return { out: r.out, from: [from.out, from.author, from.changed] };
  };
  let c = compared('specs/changes/same/a', 'first');
  assert.match(c.out, /^B: written in a predictor workspace \(.*author-a\), from an earlier text: specs\/SPEC\.md changed since\./m);
  assert.deepEqual(c.from, ['specs/changes/same/a', 'model A', ['specs/SPEC.md']]);
  c = compared('specs/changes/same/b', 'second');
  assert.match(c.out, /^B: written in a predictor workspace \(.*author-b\), from the files as they are now\.$/m);
  assert.deepEqual(c.from, ['specs/changes/same/b', 'model B', []]);
  // files that no import wrote where they lie are, for the tools, the latest import of those bytes
  fs.cpSync(p.at('specs/changes/same/a'), p.at('specs/changes/copy'), { recursive: true });
  assert.deepEqual(compared('specs/changes/copy', 'third').from, ['specs/changes/same/b', 'model B', []]);
  // a gate reads the receipt of the side that was compared, not the latest of those bytes
  const ws = p.ws('author-c');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', cases).code, 0);
  predict(p, ws, { indent: 1 });
  assert.equal(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/interp/c')).code, 0);
  assert.equal(p.oracle('diff-expect', '--a', p.at('specs/changes/same/a'), '--b', p.at('specs/changes/interp/c'), '--label', 'interp').code, 0);
  assert.match(p.sdd('transition', '--completed', '03').out, /✓ interpretation diff of the Outcome Table: 15 case\(s\), zero gaps; A was written in a predictor workspace, from an earlier text \(1 file\(s\) changed since\); B was written in a predictor workspace, from the files as they are now/);
  // The gate also asks whether both sides hold predictions of one import. A folder that took in the later import
  // of those bytes is compared with the earlier one: two authors, two readings.
  const taking = p.ws('author-d');
  assert.equal(p.sdd('export', '--predictor', taking, '--requests', cases, '--predictions', p.at('specs/changes/same/b')).code, 0);
  predict(p, taking, { indent: 1 });
  assert.equal(p.sdd('import', '--predictor', taking, '--out', p.at('specs/changes/interp/d')).code, 0);
  assert.equal(p.oracle('diff-expect', '--a', p.at('specs/changes/same/a'), '--b', p.at('specs/changes/interp/d'), '--label', 'interp').code, 0);
  assert.match(p.sdd('transition', '--completed', '03').out, /✓ interpretation diff of the Outcome Table: 15 case\(s\), zero gaps; A was written in a predictor workspace, from an earlier text \(1 file\(s\) changed since\); B was written in a predictor workspace, from the files as they are now; 15 of 15 case\(s\) carried over from an earlier import \(specs\/changes\/same\/b\)/);
  // and a folder that takes one of them in names the import it was given
  assert.equal(p.sdd('export', '--predictor', p.ws('next'), '--requests', cases, '--predictions', p.at('specs/changes/same/a')).code, 0);
  assert.deepEqual(who(JSON.parse(fs.readFileSync(path.join(p.ws('next'), 'predictor.json'), 'utf8')).requests.carriedBy), [{ from: 'specs/changes/same/a', author: 'model A' }]);
});

test('export --predictor --predictions: a project whose path holds a comma names its directories as any other', () => {
  const p = project('notes, the service');
  sample(p, ['NOTE-010', 'NOTE-030']);
  sampleAuthors(p);
  const cases = p.at('specs/fixtures/cases');
  const [a, b] = ['a', 'b'].map(side => p.at(`specs/changes/interp/${side}`));
  let r = p.sdd('export', '--predictor', p.ws('one'), '--requests', cases, '--predictions', b);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/interp\/b \(an earlier import\): 2$/m);
  r = p.sdd('export', '--predictor', p.ws('two'), '--requests', cases, '--predictions', `${b},${a}`);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/interp\/b, specs\/changes\/interp\/a \(earlier imports\): 2$/m);
  // a directory named twice is one import
  r = p.sdd('export', '--predictor', p.ws('twice'), '--requests', cases, '--predictions', `${b},${b}${path.sep}`);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /carried over from specs\/changes\/interp\/b \(an earlier import\): 2$/m);
  // one that is not there is refused as before
  r = p.sdd('export', '--predictor', p.ws('three'), '--requests', cases, '--predictions', `${b},${p.at('specs/changes/nowhere')}`);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /--predictions .*: no such directory/);
  assert.ok(!fs.existsSync(p.ws('three')));
});

/**
 * `run` with a file the system does not let it put in place. The tool is called in this process: once it has
 * checked that every file can be written, no command makes a write fail from outside.
 */
function cutAt(file, run) {
  const target = path.resolve(file);
  const real = { renameSync: fs.renameSync, copyFileSync: fs.copyFileSync };
  const held = () => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); };
  fs.renameSync = (from, to) => (path.resolve(String(to)) === target ? held() : real.renameSync(from, to));
  fs.copyFileSync = (src, dst, ...rest) => (path.resolve(String(dst)) === target ? held() : real.copyFileSync(src, dst, ...rest));
  try {
    assert.throws(run, e => e instanceof PR.Refusal && /^the workspace was not brought up to date: EBUSY: resource busy or locked\. Give the command again/.test(e.message));
  } finally { Object.assign(fs, real); }
}

test('export --predictor --update: a run cut short leaves a folder the next run reads as it is, with no prediction in it that the run had found not to stand', () => {
  const p = project();
  const cases = p.at('specs/fixtures/cases');
  const kept = p.at('specs/changes/oracle-b');
  assert.equal(p.sdd('export', '--predictor', p.ws('first'), '--requests', cases).code, 0);
  predict(p, p.ws('first'));
  assert.equal(p.sdd('import', '--predictor', p.ws('first'), '--out', kept, '--author', 'model A').code, 0);
  // a folder that took two cases in from that import, filed in one file
  p.write('specs/changes/few/cases.json', JSON.stringify({ suite: 'few', cases: ['NOTE-011', 'NOTE-012'].map(id => answers(p).get(id)) }, null, 2));
  const ws = p.ws('second');
  assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/few'), '--predictions', kept).code, 0);
  const inFolder = rel => fs.readFileSync(path.join(ws, rel), 'utf8');
  const read = inFolder('specs/SPEC.md');
  const all = [...answers(p).keys()];
  // the project moves on: §13 says something else, which NOTE-012 cites (as three more cases do) and NOTE-011 does not
  const section13 = ['NOTE-012', 'NOTE-019', 'NOTE-025', 'NOTE-037'];
  edit(p, 'specs/SPEC.md', 'max 100).', 'max 50).');
  const predictedIn = () => [...inWorkspace(ws)].filter(([, c]) => !bare(c)).map(([id]) => id).sort();
  // 1. Every case, filed by suite, with what the import left: the run ends at the first file of predictions.
  const everyCase = () => PR.exportWorkspace(L.projectPaths(p.root), { dir: ws, requests: cases, predictions: kept, update: true });
  cutAt(path.join(ws, 'predict', 'create.json'), everyCase);
  assert.deepEqual(filesOf(path.join(ws, 'predict')), ['cases.json'], 'no file of predictions was reached, and no part of one is left');
  assert.deepEqual(predictedIn(), ['NOTE-011', 'NOTE-012'], 'NOTE-012 still lies in the folder as it was predicted from the earlier text');
  assert.equal(inFolder('specs/SPEC.md'), read, 'and so does the text it was predicted from: the next run can tell');
  // 2. The same again, and the run ends at the last file of predictions.
  cutAt(path.join(ws, 'predict', 'update.json'), everyCase);
  const taken = ['NOTE-010', 'NOTE-020', 'NOTE-030', 'NOTE-053', 'NOTE-065', 'NOTE-067', 'NOTE-069'];
  assert.deepEqual(predictedIn(), ['NOTE-011', ...taken].sort(), 'what stood reached its file; NOTE-012 went back to a bare request');
  assert.deepEqual(filesOf(path.join(ws, 'predict')), ['cases.json', 'create.json', 'list.json', 'publish.json']);
  assert.equal(inFolder('specs/SPEC.md'), read);
  // Once more, without the import, ended at the first file: what the run before had taken in is still known as that.
  cutAt(path.join(ws, 'predict', 'create.json'), () => PR.exportWorkspace(L.projectPaths(p.root), { dir: ws, requests: cases, update: true }));
  assert.deepEqual(predictedIn(), ['NOTE-011', ...taken].sort());
  // the folder says that its update did not finish: the requests are asked for again, and an import is refused
  let r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /: name the cases again with --requests <dir\|file> \(the last update of this workspace did not finish: give that command again\)$/m);
  r = p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle-c'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /the last update of this workspace did not finish: give that command again/);
  // Without the import, what the unfinished run had taken in is not kept: the files of the folder are not what it
  // was read from. NOTE-011 came in with a run that finished, and stays.
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', cases);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}⚠ the last update of this workspace did not finish\./m);
  assert.match(r.out, /^ {2}predictions kept: 1$/m);
  assert.equal(toPredict(r.out), 'NOTE-010, NOTE-020, NOTE-030, NOTE-065, NOTE-067, NOTE-069, NOTE-053 (each: it was taken in by an update that did not finish: name its import again with --predictions); '
    + `${section13.join(', ')} (each: not finished); NOTE-050, NOTE-059, NOTE-070 (each: new)`);
  assert.deepEqual(predictedIn(), ['NOTE-011']);
  assert.deepEqual(filesOf(path.join(ws, 'predict')), ['create.json', 'list.json', 'publish.json', 'update.json'], 'the file of the earlier requests is gone');
  assert.equal(inFolder('specs/SPEC.md'), p.read('specs/SPEC.md'));
  // with the import named again, each is taken from it while it stands there
  r = p.sdd('export', '--predictor', ws, '--update', '--predictions', kept);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /did not finish/);
  assert.match(r.out, /^ {2}predictions kept: 1; carried over from specs\/changes\/oracle-b \(an earlier import\): 10$/m);
  assert.equal(toPredict(r.out), `${section13.join(', ')} (each: what it cites changed: SPEC §13)`);
  const carried = all.filter(id => !section13.includes(id)).sort();
  let manifest = JSON.parse(inFolder('predictor.json'));
  assert.equal(manifest.unfinished, undefined);
  assert.deepEqual(Object.keys(manifest.requests.carried).sort(), carried);
  assert.deepEqual(who(manifest.requests.carriedBy), [{ from: 'specs/changes/oracle-b', author: 'model A' }]);
  assert.deepEqual(manifest.requests.carriedBy[0].cases.slice().sort(), carried, 'each case once');
  // 3. The author predicts the rest, the project moves on once more (V4, which NOTE-020 cites), and the run ends
  //    at the first file to read: every prediction is settled by then, and the folder still has the earlier text.
  predict(p, ws, { ids: section13 });
  edit(p, 'specs/SPEC.md', 'never creates a second note.', 'never creates a second note, whatever its body.');
  cutAt(path.join(ws, 'specs', 'SPEC.md'), () => PR.exportWorkspace(L.projectPaths(p.root), { dir: ws, update: true }));
  assert.ok(bare(inWorkspace(ws).get('NOTE-020')), 'NOTE-020 no longer stands');
  assert.notEqual(inFolder('specs/SPEC.md'), p.read('specs/SPEC.md'));
  assert.match(p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle-c')).out, /specs\/SPEC\.md was changed in the workspace/);
  // the next run finds a file that is not what the folder was last given, and the project still has that: the predictions are kept
  r = p.sdd('export', '--predictor', ws, '--update');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /files that changed since it was last written: none\n {2}⚠ changed in the workspace itself, and written again as the project has them: specs\/SPEC\.md\. A prediction was kept only where the text it cites was, in the workspace, the text of the project\.\n {2}predictions kept: 14\n/);
  assert.equal(toPredict(r.out), 'NOTE-020 (not finished)');
  assert.equal(inFolder('specs/SPEC.md'), p.read('specs/SPEC.md'));
  manifest = JSON.parse(inFolder('predictor.json'));
  assert.deepEqual(Object.keys(manifest.requests.carried).sort(), carried.filter(id => id !== 'NOTE-020'));
  predict(p, ws, { ids: ['NOTE-020'] });
  const i = p.sdd('import', '--predictor', ws, '--out', p.at('specs/changes/oracle-c'), '--author', 'model B');
  assert.equal(i.code, 0, i.out);
  assert.match(i.out, new RegExp(`^${carried.length - 1} of them were carried over and not written in this workspace: they came through specs/changes/oracle-b, declared there as "model A"\\.`, 'm'));
});

test('export --predictor --update: after a run cut short, what the run was putting into a case is taken from its import again, and what it did not reach is read as before', () => {
  const p = project();
  const cases = p.at('specs/fixtures/cases');
  /** An import of every case by one author. */
  const authored = (name, change = () => {}) => {
    const ws = p.ws(`author-${name}`);
    assert.equal(p.sdd('export', '--predictor', ws, '--requests', cases).code, 0);
    predict(p, ws);
    change(ws);
    const out = p.at(`specs/changes/oracle-${name}`);
    const i = p.sdd('import', '--predictor', ws, '--out', out, '--author', `model ${name.toUpperCase()}`);
    assert.equal(i.code, 0, i.out);
    return out;
  };
  const fromA = authored('a');
  // the second author derives NOTE-012 from §8 alone
  const fromC = authored('c', ws => {
    const file = path.join(ws, 'predict', 'create.json');
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    d.cases.find(c => c.id === 'NOTE-012').derivedFrom = ['SPEC §8'];
    fs.writeFileSync(file, JSON.stringify(d, null, 2));
  });
  const manifestOf = ws => JSON.parse(fs.readFileSync(path.join(ws, 'predictor.json'), 'utf8'));
  const A = ids => [{ from: 'specs/changes/oracle-a', author: 'model A', cases: ids }];
  /** A folder of a few requests, under the ids given, that took every prediction in from the first import. */
  const folder = (name, picked, ids = picked) => {
    p.write(`specs/changes/${name}/cases.json`, JSON.stringify({ suite: name, cases: picked.map((id, i) => ({ ...answers(p).get(id), id: ids[i] })) }, null, 2));
    const ws = p.ws(name);
    const r = p.sdd('export', '--predictor', ws, '--requests', p.at(`specs/changes/${name}`), '--predictions', fromA);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`carried over from specs/changes/oracle-a \\(an earlier import\\): ${picked.length}$`, 'm'));
    return ws;
  };
  const update = (dir, more) => () => PR.exportWorkspace(L.projectPaths(p.root), { dir, update: true, ...more });
  const few = ['NOTE-011', 'NOTE-012'];

  // 1. Three predictions, as the first import gave them. The author begins NOTE-010 anew, and §13 changes, which
  //    NOTE-012 cites; the second import has a prediction of each that stands. The run that would take them in
  //    ends before any file of predictions.
  const three = ['NOTE-010', ...few];
  let ws = folder('few', three);
  const before = manifestOf(ws).requests;
  assert.deepEqual([Object.keys(before.carried), before.carriedBy], [three, A(three)]);
  const file = path.join(ws, 'predict', 'cases.json');
  const begun = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const s of begun.cases[0].steps) delete s.expect;
  fs.writeFileSync(file, JSON.stringify(begun, null, 2));
  const restore = edit(p, 'specs/SPEC.md', 'max 100).', 'max 50).');
  cutAt(file, update(ws, { requests: p.at('specs/changes/few'), predictions: fromC }));
  let m = manifestOf(ws);
  assert.deepEqual(Object.keys(m.unfinished.carried).sort(), three, 'what the run was putting into the folder is named by case');
  assert.deepEqual([m.requests.carried, m.requests.carriedBy], [before.carried, before.carriedBy], 'the marks of before stay');
  assert.notEqual(m.unfinished.carried['NOTE-012'][0], before.carried['NOTE-012'], 'NOTE-012 was to become the prediction of the second import');
  // The project goes back to the text the folder has. Without the import, each case is read as the folder holds
  // it: NOTE-011 and NOTE-012 as the first import gave them, and not as written here; NOTE-010 as its author left it.
  restore();
  let r = p.sdd('export', '--predictor', ws, '--update', '--requests', p.at('specs/changes/few'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}⚠ the last update of this workspace did not finish\./m);
  assert.match(r.out, /^ {2}predictions kept: 2$/m);
  assert.equal(toPredict(r.out), 'NOTE-010 (not finished)');
  assert.deepEqual(inWorkspace(ws).get('NOTE-010').derivedFrom, answers(p).get('NOTE-010').derivedFrom, 'what the author began is still in the case');
  m = manifestOf(ws);
  assert.equal(m.unfinished, undefined);
  const marks = { ...before.carried };
  delete marks['NOTE-010'];
  assert.deepEqual([m.requests.carried, m.requests.carriedBy], [marks, A(few)]);

  // 2. A folder of the earlier version of the tools, which had taken both in on their requests alone. The run
  //    was to replace them by the second import's: what it did not reach is still what that version took in.
  ws = folder('old', few);
  {
    const { held, ...manifest } = manifestOf(ws);
    assert.equal(held, true);
    const { carriedBy, ...requests } = manifest.requests;
    assert.ok(carriedBy);
    fs.writeFileSync(path.join(ws, 'predictor.json'), JSON.stringify({ ...manifest, requests }, null, 2));
  }
  cutAt(path.join(ws, 'predict', 'cases.json'), update(ws, { requests: p.at('specs/changes/old'), predictions: fromC }));
  assert.deepEqual(Object.keys(manifestOf(ws).unfinished.carried).sort(), few);
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', p.at('specs/changes/old'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0$/m);
  assert.equal(toPredict(r.out), 'NOTE-011, NOTE-012 (each: an earlier version of the tools took it into the folder on its requests alone)');

  // 3. A folder that holds the two under ids of its own is brought up to date with the requests of the suites:
  //    each prediction goes to the case that has its requests. The run ends at the last file of predictions.
  ws = folder('renamed', few, ['FEW-001', 'FEW-002']);
  cutAt(path.join(ws, 'predict', 'update.json'), update(ws, { requests: cases }));
  assert.ok(few.every(id => !bare(inWorkspace(ws).get(id))), 'both reached the file of their suite');
  // The next run, with the second import, ends before any file: NOTE-012 still lies there as the first run left it.
  cutAt(path.join(ws, 'predict', 'create.json'), update(ws, { requests: cases, predictions: fromC }));
  assert.equal(manifestOf(ws).unfinished.carried['NOTE-012'].length, 2, 'the prediction that lies there, and the one that was to replace it');
  // Under these ids nothing was written in this folder, and no run that finished put it there: without an import, both are asked for again.
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', cases);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0$/m);
  assert.match(toPredict(r.out), /(^|; )NOTE-011, NOTE-012 \(each: it was taken in by an update that did not finish: name its import again with --predictions\)(;|$)/);
  assert.ok([...inWorkspace(ws).values()].every(bare));
  // with the import they came from, they are taken from it
  r = p.sdd('export', '--predictor', ws, '--update', '--predictions', fromA);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0; carried over from specs\/changes\/oracle-a \(an earlier import\): 15\n {2}to predict: nothing new$/m);
  assert.equal(manifestOf(ws).unfinished, undefined);

  // 4. The requests of a case change under its id, to requests another import has predicted with the same
  //    answer. Once the run has put that prediction there, the case is not what the folder held under the id
  //    before, whatever its content: it came through another import.
  ws = folder('same', ['NOTE-011']);
  const changed = structuredClone(answers(p).get('NOTE-011'));
  changed.steps[0].http.body.title = 'No body either';
  p.write('specs/changes/later/a.json', JSON.stringify({ suite: 'later', cases: [changed] }, null, 2));
  p.write('specs/changes/later/z.json', JSON.stringify({ suite: 'more', cases: [answers(p).get('NOTE-010')] }, null, 2));
  const later = p.at('specs/changes/later');
  assert.equal(p.sdd('export', '--predictor', p.ws('author-d'), '--requests', later).code, 0);
  predict(p, p.ws('author-d'));
  const fromD = p.at('specs/changes/oracle-d');
  assert.equal(p.sdd('import', '--predictor', p.ws('author-d'), '--out', fromD, '--author', 'model D').code, 0);
  cutAt(path.join(ws, 'predict', 'z.json'), update(ws, { requests: later, predictions: fromD }));
  m = manifestOf(ws);
  const reached = JSON.parse(fs.readFileSync(path.join(ws, 'predict', 'a.json'), 'utf8')).cases[0];
  assert.deepEqual([reached.id, reached.steps[0].http.body.title, bare(reached)], ['NOTE-011', 'No body either', false], 'the new request reached its file, with the prediction of the other import');
  assert.deepEqual(m.unfinished.carried['NOTE-011'], [m.requests.carried['NOTE-011']], 'which reads as the one the folder had');
  r = p.sdd('export', '--predictor', ws, '--update', '--requests', later);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}predictions kept: 0$/m);
  assert.equal(toPredict(r.out), 'NOTE-011 (it was taken in by an update that did not finish: name its import again with --predictions); NOTE-010 (new)');
  r = p.sdd('export', '--predictor', ws, '--update', '--predictions', fromD);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(manifestOf(ws).requests.carriedBy, [{ from: 'specs/changes/oracle-d', author: 'model D', cases: ['NOTE-011', 'NOTE-010'] }]);
  // a manifest that says so otherwise than this tool writes it is not read
  for (const unfinished of [true, {}, { carried: ['NOTE-011'] }, { carried: { 'NOTE-011': 'a hash' } }]) {
    fs.writeFileSync(path.join(ws, 'predictor.json'), JSON.stringify({ ...manifestOf(ws), unfinished }, null, 2));
    r = p.sdd('export', '--predictor', ws, '--update');
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /predictor\.json is not as sdd\.cjs export --predictor writes it: export a new workspace/);
  }
});

test('export --predictor --update: a workspace is changed only when every file of it can be written, and a read-only file of the project is no obstacle', () => {
  const p = project();
  const ws = p.ws('author');
  const content = () => Object.fromEntries(L.listFiles(ws).map(f => [L.rel(ws, f), L.hashFile(f)]));
  // a read-only file of the project is copied with that attribute, and written over when the folder is brought up to date
  fs.chmodSync(p.at('specs/SPEC.md'), 0o444);
  try {
    assert.equal(p.sdd('export', '--predictor', ws, '--requests', p.at('specs/changes/oracle/recorded.json')).code, 0);
    predict(p, ws);
    fs.chmodSync(p.at('specs/SPEC.md'), 0o644);
    p.write('specs/SPEC.md', `${p.read('specs/SPEC.md')}\nA later rule.\n`);
    fs.chmodSync(p.at('specs/SPEC.md'), 0o444);
    let r = p.sdd('export', '--predictor', ws, '--update');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`predictions kept: ${DOMAIN}\\n {2}to predict: nothing new`));
    assert.ok(fs.readFileSync(path.join(ws, 'specs/SPEC.md'), 'utf8').includes('A later rule.'));
    // the project gains a contract file, and where it is to lie in the folder there is a directory
    p.write('specs/contracts/extra.json', '{}\n');
    fs.mkdirSync(path.join(ws, 'specs/contracts/extra.json'));
    const before = content();
    r = p.sdd('export', '--predictor', ws, '--update');
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /extra\.json is not a file: move it away\. Nothing in the workspace was changed: run the command again afterwards$/m);
    assert.deepEqual(content(), before);
    assert.equal([...inWorkspace(ws).values()].filter(c => !bare(c)).length, DOMAIN, 'the predictions are where they were');
    fs.rmdirSync(path.join(ws, 'specs/contracts/extra.json'));
    r = p.sdd('export', '--predictor', ws, '--update');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /files that changed since it was last written: specs\/contracts\/extra\.json\n {2}predictions kept: 15\n/);
    // … or a file where a directory of the folder is to be
    p.write('specs/fixtures/seed/more/notes.json', '[]\n');
    fs.mkdirSync(path.join(ws, 'specs/fixtures/seed'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'specs/fixtures/seed/more'), 'in the way\n');
    const held = content();
    r = p.sdd('export', '--predictor', ws, '--update');
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /notes\.json cannot be written, .*more is not a directory: move that away\. Nothing in the workspace was changed: run the command again afterwards$/m);
    assert.deepEqual(content(), held);
    fs.rmSync(path.join(ws, 'specs/fixtures/seed/more'));
    fs.rmSync(p.at('specs/fixtures/seed/more'), { recursive: true });
    // a file another program holds for a moment is waited for (the tool is called in this process, with a move that is refused twice)
    const rename = fs.renameSync;
    let refused = 0;
    fs.renameSync = (from, to) => {
      if (refused < 2 && path.basename(String(to)) === 'predictor.json') { refused++; throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); }
      return rename(from, to);
    };
    try { PR.exportWorkspace(L.projectPaths(p.root), { dir: ws, update: true }); } finally { fs.renameSync = rename; }
    assert.equal(refused, 2, 'the manifest was put in its place at the third try');
    assert.equal([...inWorkspace(ws).values()].filter(c => !bare(c)).length, DOMAIN);
  } finally {
    for (const f of [p.at('specs/SPEC.md'), path.join(ws, 'specs/SPEC.md')]) { try { fs.chmodSync(f, 0o644); } catch { /* not written */ } }
  }
});
