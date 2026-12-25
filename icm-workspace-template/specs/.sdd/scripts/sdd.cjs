#!/usr/bin/env node
'use strict';
/**
 * sdd.cjs — SDD pipeline gatekeeper. Zero dependencies (Node.js >= 18).
 *
 *   node specs/.sdd/scripts/sdd.cjs status
 *   node specs/.sdd/scripts/sdd.cjs check [--contracts]
 *   node specs/.sdd/scripts/sdd.cjs preview [--open]
 *   node specs/.sdd/scripts/sdd.cjs freeze --reason "<why>" --approved-by "<who>"
 *   node specs/.sdd/scripts/sdd.cjs verify
 *   node specs/.sdd/scripts/sdd.cjs transition --completed <stage> [--resume <stage>] [--project-type <t>] [--note "<text>"]
 *   node specs/.sdd/scripts/sdd.cjs readiness
 *   node specs/.sdd/scripts/sdd.cjs proof-facts [--json]
 *   node specs/.sdd/scripts/sdd.cjs approvals [--install <agent>]
 *   node specs/.sdd/scripts/sdd.cjs cites ["<citation>"]
 *   node specs/.sdd/scripts/sdd.cjs phases [--tick]
 *   node specs/.sdd/scripts/sdd.cjs export <dir> [--update]
 *   node specs/.sdd/scripts/sdd.cjs export --predictor <dir> --requests <dir|file> [--predictions <dir>[,<dir>…]] [--update]
 *   node specs/.sdd/scripts/sdd.cjs import --predictor <dir> --out <dir> [--author "<who wrote it>"]
 *
 * Global flag: --root <project-dir> (default: three levels above this script).
 */
const fs = require('fs');
const path = require('path');
const L = require('./sdd-lib.cjs');
const PR = require('./predictor.cjs');
const AP = require('./approvals.cjs');
const PG = require('./page.cjs');
const PV = require('./preview.cjs');
const AG = require('./agenda.cjs');
const DM = require('./demo.cjs');

const USAGE = `Usage:
  sdd.cjs status                         Current stage, lock, evidence, and the next stage's exit gates
  sdd.cjs check [--contracts | --spec]   Validate contracts (+ fixtures, coverage, phases unless --contracts);
                                         --spec: the SPEC.md draft only, before contracts exist (Stages 01–02:
                                         placeholders and unfilled sections are reported, never errors).
                                         Every mode names a file of the frozen folders that nothing reads
  sdd.cjs preview [--open]             Before a freeze: what it locks, in the user's terms, as one self-contained page
                                         (specs/logs/freeze-preview.html): every operation with its outcomes in words,
                                         the rules, the screens, what may differ, the deferred gaps, and what was added,
                                         changed or removed since the last lock. --open shows it in a browser
  sdd.cjs freeze --reason R --approved-by U   Lock the frozen set (refused unless check passes and "sdd.cjs preview"
                                         wrote the page of this exact content). It records the user's approval:
                                         "freeze" comes right after the script (sdd.cjs approvals)
  sdd.cjs verify                         Exit 1 if any frozen file changed since the last freeze
  sdd.cjs transition --completed S [--resume S] [--project-type T] [--note N] [--override DECnnn]
                     [--approved-by U] [--release]
                                         Record a completed stage; refused unless it is the next stage
                                         (or --override cites a DECISION_LOG entry) and its exit gates pass.
                                         02 needs --approved-by (the user who accepted the prototype) and is
                                         written "transition --completed 02 --approved-by U", other flags after;
                                         07 with manifest.equivalenceCadence "release" needs --release to certify L2
  sdd.cjs export <dir> [--update]        Copy only the frozen set into <dir> for the second build of an L2 comparison,
                                         marked as a proof build: Stage 05 there is the Decision Inventory, the build
                                         and the oracle loop, and nothing follows it
                                         (--update resyncs an existing build-B workspace after a re-freeze)
  sdd.cjs export --predictor <dir> --requests <dir|file> [--predictions <dir>[,<dir>…]] [--update]
                                         Before or after a freeze: a folder outside the project for the spec-only
                                         author of an interpretation diff. It holds SPEC.md and its modules, the
                                         contracts, the profile, the case format, what the requests run against, and
                                         the cases of --requests without their expectations (predict/*.json); never
                                         the prototype, a recording, a log or specs/fixtures/cases.
                                         --update: the files as they are now (and the cases of --requests, when
                                         given). A prediction is kept while it stands: the same requests, the same
                                         text behind every citation, the same environment for the requests to run
                                         against (hooks of the case, seed data, adapters, error table, buildEnv,
                                         principals, observedHeaders). One that no longer stands is a bare request
                                         again, listed with what changed.
                                         --predictions: carry over, on the same condition, the predictions an
                                         earlier import left in those directories (Stage 04 takes in the Stage 03
                                         sample; an iteration predicts its new and changed cases)
  sdd.cjs import --predictor <dir> --out <dir> [--author "<who wrote it>"]
                                         Copy the finished prediction into a directory under specs/changes/ for
                                         oracle.cjs diff-expect, which then says where each side was written.
                                         --author: who wrote it, in words (the model and the kind of session, or a
                                         person). Kept as declared: no tool can check it
  sdd.cjs readiness                      Report-only: how far the spec set is from freezable (open gaps,
                                         policy questions for the user, coverage, failing gates per stage)
  sdd.cjs approvals [--install A] [--json]
                                         Every approval on record (each accepted prototype, each freeze) and how its
                                         command was run: in a terminal or not, under which agent, and whether that
                                         agent was set to ask the user first. Report-only. --install A adds the
                                         rules that make agent A ask (specs/.sdd/_config/approval-prompts/) to the
                                         project's own settings file; nothing in that file is changed or removed
  sdd.cjs agenda [--write | --answers [F]]
                                         The questions only people outside the agent can answer (open policy gaps,
                                         every decision tagged [PENDING-<ROLE>], by role), as a form they can be
                                         answered in: under each question one box per answer, and the rule in words
                                         where it is another one (--write → specs/logs/agenda.md, written over only
                                         as the tool wrote it: a copy somebody wrote in is kept). --answers reads an
                                         answered copy (F; default: that file) against the registers: which answers
                                         are complete and what each becomes, which go back to their author, which
                                         are recorded. Exit 1 while one cannot be used as written. The tool records
                                         nothing: a decision row and a spec edit are written by whoever runs it
  sdd.cjs metrics                        One row per transition (specs/logs/transitions.jsonl): what the stage took
                                         (the time since the previous transition, the oracle's commands and how long
                                         they ran) and its counts (questions, versions, rounds, gaps, outcomes, cases)
  sdd.cjs proof-facts [--json]           What one build leaves open, as the tools recorded it, in five rows for
                                         specs/EQUIVALENCE_REPORT.md (Stage 07 holds the report to them): the spec
                                         changes after the freeze, the interpretation diff, what no case would
                                         notice, how much a spec-only author predicted, and where that author
                                         worked. Counts, never a score: whether they call for a proof build (a
                                         second, spec-only build and a diff) is the user's decision
  sdd.cjs spec-outline                   Size of every SPEC section (and module) in KB, to plan a module split
  sdd.cjs cites ["<citation>"]           The graded cases that cite a SPEC section (with its subsections), invariant,
                                         profile rule, contract entry or decision: what to predict and run again when
                                         it changes. Without an argument: every cited target with its number of cases
  sdd.cjs phases [--tick]                Stage 05: each phase against the latest oracle run on "default" (its cases,
                                         its tasks). --tick checks the tasks of every phase whose cases all pass
                                         (the run must be against the intact lock), so no task is checked by hand
  sdd.cjs upgrade --from <template-root> [--restart 01b|01]
                                         Replace specs/.sdd with that template's copy (state file kept and mapped
                                         from older stage names, legacy logs renamed, entry files regenerated) and
                                         write specs/logs/upgrade-<version>.md. --restart: for a project whose
                                         pipeline kept no tools and no lock (before v3.0) and whose state says
                                         Stage 04 or later. It starts again: at 01b with working code (adoption),
                                         at 01 without (the earlier spec is the brief)
  sdd.cjs dashboard [--out F] [--json] [--open]
                                         One self-contained HTML page with the pipeline and its state (stages, next
                                         action, gates, budgets, gaps, agenda, oracle, lock, history); default
                                         specs/logs/dashboard.html, also rewritten by every transition. --json: the
                                         same data as JSON (stdout, or F with --out)
Stages: 00 01 01b 02 03 04 05 06 07`;

// ========== Reporting ==========

class Report {
  constructor() { this.errors = []; this.warnings = []; this.notes = []; }
  error(m) { this.errors.push(m); }
  warn(m) { this.warnings.push(m); }
  note(m) { this.notes.push(m); }
  print(title) {
    console.log(`\n${title}`);
    for (const n of this.notes) console.log(`  · ${n}`);
    for (const w of this.warnings) console.log(`  ⚠ ${w}`);
    for (const e of this.errors) console.log(`  ✗ ${e}`);
    console.log(this.errors.length
      ? `  → FAIL: ${this.errors.length} error(s), ${this.warnings.length} warning(s)`
      : `  → PASS (${this.warnings.length} warning(s))`);
  }
}

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

function exists(f) { return fs.existsSync(f); }
function readText(f) { return exists(f) ? fs.readFileSync(f, 'utf8') : ''; }

const SPEC_SIZE_WARN_KB = 120;

// ========== Contracts ==========

function checkContracts(p, r) {
  const ctx = { ops: [], errorCodes: new Map(), machines: [], transitions: new Map(), commands: [], manifest: null, typeDef: null, matrix: null };
  let matrix;
  try { matrix = L.readJson(p.matrix); } catch (e) { r.error(e.message); return ctx; }
  ctx.matrix = matrix;

  if (!exists(p.spec)) r.error('missing specs/SPEC.md');
  if (!exists(p.manifest)) { r.error('missing specs/contracts/manifest.json (Stage 03 output; before that, `sdd.cjs check --spec` checks the draft)'); checkSpecText(p, ctx, r); return ctx; }
  let manifest;
  try { manifest = L.readJson(p.manifest); } catch (e) { r.error(e.message); return ctx; }
  const merrs = L.validateSchema(L.loadSchema(p, 'contract-manifest.schema.json'), manifest);
  if (merrs.length) { merrs.forEach(e => r.error(`specs/contracts/manifest.json: ${e}`)); return ctx; }
  ctx.manifest = manifest;
  const typeDef = matrix.types[manifest.projectType];
  ctx.typeDef = typeDef;
  r.note(`project type: ${manifest.projectType}; interfaces: ${manifest.interfaces.join(', ')}; equivalence target: L${manifest.equivalenceTarget || 1}${manifest.equivalenceTarget === 2 ? ' (second build and diff at Stage 07)' : ' (one build)'}`);

  for (const i of typeDef.defaultInterfaces) {
    if (!manifest.interfaces.includes(i)) r.warn(`manifest.interfaces omits "${i}" (default for ${manifest.projectType}); justify in SPEC.md §Equivalence Boundary`);
  }
  const na = manifest.notApplicable || {};
  for (const key of typeDef.required) {
    if (!manifest.artifacts[key]) r.error(`artifact "${key}" is required for ${manifest.projectType}; declare it in manifest.artifacts`);
    if (na[key]) r.error(`artifact "${key}" is required for ${manifest.projectType} and cannot be notApplicable`);
  }
  for (const key of typeDef.conditional) {
    if (!manifest.artifacts[key] && !na[key]) r.error(`conditional artifact "${key}" must be provided or justified in manifest.notApplicable`);
  }
  for (const key of Object.keys(na)) {
    if (manifest.artifacts[key]) r.error(`artifact "${key}" is both provided and marked notApplicable`);
  }
  if (manifest.interfaces.includes('http') && !manifest.artifacts.openapi) r.error('interface "http" requires the openapi artifact');
  if (manifest.interfaces.includes('cli') && !manifest.artifacts.cli) r.error('interface "cli" requires the cli artifact (cli.json)');
  if (typeDef.ui && !exists(p.design)) r.error(`${manifest.projectType} is a UI project: specs/DESIGN.md is required`);

  const order = ['openapi', 'errors', 'cli', 'statecharts', 'schema', 'storage', 'levels', 'api'];
  for (const key of order) {
    const file = manifest.artifacts[key];
    if (!file) continue;
    const fp = path.join(p.contracts, file);
    const label = `specs/contracts/${file}`;
    if (!exists(fp)) { r.error(`manifest lists ${key} → ${label}, but the file does not exist`); continue; }
    if (fs.statSync(fp).size === 0) { r.error(`${label} is empty`); continue; }
    try {
      CONTRACT_CHECKS[matrix.artifacts[key].kind](fp, label, p, ctx, r);
    } catch (e) {
      r.error(`${label}: ${e.message}`);
    }
  }

  const overrides = manifest.profileOverrides || [];
  // The decision log is outside the frozen set, so a spec-only export (build B) never carries it: there the manifest's
  // decisions cannot be looked up. A project's own workspace has had the log since Stage 01 (its exit gate requires it).
  const logged = exists(p.decisionLog);
  const decisionLog = readText(p.decisionLog);
  const cites = id => !logged || new RegExp(`\\b${id}\\b`).test(decisionLog);
  for (const o of overrides) {
    if (!cites(o.decision)) r.error(`profile override ${o.rule} cites ${o.decision}, which is not in specs/DECISION_LOG.md`);
  }
  if (manifest.equivalenceTargetDecision && !cites(manifest.equivalenceTargetDecision)) r.error('manifest.equivalenceTargetDecision must cite a DECnnn entry in specs/DECISION_LOG.md');
  if (overrides.length) r.note(`${overrides.length} documented profile override(s)`);
  checkSpecText(p, ctx, r);
  return ctx;
}

// ========== Spec text (the mechanical half of the former spec self-review) ==========

const SPEC_SECTIONS = ['0. Meta', '1. Scope', '2. Glossary', '3. Actors', '4. Domain Model', '5. Operations', '6. Data', '7. Errors', '8. Invariants', '9. Equivalence Boundary', '10. Observable Environment', '11. Equivalence Profile Overrides', '12. Configuration', '13. Limits'];
// The sections a prototype cannot be built without (Stage 01 writes them; the rest may stay "TBD — Stage 03" until hardening). §14 is added for UI projects.
const DRAFT_SECTIONS = ['0', '1', '3', '4', '5'];
const HEDGES = [
  [/\b(approximately|around|about|roughly|circa)\s+\d/i, 'approximate number'],
  [/\b(e\.g\.|for example|such as)\b[^\n.]{0,40}\b\d+\s*(ms|s|sec|seconds?|min|minutes?|hours?|days?|KB|MB|GB|items?|rows?|requests?|%)\b/i, 'example standing in for a parameter value'],
  [/\b(periodically|occasionally|sometimes|from time to time|regularly)\b/i, 'interval not defined'],
  [/\b(fast|slow|quick|large|small|many|few|reasonable|appropriate|sufficient)\s+(enough|number|amount|size|limit|timeout|delay|window|batch|page)\b/i, 'adjective used as a parameter'],
  [/\b(TBD|TODO|FIXME)\b/, 'placeholder'],
];

/** Lines of one spec file with their 1-based numbers, code fences excluded (examples legitimately contain hedges). */
function specLines(text) {
  const out = [];
  let fence = false;
  text.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*```/.test(line)) { fence = !fence; return; }
    if (!fence) out.push([i + 1, line]);
  });
  return out;
}

/** Section body between `## N.` and the next `## ` heading, or null when the heading is missing. */
function specSection(text, n) {
  const m = text.match(new RegExp(`^##\\s+${n}\\.[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'm'));
  return m ? m[1] : null;
}

const kebab = s => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

function draftSections(ui) { return ui ? [...DRAFT_SECTIONS, '14'] : DRAFT_SECTIONS; }

/** A section counts as filled when its body says something beyond a placeholder (TBD/TODO/FIXME lines and blanks). */
function sectionFilled(text, n) {
  const body = specSection(text, n);
  if (body === null) return false;
  const lines = body.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return lines.some(l => !/\b(TBD|TODO|FIXME)\b/.test(l));
}

/** Stage 01/02 gate: the SPEC.md draft has the sections a prototype is built from; everything else may still be a placeholder. */
function draftGate(p, info) {
  if (!exists(p.spec)) return [false, 'missing specs/SPEC.md'];
  const all = L.specText(p.root);
  const need = draftSections(info.ui);
  const unfilled = need.filter(n => !sectionFilled(all, n));
  if (unfilled.length) return [false, `SPEC.md draft: section(s) ${unfilled.map(n => `§${n}`).join(', ')} missing or still a placeholder (the prototype needs §0 Meta, §1 Scope, §3 Actors, §4 Domain, §5 Operations${info.ui ? ', §14 UI' : ''}; the rest may stay "TBD — Stage 03")`];
  return [true, `SPEC.md draft: ${need.map(n => `§${n}`).join(', ')} filled (placeholders elsewhere are allowed until Stage 03)`];
}

function checkSpecText(p, ctx, r) {
  const files = L.specFiles(p.root);
  if (!files.length) return;
  const texts = files.map(f => [f, readText(path.join(p.root, f))]);
  const all = texts.map(([, t]) => t).join('\n');
  ctx.specText = all;
  const index = texts[0][1];

  // Modules: SPEC.md is the index and links each one; agents reading SPEC.md must learn that the module exists.
  const modules = files.slice(1);
  for (const m of modules) {
    const relFromIndex = m.replace(/^specs\//, '');
    if (!index.includes(`](${relFromIndex})`) && !index.includes(`](./${relFromIndex})`)) r.error(`${m} is not linked from specs/SPEC.md (SPEC.md is the index: add [title](${relFromIndex}))`);
  }
  // Size: a spec no agent reads in one pass is read partially, and partial reading is itself a source of divergence.
  let totalKb = 0;
  for (const [f, t] of texts) {
    const kb = Math.round(Buffer.byteLength(t) / 1024);
    totalKb += kb;
    if (kb > SPEC_SIZE_WARN_KB) r.warn(`${f} is ${kb} KB (> ${SPEC_SIZE_WARN_KB} KB): agents read a file this large partially. Move restated tables (statuses, error codes, fields) into specs/contracts/ and point to them; split the rest into specs/spec/<module>.md with SPEC.md as the index`);
  }
  r.note(`spec: ${files.length} file(s), ${totalKb} KB${modules.length ? ` (${modules.length} module(s) under specs/spec/)` : ''}`);

  // Placeholders and hedges, with file:line. Placeholders are errors once the spec must be complete (Stage 03 on);
  // in draft mode (Stages 01–02, `check --spec`) they are the normal state of the sections hardening fills later.
  const hedgeHits = [];
  const placeholders = [];
  for (const [f, t] of texts) {
    for (const [n, line] of specLines(t)) {
      for (const [re, why] of HEDGES) {
        const m = line.match(re);
        if (!m) continue;
        if (why === 'placeholder') placeholders.push(`${f}:${n}: placeholder "${m[0]}"`);
        else hedgeHits.push(`${f}:${n} (${why}: "${m[0]}")`);
      }
    }
  }
  if (placeholders.length) {
    if (ctx.draft) r.note(`draft: ${placeholders.length} placeholder(s) left for Stage 03 (${placeholders.slice(0, 4).join('; ')}${placeholders.length > 4 ? '; …' : ''})`);
    else for (const ph of placeholders) r.error(`${ph} — the spec is not finished`);
  }
  if (hedgeHits.length) r.warn(`${hedgeHits.length} unquantified parameter(s) — every number must be an exact value, bounded range or formula: ${hedgeHits.slice(0, 8).join('; ')}${hedgeHits.length > 8 ? '; …' : ''}`);

  // Required sections (spec-template.md), anywhere in SPEC.md or a module; §14 for UI projects.
  const missing = SPEC_SECTIONS.map(s => s.split('.')[0]).filter(n => !new RegExp(`^##\\s+${n}\\.`, 'm').test(all));
  if (ctx.typeDef && ctx.typeDef.ui && !/^##\s+14\./m.test(all)) missing.push('14');
  if (missing.length) {
    const msg = `spec is missing section(s) ${missing.map(n => `§${n}`).join(', ')} (structure: specs/.sdd/_config/spec-template.md; "N/A — <why>" is an acceptable body, a missing heading is not)`;
    if (ctx.draft) r.warn(msg); else r.error(msg);
  }
  if (ctx.draft) {
    const need = draftSections(ctx.typeDef && ctx.typeDef.ui);
    const unfilled = need.filter(n => !sectionFilled(all, n));
    r.note(unfilled.length ? `draft sections still to fill before the prototype: ${unfilled.map(n => `§${n}`).join(', ')}` : `draft sections filled: ${need.map(n => `§${n}`).join(', ')} (the prototype can be built)`);
  }
  const boundary = specSection(all, 9);
  if (boundary !== null && !boundary.trim()) r.warn('§9 Equivalence Boundary is empty: list every declared degree of freedom (ids, timestamps, cursors, free text) or state "none"');

  // Cross-artifact: the spec names every operation (it points to the contract instead of restating it, but it must point).
  const unnamed = (ctx.ops || []).map(o => o.operationId).filter(id => !all.includes(id));
  if (unnamed.length) r.warn(`spec never names operation(s) ${unnamed.slice(0, 8).join(', ')}${unnamed.length > 8 ? ', …' : ''} (§5 lists every operation by operationId and points to the contract)`);

  // Profile overrides: SPEC §11 rows and manifest.profileOverrides carry the same rule ids.
  const overrides = (ctx.manifest && ctx.manifest.profileOverrides) || [];
  const sec11 = specSection(all, 11) || '';
  const specRules = new Set([...sec11.matchAll(/^\|\s*`?([A-Z]+-\d+)`?\s*\|/gm)].map(m => m[1]));
  for (const o of overrides) if (!specRules.has(o.rule) && !sec11.includes(o.rule)) r.error(`profile override ${o.rule} is in manifest.profileOverrides but not in SPEC §11 (both must list it, same rule id)`);
  for (const rule of specRules) if (!overrides.some(o => o.rule === rule)) r.error(`profile override ${rule} is in SPEC §11 but not in manifest.profileOverrides`);

  // UI: DESIGN.md components (kebab-case) ↔ SPEC §14 Component Hierarchy (PascalCase). Warnings: the extraction is heuristic.
  if (ctx.typeDef && ctx.typeDef.ui && exists(p.design)) {
    const design = readText(p.design);
    const designKeys = new Set();
    for (const block of design.matchAll(/```ya?ml\s*\n([\s\S]*?)```/g)) {
      try {
        const doc = L.parseYaml(block[1]);
        if (doc && L.isPlainObject(doc.components)) for (const k of Object.keys(doc.components)) designKeys.add(k);
      } catch { /* a malformed block is reported by the design checklist, not here */ }
    }
    const sec14 = specSection(all, 14) || '';
    const specComponents = new Set([...sec14.matchAll(/^\s*(?:[-*]|\d+\.)\s+`?([A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+)`?\b/gm)].map(m => m[1]));
    if (designKeys.size && specComponents.size) {
      const noDesign = [...specComponents].filter(c => !designKeys.has(kebab(c)));
      const noSpec = [...designKeys].filter(k => ![...specComponents].some(c => kebab(c) === k));
      if (noDesign.length) r.warn(`SPEC §14 component(s) without a DESIGN.md components entry: ${noDesign.join(', ')} (kebab-case key = data-testid)`);
      if (noSpec.length) r.warn(`DESIGN.md component(s) not in SPEC §14 Component Hierarchy: ${noSpec.join(', ')} (layout-only containers: justify in DESIGN.md)`);
    }
  }
}

const CONTRACT_CHECKS = {
  openapi(fp, label, p, ctx, r) {
    const { doc, ops, parser } = L.loadOpenApi(fp, p.root);
    ctx.doc = doc;
    if (!ops.length) { r.error(`${label}: no operations found under paths`); return; }
    const seen = new Map();
    for (const op of ops) {
      const where = `${label}: ${op.method} ${op.path}`;
      if (!op.operationId) { r.error(`${where} has no operationId (profile HTTP-8)`); continue; }
      if (!/^[a-z][A-Za-z0-9]*$/.test(op.operationId)) r.warn(`${where}: operationId "${op.operationId}" is not lowerCamelCase (profile HTTP-8)`);
      if (seen.has(op.operationId)) r.error(`${label}: duplicate operationId "${op.operationId}"`);
      seen.set(op.operationId, op);
      if (!op.statuses.length) r.error(`${where} declares no responses`);
      if (op.statuses.includes('default')) r.warn(`${where} uses a "default" response; enumerate every status explicitly`);
    }
    ctx.ops = ops.filter(o => o.operationId);
    r.note(`openapi: ${ops.length} operation(s) (parser: ${parser})`);
  },

  errors(fp, label, p, ctx, r) {
    const data = L.readJson(fp);
    const errs = L.validateSchema(L.loadSchema(p, 'errors.schema.json'), data);
    if (errs.length) { errs.forEach(e => r.error(`${label}: ${e}`)); return; }
    const canonical = L.readJson(path.join(p.config, 'canonical-errors.json')).codes;
    const interfaces = ctx.manifest.interfaces;
    for (const e of data.errors) {
      if (ctx.errorCodes.has(e.code)) r.error(`${label}: duplicate code ${e.code}`);
      ctx.errorCodes.set(e.code, e);
      const c = canonical[e.code];
      if (c && e.status !== undefined && (c.status !== e.status || c.retryable !== e.retryable)) {
        r.error(`${label}: ${e.code} must be status ${c.status}, retryable ${c.retryable} (profile ${c.rule})`);
      }
      if (interfaces.includes('cli') && e.exitCode === undefined) r.error(`${label}: ${e.code} needs an exitCode (interface cli, profile CLI-1)`);
    }
    if (data.errors.some(e => e.status !== undefined) && !data.typeBaseUri) r.error(`${label}: typeBaseUri is required when errors carry HTTP statuses (profile ERR-1)`);
    if (interfaces.includes('http')) {
      for (const [code, c] of Object.entries(canonical)) {
        if (c.mandatory && !ctx.errorCodes.has(code)) r.error(`${label}: missing mandatory http error ${code} (${c.status}, profile ${c.rule})`);
      }
    }
    r.note(`errors: ${data.errors.length} code(s)`);
  },

  statecharts(fp, label, p, ctx, r) {
    const data = L.readJson(fp);
    const errs = L.validateSchema(L.loadSchema(p, 'statecharts.schema.json'), data);
    if (errs.length) { errs.forEach(e => r.error(`${label}: ${e}`)); return; }
    const opIds = new Set(ctx.ops.map(o => o.operationId));
    const machineIds = new Set();
    for (const m of data.machines) {
      const where = `${label}: machine ${m.id}`;
      if (machineIds.has(m.id)) r.error(`${label}: duplicate machine id ${m.id}`);
      machineIds.add(m.id);
      const states = new Map();
      for (const s of m.states) {
        if (states.has(s.id)) r.error(`${where}: duplicate state ${s.id}`);
        states.set(s.id, s);
      }
      if (!states.has(m.initial)) r.error(`${where}: initial state "${m.initial}" is not declared`);
      const outgoing = new Map([...states.keys()].map(k => [k, []]));
      const byFromEvent = new Map();
      for (const t of m.transitions) {
        const tw = `${where}: transition ${t.id}`;
        if (!t.id.startsWith(`${m.id}.`)) r.error(`${tw}: id must start with "${m.id}."`);
        if (ctx.transitions.has(t.id)) r.error(`${tw}: duplicate transition id`);
        ctx.transitions.set(t.id, { ...t, machine: m.id });
        if (!states.has(t.from)) r.error(`${tw}: from "${t.from}" is not a declared state`);
        if (!states.has(t.to)) r.error(`${tw}: to "${t.to}" is not a declared state`);
        if (states.get(t.from)?.terminal) r.error(`${tw}: leaves terminal state "${t.from}"`);
        if (outgoing.has(t.from)) outgoing.get(t.from).push(t.to);
        const fe = `${t.from}|${t.event}`;
        if (!byFromEvent.has(fe)) byFromEvent.set(fe, []);
        byFromEvent.get(fe).push(t);
        if (t.guardFailureError && ctx.errorCodes.size && !ctx.errorCodes.has(t.guardFailureError)) {
          r.error(`${tw}: guardFailureError ${t.guardFailureError} is not in errors.json`);
        }
        if (t.operationId && opIds.size && !opIds.has(t.operationId)) r.error(`${tw}: operationId ${t.operationId} is not in openapi`);
      }
      for (const [fe, ts] of byFromEvent) {
        if (ts.length > 1 && ts.some(t => !t.guard)) {
          r.error(`${where}: event ${fe.split('|')[1]} from ${fe.split('|')[0]} has ${ts.length} transitions and not all are guarded (nondeterministic)`);
        }
      }
      for (const [id, s] of states) {
        if (!s.terminal && !outgoing.get(id).length) r.error(`${where}: non-terminal state "${id}" has no outgoing transition (dangling state)`);
        if (s.terminal && !s.retention) r.warn(`${where}: terminal state "${id}" declares no retention policy (extraction-closure §1)`);
      }
      const seen = new Set([m.initial]);
      const queue = [m.initial];
      while (queue.length) for (const n of outgoing.get(queue.shift()) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
      for (const id of states.keys()) if (!seen.has(id)) r.error(`${where}: state "${id}" is unreachable from "${m.initial}"`);
      if (ctx.errorCodes.size && !ctx.errorCodes.has(m.illegalTransitionError)) {
        r.error(`${where}: illegalTransitionError ${m.illegalTransitionError} is not in errors.json`);
      }
      ctx.machines.push(m);
    }
    r.note(`statecharts: ${data.machines.length} machine(s), ${ctx.transitions.size} transition(s)`);
  },

  ddl(fp, label, p, ctx, r) {
    const text = fs.readFileSync(fp, 'utf8');
    if (fp.endsWith('.sql') && !/create\s+table/i.test(text)) r.error(`${label}: no CREATE TABLE statement`);
    if (fp.endsWith('.prisma') && !/\bmodel\s+\w+/.test(text)) r.error(`${label}: no model declaration`);
  },

  'json-schema'(fp, label, p, ctx, r) {
    const data = L.readJson(fp);
    if (!data.$schema && !data.type) r.warn(`${label}: declare "$schema" (JSON Schema 2020-12) and a root "type"`);
  },

  cli(fp, label, p, ctx, r) {
    const data = L.readJson(fp);
    const errs = L.validateSchema(L.loadSchema(p, 'cli.schema.json'), data);
    if (errs.length) { errs.forEach(e => r.error(`${label}: ${e}`)); return; }
    const names = new Set();
    for (const c of data.commands) {
      if (names.has(c.name)) r.error(`${label}: duplicate command "${c.name}"`);
      names.add(c.name);
      for (const x of c.exitCodes) {
        if (x.error && ctx.errorCodes.size && !ctx.errorCodes.has(x.error)) r.error(`${label}: ${c.name} exit ${x.code} cites ${x.error}, which is not in errors.json`);
      }
    }
    ctx.commands = data.commands;
    r.note(`cli: ${data.commands.length} command(s)`);
  },

  json(fp) { L.readJson(fp); },

  text() {},
};

// ========== Fixtures & coverage ==========

const { flatten: flattenSchema } = require('./probes.cjs');
const profileCases = require('./profile-cases.cjs');

const EXPECT_KEYS = {
  parallel: ['responses'],
  http: ['status', 'headers', 'body', 'bodyMatch'],
  query: ['rows', 'bodyMatch'],
  run: ['exitCode', 'stdout', 'stdoutJson', 'stderr', 'bodyMatch'],
};

/**
 * The file `oracle.cjs gen-profile-cases` writes holds what the generator derives from the contracts, no more and
 * no less: its cases skip the spec-only prediction (diff-expect) on that ground alone. An edited case, or one
 * left behind by a contract change, is an expectation nobody derived.
 */
function profileFileReport(p, r) {
  const s = profileCases.fileState(p);
  const where = L.rel(p.root, s.file);
  if (s.kind === 'foreign') r.warn(`${where} has no "generator" block: it was not written by \`oracle.cjs gen-profile-cases\`, so nothing compares it with the contracts (the name is the built-in generator's; a project script writes generated-profile-<name>.json)`);
  if (s.kind === 'version') r.warn(`${where} was written by generator version ${s.data.generator.version}; this pipeline's is ${profileCases.GENERATOR_VERSION}. It stays valid as frozen; regenerate it, and then the probes, in the next iteration that changes the frozen set (oracle.cjs gen-profile-cases, oracle.cjs gen-probes)`);
  if (s.kind === 'underivable') r.error(`${where}: the generator cannot derive the cases again: ${s.error}`);
  if (s.kind === 'differs') r.error(`${where} is not what \`oracle.cjs gen-profile-cases\` derives from the contracts, oracle.config.json and the phases of the hand-written cases now${s.differing.length ? ` (${s.differing.length} case(s) differ: ${s.differing.slice(0, 6).join(', ')}${s.differing.length > 6 ? ', …' : ''})` : ' (its list of what is not generated differs)'}: it was edited by hand, or an input changed. Regenerate it, then the probes (oracle.cjs gen-probes). To change what a case expects, exclude it in oracle.config.json#profileCases with the reason and write a domain case that cites SPEC.md`);
  if (s.kind === 'current') r.note(`generated profile cases: ${s.data.cases.length}, as \`oracle.cjs gen-profile-cases\` derives them (${(s.data.generator.notGenerated || []).length} not generated: each with its reason in ${where})`);
  // The probes are judged only beside a profile file that is current, absent or a project's own: beside any other, the line above is the thing to fix first.
  if (!['current', 'absent', 'foreign'].includes(s.kind)) return;
  const file = path.join(p.cases, 'generated-probes.json');
  if (!exists(file)) return;
  let have;
  let want;
  try { have = L.readJson(file).cases || []; want = profileCases.probesFor(p, s).cases; } catch { return; }
  const key = c => JSON.stringify([c.title, c.steps]);
  const held = new Set(have.map(key));
  const derived = new Set(want.map(key));
  const missing = want.filter(c => !held.has(key(c)));
  const extra = have.filter(c => !derived.has(key(c)));
  if (!missing.length && !extra.length) return;
  const some = list => `${list.slice(0, 3).map(c => c.id).join(', ')}${list.length > 3 ? ', …' : ''}`;
  r.warn(`${L.rel(p.root, file)} is not what \`oracle.cjs gen-probes\` derives now: ${[missing.length ? `${missing.length} probe(s) are missing (${some(missing)}) — a request that is in no case and no probe is compared by nothing` : '', extra.length ? `${extra.length} are no longer derived or are graded by ${profileCases.FILE} (${some(extra)})` : ''].filter(Boolean).join('; ')}. Run gen-probes again`);
}

/**
 * The captured screen states of a browser project (specs/wireframes/<name>.aria.json), which one build is compared
 * with: each one readable, and each one a state its generated test can reach again in any workspace that holds the
 * frozen set. A wireframe without a capture is a warning here, never an error: a frozen set stays valid as frozen.
 */
function uiReferenceReport(p, cfg, r) {
  const held = L.loadUiReferences(p.wireframes);
  held.errors.forEach(e => r.error(`specs/wireframes/${e} — capture the state again (ui-capture.cjs)`));
  if (held.missing.length) r.warn(`${held.missing.length} wireframe(s) have no captured state to compare a build with (${held.missing.slice(0, 5).join(', ')}${held.missing.length > 5 ? ', …' : ''}: no <name>.aria.json). An older ui-capture.cjs captured them; capture them again in the next iteration that changes the frozen set`);
  const declared = (cfg.uiVariableText || []).length;
  if (held.refs.length) r.note(`ui reference: ${held.refs.length} captured state(s) in specs/wireframes/, compared with a build by \`oracle.cjs diff-ui --reference\`${declared ? `; ${declared} pattern(s) of rendered text declared variable (uiVariableText ↔ SPEC §9)` : ''}`);
  for (const f of exists(p.wireframes) ? fs.readdirSync(p.wireframes).filter(n => n.endsWith('.capture.json')).sort() : []) {
    let rec;
    try { rec = L.readJson(path.join(p.wireframes, f)); } catch { r.error(`specs/wireframes/${f}: invalid JSON — capture the state again (ui-capture.cjs)`); continue; }
    if (typeof rec.setup !== 'string' || !rec.setup) continue;
    const full = path.resolve(p.root, rec.setup);
    if (!exists(full)) r.error(`specs/wireframes/${f}: its setup module ${rec.setup} does not exist, so the generated test of this state cannot run`);
    else if (!L.inFrozenSet(p.root, full)) r.warn(`specs/wireframes/${f}: its setup module ${rec.setup} is outside the frozen set — a workspace built from the frozen set alone (build B) does not have it, and it can change without a re-freeze. Move it into specs/wireframes/, name it in the record's "setup", run ui-specgen.cjs again`);
  }
}

function checkFixtures(p, ctx, r) {
  if (!exists(p.oracleConfig)) { r.error('missing specs/fixtures/oracle.config.json (Stage 04 output)'); return null; }
  let cfg;
  try {
    const loaded = L.loadOracleConfig(p);
    cfg = loaded.cfg;
    loaded.errors.forEach(e => r.error(e));
  } catch (e) { r.error(e.message); return null; }
  const patterns = [];
  for (const pat of cfg.variablePaths || []) {
    try { patterns.push(L.compilePathPattern(pat)); } catch (e) { r.error(`oracle.config.json variablePaths: ${e.message}`); }
  }
  const ifaces = ctx.manifest ? ctx.manifest.interfaces : [];
  const mustMask = [];
  if (ifaces.includes('http')) mustMask.push(['$.detail', 'ERR-2']);
  if (ifaces.includes('cli')) mustMask.push(['$.error.detail', 'CLI-2']);
  for (const [at, rule] of mustMask) {
    if (!patterns.some(re => re.test(at))) r.error(`oracle.config.json variablePaths must cover ${at} (free text, profile ${rule})`);
  }
  for (const e of L.compileUiVariableText(cfg.uiVariableText).errors) r.error(`oracle.config.json ${e}`);
  const hooks = cfg.hooks || {};
  for (const h of cfg.defaultSetup || []) if (!hooks[h]) r.error(`oracle.config.json defaultSetup references unknown hook "${h}"`);

  const { cases, errors } = L.loadCases(p);
  errors.forEach(e => r.error(e));
  if (!errors.length) profileFileReport(p, r);
  const interfaces = ctx.manifest ? ctx.manifest.interfaces : [];
  const needsCases = interfaces.some(i => i !== 'browser');
  if (!cases.length && needsCases) r.error('no oracle cases found in specs/fixtures/cases/');

  const invariants = L.parseInvariants(ctx.specText !== undefined ? ctx.specText : L.specText(p.root));
  const items = new Map();
  for (const op of ctx.ops) for (const st of op.statuses) if (st !== 'default') items.set(`op:${op.operationId}:${st}`, false);
  for (const id of ctx.transitions.keys()) items.set(`transition:${id}`, false);
  for (const m of ctx.machines) items.set(`illegal:${m.id}`, false);
  for (const v of invariants) items.set(`inv:${v}`, false);
  for (const code of ctx.errorCodes.keys()) items.set(`error:${code}`, false);
  for (const c of ctx.commands) for (const x of c.exitCodes) items.set(`cmd:${c.name}:${x.code}`, false);
  // Who is credited with each item: a case (its id), or a UI test (its file) whose `covers:` comment names it.
  const credit = { cases: new Map(), ui: new Map() };
  let crediting = null;
  const cover = item => {
    if (!items.has(item)) return;
    items.set(item, true);
    if (!crediting) return;
    const [kind, who] = crediting;
    if (!credit[kind].has(item)) credit[kind].set(item, new Set());
    credit[kind].get(item).add(who);
  };

  const ids = new Set();
  const asserted = [];
  const citedInv = new Set();
  const cited = { index: citationIndex(p, ctx), counts: {}, cases: 0, unknown: [], overridden: new Map() };
  const overrides = new Set(((ctx.manifest && ctx.manifest.profileOverrides) || []).map(o => o.rule));
  let httpSteps = 0;
  let runSteps = 0;
  for (const c of cases) {
    const where = `${c.file} ${c.id}`;
    crediting = ['cases', c.id];
    if (ids.has(c.id)) r.error(`${where}: duplicate case id`);
    ids.add(c.id);
    const probe = !!c.probe;
    if (!probe && c.phase === undefined) r.error(`${where}: missing "phase"`);
    if (!probe && !(c.derivedFrom || []).length) r.error(`${where}: missing "derivedFrom" (oracle derives, never decides)`);
    // Every citation names something that exists, and at least one of them is a source in the frozen set.
    const targets = (c.derivedFrom || []).flatMap(d => L.citationTargets(d).map(t => ({ ...t, raw: d })));
    if (targets.length) cited.cases++;
    let sourced = false;
    let unsure = false;
    for (const t of targets) {
      cited.counts[t.kind] = (cited.counts[t.kind] || 0) + 1;
      if (t.kind === 'unknown') { unsure = true; cited.unknown.push(`${c.id} "${t.raw}"`); continue; }
      const why = citationProblem(t, cited.index, ctx, invariants);
      if (why) { unsure = true; r.error(`${where}: derivedFrom "${t.raw}" names nothing: ${why}`); }
      else if (L.SOURCE_KINDS.includes(t.kind)) sourced = true;
      if (t.kind === 'profile' && overrides.has(t.id) && !targets.some(x => x.kind === 'section' && !x.file && x.n.split('.')[0] === '11')) {
        cited.overridden.set(t.id, [...(cited.overridden.get(t.id) || []), c.id]);
      }
    }
    if (!probe && targets.length && !sourced && !unsure) r.error(`${where}: derivedFrom cites no source in the frozen set (SPEC, contracts, profile): a decision row says why and a recording says where from; neither says what the spec requires`);
    for (const h of c.setup || []) if (!hooks[h]) r.error(`${where}: setup references unknown hook "${h}"`);

    const captured = new Set();
    c.steps.forEach((s, i) => {
      const sw = `${where} step ${i + 1}${s.id ? ` (${s.id})` : ''}`;
      const kinds = L.stepKind(s);
      if (kinds.length !== 1) { r.error(`${sw}: needs exactly one of http | query | run`); return; }
      const kind = kinds[0];
      if (kind === 'http') httpSteps++;
      if (kind === 'run') runSteps++;
      if (!probe && !s.expect) r.error(`${sw}: no "expect" (only probe cases may omit expectations)`);
      if (s.expect) {
        for (const k of Object.keys(s.expect)) if (!EXPECT_KEYS[kind].includes(k)) r.error(`${sw}: expect.${k} is not valid for a ${kind} step`);
        const lint = [];
        for (const [k, v] of Object.entries(s.expect)) if (k !== 'bodyMatch') L.lintMatchers(v, `expect.${k}`, lint);
        lint.forEach(e => r.error(`${sw}: ${e}`));
        if (kind === 'http' && s.expect.status === undefined) r.error(`${sw}: http expectations must assert status`);
        if (kind === 'run' && s.expect.exitCode === undefined) r.error(`${sw}: run expectations must assert exitCode`);
      }
      const used = L.templateVars([s[kind], s.expect]);
      for (const v of used) if (!captured.has(v)) r.error(`${sw}: uses {{${v}}} before any step captures it`);
      if (kind === 'query' && !(cfg.adapters && cfg.adapters.sql)) r.error(`${sw}: query steps need adapters.sql in oracle.config.json`);
      if (kind === 'http') {
        if (s.http.body !== undefined && s.http.rawBody !== undefined) r.error(`${sw}: use body or rawBody, not both`);
        const status = s.expect && typeof s.expect.status === 'number' ? s.expect.status : null;
        const op = ctx.ops.length ? L.matchOperation(ctx.ops, s.http.method, s.http.path) : null;
        if (ctx.ops.length && !op && !probe && ![404, 405].includes(status)) r.warn(`${sw}: ${s.http.method} ${s.http.path} matches no openapi operation`);
        if (op && !probe && s.expect && L.isPlainObject(s.expect) && status !== null) asserted.push({ op, status, body: s.expect.body, headers: s.expect.headers });
        if (op && status !== null) {
          const declared = op.statuses.filter(st => st !== 'default' && L.statusCovers(st, status));
          if (!declared.length) r.error(`${sw}: expects ${status}, which ${op.operationId} does not declare in openapi responses`);
          if (!probe) declared.forEach(st => cover(`op:${op.operationId}:${st}`));
        }
        const code = s.expect && L.isPlainObject(s.expect.body) && typeof s.expect.body.code === 'string' ? s.expect.body.code : null;
        if (code) {
          const def = ctx.errorCodes.get(code);
          if (ctx.errorCodes.size && !def) r.error(`${sw}: error code ${code} is not in errors.json`);
          else if (def && status !== null && def.status !== status) r.error(`${sw}: ${code} is ${def.status} in errors.json but the case expects ${status}`);
          if (!probe) cover(`error:${code}`);
        }
      }
      if (kind === 'parallel') {
        const exps = s.expect && Array.isArray(s.expect.responses) ? s.expect.responses : null;
        if (s.expect && (!exps || exps.length !== s.parallel.length)) r.error(`${sw}: expect.responses must list one expectation per parallel request (${s.parallel.length})`);
        (exps || []).forEach((e, j) => {
          if (!L.isPlainObject(e) || e.status === undefined) { r.error(`${sw}: expect.responses[${j}] must assert status`); return; }
          for (const k of Object.keys(e)) if (!EXPECT_KEYS.http.includes(k)) r.error(`${sw}: expect.responses[${j}].${k} is not valid`);
        });
        if (s.capture) r.error(`${sw}: parallel steps cannot capture — which request wins a race is nondeterministic`);
        const hit = s.parallel.map(h => (ctx.ops.length ? L.matchOperation(ctx.ops, h.method, h.path) : null));
        for (const e of exps || []) {
          if (!L.isPlainObject(e) || typeof e.status !== 'number' || !hit.every(Boolean)) continue;
          if (!hit.some(o => o.statuses.some(st => st !== 'default' && L.statusCovers(st, e.status)))) {
            r.error(`${sw}: expects ${e.status}, which none of ${[...new Set(hit.map(o => o.operationId))].join(', ')} declares in openapi responses`);
          }
        }
        if (!probe && exps && hit[0] && hit.every(o => o === hit[0])) {
          for (const e of exps) {
            if (!L.isPlainObject(e) || typeof e.status !== 'number') continue;
            hit[0].statuses.filter(st => st !== 'default' && L.statusCovers(st, e.status)).forEach(st => cover(`op:${hit[0].operationId}:${st}`));
            asserted.push({ op: hit[0], status: e.status, body: e.body, headers: e.headers });
          }
        }
        for (const e of exps || []) {
          const code = L.isPlainObject(e) && L.isPlainObject(e.body) && typeof e.body.code === 'string' ? e.body.code : null;
          if (!code) continue;
          const def = ctx.errorCodes.get(code);
          if (ctx.errorCodes.size && !def) r.error(`${sw}: error code ${code} is not in errors.json`);
          else if (def && typeof e.status === 'number' && def.status !== e.status) r.error(`${sw}: ${code} is ${def.status} in errors.json but the case expects ${e.status}`);
          if (!probe) cover(`error:${code}`);
        }
      }
      for (const name of Object.keys(s.capture || {})) captured.add(name);
    });

    for (const ref of c.covers || []) {
      const [kind, ...restParts] = ref.split(':');
      const rest = restParts.join(':');
      let ok = true;
      if (kind === 'op') {
        const [opId, st] = rest.split(':');
        const op = ctx.ops.find(o => o.operationId === opId);
        ok = !!op && (st === undefined || op.statuses.includes(st));
      } else if (kind === 'transition') ok = ctx.transitions.has(rest);
      else if (kind === 'illegal') ok = ctx.machines.some(m => m.id === rest);
      else if (kind === 'inv') ok = invariants.includes(rest);
      else if (kind === 'error') ok = ctx.errorCodes.has(rest);
      else if (kind === 'cmd') ok = items.has(ref);
      if (!ok) r.error(`${where}: covers "${ref}", which does not exist in the spec/contracts`);
      else if (!probe) cover(ref);
    }
    // A case whose expectations derive from an invariant exercises it: credit `inv:Vn` from derivedFrom citations
    // (SPEC §8 V12, "V12"), not only from an explicit covers entry. Recorded citations never count.
    if (!probe) {
      for (const d of L.specCitations(c)) {
        for (const v of String(d).match(/\bV\d+\b/g) || []) {
          if (invariants.includes(v) && !items.get(`inv:${v}`)) { cover(`inv:${v}`); citedInv.add(v); }
        }
      }
    }
  }
  crediting = null;
  if (citedInv.size) r.note(`invariants credited from derivedFrom citations: ${citedInv.size} (an explicit covers entry is still the stronger claim)`);
  if (cited.cases) {
    const n = k => cited.counts[k] || 0;
    r.note(`citations in ${cited.cases} case(s): SPEC ${n('section') + n('invariant')} · profile ${n('profile')} · contracts ${n('contract')} · decisions ${n('decision')} · recordings ${n('recorded')}${n('unknown') ? ` · unrecognized ${n('unknown')}` : ''}`);
  }
  if (cited.counts.decision && !cited.index.decisions) r.note(`${cited.counts.decision} decision citation(s) not looked up: this workspace has no specs/DECISION_LOG.md (a spec-only export never carries it)`);
  if (cited.unknown.length) r.warn(`${cited.unknown.length} derivedFrom entr${cited.unknown.length === 1 ? 'y is' : 'ies are'} in a form no tool can check (oracle-standard.md §Citations): ${cited.unknown.slice(0, 5).join(', ')}${cited.unknown.length > 5 ? ', …' : ''}`);
  for (const [rule, who] of cited.overridden) r.warn(`${who.length} case(s) cite profile ${rule}, which SPEC §11 overrides, without citing SPEC §11: ${who.slice(0, 5).join(', ')}${who.length > 5 ? ', …' : ''}`);
  const resolves = ref => items.has(ref) || (ref.startsWith('op:') && ctx.ops.some(o => o.operationId === ref.slice(3)));

  if (interfaces.includes('http') && !httpSteps) r.error('interface "http" declared but no case has an http step');
  if ((interfaces.includes('cli') || interfaces.includes('library')) && !runSteps) r.error('interface "cli"/"library" declared but no case has a run step');
  if (interfaces.includes('browser')) {
    const ui = [];
    for (const f of L.listFiles(p.uiFixtures)) if (/\.(spec|test)\.[cm]?[jt]s$/.test(f)) ui.push(f);
    if (!ui.length) r.error('interface "browser" declared but specs/fixtures/ui/ contains no *.spec.ts|js UI specs');
    else r.note(`ui specs: ${ui.length} file(s) in specs/fixtures/ui/`);
    // UI specs declare coverage with comments: `// covers: transition:item.complete, inv:V2`
    for (const f of ui) {
      const text = fs.readFileSync(f, 'utf8');
      crediting = ['ui', L.rel(p.root, f)];
      for (const m of text.matchAll(/covers:\s*([^\n]*)/g)) {
        for (const ref of m[1].split(/[\s,]+/).filter(x => /^(op|transition|illegal|inv|error|cmd):/.test(x))) {
          if (!resolves(ref)) r.error(`${L.rel(p.root, f)}: covers "${ref}", which does not exist in the spec/contracts`);
          else cover(ref);
        }
      }
    }
    crediting = null;
    if (!exists(path.join(p.uiFixtures, 'playwright.config.ts')) && !exists(path.join(p.uiFixtures, 'playwright.config.js'))) {
      r.error('specs/fixtures/ui/ needs a frozen playwright.config.ts (browser, viewport, locale, timezone, retries: 0) — oracle-standard.md §UI specs');
    }
    uiReferenceReport(p, cfg, r);
  }

  // Exemptions: exact item keys or `*` wildcards; a value is a justification string, or { class } naming a
  // manifest.coverageExemptClasses entry so related exemptions are reviewed as one class, not as free text.
  const exempt = (ctx.manifest && ctx.manifest.coverageExempt) || {};
  const classes = (ctx.manifest && ctx.manifest.coverageExemptClasses) || {};
  const perClass = new Map();
  for (const [k, v] of Object.entries(exempt)) {
    const cls = typeof v === 'object' && v ? v.class : null;
    if (cls && !classes[cls]) r.error(`manifest.coverageExempt "${k}" cites class "${cls}", which is not in manifest.coverageExemptClasses`);
    const re = new RegExp(`^${k.split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    const hits = [...items.keys()].filter(i => re.test(i));
    if (!hits.length) r.warn(`manifest.coverageExempt lists "${k}", which matches no coverage item`);
    for (const i of hits) { items.set(i, 'exempt'); perClass.set(cls || '(uncategorized)', (perClass.get(cls || '(uncategorized)') || 0) + 1); }
  }
  for (const cls of Object.keys(classes)) if (!perClass.has(cls)) r.warn(`manifest.coverageExemptClasses "${cls}" is used by no exemption`);
  if (perClass.size) r.note(`coverage exemptions: ${[...perClass.entries()].map(([c, n]) => `${c} ${n}`).join(' · ')}`);
  const kinds = ['op', 'transition', 'illegal', 'inv', 'error', 'cmd'];
  const summary = kinds.map(k => {
    const all = [...items.entries()].filter(([i]) => i.startsWith(`${k}:`));
    const done = all.filter(([, v]) => v).length;
    return `${k} ${done}/${all.length}`;
  });
  const generated = cases.filter(L.isGeneratedProfileCase).length;
  r.note(`cases: ${cases.length} (${generated ? `${generated} generated, ` : ''}${cases.filter(c => c.probe).length} probe); invariants in SPEC.md: ${invariants.length}`);
  r.note(`coverage: ${summary.join(' · ')}`);
  const uncovered = [...items.entries()].filter(([, v]) => !v).map(([i]) => i);
  if (uncovered.length) r.error(`uncovered (add cases, or justify in manifest.coverageExempt): ${uncovered.join(', ')}`);
  if (!invariants.length) r.warn('SPEC.md declares no invariants (expected "- **V1:** ..." bullets in §Invariants)');
  headerStatementReport(asserted, r);
  if (ctx.doc) fieldAssertionReport(ctx, asserted, patterns, r);

  if (exists(p.phases)) {
    const phases = L.parsePhases(readText(p.phases));
    if (!phases.length) r.error('IMPLEMENTATION_PHASES.md has no "## Phase N" headings');
    const byPhase = new Map(phases.map(n => [n, 0]));
    for (const c of cases.filter(x => !x.probe)) {
      if (!byPhase.has(c.phase)) r.error(`${c.file} ${c.id}: phase ${c.phase} is not in IMPLEMENTATION_PHASES.md`);
      else byPhase.set(c.phase, byPhase.get(c.phase) + 1);
    }
    for (const [n, count] of byPhase) {
      if (count) continue;
      if (interfaces.includes('browser')) r.warn(`Phase ${n} has no oracle cases (allowed only if graded by specs/fixtures/ui/ specs)`);
      else r.error(`Phase ${n} has no oracle cases (phase without fixture = gate fail)`);
    }
  }
  // What the cases state, read once here: the freeze preview says it in words (previewOf).
  ctx.oracle = { cfg, cases, asserted, items, credit };
  return { cfg, cases, uncovered };
}

// ========== Files of the frozen set that nothing reads ==========

/** Git's own files: they hold no text a builder could take for the spec. */
const GIT_FILES = new Set(['.gitkeep', '.keep', '.gitignore', '.gitattributes']);
const UNREAD_SHOWN = 8;
/** A script: its relative `require` and `import` name the modules it runs with. */
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const MODULE_ENDINGS = ['', '.cjs', '.js', '.mjs', '.ts', '.cts', '.mts', '.tsx', '.jsx', '.json'];

/**
 * The paths under a frozen folder that a command names, each a file or a folder: `specs/fixtures/hooks/reset.sh`,
 * `specs/fixtures/inputs/`. A pattern (`specs/fixtures/inputs/*.csv`, `…/${NAME}.sql`) names the folder it lies in.
 * A frozen folder itself names nothing: a command that reads all of specs/fixtures/ declares no file of it.
 */
function pathsNamed(texts) {
  const out = new Set();
  for (const t of texts) {
    for (const m of String(t).replace(/\\/g, '/').matchAll(/specs\/(?:fixtures|wireframes|spec)\/[^\s"'`<>|;,()]*/g)) {
      let tok = m[0];
      const wild = tok.search(/[*?{$[]/);
      if (wild >= 0) tok = tok.slice(0, tok.lastIndexOf('/', wild));
      tok = tok.replace(/\/+$/, '');
      if (tok.split('/').length > 2) out.add(tok);
    }
  }
  return out;
}

/** The modules a script requires or imports beside itself, as project-relative paths: each with the endings a loader tries. */
function modulesNamed(file, text) {
  const out = [];
  const dir = path.posix.dirname(file);
  for (const m of text.matchAll(/(?:\brequire\s*\(\s*|\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"`])(\.{1,2}\/[^'"`\n]*)\1/g)) {
    const at = path.posix.normalize(`${dir}/${m[2]}`).replace(/\/+$/, '');
    for (const e of MODULE_ENDINGS) out.push(`${at}${e}`, ...(e ? [`${at}/index${e}`] : []));
  }
  return out;
}

/**
 * The files of the frozen set that no tool reads and that nothing a tool reads names. A freeze locks the frozen
 * folders whole and whoever builds from the frozen set reads all of it (a spec-only author is given every file of
 * specs/contracts/): such a file is part of the spec to them, while no check and no case covers what it says.
 * Read for where it lies:
 *   specs/contracts/   manifest.json and the files it names in `artifacts`: nothing else declares a contract
 *   specs/fixtures/    oracle.config.json, cases/**.json, seed/ and adapters/ whole, and ui/ whole where the project
 *                      has the browser interface
 *   specs/wireframes/  where the project has the browser interface: <name>.html, <name>.aria.json and
 *                      <name>.capture.json directly in the folder
 *   specs/spec/        every *.md (a module)
 * Read because something that is read names it (not in specs/contracts/, and not a screen of a project without the
 * browser interface): a command of the configuration or of a `run` step, by the path of the file or of a folder
 * above it; SPEC.md, a module or DESIGN.md, by the path from specs/; the capture record of a screen, as its setup
 * module; a wireframe, by the path from its folder (a style sheet); a script that is read, as a module it requires.
 * SPEC.md, DESIGN.md and CODING_STANDARDS.md are read as they are. → [{ file, dir }], project-relative, sorted.
 */
function unreadFiles(p, interfaces) {
  const browser = Array.isArray(interfaces) && interfaces.includes('browser');
  const frozen = L.frozenFiles(p.root);
  const json = f => { try { return L.readJson(path.join(p.root, f)); } catch { return null; } };
  const text = f => readText(path.join(p.root, f)).replace(/\\/g, '/');
  const manifest = json('specs/contracts/manifest.json');
  const artifacts = L.isPlainObject(manifest) && L.isPlainObject(manifest.artifacts) ? Object.values(manifest.artifacts) : [];

  const placed = f => {
    const [, dir, rest] = /^specs\/([^/]+)\/(.+)$/.exec(f) || [];
    if (dir === 'contracts') return rest === 'manifest.json' || artifacts.includes(rest);
    if (dir === 'fixtures') return rest === 'oracle.config.json' || /^cases\/.+\.json$/.test(rest) || /^(?:seed|adapters)\//.test(rest) || (browser && rest.startsWith('ui/'));
    if (dir === 'wireframes') return browser && !rest.includes('/') && (rest.endsWith('.html') || rest.endsWith(L.UI_REFERENCE_SUFFIX) || rest.endsWith('.capture.json'));
    if (dir === 'spec') return rest.endsWith('.md');
    return true;
  };
  const left = new Set(frozen.filter(f => !GIT_FILES.has(path.posix.basename(f)) && !placed(f)));
  // Nothing names a file into these: the manifest alone declares a contract, and without the browser interface no build is compared with a screen.
  const closed = f => f.startsWith('specs/contracts/') || (!browser && (f.startsWith('specs/wireframes/') || f.startsWith('specs/fixtures/ui/')));
  const open = () => [...left].some(f => !closed(f));
  const named = by => { for (const f of [...left]) if (!closed(f) && by(f)) left.delete(f); };

  // What follows is read only where a file is left to account for: a project that keeps to the layout pays nothing.
  if (open()) {
    // A command: of the configuration (a hook, an adapter, a target) or of a `run` step, the one place a case names a file it runs with.
    const strings = [];
    const collect = v => { if (typeof v === 'string') strings.push(v); else if (Array.isArray(v)) v.forEach(collect); else if (L.isPlainObject(v)) Object.values(v).forEach(collect); };
    collect(json('specs/fixtures/oracle.config.json'));
    for (const f of frozen.filter(x => /^specs\/fixtures\/cases\/.+\.json$/.test(x))) {
      const data = json(f);
      for (const c of L.isPlainObject(data) && Array.isArray(data.cases) ? data.cases : []) {
        for (const step of L.isPlainObject(c) && Array.isArray(c.steps) ? c.steps : []) if (L.isPlainObject(step) && step.run) collect(step.run);
      }
    }
    const paths = [...pathsNamed(strings)];
    named(f => paths.some(n => f === n || f.startsWith(`${n}/`)));
  }
  if (open()) {
    // The spec: as SPEC.md and DESIGN.md link it (spec/img/flow.png, wireframes/tokens.css), or as a module beside it does (img/flow.png).
    const spec = `${L.specText(p.root)}\n${readText(p.design)}`.replace(/\\/g, '/');
    named(f => spec.includes(f.slice('specs/'.length)) || (f.startsWith('specs/spec/') && spec.includes(f.slice('specs/spec/'.length))));
  }
  if (browser && open()) {
    const top = frozen.filter(f => /^specs\/wireframes\/[^/]+$/.test(f));
    const setups = new Set();
    for (const f of top.filter(x => x.endsWith('.capture.json'))) {
      const rec = json(f);
      if (L.isPlainObject(rec) && typeof rec.setup === 'string' && rec.setup) setups.add(L.rel(p.root, path.resolve(p.root, rec.setup)));
    }
    named(f => setups.has(f));
    if ([...left].some(f => f.startsWith('specs/wireframes/'))) {
      const pages = top.filter(x => x.endsWith('.html')).map(text);
      named(f => f.startsWith('specs/wireframes/') && pages.some(t => t.includes(f.slice('specs/wireframes/'.length))));
    }
  }
  if (open()) {
    // A script that is read: the modules it requires, and theirs.
    const queue = frozen.filter(f => SCRIPT_FILE.test(f) && !left.has(f));
    while (queue.length && open()) {
      const from = queue.pop();
      for (const f of modulesNamed(from, text(from))) {
        if (!left.has(f) || closed(f)) continue;
        left.delete(f);
        if (SCRIPT_FILE.test(f)) queue.push(f);
      }
    }
  }
  return [...left].sort().map(f => ({ file: f, dir: f.split('/').slice(0, 2).join('/') }));
}

/** One warning per frozen folder that holds such files: which, what is read there, and what to do with each. */
function unreadFilesReport(p, interfaces, r) {
  const unread = unreadFiles(p, interfaces);
  const browser = Array.isArray(interfaces) && interfaces.includes('browser');
  const of = dir => unread.filter(u => u.dir === dir).map(u => u.file.slice(dir.length + 1));
  const names = list => `${list.slice(0, UNREAD_SHOWN).join(', ')}${list.length > UNREAD_SHOWN ? `, … (${list.length} in all)` : ''}`;
  const count = list => (list.length === 1 ? '1 file' : `${list.length} files`);
  const it = list => (list.length === 1 ? 'it' : 'them');
  const each = list => (list.length === 1 ? 'it' : 'each');
  // What makes such a file matter: it is locked and read as part of the spec, and nothing checks it.
  const kept = (list, as) => `A freeze locks ${it(list)} and whoever builds from the frozen set reads ${it(list)} as ${as}, while no check and no case covers what ${list.length === 1 ? 'it says' : 'they say'}`;
  const out = 'take it out of the frozen folders';
  // In a proof build the frozen set is a copy: nothing of it is settled there.
  const proof = isProof(readState(p));
  const todo = what => (proof ? 'This workspace is a proof build and its frozen set is a copy: nothing is changed here, the main workspace settles it (Stage 00 there)' : what);
  let list = of('specs/contracts');
  if (list.length) {
    r.warn(exists(p.manifest)
      ? `specs/contracts/ holds ${count(list)} that the manifest does not declare: ${names(list)}. ${kept(list, list.length === 1 ? 'a contract' : 'contracts')} (a spec-only author is given every file of this folder). ${todo(`Declare ${each(list)} in manifest.artifacts under its key, or ${out}`)}`
      : `specs/contracts/ holds ${count(list)} and no manifest.json to declare ${it(list)}: ${names(list)}. Contracts are written in Stage 03, against the accepted prototype, and a file that is there before is an input to that stage. ${todo(`Before the freeze, replace ${each(list)} by what the stage writes and declare it in the manifest, or ${out}`)}`);
  }
  list = of('specs/fixtures');
  if (list.length) r.warn(`specs/fixtures/ holds ${count(list)} that nothing reads: ${names(list)}. The oracle reads oracle.config.json, cases/*.json, seed/ and adapters/${browser ? ', ui/' : ' (ui/ only where the project has the browser interface)'}, and a file or folder that a command of the configuration or of a case names by its path. ${kept(list, 'part of the spec')}. ${todo(`Move ${each(list)} to where it is read, name it in the command that uses it, or ${out}`)}`);
  list = of('specs/wireframes');
  if (list.length) {
    r.warn(browser
      ? `specs/wireframes/ holds ${count(list)} that nothing reads: ${names(list)}. The tools read <name>.html, <name>.aria.json and <name>.capture.json directly in the folder, the setup module a capture record names, and a file a wireframe or DESIGN.md names by its path. ${kept(list, 'part of the spec')}. ${todo(`Put ${each(list)} where it is read, or ${out}`)}`
      : `specs/wireframes/ holds ${count(list)} and the project has no browser interface: ${names(list)}. No build is compared with a wireframe there. ${kept(list, 'part of the spec')}. ${todo(`If the project has screens, its type and manifest.interfaces say so; if not, ${out}`)}`);
  }
  list = of('specs/spec');
  if (list.length) r.warn(`specs/spec/ holds ${count(list)} that ${list.length === 1 ? 'is' : 'are'} no module (*.md) and that neither the spec text nor DESIGN.md names: ${names(list)}. ${kept(list, 'part of the spec')}. ${todo(`Name ${each(list)} where the spec uses it, or ${out}`)}`);
  return unread;
}

// ========== Citations: every derivedFrom entry names something that exists ==========

/** What a case may cite beyond the parsed contracts in ctx: section numbers per spec file, profile rules, decision rows, contract text. */
function citationIndex(p, ctx) {
  const sections = new Map();
  for (const f of L.specFiles(p.root)) {
    const nums = new Set();
    const text = readText(path.join(p.root, f));
    for (const m of text.matchAll(/^#{1,6}\s+(\d+(?:\.\d+)*)[.)]?\s/gm)) nums.add(m[1]);
    // A dotted number that opens a line, a list item or a table row labels a clause as well as a heading does.
    for (const m of text.matchAll(/^\s*(?:[-*|]\s*)?(?:\*\*|__)?(\d+(?:\.\d+)+)(?![\d.]*\d)/gm)) nums.add(m[1]);
    sections.set(f.replace(/^specs\//, ''), nums); // "SPEC.md" | "spec/<module>.md"
  }
  const ids = (text, re) => new Set([...text.matchAll(re)].map(m => m[1]));
  return {
    sections,
    profile: ids(readText(path.join(p.config, 'references', 'systems-standards.md')), /^\|\s*([A-Z]+-\d+)\s*\|/gm),
    // A spec-only export never carries the decision log (it is outside the frozen set): there a decision row cannot be looked up.
    decisions: exists(p.decisionLog) ? ids(readText(p.decisionLog), /^\|\s*(DEC\d+)\s*\|/gm) : null,
    // The text of one contract kind: openapi.yaml, errors.json, schema.sql | schema.prisma, storage.schema.json, api.d.ts, …
    contractText: kind => L.listFiles(p.contracts).filter(f => path.basename(f).toLowerCase().startsWith(`${kind}.`)).map(f => readText(f)).join('\n'),
    doc: ctx.doc || null,
  };
}

/** `name` stands in `text` as a whole word, not inside a longer identifier. */
function namesWord(text, name, flags = '') {
  return new RegExp(`(?<![A-Za-z0-9_])${L.escapeRegex(name)}(?![A-Za-z0-9_])`, flags).test(text);
}

/** Why a citation target (L.citationTargets) names nothing, or null when it resolves. */
function citationProblem(t, ix, ctx, invariants) {
  if (t.kind === 'section') {
    if (t.file) {
      const nums = ix.sections.get(t.file);
      if (!nums) return `there is no spec module specs/${t.file}`;
      return nums.has(t.n) ? null : `specs/${t.file} has no section ${t.n}`;
    }
    return [...ix.sections.values()].some(s => s.has(t.n)) ? null : `SPEC.md and its modules have no section ${t.n}`;
  }
  if (t.kind === 'invariant') return invariants.includes(t.id) ? null : `SPEC declares no invariant ${t.id}`;
  if (t.kind === 'profile') return ix.profile.has(t.id) ? null : `the Equivalence Profile has no rule ${t.id}`;
  if (t.kind === 'decision') return !ix.decisions || ix.decisions.has(t.id) ? null : `DECISION_LOG.md has no row ${t.id}`;
  if (t.kind !== 'contract') return null;
  // A contract entry: something the tools parse (an operation and its responses, a component, a path, an error code,
  // a machine, state or transition, a command), or any other name the contract file holds as a whole word.
  const { contract, name, status } = t;
  const own = (o, k) => L.isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, k);
  const parsed = ['openapi', 'errors', 'statecharts', 'cli'].includes(contract);
  if (contract === 'openapi') {
    const op = ctx.ops.find(o => o.operationId === name);
    if (op) {
      if (!status) return null;
      const declared = op.statuses.some(st => st.toLowerCase() === status.toLowerCase() || (/^\d{3}$/.test(status) && st !== 'default' && L.statusCovers(st, Number(status))));
      return declared ? null : `${name} declares no ${status} response in openapi`;
    }
    if (ix.doc && (Object.values(ix.doc.components || {}).some(group => own(group, name)) || own(ix.doc.paths, name))) return null;
  }
  if (contract === 'errors' && ctx.errorCodes.has(name)) return null;
  if (contract === 'statecharts' && (ctx.transitions.has(name) || ctx.machines.some(m => m.id === name || (m.states || []).some(s => s.id === name || `${m.id}.${s.id}` === name)))) return null;
  if (contract === 'cli' && ctx.commands.some(c => c.name === name || String(c.name).startsWith(`${name} `))) return null;
  const text = ix.contractText(contract);
  if (!text) return `specs/contracts/ has no ${contract} contract`;
  // Parsed contracts hold exact ids: the name as written. The others (DDL, JSON Schema, signatures) are read as text:
  // each dot-separated part ("notes.title": the table and the column), in any letter case.
  const named = parsed ? namesWord(text, name) : name.split('.').filter(Boolean).every(part => namesWord(text, part, 'i'));
  return named ? null : `the ${contract} contract names no "${name}"`;
}

// ========== Response-field assertion coverage ==========

function schemaFields(doc, schema, at, out, depth) {
  const s = flattenSchema(doc, schema);
  if (!s || depth > 5) return out;
  const t = Array.isArray(s.type) ? s.type.find(x => x !== 'null') : s.type || (s.properties ? 'object' : s.items ? 'array' : undefined);
  if (t === 'object' && s.properties) {
    for (const [k, v] of Object.entries(s.properties)) { out.add(`${at}.${k}`); schemaFields(doc, v, `${at}.${k}`, out, depth + 1); }
  } else if (t === 'array' && s.items) schemaFields(doc, s.items, `${at}[*]`, out, depth + 1);
  return out;
}

function literalLeaves(expected, at, out) {
  if (L.isMatcher(expected)) { if (!L.isVariableMatcher(expected) && !expected.$absent) out.add(at); return out; }
  if (Array.isArray(expected)) {
    if (!expected.length) out.add(at); // an exact [] pins the field and everything below it
    expected.forEach(e => literalLeaves(e, `${at}[*]`, out));
  } else if (L.isPlainObject(expected)) {
    if (!Object.keys(expected).length) out.add(at);
    for (const [k, v] of Object.entries(expected)) literalLeaves(v, `${at}.${k}`, out);
  } else out.add(at);
  return out;
}

/**
 * Which operation outcomes have no graded step that states headers? `oracle run` holds a response to the
 * contractual headers (profile HTTP-10) only where the step states them: all of them, or `{}` for none.
 */
function headerStatementReport(asserted, r) {
  const stated = new Map();
  for (const a of asserted) {
    for (const st of a.op.statuses.filter(x => x !== 'default' && L.statusCovers(x, a.status))) {
      const k = `op:${a.op.operationId}:${st}`;
      stated.set(k, stated.get(k) || a.headers !== undefined);
    }
  }
  if (!stated.size) return;
  const silent = [...stated].filter(([, v]) => !v).map(([k]) => k);
  r.note(`response headers stated: ${stated.size - silent.length}/${stated.size} operation outcome(s) (a step that states headers states every contractual one)`);
  if (silent.length) r.warn(`${silent.length} operation outcome(s) have no step that states headers — a contractual header sent there by mistake passes oracle run (state \`headers\` on one step of each; \`{}\` says "none"): ${silent.slice(0, 12).join(', ')}${silent.length > 12 ? ', …' : ''}`);
}

/** Which declared response fields are never pinned to a literal value by any case (declared freedoms excluded)? */
function fieldAssertionReport(ctx, asserted, variablePatterns, r) {
  const fields = [];
  for (const o of ctx.ops) {
    for (const st of o.statuses) {
      if (st === 'default') continue;
      const resp = L.deref(ctx.doc, (o.op.responses || {})[st]) || {};
      const content = resp.content || {};
      const media = content['application/json'] || content['application/problem+json'];
      if (!media || !media.schema) continue;
      for (const f of schemaFields(ctx.doc, media.schema, '$', new Set(), 0)) {
        if (variablePatterns.some(re => re.test(f.replace(/\[\*\]/g, '[0]')))) continue;
        fields.push({ key: `op:${o.operationId}:${st}`, op: o, st, path: f });
      }
    }
  }
  if (!fields.length) return;
  const pinned = new Map();
  for (const a of asserted) {
    if (a.body === undefined) continue;
    for (const st of a.op.statuses.filter(x => x !== 'default' && L.statusCovers(x, a.status))) {
      const k = `op:${a.op.operationId}:${st}`;
      if (!pinned.has(k)) pinned.set(k, new Set());
      literalLeaves(a.body, '$', pinned.get(k));
    }
  }
  const isPinned = f => [...(pinned.get(f.key) || [])].some(x => x === f.path
    || x.startsWith(`${f.path}.`) || x.startsWith(`${f.path}[`) // a descendant is pinned
    || f.path.startsWith(`${x}.`) || f.path.startsWith(`${x}[`)); // an ancestor is pinned to an exact value
  const open = fields.filter(f => !isPinned(f));
  r.note(`response fields pinned to literal values: ${fields.length - open.length}/${fields.length} (declared variable paths excluded)`);
  if (open.length) {
    r.warn(`${open.length} declared response field(s) are never pinned by any case — builders may diverge there unnoticed: ${open.slice(0, 12).map(f => `${f.key} ${f.path}`).join(', ')}${open.length > 12 ? ', …' : ''}`);
  }
}

// ========== Markdown tables ==========

function parseTables(text) {
  const lines = text.split(/\r?\n/);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|') || !/^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] || '')) continue;
    const header = cells(lines[i]);
    const rows = [];
    for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]));
    tables.push({ header, rows });
  }
  return tables;
}

/** Stage 03 Outcome Table ↔ contracts: every declared operation status / command exit code is listed, nothing extra. */
function outcomeTableGate(p, ctx) {
  const f = SWARM_FILE;
  const tables = parseTables(readText(path.join(p.root, f)));
  const t = [...tables].reverse().find(x => x.header.some(h => /operation|command/i.test(h)) && x.header.some(h => /status|exit/i.test(h)));
  if (!t) return [false, `${f}: no Outcome Table (columns "Operation / command" and "Status / exit")`];
  const nameCol = t.header.findIndex(h => /operation|command/i.test(h));
  const statusCol = t.header.findIndex(h => /status|exit/i.test(h));
  const expected = new Map();
  for (const o of ctx.ops) for (const st of o.statuses) if (st !== 'default') expected.set(`${o.operationId}:${st}`, false);
  for (const c of ctx.commands) for (const x of c.exitCodes) expected.set(`${c.name}:${x.code}`, false);
  const known = new Set([...ctx.ops.map(o => o.operationId), ...ctx.commands.map(c => c.name)]);
  const extra = [];
  for (const row of t.rows) {
    const name = (row[nameCol] || '').replace(/`/g, '').trim();
    const code = Number(((row[statusCol] || '').match(/\d{1,3}/) || [])[0]);
    if (!name || /^\.+$/.test(name)) continue;
    if (!known.has(name)) { extra.push(`${name} (not an operation/command in the contracts)`); continue; }
    if (Number.isNaN(code)) { extra.push(`${name} (no status/exit code)`); continue; }
    const key = [...expected.keys()].find(k => k.startsWith(`${name}:`) && L.statusCovers(k.slice(name.length + 1), code));
    if (key) expected.set(key, true);
    else extra.push(`${name} ${code}`);
  }
  const missing = [...expected.entries()].filter(([, v]) => !v).map(([k]) => k.replace(':', ' '));
  if (!expected.size) return [true, 'Outcome Table: no operations or commands to enumerate'];
  if (missing.length || extra.length) {
    return [false, `Outcome Table vs contracts — ${missing.length ? `missing: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ', …' : ''}` : ''}${missing.length && extra.length ? '; ' : ''}${extra.length ? `not declared in contracts: ${extra.slice(0, 8).join(', ')}` : ''}`];
  }
  return [true, `Outcome Table lists all ${expected.size} declared outcome(s)`];
}

function runCheck(p, { contractsOnly, specOnly, info }) {
  const r = new Report();
  decisionDriftReport(p, r);
  decisionSupersessionReport(p, r);
  answersReport(p, r);
  // The interfaces a manifest declares; before there is one, those of the project type the state names (none where neither can be read).
  const interfaces = ctx => {
    if (ctx.manifest) return ctx.manifest.interfaces;
    try { return (info || projectInfo(p, readState(p))).interfaces; } catch { return []; }
  };
  if (specOnly) {
    // Draft mode: no contracts yet (Stages 01–02). The project type comes from the state file, not a manifest.
    const ctx = { ops: [], errorCodes: new Map(), machines: [], transitions: new Map(), commands: [], manifest: null, typeDef: (info && info.typeDef) || null, matrix: null, draft: true };
    if (!exists(p.spec)) r.error('missing specs/SPEC.md');
    else checkSpecText(p, ctx, r);
    // In a draft too: what an adopted project or an earlier pipeline left in the frozen folders is there from the first stage on.
    unreadFilesReport(p, interfaces(ctx), r);
    return { r, ctx };
  }
  const ctx = checkContracts(p, r);
  if (!contractsOnly) checkFixtures(p, ctx, r);
  unreadFilesReport(p, interfaces(ctx), r);
  return { r, ctx };
}

// ========== State & evidence ==========

function readState(p) {
  if (exists(p.state)) {
    try { return L.readJson(p.state); } catch { /* fall through to template */ }
  }
  const tpl = path.join(p.config, 'sdd-state.json.template');
  return exists(tpl) ? L.readJson(tpl) : { lastCompletedStep: 0, stepName: STEP_ZERO, projectType: '' };
}

function projectInfo(p, state) {
  const matrix = L.readJson(p.matrix);
  let manifest = null;
  try { manifest = exists(p.manifest) ? L.readJson(p.manifest) : null; } catch { manifest = null; }
  const projectType = (manifest && manifest.projectType) || state.projectType || '';
  const typeDef = matrix.types[projectType] || null;
  const interfaces = (manifest && manifest.interfaces) || (typeDef ? typeDef.defaultInterfaces : []);
  return { matrix, manifest, projectType, typeDef, ui: !!(typeDef && typeDef.ui), interfaces };
}

function latestReport(p, prefix, accept) {
  if (!exists(p.oracleLogs)) return null;
  const reports = fs.readdirSync(p.oracleLogs)
    .filter(f => f.startsWith(prefix) && f.endsWith('.json'))
    .map(f => { try { return L.readJson(path.join(p.oracleLogs, f)); } catch { return null; } })
    .filter(Boolean)
    .filter(accept)
    .sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt)));
  return reports[0] || null;
}

function oracleRunGate(p, lock, freshAfter) {
  // Stage evidence is the "default" target only: a green run on another target says nothing about this build.
  const rep = latestReport(p, 'run-default', x => x.target === 'default');
  if (!rep) return [false, 'no oracle run on target "default" (run: node specs/.sdd/scripts/oracle.cjs run)'];
  if (!lock || rep.lockHash !== lock.hash || !rep.lockValid) return [false, 'latest oracle run on "default" was not made against the current, intact lock; re-run'];
  if (rep.filtered) return [false, 'latest oracle run on "default" was filtered (--phase/--case/--suite/--failed/--bail); run the full oracle'];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `latest oracle run (${rep.finishedAt}) predates this stage (${freshAfter}); re-run for fresh evidence`];
  if (rep.failed || rep.errored || !rep.total) return [false, `oracle run on "default": ${rep.passed}/${rep.total} passed, ${rep.failed} failed, ${rep.errored} errored`];
  return [true, `oracle run on "default": ${rep.passed}/${rep.total} passed against lock ${lock.hash.slice(0, 12)}`];
}

function uiSpecFiles(p) {
  return L.listFiles(p.uiFixtures).filter(f => /\.(spec|test)\.[cm]?[jt]s$/.test(f));
}

/**
 * When the run that wrote a UI report began, as the report says it (the JSON reporter of Playwright:
 * stats.startTime), in milliseconds; NaN where it does not say. The time of the file is not read: a clone, a
 * checkout, a copy or a `touch` gives a report of last month the time of today.
 */
function uiRunBegan(rep) {
  const at = L.isPlainObject(rep) && L.isPlainObject(rep.stats) ? rep.stats.startTime : null;
  return typeof at === 'string' ? Date.parse(at) : NaN;
}

function uiGate(p, lock, freshAfter) {
  const f = path.join(p.logs, 'ui-e2e.json');
  if (!exists(f)) return [false, 'no specs/logs/ui-e2e.json (PLAYWRIGHT_JSON_OUTPUT_FILE=specs/logs/ui-e2e.json npx playwright test --config specs/fixtures/ui/playwright.config.ts --reporter=json)'];
  let rep;
  try { rep = L.readJson(f); } catch (e) { return [false, e.message]; }
  const began = uiRunBegan(rep);
  if (!Number.isFinite(began)) return [false, 'specs/logs/ui-e2e.json does not say when its run began (stats.startTime, as the JSON reporter of Playwright writes it; the time of the file is not read); re-run the UI specs with --reporter=json'];
  if (!lock || !(began > Date.parse(lock.frozenAt))) return [false, `specs/logs/ui-e2e.json predates the current lock${lock ? ` (its run began ${rep.stats.startTime}, the freeze is of ${lock.frozenAt})` : ''}; re-run the UI specs`];
  if (freshAfter && !(began > Date.parse(freshAfter))) return [false, `specs/logs/ui-e2e.json predates this stage (its run began ${rep.stats.startTime}, the stage ${freshAfter}); re-run the UI specs`];
  const ran = new Set((rep.suites || []).map(s => path.basename(String(s.file || ''))));
  const missing = uiSpecFiles(p).map(x => path.basename(x)).filter(b => !ran.has(b));
  if (missing.length) return [false, `UI report did not run every frozen spec (missing: ${missing.join(', ')}); run the whole suite`];
  const st = rep.stats || {};
  // A flaky UI spec is observable nondeterminism, so it fails the gate like a hard failure.
  if (!(st.expected > 0) || st.unexpected || st.flaky) return [false, `UI specs: ${st.expected || 0} passed, ${st.unexpected || 0} failed, ${st.flaky || 0} flaky`];
  return [true, `UI specs: ${st.expected} passed, 0 failed, 0 flaky`];
}

const UI_REFERENCE_HOW = 'SDD_UI_OBS_FILE=specs/logs/ui-obs.jsonl on the run of the UI suite, then node specs/.sdd/scripts/oracle.cjs diff-ui --a specs/logs/ui-obs.jsonl --reference';

/** The rendered text a project declares variable (oracle.config.json#uiVariableText), as far as the file can be read. */
function uiVariableText(p) {
  try { return L.readJson(p.oracleConfig).uiVariableText || []; } catch { return []; }
}

/**
 * One build against the captured screen states (oracle.cjs diff-ui --reference): every state a frozen wireframe
 * shows is rendered with the test ids, roles, names and text of its capture. Before the freeze (`prototype`) the
 * report is bound to the captures and the declared variable text as they are now, and every wireframe needs its
 * capture; after it, to the lock, and a frozen set an older pipeline captured is compared as far as it can be.
 * Only the report of the target "default" counts. It is not a comparison of two builds: the L2 gate (diffGate)
 * reads another file, and this report cannot serve it.
 */
function uiReferenceGate(p, lock, freshAfter, { prototype = false, required = true } = {}) {
  const what = 'UI reference';
  const held = L.loadUiReferences(p.wireframes);
  if (held.errors.length) return [false, `${what}: ${held.errors.length} captured state(s) in specs/wireframes/ cannot be read (${idList(held.errors)})${prototype ? ' — capture each again (ui-capture.cjs)' : ''}`];
  if (prototype && held.missing.length) return [false, `${what}: ${held.missing.length} wireframe(s) have no captured state to compare a build with (${idList(held.missing)}: no <name>.aria.json) — capture each again with the current ui-capture.cjs`];
  if (!held.refs.length) {
    if (prototype && !required) return [true, `${what}: no screen state was captured (this project type has no wireframes), so the prototype is compared with none`];
    return prototype
      ? [false, `${what}: no captured state in specs/wireframes/ (ui-capture.cjs writes <name>.aria.json next to each wireframe)`]
      : [true, `${what}: the frozen wireframes hold no captured state (<name>.aria.json), so this build is compared with none; the next iteration that changes the frozen set captures them (ui-capture.cjs)`];
  }
  const rep = latestReport(p, 'uiref-', x => x.mode === 'diff-ui-reference' && x.label === 'default');
  if (!rep) return [false, `${what}: no comparison of ${prototype ? 'the prototype' : 'this build'} with the ${held.refs.length} captured state(s) (${UI_REFERENCE_HOW})`];
  // What the comparison read is what specs/wireframes/ holds: a report made on another folder (--reference DIR) is not about these captures.
  const sameReference = rep.referenceHash === L.uiReferenceHash(held.refs, uiVariableText(p));
  if (prototype) {
    if (!sameReference) return [false, `${what}: the latest comparison was not made with the captures and the uiVariableText of now; run the UI suite and compare again`];
  } else if (!lock || rep.lockHash !== lock.hash || !rep.lockValid) return [false, `${what}: the latest comparison was not made against the current, intact lock; run the UI suite and compare again`];
  else if (!sameReference) return [false, `${what}: the latest comparison did not read the captured states of specs/wireframes/ (--reference named another folder); compare again, without a folder`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `${what}: the latest comparison (${rep.finishedAt}) predates this stage (${freshAfter}); run the UI suite and compare again`];
  const file = rep.observed ? path.resolve(p.root, rep.observed.file) : null;
  if (!file || !exists(file) || L.hashFile(file) !== rep.observed.hash) return [false, `${what}: the observations that were compared (${rep.observed ? rep.observed.file : 'specs/logs/ui-obs.jsonl'}) are missing, or a later run of the suite wrote them again; compare again`];
  if (rep.divergentCases || !rep.totalCases) {
    const ids = [...new Set((rep.divergences || []).map(d => d.case))];
    return [false, `${what}: ${rep.divergentCases || 0} of ${rep.totalCases || 0} captured state(s) are not rendered as captured (${idList(ids)}) — the code is fixed, or the capture is: ${prototype ? 'captured again, its data made reachable (--reset, a setup module), a value that varies declared (oracle.config.json#uiVariableText)' : 'Stage 00'}`];
  }
  const tail = held.missing.length ? `; ${held.missing.length} wireframe(s) without one are compared with nothing` : '';
  return [true, `${what}: ${rep.totalCases} captured state(s) rendered as captured, zero divergences${tail}`];
}

function diffGate(p, lock, freshAfter, prefix, label) {
  const rep = latestReport(p, prefix, () => true);
  if (!rep) return [false, `no ${label} report between two independent builds (Stage 07 §L2)`];
  if (!lock || rep.lockHash !== lock.hash || !rep.lockValid) return [false, `${label}: build A was not on the current, intact lock; re-run`];
  if (rep.bRoot && path.resolve(rep.bRoot) === path.resolve(p.root)) return [false, `${label}: build B's workspace (--b-root) is this workspace; two instances of one build are not a second build (sdd.cjs export gives build B its own workspace)`];
  if (rep.bLockHash !== lock.hash || !rep.bLockValid) return [false, `${label}: build B's workspace (--b-root) is not on the same intact lock (B ${rep.bLockHash ? rep.bLockHash.slice(0, 12) : 'unknown'}); re-export and rebuild B`];
  if (rep.filtered) return [false, `${label} was filtered; run it unfiltered`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `latest ${label} (${rep.finishedAt}) predates this stage; re-run`];
  if (rep.errored) return [false, `${label} ${rep.a} vs ${rep.b}: ${rep.errored} case(s) errored`];
  if (rep.divergentCases) return [false, `${label} ${rep.a} vs ${rep.b}: ${rep.divergentCases} divergent, ${rep.divergences.length} divergence(s) → Stage 00`];
  return [true, `${label} ${rep.a} vs ${rep.b}: ${rep.totalCases} observation(s), zero divergences`];
}

/** Interpretation diff: two independent authors predicted the same requests from the spec with zero gaps. */
function expectDiffGate(p, freshAfter, mustBindFixtures, minCases = 1) {
  const fixturesHash = exists(p.cases) ? L.hashTree(p.cases) : null;
  const rep = latestReport(p, 'expectdiff-', x => !mustBindFixtures || (fixturesHash && (x.aHash === fixturesHash || x.bHash === fixturesHash)));
  const what = mustBindFixtures ? 'interpretation diff of the final oracle (A = specs/fixtures/cases)' : 'interpretation diff of the Outcome Table';
  if (!rep) return [false, `no ${what}: oracle.cjs diff-expect --a … --b … (two independent authors)`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `${what} predates this stage; re-run it`];
  if (rep.identical || rep.aHash === rep.bHash) return [false, `${what}: A and B are byte-identical — B must be predicted independently from a strip-expect skeleton`];
  // Two predictions that hold cases of one import: as the comparison found it, and as the receipts say now.
  const one = rep.sides && rep.sides.a === 'prediction' && rep.sides.b === 'prediction'
    ? [...new Set([...(Array.isArray(rep.oneReading) ? rep.oneReading.filter(d => typeof d === 'string') : []), ...PR.sharedReading(PR.provenance(p, rep.aHash, sideDir(rep, 'a')), PR.provenance(p, rep.bHash, sideDir(rep, 'b')))])].sort()
    : [];
  if (one.length) return [false, `${what}: A and B both hold predictions of ${one.join(', ')} — for those cases the two sides are one reading. Each author predicts in a folder of its own, which takes in only that author's earlier import (--predictions); then diff-expect again`];
  if ((rep.totalCases || 0) < minCases) return [false, `${what} compared ${rep.totalCases || 0} case(s); at least ${minCases} needed (one per operation/command)`];
  if (rep.divergentCases) return [false, `${what}: ${rep.gaps.length} gap(s) in ${rep.divergentCases} case(s) — resolve them in the spec`];
  return [true, `${what}: ${rep.totalCases} case(s), zero gaps${predictionNote(p, rep)}`];
}

/** The directory a spec-only side of an interpretation diff lay in, as the receipt the comparison found for it names it. */
function sideDir(rep, side) {
  const from = L.isPlainObject(rep.predictions) ? rep.predictions[side] : null;
  return L.isPlainObject(from) && typeof from.out === 'string' ? from.out : undefined;
}

/**
 * Where the spec-only side(s) of an interpretation diff were written, as far as the tool can tell: in a workspace
 * of `sdd.cjs export --predictor` (and from which text of the spec), or somewhere it cannot see. Said, never
 * enforced: a tool cannot prove what an author read, it can only show whether the answers were out of reach.
 */
function predictionNote(p, rep) {
  if (!rep.sides) return '';
  const notes = [];
  for (const side of ['a', 'b']) {
    if (rep.sides[side] !== 'prediction') continue;
    const from = PR.provenance(p, rep[`${side}Hash`], sideDir(rep, side));
    const S = side.toUpperCase();
    if (!from) notes.push(`${S} was not written in a predictor workspace (sdd.cjs export --predictor)`);
    else if (from.changed.length) notes.push(`${S} was written in a predictor workspace, from an earlier text (${from.changed.length} file(s) changed since)${PR.carriedNote(from)}`);
    else notes.push(`${S} was written in a predictor workspace, from the files as they are now${PR.carriedNote(from)}`);
  }
  return notes.length ? `; ${notes.join('; ')}` : '';
}

function lockGate(p) {
  const v = L.verifyLock(p.root);
  if (!v.exists) return [[false, 'no specs/spec.lock.json (freeze at end of Stage 04)'], v];
  if (!v.valid) return [[false, `frozen set modified since lock v${v.lock.lockVersion}: ${lockChanges(v).join('; ') || 'lock file tampered'}`], v];
  return [[true, `lock v${v.lock.lockVersion} intact (${v.lock.hash.slice(0, 12)})`], v];
}

/** Every difference between the lock and the frozen set: the pipeline pin as one line, then the spec files. */
function lockChanges(v) {
  const out = [];
  const pl = L.pipelineLine(v);
  if (pl) out.push(pl);
  const files = [...v.modified.map(f => `~${f}`), ...v.added.map(f => `+${f}`), ...v.removed.map(f => `-${f}`)];
  if (files.length) out.push(files.join(', '));
  return out;
}

/** Spec-file counts for a modified lock, e.g. "2 changed, 1 added, 0 removed" — or null when only the pipeline moved. */
function specFileCounts(v) {
  if (!v.modified.length && !v.added.length && !v.removed.length) return null;
  return `${v.modified.length} changed, ${v.added.length} added, ${v.removed.length} removed`;
}

const lockFileCount = l => l.modified.length + l.added.length + l.removed.length;
const lockTileText = l => { const n = lockFileCount(l); return [l.pipeline.changed ? 'pipeline changed' : null, n ? `${n} spec file(s) changed` : null].filter(Boolean).join(', '); };

const REFREEZE_HINT = v => v && v.pipeline && v.pipeline.changed && !specFileCounts(v) ? ` — re-freeze with the user's approval: \`sdd.cjs preview\` (its page says that only the pipeline differs), then \`sdd.cjs freeze --reason "upgrade: ${v.pipeline.to}" --approved-by "<user>"\`` : '';

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** What a start keeps of a file that was there: the hash `said` gives. */
const SAID = /^[0-9a-f]{64}$/;

/**
 * What a working file says, as a hash: its characters without their layout. Line endings, spaces, tabs and empty
 * lines are not read, and a rule of dashes (a table's, a horizontal one) is one dash however long it is drawn. So a
 * file that was saved again, checked out on another system or laid out again by a formatter says the same.
 * null: no such file, or none that can be read.
 */
function said(fp) {
  let text;
  try { text = fs.readFileSync(fp, 'utf8'); } catch { return null; }
  const lines = text.split(/\r\n?|\n/).map(l => l.replace(/\s+/g, '')).map(l => (/^[|:-]*-[|:-]*$/.test(l) ? l.replace(/-+/g, '-') : l));
  return require('crypto').createHash('sha256').update(lines.join('')).digest('hex');
}

/**
 * A required working file. With `fresh` (stageStart) it must also have been written during this stage: it says
 * something else than when the stage began. Where that start kept nothing of the file, the time of the file
 * decides, as it did before a start kept anything, and the line says so.
 */
function fileGate(p, f, why, fresh) {
  const fp = path.join(p.root, f);
  if (!exists(fp)) return [false, `missing ${f}${why ? ` (${why})` : ''}`];
  if (!fresh) return [true, `${f} exists`];
  // null: the file was not there. A hash: what it said. Anything else is no record of this file, as where the start does not name it.
  const was = fresh.files && hasOwn(fresh.files, f) ? fresh.files[f] : undefined;
  if (was === null || (typeof was === 'string' && SAID.test(was))) {
    const now = said(fp);
    if (now === null) return [false, `${f} cannot be read`];
    if (now === was) return [false, `${f} was not updated during this stage: it says what it said when the stage began (${fresh.at}). Saving it again is no update; a stage that adds nothing to it says so there, in a line with its date and what it follows`];
    return [true, `${f} updated this stage`];
  }
  if (!(fs.statSync(fp).mtime.toISOString() > fresh.at)) return [false, `${f} was not updated during this stage (older than ${fresh.at})`];
  return [true, `${f} updated this stage (by the time of the file: what it said when the stage began is not on record)`];
}

const VERDICT_PASS = /^\**Verdict:?\**:?\s*PASS\b/m;

/** Parse the reconciliation table(s): every row's Drift cell must be ✅ or ❌; any ❌ fails. */
function reconGate(p, fresh) {
  const f = RECON_FILE;
  const fg = fileGate(p, f, 'Stage 05 reconciliation', fresh);
  if (!fg[0]) return fg;
  const lines = readText(path.join(p.root, f)).split(/\r?\n/);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  let rows = 0;
  let drift = 0;
  const odd = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].trim().startsWith('|') ? cells(lines[i]) : null;
    const col = head ? head.findIndex(c => /^drift\??$/i.test(c)) : -1;
    if (col < 0 || !/^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] || '')) continue; // GFM delimiter row
    for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) {
      const v = cells(lines[i])[col] || '';
      rows++;
      if (v === '❌') drift++;
      else if (v !== '✅') odd.push(v || '(empty)');
    }
  }
  if (!rows) return [false, `${f} has no table with a "Drift" column`];
  if (odd.length) return [false, `${f}: Drift cells must be ✅ or ❌ (found ${odd.slice(0, 3).join(', ')})`];
  if (drift) return [false, `${f}: ${drift} ❌ drift entr${drift === 1 ? 'y' : 'ies'}`];
  return [true, `reconciliation: ${rows} row(s), zero ❌ drift`];
}

// ========== Decision log: append-only ==========

const DECISIONS_FP = 'specs/logs/decisions.fingerprint.json';

/** Every `| DECnnn |` row of specs/DECISION_LOG.md → a short hash of the row (whitespace-normalized). */
function decisionRows(p) {
  const out = {};
  for (const line of readText(p.decisionLog).split(/\r?\n/)) {
    const m = line.match(/^\|\s*(DEC\d{3})\s*\|/);
    if (m) out[m[1]] = require('crypto').createHash('sha256').update(line.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
  }
  return out;
}

/** Written at every transition: the rows as they were. The log is append-only; a later edit of an earlier row is drift. */
function writeDecisionFingerprint(p, ts) {
  if (!exists(p.decisionLog)) return;
  fs.mkdirSync(p.logs, { recursive: true });
  L.writeJson(path.join(p.root, DECISIONS_FP), { ts, rows: decisionRows(p) });
}

function decisionDrift(p) {
  const fp = path.join(p.root, DECISIONS_FP);
  if (!exists(fp) || !exists(p.decisionLog)) return null;
  let base;
  try { base = L.readJson(fp); } catch { return null; }
  const now = decisionRows(p);
  const changed = Object.keys(base.rows || {}).filter(k => now[k] && now[k] !== base.rows[k]);
  const removed = Object.keys(base.rows || {}).filter(k => !now[k]);
  return { ts: base.ts, changed, removed };
}

function decisionDriftReport(p, r) {
  const d = decisionDrift(p);
  if (!d) return;
  if (d.changed.length) r.warn(`DECISION_LOG.md is append-only, but ${d.changed.length} row(s) recorded at ${d.ts} were rewritten since: ${d.changed.slice(0, 8).join(', ')}${d.changed.length > 8 ? ', …' : ''} — a changed decision is a new entry that cites the old one; derived artifacts (traceability, design packages) cite rows by id`);
  if (d.removed.length) r.warn(`DECISION_LOG.md: ${d.removed.length} row(s) recorded at ${d.ts} are gone: ${d.removed.slice(0, 8).join(', ')} — never delete an entry; supersede it`);
}

// Supersession: a row whose text says `supersedes DECnnn` (case-insensitive, one or more ids) replaces those rows.
// The replaced rows stay in the log (append-only) but no longer count: a [PENDING-<ROLE>] row that is superseded
// drops off the agenda, readiness and the dashboard.
const PENDING_TAG = /\[PENDING-([A-Z][A-Z0-9-]*)\]/g;
const DECISION_ROW = /^\|\s*(DEC\d{3})\s*\|\s*((?:[^|\\]|\\.)*?)\s*\|/;

/** The ids a row says it supersedes: `supersedes DEC003`, `Supersedes DEC003, DEC005 and DEC007`. */
function supersededIdsIn(line) {
  const ids = [];
  for (const m of line.matchAll(/\bsupersedes\s+((?:DEC\d{3}\b[\s,;&]*(?:and\s+)?)+)/gi)) {
    for (const id of m[1].match(/DEC\d{3}/gi) || []) ids.push(id.toUpperCase());
  }
  return ids;
}

/** The cells of a table row; a `\|` inside a cell is a bar of its text. */
const rowCells = line => line.trim().replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
const DECISION_COLUMNS = ['#', 'decision', 'options considered', 'choice', 'rationale', 'reflected in'];

/**
 * Every `| DECnnn |` row of specs/DECISION_LOG.md in file order: { id, title, roles, supersedes, line }, and its
 * cells by the column they are in (decision, options, choice, rationale, reflected): the header of the table a row
 * is in names them, and a log without one is read in the template's order.
 */
function decisionEntries(p) {
  const out = [];
  const lines = readText(p.decisionLog).split(/\r?\n/);
  let columns = DECISION_COLUMNS;
  lines.forEach((line, i) => {
    if (line.trim().startsWith('|') && /^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] || '')) { columns = rowCells(line).map(c => c.toLowerCase()); return; }
    const m = line.match(DECISION_ROW);
    if (!m) return;
    const cells = rowCells(line);
    const cell = name => { const at = columns.findIndex(c => c.startsWith(name)); return at >= 0 ? cells[at] || '' : ''; };
    out.push({ id: m[1], title: m[2].replace(/\s+/g, ' ').slice(0, 160), roles: [...new Set([...line.matchAll(PENDING_TAG)].map(x => x[1]))], supersedes: supersededIdsIn(line).filter(id => id !== m[1]), line, decision: cell('decision') || cells[1] || '', options: cell('options'), choice: cell('choice'), rationale: cell('rationale'), reflected: cell('reflected') });
  });
  return out;
}

/** The set of ids that some row of the log supersedes. */
function supersededDecisions(p) {
  const out = new Set();
  for (const e of decisionEntries(p)) for (const id of e.supersedes) out.add(id);
  return out;
}

/** The [PENDING-<ROLE>]-tagged rows that no row supersedes — the agenda's, readiness's and the dashboard's one rule. */
function pendingDecisions(p) {
  const superseded = supersededDecisions(p);
  return decisionEntries(p).filter(e => e.roles.length && !superseded.has(e.id));
}
const pendingTagCount = p => pendingDecisions(p).reduce((n, e) => n + e.roles.length, 0);

/** `supersedes` must name rows that exist; a pending row cited by a later row that does not say `supersedes` is probably an answer that forgot the word. */
function decisionSupersessionReport(p, r) {
  const entries = decisionEntries(p);
  if (!entries.length) return;
  const known = new Set(entries.map(e => e.id));
  for (const e of entries) for (const id of e.supersedes) if (!known.has(id)) r.error(`DECISION_LOG.md: ${e.id} supersedes ${id}, which is not in specs/DECISION_LOG.md`);
  const superseded = supersededDecisions(p);
  entries.forEach((e, i) => {
    if (!e.roles.length || superseded.has(e.id)) return;
    const citing = entries.slice(i + 1).filter(later => new RegExp(`\\b${e.id}\\b`).test(later.line)).map(later => later.id);
    if (citing.length) r.warn(`DECISION_LOG.md: ${citing.join(', ')} cite${citing.length === 1 ? 's' : ''} pending ${e.id} without superseding it — if that row is the answer, write "supersedes ${e.id}" in it so ${e.id} drops off the agenda`);
  });
}

// ========== Gap register, rulings ledger, slice cap (prototype-first pipeline) ==========

const GAPS_FILE = 'specs/GAPS.md';
const GAP_KINDS = ['policy', 'technical', 'builder', 'ui', 'oracle'];
const GAP_STATUSES = ['open', 'resolved', 'confirmed', 'deferred'];
// G-001 by default; projects that already number gaps keep their scheme (G04-01, G-S2, G-UI1).
const GAP_ID = /^G[0-9A-Za-z]*-[0-9A-Za-z]+$/;
const GAP_REF = /\bG[0-9A-Za-z]*-[0-9A-Za-z]+\b/g;
// Stage 03 (hardening) working files: Outcome Table + Red Team rounds, rulings ledger, prototype Decision Inventory.
const SWARM_FILE = L.SWARM_FILE;
const RULINGS_FILE = L.RULINGS_FILE;
const DECISIONS_FILE = 'specs/logs/03-decisions.md';
const RULING_STATUSES = ['fixed', 'rejected', 'advisory', 'gap', 'open'];
const DEFAULT_SLICE_CAP = 150;
const SWARM_ROUND_CAP = 3;

function citesDecision(p, id) {
  return !!id && new RegExp(`\\b${id}\\b`).test(readText(p.decisionLog));
}

/** Rows of the first table carrying the required columns, as objects keyed by lower-case header. */
function ledgerRows(text, required) {
  const t = parseTables(text).find(x => required.every(col => x.header.some(h => h.toLowerCase() === col)));
  if (!t) return null;
  const keys = t.header.map(h => h.toLowerCase());
  return t.rows.filter(r => r.some(c => c && !/^\.+$/.test(c))).map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').replace(/`/g, '').trim()])));
}

/** specs/GAPS.md → { rows, errors }; rows === null when the file does not exist. */
function readGaps(p) {
  const fp = path.join(p.root, GAPS_FILE);
  if (!exists(fp)) return { rows: null, errors: [] };
  const rows = ledgerRows(readText(fp), ['id', 'kind', 'status']);
  if (!rows) return { rows: [], errors: [`${GAPS_FILE}: no table with columns ID | Stage | Kind | Gap | Draft assumption | Status`] };
  const errors = [];
  for (const r of rows) {
    const where = `${GAPS_FILE} ${r.id || '(no id)'}`;
    if (!GAP_ID.test(r.id)) errors.push(`${where}: ID must look like G-001 (a project prefix is fine: G04-01, G-S2)`);
    r.kind = r.kind.toLowerCase();
    r.status = r.status.toLowerCase();
    if (!GAP_KINDS.includes(r.kind)) errors.push(`${where}: Kind "${r.kind}" is not one of ${GAP_KINDS.join('|')}`);
    if (!GAP_STATUSES.includes(r.status)) errors.push(`${where}: Status "${r.status}" is not one of ${GAP_STATUSES.join('|')}`);
    if (r.status === 'deferred') {
      const dec = (Object.values(r).join(' ').match(/\bDEC\d+\b/) || [])[0];
      if (!dec) errors.push(`${where}: deferred gaps must cite the DECnnn that moved them to a later slice`);
      else if (!citesDecision(p, dec)) errors.push(`${where}: cites ${dec}, which is not in specs/DECISION_LOG.md`);
    }
  }
  return { rows, errors };
}

/** allowOpen: Stages 01–03 record gaps; Stage 04 (freeze) requires every gap closed or deferred by decision. */
function gapsGate(p, { requireFile, allowOpen }) {
  const { rows, errors } = readGaps(p);
  if (rows === null) return requireFile ? [false, `missing ${GAPS_FILE} (gap register: every unresolved question and every uncited prototype decision)`] : [true, `no ${GAPS_FILE} (nothing recorded as open)`];
  if (errors.length) return [false, `${errors.length} malformed gap row(s): ${errors.slice(0, 3).join('; ')}`];
  const open = rows.filter(r => r.status === 'open');
  if (!allowOpen && open.length) {
    const policy = open.filter(r => r.kind === 'policy').length;
    return [false, `${GAPS_FILE}: ${open.length} open gap(s) (${policy} policy, need the user) — resolve, confirm, or defer to a later slice with a DECnnn before freezing`];
  }
  return [true, `${GAPS_FILE}: ${rows.length} row(s), ${open.length} open${allowOpen ? ' (allowed until Stage 04)' : ''}`];
}

/** Stage 03 rulings ledger: every triaged finding has a ruling; nothing is left open. */
function rulingsGate(p, fresh) {
  const fg = fileGate(p, RULINGS_FILE, 'Stage 03 rulings ledger', fresh);
  if (!fg[0]) return fg;
  const rows = ledgerRows(readText(path.join(p.root, RULINGS_FILE)), ['id', 'ruling', 'status']);
  if (!rows) return [false, `${RULINGS_FILE}: no table with columns ID | Round | Persona | Finding | Fork | Ruling | Status`];
  const bad = rows.filter(r => !RULING_STATUSES.includes(r.status.toLowerCase()));
  if (bad.length) return [false, `${RULINGS_FILE}: Status must be ${RULING_STATUSES.join('|')} (found ${bad.slice(0, 3).map(r => r.status || '(empty)').join(', ')})`];
  const open = rows.filter(r => r.status.toLowerCase() === 'open');
  if (open.length) return [false, `${RULINGS_FILE}: ${open.length} open finding(s) — rule each one (blocking findings left after round ${SWARM_ROUND_CAP} go to the user, or to ${GAPS_FILE} as status gap)`];
  const gaps = readGaps(p).rows || [];
  const ids = new Set(gaps.map(g => g.id));
  const dangling = rows.filter(r => r.status.toLowerCase() === 'gap').filter(r => !(Object.values(r).join(' ').match(GAP_REF) || []).some(g => ids.has(g)));
  if (dangling.length) return [false, `${RULINGS_FILE}: ${dangling.length} finding(s) ruled "gap" without a G-nnn row in ${GAPS_FILE} (${dangling.slice(0, 3).map(r => r.id).join(', ')})`];
  return [true, `rulings: ${rows.length} finding(s) ruled, none open`];
}

function readTransitions(p) {
  return readText(p.transitions).split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
}

/**
 * What the oracle wrote a report for after `since` (specs/logs/activity.jsonl; null: from the first line): per
 * command, how many reports, how many of them not green, and how long the commands ran.
 */
function oracleActivity(p, since) {
  const from = since ? Date.parse(since) : NaN;
  const by = new Map();
  for (const a of L.readActivity(p)) {
    const at = Date.parse(a.ts);
    // A line with no moment cannot be placed in a stage; one written at the moment of a transition belongs to the stage that ended.
    if (a.tool !== 'oracle' || !/^[a-z][a-z-]*$/.test(a.cmd) || !Number.isFinite(at) || (Number.isFinite(from) && at <= from)) continue;
    const o = by.get(a.cmd) || { n: 0, red: 0, ms: 0 };
    o.n++;
    if (a.failing > 0) o.red++;
    if (Number.isFinite(a.ms) && a.ms > 0) o.ms += a.ms;
    by.set(a.cmd, o);
  }
  return Object.fromEntries(by);
}

/** `## 🔄 Iteration N` headings in the append-only swarm log, across every iteration so far. */
function swarmHeadings(p) {
  return L.swarmHeadings(p.root);
}

/** Rounds of the current iteration: headings logged since the transition that opened it (01, 01b or 00 records the count it found). */
function swarmRounds(p) {
  return L.swarmRounds(p);
}

/** Declared outcomes as coverage keys: every non-default operation status and every CLI exit code. */
function declaredOutcomes(ctx) {
  return [
    ...ctx.ops.flatMap(o => o.statuses.filter(x => x !== 'default').map(x => `op:${o.operationId}:${x}`)),
    ...ctx.commands.flatMap(c => c.exitCodes.map(x => `cmd:${c.name}:${x.code}`)),
  ];
}

/**
 * The slice is what this iteration adds: declared outcomes absent from the last lock (`freeze` records them).
 * No lock → the first slice, counted from zero. slice === null → the lock predates the record (the next freeze adds it).
 */
function sliceOutcomes(p, ctx) {
  const all = declaredOutcomes(ctx);
  if (!exists(p.lock)) return { total: all.length, slice: all.length };
  let frozen = null;
  try { frozen = L.readJson(p.lock).outcomes; } catch { /* unreadable lock: lockGate reports it */ }
  if (!Array.isArray(frozen)) return { total: all.length, slice: null };
  const prev = new Set(frozen);
  return { total: all.length, slice: all.filter(k => !prev.has(k)).length };
}

/** Operation ids named in SPEC.md §5 (bullet, table row or heading starting with a backticked identifier), index and modules together. */
function specOperationNames(p) {
  const files = L.specFiles(p.root);
  if (!files.length) return [];
  const sec = specSection(files.map(f => readText(path.join(p.root, f))).join('\n'), 5) || '';
  return [...new Set([...sec.matchAll(/^\s*(?:[-*]|\||#+)\s*(?:[\d.]+\s+)?`([A-Za-z_][\w.-]*)`/gm)].map(m => m[1]))];
}

/**
 * What the accepted prototype declares, recorded in its Stage 02 transition row (sliceLedger reads it back at Stage 03).
 * Contract outcome keys when the contracts exist and check clean; else the operations SPEC.md §5 names (`spec:<id>`);
 * else null with a note. The row keeps every other field.
 */
function acceptedOutcomes(p) {
  if (exists(p.manifest)) {
    try {
      const { r, ctx } = runCheck(p, { contractsOnly: true });
      if (!r.errors.length) return { outcomes: declaredOutcomes(ctx).sort(), outcomesSource: 'contracts' };
    } catch { /* unreadable contracts: fall back to the spec */ }
  }
  const ops = specOperationNames(p);
  if (ops.length) return { outcomes: ops.map(n => `spec:${n}`), outcomesSource: 'spec' };
  return { outcomes: null, outcomesSource: null, outcomesNote: 'no contracts and no operation named in SPEC.md §5 at acceptance: under a rolling cadence this slice\'s outcomes are counted with the next accepted prototype\'s (or as the whole set)' };
}

const outcomeOp = k => String(k).split(':')[1] || '';

/**
 * Rolling cadence: one entry per prototype accepted since the last lock (Stage 02 rows of transitions.jsonl), each sized by the
 * current declared outcomes it introduced. An outcome belongs to the first slice whose row recorded its key, else to the first slice
 * whose row recorded its operation (spec rows name operations only), else — added while hardening, under no accepted prototype —
 * to the last slice (`hardening` counts them). Outcomes in the lock belong to no slice. slice === null: the lock predates recording.
 * No row since the lock → slices is empty and `slice` is the whole set (the default cadence's count).
 */
function sliceLedger(p, ctx) {
  const all = declaredOutcomes(ctx);
  let lockKeys = [];
  let since = null;
  if (exists(p.lock)) {
    let lock = null;
    try { lock = L.readJson(p.lock); } catch { /* unreadable lock: lockGate reports it */ }
    if (!lock || !Array.isArray(lock.outcomes)) return { total: all.length, slice: null, slices: null };
    lockKeys = lock.outcomes;
    since = lock.frozenAt || null;
  }
  const lockSet = new Set(lockKeys);
  const seenKeys = new Set(lockKeys);
  const seenOps = new Set(lockKeys.map(outcomeOp));
  const slices = [];
  for (const t of readTransitions(p).filter(t => t.completed === L.STAGES['02'].name && (!since || t.ts > since))) {
    const keys = Array.isArray(t.outcomes) ? t.outcomes : [];
    const ops = new Set(keys.map(outcomeOp).filter(o => o && !seenOps.has(o)));
    const fresh = new Set(keys.filter(k => !seenKeys.has(k)));
    slices.push({ n: slices.length + 1, ts: t.ts, approvedBy: t.approvedBy || null, source: t.outcomesSource || null, size: 0, hardening: 0, _keys: fresh, _ops: ops });
    keys.forEach(k => seenKeys.add(k));
    ops.forEach(o => seenOps.add(o));
  }
  const fresh = all.filter(k => !lockSet.has(k));
  if (!slices.length) return { total: all.length, slice: fresh.length, slices: [] };
  for (const k of fresh) {
    let s = slices.find(x => x._keys.has(k)) || slices.find(x => x._ops.has(outcomeOp(k)));
    if (!s) { s = slices[slices.length - 1]; s.hardening++; }
    s.size++;
  }
  return { total: all.length, slice: fresh.length, slices: slices.map(({ _keys, _ops, ...rest }) => rest) };
}

/** "#1 9, #2 21 (3 added in hardening)" — one entry per accepted slice. */
function sliceList(slices) {
  return slices.map(s => `#${s.n} ${s.size}${s.hardening ? ` (${s.hardening} added in hardening)` : ''}`).join(', ');
}

function sliceCapGate(p, ctx) {
  const m = ctx.manifest || {};
  const cap = m.sliceCap || DEFAULT_SLICE_CAP;
  const needsDecision = cap > DEFAULT_SLICE_CAP;
  if (needsDecision && !citesDecision(p, m.sliceCapDecision)) return [false, `manifest.sliceCap ${cap} exceeds the default ${DEFAULT_SLICE_CAP}: manifest.sliceCapDecision must cite a DECnnn in specs/DECISION_LOG.md`];
  const split = 'split the slice with the user, or raise manifest.sliceCap with a recorded user decision';
  if (m.prototypeCadence === 'rolling') {
    // Several prototypes were accepted before this hardening pass: the cap reads per accepted slice, not for their sum.
    const { total, slice, slices } = sliceLedger(p, ctx);
    if (slice === null) return [true, `slice size unknown: specs/spec.lock.json predates outcome recording (the next freeze records it); ${total} declared outcome(s) in total (cap ${cap} per slice)`];
    if (!slices.length) {
      if (slice > cap) return [false, `rolling cadence, but no accepted prototype recorded its outcomes since the last lock: the whole set counts as one slice — ${slice} new declared outcome(s), cap ${cap} (${total} in total): ${split}`];
      return [true, `rolling cadence: no accepted prototype recorded its outcomes since the last lock, so the whole set counts as one slice — ${slice} new declared outcome(s) (cap ${cap}); ${total} in total`];
    }
    const over = slices.filter(s => s.size > cap);
    if (over.length) return [false, `rolling cadence: slice ${over.map(s => `#${s.n} (accepted ${String(s.ts).slice(0, 10)}${s.approvedBy ? ` by ${s.approvedBy}` : ''}) adds ${s.size}`).join('; ')} declared outcome(s), cap ${cap} per slice — slices since the last lock: ${sliceList(slices)}; ${total} in total: ${split}`];
    return [true, `rolling cadence: ${slices.length} accepted slice(s) since the last lock, each within cap ${cap} — ${sliceList(slices)} new declared outcome(s); ${total} in total`];
  }
  const { total, slice } = sliceOutcomes(p, ctx);
  if (slice === null) return [true, `slice size unknown: specs/spec.lock.json predates outcome recording (the next freeze records it); ${total} declared outcome(s) in total (cap ${cap} per slice)`];
  if (slice > cap) return [false, `slice adds ${slice} declared outcome(s), cap ${cap} (${total} in total): split the scope into slices (each runs 01 → 07), or raise manifest.sliceCap with a recorded user decision`];
  return [true, `slice size: ${slice} new declared outcome(s) (cap ${cap}); ${total} in total`];
}

const RUN_LINE = /^\**Run:?\**:?\s*\S+/mi;
const PROTOTYPE_FILE = 'specs/logs/02-prototype.md';
const INTERVIEW_FILE = 'specs/logs/01-interview.md';

// Budgets are counts shown against actuals (never a block); manifest.budgets overrides them per project.
// 12 interview questions: the interview stops at the slice's core flow; the rest is asked at a demo, with the product on screen.
const DEFAULT_BUDGETS = { interviewQuestions: 12, prototypeVersions: 3, swarmRounds: SWARM_ROUND_CAP };
function budgets(info) { return { ...DEFAULT_BUDGETS, ...((info && info.manifest && info.manifest.budgets) || {}) }; }

/** Rows of the Stage 01 interview log: one question per row, with its answer and where it was recorded. */
function interviewRows(p) {
  const fp = path.join(p.root, INTERVIEW_FILE);
  return exists(fp) ? ledgerRows(readText(fp), ['question', 'answer']) : null;
}

/** Rows of the prototype record's Versions table: one demo the user saw per row. */
function prototypeVersions(p) {
  const fp = path.join(p.root, PROTOTYPE_FILE);
  return exists(fp) ? ledgerRows(readText(fp), ['version']) : null;
}

/** Stage 02: the prototype record says how to start the prototype (Stage 04 records the oracle against it) and lists every demo. */
function prototypeGate(p, fresh) {
  const fg = fileGate(p, PROTOTYPE_FILE, 'prototype record', fresh);
  if (!fg[0]) return fg;
  const text = readText(path.join(p.root, PROTOTYPE_FILE));
  if (!RUN_LINE.test(text)) return [false, `${PROTOTYPE_FILE}: add a "**Run:** <start command>" line (Stage 04 records the oracle against the running prototype)`];
  const versions = prototypeVersions(p);
  if (!versions || !versions.length) return [false, `${PROTOTYPE_FILE}: no Versions table (| Version | Date | Changed | Gaps closed | Decisions |) — every demo the user saw is one row`];
  return [true, `${PROTOTYPE_FILE}: run command recorded, ${versions.length} prototype version(s) shown`];
}

/**
 * Stage 02 acceptance is the user's, not the agent's: it is given on the command line and recorded in
 * transitions.jsonl, never typed into a file the agent also writes. `report` (readiness) skips it.
 */
function acceptanceGate(opts) {
  const by = typeof opts.approvedBy === 'string' ? opts.approvedBy.trim() : '';
  if (!by) return [false, 'missing --approved-by "<user>": the prototype stage ends only on the user\'s explicit acceptance, recorded in specs/logs/transitions.jsonl'];
  return [true, `prototype accepted by ${by} (recorded in transitions.jsonl)`];
}

function readBaseline(p) {
  const file = path.join(p.oracleLogs, L.BASELINE_FILE);
  if (!exists(file)) return null;
  try { return L.readJson(file); } catch { return null; }
}

const idList = (ids, n = 4) => `${ids.slice(0, n).join(', ')}${ids.length > n ? ', …' : ''}`;

/**
 * One build observed twice over every case and probe (oracle.cjs repeat): nothing varies that the spec does not
 * declare variable. Before the freeze (`prototype`) the report is bound to the cases and the oracle configuration
 * it used; after it, to the lock. At certification the run is also held against the baseline: what the build
 * answered when this lock was last certified. Two observations of one build are never a second build: this
 * report cannot serve the L2 gate (diffGate), and a diff report cannot serve this one.
 */
function repeatGate(p, lock, freshAfter, { prototype = false } = {}) {
  const what = 'oracle repeat';
  const rep = latestReport(p, 'repeat-', x => x.target === 'default');
  if (!rep) return [false, `no ${what} report on target "default": every case and probe observed twice on the one build (oracle.cjs repeat)`];
  if (prototype) {
    const cases = exists(p.cases) ? L.hashTree(p.cases) : null;
    const config = exists(p.oracleConfig) ? L.hashTree(p.oracleConfig) : null;
    if (rep.fixturesHash !== cases || rep.configHash !== config) return [false, `${what}: the latest report was not made with the current cases and oracle.config.json; re-run`];
  } else if (!lock || rep.lockHash !== lock.hash || !rep.lockValid) return [false, `${what}: the latest report was not made against the current, intact lock; re-run`];
  if (rep.filtered) return [false, `${what} was filtered (--phase/--case/--suite); run it unfiltered`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `latest ${what} (${rep.finishedAt}) predates this stage (${freshAfter}); re-run`];
  const where = `on "default"${rep.twin ? ` and its second instance "${rep.twin}"` : ''}`;
  if (rep.errored || !rep.totalCases) return [false, `${what} ${where}: ${rep.errored || 0} case(s) errored (${idList((rep.errors || []).map(e => e.case))})`];
  if (rep.divergentCases) {
    const ids = [...new Set((rep.divergences || []).map(d => d.case))];
    return [false, `${what} ${where}: ${rep.divergentCases} case(s) differ between two observations of one build (${idList(ids)}) — a value that varies is declared in SPEC §9 and variablePaths (${prototype ? 'before the freeze' : 'Stage 00'}); anything else is nondeterminism in the build or a reset hook that leaves state behind`];
  }
  let tail = '';
  if (!prototype) {
    const file = rep.observed ? path.join(p.oracleLogs, rep.observed.file) : null;
    if (!file || !exists(file) || L.hashFile(file) !== rep.observed.hash) return [false, `${what}: the observations of the report (specs/logs/oracle/${rep.observed ? rep.observed.file : 'observed-default.json'}) are missing or changed; re-run`];
    const base = readBaseline(p);
    const baseFile = path.join(p.oracleLogs, L.BASELINE_FILE);
    // The transition that certified this lock wrote a baseline and recorded it: without the file this is not a first certification.
    const prior = readTransitions(p).filter(t => t.completed === L.STAGES['07'].name && t.lockHash === lock.hash && t.baseline).pop();
    if (prior && !(base && L.hashFile(baseFile) === prior.baseline.hash)) {
      const recorded = readText(p.decisionLog).split(/\r?\n/).some(l => /^\|\s*DEC\d{3}\s*\|/.test(l) && l.includes(L.BASELINE_FILE) && l.includes(prior.ts));
      if (!recorded) return [false, `${what}: this lock was certified on ${prior.ts}, and the observations kept then (specs/logs/oracle/${L.BASELINE_FILE}) are missing or are not the ones that transition wrote; restore the file from version control. If it is lost: a row in specs/DECISION_LOG.md that names ${L.BASELINE_FILE} and ${prior.ts} records that this certification is compared with nothing`];
      tail = `; the baseline of ${prior.ts} is lost (recorded in DECISION_LOG): these observations become the baseline of this lock`;
    } else if (base && base.lockHash === lock.hash && base.target === 'default') {
      if (!rep.baseline || rep.baseline.observedAt !== base.observedAt) return [false, `${what}: the report was not compared with the baseline of this lock (specs/logs/oracle/${L.BASELINE_FILE}, kept ${base.certifiedAt}); re-run`];
      if (rep.baseline.divergentCases) {
        const ids = [...new Set(rep.baseline.divergences.map(d => d.case))];
        return [false, `${what}: ${ids.length} case(s) no longer behave as when this lock was certified on ${base.certifiedAt} (${idList(ids)}) — a change that leaves the frozen set alone leaves the behaviour alone: undo it, or pin the new behaviour (Stage 00)`];
      }
      tail = `; same behaviour as when this lock was certified on ${base.certifiedAt}`;
    } else tail = '; these observations become the baseline of this lock';
  }
  return [true, `${what} ${where}: ${rep.totalCases} case(s) and probe(s) observed twice, zero divergences${tail}`];
}

/**
 * Stages 02 and 03 on an iteration (a lock exists): the prototype is the certified build A, and the previous slice's
 * oracle is its regression guard. Every existing case must stay green unless specs/DECISION_LOG.md names the
 * case as a declared behavior change (Stage 04 Part C step 7 then lists it in the changed-case ledger).
 */
function prototypeRegressionGate(p, freshAfter) {
  if (!exists(p.lock) || !exists(p.cases)) return null;
  const hash = L.hashTree(p.cases);
  const rep = latestReport(p, 'run-default', x => x.target === 'default' && x.fixturesHash === hash && !x.filtered);
  const what = 'iteration regression (previous slice\'s oracle against the prototype)';
  if (!rep) return [false, `${what}: no unfiltered oracle run on target "default" against the current fixtures — run node specs/.sdd/scripts/oracle.cjs run (results are a regression guard here, not evidence)`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `${what}: latest run (${rep.finishedAt}) predates this stage; re-run`];
  const failed = (rep.results || []).filter(x => x.status !== 'pass').map(x => x.id);
  const log = readText(p.decisionLog);
  const undeclared = failed.filter(id => !log.includes(id));
  if (undeclared.length) return [false, `${what}: ${undeclared.length} existing case(s) fail without a DECISION_LOG entry naming them (${undeclared.slice(0, 4).join(', ')}) — a regression, or an undeclared behavior change`];
  return [true, `${what}: ${rep.passed}/${rep.total} passed${failed.length ? `; ${failed.length} declared behavior change(s)` : ''}`];
}

/** Stage 04: generated profile cases had their second interpretation — an oracle run against the prototype on these exact fixtures. */
function generatedRunGate(p, freshAfter) {
  if (!exists(p.cases)) return null;
  const gen = L.loadCases(p).cases.filter(L.isGeneratedProfileCase);
  if (!gen.length) return null;
  const hash = L.hashTree(p.cases);
  const rep = latestReport(p, 'run-', x => x.fixturesHash === hash);
  const what = `${gen.length} generated profile case(s)`;
  if (!rep) return [false, `${what}: no oracle run against the prototype on the current fixtures (oracle.cjs run --target default; --suite is fine)`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `${what}: latest matching run (${rep.finishedAt}) predates this stage; re-run`];
  const byId = new Map((rep.results || []).map(r => [r.id, r.status]));
  const missing = gen.filter(c => !byId.has(c.id));
  const failed = gen.filter(c => byId.has(c.id) && byId.get(c.id) !== 'pass');
  if (missing.length) return [false, `${what}: ${missing.length} not in the latest matching run (${missing.slice(0, 4).map(c => c.id).join(', ')}); run them`];
  if (failed.length) return [false, `${what}: ${failed.length} fail against the prototype (${failed.slice(0, 4).map(c => c.id).join(', ')}) — triage each (Stage 04 Part A step 4): prototype bug (fix it), an answer SPEC decides otherwise (oracle.config.json#profileCases.exclude with the reason, and a domain case that cites SPEC.md), spec gap, or generator bug (exclude it and write the domain case; a project script's case: fix the script, or drop the "generated" tag so the predictor checks the case)`];
  return [true, `${what}: all pass against the prototype (target "${rep.target}")`];
}

/**
 * Stage 03: the mechanical pass. What the contracts and the Equivalence Profile decide without SPEC.md (the cases
 * `gen-profile-cases` derives) was run against the prototype by `oracle.cjs mechanical`, and the latest pass is the
 * last thing that happened: it ran the cases these contracts yield now, after the last round logged and after the
 * last ruling written. The earlier passes of the stage are reported and never required: a round that began without
 * one spent its personas on what the pass finds, and no gate can undo that.
 */
function mechanicalGate(p, freshAfter) {
  let manifest;
  try { manifest = L.readJson(p.manifest); } catch { return null; }
  if (!manifest.artifacts || !manifest.artifacts.openapi) return null; // the built-in profile cases derive from an OpenAPI contract
  const what = 'mechanical pass';
  let made;
  try { made = profileCases.build(p); } catch (e) { return [false, `${what}: the profile cases cannot be derived from the contracts (${e.message})`]; }
  const n = made.cases.length;
  if (!n) return [true, `${what}: the contracts yield no profile case (${made.notGenerated.length} line(s) not generated: oracle.cjs gen-profile-cases --dry-run); nothing to run`];
  const rep = latestReport(p, 'mechanical-', x => x.target === 'default');
  if (!rep) return [false, `no ${what}: \`node specs/.sdd/scripts/oracle.cjs mechanical\` runs the ${n} profile case(s) these contracts yield against the prototype — before round 1, and again after each round`];
  if (rep.filtered) return [false, `${what}: the latest one was filtered (--case or --bail); run it whole`];
  if (freshAfter && !(rep.finishedAt > freshAfter)) return [false, `${what}: the latest one (${rep.finishedAt}) predates this stage (${freshAfter}); run it again`];
  const config = exists(p.oracleConfig) ? L.hashTree(p.oracleConfig) : null;
  if (rep.casesHash !== profileCases.derivedHash(made.file.cases) || rep.configHash !== config) return [false, `${what}: the latest one did not run the cases these contracts and oracle.config.json yield now; run it again`];
  const round = swarmRounds(p);
  if (rep.rounds !== swarmHeadings(p)) return [false, `${what}: the latest one was made ${rep.rounds < swarmHeadings(p) ? `before round ${round} was logged` : 'when more rounds were logged than there are now'}; run it again (a fix can change something else)`];
  const rulings = path.join(p.root, RULINGS_FILE);
  if (rep.rulingsHash !== (exists(rulings) ? L.hashFile(rulings) : null)) return [false, `${what}: ${RULINGS_FILE} changed since the latest one (a finding was ruled, or fixed); run it again, last of all`];
  const failing = (rep.results || []).filter(x => x.status !== 'pass').map(x => x.id);
  if (failing.length || rep.failed || rep.errored) return [false, `${what}: ${failing.length} of ${rep.total} profile case(s) do not pass against the prototype (${idList(failing)}) — each is a prototype bug (fix it now), an answer SPEC decides otherwise (oracle.config.json#profileCases.exclude with the reason; a whole rule: SPEC §11 + manifest.profileOverrides), a spec gap (${GAPS_FILE}) or a generator bug (exclude it, with the reason)`];
  // Which rounds began after a pass: said, not required.
  const passes = (rep.history || []).filter(h => !h.filtered && (!freshAfter || h.finishedAt > freshAfter));
  const at = new Set(passes.map(h => h.round));
  const without = [];
  for (let k = 1; k <= round; k++) if (!at.has(k - 1)) without.push(k);
  const order = !round ? '' : without.length ? ` — round ${without.join(', ')} began without one: its personas worked on what the pass finds` : ': one before every round';
  return [true, `${what}: all ${rep.total} profile case(s) pass against the prototype, ${round ? `after round ${round}` : 'before round 1'} (${passes.length} pass(es) this stage${order})`];
}

// ========== demo transcript ==========

const DEMO_KEEP = 'oracle.cjs demo --keep <version>';
const DEMO_REPLAY = 'node specs/.sdd/scripts/oracle.cjs demo --replay';

/**
 * The versions of a demo that this iteration answers for (oracle.cjs demo --keep: what an API or a CLI answered
 * when the user was shown it): the ones kept since the iteration before was certified. An earlier iteration's are
 * history. `accepted`: the transcript each acceptance of this iteration recorded, oldest first.
 */
function demoKept(p) {
  const all = DM.versions(p);
  const w = iterationWindow(p);
  const versions = w.certifiedBefore ? all.versions.filter(v => v.keptAt > w.certifiedBefore) : all.versions;
  const accepted = w.rows
    .filter(t => t.completed === L.STAGES['02'].name && L.isPlainObject(t.demo) && typeof t.demo.version === 'string')
    .map(t => ({ ...t.demo, ts: t.ts, by: t.approvedBy || 'the user' }));
  return { versions, unreadable: all.unreadable, accepted };
}

/** The version each row of the prototype record names, as a transcript is named: the first word of the cell, emphasis aside. */
function versionNames(p) {
  return (prototypeVersions(p) || []).map(r => ((r.version || '').trim().split(/\s+/)[0] || '').replace(/^\*+|\*+$/g, '')).filter(Boolean);
}

// A line of these gates says its finding before its first ": ": a page that lists gates keeps that much of a long line in view (page.cjs fold).
const demoUnreadable = files => [false, `${idList(files)} ${files.length === 1 ? 'is' : 'are'} not a demo transcript the tool wrote: ${DM.KEPT_DIR}/ holds what \`oracle.cjs demo --keep\` writes and nothing else — a version that was edited is restored from version control, any other file is moved out of the folder`];
/**
 * Where no version is kept, a file of that folder is nobody's transcript and no stage is refused for it: a project
 * that shows its work on a screen keeps none. The one exception is a file with the name of a version the prototype
 * record lists: that is the transcript of a demo, and it no longer reads as one.
 */
const demoBroken = (p, files) => { const names = versionNames(p); return files.filter(f => names.includes(path.basename(f, '.json'))); };

/**
 * What keeps a kept version from being one a stage takes: it was not kept on the prototype (target default), or
 * its page is not the one its transcript gives (the page is what a person reads of a version). → a gate line, or null.
 */
function demoUnfit(p, v) {
  if (v.target !== 'default') return [false, `demo transcript ${v.version} was kept on target "${v.target}", not on the prototype (target "default"): a version is what the prototype answered — \`${DEMO_KEEP}\` keeps the next one`];
  const state = DM.pageState(p, v.version);
  if (state !== 'ok') return [false, `${v.rel.replace(/\.json$/, '.md')} is not the page of demo transcript ${v.version} (${state === 'missing' ? 'it is missing' : 'it was changed'}): \`oracle.cjs demo --show ${v.version}\` writes it again from the transcript`];
  return null;
}

/** The latest replay of the version `v` as it is on file, sent to the prototype (target default) after the version was kept; or null. */
function demoReplayOf(p, v) {
  const hash = L.hashFile(v.file);
  return latestReport(p, DM.REPORT_PREFIX, x => x.mode === DM.REPLAY_MODE && x.target === 'default' && x.version === v.version && x.versionHash === hash && x.finishedAt > v.keptAt);
}

/** What a replay found that no stage ends on: answers that changed, cases that ended in an error. → the words for it, or null. */
function demoFound(rep, version) {
  if (!rep || !(rep.changed || rep.errored)) return null;
  const ids = [...new Set([...(rep.changes || []).map(d => d.case), ...(rep.errors || []).map(e => e.case)])];
  const found = [
    rep.changed ? `${rep.changed} of ${rep.answers} answer(s) are not what demo transcript ${version} shows` : '',
    rep.errored ? `${rep.errored} case(s) of ${rep.changed ? 'its replay' : `the replay of demo transcript ${version}`} ended in an error` : '',
  ].filter(Boolean).join(', and ');
  return `${found} (${idList(ids)})`;
}

/**
 * Stage 02: where the demos of this iteration are kept as transcripts, the version the user is accepting is the
 * latest of them, and the transition records it. Keeping none is said and never refused: a demo on a screen has
 * its wireframes, and a project may show its API another way. Where the prototype was sent the requests again
 * since, it was last seen answering as that version shows.
 */
function demoShownGate(p, info) {
  const kept = demoKept(p);
  if (!kept.versions.length) {
    const broken = demoBroken(p, kept.unreadable);
    if (broken.length) return demoUnreadable(broken);
    return info.interfaces.some(i => i !== 'browser') ? [true, `no demo transcript kept: what the user was shown is on record as its version row only, and Stage 03 cannot list what a fix changes in it (\`${DEMO_KEEP}\` keeps what an API or a CLI answered at a demo)`] : null;
  }
  if (kept.unreadable.length) return demoUnreadable(kept.unreadable);
  const latest = kept.versions[kept.versions.length - 1];
  const rows = versionNames(p);
  const last = rows[rows.length - 1];
  if (last && last !== latest.version) {
    if (kept.versions.some(v => v.version === last)) return [false, `the latest demo transcript kept is ${latest.version}, and the Versions table of ${PROTOTYPE_FILE} ends on ${last}: a version is one row and one transcript, so ${latest.version} needs its row`];
    // A name an earlier iteration used is taken: this one names its versions apart (s2-v0), in the table as in the tool.
    const earlier = DM.versions(p).versions.find(v => v.version === last);
    return [false, earlier
      ? `${PROTOTYPE_FILE} ends on version ${last}, the name of a transcript kept in an earlier iteration (${earlier.keptAt}), and the latest one kept is ${latest.version}: the last row names the version the user was shown last by the name of its transcript`
      : `${PROTOTYPE_FILE} ends on version ${last}, and no demo transcript of that name is kept (the latest is ${latest.version}): what the user accepts is the version they were shown — \`oracle.cjs demo --keep ${DM.VERSION.test(last) ? last : '<version>'}\``];
  }
  const unfit = demoUnfit(p, latest);
  if (unfit) return unfit;
  const found = demoFound(demoReplayOf(p, latest), latest.version);
  if (found) return [false, `${found}: what the user accepts is what they were shown — fix the prototype and replay, or show them these lines and keep what it answers now as the next version (\`${DEMO_KEEP}\`)`];
  return [true, `demo transcript ${latest.version} is the version shown last: ${latest.cases} case(s), ${latest.answers} answer(s) in ${latest.rel}; the acceptance of the prototype is recorded with it`];
}

/**
 * Stages 03 and 04: what the user was shown still stands, or they saw what changed. The prototype was last seen
 * answering as the latest version kept shows: by a replay of that version (oracle.cjs demo --replay), or by the
 * keeping of it, which observes the prototype twice. `rounds` (Stage 03): seen after the last round logged and the
 * last ruling written, as the mechanical pass is. A changed answer is refused only while it is unseen: the next
 * version kept is the record that the user was shown it. What was accepted stays on file as it was.
 */
function demoGate(p, freshAfter, { rounds = false } = {}) {
  const kept = demoKept(p);
  if (!kept.versions.length && !kept.accepted.length) {
    const broken = demoBroken(p, kept.unreadable);
    return broken.length ? demoUnreadable(broken) : null;
  }
  if (kept.unreadable.length) return demoUnreadable(kept.unreadable);
  const lost = [];
  for (const a of kept.accepted) {
    const file = DM.fileOf(p, a.version);
    if (exists(file) && L.hashFile(file) === a.hash) continue;
    const rel = L.rel(p.root, file);
    const recorded = readText(p.decisionLog).split(/\r?\n/).some(l => /^\|\s*DEC\d{3}\s*\|/.test(l) && l.includes(rel) && l.includes(a.ts));
    if (!recorded) return [false, `${rel} is not the demo transcript ${a.by} accepted on ${a.ts} (${exists(file) ? 'it changed since' : 'it is missing'}): restore it from version control. If it is lost: a row in specs/DECISION_LOG.md that names ${rel} and ${a.ts} records that what was accepted then is no longer on file`];
    lost.push(a.version);
  }
  if (!kept.versions.length) return [true, `no demo transcript on file: ${lost.join(', ')}, accepted, is lost (recorded in DECISION_LOG)`];
  const latest = kept.versions[kept.versions.length - 1];
  const page = latest.rel.replace(/\.json$/, '.md');
  if (!versionNames(p).includes(latest.version)) return [false, `demo transcript ${latest.version} is kept and the Versions table of ${PROTOTYPE_FILE} has no row for it: a version is a demo the user saw — add its row (what changed: ${page}${latest.since ? ` § Since ${latest.since.version}` : ''})`];
  // Every version of this iteration is one the prototype answered, and one a person can read as it was kept.
  for (const v of kept.versions) {
    const unfit = demoUnfit(p, v);
    if (unfit) return unfit;
  }
  const rep = demoReplayOf(p, latest);
  // What was last seen of the prototype against this version: a replay of it, else the keeping of it.
  const seen = rep ? { at: rep.finishedAt, rounds: rep.rounds, rulingsHash: rep.rulingsHash, how: 'replayed' } : { at: latest.keptAt, rounds: latest.rounds, rulingsHash: latest.rulingsHash, how: 'kept' };
  if (freshAfter && !(seen.at > freshAfter)) return [false, `demo transcript ${latest.version} was last ${seen.how} before this stage began (${seen.at}): \`${DEMO_REPLAY}\` sends its requests again and lists every answer that changed`];
  const round = swarmRounds(p);
  if (rounds) {
    if (seen.rounds !== swarmHeadings(p)) return [false, `demo transcript ${latest.version} was last ${seen.how} ${seen.rounds < swarmHeadings(p) ? `before round ${round} was logged` : 'when more rounds were logged than there are now'}: \`${DEMO_REPLAY}\` after every round (a fix can change what the user was shown)`];
    const rulings = path.join(p.root, RULINGS_FILE);
    if (seen.rulingsHash !== (exists(rulings) ? L.hashFile(rulings) : null)) return [false, `${RULINGS_FILE} changed since demo transcript ${latest.version} was last ${seen.how} (a finding was ruled, or fixed): replay it again, last of all (\`${DEMO_REPLAY}\`)`];
  }
  const found = demoFound(rep, latest.version);
  if (found) return [false, `${found}: a change nobody meant is a regression — fix the prototype and replay; a change that is meant is the user's to see — show them the lines, then \`${DEMO_KEEP}\` and its row in ${PROTOTYPE_FILE}${rep.errored ? '. Why a case ended in an error is its "!" line in what the replay printed' : ''}`];
  const acc = kept.accepted[kept.accepted.length - 1] || null;
  const after = acc ? kept.versions.filter(v => v.keptAt > acc.ts) : [];
  // The version accepted, when it is still the latest and still on file as it was.
  const same = !!acc && !after.length && acc.version === latest.version && !lost.includes(acc.version);
  const told = v => {
    if (!v.since) return `${v.version} (compared with nothing)`;
    const also = [v.since.dropped ? `${v.since.dropped} case(s) no longer shown` : '', v.since.resent ? `${v.since.resent} case(s) sent otherwise and not compared` : ''].filter(Boolean);
    return `${v.version} (${v.since.changed} answer(s) changed since ${v.since.version}${also.length ? `, ${also.join(', ')}` : ''})`;
  };
  const head = `the prototype answers as demo transcript ${latest.version} shows${same ? `, the version ${acc.by} accepted` : after.length ? `, kept since ${acc.by} accepted ${acc.version}` : ''}`;
  const parts = [`${head}: ${latest.answers} answer(s), ${seen.how}${rounds && round ? ` after round ${round}` : ''} (${seen.at})`];
  if (!acc) parts.push('no transcript was on file when the prototype was accepted');
  else if (after.length) parts.push(`what changed: ${after.map(told).join(', ')} — each to read in ${DM.KEPT_DIR}/<version>.md`);
  if (latest.varies) parts.push(`${latest.varies} value(s) held loosely (${page} § What varies)`);
  // What the replay left out because the project declares it variable: said, so that a pass is read for what it held.
  if (rep && (rep.variablePaths || []).length) parts.push(`not held to its value, what oracle.config.json#variablePaths declares variable (${rep.variablePaths.join(', ')})`);
  if (lost.length) parts.push(`${lost.join(', ')}, accepted, is no longer on file as it was (recorded in DECISION_LOG)`);
  return [true, parts.join('; ')];
}

/** One line for `readiness`: what is kept of the demos of this iteration, and what the last replay found. */
function demoReadiness(p, info) {
  const kept = demoKept(p);
  if (!kept.versions.length) return info.interfaces.some(i => i !== 'browser') ? `no transcript kept (\`${DEMO_KEEP}\`: what an API or a CLI answered at a demo, replayed after each hardening round)` : null;
  const latest = kept.versions[kept.versions.length - 1];
  const acc = kept.accepted[kept.accepted.length - 1];
  const rep = demoReplayOf(p, latest);
  return `${kept.versions.length} version(s) kept, the latest ${latest.version} (${latest.answers} answer(s))${acc ? `; accepted: ${acc.version} by ${acc.by}` : ''}; ${rep ? `last replay ${rep.finishedAt}: ${rep.changed} answer(s) changed, ${rep.errored} case(s) in error` : `not replayed since it was kept (${latest.keptAt})`}`;
}

// ========== proof build ==========

/**
 * A proof build is the workspace `sdd.cjs export` writes for build B. Its code is compared with build A (oracle.cjs
 * diff, run from the main workspace) and never shipped. What feeds that comparison is a build the oracle accepts; what
 * the proof yields besides is the gaps its Decision Inventory raises. So Stage 05 is its only stage, without the Red
 * Team pass, the README and the reconciliation, and nothing follows it. The mark is in the state file: the one file
 * under specs/.sdd that the lock leaves out, and one a transition rewrites with every field it does not know.
 */
const isProof = state => !!state && state.proofBuild === true;
const PROOF_SECTION = '05_development_swarm/CONTEXT.md §Proof build';
const PROOF_INVENTORY = 'specs/logs/05-decisions.md';
const RUN_COMMAND = /^\**Run(?::\**|\**:)[ \t]*(\S.*?)[ \t]*$/mi;

/** The command that starts a proof build, as its Decision Inventory records it, or null. */
function proofRun(p) {
  const m = readText(path.join(p.root, PROOF_INVENTORY)).match(RUN_COMMAND);
  return m ? m[1] : null;
}

/** Stage 05 of a proof build, besides the oracle: its Decision Inventory, written this stage, with the command that starts the build. */
function proofInventoryGate(p, fresh) {
  const fg = fileGate(p, PROOF_INVENTORY, 'the Decision Inventory of this build, written before its code', fresh);
  if (!fg[0]) return fg;
  const run = proofRun(p);
  if (!run) return [false, `${PROOF_INVENTORY}: add a "**Run:** <start command>" line (a proof build writes no README: the main workspace starts this build with that line for oracle.cjs diff)`];
  return [true, `${fg[1]}; start command recorded (${run})`];
}

/** What a proof build refuses, and where that work belongs. */
function proofRefusal(stage) {
  const where = stage === '00'
    ? 'a gap, or a case believed wrong, is written here as specs/changes/SCR-NNN.md and goes through Stage 00 in the main workspace'
    : stage === '06' || stage === '07'
      ? 'the visual acceptance and the certification are the main workspace\'s, which compares this build with its own (oracle.cjs diff --b-root)'
      : 'the spec is written, hardened and frozen in the main workspace';
  return `${L.STAGES[stage].name} does not run in a proof build, whose only stage is 05 (${PROOF_SECTION}): ${where}. \`sdd.cjs export <this workspace> --update\` there brings this copy to a new lock`;
}

/** What a finished proof build hands to the main workspace: how it is started, the comparison that reads it, the gaps it raised. */
function proofDone(p, info) {
  const run = proofRun(p);
  const dir = path.join(p.specs, 'changes');
  const drafts = exists(dir) ? fs.readdirSync(dir).filter(f => /^SCR-.+\.md$/i.test(f)).sort() : [];
  return [
    'Proof build complete. Nothing else runs in this workspace: the main one compares this build with its own (07_verification_before_completion/CONTEXT.md §L2).',
    `  start it with:  ${run || `(no "**Run:**" line in ${PROOF_INVENTORY})`}   — with the graded configuration (oracle.cjs env), on storage of its own`,
    `  compare there:  node specs/.sdd/scripts/oracle.cjs diff --a a --b b --b-root ${p.root}`,
    ...(info.interfaces.includes('browser') ? [`                  node specs/.sdd/scripts/oracle.cjs diff-ui --a <observations of build A> --b <observations of this build> --b-root ${p.root}`] : []),
    drafts.length
      ? `  gaps it raised: ${drafts.length} Spec Change Request draft(s) in specs/changes/ (${idList(drafts)}) → Stage 00 in the main workspace, never here`
      : '  gaps it raised: none (no specs/changes/SCR-*.md)',
    `A divergence the comparison finds goes through Stage 00 there. Its re-freeze reaches this copy with \`sdd.cjs export ${p.root} --update\`, which opens Stage 05 here again for what changed.`,
  ];
}

const RECON_FILE = 'specs/dev-swarm-reconciliation.md';

/**
 * The working files a gate asks to be written during its stage. The start of a stage keeps what each one said then
 * (`working`: in the row of the transition that began it, specs/logs/transitions.jsonl; in a proof build, in the
 * state file `export` writes), and a file is written during the stage when it says something else at its end. The
 * time of a file says nothing of that: a clone, a checkout or a `touch` gives every file a new one. A file gated
 * that way and not listed here is judged by its time (fileGate).
 */
const STAGE_FILES = [
  'specs/backprop-log.md', INTERVIEW_FILE, PROTOTYPE_FILE, SWARM_FILE, DECISIONS_FILE, RULINGS_FILE,
  'specs/phase-integrity-check.md', PROOF_INVENTORY, RECON_FILE, 'specs/vat-checklist.md', 'specs/VAT_REPORT.md', 'specs/EQUIVALENCE_REPORT.md',
];

/** What each of them says now in the workspace at `root` (null: no such file). */
function stageFilesSaid(root) {
  return Object.fromEntries(STAGE_FILES.map(f => [f, said(path.join(root, f))]));
}

/**
 * The start of the stage in progress: when it began (the last transition; in a proof build, the export that opened
 * it) and what the working files said then. `files` is null where that start kept nothing: a transition that an
 * earlier pipeline recorded, or one whose row is no longer in the log. null: no stage has begun yet (a new project).
 */
function stageStart(p, state) {
  const at = state.timestamp || null;
  if (!at) return null;
  const exported = L.isPlainObject(state.working) && state.working.at === at ? state.working.files : null;
  const row = exported ? null : readTransitions(p).filter(t => t.ts === at).pop();
  const files = exported || (row ? row.working : null);
  return { at, files: L.isPlainObject(files) ? files : null };
}

function exitGates(stage, p, state, info, opts = {}) {
  const gates = [];
  // The stage in progress began at the last transition (in a proof build, at the export that opened it). A report of
  // the tools is of this stage when it says it finished after that; a working file, when it says something else than then.
  const fresh = stageStart(p, state);
  const freshAfter = fresh ? fresh.at : null;
  const add = g => gates.push(g);
  const nonBrowser = info.interfaces.some(i => i !== 'browser');
  const browser = info.interfaces.includes('browser');
  const typeGate = () => [!!info.typeDef, info.typeDef ? `project type ${info.projectType}` : `project type unset or unknown ("${info.projectType}"); pass --project-type <${Object.keys(info.matrix.types).join('|')}>`];
  switch (stage) {
    case '00': {
      add([RESUME_TARGETS.includes(opts.resume), RESUME_TARGETS.includes(opts.resume) ? `resume at ${L.STAGES[opts.resume].name}` : `missing or invalid --resume <${RESUME_TARGETS.join('|')}> (where the pipeline continues)`]);
      add(fileGate(p, 'specs/backprop-log.md', 'append the backprop entry', fresh));
      add(exists(p.lock) ? lockGate(p)[0] : [false, `no specs/spec.lock.json: nothing is frozen yet, so a defect is ${PRE_FREEZE_ROUTE}`]);
      break;
    }
    case '01':
    case '01b': {
      add(typeGate());
      // The draft: the sections a prototype is built from. Placeholders elsewhere are the normal state until Stage 03.
      add(draftGate(p, info));
      add(fileGate(p, 'specs/DECISION_LOG.md'));
      if (info.ui) add(fileGate(p, 'specs/DESIGN.md', 'UI project'));
      {
        // The interview is the audit trail of "every business decision is made with the user"; its length is a budget, not a gate.
        // Adoption (01b) asks the same way: only what the code cannot answer, within the same budget.
        const ig = fileGate(p, INTERVIEW_FILE, 'one row per question asked', fresh);
        if (!ig[0]) add(ig);
        else {
          const rows = interviewRows(p);
          const b = budgets(info).interviewQuestions;
          add([!!(rows && rows.length), rows && rows.length ? `${INTERVIEW_FILE}: ${rows.length} question(s) (budget ${b})${rows.length > b ? ' — over budget: the rest belongs in the prototype demos' : ''}` : `${INTERVIEW_FILE}: no table with columns # | Question | Answer | Recorded in`]);
        }
      }
      // Open gaps are allowed: every unanswered question is a row with a provisional assumption the prototype will build.
      add(gapsGate(p, { requireFile: false, allowOpen: true }));
      break;
    }
    case '02': {
      // The prototype stage ends on the user's acceptance of a running product. No contracts, rounds or oracle yet: Stage 03.
      add(draftGate(p, info));
      if (info.ui) add(fileGate(p, 'specs/DESIGN.md', 'UI project'));
      add(prototypeGate(p, fresh));
      // Where the demos are kept as transcripts (an API, a CLI), the version being accepted is the latest of them.
      { const dg = demoShownGate(p, info); if (dg) add(dg); }
      if (!opts.report) add(acceptanceGate(opts));
      add(gapsGate(p, { requireFile: false, allowOpen: true }));
      const rg = prototypeRegressionGate(p, freshAfter);
      if (rg) add(rg);
      break;
    }
    case '03': {
      // Hardening: contracts + a complete spec (check errors on placeholders from here on), Outcome Table, Decision Inventory,
      // Red Team rounds against the running prototype, a sampled interpretation diff, and (UI) the captured wireframes.
      const { r, ctx } = runCheck(p, { contractsOnly: true });
      add([!r.errors.length, r.errors.length ? `sdd.cjs check --contracts: ${r.errors.length} error(s) (contracts valid, spec complete: no placeholders, every section)` : 'sdd.cjs check --contracts passes (contracts valid, spec complete)']);
      if (!r.errors.length) add(sliceCapGate(p, ctx));
      const lg = fileGate(p, SWARM_FILE, 'Outcome Table + Red Team rounds', fresh);
      add(lg);
      if (lg[0] && !r.errors.length) add(outcomeTableGate(p, ctx));
      add(fileGate(p, DECISIONS_FILE, 'prototype Decision Inventory', fresh));
      add(gapsGate(p, { requireFile: false, allowOpen: true }));
      const rounds = swarmRounds(p);
      add([rounds >= 1, rounds ? `${rounds} Red Team round(s) logged this iteration (cap ${SWARM_ROUND_CAP})${rounds > SWARM_ROUND_CAP ? ' — over the cap: blocking findings left after the cap go to the user, not to another round' : ''}` : `no Red Team round logged (round 1 attacks the whole slice with the prototype running; \`## 🔄 Iteration 1\` heading in ${SWARM_FILE})`]);
      add(rulingsGate(p, fresh));
      // What the contracts and the profile decide without judgement was run against the prototype, last of all.
      // A report on a project that is past this stage has no line for it: Stage 04 completes oracle.config.json,
      // which the pass is bound to, and gates its own run of the same cases on the fixtures it freezes.
      if (!r.errors.length && !(opts.report && state.lastCompletedStep >= 3)) { const mg = mechanicalGate(p, freshAfter); if (mg) add(mg); }
      // What the user was shown at a demo of an API or a CLI still stands after the last round, or they saw what
      // changed. No line once the stage is past, as for the mechanical pass: Stage 04 holds the same before the freeze.
      if (!(opts.report && state.lastCompletedStep >= 3)) { const dg = demoGate(p, freshAfter, { rounds: true }); if (dg) add(dg); }
      // Sample: one predicted case per operation/command, by authors who never saw the prototype. The full dual check runs once, in Stage 04.
      add(expectDiffGate(p, freshAfter, false, Math.max(1, ctx.ops.length + ctx.commands.length)));
      if (info.ui) {
        const html = exists(p.wireframes) ? fs.readdirSync(p.wireframes).filter(f => f.endsWith('.html')) : [];
        add([html.length > 0, html.length ? `${html.length} wireframe(s) captured in specs/wireframes/` : 'no wireframes in specs/wireframes/ (UI project: capture every screen state from the prototype with ui-capture.cjs)']);
        if (html.length) {
          // A wireframe a build can be compared with: the capture wrote its test ids and ARIA snapshot next to it.
          const held = L.loadUiReferences(p.wireframes);
          const without = [...held.missing, ...held.errors];
          add([!without.length, without.length ? `${without.length} wireframe(s) without a captured state to compare a build with (${idList(without)}: <name>.aria.json) — capture each again with the current ui-capture.cjs` : `every wireframe has its captured state (${held.refs.length} × specs/wireframes/<name>.aria.json: the test ids and the ARIA snapshot a build is compared with)`]);
        }
        const design = readText(p.design);
        add([/^##\s+Approved Wireframes/m.test(design) && /\]\((\.\/)?wireframes\/[^)]+\.html\)/.test(design), 'DESIGN.md §Approved Wireframes links wireframes with relative paths']);
      }
      const rg = prototypeRegressionGate(p, freshAfter);
      if (rg) add(rg);
      break;
    }
    case '04': {
      // `opts.check`: a check the caller has just run (the freeze preview lists these gates beside it).
      const { r } = opts.check || runCheck(p, { contractsOnly: false });
      add([!r.errors.length, r.errors.length ? `sdd.cjs check: ${r.errors.length} error(s)` : 'sdd.cjs check passes (contracts, fixtures, coverage, phases)']);
      add(fileGate(p, 'specs/IMPLEMENTATION_PHASES.md'));
      add(fileGate(p, 'specs/phase-integrity-check.md', 'Stage 04 Part C', fresh));
      add(gapsGate(p, { requireFile: false, allowOpen: false }));
      // A decision somebody wrote down in the agenda file is in the spec about to be frozen, or went back to them.
      const wg = answersGate(p);
      if (wg) add(wg);
      add(expectDiffGate(p, freshAfter, true));
      const gr = generatedRunGate(p, freshAfter);
      if (gr) add(gr);
      if (nonBrowser && exists(p.cases)) add(repeatGate(p, null, freshAfter, { prototype: true }));
      // The captures still describe the prototype, and each one is a state its generated test reaches again: found here, a capture that is not is an edit.
      if (browser) add(uiReferenceGate(p, null, freshAfter, { prototype: true, required: info.ui }));
      // The last look before the freeze. Added before the lock's line, so it is on the page the user approves on.
      { const dg = demoGate(p, freshAfter); if (dg) add(dg); }
      add(lockGate(p)[0]);
      break;
    }
    case '05': {
      const [lg, v] = lockGate(p);
      add(lg);
      if (nonBrowser) add(oracleRunGate(p, v.lock, null));
      if (browser) add(uiGate(p, v.lock, null));
      if (browser) add(uiReferenceGate(p, v.lock, null));
      if (isProof(state)) {
        // Compared, never shipped: the reconciliation, the Red Team pass and the README feed neither the diff nor the gaps.
        add(proofInventoryGate(p, fresh));
        add([true, `proof build: no Red Team pass, README or reconciliation is asked for here, and no Stage 06 or 07 follows (${PROOF_SECTION})`]);
      } else add(reconGate(p, fresh));
      break;
    }
    case '06': {
      const [lg, v] = lockGate(p);
      add([info.ui, info.ui ? 'UI project' : 'Stage 06 applies only to UI projects']);
      add(lg);
      add(uiGate(p, v.lock, freshAfter));
      add(fileGate(p, 'specs/vat-checklist.md', 'Stage 06 tracker', fresh));
      const vf = fileGate(p, 'specs/VAT_REPORT.md', 'Stage 06 report', fresh);
      add(vf[0] ? [VERDICT_PASS.test(readText(path.join(p.specs, 'VAT_REPORT.md'))), 'VAT_REPORT.md verdict PASS'] : vf);
      break;
    }
    case '07': {
      const [lg, v] = lockGate(p);
      add(lg);
      if (nonBrowser) add(oracleRunGate(p, v.lock, freshAfter));
      if (nonBrowser) add(repeatGate(p, v.lock, freshAfter));
      if (browser) add(uiGate(p, v.lock, freshAfter));
      if (browser) add(uiReferenceGate(p, v.lock, freshAfter));
      add(reconGate(p, null));
      const open = (readText(p.phases).match(/^\s*- \[ \]/gm) || []).length;
      add([exists(p.phases) && !open, exists(p.phases) ? (open ? `IMPLEMENTATION_PHASES.md has ${open} unchecked task(s)` : 'all implementation tasks checked') : 'missing specs/IMPLEMENTATION_PHASES.md']);
      if (info.ui) add([VERDICT_PASS.test(readText(path.join(p.specs, 'VAT_REPORT.md'))), 'VAT_REPORT.md verdict PASS (Stage 06)']);
      add(fileGate(p, 'specs/EQUIVALENCE_REPORT.md', 'Stage 07 report', fresh));
      // What the report says one build leaves open is the tool's own rows: the user decides on a proof build from them.
      add(proofFactsGate(p));
      const target = (info.manifest && info.manifest.equivalenceTarget) || 1; // one build unless the user asked for L2
      const cadence = (info.manifest && info.manifest.equivalenceCadence) || 'iteration';
      if (target === 2 && (cadence === 'iteration' || opts.release)) {
        if (nonBrowser) add(diffGate(p, v.lock, freshAfter, 'diff-', 'oracle diff'));
        if (browser) add(diffGate(p, v.lock, freshAfter, 'uidiff-', 'oracle diff-ui'));
      } else if (target === 2) {
        // Release cadence, intermediate slice: L1 now, L2 before the release. The report must say so.
        const pending = /\bL2 pending\b/.test(readText(path.join(p.specs, 'EQUIVALENCE_REPORT.md')));
        add([pending, pending ? 'equivalenceCadence "release": this slice certifies L1, report states "L2 pending" (pass --release when certifying L2)' : 'equivalenceCadence "release": EQUIVALENCE_REPORT.md must state "L2 pending" in its Certified level row (or pass --release and provide the dual-build diff)']);
        const ls = latestReport(p, 'diff-', x => x.lockHash === v.lock.hash);
        add([true, ls ? `lockstep diff on this lock: ${ls.a} vs ${ls.b}, ${ls.divergentCases} divergent case(s) at ${ls.finishedAt} (early warning, not evidence)` : 'no lockstep diff on this lock (Stage 05 tip: diff --phase N against an exported build B catches divergences early)']);
      } else add([true, `equivalence target L1: one build${info.manifest && info.manifest.equivalenceTargetDecision ? ` (${info.manifest.equivalenceTargetDecision})` : ' (default)'}; no second build or diff required (manifest.equivalenceTarget 2 asks for L2)`]);
      break;
    }
    default:
      add([false, `unknown stage ${stage}`]);
  }
  return gates;
}

/** The value of lastCompletedStep after completing `stage` (non-UI projects skip 06). */
function completedValue(stage, ui) {
  if (!ui && stage === '05') return 6;
  return L.STAGES[stage].num;
}

/**
 * Is completing `stage` the next step of the pipeline from the current state?
 * Order: 01 (or 01b) → 02 prototype → 03 hardening → 04 oracle + freeze → 05 build → (06, UI) → 07. Linear for every project type.
 */
function orderCheck(stage, state, info) {
  const last = typeof state.lastCompletedStep === 'number' ? state.lastCompletedStep : 0;
  const n = L.STAGES[stage].num;
  const name = state.stepName;
  // A proof build has one stage; what it refuses is not a matter of order (no --override lifts it).
  if (isProof(state)) return stage === '05' ? [true, last >= 5 ? `re-running ${L.STAGES[stage].name}` : `next stage after lastCompletedStep=${last}`] : [false, proofRefusal(stage)];
  if (stage === '00') return [true, 'Stage 00 may run at any time'];
  // manifest.prototypeCadence "rolling": several slices are prototyped (01 → 02 each) before one hardening pass;
  // the next slice's brief may follow an accepted prototype. The slice cap still applies at Stage 03.
  if (stage === '01' && last === 2 && info.manifest && info.manifest.prototypeCadence === 'rolling') return [true, 'rolling prototypes (manifest.prototypeCadence): the next slice\'s brief follows the accepted prototype; hardening is deferred and the slice cap applies per accepted slice at Stage 03'];
  // Before Stage 03 there is no manifest to declare a cadence: the user chooses at acceptance (harden now, or another slice first; recorded as a DECnnn that Stage 03 writes into the manifest).
  if (stage === '01' && last === 2 && !info.manifest) return [true, 'next slice before hardening (no contracts yet: the cadence is the user\'s choice at acceptance, recorded as a DECnnn; Stage 03 declares it in manifest.prototypeCadence)'];
  if (stage === '06' && !info.ui) return [false, `${L.STAGES[stage].name} applies only to UI projects`];
  if (completedValue(stage, info.ui) === last) return [true, `re-running ${L.STAGES[stage].name}`];
  if (stage === '01b' && last <= 0) return [true, 'adoption of an existing codebase'];
  if (stage === '01' && (last <= 0 || last === 7)) return [true, last === 7 ? 'new Class 1 iteration' : 'pipeline start'];
  if (stage === '02' && last === 1) return [true, name === STAGES_01B ? 'walkthrough of the adopted system as the prototype' : 'prototype of the slice brief'];
  if (stage === '04' && last === 3 && name === STAGES_00) return [true, 'resuming after Stage 00 (--resume 04); the accepted prototype is unchanged'];
  if (stage === '05' && last === 7) return [true, 'Class 0 change on a certified build'];
  if (n === last + 1 && stage !== '01b') return [true, `next stage after lastCompletedStep=${last}`];
  return [false, `${L.STAGES[stage].name} is out of order: lastCompletedStep=${last} (${name || '—'}); run \`sdd.cjs status\` for the next stage, or pass --override DECnnn citing the user's decision to skip`];
}
const STAGES_00 = '00_backprop';
const STAGES_01B = '01b_adoption';
// Where the pipeline may continue after Stage 00 (00_backprop/CONTEXT.md §Handoff): 02 reworks the prototype, 03 re-hardens.
const RESUME_TARGETS = ['01', '01b', '02', '03', '04', '05'];
const PRE_FREEZE_ROUTE = `not a Class 2 change — edit the spec in the current stage and add (or close) a ${GAPS_FILE} row instead of running Stage 00`;

/**
 * Counts recorded with every transition (never a score): swarm rounds, gap register, rulings, declared outcomes,
 * oracle cases, and what the oracle wrote a report for since the previous transition.
 */
function stageMetrics(p, since) {
  const m = { swarmRounds: swarmRounds(p) };
  try {
    const last = readTransitions(p).pop();
    // `since`: the start of the stage where it is not the previous transition (a proof build: the export of its workspace).
    m.oracle = oracleActivity(p, since || (last ? last.ts : null));
  } catch { /* metrics never block a transition */ }
  const gaps = readGaps(p).rows;
  if (gaps) { m.gapsOpen = gaps.filter(g => g.status === 'open').length; m.gapsDeferred = gaps.filter(g => g.status === 'deferred').length; m.gapsTotal = gaps.length; }
  const rulings = exists(path.join(p.root, RULINGS_FILE)) ? ledgerRows(readText(path.join(p.root, RULINGS_FILE)), ['id', 'ruling', 'status']) : null;
  if (rulings) m.rulings = rulings.length;
  const questions = interviewRows(p);
  if (questions) m.interviewQuestions = questions.length;
  const versions = prototypeVersions(p);
  if (versions) m.prototypeVersions = versions.length;
  try {
    // The mechanical pass of Stage 03, this iteration: its whole passes, and how many cases did not pass in the
    // first of them. That is what the tool found before a persona looked.
    const mech = latestReport(p, 'mechanical-', x => x.target === 'default');
    const opened = readTransitions(p).filter(t => typeof t.swarmHeadings === 'number').pop();
    const whole = ((mech && mech.history) || []).filter(h => !h.filtered && (!opened || h.finishedAt > opened.ts));
    if (whole.length) { m.mechanicalPasses = whole.length; m.mechanicalFound = whole[0].failed + whole[0].errored; }
  } catch { /* metrics never block a transition */ }
  try {
    if (exists(p.manifest)) {
      const { r, ctx } = runCheck(p, { contractsOnly: true });
      if (!r.errors.length) m.declaredOutcomes = declaredOutcomes(ctx).length;
    }
    if (exists(p.cases)) { const cs = L.loadCases(p).cases; m.cases = cs.length; m.probes = cs.filter(c => c.probe).length; }
  } catch { /* metrics never block a transition */ }
  return m;
}

function printGates(title, gates) {
  console.log(title);
  for (const [ok, label] of gates) console.log(`  ${ok ? '✓' : '✗'} ${label}`);
}

function nextStage(state, info) {
  const last = state.lastCompletedStep;
  if (isProof(state)) return last >= 5 ? null : '05'; // no visual acceptance and no certification of its own
  if (last === -1) return '01b';
  if (last === 0) return '01';
  if (last === 1) return '02';
  if (last === 2) return '03';
  if (last === 3) return '04';
  if (last === 4) return '05';
  if (last === 5) return info.ui ? '06' : '07';
  if (last === 6) return '07';
  return null;
}

// ========== Commands ==========

function cmdStatus(p) {
  const state = readState(p);
  const info = projectInfo(p, state);
  console.log('SDD status');
  console.log(`  state:  lastCompletedStep=${state.lastCompletedStep} (${state.stepName || '—'}) projectType=${info.projectType || 'unset'}${info.ui ? ' [UI]' : ''}`);
  if (state.notes) console.log(`          ${state.notes}`);
  if (isProof(state)) console.log(`  build:  proof build (build B: compared with the first build, never shipped). Stage 05 is its only stage: Decision Inventory, build, oracle loop (${PROOF_SECTION})`);
  const v = exists(p.lock) ? L.verifyLock(p.root) : null;
  if (!v) console.log(`  lock:   none (frozen set is not locked yet); a defect or spec gap found now is ${PRE_FREEZE_ROUTE}`);
  else {
    const counts = specFileCounts(v);
    const pl = L.pipelineLine(v);
    console.log(`  lock:   v${v.lock.lockVersion} ${v.lock.hash.slice(0, 12)} — ${v.valid ? 'INTACT' : `MODIFIED (${counts ? `spec files: ${counts}${pl ? '; pipeline, see below' : ''}` : 'pipeline only'}${!v.intact ? '; lock file edited by hand' : ''})`}`);
    if (pl) console.log(`          ${pl}${isProof(state) ? '' : REFREEZE_HINT(v)}`);
    if (isProof(state) && !v.valid) console.log(`          the frozen set of a proof build is a copy, never frozen here: \`sdd.cjs export ${p.root} --update\` in the main workspace restores it`);
  }
  // Said while an approval is still ahead: an acceptance or a freeze to come, a re-freeze due, a change request open.
  // Never in a proof build: nothing is approved there.
  const approvalAhead = !isProof(state) && (['01', '01b', '02', '03', '04'].includes(nextStage(state, info)) || state.stepName === STAGES_00 || !!(v && !v.valid));
  const asks = approvalAhead ? askLine(p) : null;
  if (asks) console.log(`  asks:   ${asks}`);
  // Said while a freeze is the approval ahead: the first one at Stage 04, and any time the frozen set differs from its lock.
  if (!isProof(state) && (v ? !v.valid : nextStage(state, info) === '04')) {
    const held = readPreview(p);
    const frozen = (v ? v.current : L.currentLockState(p.root)).hash;
    console.log(`  preview: ${!held ? 'none yet — `sdd.cjs preview` writes the page the user sees before a freeze (what it locks, what differs from the last lock)' : held.frozen === frozen ? `specs/logs/${PREVIEW_PAGE}, written ${held.writtenAt}, is of this frozen set: the page the user sees before the freeze` : `specs/logs/${PREVIEW_PAGE} is of an earlier content — \`sdd.cjs preview\` writes it again before a freeze`}`);
  }
  const run = latestReport(p, 'run-', () => true);
  if (run) console.log(`  oracle: ${run.passed}/${run.total} passed on "${run.target}" at ${run.finishedAt}${v && run.lockHash === v.lock.hash ? '' : ' (STALE: different lock)'}${run.filtered ? ' (filtered)' : ''}`);
  const diff = latestReport(p, 'diff-', () => true);
  if (diff) console.log(`  diff:   ${diff.a} vs ${diff.b}: ${diff.divergentCases} divergent case(s) at ${diff.finishedAt}`);
  const twice = latestReport(p, 'repeat-', () => true);
  if (twice) console.log(`  repeat: ${twice.totalCases} case(s) observed twice on "${twice.target}"${twice.twin ? ` and "${twice.twin}"` : ''}: ${twice.divergentCases} divergent, ${twice.errored} errored${twice.baseline ? `, ${twice.baseline.divergentCases} changed since certification` : ''} at ${twice.finishedAt}${v && twice.lockHash === v.lock.hash ? '' : ' (STALE: different lock)'}${twice.filtered ? ' (filtered)' : ''}`);
  const gaps = readGaps(p).rows;
  if (gaps) {
    const open = gaps.filter(g => g.status === 'open');
    const deferred = gaps.filter(g => g.status === 'deferred').length;
    console.log(`  gaps:   ${open.length} open in ${GAPS_FILE} (${open.filter(g => g.kind === 'policy').length} policy, need the user)${deferred ? `, ${deferred} deferred (next-slice candidates)` : ''} — \`sdd.cjs readiness\` for detail`);
  }
  const drift = decisionDrift(p);
  if (drift && (drift.changed.length || drift.removed.length)) console.log(`  log:    ⚠ DECISION_LOG.md rows rewritten or removed since ${drift.ts}: ${[...drift.changed, ...drift.removed.map(x => '-' + x)].slice(0, 6).join(', ')} (append-only: supersede, never edit) — \`sdd.cjs check\` for detail`);
  const next = nextStage(state, info);
  // Said while the stage in progress is judged by the time of its files: its start kept nothing of what they said.
  const began = next ? stageStart(p, state) : null;
  if (began && !began.files) console.log(`  stage:  began ${began.at} with nothing kept of what its working files said (a start under an earlier pipeline, or a row missing from specs/logs/transitions.jsonl): until the next transition${isProof(state) ? ' or resync' : ''}, a file is of this stage by the time of the file`);
  if (!next) {
    if (isProof(state)) { console.log(''); proofDone(p, info).forEach(l => console.log(l)); return 0; }
    console.log('\nPipeline complete. Next change: Class 0 (non-observable) → 05; Class 1 (observable) → 01; Class 2 (defect) → 00.');
    return 0;
  }
  console.log(`\nNext stage: ${L.STAGES[next].name} → read specs/.sdd/${L.STAGES[next].name}/CONTEXT.md`);
  if (next === '03' && info.manifest && info.manifest.prototypeCadence === 'rolling') console.log('        (rolling cadence: `transition --completed 01` for the next slice is also in order; hardening when the user says so)');
  else if (next === '03' && !info.manifest) console.log('        (no contracts yet: `transition --completed 01` for another slice is also in order — the user chooses at acceptance; Stage 03 writes the choice into manifest.prototypeCadence)');
  printGates(`Exit gates for ${next} (all must pass before \`sdd.cjs transition --completed ${next}\`):`, exitGates(next, p, state, info));
  return 0;
}

function cmdCheck(p, args) {
  const contractsOnly = !!args.flags.contracts;
  const specOnly = !!args.flags.spec;
  const { r } = runCheck(p, { contractsOnly, specOnly, info: specOnly ? projectInfo(p, readState(p)) : null });
  r.print(specOnly ? 'sdd check --spec (draft)' : contractsOnly ? 'sdd check --contracts' : 'sdd check');
  return r.errors.length ? 1 : 0;
}

/**
 * The stages left before the freeze, in plain words, with the next action that is the user's. `adoption`: the stage
 * ahead is 01b (the state says so after Stage 00 --resume 01b, or after `upgrade --restart 01b`), which stands where 01 does.
 */
function specPath(info, adoption) {
  return [
    adoption
      ? ['01b', 'inventory of what the code does today → draft spec, decisions, gap register with the slicing plan', 'confirm the scan parameters, answer what the code cannot show (one question per message), then OK the draft']
      : ['01', 'interview → slice brief: spec draft, decisions, gap register', 'answer the interview, one question per message, then OK the slice brief'],
    ['02', 'prototype demos (numbered versions), your policy answers with the product on screen, your acceptance', 'try the prototype, answer the open policy questions, accept with `sdd.cjs transition --completed 02 --approved-by "<you>"`'],
    ['03', `contracts compiled against the prototype, spec completed, Red Team rounds, sampled interpretation diff${info.ui ? ', wireframes captured from the prototype' : ''} (agent, prototype running)`, `answer the policy questions a round raises (one per message, or all of them in ${AGENDA_FILE})${info.ui ? '; review each captured screen' : ''}`],
    ['04', 'oracle recorded from the prototype and predicted from the spec, phases, freeze', 'approve the freeze, after reading the page that says what it locks (`specs/logs/freeze-preview.html`)'],
  ];
}

/** Report-only. Counts known gaps; it never scores, and later stages can still find more. */
function cmdReadiness(p) {
  const state = readState(p);
  const info = projectInfo(p, state);
  if (isProof(state)) {
    // The spec stages ran in the main workspace: their logs are not in the copy, and listing them as missing would be false.
    console.log(`SDD readiness — this workspace is a proof build: its frozen set is a copy of what the main workspace froze, so nothing is made ready for a freeze here (${PROOF_SECTION}). \`sdd.cjs status\` lists the gates of Stage 05.`);
    return 0;
  }
  console.log('SDD readiness — distance from a freezable spec set (known gaps only; later stages can find more)');
  console.log(`  stage:   lastCompletedStep=${state.lastCompletedStep} (${state.stepName || '—'})${info.ui ? ' [UI]' : ''}`);
  const { r, ctx } = runCheck(p, { contractsOnly: false });
  if (ctx.manifest) {
    const cap = ctx.manifest.sliceCap || DEFAULT_SLICE_CAP;
    const across = `across ${ctx.ops.length + ctx.commands.length} operation(s)/command(s)`;
    if (ctx.manifest.prototypeCadence === 'rolling') {
      const { total, slice, slices } = sliceLedger(p, ctx);
      const sizes = slice === null ? 'unknown (lock predates outcome recording)' : slices.length ? `${slices.length} accepted slice(s) since the last lock: ${sliceList(slices)} new declared outcome(s)` : `${slice} new declared outcome(s) (no accepted prototype recorded its outcomes since the last lock: counted as one slice)`;
      console.log(`  slice:   rolling cadence — ${sizes} (cap ${cap} per slice); ${total} in total ${across}`);
    } else {
      const { total, slice } = sliceOutcomes(p, ctx);
      console.log(`  slice:   ${slice === null ? 'unknown (lock predates outcome recording)' : `${slice} new declared outcome(s)`} (cap ${cap}); ${total} in total ${across}`);
    }
  } else console.log('  slice:   no contracts yet (Stage 03 compiles them against the accepted prototype)');
  const { rows, errors } = readGaps(p);
  if (rows === null) console.log(`  gaps:    no ${GAPS_FILE} yet`);
  else {
    const open = rows.filter(g => g.status === 'open');
    const by = k => open.filter(g => g.kind === k).length;
    console.log(`  gaps:    ${open.length} open — ${by('policy')} policy (need the user), ${by('technical')} technical, ${by('builder')} builder, ${by('ui')} ui, ${by('oracle')} oracle`);
    console.log(`           closed: ${rows.filter(g => g.status === 'resolved' || g.status === 'confirmed').length} resolved/confirmed, ${rows.filter(g => g.status === 'deferred').length} deferred to a later slice`);
    if (errors.length) console.log(`           ⚠ ${errors.length} malformed row(s): ${errors[0]}`);
  }
  // Budgets vs actuals: counts the user can read, never a score and never a block.
  const b = budgets(info);
  const q = interviewRows(p);
  const versions = prototypeVersions(p);
  const rounds = swarmRounds(p);
  const over = (n, lim) => (n > lim ? ' ⚠ over budget' : '');
  console.log(`  budget:  interview ${q ? q.length : 0}/${b.interviewQuestions} question(s)${q ? over(q.length, b.interviewQuestions) : ''} · prototype ${versions ? versions.length : 0}/${b.prototypeVersions} version(s)${versions ? over(versions.length, b.prototypeVersions) : ''} · Red Team ${rounds}/${b.swarmRounds} round(s)${over(rounds, b.swarmRounds)}`);
  const shown = demoReadiness(p, info);
  if (shown) console.log(`  demo:    ${shown}`);
  const coverage = r.notes.find(n => n.startsWith('coverage:'));
  console.log(`  oracle:  ${coverage || 'no oracle cases yet (Stage 04)'}`);
  const ed = latestReport(p, 'expectdiff-', () => true);
  if (ed) console.log(`           latest diff-expect "${ed.label}": ${ed.totalCases} compared, ${ed.divergentCases} with gaps${ed.skippedGenerated ? `, ${ed.skippedGenerated} generated skipped` : ''}${predictionNote(p, ed)}`);

  // The user's own questions, verbatim: a policy gap is a decision only they can make; the prototype builds the provisional answer meanwhile.
  const policy = (rows || []).filter(g => g.status === 'open' && g.kind === 'policy');
  if (policy.length) {
    console.log(`  your questions (${policy.length} open policy gap(s); the prototype builds the provisional answer until you decide):`);
    for (const g of policy) console.log(`    ${g.id}: ${g.gap || '(no text)'} — provisional: ${g['draft assumption'] || '(none)'}`);
  }
  const pendingTags = pendingTagCount(p);
  if (pendingTags) console.log(`  pending:  ${pendingTags} [PENDING-<ROLE>] tag(s) in DECISION_LOG.md (superseded rows not counted) — \`sdd.cjs agenda\` lists them with the open policy gaps`);
  const on = answersOnFile(p);
  const answers = on && on.blocks;
  if (on && on.error) console.log(`  answers:  ${UNREAD(on.error)}`);
  if (answers) {
    const [todo, back] = [answersToRecord(answers).length, answersToTakeBack(answers).length];
    const said = [todo || back ? `${todo} written answer(s) to record and ${back} to take back to whoever wrote them` : null, on.outside ? `${on.outside} line(s) typed outside any question` : null].filter(Boolean);
    if (said.length) console.log(`  answers:  ${AGENDA_FILE} holds ${said.join(', ')} — \`sdd.cjs agenda --answers\``);
  }
  const otherOpen = (rows || []).filter(g => g.status === 'open' && g.kind !== 'policy').length;
  if (otherOpen) console.log(`  agent questions: ${otherOpen} open technical/builder/ui/oracle gap(s) — resolved by the swarm via the profile, no user time`);

  // Path to a full spec: the stages left before the freeze, in plain words, with the next action that is the user's.
  const next = nextStage(state, info);
  const SPEC_PATH = specPath(info, next === '01b');
  const idx = next ? SPEC_PATH.findIndex(([s]) => s === next) : -1;
  if (idx >= 0) {
    console.log('  path to a full (frozen) spec:');
    SPEC_PATH.slice(idx).forEach(([s, what], i) => console.log(`    ${i === 0 ? '→' : ' '} ${s}: ${what}`));
    console.log('      then 05 build (agent only) → ' + (info.ui ? '06 visual acceptance → ' : '') + '07 certification report');
    console.log(`  next action (yours): ${SPEC_PATH[idx][2]}`);
  } else if (next) console.log(`  spec frozen; next stage ${next} (${next === '05' ? 'build, agent only' : next === '06' ? 'visual acceptance' : 'certification'})`);

  // Every gate of every spec stage, freshness ignored: the question is "what is still missing", not "what was done this stage".
  const stages = ['01', '02', '03', '04'];
  console.log('  gates (all spec stages, freshness ignored):');
  for (const s of stages) {
    const gates = exitGates(s, p, { ...state, timestamp: null }, info, { report: true });
    const failing = gates.filter(([ok]) => !ok);
    console.log(`    ${failing.length ? '✗' : '✓'} ${s} ${gates.length - failing.length}/${gates.length}`);
    for (const [, label] of failing) console.log(`        ✗ ${label}`);
  }
  return 0;
}

// ========== agenda, metrics, spec-outline, upgrade ==========

/**
 * The questions only people outside the agent can answer: open policy gaps, and every decision tagged
 * [PENDING-<ROLE>] that no later row supersedes. `items`: the same questions as the form asks them (agenda.cjs),
 * the product owner's first, then each role's.
 */
function agendaData(p) {
  const gaps = (readGaps(p).rows || []).filter(g => g.status === 'open' && g.kind === 'policy');
  const pending = pendingDecisions(p);
  const byRole = new Map();
  for (const e of pending) {
    for (const role of e.roles) {
      if (!byRole.has(role)) byRole.set(role, []);
      byRole.get(role).push({ id: e.id, title: e.title });
    }
  }
  const items = [...gaps.map(g => AG.gapItem(g)), ...[...byRole.keys()].sort().flatMap(role => pending.filter(e => e.roles.includes(role)).map(e => AG.decisionItem(e, role)))];
  return { gaps, byRole, items };
}

const AGENDA_FILE = 'specs/logs/agenda.md';
/** What the form says of where its questions come from and how an answered copy is checked. */
const AGENDA_SAYS = { sources: `${GAPS_FILE} (open policy rows) and specs/DECISION_LOG.md (\`[PENDING-<ROLE>]\` tags)`, command: 'node specs/.sdd/scripts/sdd.cjs agenda --answers [<file>]', file: AGENDA_FILE };
/** The states of a written answer that nobody may record as it is: it goes back to its author, or to whoever recorded it otherwise. */
const ANSWER_REFUSED = ['incomplete', 'changed', 'unknown', 'replaced', 'mismatch'];
/** The status a policy gap is closed with, by the answer that closes it (_config/gaps-template.md). */
const CLOSES_AS = { [AG.AGREE]: 'confirmed', [AG.OTHER]: 'resolved', [AG.LATER]: 'deferred' };

/** A copy of the agenda as text. An editor that saves "Unicode" writes UTF-16: read as what it is, not as noise. */
function readAnswered(file) {
  const b = fs.readFileSync(file);
  if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return b.toString('utf16le');
  if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) return Buffer.from(b.subarray(0, b.length - (b.length % 2))).swap16().toString('utf16le');
  return b.toString('utf8');
}

/** The rows that supersede a decision, directly or through another row, in file order. */
function supersedingRows(entries, id) {
  const reached = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of entries) {
      if (reached.has(e.id) || !e.supersedes.some(x => reached.has(x))) continue;
      reached.add(e.id);
      grew = true;
    }
  }
  return entries.filter(e => e.id !== id && reached.has(e.id));
}

/**
 * An answered copy of the agenda, read against the registers as they are now. One entry per question of the file:
 * { id, role, line, answered, by, choice, text, why, stands, problems, notes, state, detail }. States:
 *   blank       no answer: the question stays open
 *   todo        a complete answer to a question that is still open: to be recorded
 *   incomplete  an answer that cannot be recorded as written (`problems` say why)
 *   changed     an answer to a wording that is not the current one
 *   unknown     an answer to something the registers do not hold as a question for that person
 *   recorded    the question is closed the way the answer says, by a row that names who answered as they wrote
 *               their name and whose Choice is what they decided and nothing else (the words after `other:` as
 *               written; the choice a working assumption keeps)
 *   apart       the question is closed that way, and no row that closes it does both
 *   mismatch    (a policy gap) closed with another status than the answer calls for
 *   replaced    (a working assumption) superseded by a row that still waits for the same role
 *   closed      the question is closed, and the file holds no complete answer to it
 * And `loose`: [{ line, text, top }], what was typed in no question (`top`: above the first one); `written`: the copy
 * against the text the tool wrote ({ sealed, whole, top }, agenda.cjs).
 * The tool reads; it never writes into such a file, and it records nothing: a row and a spec edit are the agent's.
 */
function answersOf(p, file) {
  const data = agendaData(p);
  const gapRows = readGaps(p).rows || [];
  const entries = decisionEntries(p);
  const superseded = supersededDecisions(p);
  // Every word of the name as it was written, wherever the row says it: "Legal - Dana Ruiz" is not named by a row
  // that says "until legal confirms".
  const naming = (rows, by) => rows.filter(e => AG.namedIn(e.line, by));
  const ids = rows => rows.map(e => e.id).join(', ');
  // Closed the way the answer says, by `rows`: which of them names who answered, and which of those holds what was
  // decided (`kept`: the choice an `agree` keeps, where the registers still show it).
  const closedBy = (res, j, rows, kept, where) => {
    const named = naming(rows, j.by);
    // The cell that says what was chosen is the answer and nothing else: a row whose Choice says "30 days for free
    // plans", "not 30 days" or "3-4 days" did not record "30 days" or "4 days", and the options a row lists hold
    // every answer that was open. Where a table has no such column the whole row is searched for the words, as
    // whole words ("4 days" is not held by "14 days"): a likelihood.
    const has = (e, words) => (e.choice ? AG.isJust(e.choice, words) : AG.squash(e.line).includes(AG.squash(words)) && (!AG.bare(words) || AG.holdsWords(e.line, words)));
    const holds = e => (j.choice === AG.OTHER ? has(e, j.text) : !kept || has(e, kept));
    const full = named.filter(holds);
    res.state = full.length ? 'recorded' : 'apart';
    res.detail = full.length ? `${where}${ids(full)}`
      : named.length ? `${ids(named)} ${named.length === 1 ? 'names' : 'name'} ${AG.nameSought(j.by)}, and ${named.length === 1 ? 'its Choice is' : 'the Choice of none is'} ${named.length === 1 ? 'not ' : ''}${j.choice === AG.OTHER ? 'the answer as written' : `the choice it agrees with ("${kept}")`}`
        : null;
    return res;
  };
  const text = readAnswered(file);
  const read = AG.parse(text);
  const blocks = read.blocks.map(block => {
    const decision = AG.isDecisionId(block.id);
    // Whose part of the file the block stands in: a role's, the product owner's, or (a copy without its parts) nobody's.
    const title = block.section ? block.section.title : '';
    const partRole = AG.roleOfPart(title);
    const sectionRole = decision && partRole !== AG.OWNER ? partRole : null;
    const open = data.items.filter(i => i.id === block.id && (i.kind === 'decision') === decision);
    // A working assumption: the copy of it this block was written from (its ref), else the one of the role its part of
    // the file names, else, in a file without such parts, the only one there is. Never another role's.
    const item = !decision ? open[0] || null : open.find(i => i.ref === block.ref) || (sectionRole ? open.find(i => i.role === sectionRole) : open.length === 1 ? open[0] : null) || null;
    const j = AG.judge(block, item, { hedges: HEDGES });
    // `waits`: the other roles the same working assumption is still asked of.
    const res = { id: block.id, role: item ? item.role : decision ? sectionRole : AG.OWNER, line: block.line, answered: j.answered, by: j.by, choice: j.choice, text: j.text, why: j.why, stands: item ? AG.stands(item) : '', waits: item ? open.filter(i => i.role !== item.role).map(i => i.role) : [], problems: j.problems, notes: j.notes, state: 'blank', detail: '' };
    if (item && partRole && item.role !== partRole) {
      // Moved under the name of somebody it was not asked of: whose answer it is cannot be read off the file.
      const of = role => (role === AG.OWNER ? 'the product owner' : role);
      if (j.answered) { res.state = 'incomplete'; res.problems = [`it is asked of ${of(item.role)}, and it stands in the part of the file for ${of(partRole)}: an answer is written in the part it was asked in`]; }
      return res;
    }
    if (item) { res.state = !j.answered ? 'blank' : j.changed ? 'changed' : j.complete ? 'todo' : 'incomplete'; return res; }
    if (open.length > 1) {
      // A working assumption two roles are asked about, in a part of the file that says for neither.
      if (j.answered) { res.state = 'incomplete'; res.problems = [`${block.id} waits for ${open.map(i => i.role).join(' and ')}, and the part of the file this answer is in names neither`]; }
      return res;
    }
    const entry = decision ? entries.find(e => e.id === block.id) : null;
    const gap = decision ? null : gapRows.find(g => g.id === block.id);
    if (!entry && !gap) {
      res.state = j.answered ? 'unknown' : 'closed';
      res.detail = j.answered ? `${decision ? 'specs/DECISION_LOG.md' : GAPS_FILE} holds no ${block.id}` : '';
      return res;
    }
    // The question is no longer on the agenda. What the file holds for it is weighed only when it is a whole answer.
    if (gap) {
      if (!j.complete) { res.state = 'closed'; return res; }
      if (gap.status === 'open') { res.state = 'unknown'; res.detail = `${GAPS_FILE} holds ${gap.id} as a ${gap.kind} gap, not as a policy question`; return res; }
      if (CLOSES_AS[j.choice] !== gap.status) { res.state = 'mismatch'; res.detail = `${GAPS_FILE} has it \`${gap.status}\`, and \`${j.choice}\` closes it as \`${CLOSES_AS[j.choice]}\``; return res; }
      const cited = new Set(Object.values(gap).join(' ').match(/\bDEC\d{3}\b/g) || []);
      const names = new RegExp(`(?<![0-9A-Za-z-])${L.escapeRegex(gap.id)}(?![0-9A-Za-z-])`);
      const rows = entries.filter(e => cited.has(e.id) || names.test(e.line));
      closedBy(res, j, rows, '', `${gap.status}, `);
      if (res.detail === null) res.detail = `${GAPS_FILE} has it \`${gap.status}\`${rows.length ? ` (${ids(rows)})` : ''}, and no decision row that it cites or that names it says ${AG.nameSought(j.by)}`;
      return res;
    }
    if (!res.role && entry.roles.length === 1) res.role = entry.roles[0];
    const after = supersedingRows(entries, entry.id);
    const asked = res.role ? [res.role] : entry.roles;
    const waiting = after.filter(e => !superseded.has(e.id) && e.roles.some(r => asked.includes(r)));
    if (!j.complete) { res.state = 'closed'; res.detail = waiting.length ? `now ${ids(waiting)}` : ''; return res; }
    if (!after.length) { res.state = 'unknown'; res.detail = `${entry.id} is not a working assumption that waits for ${res.role || 'an answer'}`; return res; }
    if (waiting.length) { res.state = 'replaced'; res.detail = `${ids(waiting)} replaced it and ${waiting.length === 1 ? 'waits' : 'wait'} for ${asked.join(', ')}: the answer was to ${entry.id}`; return res; }
    closedBy(res, j, after, j.choice === AG.AGREE ? entry.choice : '', 'superseded by ');
    if (res.detail === null) res.detail = `superseded by ${ids(after)}, and no row that does says ${AG.nameSought(j.by)}`;
    return res;
  });
  // One question answered twice in a file (whatever the second answer is worth: which one is meant is its author's
  // to say), or one working assumption two roles answer differently: no row records both.
  const todo = blocks.filter(b => b.state === 'todo');
  const clashes = new Map();
  for (const b of todo) {
    const twin = blocks.find(x => x !== b && x.id === b.id && x.role === b.role && x.answered);
    const rival = todo.find(x => x !== b && x.id === b.id && x.role !== b.role && (x.choice !== b.choice || AG.squash(x.text) !== AG.squash(b.text)));
    if (twin) clashes.set(b, `answered twice in this file (lines ${Math.min(b.line, twin.line)} and ${Math.max(b.line, twin.line)})`);
    else if (rival) clashes.set(b, `${b.role} and ${rival.role} answer it differently: one row cannot record both`);
  }
  for (const [b, why] of clashes) { b.state = 'incomplete'; b.problems = [why]; }
  // A role whose answer in this file is the same one no longer waits: one row records both.
  for (const b of blocks) {
    const same = blocks.filter(x => x !== b && x.state === 'todo' && b.state === 'todo' && x.id === b.id).map(x => x.role);
    b.with = b.waits.filter(r => same.includes(r));
    b.waits = b.waits.filter(r => !same.includes(r));
  }
  // What was typed outside every question: in a part of the file, or above the first one. There the head of the
  // form is told from what was typed by following it line by line; a copy whose seal says the head is untouched
  // needs no telling.
  const written = AG.asWritten(text);
  const typed = written.sealed && written.top ? [] : AG.typedOnTop(read.top, AGENDA_SAYS);
  return { blocks, loose: [...typed.map(t => ({ ...t, top: true })), ...read.loose], written };
}

/**
 * What was written in the file (specs/logs/agenda.md): { blocks, outside } (the entries of answersOf, and how many
 * lines stand in no question), null where nobody wrote in it, { error } where it is there and cannot be read.
 * Unread is not the same as empty: `check` says so and goes on, and Stage 04, which is there so that no written
 * decision is frozen out, does not pass on it. A file that holds no question (the list an earlier pipeline derived,
 * a note somebody kept under that name) is no form: nothing in it is an answer, and nothing is said of it here.
 */
function answersOnFile(p) {
  const f = path.join(p.root, AGENDA_FILE);
  if (!exists(f)) return null;
  try {
    if (AG.asWritten(readAnswered(f)).whole) return null; // as the tool wrote it: nobody wrote in it
    const { blocks, loose } = answersOf(p, f);
    return blocks.some(b => b.answered) || (blocks.length && loose.length) ? { blocks, outside: loose.length } : null;
  } catch (e) { return { error: String(e && e.message ? e.message : e).split('\n')[0] }; }
}
const UNREAD = error => `${AGENDA_FILE} cannot be read (${error}): whether it holds a written answer is not known`;

const answersToRecord = blocks => blocks.filter(b => b.state === 'todo');
const answersToTakeBack = blocks => blocks.filter(b => ANSWER_REFUSED.includes(b.state));
/** Something written under a question that is closed, and no whole answer: nothing to record or take back, and not dropped. */
const answersLate = blocks => blocks.filter(b => b.state === 'closed' && b.answered);

/** `check`: answers somebody wrote down, and nothing came of them yet. */
function answersReport(p, r) {
  const on = answersOnFile(p);
  if (!on) return;
  if (on.error) { r.warn(UNREAD(on.error)); return; }
  const todo = answersToRecord(on.blocks);
  const back = answersToTakeBack(on.blocks);
  const said = [
    todo.length ? `${todo.length} written answer(s) not recorded yet (${idList(todo.map(b => b.id))})` : null,
    back.length ? `${back.length} to take back to whoever wrote ${back.length === 1 ? 'it' : 'them'} (${idList(back.map(b => b.id))})` : null,
    answersLate(on.blocks).length ? `${answersLate(on.blocks).length} written under a question that is closed (${idList(answersLate(on.blocks).map(b => b.id))})` : null,
    on.outside ? `${on.outside} line(s) typed outside any question` : null,
  ].filter(Boolean);
  if (said.length) r.warn(`${AGENDA_FILE}: ${said.join(', ')} — \`sdd.cjs agenda --answers\` ${todo.length || back.length ? 'says what each becomes' : 'shows them'}`);
}

/**
 * Stage 04: a decision somebody wrote down is in the spec that is about to be frozen, or it went back to them.
 * No line where no answered agenda is on file.
 */
function answersGate(p) {
  const on = answersOnFile(p);
  if (!on) return null;
  if (on.error) return [false, `${UNREAD(on.error)} — a file that is no agenda does not belong under that name`];
  const { blocks } = on;
  const open = blocks.filter(b => b.state === 'todo' || b.state === 'mismatch');
  if (open.length) return [false, `${AGENDA_FILE}: ${open.length} written answer(s) not recorded as written (${idList(open.map(b => b.id))}) — record each, or take it back to its author (\`sdd.cjs agenda --answers\` says which)`];
  const back = answersToTakeBack(blocks);
  const apart = blocks.filter(b => b.state === 'apart');
  return [true, `${AGENDA_FILE}: no written answer is left unrecorded (${blocks.filter(b => b.state === 'recorded').length} recorded${apart.length ? `; ${apart.length} closed apart from the file: ${idList(apart.map(b => b.id))}` : ''}${back.length ? `; ${back.length} could not be used as written: ${idList(back.map(b => b.id))}` : ''}${on.outside ? `; ${on.outside} line(s) typed outside any question` : ''})`];
}

/** What a complete answer becomes, in the order it is done. The words are for the agent: the tool writes none of it. */
function recordAs(b) {
  if (AG.isDecisionId(b.id)) {
    const tags = roles => roles.map(r => `[PENDING-${r}]`).join(' ');
    return `a new row that says \`supersedes ${b.id}\`, ${b.choice === AG.AGREE ? 'with the same choice' : 'with these words as its choice'}, without ${tags([b.role, ...b.with])}${b.with.length ? ` (one row for the ${b.with.length + 1} answers)` : ''}${b.waits.length ? ` and still with ${tags(b.waits)} (not answered yet)` : ''}${b.choice === AG.AGREE ? '' : '; then the spec edit it asks for'}`;
  }
  if (b.choice === AG.LATER) return `a decision row that moves it out of the slice, SPEC §1, then ${GAPS_FILE} ${b.id} → deferred, citing the row`;
  return `a decision row with ${b.choice === AG.AGREE ? 'what is shown' : 'these words'} as its choice, the SPEC sentence that pins it, then ${GAPS_FILE} ${b.id} → ${b.choice === AG.AGREE ? 'confirmed' : 'resolved'}, citing the row`;
}

/** `agenda --answers [F]`: an answered copy, answer by answer. Exit 1 while one of them cannot be used as written. */
function cmdAgendaAnswers(p, args) {
  const given = typeof args.flags.answers === 'string' ? args.flags.answers : null;
  const file = given ? [path.resolve(given), path.resolve(p.root, given)].find(exists) : path.join(p.root, AGENDA_FILE);
  if (!file || !exists(file)) fail(given ? `agenda --answers: no such file: ${given}` : `agenda --answers: no ${AGENDA_FILE} (\`sdd.cjs agenda --write\` writes it; an answered copy kept elsewhere is named after --answers)`);
  if (!fs.statSync(file).isFile()) fail(`agenda --answers: not a file: ${given || AGENDA_FILE}`);
  const shown = L.rel(p.root, file).startsWith('..') ? file : L.rel(p.root, file);
  const { blocks, loose, written } = answersOf(p, file);
  if (!blocks.length) {
    console.log(`✗ ${shown} holds no question of an agenda: an answered copy is the file \`sdd.cjs agenda --write\` writes (${AGENDA_FILE}), with the answers written into it`);
    return 1;
  }
  const of = (...states) => blocks.filter(b => states.includes(b.state));
  const todo = answersToRecord(blocks);
  const back = answersToTakeBack(blocks);
  const recorded = of('recorded');
  const apart = of('apart');
  const blank = of('blank');
  const closed = of('closed');
  const pad = blocks.reduce((n, b) => Math.max(n, b.id.length), 0);
  const name = (b, more) => { const said = [b.role && b.role !== AG.OWNER ? b.role : null, more].filter(Boolean); return `${b.id}${said.length ? ` (${said.join('; ')})` : ''}`; };
  const tag = b => `${b.id.padEnd(pad)}${b.role && b.role !== AG.OWNER ? ` (${b.role})` : ''}`;
  const who = b => (b.by ? `, by ${b.by}` : '');
  const what = b => (b.choice === AG.OTHER ? `other: "${b.text}"` : b.choice === AG.AGREE && b.stands ? `agree: ${b.stands}` : b.choice || 'an answer');
  console.log(`Answers in ${shown}, last saved ${fs.statSync(file).mtime.toISOString().slice(0, 10)}: ${blocks.length} question(s) in the file, ${blocks.filter(b => b.answered).length} answered`);
  for (const b of todo) {
    console.log(`  ✓ ${tag(b)}  ${what(b)}${who(b)}${b.why ? ` — why: "${b.why}"` : ''}`);
    console.log(`      → ${recordAs(b)}`);
    for (const n of b.notes) console.log(`      ⚠ ${n} — settled with its author before it is recorded`);
  }
  for (const b of back) {
    const why = b.state === 'incomplete' ? `not a complete answer${who(b)}: ${b.problems.join('; ')}` : b.state === 'changed' ? `${b.problems.join('; ')}${who(b)}` : `${what(b)}${who(b)} — ${b.detail}`;
    console.log(`  ✗ ${tag(b)}  ${why}`);
  }
  for (const b of recorded) console.log(`  ✓ ${tag(b)}  ${what(b)}${who(b)} — recorded: ${b.detail}`);
  for (const b of apart) console.log(`  ⚠ ${tag(b)}  ${what(b)}${who(b)} — ${b.detail}: is this answer the one that was recorded?`);
  if (blank.length) console.log(`  · no answer: ${blank.map(b => name(b)).join(', ')} — still open, to be asked again (in the conversation: one per message)`);
  const silent = closed.filter(b => !b.answered);
  if (silent.length) console.log(`  · no longer asked, and no complete answer to it here: ${silent.map(b => name(b, b.detail)).join(', ')}`);
  // Something was written under a question that is closed: it is no answer, and it is not dropped.
  const late = answersLate(blocks);
  for (const b of late) console.log(`  ⚠ ${tag(b)}  no longer asked${b.detail ? ` (${b.detail})` : ''}, and what is written under it is no complete answer${who(b)}: ${b.problems.join('; ')} — its author is told how the question was closed`);
  // What was typed where the form has no place for it: no answer can claim it, and it is not dropped.
  for (const l of loose) console.log(`  ⚠ line ${l.line} is ${l.top ? 'above the questions and in none' : 'in no question'}: "${l.text.length > 120 ? `${l.text.slice(0, 119)}…` : l.text}" — its author says which answer it belongs to, before that answer is recorded`);
  if (written.sealed && !written.top && !loose.some(l => l.top)) console.log('  ⚠ the text above the first question is not as it was written (a line of it is gone or changed), and nothing typed was found there — read it');
  if (todo.length) {
    const next = `DEC${String(Math.max(0, ...decisionEntries(p).map(e => Number(e.id.slice(3)))) + 1).padStart(3, '0')}`;
    console.log(`\nTo record an answer (next free id: ${next}): the Choice of its row is what was decided and nothing else (the words after \`other:\` as they were written), its Rationale names who answered, as they wrote their name, and says it was answered in writing, and the spec is edited in the same step. Their words are the decision: nothing is added to them, softened, or chosen for them. Then this command again: each of these lines reads \`recorded\`.`);
  }
  if (back.length) console.log(`${todo.length ? '' : '\n'}A line marked ✗ is recorded by nobody and completed by nobody: it goes back to its author as it is (in the conversation: that one question, in a message of its own).`);
  console.log(`→ ${todo.length} to record, ${back.length} to take back, ${recorded.length} recorded${apart.length ? `, ${apart.length} closed apart from this file` : ''}, ${blank.length} without an answer${late.length ? `, ${late.length} written under a question that is closed` : ''}${loose.length ? `, ${loose.length} line(s) in no question` : ''}`);
  return back.length ? 1 : 0;
}

function cmdAgenda(p, args) {
  if (args.flags.answers !== undefined) return cmdAgendaAnswers(p, args);
  const { gaps, byRole, items } = agendaData(p);
  const text = AG.render({
    date: new Date().toISOString().slice(0, 10),
    items,
    ...AGENDA_SAYS,
  });
  if (!args.flags.write) { process.stdout.write(text); return 0; }
  const f = path.join(p.root, AGENDA_FILE);
  // The file is written over only as the tool wrote it (its last line says so, agenda.cjs), or as the earlier
  // pipeline derived it. Anything else somebody wrote in, and it is theirs: while an answer in it waits to be
  // recorded the command refuses; once none does, the copy is kept under a name of its own.
  if (exists(f) && !fs.statSync(f).isFile()) fail(`agenda --write: ${AGENDA_FILE} is not a file`);
  const before = exists(f) ? readAnswered(f) : '';
  const derived = /Regenerate, do not edit/.test(before) && !AG.parse(before).blocks.length;
  if (before.trim() && !derived && !AG.asWritten(before).whole) {
    const { blocks, loose } = answersOf(p, f);
    const todo = answersToRecord(blocks);
    if (todo.length) {
      console.log(`✗ ${AGENDA_FILE} holds ${todo.length} written answer(s) that are not recorded yet (${idList(todo.map(b => b.id))}): \`sdd.cjs agenda --answers\` says what each becomes. Record them, then write the agenda again; the file is written over by no command while it holds one.`);
      return 1;
    }
    const answered = blocks.some(b => b.answered);
    const day = new Date().toISOString().slice(0, 10);
    let kept = null;
    for (let n = 1; !kept; n++) {
      const to = path.join(p.logs, `agenda-${answered ? 'answered' : 'kept'}-${day}${n > 1 ? `-${n}` : ''}.md`);
      if (!exists(to)) { fs.renameSync(f, to); kept = to; }
    }
    const back = answersToTakeBack(blocks);
    console.log(answered
      ? `Kept the answered copy as ${L.rel(p.root, kept)}: ${blocks.filter(b => b.state === 'recorded').length} answer(s) recorded${blocks.some(b => b.state === 'apart') ? `, ${blocks.filter(b => b.state === 'apart').length} closed apart from the file` : ''}${back.length ? `, ${back.length} that could not be used as written (${idList(back.map(b => b.id))}: asked again in the new file where still open)` : ''}${loose.length ? `, ${loose.length} line(s) in no question` : ''}`
      : `Kept the earlier copy as ${L.rel(p.root, kept)}: it is not as the tool wrote it, and it holds no answer${loose.length ? ` (${loose.length} line(s) in no question)` : ''}`);
  }
  fs.mkdirSync(p.logs, { recursive: true });
  fs.writeFileSync(f, text);
  console.log(`Wrote ${L.rel(p.root, f)}: ${gaps.length} open policy gap(s), ${[...byRole.values()].reduce((a, b) => a + b.length, 0)} pending decision(s) across ${byRole.size} role(s)`);
  return 0;
}

/** A span of time in its two largest units (42s, 12m 5s, 1h 12m, 2d 3h): the oracle says the time of a run the same way. */
const span = L.span;

const ORACLE_ORDER = ['demo', 'record', 'mechanical', 'run', 'repeat', 'unnoticed', 'diff-expect', 'diff-ui', 'diff'];
/** `{ run: { n, red, ms }, … }` as one pair per command, in the order a slice uses them: ['run 14', '(9 not green, 5m 2s)']. */
function oracleParts(o) {
  const rank = c => (ORACLE_ORDER.indexOf(c) + 1) || ORACLE_ORDER.length + 1;
  return Object.keys(o || {}).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map(c => [`${c} ${o[c].n}`, `(${o[c].red ? `${o[c].red} not green, ` : ''}${span(o[c].ms)})`]);
}
/** The same in one line: `run 14 (9 not green, 5m 2s) · repeat 1 (40s)`. '' when the oracle wrote no report. */
const oracleLine = o => oracleParts(o).map(part => part.join(' ')).join(' · ');
const oracleTotal = o => Object.values(o || {}).reduce((a, x) => ({ n: a.n + x.n, ms: a.ms + x.ms }), { n: 0, ms: 0 });
/** The sums a transition kept, read from a log anyone can have written: the commands with counts, and null where there are none to read. */
function keptOracle(o) {
  if (!L.isPlainObject(o)) return null;
  const count = x => (Number.isFinite(x) && x > 0 ? x : 0);
  return Object.fromEntries(Object.entries(o).filter(([cmd, sums]) => /^[a-z][a-z-]*$/.test(cmd) && L.isPlainObject(sums))
    .map(([cmd, sums]) => [cmd, { n: count(sums.n), red: count(sums.red), ms: count(sums.ms) }]));
}

/**
 * The transitions with what each stage took. `elapsedMs`: wall-clock from the previous transition to this one,
 * waiting included; null where no start is recorded, which is the first transition and the one after a certification
 * (when the next change began is written nowhere). A proof build's transition names its own start (`since`: when
 * `export` opened the stage, proofOpenedAt). `iteration` counts from 1 and goes up after a certification.
 * `oracle`: what the oracle wrote a report for in that time (null: recorded before the tools kept activity.jsonl).
 */
function timeline(p) {
  const ts = readTransitions(p).filter(L.isPlainObject);
  let iteration = 0;
  return ts.map((t, i) => {
    const prev = ts[i - 1];
    const opens = !prev || prev.lastCompletedStep >= 7;
    if (opens) iteration++;
    const since = typeof t.since === 'string' ? Date.parse(t.since) : NaN;
    const ms = Number.isFinite(since) ? Date.parse(t.ts) - since : opens ? NaN : Date.parse(t.ts) - Date.parse(prev.ts);
    return { ...t, iteration, elapsedMs: Number.isFinite(ms) && ms >= 0 ? ms : null, oracle: keptOracle(t.metrics && t.metrics.oracle) };
  });
}

/**
 * The stage in progress: how long since it began (null: no start is recorded) and what the oracle wrote since.
 * It began at the last transition; in a proof build, when `export` opened it (`since: 'export'`).
 */
function inProgress(p, rows, next, state) {
  if (!next) return null;
  const last = rows[rows.length - 1];
  const exported = proofOpenedAt(state);
  const from = exported || (last && !(last.lastCompletedStep >= 7) ? last.ts : null);
  const ms = from ? Date.now() - Date.parse(from) : NaN;
  return { stage: next, name: L.STAGES[next].name, elapsedMs: Number.isFinite(ms) && ms >= 0 ? ms : null, since: exported ? 'export' : 'transition', oracle: oracleActivity(p, from || (last ? last.ts : null)) };
}
/** "2h since the last transition", "2h since this workspace was exported", or '' where no start is recorded. */
const sinceWhen = now => (now.elapsedMs === null ? '' : `${span(now.elapsedMs)} since ${now.since === 'export' ? 'this workspace was exported' : 'the last transition'}`);
/** Where a stage's time is counted from, for a legend: the previous transition, or in a proof build the export. */
const ELAPSED_FROM = proof => (proof ? 'the export that opened the stage in this workspace to its transition' : 'the previous transition to this one');
/**
 * When the one stage of a proof build began: the export of its workspace, or the resync that reopened a finished
 * build (`stageOpenedAt`; a workspace of an earlier pipeline has the moment of its last export as `timestamp`).
 * null in every other workspace, and where the state file names no moment.
 */
function proofOpenedAt(state) {
  if (!isProof(state)) return null;
  const at = typeof state.stageOpenedAt === 'string' ? state.stageOpenedAt : state.timestamp;
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null;
}

/** One row per transition: what the stage took (time, the oracle's commands) and its recorded counts, comparable across slices and projects. */
function cmdMetrics(p) {
  const ts = timeline(p);
  const state = readState(p);
  const now = inProgress(p, ts, nextStage(state, projectInfo(p, state)), state);
  const progress = `In progress: ${now ? `${now.name}${sinceWhen(now) ? `, ${sinceWhen(now)}` : ''}; the oracle so far: ${oracleLine(now.oracle) || 'no report written'}.` : ''}`;
  if (!ts.length) {
    console.log('No transitions yet (specs/logs/transitions.jsonl).');
    // A stage that has a start, or that the oracle already ran in, has something to say before its first transition.
    if (now && (now.elapsedMs !== null || oracleLine(now.oracle))) console.log(progress);
    return 0;
  }
  const cols = ['interviewQuestions', 'prototypeVersions', 'swarmRounds', 'gapsOpen', 'gapsDeferred', 'rulings', 'declaredOutcomes', 'cases', 'probes', 'mechanicalFound'];
  const short = { interviewQuestions: 'quest', prototypeVersions: 'vers', swarmRounds: 'rounds', gapsOpen: 'open', gapsDeferred: 'defer', rulings: 'rulings', declaredOutcomes: 'outcomes', cases: 'cases', probes: 'probes', mechanicalFound: 'mech' };
  const reports = (o, cmd) => String((o[cmd] || { n: 0 }).n);
  const took = t => [span(t.elapsedMs), ...(t.oracle ? [span(oracleTotal(t.oracle).ms), reports(t.oracle, 'run'), reports(t.oracle, 'diff-expect')] : ['·', '·', '·'])];
  const rows = ts.map(t => [String(t.ts || '').slice(0, 10), String(t.completed || '').slice(0, 24), ...took(t), t.approvedBy ? 'yes' : '', ...cols.map(c => (t.metrics && t.metrics[c] !== undefined ? String(t.metrics[c]) : '·'))]);
  const head = ['date', 'stage completed', 'elapsed', 'oracle', 'runs', 'diffs', 'accepted', ...cols.map(c => short[c])];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i].length)));
  const fmt = r => r.map((c, i) => c.padEnd(widths[i])).join('  ');
  console.log(fmt(head));
  console.log(widths.map(w => '-'.repeat(w)).join('  '));
  rows.forEach(r => console.log(fmt(r)));
  console.log('\nquest = interview questions · vers = prototype versions · rounds = Red Team rounds this iteration · open/defer = GAPS.md rows · outcomes = declared operation outcomes · cases/probes = oracle cases · mech = profile cases that did not pass in the first mechanical pass of the iteration (Stage 03)');
  console.log('elapsed = wall-clock time from ' + ELAPSED_FROM(isProof(state)) + ', waiting included (· = no start is recorded: the first stage of an iteration) · oracle = how long the oracle\'s commands ran in that time · runs = `oracle.cjs run` · diffs = `oracle.cjs diff-expect`: each one a report the oracle wrote (specs/logs/activity.jsonl; · = a transition recorded before the tools kept it)');

  // What the current iteration took so far, with the oracle's commands per stage.
  const cur = ts.filter(t => t.iteration === ts[ts.length - 1].iteration);
  const timed = cur.filter(t => t.elapsedMs !== null);
  // A transition recorded before the tools kept the diary says nothing of the oracle: it is left out of the sum, and the line says so.
  const kept = cur.filter(t => t.oracle);
  const ranFor = !kept.length ? 'what the oracle ran in it was not recorded'
    : `the oracle ran ${span(kept.reduce((a, t) => a + oracleTotal(t.oracle).ms, 0))}${kept.length < cur.length ? ` in the ${kept.length} of them that recorded it` : ''}`;
  console.log(`\nThis iteration (${cur.length} transition(s) since ${String(cur[0].ts).slice(0, 10)}): ${timed.length ? `${span(timed.reduce((a, t) => a + t.elapsedMs, 0))} over the ${timed.length} stage(s) with a recorded start` : 'no stage with a recorded start yet'}; ${ranFor}.`);
  for (const t of cur) if (oracleLine(t.oracle)) console.log(`  ${t.completed}: ${oracleLine(t.oracle)}`);
  if (now) console.log(progress);
  return 0;
}

// ========== proof-facts: what one build leaves open ==========

const FACTS_CMD = 'node specs/.sdd/scripts/sdd.cjs proof-facts';
const FACTS_HEADER = ['What one build leaves open', 'As the tools recorded it'];
/** The rows in the order they are printed: the key a program reads (--json) and the label the report carries. */
const FACT_ROWS = [['changes', 'Spec changes after the freeze'], ['diff', 'Interpretation diff'], ['unnoticed', 'What no case would notice'], ['prediction', 'Spec-only prediction'], ['author', 'Spec-only author']];

/** Words a person wrote (a reason, a label, a name) as part of one table cell: one line, no cell or code mark, at most `max` characters. */
function cellText(s, max = 60) {
  const t = String(s === undefined || s === null ? '' : s).replace(/[|`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Every lock of the project, oldest first: the freezes the lock file keeps as its history, then the lock itself. */
function lockList(p) {
  let lock = null;
  if (exists(p.lock)) { try { lock = L.readJson(p.lock); } catch { lock = null; } }
  if (!L.isPlainObject(lock)) return [];
  return [...(Array.isArray(lock.history) ? lock.history : []), lock].filter(L.isPlainObject)
    .map(l => ({ version: l.lockVersion, at: typeof (l.frozenAt || l.createdAt) === 'string' ? l.frozenAt || l.createdAt : null, reason: typeof l.reason === 'string' ? l.reason : '' }))
    .filter(l => Number.isInteger(l.version))
    .sort((a, b) => a.version - b.version);
}

/**
 * The class a Spec Change Request states in its field table (00_backprop/CONTEXT.md §3), as "A′", "B" … "E".
 * null while the row is missing or still lists the choices of the template ("A′ / B / C / D / E").
 */
function scrClass(text) {
  const row = String(text).match(/^\s*\|\s*[*_`]*Class[*_`]*\s*\|([^|\n]*)\|/mi);
  if (!row) return null;
  const c = row[1].replace(/[*`_]/g, '').trim().match(/^([A-E])([′'’]?)(?![A-Za-z′'’])(\s*\/\s*[A-E])?/);
  return !c || c[3] ? null : c[1] + (c[2] ? '′' : '');
}

/**
 * The iteration a decision reads: the one in progress, or the last one when it has just been certified.
 * → its transitions, and when the iteration before it was certified (null: there was none).
 */
function iterationWindow(p) {
  const rows = timeline(p);
  const n = rows.length ? rows[rows.length - 1].iteration : 0;
  const before = rows.filter(r => r.iteration < n).pop();
  return { rows: rows.filter(r => r.iteration === n), certifiedBefore: before && typeof before.ts === 'string' ? before.ts : null };
}

/**
 * What one build leaves open, in five rows of what the tools recorded: what a user weighs when deciding whether to
 * ask for a proof build, a second build made from the frozen set alone and compared with this one
 * (07_verification_before_completion/CONTEXT.md §L2). Counts and where each comes from, never a score: no gate
 * refuses a value, and Stage 07 only holds the report to these rows (proofFactsGate).
 *   → { rows: [{ key, label, text }], data: the same as values a program reads }
 */
function proofFacts(p) {
  const at = t => (typeof t === 'string' ? Date.parse(t) : NaN);
  const count = x => (Number.isFinite(x) && x >= 0 ? x : 0);
  const { rows: cur, certifiedBefore } = iterationWindow(p);
  const text = {};
  const data = {};

  // 1. How often the frozen set had to change after this slice was frozen, and the change requests no freeze applied.
  const locks = lockList(p);
  const scrs = changeRequests(p).map(s => ({ id: s.id, class: scrClass(s.text) }));
  const named = reason => [...new Set((reason.match(/SCR-[\w.-]*\w/gi) || []).map(id => id.replace(/\.md$/i, '')))];
  const scrOf = id => scrs.find(s => s.id.toLowerCase() === id.toLowerCase()) || null;
  const cite = id => { const s = scrOf(id); return `${s ? s.id : id} (${!s ? 'no file in specs/changes/' : s.class ? `class ${s.class}` : 'class not stated'})`; };
  if (!locks.length) {
    text.changes = 'nothing is frozen yet (no specs/spec.lock.json)';
    data.changes = null;
  } else {
    // The slice was frozen by the first Stage 04 of this iteration. A change made without one (Class 0, Class 2)
    // starts from the lock that was certified before it.
    const first04 = cur.find(r => r.completed === L.STAGES['04'].name);
    const anchor = at(first04 ? first04.ts : certifiedBefore);
    const upTo = Number.isFinite(anchor) ? locks.filter(l => at(l.at) <= anchor).pop() : null;
    const base = upTo || locks[0];
    const why = !upTo ? 'first' : first04 ? 'slice' : 'certified';
    const after = locks.filter(l => l.version > base.version);
    const said = { slice: 'which froze this slice', certified: 'certified before this change', first: 'the first (specs/logs/transitions.jsonl names no freeze of this slice)' }[why];
    const baseText = `lock v${base.version}${base.at ? ` (${base.at.slice(0, 10)})` : ''}, ${said}`;
    const one = l => `v${l.version} ${named(l.reason).length ? named(l.reason).map(cite).join(', ') : `"${cellText(l.reason) || 'no reason given'}"`}`;
    const applied = new Set(locks.flatMap(l => named(l.reason)).map(id => id.toLowerCase()));
    const loose = scrs.filter(s => !applied.has(s.id.toLowerCase()));
    const drafts = !scrs.length ? 'no Spec Change Request in specs/changes/'
      : loose.length ? `${loose.length} Spec Change Request(s) that no freeze names: ${idList(loose.map(s => cite(s.id)), 8)}`
        : `each of the ${scrs.length} Spec Change Request(s) in specs/changes/ is named by a freeze`;
    text.changes = `${after.length ? `${after.length} re-freeze(s) after ${baseText}: ${after.map(one).join(' · ')}` : `none after ${baseText}`}; ${drafts}`;
    data.changes = {
      base: { lockVersion: base.version, frozenAt: base.at, why },
      refreezes: after.map(l => ({ lockVersion: l.version, frozenAt: l.at, reason: l.reason, requests: named(l.reason).map(id => ({ id: (scrOf(id) || { id }).id, class: (scrOf(id) || {}).class || null, file: !!scrOf(id) })) })),
      requestFiles: scrs.length,
      unnamed: loose,
    };
  }

  if (!exists(p.cases)) {
    const none = 'not applicable: this project has no oracle cases (specs/fixtures/cases)';
    Object.assign(text, { diff: none, unnoticed: none, prediction: none, author: none });
    Object.assign(data, { diff: null, unnoticed: null, prediction: null, author: null });
  } else {
    const fixturesHash = L.hashTree(p.cases);
    const rep = latestReport(p, 'expectdiff-', x => L.isPlainObject(x) && (x.aHash === fixturesHash || x.bHash === fixturesHash));

    // 2. Two readings of the spec, compared on the frozen cases; and how often the comparison found gaps on the way.
    const runs = L.readActivity(p).filter(a => a.tool === 'oracle' && a.cmd === 'diff-expect' && Number.isFinite(at(a.ts)) && !(at(a.ts) <= at(certifiedBefore)));
    const red = runs.map(a => count(a.failing)).filter(n => n > 0);
    // "On record": the oracle keeps its diary from this pipeline on, so a run of before it is in no count.
    const history = !runs.length ? 'runs of it on record in this iteration: none (specs/logs/activity.jsonl)'
      : `runs of it on record in this iteration (every label): ${runs.length}, ${red.length} of them with gaps${red.length ? ` (in ${idList(red, 12)} case(s))` : ''}`;
    if (!rep) {
      text.diff = `none on the frozen cases as they are now (oracle.cjs diff-expect, with specs/fixtures/cases as one side); ${history}`;
      data.diff = { report: null, runs: runs.length, runsWithGaps: red };
    } else {
      const gaps = Array.isArray(rep.gaps) ? rep.gaps.length : 0;
      const file = `specs/logs/oracle/expectdiff-${cellText(rep.label === undefined ? 'latest' : rep.label)}.json`;
      text.diff = `${count(rep.totalCases)} case(s) read by two authors, ${gaps} gap(s) left${gaps ? ` in ${count(rep.divergentCases)} of them` : ''} (${file}, ${cellText(rep.finishedAt)}); ${history}`;
      data.diff = { report: file, finishedAt: rep.finishedAt || null, cases: count(rep.totalCases), gaps, casesWithGaps: count(rep.divergentCases), runs: runs.length, runsWithGaps: red };
    }

    // 3. What a build could answer otherwise and still pass every case.
    const un = latestReport(p, 'unnoticed-', x => L.isPlainObject(x) && x.mode === 'unnoticed' && x.target === 'default');
    if (!un || !L.isPlainObject(un.alterations)) {
      text.unnoticed = 'not listed: oracle.cjs unnoticed wrote no report (specs/logs/oracle/unnoticed-default.json)';
      data.unnoticed = null;
    } else {
      const a = un.alterations;
      const lines = Array.isArray(un.unnoticed) ? un.unnoticed.length : 0;
      const current = un.fixturesHash === fixturesHash && exists(p.oracleConfig) && un.configHash === L.hashTree(p.oracleConfig);
      const c = L.isPlainObject(un.cases) ? un.cases : {};
      const without = Array.isArray(c.withoutResponses) ? c.withoutResponses.length : 0;
      const skipped = Array.isArray(c.skipped) ? c.skipped.length : 0;
      text.unnoticed = `${count(a.unnoticed)} of ${count(a.tried)} alteration(s) of the responses a build gave would pass every case${lines ? `, in ${lines} line(s)` : ''}; ${count(a.leftAsDeclaredFree)} more left alone as declared free (specs/logs/oracle/unnoticed-default.json, ${cellText(un.createdAt)})`
        + (current ? '' : '; that list was made for other cases or another oracle.config.json than the frozen ones')
        + (un.complete === false ? `; incomplete: ${without} case(s) without kept responses, ${skipped} skipped` : '');
      data.unnoticed = { tried: count(a.tried), noticed: count(a.noticed), unnoticed: count(a.unnoticed), leftAsDeclaredFree: count(a.leftAsDeclaredFree), lines, current, complete: un.complete !== false, createdAt: un.createdAt || null };
    }

    // 4 and 5. How much of the oracle a spec-only author predicted, and where that author worked.
    if (!rep) {
      text.prediction = text.author = 'none: no interpretation diff on the frozen cases (row "Interpretation diff")';
      data.prediction = data.author = null;
    } else {
      const side = rep.aHash === fixturesHash ? 'b' : 'a'; // the side that is not the frozen cases
      const other = side === 'a' ? 'b' : 'a';
      const kind = L.isPlainObject(rep.sides) ? rep.sides[side] : null;
      if (kind !== 'prediction') {
        const what = kind === 'recording' ? 'the frozen cases were compared with a recording of a build, not with a spec-only prediction'
          : kind === 'oracle' ? 'the frozen cases were compared with themselves'
            : 'that report does not say what the frozen cases were compared with (an earlier pipeline wrote it)';
        text.prediction = `none: ${what}`;
        text.author = 'none: no spec-only prediction was compared (row "Spec-only prediction")';
        data.prediction = { kind: typeof kind === 'string' ? kind : null };
        data.author = null;
      } else {
        let all = [];
        try { all = L.loadCases(p).cases; } catch { all = []; }
        const probes = all.filter(c => c.probe).length;
        const graded = all.length - probes;
        const stated = L.isPlainObject(rep.statedValues) ? rep.statedValues : null;
        const from = PR.provenance(p, rep[`${side}Hash`], sideDir(rep, side));
        const parts = [`${count(rep.totalCases)} of the ${graded} case(s) with an expected result predicted from the spec alone`];
        if (count(rep.skippedGenerated)) parts.push(`${rep.skippedGenerated} generated from the profile were graded against the prototype instead`);
        if (stated) parts.push(`the prediction states ${count(stated[side])} value(s), the frozen cases ${count(stated[other])}`);
        if (from && from.carried) parts.push(`${count(from.carried.cases)} of its ${count(from.cases)} case(s) carried over from an earlier import`);
        parts.push(probes ? `${probes} probe(s) have no expected result to predict` : 'no probe');
        text.prediction = parts.join('; ');
        data.prediction = { kind, predicted: count(rep.totalCases), graded, generated: count(rep.skippedGenerated), probes, stated: stated ? { prediction: count(stated[side]), frozen: count(stated[other]) } : null, carried: from && from.carried ? { cases: count(from.carried.cases), of: count(from.cases) } : null };

        const where = !from
          ? 'not known to have worked apart: the prediction was not imported from a predictor workspace (sdd.cjs export --predictor), or was edited since, so the tool cannot tell what its author could read'
          : `the prediction came out of a predictor workspace, a folder outside the project with the spec, the contracts and the requests, and without the prototype, its recordings or the logs (what else its author could read, the tool cannot see); written ${from.changed.length ? `from an earlier text: ${from.changed.length} file(s) changed since` : 'from the files as they are now'}`;
        const who = from && from.author ? `declared at import as "${cellText(from.author, 200)}" (no tool can check who wrote it)` : 'who wrote it was not declared (sdd.cjs import --predictor --author)';
        // A carried case was written by the author of the import it came through, who may be another one.
        const earlier = from ? PR.carriedBy(from.carried) : [];
        const through = earlier.length ? `; the ${count(from.carried.cases)} carried case(s) came through ${cameThrough(earlier, a => cellText(a, 200))}` : '';
        text.author = `${where}; ${who}${through}`;
        data.author = { workspace: !!from, changedSince: from ? from.changed.length : null, declared: from && from.author ? from.author : null, ...(earlier.length ? { carried: earlier } : {}) };
      }
    }
  }
  return { rows: FACT_ROWS.map(([key, label]) => ({ key, label, text: text[key].replace(/\|/g, '/') })), data };
}

/** The rows as the table a report carries. */
const factsTable = rows => [`| ${FACTS_HEADER.join(' | ')} |`, '|---|---|', ...rows.map(r => `| ${r.label} | ${r.text} |`)].join('\n');

/**
 * Stage 07: EQUIVALENCE_REPORT.md says what one build leaves open in the rows `sdd.cjs proof-facts` prints at this
 * moment, so no figure in that part of the report is the agent's. What the rows say is refused by nothing.
 */
function proofFactsGate(p) {
  let rows;
  try { rows = proofFacts(p).rows; } catch (e) { return [false, `what one build leaves open could not be read (${String(e.message).split('\n')[0]}): ${FACTS_CMD}`]; }
  // A table cell as it is compared: one line, without the marks of bold or code a report may put around it.
  const squash = s => String(s).replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
  const held = new Map();
  for (const t of parseTables(readText(path.join(p.specs, 'EQUIVALENCE_REPORT.md')))) {
    for (const row of t.rows) {
      const label = squash(row[0] || '').toLowerCase();
      if (!held.has(label)) held.set(label, []);
      held.get(label).push(squash(row.slice(1).join(' | ')));
    }
  }
  const missing = rows.filter(r => !held.has(r.label.toLowerCase()));
  const other = rows.filter(r => held.has(r.label.toLowerCase()) && !held.get(r.label.toLowerCase()).includes(squash(r.text)));
  const quoted = list => list.map(r => `"${r.label}"`).join(', ');
  if (missing.length || other.length) {
    const said = [missing.length ? `lacks the row(s) ${quoted(missing)}` : '', other.length ? `states ${quoted(other)} otherwise than the tools recorded` : ''].filter(Boolean).join(' and ');
    return [false, `EQUIVALENCE_REPORT.md ${said}: paste the table of \`${FACTS_CMD}\` as printed (what one build leaves open: the user decides on a proof build from it, and a figure of your own is no evidence)`];
  }
  return [true, `EQUIVALENCE_REPORT.md states what one build leaves open as \`sdd.cjs proof-facts\` prints it (${rows.length} rows; no value in them is refused: the user weighs them when deciding on a proof build)`];
}

function cmdProofFacts(p, args) {
  if (isProof(readState(p))) fail(`proof-facts refused: this workspace is a proof build (${PROOF_SECTION}). What one build leaves open is said of the build in the main workspace, where the interpretation diff and the list of what no case would notice were made.`);
  const facts = proofFacts(p);
  if (args.flags.json) { console.log(JSON.stringify(facts, null, 2)); return 0; }
  console.log(factsTable(facts.rows));
  console.log(`\nThese ${facts.rows.length} rows go into specs/EQUIVALENCE_REPORT.md as printed (§ What one build leaves open; the Stage 07 gate holds the report to them).`);
  console.log('They are what the tools recorded, not a score: whether they call for a proof build (manifest.equivalenceTarget 2: a second build from the frozen set alone, and a diff) is the user\'s decision.');
  return 0;
}

/** Section sizes of SPEC.md and its modules, to plan a split into specs/spec/<module>.md (check warns above the limit per file). */
function cmdSpecOutline(p) {
  const files = L.specFiles(p.root);
  if (!files.length) { console.log('No specs/SPEC.md yet.'); return 0; }
  let total = 0;
  for (const f of files) {
    const text = readText(path.join(p.root, f));
    const kb = Buffer.byteLength(text) / 1024;
    total += kb;
    console.log(`${f} — ${kb.toFixed(0)} KB${kb > SPEC_SIZE_WARN_KB ? `  ⚠ over ${SPEC_SIZE_WARN_KB} KB: split` : ''}`);
    const lines = text.split(/\r?\n/);
    const heads = [];
    lines.forEach((l, i) => { const m = l.match(/^(##|###) (.+)$/); if (m) heads.push([i, m[1].length, m[2]]); });
    heads.forEach(([i, lvl, title], k) => {
      let end = lines.length;
      for (let j = k + 1; j < heads.length; j++) if (heads[j][1] <= lvl) { end = heads[j][0]; break; }
      const size = Buffer.byteLength(lines.slice(i, end).join('\n')) / 1024;
      if (size >= 1 || lvl === 2) console.log(`  ${lvl === 2 ? '' : '  '}${title.slice(0, 70).padEnd(lvl === 2 ? 72 : 70)} ${size.toFixed(0).padStart(5)} KB ${'█'.repeat(Math.min(40, Math.round(size / 4)))}`);
    });
  }
  console.log(`\nTotal ${total.toFixed(0)} KB across ${files.length} file(s). Rule of thumb: one module per surface or area (its §4 entities, §5 operations, §7 errors, §14 screens together), SPEC.md as the index; keep every file under ${SPEC_SIZE_WARN_KB} KB so an agent reads it whole.`);
  return 0;
}

// ========== cites: which cases derive from a section, rule, operation or decision ==========

/**
 * The index from the spec set to the oracle: with a query, the graded cases that cite it (the ones to predict
 * and run again when it changes); without one, every cited target with its number of cases.
 */
function cmdCites(p, args) {
  const cases = L.loadCases(p).cases.filter(c => !c.probe);
  if (!cases.length) { console.log('No graded cases in specs/fixtures/cases/.'); return 0; }
  const targetsOf = c => (c.derivedFrom || []).flatMap(d => L.citationTargets(d).map(t => ({ ...t, raw: d })));
  const query = args._.slice(1).join(' ').trim();
  if (!query) {
    const count = new Map();
    for (const c of cases) for (const key of new Set(targetsOf(c).filter(t => t.kind !== 'recorded').map(t => (t.kind === 'unknown' ? `? ${t.key}` : t.key)))) count.set(key, (count.get(key) || 0) + 1);
    const rows = [...count].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
    for (const [key, n] of rows) console.log(`${String(n).padStart(4)}  ${key}`);
    console.log(`\n${rows.length} cited target(s) in ${cases.length} graded case(s). "?" marks a form no tool can check. Cases behind one target: sdd.cjs cites "<target>"`);
    return 0;
  }
  const wanted = L.citationTargets(query);
  const matches = t => wanted.some(w => {
    if (w.kind === 'unknown') return String(t.raw).toLowerCase().includes(query.toLowerCase());
    if (w.kind !== t.kind) return false;
    if (w.kind === 'section') return w.file === t.file && (t.n === w.n || t.n.startsWith(`${w.n}.`)); // a section includes its subsections
    if (w.kind === 'contract') return w.contract === t.contract && w.name === t.name && (!w.status || w.status === t.status);
    return w.key === t.key;
  });
  const hits = cases.filter(c => targetsOf(c).some(matches));
  if (!hits.length) { console.log(`No graded case cites "${query}".`); return 0; }
  console.log(`${hits.length} graded case(s) cite "${query}":`);
  for (const c of hits) console.log(`  ${c.id}  phase ${c.phase}  ${c.title}`);
  console.log(`\nAfter a change to it, predict these again (sdd.cjs export --predictor <dir> --update, diff-expect) and run them:\n  node specs/.sdd/scripts/oracle.cjs run --case ${hits.map(c => c.id).join(',')}`);
  return 0;
}

// ========== phases: the phase plan against the latest oracle run ==========

/** The "## Phase N" sections of the plan, each with the line numbers of its unchecked tasks. */
function phaseSections(lines) {
  const out = [];
  let cur = null;
  lines.forEach((l, i) => {
    const m = /^##\s+Phase\s+(\d+)\b(.*)$/.exec(l.replace(/\r$/, ''));
    if (m) { cur = { n: Number(m[1]), title: m[2].replace(/^[\s:—–-]+/, '').trim(), open: [], done: 0 }; out.push(cur); }
    else if (/^##\s/.test(l)) cur = null; // any other level-2 heading ends the phase
    else if (cur && /^\s*- \[ \]/.test(l)) cur.open.push(i);
    else if (cur && /^\s*- \[x\]/i.test(l)) cur.done++;
  });
  return out;
}

/**
 * Stage 05: what the build already satisfies, per phase. A phase is green when every one of its cases passes
 * in the latest oracle run on "default" (a phase without cases: when the frozen UI specs pass). `--tick`
 * checks the tasks of the green phases, so a task is never checked by hand, and build A (the prototype, which
 * passed most of the oracle before the freeze) is verified instead of rebuilt.
 */
function cmdPhases(p, args) {
  if (!exists(p.phases)) { console.log('✗ no specs/IMPLEMENTATION_PHASES.md (Stage 04 Part B)'); return 1; }
  const tick = !!args.flags.tick;
  const [lg, v] = lockGate(p);
  const lock = lg[0] ? v.lock : null;
  if (tick && !lock) { console.log(`✗ ${lg[1]}\n  --tick records evidence, and only a run against the intact lock is evidence.`); return 1; }
  const rep = latestReport(p, 'run-default', x => x.target === 'default');
  if (!rep) { console.log('✗ no oracle run on target "default": start the build with the graded configuration (`oracle.cjs env`), then run node specs/.sdd/scripts/oracle.cjs run'); return 1; }
  const onLock = !!(lock && rep.lockHash === lock.hash && rep.lockValid);
  if (tick && !onLock) { console.log('✗ the latest oracle run on "default" was not made against the current, intact lock; re-run node specs/.sdd/scripts/oracle.cjs run'); return 1; }

  const cases = L.loadCases(p).cases.filter(c => !c.probe);
  const status = new Map((rep.results || []).map(r => [r.id, r.status]));
  const ui = projectInfo(p, readState(p)).interfaces.includes('browser') ? uiGate(p, lock, null) : null;
  const lines = readText(p.phases).split('\n');
  const some = ids => (ids.length > 5 ? `${ids.slice(0, 5).join(', ')} + ${ids.length - 5} more` : ids.join(', '));
  let ticked = 0;
  const open = [];

  console.log(`Phases against the latest oracle run on "default" (${rep.finishedAt}: ${rep.passed}/${rep.total} passed${rep.filtered ? ', filtered' : ''}):`);
  if (!onLock) console.log('  ⚠ that run was not made against the current, intact lock: it shows progress and is not evidence');
  for (const s of phaseSections(lines)) {
    const ids = cases.filter(c => c.phase === s.n).map(c => c.id);
    const failing = ids.filter(id => status.get(id) === 'fail' || status.get(id) === 'error');
    const notRun = ids.filter(id => !status.has(id));
    const passed = ids.length - failing.length - notRun.length;
    const green = ids.length ? passed === ids.length : !!(ui && ui[0]);
    const evidence = ids.length
      ? `${passed}/${ids.length} case(s) pass${failing.length ? `; failing: ${some(failing)}` : ''}${notRun.length ? `; not in this run: ${some(notRun)}` : ''}`
      : `no oracle cases${ui ? `; ${ui[1]}` : ''}`;
    const total = s.open.length + s.done;
    let tasks = `${s.done}/${total} task(s) checked`;
    if (green && s.open.length && tick) {
      for (const i of s.open) lines[i] = lines[i].replace('- [ ]', '- [x]');
      ticked += s.open.length;
      tasks = `${total}/${total} task(s) checked (${s.open.length} now)`;
    } else if (green && s.open.length) tasks += ' → sdd.cjs phases --tick';
    else if (!green && s.done) tasks += `  ⚠ ${s.done} checked although its cases do not all pass`;
    if (!green) open.push(s.n);
    console.log(`  ${green ? '✓' : '✗'} Phase ${s.n}${s.title ? `: ${s.title}` : ''} — ${evidence} · ${tasks}`);
  }
  if (ticked) fs.writeFileSync(p.phases, lines.join('\n'));
  const proof = isProof(readState(p));
  console.log(open.length
    ? `\nNot green: phase ${open.join(', ')} → the Stage 05 loop (${proof ? 'inventory, build, oracle: a proof build has no Red Team pass' : 'inventory, build, oracle, Red Team'}). A green phase needs no rebuild.`
    : proof
      ? `\nEvery phase is green. A proof build owes nothing more than its Decision Inventory with the start command (${PROOF_INVENTORY}): \`sdd.cjs status\` lists the gates of Stage 05.`
      : '\nEvery phase is green: nothing to rebuild. The slice inventory, the Red Team pass and the reconciliation are still owed (Stage 05).');
  if (tick) console.log(ticked ? `Checked ${ticked} task(s) in specs/IMPLEMENTATION_PHASES.md.` : 'Nothing to check.');
  return 0;
}

// Older pipelines numbered the stages differently; the state keeps its meaning, not its number (03p = the accepted prototype = Stage 02 complete).
const LEGACY_STATES = {
  '03p_prototype': ['02', 'the accepted prototype (03p in the older pipeline) is Stage 02 complete; hardening (03) is next'],
  '02_adversarial_swarm_analysis': ['01', 'contracts were written before a prototype ran (older pipeline): the brief is done, the prototype (02) is next; Stage 03 re-hardens against it'],
  '03_interactive_wireframing': ['01', 'wireframes were approved before a prototype ran (older pipeline): the prototype (02) is next and supersedes them; Stage 03 captures wireframes from it'],
};
// v3.1 to v3.3 ran 03p before 03: there the wireframes were captured from a prototype the user had already accepted.
const LEGACY_PROTOTYPE = '03p_prototype';
const LEGACY_WIREFRAMES = '03_interactive_wireframing';
const WIREFRAMES_FROM_PROTOTYPE = ['02', 'wireframes were captured from the accepted prototype (03p, then 03, in the older pipeline): the acceptance stands, so Stage 02 is complete; hardening (03) is next and finds them in specs/wireframes/'];
const LEGACY_LOGS = [['specs/logs/03p-prototype.md', PROTOTYPE_FILE], ['specs/logs/02-swarm.md', SWARM_FILE], ['specs/logs/02-rulings.md', RULINGS_FILE], ['specs/logs/03p-decisions.md', DECISIONS_FILE]];
const ENTRY_FILES = ['CLAUDE.md', 'AGENTS.md', '.cursorrules'];
// What the entry files said in the pipelines that kept no copy of them (before v3.0 there is no _config/entrypoint.md):
// sha256 of the text with LF line ends, as L.hashFile gives it. A file that still says one of these was never changed
// by its project. From v3.0 on, an entry file is compared with the entrypoint.md of the pipeline being replaced.
const EARLIER_ENTRY_TEXTS = new Set([
  'dd4956917b5e8a2edc8046b41e7787126fe75a2beabc130820fa52c80e31a713', // 2026.05.27
  'fe2fd4098dba3113dffd55a75a7b4a6ce9b60ecc2329a2206d7018efa83510af', // 2026.05.28
  '34e78dbd3eb1aacf8b338fab206926af70bc84989d49cdfee9ee0fd02cfe1d88', // 2026.09.28-v2
]);
// Where a project starts again when its pipeline kept no tools and no lock (`upgrade --restart`).
const RESTART_ROUTES = {
  '01b': 'the project has working code: Stage 01b adopts it (the running system is the prototype; what the earlier pipeline wrote is evidence of intent, never the spec)',
  '01': 'the project has no working code: Stage 01 takes the earlier spec as the brief, and the prototype (02) comes next',
};
const STEP_ZERO = 'Project Initialization';
// Said in the log of a project that starts again. A freeze locks these folders whole: a file left there is read as this pipeline's own, or by nothing (unreadFiles).
const LEFT_IN_FROZEN_FOLDERS = '- A freeze locks `specs/contracts/`, `specs/fixtures/` and `specs/wireframes/` whole. A file the earlier pipeline left there under a name this pipeline reads (`openapi.yaml`, a file of `fixtures/cases/`, a wireframe of a project with screens) is read as this pipeline\'s own: Stages 03 and 04 replace it by what they write. Any other one is read by nothing, and `sdd.cjs check` names it from the first stage on (`check --spec`) until it is declared or taken out of those folders. Before the freeze of Stage 04, every file listed above for those folders has been replaced or is gone.';

function templateVersion(dir) {
  const m = readText(path.join(dir, 'WORKSPACE_ROUTING.md')).match(/<!--\s*version:\s*(.+?)\s*-->/);
  return m ? m[1] : 'unknown';
}

/** The entries of a pipeline's upgrade notes (`## <id>: <title>` sections of _config/upgrade-notes.md), newest first; none in a pipeline that predates the file. */
function upgradeNotes(sddDir) {
  const text = readText(path.join(sddDir, '_config/upgrade-notes.md')).replace(/\r\n/g, '\n');
  return text.split(/^## /m).slice(1).flatMap(section => {
    const [head, ...rest] = section.split('\n');
    const m = head.match(/^([a-z0-9][a-z0-9-]*):\s*(.+)$/);
    return m ? [{ id: m[1], title: m[2].trim(), body: rest.join('\n').trim() }] : [];
  });
}

/**
 * Replace specs/.sdd with the template's copy: state file kept (older stage names mapped), legacy logs renamed, entry
 * files regenerated, upgrade log written. The project's own files are read here, never the running tool's copy: the
 * template's script upgrades a project with --root, and then p.config and p.entrypoint are the new pipeline's.
 */
function cmdUpgrade(p, args) {
  const from = typeof args.flags.from === 'string' ? path.resolve(args.flags.from) : null;
  if (!from) fail('upgrade requires --from <template-root> (the folder holding specs/.sdd of the new template)');
  const srcSdd = exists(path.join(from, 'specs/.sdd/WORKSPACE_ROUTING.md')) ? path.join(from, 'specs/.sdd') : (exists(path.join(from, 'WORKSPACE_ROUTING.md')) ? from : null);
  if (!srcSdd) fail(`${from}: no specs/.sdd/WORKSPACE_ROUTING.md (point --from at the template's root)`);
  const dstSdd = path.join(p.root, 'specs/.sdd');
  const hadPipeline = exists(dstSdd);
  const oldVersion = hadPipeline ? templateVersion(dstSdd) : 'none';
  const newVersion = templateVersion(srcSdd);
  const state = exists(p.state) ? readText(p.state) : null;
  // The state as the pipeline being replaced left it; null where there is none or it cannot be read (then it is left as it is).
  let was = null;
  try { const s = state === null ? null : JSON.parse(state); if (L.isPlainObject(s)) was = s; } catch { /* unreadable state */ }
  const wasAt = was ? `${was.stepName || '—'} (lastCompletedStep=${was.lastCompletedStep})` : 'no state file';

  // A pipeline from before v3.0 kept no tools: no check, no oracle, no lock. Its stages up to 03 still say something
  // here (LEGACY_STATES). From 04 on a state stands on a lock, and a lock on contracts and an oracle that such a
  // project never had: no gate can pass from there. The project starts again, and whoever runs the upgrade says where,
  // because the tool cannot see whether there is working code.
  const noTools = hadPipeline && !exists(path.join(dstSdd, 'scripts/sdd.cjs'));
  const restart = args.flags.restart === undefined ? null : args.flags.restart;
  const routes = Object.entries(RESTART_ROUTES).map(([s, why]) => `  --restart ${s.padEnd(3)}  ${why}`).join('\n');
  if (restart !== null) {
    if (!RESTART_ROUTES[restart]) fail(`upgrade --restart says where the project starts again:\n${routes}`);
    if (!noTools) fail(`upgrade --restart is for a project whose pipeline kept no tools (before v3.0). ${hadPipeline ? `This one (${oldVersion}) has them: its state carries over, and so does a lock` : `${p.root} has no specs/.sdd: there is nothing to start again`}. Run the upgrade without --restart.`);
  } else if (noTools && was && was.lastCompletedStep >= 4 && !exists(p.lock)) {
    fail(`upgrade: nothing was changed. The pipeline of this project (${oldVersion}) kept no tools and no lock, and its state says ${wasAt}. In this pipeline a state from Stage 04 on stands on a lock, and a lock on contracts and an oracle that this project does not have: no gate could pass from there. The project starts again, with what it has kept as evidence. Say where:\n${routes}\nCommit first: specs/.sdd/ is replaced, and that stage writes specs/SPEC.md again in this pipeline's form.`);
  }

  // What an entry file says when its project never changed it: the entrypoint.md of the pipeline being replaced, read
  // before it goes.
  const entryFile = path.join(dstSdd, '_config/entrypoint.md');
  const oldEntry = exists(entryFile) ? L.hashFile(entryFile) : null;
  // Was a prototype accepted before the wireframes? A 03p row in the transition log says that stage completed; where
  // no log was kept, the stage folder of the pipeline being replaced says its order had one (03 could not run before 03p).
  const rows = readTransitions(p);
  const prototypeFirst = rows.some(t => t.completed === LEGACY_PROTOTYPE) || (!rows.length && exists(path.join(dstSdd, LEGACY_PROTOTYPE)));
  const oldNotes = new Set(upgradeNotes(dstSdd).map(n => n.id));
  // L.rel: forward slashes on every OS, so the upgrade log reads the same on Windows and POSIX.
  const oldFiles = hadPipeline ? Object.fromEntries(L.listFiles(dstSdd).map(f => [L.rel(dstSdd, f), L.hashFile(f)])) : {};
  // replace the pipeline files
  if (hadPipeline) fs.rmSync(dstSdd, { recursive: true, force: true });
  fs.cpSync(srcSdd, dstSdd, { recursive: true, filter: s => !/sdd-state\.json$|__pycache__|\.DS_Store$/.test(s) });
  fs.mkdirSync(path.dirname(p.state), { recursive: true });
  if (state !== null) fs.writeFileSync(p.state, state);
  // The two times the tool rewrites the state outside a transition: a legacy stage name → today's numbering, and a
  // project that starts again (--restart).
  let mapped = null;
  let restarted = null;
  if (restart !== null) {
    // -1 is "adoption is next" (what Stage 00 --resume 01b leaves); 0 is the start of a new project. The stage begins
    // now: a file written under the earlier pipeline is not a file of this stage.
    const last = restart === '01b' ? -1 : 0;
    const base = was || L.readJson(path.join(dstSdd, '_config/sdd-state.json.template'));
    restarted = `${wasAt} → ${STEP_ZERO} (${last}), next ${L.STAGES[restart].name}: ${RESTART_ROUTES[restart]}`;
    L.writeJson(p.state, { ...base, lastCompletedStep: last, stepName: STEP_ZERO, timestamp: new Date().toISOString(), notes: `upgrade ${newVersion}: started again at ${L.STAGES[restart].name}; was ${wasAt} under ${oldVersion}, a pipeline that kept no tools and no lock` });
  } else if (was) {
    const m = was.stepName === LEGACY_WIREFRAMES && prototypeFirst ? WIREFRAMES_FROM_PROTOTYPE : LEGACY_STATES[was.stepName];
    if (m) {
      const [target, why] = m;
      mapped = `${wasAt} → ${L.STAGES[target].name} (${L.STAGES[target].num}): ${why}`;
      L.writeJson(p.state, { ...was, lastCompletedStep: L.STAGES[target].num, stepName: L.STAGES[target].name, notes: `${was.notes ? was.notes + '; ' : ''}upgrade ${newVersion}: mapped legacy stage ${was.stepName} → ${L.STAGES[target].name}` });
    }
  }
  const newFiles = Object.fromEntries(L.listFiles(dstSdd).map(f => [L.rel(dstSdd, f), L.hashFile(f)]));
  const added = Object.keys(newFiles).filter(f => !(f in oldFiles));
  const removed = Object.keys(oldFiles).filter(f => !(f in newFiles) && !/sdd-state\.json$/.test(f));
  const changed = Object.keys(newFiles).filter(f => f in oldFiles && oldFiles[f] !== newFiles[f]);
  // legacy log names
  const renamed = [];
  for (const [oldRel, newRel] of LEGACY_LOGS) {
    const o = path.join(p.root, oldRel), n = path.join(p.root, newRel);
    if (exists(o) && !exists(n)) { fs.renameSync(o, n); renamed.push(`${oldRel} → ${newRel}`); }
  }
  // Entry files: one that is missing, or still says what a pipeline wrote (the one being replaced, this one, or a
  // pipeline from before v3.0), is regenerated. One that says anything else was changed by the project and is left
  // alone. Compared by L.hashFile, which reads CRLF and LF as one text: a checkout may have either.
  const entries = [];
  if (!exists(entryFile)) entries.push(`${ENTRY_FILES.join(', ')}: left as they are (the template has no specs/.sdd/_config/entrypoint.md)`);
  else {
    const newEntry = fs.readFileSync(entryFile);
    const newEntryHash = L.hashFile(entryFile);
    for (const f of ENTRY_FILES) {
      const fp = path.join(p.root, f);
      const said = exists(fp) ? L.hashFile(fp) : null;
      if (said === null || said === oldEntry || said === newEntryHash || EARLIER_ENTRY_TEXTS.has(said)) { fs.writeFileSync(fp, newEntry); entries.push(`${f}: regenerated`); }
      else entries.push(`${f}: left as is (customized; put the new entry point in by hand, in place of the earlier pipeline's rules — specs/.sdd/_config/entrypoint.md)`);
    }
  }
  // A second build is the user's request (manifest.equivalenceTarget 2). Pipelines up to the first v3.5 wrote 2 as
  // their default, so a manifest that says 2 and cites no decision may ask for a build that nobody asked for. The tool
  // cannot tell which: it says so, and the user decides.
  let secondBuild = null;
  try {
    const m = exists(p.manifest) ? L.readJson(p.manifest) : null;
    if (L.isPlainObject(m) && m.equivalenceTarget === 2 && !m.equivalenceTargetDecision) secondBuild = { release: m.equivalenceCadence === 'release' };
  } catch { /* a manifest that cannot be read is for `check` to report */ }
  // upgrade log
  const tag = newVersion.replace(/[^0-9A-Za-z.-]+/g, '-');
  let logFile = path.join(p.logs, `upgrade-${tag}.md`);
  fs.mkdirSync(p.logs, { recursive: true });
  for (let n = 2; exists(logFile); n++) logFile = path.join(p.logs, `upgrade-${tag}-${n}.md`); // an earlier, filled-in log is never overwritten
  // The pipeline is one entry of the lock: after an upgrade the lock differs by that pin alone (unless spec files moved too).
  const lockV = exists(p.lock) ? L.verifyLock(p.root) : null;
  const lockNote = !lockV
    ? 'No lock exists yet; the first freeze (end of Stage 04) pins this pipeline version.'
    : lockV.valid
      ? `The lock v${lockV.lock.lockVersion} still matches (same pipeline files).`
      : `The lock v${lockV.lock.lockVersion} now differs ${specFileCounts(lockV) ? `by the pipeline pin (${L.pipelineLine(lockV)}) and by spec files (${specFileCounts(lockV)})` : `only by the pipeline pin: ${L.pipelineLine(lockV)}`}. Re-freeze with the user's approval: \`sdd.cjs preview\` (its page says what differs from the lock), then \`sdd.cjs freeze --reason "upgrade: ${newVersion}" --approved-by "<user>"\` (every gate from Stage 04 on refuses until then).`;
  // What the new pipeline asks that the old one did not: the entries of upgrade-notes.md the old pipeline lacked. A
  // project that starts again has no work that passed under an older pipeline: every stage is done by this one's contract.
  const asks = restart !== null ? [] : upgradeNotes(dstSdd).filter(n => !oldNotes.has(n.id));
  // For a project that starts again: what the earlier pipeline left in specs/, and what each stage contract says of it.
  // The three folders are the ones a freeze locks whole: their files are named, so that each is seen to before Stage 04.
  const NAMED = 30;
  const left = restart === null ? [] : [['specs/SPEC.md'], ['specs/DESIGN.md'], ['specs/CODING_STANDARDS.md'], ['specs/DECISION_LOG.md'], ['specs/GAPS.md'], ['specs/IMPLEMENTATION_PHASES.md'], ['specs/contracts', true], ['specs/fixtures', true], ['specs/wireframes', true]]
    .flatMap(([rel, dir]) => {
      const at = path.join(p.root, rel);
      if (!exists(at)) return [];
      if (!dir) return [`- \`${rel}\``];
      const files = L.listFiles(at).map(x => L.rel(at, x)).sort();
      return [`- \`${rel}/\`, ${files.length} file(s)${files.length ? `: ${files.slice(0, NAMED).map(x => `\`${x}\``).join(', ')}${files.length > NAMED ? `, and ${files.length - NAMED} more` : ''}` : ''}`];
    });
  const other = restart === '01b' ? '01' : '01b';
  const restartSection = restart === null ? '' : `## The project starts again at ${L.STAGES[restart].name}

The pipeline this project ran on (\`${oldVersion}\`) kept no tools and no lock. Nothing it wrote is frozen, and its state, ${wasAt}, says nothing that this pipeline can check: the state now says the pipeline starts here.

What the earlier pipeline left in \`specs/\` (as found by this upgrade):
${left.length ? left.join('\n') : '- nothing'}

${restart === '01b'
    ? `The project has working code, so it is adopted (\`specs/.sdd/01b_adoption/CONTEXT.md\`): the running system is the prototype, and Stage 02 is a walkthrough of it.
- What the earlier pipeline wrote is evidence of intent, never the spec. The code describes today; the earlier text describes what someone meant. Where they agree, the text supplies the rationale and the \`DECISION_LOG.md\` entry. Where they disagree, the code's behavior goes into the draft and the disagreement is a \`specs/GAPS.md\` row for the user at the walkthrough.
- \`specs/SPEC.md\` is written again in Stage 01b, in this pipeline's sections, as the draft of what the code does today. Commit the earlier text first, so that it stays readable beside the draft.
- An earlier decision log and gap register carry over with their ids.
- Earlier contracts, cases and wireframes are inputs to Stages 03 and 04, never frozen as they are.
${LEFT_IN_FROZEN_FOLDERS}`
    : `The project has no working code, so the earlier spec is the brief, not the spec (\`specs/.sdd/01_brainstorming/CONTEXT.md\`, Process step 1): read it, carry its decisions into \`DECISION_LOG.md\` (cite the document), write the draft sections from it, and ask only the core-flow questions it leaves open.
- Its earlier hardening is not trusted: it was done against prose. Stage 03 hardens again against the running prototype.
- \`specs/SPEC.md\` is written again in Stage 01, in this pipeline's sections. Commit the earlier text first, so that it stays readable beside the draft.
- Contracts, oracle cases and wireframes it brings along are inputs to Stages 03 and 04, never frozen artifacts.
${LEFT_IN_FROZEN_FOLDERS}`}

If that is not how the project stands (${restart === '01b' ? 'there is no working code after all' : 'there is working code after all'}), \`sdd.cjs transition --completed ${other}\` is in order from this state as well: ${RESTART_ROUTES[other]}.
`;
  const secondBuildSection = !secondBuild ? '' : `## The second build: the user's decision

\`specs/contracts/manifest.json\` says \`"equivalenceTarget": 2\` and cites no decision for it. Pipelines up to the first v3.5 wrote 2 as their default. In this pipeline the default is one build, and a second one (build B: made from the frozen set alone, compared, never shipped) is made when the user asks for it. As the manifest stands, Stage 07 asks this project for build B and a diff with zero divergences ${secondBuild.release ? 'before a release (`equivalenceCadence: "release"`; a slice before that certifies L1 with "L2 pending")' : 'on every slice'}.

Ask the user which it is, and never choose for them (\`specs/.sdd/07_verification_before_completion/CONTEXT.md\`, L2):
- **One build:** remove \`equivalenceTarget\` from the manifest (or set it to 1), cite in \`equivalenceTargetDecision\` the \`DECnnn\` that records the user's decision, and bring the "Equivalence target" line of \`specs/SPEC.md\` §0 in line. ${!lockV ? 'Nothing is frozen yet: it is an edit of the manifest.' : lockV.valid ? 'The manifest is frozen: the change ends in a re-freeze that the user approves (`sdd.cjs preview`, then `sdd.cjs freeze`).' : 'The manifest is frozen: the change goes into the re-freeze this upgrade needs anyway, and the page of `sdd.cjs preview` shows it beside the pipeline line.'}
- **Keep the second build:** record the user's request as a \`DECnnn\` in \`specs/DECISION_LOG.md\` and cite it in \`manifest.equivalenceTargetDecision\`${!lockV ? '' : lockV.valid ? ' (a re-freeze as well: the manifest changes)' : ' (the same re-freeze)'}. A later upgrade then says nothing about it.
`;
  const cp = require('child_process');
  const run = cmd => { const r = cp.spawnSync(process.execPath, [__filename, cmd, '--root', p.root], { encoding: 'utf8' }); return (r.stdout + r.stderr).trim(); };
  const body = `# Upgrade to pipeline ${newVersion} (${new Date().toISOString().slice(0, 10)})

Resume with: "Read ${L.rel(p.root, logFile)}, run \`node specs/.sdd/scripts/sdd.cjs status\` and \`readiness\`, continue from Next actions."

## What changed in this workspace
- \`specs/.sdd/\` → template \`${newVersion}\` (was \`${oldVersion}\`): ${added.length} file(s) added, ${changed.length} changed, ${removed.length} removed. State file ${mapped ? `mapped: ${mapped}` : restarted ? `started again: ${restarted}` : `untouched${state === null ? ' (none existed)' : ''}`}.
- Logs renamed: ${renamed.length ? renamed.join('; ') : 'none needed'}.
- Entry files: ${entries.join('; ')}.
- Written by \`sdd.cjs upgrade --from ${from}${restart !== null ? ` --restart ${restart}` : ''}\`. ${lockNote}

### Files added
${added.map(f => `- ${f}`).join('\n') || '- none'}

### Files removed
${removed.map(f => `- ${f}`).join('\n') || '- none'}

${restartSection ? `${restartSection}\n` : ''}${secondBuildSection ? `${secondBuildSection}\n` : ''}## What this pipeline asks that the previous one did not
${asks.length
    ? `_From \`specs/.sdd/_config/upgrade-notes.md\`: ${asks.length} change(s) after which a project that passed can fail, or a stage asks for something new. Each belongs in "Next actions" below, or in a line that says why it does not apply here._\n\n${asks.map(n => `### ${n.title}\n\n${n.body}`).join('\n\n')}`
    : restart !== null
      ? '- nothing to carry over: the project starts again, so every stage is done by this pipeline\'s own contract and no change between two pipelines applies to work already done.'
      : '- nothing: the previous pipeline already had every entry of `specs/.sdd/_config/upgrade-notes.md`.'}

## What the tooling says (right after the upgrade)

\`\`\`
${run('status')}
\`\`\`

\`\`\`
${run('readiness')}
\`\`\`

## Where the project really is
_(agent: one paragraph per slice — what is built, accepted, hardened, frozen; what the gates above mean here)_

## Next actions
_(agent: numbered, each the user's or the agent's; the first is usually "read the new stage contracts the status points to")_

## Standing constraints
No \`transition\` or \`freeze\` without the user's explicit word; never hand-edit \`sdd-state.json\`; frozen files change only through the pipeline's own stages or a user-approved SCR; only the oracle grades.
`;
  fs.writeFileSync(logFile, body);
  console.log(`Upgraded specs/.sdd: ${oldVersion} → ${newVersion} (${added.length} added, ${changed.length} changed, ${removed.length} removed)`);
  if (lockV && !lockV.valid) console.log(`  lock: ${lockNote}`);
  if (mapped) console.log(`  state mapped: ${mapped}`);
  if (restarted) console.log(`  state started again: ${restarted}`);
  renamed.forEach(x => console.log(`  renamed ${x}`));
  entries.forEach(x => console.log(`  ${x}`));
  if (secondBuild) console.log('  second build: specs/contracts/manifest.json says equivalenceTarget 2 and cites no decision. That was the default of older pipelines; in this one it is the user\'s request. Ask the user whether to keep it: the log says how to do either');
  if (asks.length) console.log(`  asks of this project (${asks.length}): ${asks.map(n => n.id).join(', ')} — each is in the log with what to do`);
  console.log(`Wrote ${L.rel(p.root, logFile)} — fill in "Where the project really is" and "Next actions", then show it to the user.`);
  return 0;
}

// ========== dashboard ==========

const DASHBOARD_FILE = 'dashboard.html';
const STAGE_LABELS = { '01': 'Brainstorm', '01b': 'Adopt', '02': 'Prototype', '03': 'Hardening', '04': 'Oracle + freeze', '05': 'Build', '06': 'Visual acceptance', '07': 'Certification' };

/** Everything the dashboard shows, from the same functions status/readiness/agenda/metrics print. Never a score. */
function dashboardData(p) {
  const state = readState(p);
  const info = projectInfo(p, state);
  const last = typeof state.lastCompletedStep === 'number' ? state.lastCompletedStep : 0;
  const next = nextStage(state, info);
  const v = exists(p.lock) ? L.verifyLock(p.root) : null;
  const { r, ctx } = runCheck(p, { contractsOnly: false });
  const { rows, errors: gapErrors } = readGaps(p);
  const transitions = timeline(p);
  const b = budgets(info);
  const q = interviewRows(p);
  const versions = prototypeVersions(p);
  const rounds = swarmRounds(p);
  const adopted = state.stepName === STAGES_01B || transitions.some(t => t.completed === STAGES_01B);
  const proof = isProof(state);
  // What each stage of this iteration took (a stage completed twice, after a Stage 00, counts both times), and the stage in progress.
  const thisIteration = transitions.length ? transitions.filter(t => t.iteration === transitions[transitions.length - 1].iteration) : [];
  const tookOf = name => { const ms = thisIteration.filter(t => t.completed === name && t.elapsedMs !== null).map(t => t.elapsedMs); return ms.length ? ms.reduce((a, x) => a + x, 0) : null; };
  const now = inProgress(p, transitions, next, state);
  const stages = ['01', '02', '03', '04', '05', ...(proof ? [] : [...(info.ui ? ['06'] : []), '07'])].map(s => {
    const id = s === '01' && adopted ? '01b' : s;
    const done = s === '05' && !info.ui ? last >= 6 : last >= L.STAGES[s].num;
    return { id, name: L.STAGES[id].name, label: STAGE_LABELS[id], done, next: next === s, tookMs: done ? tookOf(L.STAGES[id].name) : null, soFarMs: next === s && now ? now.elapsedMs : null };
  });
  const open = (rows || []).filter(g => g.status === 'open');
  const by = k => open.filter(g => g.kind === k).length;
  const agenda = agendaData(p);
  const pendingTags = pendingTagCount(p);
  const drift = decisionDrift(p);
  const run = latestReport(p, 'run-', () => true);
  const diff = latestReport(p, 'diff-', () => true);
  const twice = latestReport(p, 'repeat-', () => true);
  const ed = latestReport(p, 'expectdiff-', () => true);
  const sp = specPath(info, next === '01b');
  const idx = next ? sp.findIndex(([s]) => s === next) : -1;
  let slice = null;
  if (ctx.manifest) {
    const rolling = ctx.manifest.prototypeCadence === 'rolling';
    const so = rolling ? sliceLedger(p, ctx) : sliceOutcomes(p, ctx);
    // Under a rolling cadence `slices` lists every prototype accepted since the last lock with the outcomes it introduced (the cap reads per entry).
    slice = { declared: so.slice, total: so.total, cap: ctx.manifest.sliceCap || DEFAULT_SLICE_CAP, operations: ctx.ops.length + ctx.commands.length, cadence: rolling ? 'rolling' : 'slice', slices: rolling ? so.slices : null };
  }
  const m = info.manifest || {};
  return {
    generatedAt: new Date().toISOString(),
    tool: L.TOOL_VERSION,
    pipeline: templateVersion(p.sdd),
    project: { title: (readText(p.spec).match(/^#\s+(.+?)\s*$/m) || [])[1] || path.basename(p.root), root: p.root, type: info.projectType || 'unset', ui: info.ui, interfaces: info.interfaces || [] },
    state: { lastCompletedStep: last, stepName: state.stepName || '', notes: state.notes || '', timestamp: state.timestamp || null, stage00: state.stepName === STAGES_00, proof },
    settings: {
      prototypeCadence: m.prototypeCadence || (info.manifest ? 'slice (default)' : 'not declared yet (the user chooses at each acceptance; Stage 03 writes it into manifest.json)'),
      equivalenceCadence: (m.equivalenceTarget === 2 ? (m.equivalenceCadence || 'iteration (default: every slice)') : 'n/a (target L1)'),
      equivalenceTarget: m.equivalenceTarget ? `L${m.equivalenceTarget}${m.equivalenceTarget === 2 ? ' (second build)' : ' (one build)'}` : 'L1 (default: one build)',
      sliceCap: m.sliceCap || DEFAULT_SLICE_CAP,
      budgets: b,
    },
    stages,
    next: next ? { id: next, name: L.STAGES[next].name, label: STAGE_LABELS[next], rollingHint: next === '03' && (m.prototypeCadence === 'rolling' || !info.manifest) } : null,
    path: idx >= 0 ? { stages: sp.slice(idx).map(([s, what]) => ({ id: s, what })), yours: sp[idx][2], after: `05 build (agent only) → ${info.ui ? '06 visual acceptance → ' : ''}07 certification report` } : null,
    gates: next ? exitGates(next, p, state, info).map(([ok, label]) => ({ ok, label })) : [],
    specGates: (proof ? [] : ['01', '02', '03', '04']).map(s => { const g = exitGates(s, p, { ...state, timestamp: null }, info, { report: true }); return { id: s, label: STAGE_LABELS[s], passed: g.filter(([ok]) => ok).length, total: g.length, failing: g.filter(([ok]) => !ok).map(([, l]) => l) }; }),
    budgets: { interview: { used: q ? q.length : 0, budget: b.interviewQuestions }, prototype: { used: versions ? versions.length : 0, budget: b.prototypeVersions }, redTeam: { used: rounds, budget: b.swarmRounds } },
    gaps: rows === null ? null : { open: open.length, policy: by('policy'), technical: by('technical'), builder: by('builder'), ui: by('ui'), oracle: by('oracle'), closed: rows.filter(g => g.status === 'resolved' || g.status === 'confirmed').length, deferred: rows.filter(g => g.status === 'deferred').length, malformed: gapErrors.length, questions: agenda.gaps.map(g => ({ id: g.id, question: g.gap || '', provisional: g['draft assumption'] || '' })) },
    pending: { tags: pendingTags, byRole: [...agenda.byRole.entries()].sort().map(([role, items]) => ({ role, items })) },
    // What somebody answered in writing (specs/logs/agenda.md), counted as `agenda --answers` reads it; null where that file holds no answer.
    answers: (on => (!on ? null : on.error ? { file: AGENDA_FILE, error: on.error } : { file: AGENDA_FILE, toRecord: answersToRecord(on.blocks).length, toTakeBack: answersToTakeBack(on.blocks).length, recorded: on.blocks.filter(b => b.state === 'recorded').length, apart: on.blocks.filter(b => b.state === 'apart').length, outside: on.outside }))(answersOnFile(p)),
    decisions: { count: Object.keys(decisionRows(p)).length, drift: drift && (drift.changed.length || drift.removed.length) ? { since: drift.ts, changed: drift.changed, removed: drift.removed } : null },
    check: { errors: r.errors.length, warnings: r.warnings.length, firstErrors: r.errors.slice(0, 8), coverage: r.notes.find(n => n.startsWith('coverage:')) || null },
    oracle: { run: run ? { passed: run.passed, total: run.total, target: run.target, at: run.finishedAt, stale: !(v && run.lockHash === v.lock.hash), filtered: !!run.filtered } : null, diff: diff ? { a: diff.a, b: diff.b, divergent: diff.divergentCases, at: diff.finishedAt } : null, repeat: twice ? { target: twice.target, twin: twice.twin || null, cases: twice.totalCases, divergent: twice.divergentCases + twice.errored, changed: twice.baseline ? twice.baseline.divergentCases : null, at: twice.finishedAt, filtered: !!twice.filtered } : null, expectDiff: ed ? { label: ed.label, compared: ed.totalCases, divergent: ed.divergentCases, at: ed.finishedAt } : null },
    lock: v ? { version: v.lock.lockVersion, hash: v.lock.hash, intact: v.valid, modified: v.modified, added: v.added, removed: v.removed, pipeline: { version: v.pipeline.legacy ? null : v.lock.pipeline.version, changed: v.pipeline.changed, from: v.pipeline.from, to: v.pipeline.to, line: L.pipelineLine(v) }, frozenAt: v.lock.frozenAt || v.lock.createdAt || null } : null,
    slice,
    approvals: { rows: approvalRows(p), agents: AP.agents(p.root) },
    // What one build leaves open (sdd.cjs proof-facts), once there is a frozen set to say it of; never in a proof build.
    leftOpen: !proof && exists(p.lock) ? (() => { try { return proofFacts(p).rows; } catch { return null; } })() : null,
    versions: versions || [],
    // The stage in progress: wall-clock since it began (the last transition; a proof build: its export; null: no start is recorded)
    // and what the oracle wrote a report for since.
    time: now ? { stage: now.stage, elapsedMs: now.elapsedMs, since: now.since, oracle: now.oracle } : null,
    transitions: transitions.map(t => ({ ts: t.ts, completed: t.completed, resume: t.resume || null, approvedBy: t.approvedBy || null, release: !!t.release, note: t.note || '', iteration: t.iteration, elapsedMs: t.elapsedMs, oracle: t.oracle, metrics: t.metrics || {} })),
  };
}

function renderDashboard(d) {
  const { esc, md, when, n, details, pill, fold, table, tile } = PG;
  // Slice sizes: one count for the default cadence; under rolling, one per prototype accepted since the last lock.
  const sliceText = sl => {
    if (sl.declared === null) return 'this slice: unknown new (lock predates outcome recording)';
    if (sl.cadence !== 'rolling') return `this slice: ${n(sl.declared)} new`;
    if (!sl.slices || !sl.slices.length) return `${n(sl.declared)} new, counted as one slice (no accepted prototype recorded its outcomes since the last lock)`;
    return `per accepted slice since the last lock: ${sl.slices.map(x => `#${x.n} ${n(x.size)}${x.hardening ? ` (+${n(x.hardening)} in hardening)` : ''}`).join(' · ')} new`;
  };
  const gate = g => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="mark">${g.ok ? '✓' : '✗'}</span><div>${fold(g.label)}</div></li>`;
  const meter = (used, limit, kind) => `<div class="track" role="img" aria-label="${used} of ${limit}"><div class="fill ${kind || ''}" style="width:${Math.min(100, Math.round((used / Math.max(1, limit)) * 100))}%"></div></div>`;
  const budget = (label, used, limit) => `<div class="budget"><div class="row"><span>${esc(label)}</span><span class="num">${used}<span class="muted">/${limit}</span>${used > limit ? ` ${pill('warn', 'over budget')}` : ''}</span></div>${meter(used, limit, used > limit ? 'warn' : '')}</div>`;

  const s = d.settings;
  const failing = d.gates.filter(g => !g.ok).length;
  const stageTime = st => (st.done && st.tookMs != null ? `<div class="tm">${esc(span(st.tookMs))}</div>` : st.next && st.soFarMs != null ? `<div class="tm">${esc(span(st.soFarMs))} so far</div>` : '');
  const strip = d.stages.map(st => `<div class="stage ${st.done ? 'done' : st.next ? 'next' : 'todo'}"><div class="num">${esc(st.id)}</div><div class="lbl">${esc(st.label)}</div><div class="st">${st.done ? 'done' : st.next ? 'next' : 'later'}</div>${stageTime(st)}</div>`).join('<div class="arrow">→</div>');
  const ran = d.time ? oracleLine(d.time.oracle) : '';
  const timeLine = d.time && (d.time.elapsedMs !== null || ran) ? `<div class="meta">Stage ${esc(d.time.stage)} in progress${sinceWhen(d.time) ? `: ${esc(sinceWhen(d.time))}` : ''}${ran ? ` · the oracle so far: ${esc(ran)}` : ''}</div>` : '';
  const now = d.next
    ? `<div class="callout"><div><b>Next stage: ${esc(d.next.id)} ${esc(d.next.label)}</b> <span class="muted">· specs/.sdd/${esc(d.next.name)}/CONTEXT.md</span>${d.next.rollingHint ? `<div class="small muted">or another slice's brief first (<code>transition --completed 01</code>): the cadence is the user's call</div>` : ''}</div>${d.path ? `<div><b>Next action (yours):</b> ${md(d.path.yours)}</div>` : ''}</div>`
    : d.state.proof
      ? '<div class="callout"><b>Proof build complete.</b> Nothing else runs in this workspace: the main one compares this build with its own (<code>oracle.cjs diff --b-root</code>). <code>sdd.cjs status</code> here lists what it hands over: its start command and the gaps it raised.</div>'
      : '<div class="callout">Pipeline complete. Next change: Class 0 (non-observable) → 05; Class 1 (observable) → 01; Class 2 (defect) → 00.</div>';
  const pathList = d.path ? `<ol class="path">${d.path.stages.map(p => `<li><b>${esc(p.id)}</b> ${esc(p.what)}</li>`).join('')}</ol><p class="note" style="margin-top:2px">then ${esc(d.path.after)}</p>` : '';

  const tiles = [
    d.next ? tile(`Gates for ${d.next.id}`, `${d.gates.length - failing}<span class="muted">/${d.gates.length}</span>`, failing ? pill('bad', `${failing} failing`) : pill('ok', 'all pass'), failing ? 'bad' : 'ok') : tile('Gates', '—', pill('ok', d.state.proof ? 'proof build complete' : 'pipeline complete'), 'ok'),
    d.gaps ? tile('Open gaps', `${d.gaps.open}`, d.gaps.policy ? pill('warn', `${d.gaps.policy} need you`) : pill('ok', 'none need you'), d.gaps.policy ? 'warn' : 'ok') : tile('Open gaps', '—', '<span class="muted">no GAPS.md yet</span>'),
    tile('Pending decisions', `${d.pending.tags}`, d.pending.byRole.length ? `<span class="muted">${esc(d.pending.byRole.map(r => `${r.items.length} ${r.role}`).join(', '))}</span>` : '<span class="muted">no [PENDING-ROLE] tags</span>', d.pending.tags ? 'warn' : 'ok'),
    d.oracle.run ? tile('Oracle', `${n(d.oracle.run.passed)}<span class="muted">/${n(d.oracle.run.total)}</span>`, d.oracle.run.stale ? pill('warn', 'stale lock') : pill(d.oracle.run.passed === d.oracle.run.total ? 'ok' : 'bad', d.oracle.run.passed === d.oracle.run.total ? 'green' : `${d.oracle.run.total - d.oracle.run.passed} failing`), d.oracle.run.stale ? 'warn' : d.oracle.run.passed === d.oracle.run.total ? 'ok' : 'bad') : tile('Oracle', '—', '<span class="muted">no run yet</span>'),
    d.lock ? tile('Lock', `v${esc(d.lock.version)}`, d.lock.intact ? pill('ok', 'intact') : pill('bad', lockTileText(d.lock)), d.lock.intact ? 'ok' : 'bad') : tile('Lock', '—', '<span class="muted">not frozen yet</span>'),
    tile('Check', `${d.check.errors}<span class="muted"> err</span>`, d.check.warnings ? pill('warn', `${d.check.warnings} warnings`) : pill('ok', 'no warnings'), d.check.errors ? 'bad' : d.check.warnings ? 'warn' : 'ok'),
  ].join('');

  const specGates = d.specGates.map(g => `<li class="${g.failing.length ? 'bad' : 'ok'}"><span class="mark">${g.failing.length ? '✗' : '✓'}</span><div class="sg"><div class="row"><span>${esc(g.id)} ${esc(g.label)}</span><span class="num">${g.passed}<span class="muted">/${g.total}</span></span></div>${meter(g.passed, g.total, g.failing.length ? 'bad' : 'ok')}${g.failing.length ? details(`${g.failing.length} missing`, `<ul class="gates small">${g.failing.map(f => `<li class="bad"><span class="mark">✗</span><div>${fold(f)}</div></li>`).join('')}</ul>`) : ''}</div></li>`).join('');

  let gapsBlock = '<p class="muted">no specs/GAPS.md yet (Stage 01 opens it)</p>';
  if (d.gaps) {
    const segs = [['Open, need you', d.gaps.policy, 'warn'], ['Open, agent', d.gaps.open - d.gaps.policy, 'accent'], ['Deferred', d.gaps.deferred, 'neutral'], ['Closed', d.gaps.closed, 'ok']];
    const total = segs.reduce((a, x) => a + x[1], 0) || 1;
    gapsBlock = `<div class="stack">${segs.filter(x => x[1]).map(x => `<div class="seg ${x[2]}" style="width:${(x[1] / total) * 100}%" title="${esc(x[0])}: ${x[1]}"></div>`).join('')}</div><div class="legend">${segs.map(x => `<span><i class="sw ${x[2]}"></i>${esc(x[0])} <b>${x[1]}</b></span>`).join('')}${d.gaps.malformed ? `<span class="bad">${d.gaps.malformed} malformed row(s)</span>` : ''}</div>`
      + (d.gaps.questions.length ? `<h3>Your questions (${d.gaps.questions.length}) <span class="muted">— the prototype builds the provisional answer until you decide</span></h3>${table(['Gap', 'Question', 'Provisional answer (what the prototype does)'], d.gaps.questions.map(g => [`<code>${esc(g.id)}</code>`, md(g.question), md(g.provisional)]), { widths: ['9%', '31%', '60%'] })}` : '');
  }
  const answersBlock = d.answers && d.answers.error ? `<p class="note"><code>${esc(d.answers.file)}</code> cannot be read (${esc(d.answers.error)}): whether it holds a written answer is not known.</p>` : d.answers ? `<p class="note">Written answers in <code>${esc(d.answers.file)}</code>: ${d.answers.toRecord} to record, ${d.answers.toTakeBack} to take back to whoever wrote them, ${d.answers.recorded} recorded${d.answers.apart ? `, ${d.answers.apart} closed apart from the file` : ''}${d.answers.outside ? `, ${d.answers.outside} line(s) typed outside any question` : ''} (<code>sdd.cjs agenda --answers</code>)</p>` : '';
  const pendingBlock = d.pending.byRole.map(r => `<h3>Working assumptions pending ${esc(r.role)} (${r.items.length})</h3>${table(['Decision', 'Working assumption'], r.items.map(i => [`<code>${esc(i.id)}</code>`, md(i.title)]), { widths: ['12%', '88%'] })}`).join('');

  const lockRow = !d.lock ? '<span class="muted">none yet — the frozen set is not locked; a defect found now is a gap row in the current stage, not a Stage 00 change</span>'
    : d.lock.intact ? `${pill('ok', `v${d.lock.version} intact`)} <code>${esc(String(d.lock.hash).slice(0, 12))}</code>${d.lock.frozenAt ? ` <span class="muted">frozen ${when(d.lock.frozenAt)}</span>` : ''}`
      : `${pill('bad', `v${d.lock.version} modified`)} ${d.lock.pipeline.changed ? `<b>${esc(d.lock.pipeline.line)}</b>${lockFileCount(d.lock) ? '; ' : ''}` : ''}${lockFileCount(d.lock) ? `spec files: ${d.lock.modified.length} changed, ${d.lock.added.length} added, ${d.lock.removed.length} removed` : ''} — ${d.lock.pipeline.changed && !lockFileCount(d.lock) ? `re-frozen with the user's approval: <code>sdd.cjs preview</code>, then <code>sdd.cjs freeze --reason "upgrade: ${esc(d.lock.pipeline.to)}"</code>` : 're-frozen only with the user\'s approval at the next Stage 04 or through an SCR'}${lockFileCount(d.lock) ? details('files', `<ul class="cols mono">${[...d.lock.modified.map(f => `~ ${f}`), ...d.lock.added.map(f => `+ ${f}`), ...d.lock.removed.map(f => `− ${f}`)].map(f => `<li>${esc(f)}</li>`).join('')}</ul>`) : ''}`;
  const checkRow = `${pill(d.check.errors ? 'bad' : 'ok', `${d.check.errors} error(s)`)} ${pill(d.check.warnings ? 'warn' : 'neutral', `${d.check.warnings} warning(s)`)}${d.check.coverage ? `<div class="small muted">${esc(d.check.coverage)}</div>` : ''}${d.check.firstErrors.length ? details('first errors', `<ul class="gates small">${d.check.firstErrors.map(e => `<li class="bad"><span class="mark">✗</span><div>${md(e)}</div></li>`).join('')}</ul>`) : ''}`;
  const oracleRow = d.oracle.run ? `${pill(d.oracle.run.passed === d.oracle.run.total ? 'ok' : 'bad', `${d.oracle.run.passed}/${d.oracle.run.total} passed`)} on "${esc(d.oracle.run.target)}" at ${when(d.oracle.run.at)}${d.oracle.run.stale ? ` ${pill('warn', 'stale: different lock')}` : ''}${d.oracle.run.filtered ? ' <span class="muted">(filtered)</span>' : ''}` : '<span class="muted">no run yet — Stage 04 derives the cases, Stage 05 runs them</span>';
  const evidence = `<dl class="kv"><dt>Lock</dt><dd>${lockRow}</dd><dt>Check</dt><dd>${checkRow}</dd><dt>Oracle</dt><dd>${oracleRow}</dd>${d.oracle.repeat ? `<dt>Repeat</dt><dd>${n(d.oracle.repeat.cases)} observed twice on "${esc(d.oracle.repeat.target)}"${d.oracle.repeat.twin ? ` and "${esc(d.oracle.repeat.twin)}"` : ''}: ${pill(d.oracle.repeat.divergent ? 'bad' : 'ok', `${d.oracle.repeat.divergent} divergent`)}${d.oracle.repeat.changed === null ? '' : ` ${pill(d.oracle.repeat.changed ? 'bad' : 'ok', `${d.oracle.repeat.changed} changed since certification`)}`} at ${when(d.oracle.repeat.at)}${d.oracle.repeat.filtered ? ' <span class="muted">(filtered)</span>' : ''}</dd>` : ''}${d.oracle.diff ? `<dt>Diff</dt><dd>${esc(d.oracle.diff.a)} vs ${esc(d.oracle.diff.b)}: ${pill(d.oracle.diff.divergent ? 'bad' : 'ok', `${d.oracle.diff.divergent} divergent`)} at ${when(d.oracle.diff.at)}</dd>` : ''}${d.oracle.expectDiff ? `<dt>Diff-expect</dt><dd>"${esc(d.oracle.expectDiff.label)}": ${d.oracle.expectDiff.compared} compared, ${d.oracle.expectDiff.divergent} with gaps at ${when(d.oracle.expectDiff.at)}</dd>` : ''}<dt>Decisions</dt><dd>${d.decisions.count} row(s)${d.pending.tags ? `, ${d.pending.tags} pending tag(s)` : ''}${d.decisions.drift ? ` ${pill('bad', 'append-only violated')} rows rewritten or removed since ${when(d.decisions.drift.since)}: <code>${esc([...d.decisions.drift.changed, ...d.decisions.drift.removed.map(x => '-' + x)].join(', '))}</code>` : ''}</dd></dl>`;

  const vkeys = d.versions.length ? Object.keys(d.versions[0]) : [];
  const vwidths = vkeys.map(k => (k === 'version' ? '8%' : k === 'date' ? '11%' : /changed|what|summary|description/.test(k) ? null : '14%'));
  const flex = vwidths.filter(w => w === null).length;
  const fixed = vwidths.reduce((a, w) => a + (w ? parseInt(w, 10) : 0), 0);
  const versions = table(vkeys, d.versions.map(v => vkeys.map(k => md(v[k]))), { widths: vwidths.map(w => w || `${Math.max(20, Math.floor((100 - fixed) / Math.max(1, flex)))}%`) });

  const mcols = [['interviewQuestions', 'quest'], ['prototypeVersions', 'vers'], ['swarmRounds', 'rounds'], ['gapsOpen', 'open'], ['gapsDeferred', 'defer'], ['rulings', 'rulings'], ['declaredOutcomes', 'outcomes'], ['cases', 'cases'], ['probes', 'probes']];
  const none = '<span class="muted">·</span>';
  const oracleCell = o => (!o ? none : !Object.keys(o).length ? '<span class="muted">none</span>'
    : details(esc(span(oracleTotal(o).ms)), `<div class="small">${oracleParts(o).map(([what, how]) => `<div><span style="white-space:nowrap">${esc(what)}</span> <span class="muted">${esc(how)}</span></div>`).join('')}</div>`));
  const history = table(['When', 'Completed', 'Took', 'Oracle', 'Accepted by', 'Note', ...mcols.map(([, h]) => h)],
    [...d.transitions].reverse().map(t => [when(t.ts), `<code>${esc(t.completed)}</code>${t.resume ? `<div class="small muted">→ ${esc(t.resume)}</div>` : ''}`, t.elapsedMs == null ? none : `<span class="num">${esc(span(t.elapsedMs))}</span>`, oracleCell(t.oracle), esc(t.approvedBy || (t.release ? 'release (L2)' : '')), md(t.note), ...mcols.map(([c]) => (t.metrics[c] === undefined ? none : `<span class="num">${n(t.metrics[c])}</span>`))]),
    { widths: ['7%', '11%', '7%', '10%', '7%', '12%', ...mcols.map(() => '5.1%')], foldAbove: 25 });

  const askable = d.approvals.agents.filter(a => a.shipped);
  const approvals = table(['When', 'Approval', 'By', 'How the command was run'],
    [...d.approvals.rows].reverse().map(r => [when(r.at), esc(r.what), esc(r.by), `${esc(r.how)}${r.page ? `<div class="small muted">shown before it: <code>${esc(r.page)}</code></div>` : ''}`]),
    { widths: ['13%', '37%', '14%', '36%'], foldAbove: 12 })
    + `<p class="note">${askable.map(a => `${esc(a.name)}: ${a.inPlace ? 'set to ask you before it runs one of these two commands' : `not set to ask you first (<code>sdd.cjs approvals --install ${esc(a.id)}</code>)`}`).join(' · ')}${askable.length ? '. ' : ''}What the tool saw when each command ran. A terminal: a person typed it, or an agent whose shell has one. Ask rules in place: that agent's settings in this project held the rules that make it ask you first; the tool sees the settings, not the prompt. Never a gate.</p>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SDD dashboard — ${esc(d.project.title)}</title>
<style>
${PG.CSS}
</style></head><body><div class="wrap">
<header><h1>${esc(d.project.title)}</h1><div class="meta">SDD dashboard · ${esc(d.project.type)}${d.project.ui ? ' · UI' : ''} · pipeline ${esc(d.pipeline)} · generated ${when(d.generatedAt)} · regenerate with <code>node specs/.sdd/scripts/sdd.cjs dashboard</code></div></header>
<div class="grid">
<section class="card"><h2>Pipeline</h2><div class="strip">${strip}</div>
<div class="meta">${d.state.proof ? 'proof build · ' : ''}lastCompletedStep=${esc(d.state.lastCompletedStep)} (${esc(d.state.stepName || '—')})${d.state.timestamp ? ` at ${when(d.state.timestamp)}` : ''}${d.state.notes ? ` — ${esc(d.state.notes)}` : ''}</div>
${timeLine}
${d.state.stage00 ? '<div class="callout">Stage 00 is in progress: a Spec Change Request is open and the pipeline resumes where the transition said.</div>' : ''}
${now}${pathList}
</section>
<section class="card"><h2>At a glance</h2><div class="tiles">${tiles}</div></section>
<section class="card c6"><h2>Exit gates for ${d.next ? esc(d.next.id) + ' ' + esc(d.next.label) : '—'}</h2>${d.gates.length ? `<ul class="gates">${d.gates.map(gate).join('')}</ul>` : '<p class="muted">none</p>'}
${d.state.proof ? '<h3>All spec stages</h3><p class="muted">They ran in the main workspace: this proof build holds a copy of what was frozen there.</p>' : `<h3>All spec stages <span class="muted">(freshness ignored: what is still missing, not what was done this stage)</span></h3><ul class="gates">${specGates}</ul>`}</section>
<section class="card c6"><h2>Budgets</h2>${budget('Interview questions', d.budgets.interview.used, d.budgets.interview.budget)}${budget('Prototype versions', d.budgets.prototype.used, d.budgets.prototype.budget)}${budget('Red Team rounds, this iteration', d.budgets.redTeam.used, d.budgets.redTeam.budget)}
<p class="note">Counts the user can read: never a score, never a block.</p>
<h2 style="margin-top:20px">Settings</h2><dl class="kv"><dt>Cadence</dt><dd>prototype <b>${esc(s.prototypeCadence)}</b> · equivalence ${esc(s.equivalenceCadence)}</dd><dt>Equivalence</dt><dd>${esc(s.equivalenceTarget)}</dd><dt>Slice cap</dt><dd>${esc(s.sliceCap)} declared outcomes${d.slice && d.slice.cadence === 'rolling' ? ' per accepted slice' : ''}${d.slice ? `<div class="small muted">${sliceText(d.slice)} · ${n(d.slice.total)} in total across ${d.slice.operations} operation(s)</div>` : '<div class="small muted">no contracts yet (Stage 03)</div>'}</dd><dt>Budgets</dt><dd>${s.budgets.interviewQuestions} questions · ${s.budgets.prototypeVersions} versions · ${s.budgets.swarmRounds} rounds</dd><dt>Interfaces</dt><dd>${esc(d.project.interfaces.join(', ') || '—')}</dd></dl></section>
<section class="card"><h2>Gaps and questions</h2>${gapsBlock}${pendingBlock}${answersBlock}</section>
<section class="card"><h2>Evidence</h2>${evidence}</section>
${d.leftOpen ? `<section class="card"><h2>What one build leaves open</h2><dl class="kv">${d.leftOpen.map(x => `<dt>${esc(x.label)}</dt><dd>${esc(x.text)}</dd>`).join('')}</dl><p class="note">What the tools recorded (<code>sdd.cjs proof-facts</code>; the certification report carries the same rows). Counts for your decision on a proof build, a second build made from the frozen set alone and compared with this one: never a score, never a block.</p></section>` : ''}
<section class="card"><h2>Approvals</h2>${approvals}</section>
<section class="card"><h2>Prototype versions</h2>${versions}</section>
<section class="card"><h2>History</h2>${history}<p class="note">Took = wall-clock time from ${ELAPSED_FROM(d.state.proof)}, waiting included; none where no start is recorded (the first stage of an iteration) · Oracle = how long its commands ran in that time, by the reports it wrote · quest = interview questions · vers = prototype versions · rounds = Red Team rounds · open/defer = GAPS.md rows · outcomes = declared operation outcomes · cases/probes = oracle cases</p></section>
</div></div></body></html>
`;
}

function cmdDashboard(p, args) {
  const d = dashboardData(p);
  const json = !!args.flags.json;
  if (json && typeof args.flags.out !== 'string') { process.stdout.write(JSON.stringify(d, null, 2) + '\n'); return 0; }
  const out = typeof args.flags.out === 'string' ? path.resolve(args.flags.out) : path.join(p.logs, DASHBOARD_FILE);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, json ? JSON.stringify(d, null, 2) + '\n' : renderDashboard(d));
  const shown = path.relative(p.root, out).startsWith('..') ? out : L.rel(p.root, out);
  console.log(`Wrote ${shown}: ${d.next ? `next ${d.next.id} ${d.next.label}, ${d.gates.filter(g => !g.ok).length} gate(s) failing` : d.state.proof ? 'proof build complete' : 'pipeline complete'}${d.gaps ? `, ${d.gaps.open} open gap(s)` : ''}${d.lock ? `, lock ${d.lock.intact ? 'intact' : 'modified'}` : ''}`);
  if (args.flags.open) openInBrowser(out);
  return 0;
}

/** Show a page the tool wrote in the user's browser. */
function openInBrowser(file) {
  const cp = require('child_process');
  const opener = process.platform === 'darwin' ? ['open', [file]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : ['xdg-open', [file]];
  try { cp.spawn(opener[0], opener[1], { detached: true, stdio: 'ignore' }).unref(); } catch (e) { console.log(`  could not open a browser: ${e.message}`); }
}

// ========== preview: what a freeze locks, shown before it is approved ==========

const PREVIEW_PAGE = 'freeze-preview.html';
const PREVIEW_DATA = 'freeze-preview.json';
const PREVIEW_CMD = 'node specs/.sdd/scripts/sdd.cjs preview';
/** Where the page of a lock is kept once its freeze is made: specs/logs/freeze-v<N>.html, and .json beside it. */
const lockPage = n => `freeze-v${n}`;

/** What the last `preview` wrote about itself (the content it is of), or null. */
function readPreview(p) {
  const f = path.join(p.logs, PREVIEW_DATA);
  if (!exists(f)) return null;
  try { const d = L.readJson(f); return L.isPlainObject(d) && d.mode === 'freeze-preview' ? d : null; } catch { return null; }
}

/** What SPEC §5 says of each operation or command it names: the rest of the line that opens with its backticked id. */
function specOperationWords(p) {
  const out = new Map();
  const files = L.specFiles(p.root);
  if (!files.length) return out;
  const sec = specSection(files.map(f => readText(path.join(p.root, f))).join('\n'), 5) || '';
  for (const m of sec.matchAll(/^\s*([-*]|\||#+)\s*(?:[\d.]+\s+)?`([A-Za-z_][\w.-]*)`([^\n]*)$/gm)) {
    if (out.has(m[2])) continue;
    // A table row says it in its other cells; a bullet or a heading in the rest of its line.
    const said = m[1] === '|' ? m[3].split('|').map(s => s.trim()).filter(Boolean).join(' — ') : m[3];
    const rest = said.replace(/^[\s:—–-]+/, '').trim();
    out.set(m[2], rest.length > 400 ? `${rest.slice(0, 399)}…` : rest);
  }
  return out;
}

/** SPEC §9 line by line: the degrees of freedom in the words the spec has for them. */
function specBoundaryLines(p) {
  const sec = specSection(L.specText(p.root), 9) || '';
  return sec.split(/\r?\n/).map(l => l.replace(/^\s*[-*]\s+/, '').trim()).filter(l => l && !/^\|?[\s:|-]+$/.test(l)).map(l => (l.length > 400 ? `${l.slice(0, 399)}…` : l));
}

/** The Spec Change Requests of the project (Stage 00): specs/changes/SCR-NNN.md → [{ id, title, text }]. */
function changeRequests(p) {
  const dir = path.join(p.root, 'specs', 'changes');
  if (!exists(dir)) return [];
  return fs.readdirSync(dir).filter(f => /^SCR-[\w.-]+\.md$/i.test(f)).sort().map(f => {
    const text = readText(path.join(dir, f));
    const id = f.slice(0, -'.md'.length);
    return { id, title: ((text.match(/^#\s+(.+?)\s*$/m) || [])[1] || '').replace(new RegExp(`^${L.escapeRegex(id)}\\s*[:—–-]?\\s*`, 'i'), ''), text };
  });
}

/** What can name a changed case: the rows of the decision log and the Spec Change Requests, by id. */
const namingIds = p => [...Object.keys(decisionRows(p)), ...changeRequests(p).map(s => s.id)];

/**
 * What names each of `ids` as a whole word: the rows of specs/DECISION_LOG.md (an iteration: Stage 04 Part A 10) and
 * the Spec Change Requests of specs/changes/ (a defect: Stage 00 §3) → { id: [{ id: DECnnn | SCR-NNN, text }] }.
 */
function decisionsNaming(p, ids) {
  const out = Object.fromEntries(ids.map(id => [id, []]));
  if (!ids.length) return out;
  const names = (text, id) => new RegExp(`(?<![A-Za-z0-9_-])${L.escapeRegex(id)}(?![A-Za-z0-9_-])`).test(text);
  const clip = s => (s.length > 160 ? `${s.slice(0, 159)}…` : s);
  for (const t of exists(p.decisionLog) ? parseTables(readText(p.decisionLog)) : []) {
    const col = name => t.header.findIndex(h => h.toLowerCase() === name);
    for (const row of t.rows) {
      if (!/^DEC\d{3}$/.test(row[0] || '')) continue;
      const line = row.join(' | ');
      const text = clip([row[col('decision')], row[col('choice')]].filter(Boolean).join(' → '));
      for (const id of ids) if (names(line, id)) out[id].push({ id: row[0], text });
    }
  }
  for (const s of changeRequests(p)) for (const id of ids) if (names(s.text, id)) out[id].push({ id: s.id, text: clip(s.title) });
  return out;
}

/**
 * The frozen set as it is now, for the page a user sees before a freeze: the record a lock keeps of it, what differs
 * from the lock `v` (L.verifyLock; null before the first freeze), and what the page shows. `check` has passed: `ctx`
 * holds the parsed contracts and what the cases state.
 *   → { record, shown (one hash over what the page says in words), frozen (the hash a lock of this content gets), page }
 * `opts.page: false` (a freeze): the first three only. A freeze reads what a page is of; it does not build one.
 */
function previewOf(p, r, ctx, v, opts = { page: true }) {
  const o = ctx.oracle || { cfg: {}, cases: [], asserted: [], items: new Map(), credit: { cases: new Map(), ui: new Map() } };
  const state = readState(p);
  const info = projectInfo(p, state);
  const gaps = readGaps(p).rows || [];
  const deferredRows = gaps.filter(g => g.status === 'deferred').map(g => ({ id: g.id, text: [g.gap, g['draft assumption']].filter(Boolean).join(' — ') }));
  const manifest = ctx.manifest || {};
  const input = {
    ops: ctx.ops, doc: ctx.doc || null, commands: ctx.commands, errorCodes: ctx.errorCodes, specText: ctx.specText || '', manifest,
    cfg: o.cfg, cases: o.cases, asserted: o.asserted, items: o.items, credit: o.credit,
    spoken: specOperationWords(p), boundary: specBoundaryLines(p), deferred: deferredRows, decisions: namingIds(p),
  };
  const record = PV.record(input);
  const kept = v && L.isPlainObject(v.lock.summary) && v.lock.summary.v >= 1 ? v.lock.summary : null;
  const diff = v ? PV.compare(kept || PV.legacy(v.lock), record) : null;
  // What names a changed or removed case. `fresh`: the decision or the change request was not there at the last lock (null: that lock kept no list).
  const touched = diff && diff.cases ? [...diff.cases.changed, ...diff.cases.removed].map(x => x.id) : [];
  const before = kept && Array.isArray(kept.decisions) ? new Set(kept.decisions) : null;
  const decisions = Object.fromEntries(Object.entries(decisionsNaming(p, touched)).map(([id, rows]) => [id, rows.map(x => ({ ...x, fresh: before ? !before.has(x.id) : null }))]));
  const cur = v ? v.current : L.currentLockState(p.root);
  const shown = PV.shown(record, decisions);
  if (!opts.page) return { record, shown, frozen: cur.hash };

  // Screens and UI tests are told apart from the last lock by its file hashes, which every lock holds.
  const mark = f => (!v ? null : v.added.includes(f) ? 'added' : v.modified.includes(f) ? 'changed' : null);
  const gone = re => (v ? v.removed.filter(f => re.test(f)) : []);
  const names = exists(p.wireframes) ? fs.readdirSync(p.wireframes).filter(f => f.endsWith('.html')).map(f => f.slice(0, -'.html'.length)).sort() : [];
  const screens = {
    rows: names.map(name => {
      const html = `specs/wireframes/${name}.html`;
      const aria = `specs/wireframes/${name}${L.UI_REFERENCE_SUFFIX}`;
      return { name, href: `../wireframes/${encodeURIComponent(name)}.html`, captured: exists(path.join(p.root, aria)), mark: mark(html) === 'added' ? 'added' : mark(html) || mark(aria) ? 'changed' : null };
    }),
    removed: gone(/^specs\/wireframes\/[^/]+\.html$/).map(f => path.basename(f, '.html')),
  };
  const isUiSpec = f => /\.(spec|test)\.[cm]?[jt]s$/.test(f);
  const uiSpecs = { rows: L.listFiles(p.uiFixtures).filter(isUiSpec).map(f => L.rel(p.root, f)).map(file => ({ file, mark: mark(file) })), removed: gone(/^specs\/fixtures\/ui\//).filter(isUiSpec) };

  const byFile = new Map();
  for (const c of o.cases) {
    if (c.probe || L.isGeneratedProfileCase(c)) continue;
    if (!byFile.has(c.file)) byFile.set(c.file, []);
    byFile.get(c.file).push({ id: c.id, title: c.title });
  }

  // What `oracle.cjs unnoticed` last listed, with whether it read the cases and the configuration as they are now.
  let unnoticed = null;
  const un = latestReport(p, 'unnoticed-', x => x.mode === 'unnoticed' && x.target === 'default');
  if (un && L.isPlainObject(un.alterations)) {
    const current = exists(p.cases) && un.fixturesHash === L.hashTree(p.cases) && un.configHash === L.hashTree(p.oracleConfig);
    unnoticed = { current, tried: un.alterations.tried, noticed: un.alterations.noticed, unnoticed: un.alterations.unnoticed, left: un.alterations.leftAsDeclaredFree, lines: (Array.isArray(un.unnoticed) ? un.unnoticed : []).slice(0, 60).map(e => ({ group: e.group, path: e.path, says: e.says })) };
  }

  const classes = manifest.coverageExemptClasses || {};
  const classText = c => (typeof c === 'string' ? c : L.isPlainObject(c) ? c.justification || c.reason || c.description || '' : '');
  const exemptions = Object.fromEntries(Object.entries(manifest.coverageExempt || {}).map(([k, why]) => [k, typeof why === 'string' ? why : L.isPlainObject(why) && why.class ? [why.class, classText(classes[why.class])].filter(Boolean).join(': ') : '']));

  // At Stage 04 the page also holds what the stage asks for besides the lock this freeze writes (its last gate).
  const gates = !isProof(state) && nextStage(state, info) === '04' ? exitGates('04', p, state, info, { check: { r } }).slice(0, -1).map(([ok, label]) => ({ ok, label })) : null;
  const page = {
    title: (readText(p.spec).match(/^#\s+(.+?)\s*$/m) || [])[1] || path.basename(p.root),
    pipeline: cur.pipeline.version,
    writtenAt: new Date().toISOString(),
    frozen: cur.hash,
    next: v ? v.lock.lockVersion + 1 : 1,
    base: v ? { version: v.lock.lockVersion, hash: v.lock.hash, frozenAt: v.lock.frozenAt || v.lock.createdAt || null, reason: v.lock.reason || '', recorded: !!kept } : null,
    unchanged: !!(v && v.valid),
    record,
    diff,
    operations: PV.operations(input),
    invariants: PV.invariantsOf(input.specText),
    deferredRows,
    openGaps: gaps.filter(g => g.status === 'open').length,
    gapStatus: Object.fromEntries(gaps.map(g => [g.id, g.status])),
    screens,
    uiSpecs,
    suites: [...byFile.entries()].map(([file, cases]) => ({ file, cases })),
    coverage: r.notes.find(n => n.startsWith('coverage:')) || null,
    checkWarnings: r.warnings.length,
    // What this freeze would lock without anything reading it: `check` warns of it, and the page names each file to whoever approves.
    unread: unreadFiles(p, info.interfaces).map(u => u.file),
    exemptions,
    unnoticed,
    decisions,
    gates,
    files: { pipeline: v ? L.pipelineLine(v) : null, modified: v ? v.modified : [], added: v ? v.added : [], removed: v ? v.removed : [] },
  };
  return { record, shown, frozen: cur.hash, page };
}

/** After a freeze: the page it was approved on is kept under the lock's number, saying so. → its path, or null when it could not be moved. */
function keepPreview(p, lock) {
  try {
    const name = lockPage(lock.lockVersion);
    fs.writeFileSync(path.join(p.logs, `${name}.html`), PV.stamp(fs.readFileSync(path.join(p.logs, PREVIEW_PAGE), 'utf8'), lock));
    fs.copyFileSync(path.join(p.logs, PREVIEW_DATA), path.join(p.logs, `${name}.json`));
    fs.rmSync(path.join(p.logs, PREVIEW_PAGE));
    fs.rmSync(path.join(p.logs, PREVIEW_DATA));
    return `specs/logs/${name}.html`;
  } catch { return null; }
}

/** `sdd.cjs preview`: the page a user sees before a freeze. Report-only: it freezes nothing and records no approval. */
function cmdPreview(p, args) {
  if (isProof(readState(p))) fail(`preview refused: this workspace is a proof build (${PROOF_SECTION}). Nothing is frozen here: its frozen set is a copy of what the main workspace froze, and the page of that freeze is there.`);
  const { r, ctx } = runCheck(p, { contractsOnly: false });
  if (r.errors.length) { r.print('sdd check'); fail('\npreview refused: sdd.cjs check must pass first. A freeze of this set is refused too, and a page of a set that does not check would describe contracts or cases the tool could not read.'); }
  const v = exists(p.lock) ? L.verifyLock(p.root) : null;
  const pv = previewOf(p, r, ctx, v);
  fs.mkdirSync(p.logs, { recursive: true });
  const out = path.join(p.logs, PREVIEW_PAGE);
  fs.writeFileSync(out, PV.render(pv.page));
  L.writeJson(path.join(p.logs, PREVIEW_DATA), {
    tool: 'sdd', toolVersion: L.TOOL_VERSION, mode: 'freeze-preview', writtenAt: pv.page.writtenAt,
    // What the page is of: the hash a lock of this frozen set gets, and one hash over what the page showed in words.
    frozen: pv.frozen, shown: pv.shown,
    lockVersion: pv.page.next, base: pv.page.base, unchanged: pv.page.unchanged, record: pv.record, diff: pv.page.diff,
    // The files the page named as read by nothing: kept with the page, so a lock says what it locked unread.
    unread: pv.page.unread,
  });
  PV.lines(pv.page).forEach(l => console.log(l));
  console.log(pv.page.unchanged
    ? `Wrote specs/logs/${PREVIEW_PAGE}: the frozen set as lock v${pv.page.base.version} holds it. There is nothing to freeze.`
    : `Wrote specs/logs/${PREVIEW_PAGE}: what the user sees before approving the freeze (--open shows it in a browser). A freeze is refused unless the page is of the content it locks: after a change to the frozen set, to the deferred gaps or to what names a changed case (a decision, a change request), write it again.`);
  if (args._[0] === 'freeze') console.log('  Nothing was frozen (--dry-run). `sdd.cjs preview` is this command without the word a rule of the agent asks the user about.');
  if (args.flags.open) openInBrowser(out);
  return 0;
}

function cmdFreeze(p, args) {
  // With --dry-run it is never a freeze, whatever else the command holds.
  if (args.flags['dry-run'] !== undefined) return cmdPreview(p, args);
  const reason = args.flags.reason;
  const by = args.flags['approved-by'];
  if (isProof(readState(p))) fail(`freeze refused: this workspace is a proof build (${PROOF_SECTION}). Its frozen set is a copy: a change to the spec is made and approved in the main workspace (Stage 00 there), and \`sdd.cjs export ${p.root} --update\` there brings this copy to the new lock, or restores it when a file was changed here.`);
  if (typeof reason !== 'string' || typeof by !== 'string') fail('freeze requires --reason "<why>" and --approved-by "<who approved>"');
  if (!AP.inForm('freeze', process.argv)) fail(AP.formRefusal('freeze'));
  const { r, ctx } = runCheck(p, { contractsOnly: false });
  if (r.errors.length) { r.print('sdd check'); fail('\nfreeze refused: sdd.cjs check must pass first'); }
  const prev = exists(p.lock) ? L.verifyLock(p.root) : null;
  if (prev && prev.valid) { console.log(`Lock v${prev.lock.lockVersion} already matches the frozen set; nothing to freeze.`); return 0; }
  const cur = L.currentLockState(p.root);
  // The user approves what a page showed them: `sdd.cjs preview` wrote it, and it is of this exact content.
  const pv = previewOf(p, r, ctx, prev, { page: false });
  const held = readPreview(p);
  const stale = !held ? `there is no preview of it (specs/logs/${PREVIEW_PAGE})`
    : held.frozen !== cur.hash ? `the frozen set changed after its preview was written (${held.writtenAt})`
      : held.shown !== pv.shown ? `the deferred gaps, or what names a changed case (a decision, a change request), changed after its preview was written (${held.writtenAt})` : null;
  if (stale) fail(`freeze refused: ${stale}. A freeze records the user's approval of what a page showed them:\n  ${PREVIEW_CMD}\nwrites that page: what the freeze locks, in words, and what differs from the last lock. Show it to the user, then freeze.`);
  const now = new Date().toISOString();
  const history = prev
    ? [...(prev.lock.history || []), { lockVersion: prev.lock.lockVersion, frozenAt: prev.lock.frozenAt, reason: prev.lock.reason, approvedBy: prev.lock.approvedBy, ...(prev.lock.approval ? { approval: prev.lock.approval } : {}), ...(prev.lock.preview ? { preview: prev.lock.preview } : {}), hash: prev.lock.hash, pipeline: prev.lock.pipeline ? prev.lock.pipeline.version : null }]
    : [];
  const lock = {
    tool: 'sdd',
    toolVersion: L.TOOL_VERSION,
    lockVersion: prev ? prev.lock.lockVersion + 1 : 1,
    frozenAt: now,
    reason,
    approvedBy: by,
    // How this command was run, as far as the tool can see (approvals.cjs). For the reader: not part of the hash, read by no gate.
    approval: AP.context(p.root),
    hash: cur.hash,
    // The pipeline (specs/.sdd/** except the state file) pinned as one entry: its version and one hash over its files.
    pipeline: cur.pipeline,
    // Spec content, one hash per file.
    files: cur.files,
    // Baseline for the next slice's cap (sliceCapGate counts only outcomes not in this list). Not part of the hash.
    outcomes: declaredOutcomes(ctx).sort(),
    // What this lock holds, in words: the baseline the next preview compares with (preview.cjs). Not part of the hash.
    summary: pv.record,
    // The page the user was shown before this freeze, and where it is kept. Not part of the hash, read by no gate.
    preview: { writtenAt: held.writtenAt, page: `specs/logs/${lockPage(prev ? prev.lock.lockVersion + 1 : 1)}.html` },
    history,
  };
  if (prev) {
    console.log(`Re-freezing (v${prev.lock.lockVersion} → v${lock.lockVersion}). Changes:`);
    if (L.pipelineLine(prev)) console.log(`  ~ ${L.pipelineLine(prev)}`);
    prev.modified.forEach(f => console.log(`  ~ ${f}`));
    prev.added.forEach(f => console.log(`  + ${f}`));
    prev.removed.forEach(f => console.log(`  - ${f}`));
  }
  L.writeJson(p.lock, lock);
  const page = keepPreview(p, lock);
  console.log(`Frozen ${Object.keys(cur.files).length} spec file(s) + pipeline ${cur.pipeline.version} as lock v${lock.lockVersion} (${cur.hash.slice(0, 12)}) → specs/spec.lock.json`);
  console.log(`  approved by ${by}; the command ran ${AP.how(lock.approval)} (\`sdd.cjs approvals\`)`);
  console.log(`  the page shown before it: ${page || `specs/logs/${PREVIEW_PAGE} (it could not be moved to ${lock.preview.page})`}`);
  return 0;
}

function cmdVerify(p) {
  const v = L.verifyLock(p.root);
  if (!v.exists) { console.log('✗ no specs/spec.lock.json — nothing is frozen yet'); return 1; }
  if (v.valid) { console.log(`✓ frozen set intact: lock v${v.lock.lockVersion} (${v.lock.hash.slice(0, 12)}), ${Object.keys(v.lock.files).length} spec file(s) + pipeline ${v.lock.pipeline.version}`); return 0; }
  console.log(`✗ frozen set differs from lock v${v.lock.lockVersion}:`);
  if (!v.intact) console.log('  ! spec.lock.json hash does not match its own file list (lock edited by hand)');
  if (L.pipelineLine(v)) console.log(`  ~ ${L.pipelineLine(v)}${REFREEZE_HINT(v)}`);
  v.modified.forEach(f => console.log(`  ~ ${f}`));
  v.added.forEach(f => console.log(`  + ${f}`));
  v.removed.forEach(f => console.log(`  - ${f}`));
  console.log('Frozen files change only via a Stage 00 Spec Change Request approved by the user, then `sdd.cjs freeze`.');
  return 1;
}

function cmdTransition(p, args) {
  const stage = L.normalizeStage(args.flags.completed);
  if (!stage) fail(`transition requires --completed <stage>\n\n${USAGE}`);
  const resume = args.flags.resume !== undefined ? L.normalizeStage(args.flags.resume) : null;
  if (args.flags.resume !== undefined && !resume) fail(`invalid --resume ${args.flags.resume}`);
  const state = readState(p);
  const matrix = L.readJson(p.matrix);
  if (args.flags['project-type'] !== undefined) {
    if (!matrix.types[args.flags['project-type']]) fail(`unknown project type "${args.flags['project-type']}" (${Object.keys(matrix.types).join(', ')})`);
    state.projectType = args.flags['project-type'];
  }
  const info = projectInfo(p, state);
  if (resume && !RESUME_TARGETS.includes(resume)) {
    fail(`--resume ${args.flags.resume} is not a resume target: use one of ${RESUME_TARGETS.join('|')} (00_backprop/CONTEXT.md §Handoff).`);
  }
  let order = orderCheck(stage, state, info);
  const override = args.flags.override;
  if (!order[0] && typeof override === 'string' && !isProof(state)) {
    if (!/^DEC\d+$/.test(override) || !new RegExp(`\\b${override}\\b`).test(readText(p.decisionLog))) fail(`--override ${override} must cite a DECnnn entry in specs/DECISION_LOG.md recording the user's decision`);
    order = [true, `order overridden by ${override}`];
  }
  const approvedBy = typeof args.flags['approved-by'] === 'string' ? args.flags['approved-by'].trim() : '';
  if (stage === '02' && approvedBy && !AP.inForm('acceptance', process.argv)) fail(AP.formRefusal('acceptance'));
  const release = !!args.flags.release;
  // A stage that a proof build does not have is refused for that one reason: its gates would list work that belongs elsewhere.
  const gates = isProof(state) && stage !== '05' ? [order] : [order, ...exitGates(stage, p, state, info, { resume, approvedBy, release })];
  printGates(`Exit gates for ${L.STAGES[stage].name}:`, gates);
  if (gates.some(([ok]) => !ok)) { console.log('\n✗ transition refused: fix the failing gates first.'); return 1; }

  let last = L.STAGES[stage].num;
  let note = typeof args.flags.note === 'string' ? args.flags.note : `Completed ${L.STAGES[stage].name}`;
  if (stage === '00') {
    // Resume means "that stage is next": 01b is reached from -1 (the extension's "Pending Adoption").
    last = resume === '01b' ? -1 : L.STAGES[resume].num - 1;
    note = `${note}; resume at ${L.STAGES[resume].name}`;
  } else if (isProof(state) && stage === '05') {
    last = completedValue('05', info.ui);
    note = `${note}; proof build complete (compared from the main workspace: no Stage 06 or 07 here)`;
  } else if (!info.ui && stage === '05') {
    last = 6;
    note = `${note}; 06 skipped (non-UI project)`;
  }
  if (stage === '02' && approvedBy) note = `${note}; prototype accepted by ${approvedBy}`;
  if (stage === '07' && release) note = `${note}; release certification (L2)`;
  const v = exists(p.lock) ? L.verifyLock(p.root) : null;
  const now = new Date().toISOString();
  // Certified: what the build answered to every case and probe becomes the baseline of this lock (repeatGate
  // has just accepted the report and its observations). Done first, so a failure here leaves the state untouched.
  const graded = info.interfaces.some(i => i !== 'browser'); // the projects whose Stage 07 gates include repeatGate
  const certified = stage === '07' && graded ? latestReport(p, 'repeat-', x => x.target === 'default') : null;
  const kept = certified ? L.keepBaseline(p, certified, now) : null;
  // What each working file says now: the stage that begins here is asked for something else in the ones it writes (fileGate).
  const working = stageFilesSaid(p.root);
  // Preserve unknown fields: other tools (e.g. the SDD VS Code extension) share this file.
  const next = { ...state, lastCompletedStep: last, stepName: L.STAGES[stage].name, projectType: info.projectType, timestamp: now, notes: note };
  L.writeJson(p.state, next);
  fs.mkdirSync(p.logs, { recursive: true });
  const record = { ts: now, completed: L.STAGES[stage].name, resume: resume ? L.STAGES[resume].name : null, lastCompletedStep: last, lockHash: v && v.valid ? v.lock.hash : null, note };
  // A proof build's stage began when `export` opened it: the one start that is recorded and is not a transition.
  if (proofOpenedAt(state)) record.since = proofOpenedAt(state);
  if (stage === '02') {
    record.approvedBy = approvedBy; // the user's acceptance of the prototype (never self-attested in a file the agent writes)
    record.approval = AP.context(p.root); // how this command was run, as far as the tool can see: for the reader, read by no gate
    Object.assign(record, acceptedOutcomes(p)); // what this slice declares: the per-slice cap under a rolling cadence reads it at Stage 03
    // What the user was shown, where it is kept: the gate has just held it to the last version row. Stages 03 and
    // 04 hold the file to this hash, so what was accepted cannot become something else.
    const shown = demoKept(p).versions.pop();
    if (shown) record.demo = { version: shown.version, keptAt: shown.keptAt, hash: L.hashFile(shown.file), answers: shown.answers };
  }
  if (stage === '07') record.release = release;
  if (certified) record.baseline = { cases: certified.observed.cases, observedAt: certified.finishedAt, hash: kept.hash, comparedWith: certified.baseline ? certified.baseline.certifiedAt : null };
  record.metrics = stageMetrics(p, record.since); // where the time went: rounds, gaps, outcomes, cases per stage, comparable across projects
  // These open a new iteration: Stage 03's round cap counts swarm-log headings from here (swarmRounds).
  if (['00', '01', '01b'].includes(stage)) record.swarmHeadings = swarmHeadings(p);
  record.working = working;
  fs.appendFileSync(p.transitions, JSON.stringify(record) + '\n');
  writeDecisionFingerprint(p, now); // the log is append-only from here: `check` warns when an earlier row changes
  console.log(`\n✓ ${L.STAGES[stage].name} complete → lastCompletedStep=${last}. ${note}`);
  if (isProof(state) && stage === '05') proofDone(p, info).forEach(l => console.log(l));
  if (record.approval) console.log(`  accepted by ${approvedBy}; the command ran ${AP.how(record.approval)} (\`sdd.cjs approvals\`)`);
  if (record.demo) console.log(`  demo: ${record.demo.version} is on record as the version accepted (${DM.KEPT_DIR}/${record.demo.version}.md); \`oracle.cjs demo --replay\` after each hardening round lists every answer that changed since`);
  if (certified) console.log(`  baseline: what the build answered to ${certified.observed.cases} case(s) and probe(s) → specs/logs/oracle/${L.BASELINE_FILE} (after a change that leaves the frozen set alone, \`oracle.cjs repeat\` compares the build with it)`);
  try { fs.writeFileSync(path.join(p.logs, DASHBOARD_FILE), renderDashboard(dashboardData(p))); console.log(`  dashboard: specs/logs/${DASHBOARD_FILE} (open it in a browser; \`sdd.cjs dashboard\` regenerates it any time)`); } catch { /* a derived page never blocks a transition */ }
  return 0;
}

// ========== approvals ==========

/** Every approval on record, oldest first: each accepted prototype and each freeze, with how its command was run. */
function approvalRows(p) {
  const rows = readTransitions(p).filter(t => t.approvedBy).map(t => ({ at: t.ts || null, what: 'prototype accepted', by: t.approvedBy, approval: t.approval || null }));
  let lock = null;
  if (exists(p.lock)) { try { lock = L.readJson(p.lock); } catch { /* an unreadable lock is `verify`'s to report */ } }
  if (lock) {
    for (const l of [...(Array.isArray(lock.history) ? lock.history : []), lock]) {
      // `page`: the page the user was shown before that freeze, when the lock names one and it is still there.
      const page = l.preview && typeof l.preview.page === 'string' && exists(path.join(p.root, l.preview.page)) ? l.preview.page : null;
      rows.push({ at: l.frozenAt || l.createdAt || null, what: `freeze, lock v${l.lockVersion}${l.reason ? `: ${l.reason}` : ''}`, by: l.approvedBy || '', approval: l.approval || null, page });
    }
  }
  return rows.sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))).map(r => ({ ...r, how: AP.how(r.approval) }));
}

/** For `status`: whether the agent that runs this shell is set to ask the user before an approval. Null when no known agent runs it, or none of its rules is shipped. */
function askLine(p) {
  const here = AP.context(p.root);
  const agent = here.agent ? AP.agentById(here.agent) : null;
  if (!agent || here.askRules === null) return null;
  return here.askRules
    ? `${agent.name} asks the user before it runs \`freeze\` or \`transition --completed 02\` (\`sdd.cjs approvals\`)`
    : `${agent.name} is not set to ask the user before it runs \`freeze\` or \`transition --completed 02\` — the user's call: \`sdd.cjs approvals --install ${agent.id}\``;
}

const APPROVALS_NOTE = 'What the tool saw when each command ran, for the reader: no gate reads it. A terminal: a person typed the command, or an agent whose shell has one. Ask rules in place: that agent\'s settings in this project held the shipped rules, which make it ask the user before it runs the command; the tool sees the settings, not the prompt. What a rule cannot catch: specs/.sdd/_config/approval-prompts/README.md.';

/** Report-only: the approvals on record and how each command was run. `--install <agent>`: add that agent's ask-first rules to the project's settings. */
function cmdApprovals(p, args) {
  const shipped = AP.AGENTS.filter(a => AP.shippedFile(a));
  const want = args.flags.install;
  if (want !== undefined) {
    const agent = typeof want === 'string' ? AP.agentById(want) : null;
    if (!agent || !AP.shippedFile(agent)) fail(`approvals --install <agent>: ${typeof want === 'string' ? `no rules are shipped for "${want}"` : 'name the agent'} (shipped: ${shipped.map(a => a.id).join(', ') || 'none'})`);
    const r = AP.install(p.root, agent);
    if (!r.done) {
      console.log(`✗ ${r.file} was not written: ${r.why}.`);
      if (r.byHand.length) { console.log('  Add by hand:'); r.byHand.forEach(l => console.log(`    ${l}`)); }
      return 1;
    }
    if (r.done === 'in place') console.log(`✓ ${r.file} already holds the rules; nothing was written.`);
    else {
      console.log(`✓ ${r.done === 'created' ? `Created ${r.file} with` : `Added to ${r.file} (everything else in it is as it was):`} ${r.added.length} rule(s)`);
      r.added.forEach(l => console.log(`    ${l}`));
    }
    console.log(`${agent.name} asks the user before it runs \`freeze\` or \`transition --completed 02\` in a session started in this folder (one that is open may have to be started again). Try it once, and read what a rule cannot catch: specs/.sdd/_config/approval-prompts/README.md.`);
    return 0;
  }
  const rows = approvalRows(p);
  const agents = AP.agents(p.root);
  const here = AP.context(p.root);
  if (args.flags.json) { process.stdout.write(JSON.stringify({ approvals: rows, agents, here: { ...here, how: AP.how(here) } }, null, 2) + '\n'); return 0; }
  console.log('Approvals on record (each accepted prototype, each freeze) and how the command was run');
  if (!rows.length) console.log('  none yet');
  else {
    const cells = rows.map(r => [String(r.at || '').replace('T', ' ').slice(0, 16), r.what, r.by, `${r.how}${r.page ? `; shown before it: ${r.page}` : ''}`]);
    const widths = [0, 1, 2].map(i => Math.max(...cells.map(c => c[i].length)));
    for (const c of cells) console.log(`  ${c[0].padEnd(widths[0])}  ${c[1].padEnd(widths[1])}  ${c[2].padEnd(widths[2])}  ${c[3]}`);
  }
  console.log('\nAsking first: the agents that can be set to ask the user before they run `freeze` or `transition --completed 02`');
  for (const a of agents.filter(x => x.shipped)) {
    console.log(`  ${a.name}: ${a.inPlace ? 'rules in place' : `not set → node specs/.sdd/scripts/sdd.cjs approvals --install ${a.id} (adds them to ${a.file})`}${a.unreadable ? ` — could not read ${a.unreadable}` : ''}`);
  }
  const named = agents.filter(x => !x.shipped).map(x => x.name);
  if (named.length) console.log(`  ${named.join(', ')}: named in the record when one runs the command; no rules are shipped for ${named.length > 1 ? 'them' : 'it'} (specs/.sdd/_config/approval-prompts/README.md says what each one's own settings offer)`);
  console.log(`\nThis command ran ${AP.how(here)}.`);
  console.log(APPROVALS_NOTE);
  return 0;
}

/** What a kept or carried prediction is, said where one is handed back to an author (oracle-standard.md §Predictor workspace). */
const PREDICTION_STANDS = 'A kept or carried prediction has the same requests, cites text that has not changed since its author read it, and runs against the same environment: the hooks of its case, the seed data, the adapters, the error table of the profile, and the buildEnv, principals and observedHeaders of oracle.config.json. A change that decides a case without being cited by it (a general rule added in another section) is not followed here: name that case to the author as well.';

/** The earlier imports carried predictions came through, each with what it declared of its author (PR.carriedBy). */
const cameThrough = (earlier, shown = a => a) => earlier.map(e => `${e.from}, ${e.author ? `declared there as "${shown(e.author)}"` : 'with no declaration on record'}`).join('; ');

/** The cases left to predict, each with its reason; the cases that share a reason are named together. */
function openCases(open) {
  const groups = [];
  for (const o of open) {
    const g = groups.find(x => x.why === (o.why || ''));
    if (g) g.ids.push(o.id);
    else groups.push({ why: o.why || '', ids: [o.id] });
  }
  return groups.map(g => (!g.why ? g.ids.join(', ') : g.ids.length === 1 ? `${g.ids[0]} (${g.why})` : `${g.ids.join(', ')} (each: ${g.why})`)).join('; ');
}

/** `--predictor <dir>`, or `--predictor` with the directory as the positional argument. */
const predictorDir = args => (typeof args.flags.predictor === 'string' ? args.flags.predictor : args._[1]);

/** Run a step of predictor.cjs; what it refuses is this command's failure. */
function refusable(fn) {
  try { return fn(); } catch (e) { if (e instanceof PR.Refusal) fail(e.message); throw e; }
}

function exportPredictor(p, args) {
  const dir = predictorDir(args);
  // "--predictions a, b" reaches this command as a list of one directory and a word of its own
  const stray = args._.slice(typeof args.flags.predictor === 'string' ? 1 : 2);
  if (stray.length) fail(`export --predictor: "${stray[0]}" is not read: a flag takes one word (--predictions takes its directories separated by a comma and nothing else)`);
  const r = refusable(() => PR.exportWorkspace(p, { dir, requests: args.flags.requests, predictions: args.flags.predictions, update: !!args.flags.update }));
  console.log(`${r.updated ? 'Updated' : 'Exported'} the predictor workspace ${r.out}: ${r.inputs.length} file(s) to read, ${r.cases.length} request(s) to predict in ${r.files.length} file(s) under ${PR.PREDICT_DIR}/${r.skipped ? ` (${r.skipped} probe(s) and generated profile case(s) left out: they are not predicted)` : ''}`);
  if (r.updated) console.log(`  files that changed since it was last written: ${r.changed.length ? r.changed.join(', ') : 'none'}`);
  if (r.unfinished) console.log('  ⚠ the last update of this workspace did not finish. What it was putting into a case from an earlier import, or from a case of another id, is taken from its import again where that is named (--predictions), and asked for again where it is not. What it did not reach is read as before.');
  if (r.altered.length) console.log(`  ⚠ changed in the workspace itself, and written again as the project has them: ${r.altered.join(', ')}.${r.lost.length ? '' : ' A prediction was kept only where the text it cites was, in the workspace, the text of the project.'}`);
  const left = r.added.filter(f => !r.inputs.includes(f));
  if (r.added.length) console.log(`  ⚠ put into the workspace, and not exported into it: ${r.added.join(', ')}.${left.length ? ` Remove ${left.join(', ')}: the project has no such file, and an import refuses the workspace with it.` : ''}`);
  if (r.lost.length) console.log(`  ⚠ no prediction of this workspace was kept: what its author was given is not on record. ${r.lost.join(', ')} ${r.lost.length > 1 ? 'are' : 'is'} not, in the workspace, what was exported, and the project has not kept that either.`);
  if (r.updated || r.carriedFrom) {
    console.log(`  predictions kept: ${r.kept.length}${r.carriedFrom ? `; carried over from ${r.carriedFrom} (${r.carriedFrom.includes(', ') ? 'earlier imports' : 'an earlier import'}): ${r.carriedIn.length}` : ''}${r.dropped.length ? `; dropped, no longer asked: ${r.dropped.join(', ')}` : ''}`);
    console.log(`  to predict: ${r.open.length ? openCases(r.open) : 'nothing new'}`);
    for (const u of r.unused) console.log(`  of ${u.dir}, not among these requests: ${idList(u.ids, 12)} (a prediction goes to the case with the same setup and requests, whatever its id)`);
    if (r.kept.length || r.carriedIn.length) console.log(`  ${PREDICTION_STANDS}`);
  }
  console.log('Not in it: the prototype\'s code, specs/changes/ (recordings, other predictions), specs/logs/, specs/fixtures/cases/, DECISION_LOG.md, GAPS.md.');
  console.log('Next: the spec-only author works in that folder and nowhere else — a fresh agent session opened on it (a different model family when available), or a sub-agent whose whole instruction is:');
  console.log(`  Work only in ${r.out}. Read AGENTS.md there first and do what it says.`);
  console.log(`Then: node specs/.sdd/scripts/sdd.cjs import --predictor ${dir} --out specs/changes/<dir>`);
  return 0;
}

function cmdImport(p, args) {
  if (args.flags.predictor === undefined) fail('import requires --predictor <dir> (a workspace written by sdd.cjs export --predictor) and --out <dir under specs/changes/>');
  const dir = predictorDir(args);
  const author = args.flags.author;
  if (author !== undefined && (typeof author !== 'string' || !author.trim())) fail('import --predictor: --author takes who wrote the prediction, in words: the model and the kind of session, or a person (--author "<model>, fresh session on the folder")');
  const r = refusable(() => PR.importPrediction(p, { dir, out: args.flags.out, author }));
  if (r.problems) {
    console.log(`Not imported: ${r.problems.length} problem(s) with the prediction in ${dir}.`);
    for (const x of r.problems) console.log(`  ✗ ${x}`);
    console.log('The author corrects it in the workspace (these lines say nothing of any answer: they may be passed on as they are), then import again.');
    return 1;
  }
  console.log(`Imported ${r.receipt.cases} prediction(s) in ${r.receipt.files.length} file(s) → ${r.receipt.out} (receipt: ${L.rel(p.root, r.receiptFile)})`);
  console.log(r.receipt.author
    ? `Author, as declared: "${r.receipt.author}" (kept with the receipt; no tool can check it).`
    : 'No author declared: --author "<the model and the kind of session, or a person>" keeps who wrote it with the receipt (sdd.cjs proof-facts repeats it to the user).');
  if (r.receipt.carried) {
    const earlier = PR.carriedBy(r.receipt.carried);
    console.log(`${r.receipt.carried.cases} of them were carried over and not written in this workspace${earlier.length ? `: they came through ${cameThrough(earlier)}` : ''}. A declaration made here is of the others.`);
  }
  if (r.unrecorded) console.log('What these predictions were read from is not on record: the workspace was brought up to date, or took predictions in, under an earlier version of the tools, which kept a prediction whatever had changed. A later export does not carry them over.');
  if (r.changed.length) console.log(`⚠ ${r.changed.length} file(s) changed in the project since the author was given them (${r.changed.join(', ')}): the prediction reads the earlier text. sdd.cjs export --predictor ${dir} --update, the author predicts the affected cases again, then import again.`);
  console.log(`Next: node specs/.sdd/scripts/oracle.cjs diff-expect --a <the other side> --b ${r.receipt.out} --label <name>`);
  return 0;
}

function cmdExport(p, args) {
  if (args.flags.predictor !== undefined) return exportPredictor(p, args);
  const dir = args._[1];
  if (!dir) fail('export requires a target directory');
  const out = path.resolve(dir);
  const update = !!args.flags.update;
  const bLock = path.join(out, 'specs', 'spec.lock.json');
  if (!update && exists(out) && fs.readdirSync(out).length) fail(`${out} exists and is not empty (use --update to resync an existing build-B workspace)`);
  if (update && !exists(bLock)) fail(`--update needs an existing exported workspace (no ${bLock})`);
  const v = L.verifyLock(p.root);
  if (!v.valid) fail('export refused: the frozen set must be locked and intact (sdd.cjs verify)');
  const bPhases = update && exists(path.join(out, 'specs', 'IMPLEMENTATION_PHASES.md')) ? fs.readFileSync(path.join(out, 'specs', 'IMPLEMENTATION_PHASES.md'), 'utf8') : '';
  const bState = update && exists(path.join(out, 'specs/.sdd/_config/sdd-state.json')) ? L.readJson(path.join(out, 'specs/.sdd/_config/sdd-state.json')) : null;
  // The frozen set: the spec files listed in the lock plus the pipeline (pinned as one entry, copied file by file).
  const frozen = [...Object.keys(v.lock.files), ...L.pipelineFiles(p.root)];
  if (update) {
    // Remove frozen files that no longer exist in the new lock; B's own code is never touched.
    const keep = new Set(frozen);
    const stale = [...Object.keys(L.readJson(bLock).files || {}), ...L.pipelineFiles(out)];
    for (const f of stale) if (!keep.has(f)) fs.rmSync(path.join(out, f), { force: true });
  }
  const copy = (relPath, transform) => {
    const src = path.join(p.root, relPath);
    const dst = path.join(out, relPath);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (transform) fs.writeFileSync(dst, transform(fs.readFileSync(src, 'utf8')));
    else fs.copyFileSync(src, dst);
  };
  for (const f of frozen) copy(f);
  // The lock without the record a freeze keeps for the next preview: it quotes the deferred gaps of specs/GAPS.md,
  // which is no part of the frozen set (a draft assumption there is what build A did where the spec is silent).
  copy('specs/spec.lock.json', t => {
    const { summary, preview, ...lock } = JSON.parse(t);
    if (Array.isArray(lock.history)) lock.history = lock.history.map(({ preview: shownThen, ...h }) => h);
    return JSON.stringify(lock, null, 2) + '\n';
  });
  if (exists(p.phases)) {
    // Fresh export: every task unchecked. Update: keep B's progress on tasks whose text is unchanged.
    const doneInB = new Set(bPhases.split(/\r?\n/).filter(l => /^\s*- \[x\]/i.test(l)).map(l => l.replace(/^\s*- \[x\]/i, '').trim()));
    copy('specs/IMPLEMENTATION_PHASES.md', t => t.split(/\r?\n/).map(l => {
      const m = l.match(/^(\s*)- \[[ x]\](.*)$/i);
      if (!m) return l;
      return `${m[1]}- [${doneInB.has(m[2].trim()) ? 'x' : ' '}]${m[2]}`;
    }).join('\n'));
  }
  // Entry files are regenerated from the frozen entrypoint, never copied: a project's own
  // CLAUDE.md/AGENTS.md can carry information outside the spec (a side channel).
  if (exists(p.entrypoint)) {
    const entry = fs.readFileSync(p.entrypoint, 'utf8');
    for (const f of ['AGENTS.md', 'CLAUDE.md', '.cursorrules']) fs.writeFileSync(path.join(out, f), entry);
  }
  const state = readState(p);
  const exportedAt = new Date().toISOString();
  // When the stage of that workspace began: now, unless this resyncs a build that is not finished, whose start stays
  // what it was (sdd.cjs metrics there counts the stage from it; a workspace of an earlier pipeline kept it as `timestamp`).
  const unfinished = bState && bState.lastCompletedStep <= 4 ? bState.stageOpenedAt || bState.timestamp : null;
  L.writeJson(path.join(out, 'specs/.sdd/_config/sdd-state.json'), {
    ...(bState || {}),
    lastCompletedStep: bState ? Math.min(bState.lastCompletedStep, 4) : 4,
    stepName: L.STAGES['04'].name,
    projectType: projectInfo(p, state).projectType,
    timestamp: exportedAt,
    stageOpenedAt: typeof unfinished === 'string' && Number.isFinite(Date.parse(unfinished)) ? unfinished : exportedAt,
    // What the working files of that workspace say now: its stage is asked for something else in its Decision Inventory.
    working: { at: exportedAt, files: stageFilesSaid(out) },
    proofBuild: true, // build B is compared, never shipped: Stage 05 is its only stage (isProof)
    notes: `Proof build (build B) ${update ? 'resynced to' : 'exported from'} lock v${v.lock.lockVersion} (${v.lock.hash.slice(0, 12)}). Build with Stage 05 using ONLY these files.`,
  });
  console.log(`${update ? 'Resynced' : 'Exported'} ${frozen.length} frozen file(s) (${Object.keys(v.lock.files).length} spec + pipeline ${v.lock.pipeline.version}) ${update ? 'into' : 'to'} ${out}`);
  if (bState && !isProof(bState)) console.log(`That workspace is now a proof build: its Stage 05 no longer asks for the reconciliation and nothing follows it; it asks for a "**Run:** <start command>" line in ${PROOF_INVENTORY}.`);
  console.log(`Next: open that directory in a FRESH agent session (no access to the first implementation) and run Stage 05 there. It is a proof build: the Decision Inventory, the build and the oracle loop, complete after Stage 05 (${PROOF_SECTION}).`);
  return 0;
}

function main() {
  const args = L.parseArgs(process.argv.slice(2));
  const root = typeof args.flags.root === 'string' ? path.resolve(args.flags.root) : L.defaultRoot();
  const p = L.projectPaths(root);
  const commands = { status: cmdStatus, check: cmdCheck, preview: cmdPreview, freeze: cmdFreeze, verify: cmdVerify, transition: cmdTransition, export: cmdExport, import: cmdImport, readiness: cmdReadiness, approvals: cmdApprovals, agenda: cmdAgenda, metrics: cmdMetrics, 'proof-facts': cmdProofFacts, 'spec-outline': cmdSpecOutline, cites: cmdCites, phases: cmdPhases, upgrade: cmdUpgrade, dashboard: cmdDashboard };
  const cmd = commands[args._[0]];
  if (!cmd) { console.log(USAGE); return args._[0] ? 2 : 0; }
  return cmd(p, args);
}

// Exit quietly when stdout is closed early (e.g. piped into `head`).
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(process.exitCode || 0); throw e; });

process.exitCode = main();
