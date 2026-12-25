'use strict';
// Checks that this skill's reference files, its vendored sources and, where the review skill is
// installed beside it, that skill's rubrics and measurements still hold together:
//   node --test scripts/references.test.cjs
// The last three tests read the ux-quality-score skill and are skipped when it is not installed
// beside this one. Nothing is written and nothing outside the two skills is read.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL = path.join(__dirname, '..');
const SOURCES = path.join(SKILL, 'sources');
const UXQ = path.join(SKILL, '..', 'ux-quality-score');
const skip = fs.existsSync(path.join(UXQ, 'judge', 'roles')) ? false : 'the ux-quality-score skill is not installed beside this one';

const read = (rel) => fs.readFileSync(path.join(SKILL, rel), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');
const files = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]));

const routing = read('references/routing.md');
const ownership = read('references/ownership.md');
const standards = read('references/review-standards.md');
const skill = read('SKILL.md');
// Every Markdown file of the skill that is ours: the conductor, the references and the examples.
const OURS = ['SKILL.md', ...files(SKILL, 'references'), ...files(SKILL, 'assets')].filter((f) => f.endsWith('.md'));
const vendored = files(SOURCES).filter((f) => f.endsWith('.md'));

const FAMILY = { A: 'Accessibility', V: 'Visual design', I: 'Interaction', C: 'Content', R: 'Responsive design' };
// The criteria as the standards define them: id, name and the tests under each.
const criteria = standards.split('\n## Major on sight\n')[0].split(/^### /m).slice(1).map((block) => {
  const head = block.match(/^([AVICR]\d+) (.+)\n/);
  return { id: head[1], name: head[2].trim(), tests: block.split(/\n(?=- )/).filter((b) => b.startsWith('- ')) };
});
const ids = new Set(criteria.map((c) => c.id));
// The major-on-sight list of the standards: number, role and criterion of each row.
const onSight = [...standards.split('\n## Major on sight\n')[1].split('\n## Not an issue\n')[0].matchAll(/^\| (\d+) \| (.+?) \| ([A-Za-z ]+?) \| ([AVICR]\d+) \| (.+) \|$/gm)]
  .map((m) => ({ n: Number(m[1]), role: m[3], criterion: m[4], seen: m[5] }));

test('the vendored sources are as their lock records them', () => {
  const run = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'update-sources.cjs'), '--check'], { encoding: 'utf8' });
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  assert.strictEqual(JSON.parse(run.stdout).ok, true);
});

test('every source file the routing table names is there', () => {
  // The table's own key to its short forms: `J/` stands for `jakub/skills/`, and so on.
  const short = Object.fromEntries([...flat(routing).matchAll(/`([A-Z]{1,2}\/)`(?: stands)? for `([^`]+)`/g)].map((m) => [m[1], m[2]]));
  assert.deepStrictEqual(Object.keys(short).sort(), ['E/', 'J/', 'O/', 'OU/']);
  const named = [...routing.matchAll(/`((?:OU|J|E|O)\/[^`\s]+)`/g)].map((m) => m[1]).filter((p) => /\.md$/.test(p));
  assert.ok(named.length > 150, `the routing table names ${named.length} paths; it has been cut short`);
  for (const p of named) {
    const key = Object.keys(short).sort((a, b) => b.length - a.length).find((k) => p.startsWith(k));
    assert.ok(fs.existsSync(path.join(SOURCES, short[key] + p.slice(key.length))), `routing.md names ${p}, which is not under sources/`);
  }
  for (const heading of ['## By what is being built', '## By kind of issue', '## By rubric criterion', '## When nothing matches']) assert.ok(routing.includes(`\n${heading}\n`), `routing.md needs "${heading}"`);
});

test('every source file the ownership table names is there', () => {
  let checked = 0;
  for (const m of ownership.matchAll(/`([a-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)*\/?)`/g)) {
    const p = m[1];
    const rooted = /^(jakub|emil|owl)\//.test(p);
    if (!rooted && !p.endsWith('.md')) continue; // a skill's name, a CSS value, a token
    if (OURS.some((f) => path.basename(f) === p) || p === 'design-decisions.md') continue; // a file of this skill or of the project
    checked++;
    if (rooted) {
      // `emil/animation-performance` is short for `emil/skills/animation-performance`.
      const [source, ...rest] = p.replace(/\/$/, '').split('/');
      const there = [p, [source, 'skills', ...rest].join('/')].some((q) => fs.existsSync(path.join(SOURCES, q)));
      assert.ok(there, `ownership.md names ${p}, which is not under sources/`);
    } else {
      // A file named beside its folder's owner (`forms.md`, `better-ui/animations.md`).
      assert.ok(vendored.some((f) => f === p || f.endsWith(`/${p}`)), `ownership.md names ${p}, and no file under sources/ ends with that`);
    }
  }
  assert.ok(checked > 80, `the ownership table names ${checked} paths; it has been cut short`);
  assert.ok(ownership.includes('\n## Topics no source owns\n'));
});

test('the standards number their criteria in order, and the routing table names the same ones', () => {
  for (const letter of Object.keys(FAMILY)) {
    const own = criteria.filter((c) => c.id[0] === letter).map((c) => c.id);
    assert.ok(own.length >= 8, `${FAMILY[letter]} has ${own.length} criteria`);
    assert.deepStrictEqual(own, own.map((_, i) => `${letter}${i + 1}`), `${FAMILY[letter]}: criteria are ${letter}1 onwards, in order`);
    assert.ok(standards.includes(`\n## ${FAMILY[letter]}\n`), `the standards need a "## ${FAMILY[letter]}" section`);
  }
  const routed = [...routing.matchAll(/^\| ([AVICR]\d+) \| ([^|]+?) \|/gm)].map((m) => `${m[1]} ${m[2].trim()}`);
  assert.deepStrictEqual(routed, criteria.map((c) => `${c.id} ${c.name}`));
});

test('every criterion id used anywhere in the skill is one the standards define', () => {
  for (const file of OURS) {
    for (const m of read(file).matchAll(/(?<![A-Za-z0-9-])([AVICR]\d{1,2})(?![A-Za-z0-9])/g)) assert.ok(ids.has(m[1]), `${file} uses ${m[1]}, which review-standards.md does not define`);
  }
});

test('every test says how it is checked, and every major-on-sight row belongs to a criterion of its role', () => {
  for (const c of criteria) {
    assert.ok(c.tests.length >= 3, `${c.id} has ${c.tests.length} tests`);
    for (const t of c.tests) assert.ok(/\[(script|eyes)\]/.test(t), `${c.id}: a test has no [script] or [eyes] marker: ${flat(t).slice(0, 80)}`);
  }
  assert.ok(onSight.length >= 22);
  assert.deepStrictEqual(onSight.map((r) => r.n), onSight.map((_, i) => i + 1), 'the major-on-sight rows are numbered from 1 with none missing');
  for (const row of onSight) {
    assert.ok(ids.has(row.criterion), `major-on-sight row ${row.n} names ${row.criterion}`);
    assert.strictEqual(row.role, FAMILY[row.criterion[0]], `major-on-sight row ${row.n}: ${row.criterion} is not a criterion of ${row.role}`);
    // How the row can be seen: by a count, by looking at a capture, or only in the running product.
    assert.match(row.seen, /^(Count|Look|Product)\b/, `major-on-sight row ${row.n} does not say how it is seen: ${row.seen}`);
  }
});

test('the example files have the parts the format names, in its order', () => {
  const format = read('references/decisions-format.md');
  // The questions file: the parts of the table under "Where open proposals are kept".
  const parts = [...format.split('\n### Where open proposals are kept\n')[1].split('\n## ')[0].matchAll(/^\| ([A-Z][^|]+?) \| /gm)].map((m) => m[1]).filter((p) => p !== 'Part');
  assert.deepStrictEqual(parts, ['Waiting on the owner', 'Not ready to ask', 'Answered yes', 'Answered no', 'Also waiting, and not for the decisions file']);
  const questions = read('assets/design-questions.example.md');
  assert.deepStrictEqual([...questions.matchAll(/^## (.+)$/gm)].map((m) => m[1]), parts);
  assert.deepStrictEqual([...questions.matchAll(/^### (.+)$/gm)].map((m) => m[1]), ['Style', 'Names', 'One screen', 'Scope'], 'the headings under "Waiting on the owner"');
  // A number is given once: no two questions share one.
  const numbers = [...questions.matchAll(/^(?:#### |- \*\*)(\d+)\. /gm)].map((m) => Number(m[1]));
  assert.deepStrictEqual([...numbers].sort((a, b) => a - b), numbers.map((_, i) => i + 1), 'the questions are numbered from 1 with none twice and none missing');
  for (const item of questions.split(/\n(?=#### )/).slice(1).filter((q) => q.includes('\n- Entry:'))) {
    for (const field of ['Entry', 'Options', 'Recommended', 'Where it shows', 'Meanwhile']) assert.ok(item.includes(`\n- ${field}:`), `a question lacks "${field}": ${item.slice(0, 50)}`);
  }
  // The decisions file: its three parts, the header of Names, and every entry's fields.
  const decisions = read('assets/design-decisions.example.md');
  assert.deepStrictEqual([...decisions.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['Style', 'Names', 'Decisions']);
  const header = '| It is called | Not used for it today | What it is |';
  assert.ok(format.includes(`\n${header}\n`) && decisions.includes(`\n${header}\n`), 'the Names table has the same header in the format and in the example');
  const entries = decisions.split(/\n(?=### D-\d{3} )/).slice(1);
  assert.deepStrictEqual(entries.map((e) => e.slice(4, 9)), entries.map((_, i) => `D-${String(i + 1).padStart(3, '0')}`), 'the entries count up from D-001');
  for (const e of entries) for (const field of ['Date', 'Decision', 'Why', 'Applies to', 'Supersedes']) assert.ok(e.includes(`\n- ${field}:`), `${e.slice(4, 9)} lacks "${field}"`);
});

test('SKILL.md lists every reference and example file, and every file it lists is there', () => {
  const table = skill.slice(skill.indexOf('\n## Reference files\n'), skill.indexOf('\n## The sources\n'));
  const listed = [...table.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]).sort();
  assert.deepStrictEqual(listed, OURS.filter((f) => f !== 'SKILL.md').map((f) => f.split(path.sep).join('/')).sort());
  for (const script of ['scripts/update-sources.cjs', 'scripts/references.test.cjs', 'scripts/names.cjs', 'scripts/names.test.cjs']) assert.ok(skill.includes(script) && fs.existsSync(path.join(SKILL, script)), `SKILL.md and the folder both hold ${script}`);
});

test('a reference to a part of another file names a part that file has', () => {
  // The form used throughout: `routing.md`, "By what is being built".
  const where = (name) => (name === 'SKILL.md' ? 'SKILL.md' : `references/${name.replace(/^references\//, '')}`);
  let checked = 0;
  for (const file of OURS) {
    for (const m of flat(read(file)).matchAll(/`((?:references\/)?[a-zA-Z-]+\.md)`, "([^"]+)"/g)) {
      const target = where(m[1]);
      if (!fs.existsSync(path.join(SKILL, target))) continue; // a file of the project, such as its decisions file
      checked++;
      assert.ok(flat(read(target)).includes(m[2]), `${file} points to "${m[2]}" in ${target}, which has no such part`);
    }
  }
  assert.ok(checked >= 10, `only ${checked} such references were found; the pattern no longer matches how they are written`);
});

// ---------------------------------------------------------------- with the review skill beside it

// A rubric's criteria (- **A1** Name: ...), the tests under each, and its major-on-sight list.
function rubrics() {
  const out = { criteria: [], onSight: [], versions: new Set() };
  for (const f of fs.readdirSync(path.join(UXQ, 'judge', 'roles')).filter((x) => x.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(UXQ, 'judge', 'roles', f), 'utf8');
    out.versions.add((text.match(/^Rubric version: (\S+)$/m) || [])[1]);
    let current = null;
    for (const line of text.split('\n')) {
      const head = line.match(/^- \*\*([A-Z]\d+)\*\* ([^:]+):/);
      if (head) { current = { id: head[1], name: head[2].trim(), tests: 0 }; out.criteria.push(current); } else if (current && /^ {2}- /.test(line)) current.tests++;
      else if (/^\S/.test(line)) current = null;
    }
    const list = (text.split('\n## Major on sight\n')[1] || '').split('\n## ')[0];
    for (const item of list.split('\n').filter((l) => l.startsWith('- '))) {
      const found = item.match(/\(([AVICR]\d+)[;)]/);
      assert.ok(found, `${f}: a major-on-sight item names no criterion: ${item.slice(0, 70)}`);
      out.onSight.push({ file: f, criterion: found[1], text: item.slice(2) });
    }
  }
  return out;
}

test('the review rubrics carry the same criteria under the same ids and names, with no more tests than the standards', { skip }, () => {
  const r = rubrics();
  assert.strictEqual(r.versions.size, 1, `one rubric version, found ${[...r.versions].join(', ')}`);
  const major = (routing.match(/rubric version (\d+)/) || [])[1];
  assert.strictEqual([...r.versions][0].split('.')[0], major, `routing.md says rubric version ${major}`);
  const theirs = r.criteria.filter((c) => FAMILY[c.id[0]]); // the specialists; the user role has criteria of its own
  const byId = (list) => list.map((c) => `${c.id} ${c.name}`).sort();
  assert.deepStrictEqual(byId(theirs), byId(criteria));
  for (const c of theirs) {
    const here = criteria.find((x) => x.id === c.id).tests.length;
    assert.ok(c.tests <= here, `${c.id}: the rubric has ${c.tests} tests and the standards ${here}. A test a reviewer is given belongs in the standards too`);
  }
});

test('everything a rubric holds at major on sight has a row in the standards\' list', { skip }, () => {
  const count = (list) => list.reduce((n, x) => ({ ...n, [x.criterion]: (n[x.criterion] || 0) + 1 }), {});
  const theirs = count(rubrics().onSight);
  const ours = count(onSight);
  for (const [criterion, n] of Object.entries(theirs)) {
    assert.ok((ours[criterion] || 0) >= n, `the rubrics hold ${n} failure(s) under ${criterion} at major on sight and the standards' list has ${ours[criterion] || 0}. A worker would hand back what a reviewer must grade major`);
  }
});

test('every measurement the standards quote is one the capture writes', { skip }, () => {
  const facts = fs.readFileSync(path.join(UXQ, 'scripts', 'page-facts.js'), 'utf8');
  const quoted = new Set();
  for (const text of [standards, skill]) for (const m of text.matchAll(/`((?:styles|layout|targets|pictures|words|text|labels|structure|links)\.[a-z0-9_.]+)`/g)) quoted.add(m[1]);
  assert.ok(quoted.size >= 15, `only ${quoted.size} measurement names were found in the standards`);
  for (const name of quoted) {
    // `words.of_which.running_text`: each part after the first is a key the page script writes.
    for (const key of name.split('.').slice(1)) assert.ok(new RegExp(`\\b${key}\\b`).test(facts), `the standards quote ${name}; page-facts.js writes no "${key}"`);
  }
});
