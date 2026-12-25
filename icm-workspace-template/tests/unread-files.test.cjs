#!/usr/bin/env node
/**
 * Files of the frozen set that nothing reads. A freeze locks specs/contracts/, specs/fixtures/, specs/wireframes/
 * and specs/spec/ whole, and whoever builds from the frozen set reads all of it: a file there that no tool reads
 * and that nothing a tool reads names is part of the spec to them, while no check and no case covers what it says.
 * `sdd.cjs check` names each such file (a warning, in every mode), and `sdd.cjs preview` shows the list to whoever
 * approves the freeze. Black-box: the real CLI with --root against throwaway projects made from the example.
 * Lives outside specs/ so projects created from the template do not copy it.
 *
 *   node --test tests/*.test.cjs
 *
 * What this cannot test: that a file the rule takes for read is read. A command names a path and the rule believes
 * it; whether the hook opens the file is the hook's business. And a file under a name the tools read (a case file an
 * earlier pipeline left in fixtures/cases/) is read as this pipeline's own: what it says is checked, not where it
 * came from.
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
const STATE = 'specs/.sdd/_config/sdd-state.json';
const MANIFEST = 'specs/contracts/manifest.json';
const CONFIG = 'specs/fixtures/oracle.config.json';
const PAGE = 'specs/logs/freeze-preview.html';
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
  const write = (rel, text = '') => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  const sdd = (...args) => {
    const r = spawnSync(process.execPath, [SDD, ...args, '--root', root], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return {
    root,
    at,
    write,
    remove: rel => fs.rmSync(at(rel), { recursive: true, force: true }),
    exists: rel => fs.existsSync(at(rel)),
    read: rel => fs.readFileSync(at(rel), 'utf8'),
    json: rel => JSON.parse(fs.readFileSync(at(rel), 'utf8')),
    append: (rel, text) => fs.appendFileSync(at(rel), text),
    state: s => write(STATE, JSON.stringify(s)),
    sdd,
    /** The warnings of `sdd.cjs check` that name a file nothing reads, one per frozen folder, and the verdict. */
    unread: (...flags) => {
      const r = sdd('check', ...flags);
      return { ...r, warnings: r.out.split('\n').filter(l => /^ {2}⚠ specs\/[a-z]+\/ holds /.test(l)).map(l => l.slice(4)), verdict: (r.out.match(/→ [^\n]+/) || [''])[0] };
    },
    preview: () => { const r = sdd('preview'); assert.equal(r.code, 0, r.out); return r; },
    freeze: (reason = 'Initial freeze', by = 'Wil') => sdd('freeze', '--reason', reason, '--approved-by', by),
  };
}

/** The example with the template's pipeline at the end of Stage 03: a backend service, nothing frozen. */
function fresh() {
  const w = workspace(tmp('sdd-unread-'));
  fs.cpSync(EXAMPLE, w.at('specs'), { recursive: true });
  fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), w.at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });
  w.state({ projectType: 'backend-service', lastCompletedStep: 3, stepName: '03_hardening' });
  return w;
}

/** The same with screens: a fullstack app with one captured wireframe, its setup module and a UI spec. */
function screens() {
  const w = fresh();
  w.write(MANIFEST, JSON.stringify({ ...w.json(MANIFEST), projectType: 'fullstack-app', interfaces: ['http', 'browser'], notApplicable: { storage: 'no object storage in this slice' } }, null, 2));
  w.state({ projectType: 'fullstack-app', lastCompletedStep: 3, stepName: '03_hardening' });
  w.write('specs/DESIGN.md', '# Design\n\n## Approved Wireframes\n- [notes](wireframes/notes.html)\n\n![palette](wireframes/palette.png)\n');
  w.write('specs/fixtures/ui/playwright.config.ts', 'export default { retries: 0 };\n');
  w.write('specs/fixtures/ui/notes.spec.ts', "// covers: screen:notes, op:listNotes:200\nimport { open } from './helpers/page';\n");
  w.write('specs/fixtures/ui/helpers/page.ts', 'export const open = async () => {};\n');
  w.write('specs/wireframes/notes.html', '<!doctype html><title>Notes</title><link rel="stylesheet" href="tokens.css"><main data-testid="notes"><h1>Notes</h1><img src="img/logo.svg" alt="Notes"></main>\n');
  w.write('specs/wireframes/notes.aria.json', JSON.stringify({ name: 'notes', path: '/notes', testids: ['notes'], aria: '- heading "Notes" [level=1]' }, null, 2) + '\n');
  w.write('specs/wireframes/notes.capture.json', JSON.stringify({ name: 'notes', url: 'http://127.0.0.1:3000/notes', entry: '/notes', path: '/notes', setup: 'specs/wireframes/notes.setup.cjs', wait: null, viewport: { width: 1280, height: 800 }, reset: true, testids: ['notes'], covers: [], capturedAt: '2026-12-22T10:00:00.000Z' }, null, 2) + '\n');
  w.write('specs/wireframes/notes.setup.cjs', "const login = require('./support/login');\nmodule.exports = async page => { await login(page); };\n");
  w.write('specs/wireframes/support/login.cjs', "const users = require('../../fixtures/support/users.json');\nmodule.exports = async page => { await page.fill('[name=user]', users[0]); };\n");
  w.write('specs/fixtures/support/users.json', '["ana"]\n');
  w.write('specs/wireframes/tokens.css', ':root { --ink: #111; }\n');
  w.write('specs/wireframes/img/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  w.write('specs/wireframes/palette.png', 'png');
  return w;
}

const LOCKED = n => `A freeze locks ${n === 1 ? 'it' : 'them'} and whoever builds from the frozen set reads ${n === 1 ? 'it' : 'them'} as part of the spec, while no check and no case covers what ${n === 1 ? 'it says' : 'they say'}.`;
const READ_IN_FIXTURES = 'The oracle reads oracle.config.json, cases/*.json, seed/ and adapters/ (ui/ only where the project has the browser interface), and a file or folder that a command of the configuration or of a case names by its path.';
const READ_IN_WIREFRAMES = 'The tools read <name>.html, <name>.aria.json and <name>.capture.json directly in the folder, the setup module a capture record names, and a file a wireframe or DESIGN.md names by its path.';

test('a project as the stages write it has nothing to report: the example, and a project with screens, a setup module and what it requires', () => {
  const w = fresh();
  const plain = w.unread();
  assert.equal(plain.code, 0, plain.out);
  assert.equal(plain.verdict, '→ PASS (0 warning(s))', plain.out);

  // Seed data, an adapter, and git's own files in folders that hold nothing else: read whole, or no text at all.
  w.write('specs/fixtures/seed/notes.sql', 'INSERT INTO notes (id, title) VALUES (1, \'Milk\');\n');
  w.write('specs/fixtures/seed/more/notes.json', '[]\n');
  w.write('specs/fixtures/adapters/run.cjs', 'process.stdout.write("{}");\n');
  w.write('specs/spec/.gitkeep');
  w.write('specs/wireframes/.gitkeep');
  w.write('specs/fixtures/.gitignore', '*.log\n');
  w.write('specs/contracts/.gitattributes', '*.yaml text eol=lf\n');
  assert.equal(w.unread().verdict, '→ PASS (0 warning(s))');

  // With screens: the wireframe and its two records, the setup module the record names, the module that one requires
  // and the data file required from there, the style sheet and the image the wireframe refers to, the image
  // DESIGN.md shows, and everything under fixtures/ui/.
  const ui = screens();
  const r = ui.unread();
  assert.deepEqual(r.warnings, [], r.out);
});

test('a file that nothing reads is named with its folder, what is read there and what to do with it; the check still passes', () => {
  const w = fresh();
  w.write('specs/contracts/old-schema.sql', 'CREATE TABLE notes_v1 (id int);\n');
  w.write('specs/fixtures/golden.json', '{}\n');
  w.write('specs/fixtures/api/old-case.json', '{}\n');
  w.write('specs/fixtures/cases/notes.txt', 'which cases are still to write\n');
  w.write('specs/fixtures/ui/old.spec.ts', '// covers: screen:notes\n');
  w.write('specs/wireframes/old.html', '<!doctype html><title>Notes</title>\n');
  w.write('specs/spec/flow.png', 'png');
  const r = w.unread();
  assert.equal(r.code, 0, 'a warning: nothing is refused');
  assert.equal(r.verdict, '→ PASS (4 warning(s))', r.out);
  assert.deepEqual(r.warnings, [
    'specs/contracts/ holds 1 file that the manifest does not declare: old-schema.sql. A freeze locks it and whoever builds from the frozen set reads it as a contract, while no check and no case covers what it says (a spec-only author is given every file of this folder). Declare it in manifest.artifacts under its key, or take it out of the frozen folders',
    `specs/fixtures/ holds 4 files that nothing reads: api/old-case.json, cases/notes.txt, golden.json, ui/old.spec.ts. ${READ_IN_FIXTURES} ${LOCKED(4)} Move each to where it is read, name it in the command that uses it, or take it out of the frozen folders`,
    `specs/wireframes/ holds 1 file and the project has no browser interface: old.html. No build is compared with a wireframe there. ${LOCKED(1)} If the project has screens, its type and manifest.interfaces say so; if not, take it out of the frozen folders`,
    `specs/spec/ holds 1 file that is no module (*.md) and that neither the spec text nor DESIGN.md names: flow.png. ${LOCKED(1)} Name it where the spec uses it, or take it out of the frozen folders`,
  ]);
  // The check of the contracts alone says it too: the files are there whatever is being checked.
  assert.deepEqual(w.unread('--contracts').warnings, r.warnings);

  // Several in a folder of contracts, and more than a line holds: the first eight by name, and how many there are.
  w.write('specs/contracts/notes/README.md', 'how the contracts were derived\n');
  for (let i = 1; i <= 7; i++) w.write(`specs/fixtures/old/case-${i}.json`, '{}\n');
  const more = w.unread().warnings;
  assert.ok(more[0].startsWith('specs/contracts/ holds 2 files that the manifest does not declare: notes/README.md, old-schema.sql. A freeze locks them and whoever builds from the frozen set reads them as contracts, while no check and no case covers what they say (a spec-only author is given every file of this folder). Declare each in manifest.artifacts under its key, or take it out of the frozen folders'), more[0]);
  assert.ok(more[1].startsWith('specs/fixtures/ holds 11 files that nothing reads: api/old-case.json, cases/notes.txt, golden.json, old/case-1.json, old/case-2.json, old/case-3.json, old/case-4.json, old/case-5.json, … (11 in all). The oracle reads'), more[1]);

  // Each is settled by declaring it or taking it away; a manifest that cannot be read declares nothing.
  for (const f of ['specs/contracts/old-schema.sql', 'specs/contracts/notes', 'specs/fixtures/golden.json', 'specs/fixtures/api', 'specs/fixtures/old', 'specs/fixtures/cases/notes.txt', 'specs/fixtures/ui', 'specs/wireframes', 'specs/spec']) w.remove(f);
  assert.equal(w.unread().verdict, '→ PASS (0 warning(s))');
  const manifest = w.read(MANIFEST);
  w.write(MANIFEST, '{ not json');
  const broken = w.unread();
  assert.equal(broken.code, 1, 'the manifest itself is the error');
  assert.match(broken.warnings[0], /^specs\/contracts\/ holds 4 files that the manifest does not declare: errors\.json, openapi\.yaml, schema\.sql, statecharts\.json\./);
  w.write(MANIFEST, manifest);
});

test('a file is read when a command, the spec or a script that is read names it; a contract only when the manifest declares it', () => {
  const w = fresh();
  // A command of the configuration: a script by its path, a folder by a pattern in it, a path as Windows writes it.
  const cfg = w.json(CONFIG);
  cfg.hooks.seed = { cmd: 'node', args: ['specs/fixtures/hooks/seed.cjs', '--from', 'specs/fixtures/inputs/*.csv', '--also', 'specs\\fixtures\\win\\data.sql', '--all', 'specs/fixtures/', '--schema', 'specs/contracts/old-schema.sql'] };
  w.write(CONFIG, JSON.stringify(cfg, null, 2) + '\n');
  w.write('specs/fixtures/hooks/seed.cjs', "const db = require('./db');\nmodule.exports = db;\n");
  w.write('specs/fixtures/hooks/db.cjs', "module.exports = require('./conn.json');\n");
  w.write('specs/fixtures/hooks/conn.json', '{}\n');
  w.write('specs/fixtures/hooks/notes.txt', 'left beside the hook\n');
  w.write('specs/fixtures/inputs/a.csv', 'a\n');
  w.write('specs/fixtures/inputs/deep/b.csv', 'b\n');
  w.write('specs/fixtures/win/data.sql', 'SELECT 1;\n');
  w.write('specs/fixtures/loose.txt', 'the command above names the whole folder, which declares no file of it\n');
  // The command of a `run` step: the one place a case names a file it runs with.
  const create = w.json('specs/fixtures/cases/create.json');
  const c10 = create.cases.find(c => c.id === 'NOTE-010');
  create.cases.push({ ...JSON.parse(JSON.stringify(c10)), id: 'NOTE-090', title: 'Counted by a tool', steps: [...JSON.parse(JSON.stringify(c10.steps)), { run: { cmd: 'node', args: ['specs/fixtures/tools/count.cjs'] }, expect: { exitCode: 0 } }] });
  w.write('specs/fixtures/cases/create.json', JSON.stringify(create, null, 2) + '\n');
  w.write('specs/fixtures/tools/count.cjs', 'process.exit(0);\n');
  // The spec: a picture it shows, a sample it points to. It names a contract too, which declares nothing.
  w.append('specs/SPEC.md', '\n![flow](spec/img/flow.png)\n\nThe import format is shown in `fixtures/samples/import.csv`; the earlier schema was `contracts/old-schema.sql`.\n');
  w.write('specs/spec/img/flow.png', 'png');
  w.write('specs/spec/img/unused.png', 'png');
  w.write('specs/fixtures/samples/import.csv', 'title,body\n');
  w.write('specs/contracts/old-schema.sql', 'CREATE TABLE notes_v1 (id int);\n');

  const r = w.unread();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.warnings.map(x => x.slice(0, x.indexOf('. '))), [
    'specs/contracts/ holds 1 file that the manifest does not declare: old-schema.sql',
    'specs/fixtures/ holds 2 files that nothing reads: hooks/notes.txt, loose.txt',
    'specs/spec/ holds 1 file that is no module (*.md) and that neither the spec text nor DESIGN.md names: img/unused.png',
  ], r.out);

  // The manifest declares it (as the schema of the project, here in place of the one it had): it is a contract, and checked as one.
  const m = w.json(MANIFEST);
  w.write(MANIFEST, JSON.stringify({ ...m, artifacts: { ...m.artifacts, schema: 'schema.sql' } }, null, 2));
  fs.renameSync(w.at('specs/contracts/old-schema.sql'), w.at('specs/contracts/schema.sql'));
  w.remove('specs/fixtures/hooks/notes.txt');
  w.remove('specs/fixtures/loose.txt');
  w.remove('specs/spec/img/unused.png');
  assert.deepEqual(w.unread().warnings, []);
});

test('with screens: the wireframes folder is read flat, an unnamed file in it is not, and without the browser interface no screen is read at all', () => {
  const w = screens();
  w.write('specs/wireframes/old/notes.html', '<!doctype html><title>Notes, as they were</title>\n');
  w.write('specs/wireframes/notes.png', 'png');
  w.write('specs/wireframes/orphan.setup.cjs', 'module.exports = async () => {};\n');
  w.write('specs/fixtures/ui/extra/data.json', '{}\n');
  const r = w.unread();
  assert.deepEqual(r.warnings, [
    `specs/wireframes/ holds 3 files that nothing reads: notes.png, old/notes.html, orphan.setup.cjs. ${READ_IN_WIREFRAMES} ${LOCKED(3)} Put each where it is read, or take it out of the frozen folders`,
  ], r.out);
  // A capture record names the module: it is the setup of a screen.
  const rec = w.json('specs/wireframes/notes.capture.json');
  w.write('specs/wireframes/notes.capture.json', JSON.stringify({ ...rec, setup: 'specs/wireframes/orphan.setup.cjs' }, null, 2) + '\n');
  const moved = w.unread().warnings;
  assert.equal(moved.length, 2, moved.join('\n'));
  assert.match(moved[1], /^specs\/wireframes\/ holds 4 files that nothing reads: notes\.png, notes\.setup\.cjs, old\/notes\.html, support\/login\.cjs\./, 'and the one it named before is no longer read, nor what that one required');
  assert.match(moved[0], /^specs\/fixtures\/ holds 1 file that nothing reads: support\/users\.json\. The oracle reads oracle\.config\.json, cases\/\*\.json, seed\/ and adapters\/, ui\/, and a file or folder that a command/);
  w.write('specs/wireframes/notes.capture.json', JSON.stringify(rec, null, 2) + '\n');
  // A setup module may lie among the fixtures (ui-capture.cjs says so): the record that names it makes it read there too.
  fs.renameSync(w.at('specs/wireframes/orphan.setup.cjs'), w.at('specs/fixtures/orphan.setup.cjs'));
  assert.match(w.unread().warnings[0], /^specs\/fixtures\/ holds 1 file that nothing reads: orphan\.setup\.cjs\./);
  w.write('specs/wireframes/empty.html', '<!doctype html><title>No notes</title>\n');
  w.write('specs/wireframes/empty.capture.json', JSON.stringify({ ...rec, name: 'empty', setup: 'specs/fixtures/orphan.setup.cjs' }, null, 2) + '\n');
  assert.deepEqual(w.unread().warnings.map(x => x.slice(0, x.indexOf('. '))), ['specs/wireframes/ holds 2 files that nothing reads: notes.png, old/notes.html']);
  w.remove('specs/wireframes/empty.html');
  w.remove('specs/wireframes/empty.capture.json');
  w.remove('specs/fixtures/orphan.setup.cjs');

  // The same files in a project that declares no browser interface: no build is compared with a screen, whatever names it.
  const m = w.json(MANIFEST);
  const { notApplicable, ...rest } = m;
  w.write(MANIFEST, JSON.stringify({ ...rest, projectType: 'backend-service', interfaces: ['http'] }, null, 2));
  const none = w.unread().warnings;
  assert.equal(none.length, 2, none.join('\n'));
  assert.match(none[0], /^specs\/fixtures\/ holds 5 files that nothing reads: support\/users\.json, ui\/extra\/data\.json, ui\/helpers\/page\.ts, ui\/notes\.spec\.ts, ui\/playwright\.config\.ts\. The oracle reads oracle\.config\.json, cases\/\*\.json, seed\/ and adapters\/ \(ui\/ only where the project has the browser interface\), /, 'the UI specs, and the data only a setup module required');
  assert.match(none[1], /^specs\/wireframes\/ holds 10 files and the project has no browser interface: img\/logo\.svg, notes\.aria\.json, notes\.capture\.json, notes\.html, notes\.png, notes\.setup\.cjs, old\/notes\.html, palette\.png, … \(10 in all\)\. No build is compared with a wireframe there\. /, 'also the picture DESIGN.md shows and the wireframe it links');
});

test('in a draft too (check --spec): what lies in the frozen folders before Stage 03 is named, with no manifest to declare a contract', () => {
  const w = workspace(tmp('sdd-unread-'));
  fs.cpSync(path.join(TEMPLATE, 'specs/.sdd'), w.at('specs/.sdd'), { recursive: true, filter: f => !/sdd-state\.json$/.test(f) });
  w.write('specs/SPEC.md', fs.readFileSync(path.join(EXAMPLE, 'SPEC.md'), 'utf8'));
  w.state({ projectType: 'backend-service', lastCompletedStep: 1, stepName: '01_brainstorming' });
  assert.deepEqual(w.unread('--spec').warnings, [], 'a draft with nothing in the frozen folders');

  // What an adopted project or an earlier pipeline left there.
  w.write('specs/contracts/openapi.yaml', 'openapi: 3.0.0\n');
  w.write('specs/fixtures/golden.json', '{}\n');
  w.write('specs/fixtures/api/create.json', '{}\n');
  w.write('specs/fixtures/cases/old.json', '{ "cases": [] }\n');
  w.write('specs/wireframes/notes.html', '<!doctype html><title>Notes</title>\n');
  const r = w.unread('--spec');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /sdd check --spec \(draft\)/);
  assert.deepEqual(r.warnings, [
    'specs/contracts/ holds 1 file and no manifest.json to declare it: openapi.yaml. Contracts are written in Stage 03, against the accepted prototype, and a file that is there before is an input to that stage. Before the freeze, replace it by what the stage writes and declare it in the manifest, or take it out of the frozen folders',
    // cases/old.json lies where the oracle reads: it is read as a case file of this pipeline, and Stage 04 replaces it.
    `specs/fixtures/ holds 2 files that nothing reads: api/create.json, golden.json. ${READ_IN_FIXTURES} ${LOCKED(2)} Move each to where it is read, name it in the command that uses it, or take it out of the frozen folders`,
    `specs/wireframes/ holds 1 file and the project has no browser interface: notes.html. No build is compared with a wireframe there. ${LOCKED(1)} If the project has screens, its type and manifest.interfaces say so; if not, take it out of the frozen folders`,
  ]);

  // A project type with screens, by the state alone (there is no manifest yet): its wireframes are read, flat.
  w.state({ projectType: 'fullstack-app', lastCompletedStep: 1, stepName: '01_brainstorming' });
  w.write('specs/wireframes/old/notes.html', '<!doctype html><title>Notes</title>\n');
  const ui = w.unread('--spec').warnings;
  assert.equal(ui.length, 3);
  assert.match(ui[1], /seed\/ and adapters\/, ui\/, and a file or folder/);
  assert.match(ui[2], /^specs\/wireframes\/ holds 1 file that nothing reads: old\/notes\.html\. The tools read <name>\.html/);
  // And a state that names no type yet: nothing says the project has screens.
  w.state({ projectType: '', lastCompletedStep: 0, stepName: '00_backprop' });
  assert.match(w.unread('--spec').warnings[2], /^specs\/wireframes\/ holds 2 files and the project has no browser interface: notes\.html, old\/notes\.html\./);
});

test('the freeze page names them to whoever approves: on a first freeze, where nothing else differs and on a later one; the freeze is not refused', () => {
  const w = fresh();
  const clean = w.preview();
  assert.doesNotMatch(clean.out, /read by no tool/);
  assert.doesNotMatch(w.read(PAGE), /Locked without being read|would be locked without being read/);

  w.write('specs/fixtures/golden.json', '{}\n');
  const first = w.preview();
  assert.match(first.out, /^Freeze preview: first freeze, lock v1 — Notes Service\n[^\n]+\n {2}⚠ 1 file in the folders this freeze locks is read by no tool: specs\/fixtures\/golden\.json — whoever builds from the frozen set reads it as part of the spec, and no check and no case covers what it says \(`sdd\.cjs check` says where each belongs\)\nWrote specs\/logs\/freeze-preview\.html/);
  const html = w.read(PAGE);
  const flat = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(flat.includes('Locked without being read 1 file in the folders this freeze locks is read by no tool. Whoever builds from the frozen set reads it as part of the spec, and no check and no case covers what it says. node specs/.sdd/scripts/sdd.cjs check says where each belongs; one that belongs nowhere is taken out of these folders before the freeze. specs/fixtures/golden.json '), flat.slice(flat.indexOf('Locked without'), flat.indexOf('Locked without') + 500));
  assert.match(flat, /Before you approve First freeze\.[^<]*1 file would be locked without being read : named further down, under that heading\./, 'said at the top of the page too');
  assert.match(flat, /sdd\.cjs check passes, 1 warning/);
  assert.deepEqual(w.json('specs/logs/freeze-preview.json').unread, ['specs/fixtures/golden.json']);

  // A warning: the freeze goes through, and the page kept with the lock says what was locked unread.
  const f = w.freeze();
  assert.equal(f.code, 0, f.out);
  assert.ok(Object.keys(w.json(LOCK).files).includes('specs/fixtures/golden.json'));
  assert.match(w.read('specs/logs/freeze-v1.html'), /<h2>Locked without being read<\/h2>/);
  assert.deepEqual(w.json('specs/logs/freeze-v1.json').unread, ['specs/fixtures/golden.json']);

  // On the intact lock the page still says it: the file is there.
  const same = w.preview();
  assert.match(same.out, /^Freeze preview: nothing differs from lock v1 — Notes Service\n[^\n]+\n {2}⚠ 1 file in the folders this freeze locks is read by no tool: specs\/fixtures\/golden\.json — /);

  // A later freeze: more of them, by name up to six.
  for (let i = 1; i <= 7; i++) w.write(`specs/fixtures/old/case-${i}.json`, '{}\n');
  const later = w.preview();
  assert.match(later.out, /^Freeze preview: lock v1 → v2 — Notes Service\n/);
  assert.match(later.out, /\n {2}⚠ 8 files in the folders this freeze locks are read by no tool: specs\/fixtures\/golden\.json, specs\/fixtures\/old\/case-1\.json, specs\/fixtures\/old\/case-2\.json, specs\/fixtures\/old\/case-3\.json, specs\/fixtures\/old\/case-4\.json, specs\/fixtures\/old\/case-5\.json, … — whoever builds from the frozen set reads them as part of the spec, and no check and no case covers what they say /);
  assert.equal((w.read(PAGE).match(/<li>specs\/fixtures\/[^<]+<\/li>/g) || []).length >= 8, true, 'the page names every one');

  // Taken out: the page of the frozen set as it is now says nothing of them.
  w.remove('specs/fixtures/golden.json');
  w.remove('specs/fixtures/old');
  const gone = w.preview();
  assert.doesNotMatch(gone.out, /read by no tool/);
  assert.doesNotMatch(w.read(PAGE), /Locked without being read/);
  assert.equal(w.freeze('The files nothing reads are out').code, 0);
  assert.equal(w.sdd('verify').code, 0);
});

test('a proof build is given such a file with the rest of the frozen set, and there the warning says who settles it', () => {
  const w = fresh();
  w.write('specs/fixtures/golden.json', '{}\n');
  w.write('specs/contracts/old-schema.sql', 'CREATE TABLE notes_v1 (id int);\n');
  w.preview();
  assert.equal(w.freeze().code, 0);
  const dir = path.join(tmp('sdd-unread-b-'), 'eqb');
  const e = w.sdd('export', dir);
  assert.equal(e.code, 0, e.out);
  const b = workspace(dir);
  assert.deepEqual([b.exists('specs/fixtures/golden.json'), b.exists('specs/contracts/old-schema.sql')], [true, true], 'the frozen set is copied whole, read or not');
  const SETTLED = 'This workspace is a proof build and its frozen set is a copy: nothing is changed here, the main workspace settles it (Stage 00 there)';
  const r = b.unread();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.warnings, [
    `specs/contracts/ holds 1 file that the manifest does not declare: old-schema.sql. A freeze locks it and whoever builds from the frozen set reads it as a contract, while no check and no case covers what it says (a spec-only author is given every file of this folder). ${SETTLED}`,
    `specs/fixtures/ holds 1 file that nothing reads: golden.json. ${READ_IN_FIXTURES} ${LOCKED(1)} ${SETTLED}`,
  ]);
  // In the main workspace the same two lines end with what to do there.
  assert.deepEqual(w.unread().warnings.map(x => x.slice(x.lastIndexOf('. ') + 2)), [
    'Declare it in manifest.artifacts under its key, or take it out of the frozen folders',
    'Move it to where it is read, name it in the command that uses it, or take it out of the frozen folders',
  ]);
});
