#!/usr/bin/env node
/**
 * The freeze preview: `sdd.cjs preview` writes the page a user sees before a freeze — what it locks, in their terms,
 * and what was added, changed or removed since the last lock — and `sdd.cjs freeze` refuses unless that page is of
 * the exact content it locks. Black-box: the real CLI with --root against throwaway projects made from the example;
 * the comparison of two records is also tested as the pure function it is (preview.cjs).
 * Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What this cannot test is the person: that the user opened the page and read it before saying yes is what the
 * Stage 04 gate tells the agent to make sure of. The tests cover that the page exists before every freeze, that it
 * is of the content frozen, and what it says.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TEMPLATE = path.resolve(__dirname, '..');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const L = require(path.join(TEMPLATE, 'specs/.sdd/scripts/sdd-lib.cjs'));
const PV = require(path.join(TEMPLATE, 'specs/.sdd/scripts/preview.cjs'));
const STATE = 'specs/.sdd/_config/sdd-state.json';
const PAGE = 'specs/logs/freeze-preview.html';
const DATA = 'specs/logs/freeze-preview.json';
const LOCK = 'specs/spec.lock.json';

/** A throwaway directory, removed when this process ends (set SDD_TEST_KEEP=1 to look at what a test left). */
const scratch = [];
process.on('exit', () => {
  if (process.env.SDD_TEST_KEEP) return;
  for (const dir of scratch) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a locked file: left to the system */ } }
});
function tmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

/** A workspace: its files, and the real CLI on it. */
function workspace(root) {
  const at = rel => path.join(root, rel);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const sdd = (...args) => {
    const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return {
    root,
    at,
    write,
    exists: rel => fs.existsSync(at(rel)),
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    append: (rel, text) => fs.appendFileSync(at(rel), text),
    state: s => write(STATE, JSON.stringify(s)),
    sdd,
    /** `sdd.cjs preview`, which must go through. */
    preview: () => { const r = sdd('preview'); assert.equal(r.code, 0, r.out); return r; },
    /** `sdd.cjs freeze` as its contract writes it. */
    freeze: (reason = 'Initial freeze', by = 'Wil') => sdd('freeze', '--reason', reason, '--approved-by', by),
  };
}

const pipeline = w => fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), w.at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });

/** The example with the template's pipeline at the end of Stage 03: nothing is frozen. With `ui`, a fullstack app with two screens. */
function fresh({ ui = false } = {}) {
  const w = workspace(tmp('sdd-preview-'));
  fs.cpSync(EXAMPLE, w.at('specs'), { recursive: true });
  pipeline(w);
  if (ui) {
    const m = w.json('specs/contracts/manifest.json');
    w.write('specs/contracts/manifest.json', JSON.stringify({ ...m, projectType: 'fullstack-app', interfaces: ['http', 'browser'], notApplicable: { storage: 'no object storage in this slice' } }, null, 2));
    w.write('specs/DESIGN.md', '# Design\n\n## Approved Wireframes\n- [notes](wireframes/notes.html)\n- [notes-empty](wireframes/notes-empty.html)\n');
    w.write('specs/fixtures/ui/playwright.config.ts', 'export default { retries: 0 };\n');
    w.write('specs/fixtures/ui/notes.spec.ts', '// covers: screen:notes, op:listNotes:200\n');
    w.write('specs/wireframes/notes.html', '<!doctype html><title>Notes</title><main data-testid="notes"><h1>Notes</h1></main>\n');
    w.write('specs/wireframes/notes-empty.html', '<!doctype html><title>Notes</title><main data-testid="notes-empty"><h1>No notes yet</h1></main>\n');
  }
  w.state({ projectType: ui ? 'fullstack-app' : 'backend-service', lastCompletedStep: 3, stepName: '03_hardening' });
  return w;
}

/** A copy of the example frozen as lock v1 (made once, copied per test). */
let seed = null;
function frozen() {
  if (!seed) {
    seed = fresh();
    seed.preview();
    const f = seed.freeze();
    assert.equal(f.code, 0, f.out);
  }
  const w = workspace(tmp('sdd-preview-'));
  fs.cpSync(seed.root, w.root, { recursive: true });
  return w;
}

/**
 * An iteration on the example: a new rule and a case for it, an expectation changed by a decision, a request changed
 * and a case removed that nothing names, a new response path left free, the deferred gap built and another deferred.
 */
function iterate(w) {
  w.write('specs/SPEC.md', w.read('specs/SPEC.md').replace('- **V4:**', '- **V5:** A note is never listed twice on one page.\n- **V4:**'));
  const create = w.json('specs/fixtures/cases/create.json');
  const c11 = create.cases.find(c => c.id === 'NOTE-011');
  c11.steps[0].expect.body.body = ' ';
  const c10 = create.cases.find(c => c.id === 'NOTE-010');
  create.cases = create.cases.filter(c => c.id !== 'NOTE-019');
  create.cases.push({ ...JSON.parse(JSON.stringify(c10)), id: 'NOTE-026', title: 'A created note is listed once', covers: ['inv:V5'], derivedFrom: [...c10.derivedFrom, 'SPEC V5'] });
  w.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2) + '\n');
  const publish = w.json('specs/fixtures/cases/publish.json');
  publish.cases.find(c => c.id === 'NOTE-053').steps[2].http.body.title = 'Changed again';
  w.write('specs/fixtures/cases/publish.json', JSON.stringify(publish, null, 2) + '\n');
  const cfg = w.json('specs/fixtures/oracle.config.json');
  cfg.variablePaths.push('$.title_hint');
  w.write('specs/fixtures/oracle.config.json', JSON.stringify(cfg, null, 2) + '\n');
  w.write('specs/GAPS.md', w.read('specs/GAPS.md').replace('| out of slice 1 (DEC006) | deferred |', '| built in slice 2 (DEC007) | resolved |') + '| G-005 | 04 | policy | Sharing a note by link | out of slice 2 (DEC007) | deferred |\n');
  w.write('specs/DECISION_LOG.md', w.read('specs/DECISION_LOG.md').trimEnd() + '\n| DEC007 | Slice 2 scope | sharing now, later | later | See tags first — user confirmed | `GAPS.md` G-005, NOTE-011 |\n');
}

/** A page as the text a reader sees: tags out, entities back, runs of space as one. */
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
/** One card of a page, by its heading, as text ('' when the page has no such card). */
function card(html, title) {
  const i = html.indexOf(`<h2>${title}</h2>`);
  return i < 0 ? '' : text(html.slice(i, html.indexOf('</section>', i)));
}
const ids = list => list.map(x => x.id || x.key);

// ---------- the first freeze ----------

test('a freeze is of a page: refused without one, and the page says what the freeze locks in words', () => {
  const w = fresh();
  const refused = w.freeze();
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /freeze refused: there is no preview of it \(specs\/logs\/freeze-preview\.html\)\. A freeze records the user's approval of what a page showed them:\n {2}node specs\/\.sdd\/scripts\/sdd\.cjs preview\nwrites that page/);
  assert.equal(w.exists(LOCK), false, 'nothing was frozen');
  assert.match(w.sdd('status').out, /preview: none yet — `sdd\.cjs preview` writes the page the user sees before a freeze/);

  const all = L.loadCases(L.projectPaths(w.root)).cases;
  const count = { probes: all.filter(c => c.probe).length, generated: all.filter(c => L.isGeneratedProfileCase(c)).length };
  count.domain = all.length - count.probes - count.generated;
  const coverage = w.sdd('check').out.match(/coverage: ([^\n]+)/)[1].trim();

  const pv = w.preview();
  assert.match(pv.out, new RegExp(`^Freeze preview: first freeze, lock v1 — Notes Service\\n {2}\\d+ outcomes across 7 operations · 4 rules · ${count.domain} cases written from the spec, ${count.generated} derived, ${count.probes} probes · 1 deferred gap\\nWrote specs/logs/freeze-preview\\.html: what the user sees before approving the freeze`));
  assert.equal(w.exists(LOCK), false, 'a preview freezes nothing');

  const html = w.read(PAGE);
  assert.match(html, /^<!doctype html>/);
  assert.doesNotMatch(html, /<script|<link |src="http/, 'one self-contained file');
  assert.match(card(html, 'Before you approve'), /First freeze\. Nothing is locked yet, so everything on this page is new\. Approving the freeze makes it lock v1/);
  assert.doesNotMatch(html, /<h2>Since lock/, 'nothing to compare with');
  // Every operation, what the spec says of it, each outcome in the words of the contracts, the cases that check it.
  const does = card(html, 'What the system does');
  assert.match(does, /updateNote PATCH \/notes\/\{id\} PATCH \/notes\/\{id\} , JSON Merge Patch of title and\/or body , requires If-Match \. Allowed only in draft/);
  assert.match(does, /201 Created \(or replayed with Idempotent-Replay true\)\./, 'a success outcome in the words of its response');
  assert.match(does, /409 Note is not editable \(NOTE_NOT_EDITABLE\) updateNote on a note that is not a draft\. 1 case NOTE-053 Editing a published note is 409 and leaves it unchanged/, 'an error outcome by the codes the cases state for it');
  assert.match(does, /Optional status filter \( draft \| published \)\./, 'the spec\'s own line, as it is written');
  assert.match(card(html, 'Rules that always hold'), /V2 The title and body of a published note never change\./);
  assert.match(card(html, 'Left for a later version'), /G-001 Tags and full-text search on notes — out of slice 1 \(DEC006\) Gaps deferred by a decision \(specs\/GAPS\.md\)\. No gap is open\./);
  const may = card(html, 'What may differ between two builds and still pass');
  assert.match(may, /In the spec's words SPEC §9 .*Declared degrees of freedom: note id values/);
  assert.match(may, /Response paths that are not compared oracle\.config\.json#variablePaths \$\.\.id \$\.\.created_at/);
  assert.match(may, /Values a case accepts by kind .*\$type uuidv7 × \d+/);
  assert.match(may, /Outcomes no case checks manifest\.coverageExempt error:INTERNAL_ERROR An unhandled fault cannot be triggered black-box/);
  const how = card(html, 'How it is checked');
  assert.ok(how.includes(`${count.domain} cases written from the spec, each predicted a second time from the spec alone · ${count.generated} cases derived from the contracts and the profile · ${count.probes} probes`), how);
  assert.ok(how.includes(`Coverage ${coverage}`), 'the coverage line of `check`');
  assert.match(how, /specs\/fixtures\/cases\/create\.json — 6 cases NOTE-010 Create returns 201/);
  assert.doesNotMatch(html, /<h2>Files<\/h2>|<h2>Screens<\/h2>/, 'no lock to list files against, no screen in a backend service');

  // What the page is of, for the freeze to read.
  const data = w.json(DATA);
  assert.deepEqual([data.mode, data.frozen, data.lockVersion, data.base, data.diff, data.unchanged], ['freeze-preview', L.currentLockState(w.root).hash, 1, null, null, false]);
  assert.deepEqual([data.record.v, Object.keys(data.record.cases).length, data.record.generated.length, data.record.probes.length], [1, count.domain, count.generated, count.probes]);
  assert.match(data.record.outcomes['op:updateNote:409'], /^Note is not editable \(NOTE_NOT_EDITABLE\)$/);
  assert.deepEqual(Object.keys(data.record.deferred), ['G-001']);
  assert.match(w.sdd('status').out, /preview: specs\/logs\/freeze-preview\.html, written \S+, is of this frozen set: the page the user sees before the freeze/);

  // The freeze: the lock keeps the record and names the page, which is kept as it was shown.
  const f = w.freeze('Initial freeze: costs $& more', 'Wil');
  assert.equal(f.code, 0, f.out);
  assert.match(f.out, /Frozen \d+ spec file\(s\) \+ pipeline \S+ as lock v1 \([0-9a-f]{12}\) → specs\/spec\.lock\.json\n {2}approved by Wil; [^\n]+\n {2}the page shown before it: specs\/logs\/freeze-v1\.html\n$/);
  const lock = w.json(LOCK);
  assert.deepEqual(lock.summary, data.record, 'the record the next preview compares with');
  assert.deepEqual(lock.preview, { writtenAt: data.writtenAt, page: 'specs/logs/freeze-v1.html' });
  assert.deepEqual(lock.outcomes, Object.keys(lock.summary.outcomes).sort(), 'the outcomes of the slice cap are the outcomes of the record');
  assert.deepEqual([w.exists(PAGE), w.exists(DATA), w.exists('specs/logs/freeze-v1.html'), w.exists('specs/logs/freeze-v1.json')], [false, false, true, true]);
  const kept = w.read('specs/logs/freeze-v1.html');
  assert.match(text(kept), /Lock v1 was frozen from this page\. Frozen \S+ \S+, approved by Wil: Initial freeze: costs \$& more\. The page is kept as it was shown before the freeze\./);
  assert.equal(kept.replace(/<div class="callout"><b>Lock v1 was frozen from this page[\s\S]*?<\/div>/, '<!--frozen-->'), html, 'and nothing else of it changed');
  assert.equal(w.sdd('verify').code, 0);
  // The record is for the reader: outside the hash, and a lock without it is as good.
  const { summary, preview, ...bare } = lock;
  w.write(LOCK, JSON.stringify(bare, null, 2) + '\n');
  assert.equal(w.sdd('verify').code, 0);
  w.write(LOCK, JSON.stringify(lock, null, 2) + '\n');
  assert.match(w.sdd('approvals').out, /freeze, lock v1: Initial freeze: costs \$& more {2}Wil {2}[^\n]*; shown before it: specs\/logs\/freeze-v1\.html\n/);
  assert.match(w.freeze().out, /^Lock v1 already matches the frozen set; nothing to freeze\.\n$/, 'no page is asked for when there is nothing to freeze');
  // On the intact lock a preview describes it and says so.
  const again = w.preview();
  assert.match(again.out, /^Freeze preview: nothing differs from lock v1 — Notes Service\n[^\n]+\nWrote specs\/logs\/freeze-preview\.html: the frozen set as lock v1 holds it\. There is nothing to freeze\.\n$/);
  assert.match(card(w.read(PAGE), 'Before you approve'), /Nothing differs from lock v1\. The frozen set is what that lock holds: there is nothing to freeze\./);
});

test('the page is of one content: a change to the frozen set, to a deferred gap or to what names a changed case asks for a new one', () => {
  const w = fresh();
  w.preview();
  w.append('specs/SPEC.md', '\n<!-- edited after the preview -->\n');
  let f = w.freeze();
  assert.equal(f.code, 2, f.out);
  assert.match(f.out, /freeze refused: the frozen set changed after its preview was written \(\S+\)\./);
  assert.match(w.sdd('status').out, /preview: specs\/logs\/freeze-preview\.html is of an earlier content — `sdd\.cjs preview` writes it again before a freeze/);
  assert.equal(w.exists(LOCK), false);

  w.preview();
  w.append('specs/GAPS.md', '| G-005 | 04 | policy | Sharing a note by link | out of slice 1 (DEC006) | deferred |\n');
  f = w.freeze();
  assert.equal(f.code, 2, f.out);
  assert.match(f.out, /freeze refused: the deferred gaps, or what names a changed case \(a decision, a change request\), changed after its preview was written/);
  assert.equal(w.exists(LOCK), false);

  // A decision that names no changed case is not on the page: the page stays good, and the lock keeps the log as it is at the freeze.
  w.preview();
  w.append('specs/DECISION_LOG.md', '| DEC008 | Colour of the logo | blue, green | blue | User preference | `DESIGN.md` |\n');
  f = w.freeze();
  assert.equal(f.code, 0, f.out);
  const lock = w.json(LOCK);
  assert.ok(lock.summary.decisions.includes('DEC008'), JSON.stringify(lock.summary.decisions));
  assert.deepEqual(Object.keys(lock.summary.deferred), ['G-001', 'G-005']);
});

// ---------- an iteration ----------

test('an iteration: what was added, changed or removed since the last lock, and what names each changed case', () => {
  const w = frozen();
  iterate(w);
  const pv = w.preview();
  assert.match(pv.out, /^Freeze preview: lock v1 → v2 — Notes Service\n[^\n]+· 5 rules ·[^\n]+\n {2}since lock v1 \(\d{4}-\d\d-\d\d, "Initial freeze"\):\n/);
  assert.match(pv.out, /\n {4}outcomes {3}\+0 new, 0 changed, 0 removed\n/);
  assert.match(pv.out, /\n {4}rules {6}\+1 new, 0 changed, 0 removed {2}\(\+ V5\)\n/);
  assert.match(pv.out, /\n {4}cases {6}\+1 new, 2 changed, 1 removed {2}\(\+ NOTE-026; ~ NOTE-011, NOTE-053; − NOTE-019\)\n/);
  assert.match(pv.out, /\n {4}derived {4}\+0 new, 0 no longer derived; probes \+0, −0\n/);
  assert.match(pv.out, /\n {4}may differ \+1 new, \d+ changed, 0 removed\n/);
  assert.match(pv.out, /\n {4}deferred {3}\+1 new, 0 changed, 1 removed {2}\(\+ G-005; − G-001\)\n/);
  assert.match(pv.out, /\n {4}files {6}~ specs\/SPEC\.md, ~ specs\/fixtures\/cases\/create\.json, ~ specs\/fixtures\/cases\/publish\.json, ~ specs\/fixtures\/oracle\.config\.json\n/);
  assert.match(pv.out, /\n {2}⚠ 2 changed or removed cases named by no decision \(specs\/DECISION_LOG\.md\) and no change request \(specs\/changes\/SCR-\*\.md\) since lock v1: NOTE-053, NOTE-019 — an existing case changes only by one of this iteration/);

  const d = w.json(DATA).diff;
  assert.equal(d.recorded, true);
  assert.deepEqual([d.outcomes.added, d.outcomes.changed, d.outcomes.removed], [[], [], []]);
  assert.deepEqual(d.invariants.added, [{ id: 'V5', text: 'A note is never listed twice on one page.' }]);
  assert.deepEqual(d.cases.added, [{ id: 'NOTE-026', title: 'A created note is listed once' }]);
  assert.deepEqual(d.cases.changed.map(c => [c.id, c.what]), [['NOTE-011', 'what it expects'], ['NOTE-053', 'what it sends']]);
  assert.deepEqual(ids(d.cases.removed), ['NOTE-019']);
  assert.deepEqual([d.generated, d.probes], [{ added: 0, removed: 0 }, { added: 0, removed: 0 }]);
  assert.deepEqual([d.freedoms.variablePaths, d.freedoms.boundary], [{ added: ['$.title_hint'], removed: [] }, { added: [], removed: [] }]);
  assert.deepEqual([ids(d.deferred.added), ids(d.deferred.removed)], [['G-005'], ['G-001']]);

  const html = w.read(PAGE);
  assert.match(card(html, 'Before you approve'), /Nothing is frozen yet\. Approving the freeze replaces lock v1 \(frozen \S+ \S+: Initial freeze\) with lock v2\. What differs from it is marked new changed removed on this page and listed first\./);
  const since = card(html, 'Since lock v1');
  assert.match(since, /Rules \+1 ~ 0 − 0 5 in the spec Cases from the spec \+1 ~ 2 − 1/);
  assert.match(since, /new rule V5 — A note is never listed twice on one page\./);
  assert.match(since, /new case NOTE-026 — A created note is listed once/);
  // A decision of this iteration names the case; an earlier one does not count; none at all is said plainly.
  assert.match(since, /changed case NOTE-011 — Omitted body is stored and returned as empty string: what it expects changed\. named by DEC007 Slice 2 scope → later/);
  assert.match(since, /changed case NOTE-053 — Editing a published note is 409 and leaves it unchanged: what it sends changed\. named by no decision and no change request since lock v1 \(earlier: DEC002 Editing published notes → forbid \(409 NOTE_NOT_EDITABLE\)\)/);
  assert.match(since, /removed case NOTE-019 — Title length is counted in code points\. named by no decision and no change request/);
  assert.match(since, /new a response path that is not compared: \$\.title_hint/);
  assert.match(since, /new left for a later version: G-005 — Sharing a note by link — out of slice 2 \(DEC007\)/);
  assert.match(since, /removed no longer deferred: G-001 — Tags and full-text search on notes — out of slice 1 \(DEC006\) \(now resolved\)/);
  // …and each is marked where it stands on the page.
  assert.match(card(html, 'Rules that always hold'), /V5 A note is never listed twice on one page\. new/);
  assert.match(card(html, 'Left for a later version'), /G-005 Sharing a note by link — out of slice 2 \(DEC007\) new G-001 [^.]* no longer deferred/);
  assert.match(card(html, 'What may differ between two builds and still pass'), /\$\.title_hint new/);
  assert.match(card(html, 'How it is checked'), /NOTE-011 Omitted body is stored and returned as empty string changed .*NOTE-026 A created note is listed once new/);
  assert.match(card(html, 'Files'), /4 lines: what differs from lock v1, file by file ~ specs\/SPEC\.md/);

  // A Spec Change Request names a case as a decision does (Stage 00). It changes what the page says: a new page.
  w.write('specs/changes/SCR-001.md', '# SCR-001: Titles are counted after normalization only\n\n| New / changed cases | NOTE-019 removed, NOTE-053 sends another title |\n');
  const stale = w.freeze('Class 1: slice 2', 'Ada');
  assert.equal(stale.code, 2, stale.out);
  assert.match(stale.out, /freeze refused: the deferred gaps, or what names a changed case \(a decision, a change request\), changed after its preview was written/);
  const pv2 = w.preview();
  assert.doesNotMatch(pv2.out, /⚠/);
  const since2 = card(w.read(PAGE), 'Since lock v1');
  assert.match(since2, /removed case NOTE-019 — Title length is counted in code points\. named by SCR-001 Titles are counted after normalization only/);
  assert.match(since2, /what it sends changed\. named by SCR-001 Titles are counted after normalization only/);

  const f = w.freeze('Class 1: slice 2', 'Ada');
  assert.equal(f.code, 0, f.out);
  assert.match(f.out, /^Re-freezing \(v1 → v2\)\. Changes:\n {2}~ specs\/SPEC\.md\n[\s\S]*the page shown before it: specs\/logs\/freeze-v2\.html\n$/);
  const lock = w.json(LOCK);
  assert.deepEqual([lock.lockVersion, lock.preview.page, lock.history.map(h => h.preview && h.preview.page)], [2, 'specs/logs/freeze-v2.html', ['specs/logs/freeze-v1.html']]);
  assert.ok(lock.summary.decisions.includes('DEC007') && lock.summary.decisions.includes('SCR-001'), 'what could name a case at this freeze: the baseline of the next iteration');
  assert.deepEqual([w.exists('specs/logs/freeze-v1.html'), w.exists('specs/logs/freeze-v2.html'), w.exists(PAGE)], [true, true, false], 'the page of every lock is kept');
  assert.match(w.sdd('approvals').out, /freeze, lock v1: Initial freeze {2}[^\n]*shown before it: specs\/logs\/freeze-v1\.html\n[^\n]*freeze, lock v2: Class 1: slice 2 {2}Ada {2}[^\n]*shown before it: specs\/logs\/freeze-v2\.html\n/);
  assert.equal(w.sdd('dashboard').code, 0);
  assert.match(w.read('specs/logs/dashboard.html'), /shown before it: <code>specs\/logs\/freeze-v2\.html<\/code>/);
});

test('a lock of an earlier pipeline: the outcomes and the files are compared, and the page says what that lock did not keep', () => {
  const w = frozen();
  const { summary, preview, ...older } = w.json(LOCK);
  assert.ok(summary && preview);
  w.write(LOCK, JSON.stringify(older, null, 2) + '\n');
  assert.equal(w.sdd('verify').code, 0, 'a lock without the record is a good lock');
  iterate(w);
  let pv = w.preview();
  assert.match(pv.out, /\n {4}outcomes {3}\+0 new, 0 changed, 0 removed\n {4}rules {6}not kept in that lock\n {4}cases {6}not kept in that lock\n {4}may differ not kept in that lock\n {4}deferred {3}not kept in that lock\n {4}files {6}~ specs\/SPEC\.md,/);
  assert.match(pv.out, /\n {2}lock v1 was frozen by a pipeline that kept no record to compare with beyond the declared outcomes: this freeze keeps one\n/);
  assert.doesNotMatch(pv.out, /⚠/, 'no case is called changed without a record of what it was');
  const html = w.read(PAGE);
  const since = card(html, 'Since lock v1');
  assert.match(since, /Outcomes \+0 ~ 0 − 0 \d+ declared Rules — 5 in the spec Cases from the spec — \d+ now May differ — declared freedoms Deferred gaps — 1 now/);
  assert.match(since, /lock v1 was frozen by a pipeline that kept no record to compare with beyond the declared outcomes\. What differs from it is listed by outcome, by screen and by file; the rules, the cases, what may differ and the deferred gaps are shown below as they are now\. The freeze you approve keeps the record the next comparison reads\./);
  assert.doesNotMatch(card(html, 'Rules that always hold'), / new/, 'nothing is marked without a record');
  assert.match(card(html, 'Files'), /~ specs\/fixtures\/cases\/create\.json/);

  // Older still: no outcomes either.
  const { outcomes, ...oldest } = older;
  w.write(LOCK, JSON.stringify(oldest, null, 2) + '\n');
  pv = w.preview();
  assert.match(pv.out, /\n {4}outcomes {3}not kept in that lock\n/);
  assert.match(pv.out, /lock v1 was frozen by a pipeline that kept no record to compare with: this freeze keeps one/);
  const f = w.freeze('upgrade', 'Ada');
  assert.equal(f.code, 0, f.out);
  assert.equal(w.json(LOCK).summary.v, 1, 'the next preview has a record to read');
});

// ---------- what never freezes, and what is refused ----------

test('freeze --dry-run is the preview: with every flag of a freeze it freezes nothing', () => {
  const w = fresh();
  const dry = w.sdd('freeze', '--dry-run', '--reason', 'Initial freeze', '--approved-by', 'Wil');
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /^Freeze preview: first freeze, lock v1[\s\S]*Wrote specs\/logs\/freeze-preview\.html[^\n]*\n {2}Nothing was frozen \(--dry-run\)\. `sdd\.cjs preview` is this command without the word a rule of the agent asks the user about\.\n$/);
  assert.deepEqual([w.exists(LOCK), w.exists(PAGE)], [false, true]);
  assert.equal(w.sdd('freeze', '--reason', 'Initial freeze', '--approved-by', 'Wil', '--dry-run').code, 0);
  assert.equal(w.exists(LOCK), false, 'wherever the flag stands');
  // It is no approval, so it is not held to the form of one.
  assert.equal(spawnSync(process.execPath, [SDD, '--root', w.root, 'freeze', '--dry-run'], { encoding: 'utf8' }).status, 0);
  assert.equal(w.exists(LOCK), false);

  const v = frozen();
  v.append('specs/SPEC.md', '\n<!-- edited -->\n');
  assert.equal(v.sdd('freeze', '--dry-run', '--reason', 'x', '--approved-by', 'y').code, 0);
  assert.equal(v.json(LOCK).lockVersion, 1, 'a lock is not replaced either');
});

test('preview is refused where a freeze is: when check fails, and in a proof build, whose copy of the lock carries no record', () => {
  const w = fresh();
  const cases = w.json('specs/fixtures/cases/create.json');
  cases.cases[0].steps[0].http.method = 'FETCH';
  w.write('specs/fixtures/cases/create.json', JSON.stringify(cases));
  const r = w.sdd('preview');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /✗ [\s\S]*\npreview refused: sdd\.cjs check must pass first\. A freeze of this set is refused too/);
  assert.equal(w.exists(PAGE), false, 'no page of a set the tool could not read');

  const a = frozen();
  const dir = path.join(tmp('sdd-preview-proof-'), 'eqb');
  const e = a.sdd('export', dir);
  assert.equal(e.code, 0, e.out);
  const b = workspace(dir);
  const p = b.sdd('preview');
  assert.equal(p.code, 2, p.out);
  assert.match(p.out, /preview refused: this workspace is a proof build \(05_development_swarm\/CONTEXT\.md §Proof build\)\. Nothing is frozen here/);
  assert.equal(b.sdd('freeze', '--dry-run').code, 2, 'under its other name too');
  // The record quotes the gap register, which is no part of the frozen set: it stays in the main workspace.
  const [la, lb] = [a.json(LOCK), b.json(LOCK)];
  assert.match(JSON.stringify(la.summary.deferred), /Tags and full-text search on notes/);
  assert.deepEqual([lb.summary, lb.preview], [undefined, undefined]);
  assert.doesNotMatch(b.read(LOCK), /Tags and full-text search|freeze-v1/);
  const { summary, preview, ...rest } = la;
  assert.deepEqual(lb, rest, 'everything else of the lock is the same');
  assert.equal(b.sdd('verify').code, 0);
  assert.equal(b.exists('specs/logs/freeze-v1.html'), false, 'nor does the page travel');
  // The same after an approved change and a resync.
  a.append('specs/SPEC.md', '\n<!-- a Spec Change Request -->\n');
  a.preview();
  assert.equal(a.freeze('SCR-001: wording', 'Ada').code, 0);
  assert.equal(a.sdd('export', dir, '--update').code, 0);
  const lb2 = b.json(LOCK);
  assert.deepEqual([lb2.lockVersion, lb2.summary, lb2.preview, lb2.history.map(h => h.preview)], [2, undefined, undefined, [undefined]]);
  assert.equal(b.sdd('verify').code, 0);
});

// ---------- screens, the gate lines, the status line ----------

test('a UI project: the screens and the UI tests are told apart from the last lock by its file hashes', () => {
  const w = fresh({ ui: true });
  const first = w.preview();
  assert.match(first.out, /· 2 screens · 1 deferred gap\n/);
  let html = w.read(PAGE);
  assert.match(html, /<a href="\.\.\/wireframes\/notes-empty\.html">notes-empty<\/a>/, 'a link that opens from specs/logs/');
  assert.match(card(html, 'Screens'), /notes no captured state notes-empty no captured state Each link opens the wireframe file as it is now/);
  assert.match(card(html, 'How it is checked'), /UI tests specs\/fixtures\/ui\/notes\.spec\.ts/);
  // What checks an outcome is named where the credit was given: the cases, and the UI test whose `covers:` comment names it.
  assert.match(card(html, 'What the system does'), / 200 One page of notes, newest first\. \d+ cases NOTE-\d+ .*? derived from the contracts and the profile and UI test notes\.spec\.ts 422 /);
  assert.equal(w.freeze().code, 0);

  w.write('specs/wireframes/notes.html', '<!doctype html><title>Notes</title><main data-testid="notes"><h1>Your notes</h1></main>\n');
  w.write('specs/wireframes/settings.html', '<!doctype html><title>Settings</title><main data-testid="settings"><h1>Settings</h1></main>\n');
  w.write('specs/wireframes/settings.aria.json', JSON.stringify({ name: 'settings', path: '/settings', testids: ['settings'], aria: '- heading "Settings" [level=1]' }, null, 2) + '\n');
  fs.rmSync(w.at('specs/wireframes/notes-empty.html'));
  w.write('specs/DESIGN.md', '# Design\n\n## Approved Wireframes\n- [notes](wireframes/notes.html)\n- [settings](wireframes/settings.html)\n');
  w.write('specs/fixtures/ui/settings.spec.ts', '// covers: screen:settings, op:getHealth:502\n');
  // Two outcomes more in the contracts: one a UI test checks, one declared out of the oracle's reach.
  const api = w.read('specs/contracts/openapi.yaml');
  const indent = api.match(/operationId: getHealth[\s\S]*?responses:\r?\n(\s+)'200':/)[1];
  w.write('specs/contracts/openapi.yaml', api.replace(/(operationId: getHealth[\s\S]*?responses:\r?\n)/, `$1${indent}'502':\n${indent}  description: The store behind the service does not answer.\n${indent}'503':\n${indent}  description: The service is starting and cannot answer yet.\n`));
  const m = w.json('specs/contracts/manifest.json');
  w.write('specs/contracts/manifest.json', JSON.stringify({ ...m, coverageExempt: { ...m.coverageExempt, 'op:getHealth:503': 'Start-up cannot be reached black-box: the oracle sends when the target is up.' } }, null, 2));

  const pv = w.sdd('preview');
  assert.equal(pv.code, 0, pv.out);
  assert.match(pv.out, /\n {4}outcomes {3}\+2 new, 0 changed, 0 removed {2}\(\+ op:getHealth:502, op:getHealth:503\)\n/);
  assert.match(pv.out, /\n {4}screens {4}~ notes, \+ settings, − notes-empty\n/);
  html = w.read(PAGE);
  const since = card(html, 'Since lock v1');
  assert.match(since, /new outcome op:getHealth:503 — The service is starting and cannot answer yet\./);
  assert.match(since, /new an outcome no case checks: op:getHealth:503/);
  assert.match(since, /changed screen notes new screen settings removed screen notes-empty/);
  assert.match(card(html, 'Screens'), /notes changed no captured state settings new captured: a build is compared with it notes-empty removed/);
  assert.match(card(html, 'What the system does'), /502 new The store behind the service does not answer\. UI test settings\.spec\.ts /);
  assert.match(card(html, 'What the system does'), /503 new The service is starting and cannot answer yet\. no case: declared exempt/);
  assert.match(card(html, 'How it is checked'), /UI tests specs\/fixtures\/ui\/notes\.spec\.ts specs\/fixtures\/ui\/settings\.spec\.ts new/);
});

test('the lines of the Stage 04 gate are on the page when that is the stage, without the lock this freeze writes', () => {
  const w = fresh();
  w.preview();
  const gates = card(w.read(PAGE), 'Before the freeze');
  assert.match(gates, /What Stage 04 asks for besides the lock this freeze writes\. ✓ sdd\.cjs check passes/);
  assert.match(gates, /✗ missing specs\/phase-integrity-check\.md \(Stage 04 Part C\)/);
  assert.match(gates, /✓ specs\/GAPS\.md: 4 row\(s\), 0 open/);
  assert.match(gates, /✗ no oracle repeat report on target "default"/);
  assert.doesNotMatch(gates, /spec\.lock\.json|lock v\d|frozen set/, 'the lock is what the freeze writes');
  assert.equal(w.freeze().code, 0);

  // Past Stage 04 (a Spec Change Request): the page is of the change; the stage's own gates are not its matter.
  w.state({ projectType: 'backend-service', lastCompletedStep: 7, stepName: '00_backprop' });
  assert.doesNotMatch(w.sdd('status').out, /preview:/, 'no freeze is ahead while the lock is intact');
  w.append('specs/SPEC.md', '\n<!-- SCR-001 -->\n');
  assert.match(w.sdd('status').out, /preview: none yet/);
  w.preview();
  assert.doesNotMatch(w.read(PAGE), /<h2>Before the freeze<\/h2>/);
  assert.match(card(w.read(PAGE), 'Since lock v1'), /Nothing a product owner reads differs: the files below changed without changing an outcome, a rule, a case, a declared freedom or a deferred gap\./);
  // An open gap is said on the page.
  w.append('specs/GAPS.md', '| G-009 | 04 | policy | Who may delete a published note | anyone, as in slice 1 | open |\n');
  w.preview();
  assert.match(card(w.read(PAGE), 'Left for a later version'), /1 gap still open in specs\/GAPS\.md: Stage 04 ends only when each is resolved, confirmed or deferred by a decision\./);
});

test('the list of what no case would notice is on the page, and said to be of earlier cases once they change', () => {
  const w = fresh();
  const p = L.projectPaths(w.root);
  w.write('specs/logs/oracle/unnoticed-default.json', JSON.stringify({
    tool: 'sdd-oracle', mode: 'unnoticed', target: 'default', createdAt: new Date().toISOString(), complete: true,
    fixturesHash: L.hashTree(p.cases), configHash: L.hashTree(p.oracleConfig),
    alterations: { tried: 412, noticed: 380, unnoticed: 2, leftAsDeclaredFree: 30 },
    unnoticed: [
      { group: 'createNote 201', path: 'body.title', says: 'another value of the same form passes', covers: 1, steps: [] },
      { group: 'listNotes 200', path: 'headers', says: 'no step states them: a contractual header added, left out or changed passes', covers: 3, steps: [] },
    ],
  }));
  w.preview();
  let may = card(w.read(PAGE), 'What may differ between two builds and still pass');
  assert.match(may, /What no case would notice oracle\.cjs unnoticed 412 alteration\(s\) of the prototype's answers tried: 380 noticed, 2 not ?, 30 left alone as declared free\. createNote 201 body\.title : another value of the same form passes listNotes 200 headers : no step states them/);
  assert.match(may, /Each line is something a second build could do differently and pass\. Its reason is in specs\/phase-integrity-check\.md\./);
  assert.doesNotMatch(may, /run it again/);
  // A case changes: the list was made on other cases, and the page says so in place of passing it on as current.
  const create = w.json('specs/fixtures/cases/create.json');
  create.cases[0].title += ' (reworded)';
  w.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2) + '\n');
  w.preview();
  may = card(w.read(PAGE), 'What may differ between two builds and still pass');
  assert.match(may, /What no case would notice oracle\.cjs unnoticed, on earlier cases 412 alteration\(s\)[^.]*\. The cases or the configuration changed since: run it again\./);
  // Without a report the page has no such block: nothing is said that was not looked at.
  fs.rmSync(w.at('specs/logs/oracle/unnoticed-default.json'));
  w.preview();
  assert.doesNotMatch(w.read(PAGE), /What no case would notice/);
});

// ---------- the command and the ask rules ----------

test('the preview command is one no shipped ask rule matches, which is why it is not written `freeze --dry-run`', () => {
  const settings = JSON.parse(fs.readFileSync(path.join(TEMPLATE, 'specs/.sdd/_config/approval-prompts/claude-code/settings.json'), 'utf8'));
  const rules = settings.permissions.ask.map(r => r.match(/^(Bash|PowerShell)\((.+)\)$/)).filter(Boolean).map(m => m[2]);
  assert.ok(rules.length >= 2, 'the shipped rules were read');
  // "A `*` matches any text, including spaces": held with a `*` that takes at least one character, and with one that may take none.
  for (const star of ['[\\s\\S]+', '[\\s\\S]*']) {
    const rx = pattern => new RegExp('^' + pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join(star) + '$');
    const asks = t => rules.some(r => rx(r).test(t));
    for (const t of [
      'node specs/.sdd/scripts/sdd.cjs preview',
      'node specs/.sdd/scripts/sdd.cjs preview --open',
      'node specs/.sdd/scripts/sdd.cjs preview --root .',
      'node "D:/my project/specs/.sdd/scripts/sdd.cjs" preview',
    ]) assert.equal(asks(t), false, t);
    assert.equal(asks('node specs/.sdd/scripts/sdd.cjs freeze --dry-run'), true, 'the other name holds the word a rule asks about');
  }
  // The contracts write the command a rule does not ask about.
  for (const rel of ['specs/.sdd/04_writing_implementation_phases/CONTEXT.md', 'specs/.sdd/00_backprop/CONTEXT.md', 'specs/.sdd/WORKSPACE_ROUTING.md']) {
    const doc = fs.readFileSync(path.join(TEMPLATE, rel), 'utf8');
    assert.match(doc, /sdd\.cjs preview/, rel);
    assert.doesNotMatch(doc, /freeze --dry-run/, rel);
  }
  const usage = spawnSync(process.execPath, [SDD, 'help'], { encoding: 'utf8' });
  assert.match(usage.stdout + usage.stderr, /sdd\.cjs preview \[--open\]/);
});

// ---------- the comparison, as the function it is ----------

test('compare: added, changed and removed per part, and nothing said of a part the base did not keep', () => {
  const base = {
    v: 1,
    outcomes: { 'op:a:200': 'OK', 'op:a:404': 'Not found (NOT_FOUND)', 'op:b:200': 'Listed.' },
    invariants: { V1: 'Totals never go below zero.', V2: 'An order has one owner.' },
    cases: { 'C-1': { t: 'one', r: 'r1', e: 'e1' }, 'C-2': { t: 'two', r: 'r2', e: 'e2' }, 'C-3': { t: 'three', r: 'r3', e: 'e3' }, 'C-4': { t: 'four', r: 'r4', e: 'e4' }, 'C-5': { t: 'five', r: 'r5', e: 'e5' } },
    generated: ['h1', 'h1', 'h2'],
    probes: ['p1'],
    freedoms: { boundary: ['ids are free'], variablePaths: ['$..id'], uiVariableText: [], regex: ['^a$'], subset: ['C-1'], exempt: [], matchers: { '$type uuid': 2, '$any': 1 } },
    deferred: { 'G-1': 'Export to PDF — later (DEC002)', 'G-2': 'Dark mode' },
    decisions: ['DEC001'],
  };
  const now = JSON.parse(JSON.stringify(base));
  now.outcomes['op:a:404'] = 'Gone (NOT_FOUND)';
  now.outcomes['op:c:201'] = 'Created.';
  delete now.outcomes['op:b:200'];
  now.invariants.V2 = 'An order has exactly one owner.';
  now.invariants.V3 = 'A paid order is never deleted.';
  delete now.invariants.V1;
  now.cases['C-1'].r = 'r1b';
  now.cases['C-2'].e = 'e2b';
  now.cases['C-3'] = { t: 'three', r: 'r3b', e: 'e3b' };
  now.cases['C-4'].t = 'four, retitled';
  delete now.cases['C-5'];
  now.cases['C-6'] = { t: 'six', r: 'r6', e: 'e6' };
  now.generated = ['h1', 'h2', 'h3'];
  now.probes = [];
  now.freedoms.variablePaths = ['$..id', '$.detail'];
  now.freedoms.regex = [];
  now.freedoms.matchers = { '$type uuid': 3 };
  now.deferred = { 'G-1': 'Export to PDF — later (DEC002)', 'G-3': 'Offline mode' };

  const d = PV.compare(base, now);
  assert.equal(d.recorded, true);
  assert.deepEqual(d.outcomes, { added: [{ key: 'op:c:201', words: 'Created.' }], removed: [{ key: 'op:b:200', words: 'Listed.' }], changed: [{ key: 'op:a:404', was: 'Not found (NOT_FOUND)', now: 'Gone (NOT_FOUND)' }] });
  assert.deepEqual([ids(d.invariants.added), ids(d.invariants.changed), ids(d.invariants.removed)], [['V3'], ['V2'], ['V1']]);
  assert.deepEqual(d.cases.changed, [
    { id: 'C-1', title: 'one', what: 'what it sends' },
    { id: 'C-2', title: 'two', what: 'what it expects' },
    { id: 'C-3', title: 'three', what: 'what it sends and what it expects' },
  ], 'a new title alone is no change to a case');
  assert.deepEqual([ids(d.cases.added), ids(d.cases.removed)], [['C-6'], ['C-5']]);
  assert.deepEqual([d.generated, d.probes], [{ added: 1, removed: 1 }, { added: 0, removed: 1 }], 'contents, counted as often as they occur');
  assert.deepEqual([d.freedoms.variablePaths, d.freedoms.regex], [{ added: ['$.detail'], removed: [] }, { added: [], removed: ['^a$'] }]);
  assert.deepEqual(d.freedoms.matchers, [{ kind: '$any', was: 1, now: 0 }, { kind: '$type uuid', was: 2, now: 3 }]);
  assert.deepEqual([ids(d.deferred.added), ids(d.deferred.removed), d.deferred.changed], [['G-3'], ['G-2'], []]);
  assert.deepEqual(PV.counts(d), { outcomes: [1, 1, 1], invariants: [1, 1, 1], cases: [1, 3, 1], generated: [1, 0, 1], probes: [0, 0, 1], freedoms: [1, 2, 1], deferred: [1, 0, 1] });
  const same = PV.compare(base, JSON.parse(JSON.stringify(base)));
  assert.deepEqual(Object.values(PV.counts(same)), Array(7).fill([0, 0, 0]));

  // A lock of an earlier pipeline: its outcome keys at most. No words to call reworded, no other part to speak of.
  const older = PV.compare(PV.legacy({ outcomes: ['op:a:200', 'op:a:404', 'op:b:200'] }), now);
  assert.equal(older.recorded, false);
  assert.deepEqual([ids(older.outcomes.added), older.outcomes.changed, ids(older.outcomes.removed)], [['op:c:201'], [], ['op:b:200']]);
  assert.deepEqual([older.invariants, older.cases, older.generated, older.probes, older.freedoms, older.deferred], [null, null, null, null, null, null]);
  assert.deepEqual(PV.counts(PV.compare(PV.legacy({}), now)), { outcomes: null, invariants: null, cases: null, generated: null, probes: null, freedoms: null, deferred: null });
});

test('record: a case is known by what it sends and what it expects, however its file writes them; shown() is what a page says', () => {
  const step = (http, expect) => ({ http, expect });
  const input = cases => ({ ops: [], commands: [], cases, specText: '- **V1:** Totals never go below zero.\n- **V2** An order has one owner.\n', cfg: { variablePaths: ['$..id'] }, manifest: {}, asserted: [], items: new Map(), deferred: [{ id: 'G-1', text: 'Export to PDF' }], decisions: ['DEC002', 'DEC001'] });
  const a = PV.record(input([{ id: 'C-1', title: 'one', steps: [step({ method: 'POST', path: '/x', body: { a: 1, b: { c: 2, d: 3 } } }, { status: 201, body: { id: { $type: 'uuid' }, a: 1 } })] }]));
  const b = PV.record(input([{ title: 'one', id: 'C-1', steps: [step({ body: { b: { d: 3, c: 2 }, a: 1 }, path: '/x', method: 'POST' }, { body: { a: 1, id: { $type: 'uuid' } }, status: 201 })] }]));
  assert.deepEqual(a, b, 'the order of keys is not content');
  assert.match(a.cases['C-1'].r, /^[0-9a-f]{10}$/);
  const sends = PV.record(input([{ id: 'C-1', title: 'one', steps: [step({ method: 'POST', path: '/x', body: { a: 2, b: { c: 2, d: 3 } } }, { status: 201, body: { id: { $type: 'uuid' }, a: 1 } })] }]));
  assert.deepEqual([sends.cases['C-1'].r === a.cases['C-1'].r, sends.cases['C-1'].e === a.cases['C-1'].e], [false, true]);
  const expects = PV.record(input([{ id: 'C-1', title: 'one', steps: [step({ method: 'POST', path: '/x', body: { a: 1, b: { c: 2, d: 3 } } }, { status: 200, body: { id: { $type: 'uuid' }, a: 1 } })] }]));
  assert.deepEqual([expects.cases['C-1'].r === a.cases['C-1'].r, expects.cases['C-1'].e === a.cases['C-1'].e], [true, false]);
  assert.deepEqual([a.invariants, a.deferred, a.decisions, a.freedoms.variablePaths, a.freedoms.matchers], [{ V1: 'Totals never go below zero.', V2: 'An order has one owner.' }, { 'G-1': 'Export to PDF' }, ['DEC001', 'DEC002'], ['$..id'], { '$type uuid': 1 }]);
  // A probe and a derived case have positions for ids: they are kept by content.
  const more = PV.record(input([
    { id: 'GEN-001', title: 'probe', probe: true, steps: [step({ method: 'GET', path: '/x' })] },
    { id: 'PROF-001', title: 'derived', tags: ['generated'], derivedFrom: ['profile HTTP-1'], steps: [step({ method: 'GET', path: '/y' }, { status: 404 })] },
  ]));
  assert.deepEqual([Object.keys(more.cases), more.probes.length, more.generated.length], [[], 1, 1]);

  // What a page says: the record without its list of decisions, and what names each changed case.
  const named = { 'C-1': [{ id: 'DEC003', text: 'x', fresh: true }] };
  assert.equal(PV.shown(a, named), PV.shown({ ...a, decisions: ['DEC001', 'DEC002', 'DEC009'] }, named), 'a decision that names no changed case is not on the page');
  assert.notEqual(PV.shown(a, named), PV.shown(a, {}));
  assert.notEqual(PV.shown(a, named), PV.shown({ ...a, deferred: {} }, named));
  assert.equal(PV.stable({ b: 1, a: [2, { d: 1, c: 2 }] }), PV.stable({ a: [2, { c: 2, d: 1 }], b: 1 }));
});
