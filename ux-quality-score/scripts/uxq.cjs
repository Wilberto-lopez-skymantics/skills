#!/usr/bin/env node
'use strict';
/**
 * uxq: the mechanical half of the ux-quality-score skill. Zero dependencies (Node >= 18).
 *
 * Six kinds of reviewer each look at a journey through their own rubric and return a score from 0 to
 * 100 with the reason for it and the issues behind it: five specialists (accessibility, visual design,
 * interaction, content, responsive design) and the person the journey is for. A config may name another
 * set of specialists with "rubric_set" (see useRubricSet); the person is in every set. The script owns
 * everything that must not depend on anyone's opinion: what each reviewer is shown, the prompt a
 * reviewer is given, whether a result follows the rules, whether a score agrees with its own issues,
 * how scores combine, and what goes in the ledger.
 *
 *   node uxq.cjs new-run  --config <config.json> [--confirm] [--commit <sha>] [--date YYYY-MM-DD]   --confirm: `judges` per role and the control units
 *   node uxq.cjs bundle   --config <config.json> --run <run-dir> [--unit <id>] [--role <role>] [--judges N] [--tmp <dir>] [--allow-missing]
 *   node uxq.cjs collect  --config <config.json> --run <run-dir> [--discard-bad]
 *   node uxq.cjs challenge --config <config.json> --run <run-dir> [--unit <id>] [--tmp <dir>]       a second look at each major or blocker only one reviewer reported
 *   node uxq.cjs score    --config <config.json> --run <run-dir> [--no-ledger] [--rescore]
 *   node uxq.cjs regress  --config <config.json> --run <run-dir> [--against <run-dir>] [--unit <id>] what the capture measured worse than in the earlier run
 *   node uxq.cjs status   --config <config.json> --run <run-dir> [--unit <id>]     where a run stands, what to do next
 *   node uxq.cjs progress --config <config.json> --target <N>                      where each journey stands against the user's target
 *   node uxq.cjs trend    --config <config.json>
 *   node uxq.cjs study open   --config <config.json> --unit <journey> --candidates <a,b[,c]> [--steps <s1,s2>] [--judges N] [--date YYYY-MM-DD]   other arrangements of a screen, set beside the one it has
 *   node uxq.cjs study bundle --config <config.json> --study <study-dir> [--judges N] [--tmp <dir>]
 *   node uxq.cjs study collect --config <config.json> --study <study-dir> [--discard-bad]
 *   node uxq.cjs study tally  --config <config.json> --study <study-dir>
 *   node uxq.cjs study pick   --config <config.json> --study <study-dir> --candidate <id> --by "<name>" [--why "..."]
 *   node uxq.cjs study status --config <config.json> [--study <study-dir>]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const SKILL_DIR = path.resolve(__dirname, '..');
// The reviewer set in use: where its rubrics and briefs are, its roles, and what each specialist is
// handed. These start as the set this skill ships and change only in useRubricSet, before anything is
// read, when the config names a set of its own.
const DEFAULT_JUDGE_DIR = path.join(SKILL_DIR, 'judge');
let JUDGE_DIR = DEFAULT_JUDGE_DIR;
let ROLES = ['accessibility', 'visual', 'interaction', 'content', 'responsive', 'user'];
let SPECIALISTS = ROLES.filter((r) => r !== 'user');
let RUBRIC_SET = null;
const SEVERITIES = ['blocker', 'major', 'minor', 'polish'];
const SEVERITY_WEIGHT = { blocker: 8, major: 4, minor: 2, polish: 1 };
// A score must agree with the issues its reviewer recorded: a blocker means 24 or less, a major 74 or
// less. A score above that is counted at the ceiling, and the scorecard says so.
const CAP = { blocker: 24, major: 74, minor: 100, polish: 100 };
// A person who did not get it done reported a blocker; one not sure it worked, a major.
const FINISHED_CAP = { sure: 100, unsure: 74, no: 24 };
const OUTCOMES = ['smooth', 'hesitated', 'struggled', 'gave_up'];
// A person never names a severity: it follows from how the step went for them.
const OUTCOME_SEVERITY = { smooth: 'polish', hesitated: 'minor', struggled: 'major', gave_up: 'blocker' };
// Below this score a reviewer must record at least one issue: every point lost is something to fix.
const ISSUE_BELOW = 100;
// Reviewers of one role disagree when their scores are this far apart (see disagree()).
const CONTESTED_SPREAD = 25;
const STALL_GAIN = 2;
const DEFAULT_JUDGES = 2;
const DEFAULT_CONTROL_THRESHOLD = 0.67;
const DEFAULT_FALSE_ALARM_THRESHOLD = 0.34;
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];
const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const BRIEF_FILES = ['reviewer-brief.md', 'user-brief.md', 'check-brief.md'];
// What a specialist is handed: the screenshots, the page text, the measured facts, and of the rest
// (the keyboard walk, the states of controls, the motion, the frames of a change) only the kinds its
// rubric asks about. The target user is handed the screenshots alone, as a person would be.
// "scripts_off" (each page loaded once more with its scripts turned off) is read by no role of the
// shipped set: a product that is an application shows nothing without its scripts, and that is no
// fault. A set of its own may hand it to a role, and the capture then takes it.
const EVIDENCE_ALL = ['screens', 'pages', 'facts', 'keyboard', 'states', 'motion', 'frames', 'scripts_off'];
let EVIDENCE_KINDS = {
  accessibility: ['screens', 'pages', 'facts', 'keyboard', 'motion', 'states'],
  visual: ['screens', 'pages', 'facts', 'states', 'frames', 'motion'],
  interaction: ['screens', 'pages', 'facts', 'keyboard', 'motion', 'states', 'frames'],
  content: ['screens', 'pages', 'facts'],
  responsive: ['screens', 'pages', 'facts']
};
// The criteria that speak of how a screen is arranged, not of how it is finished: what comes first, what
// belongs together, what is at hand, how the screen is rebuilt at each size, how much it asks of the
// person. Issues filed under them are what a layout study is suggested from (see studiesDue). The list
// is no part of the yardstick: no score depends on it. A set of its own names its own in set.json.
const DEFAULT_ARRANGEMENT = ['V1', 'V2', 'I9', 'I10', 'R2', 'R5', 'R7', 'U1', 'U5'];
let ARRANGEMENT = DEFAULT_ARRANGEMENT;
// A second look at one issue says whether it holds and how serious it is ("none" when it does not hold).
const HOLDS = ['yes', 'partly', 'no'];
// When a second look lowers or removes a reviewer's most serious issue, that reviewer's score is counted
// at no less than the anchor for what still stands (see reviewerResult).
const REBASE = { nothing_or_polish: 90, one_minor: 86, two_or_three_minors: 80, four_or_more_minors: 75, major: 50 };
// The arithmetic is part of the yardstick: a run scored under other rules is not comparable. Changing a
// constant here changes the rubric hash by itself; raise `rules` when a formula changes without one.
const scoringRules = () => JSON.stringify({ rules: 8, CAP, FINISHED_CAP, OUTCOME_SEVERITY, ISSUE_BELOW, CONTESTED_SPREAD, EVIDENCE_KINDS, REBASE, combine: 'per role: mean of counted scores; with config.combine "floor", held to the lowest ceiling any reviewer of the role set; journey = mean of its roles', second_look: 'a major or blocker one reviewer alone reported may be checked; a verdict keeps or lowers it, never raises it' });
const COMBINES = ['mean', 'floor'];
// Grouping issues that describe the same problem (fix order only, never a score).
const ALIKE = { same_check_and_step: 0.2, same_step: 0.3, elsewhere: 0.45 };
// What a screen showed, for telling whether two runs showed the same data (a warning only, never a
// score): how many of its numbers are kept as a sample, how few numbers are too few to tell by, and the
// share of their numbers that two captures must have in common to count as the same data (inCommon).
const SHOWN = { kept: 512, too_few: 20, same: 0.5 };
// A layout shift is a fraction, not a count: a change smaller than this comes and goes with the timing
// of a capture, and `regress` lists it neither as a rise nor as a fall.
const SHIFT_LEAST = 0.05;
// The only words a reviewer ever receives from the caller. Nothing may be added to it.
const spawnPrompt = (dir) => `Open the folder ${dir} and read README.md there. Do exactly what it asks, using only the files in that folder.`;

function fail(msg) { console.error(`uxq: ${msg}`); process.exit(1); }
function sha(text, n = 12) { return crypto.createHash('sha256').update(text).digest('hex').slice(0, n); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
function writeJson(file, data) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); }
function round(n, d = 1) { const f = 10 ** d; return Math.round(n * f) / f; }
function pad(n) { return String(n).padStart(2, '0'); }
// The date as it is read where the work is done, not the UTC one: a run or a study opened in the
// evening carries that day's date.
function today() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
// A set brings its own rubrics; a brief it does not bring is this skill's.
function readJudgeFile(name) {
  const own = path.join(JUDGE_DIR, name);
  return fs.readFileSync(fs.existsSync(own) ? own : path.join(DEFAULT_JUDGE_DIR, name), 'utf8');
}
const mean = (list) => (list.length ? round(list.reduce((a, b) => a + b, 0) / list.length) : null);
const notNull = (x) => x !== null && x !== undefined;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else { args[key] = next; i += 1; }
  }
  return args;
}
const opt = (args, key) => (args[key] && args[key] !== true ? String(args[key]) : null);

// ---------------------------------------------------------------- rubrics
// A config may name a reviewer set of its own with "rubric_set": a folder, relative to the config, that
// holds set.json, one rubric per role under roles/, and any of the three briefs it words differently.
// set.json names the set and maps each specialist role to the kinds of evidence it is handed:
//   { "name": "landing-page", "specialists": { "conversion": ["screens", "pages", "facts"], ... } }
// The role "user" is in every set: the person the journey is for, who walks it one screen at a time
// (roles/user.md). Everything else (what a result must hold, how scores combine) is the same for any set.
function useRubricSet(configPath) {
  if (!configPath || configPath === true) return;
  const file = path.resolve(configPath);
  let config;
  try { config = readJson(file); } catch (_) { return; } // loadConfig reports a config that cannot be read
  if (config.rubric_set === undefined) return;
  if (typeof config.rubric_set !== 'string' || !config.rubric_set.trim()) fail('rubric_set: must be the path of a folder, relative to the config');
  const dir = path.resolve(path.dirname(file), config.rubric_set);
  const setFile = path.join(dir, 'set.json');
  if (!fs.existsSync(setFile)) fail(`rubric_set: ${dir} has no set.json`);
  let set;
  try { set = readJson(setFile); } catch (e) { fail(`rubric_set: ${setFile} is not valid JSON: ${e.message}`); }
  const problems = [];
  if (typeof set.name !== 'string' || !ID_RE.test(set.name)) problems.push('"name" must be lowercase letters, digits, "-" or "_"');
  const specialists = set.specialists && typeof set.specialists === 'object' && !Array.isArray(set.specialists) ? set.specialists : {};
  if (!Object.keys(specialists).length) problems.push('"specialists" must map each specialist role to the kinds of evidence it is handed');
  for (const [role, kinds] of Object.entries(specialists)) {
    if (!/^[a-z]+$/.test(role) || role === 'user') { problems.push(`a specialist role is named in lowercase letters, and "user" is the person every set has: ${role}`); continue; }
    if (!Array.isArray(kinds) || !kinds.includes('screens') || kinds.some((k) => !EVIDENCE_ALL.includes(k))) problems.push(`${role}: its evidence must include "screens" and name only ${EVIDENCE_ALL.join(', ')}`);
    if (!fs.existsSync(path.join(dir, 'roles', `${role}.md`))) problems.push(`roles/${role}.md is missing`);
  }
  if (!fs.existsSync(path.join(dir, 'roles', 'user.md'))) problems.push('roles/user.md is missing');
  const arrangement = set.arrangement === undefined ? [] : set.arrangement;
  if (!Array.isArray(arrangement) || arrangement.some((id) => typeof id !== 'string')) problems.push('"arrangement", when given, lists the ids of the criteria that are about how a screen is arranged');
  if (problems.length) fail(`rubric_set ${dir} is invalid:\n  - ${problems.join('\n  - ')}`);
  JUDGE_DIR = dir;
  ROLES = [...Object.keys(specialists), 'user'];
  SPECIALISTS = Object.keys(specialists);
  EVIDENCE_KINDS = specialists;
  ARRANGEMENT = arrangement;
  RUBRIC_SET = set.name;
}

// One rubric per role, under roles/ of the set in use. A rubric opens with "# <title>", carries a
// "Rubric version:" line (the same in every rubric of the set), and lists its criteria as "- **ID** text".
// Called with the config's path, so that a config naming its own set is read against that set.
function loadRubric(configPath) {
  useRubricSet(configPath);
  const roles = {};
  for (const role of ROLES) {
    const file = path.join(JUDGE_DIR, 'roles', `${role}.md`);
    const text = fs.readFileSync(file, 'utf8');
    const version = (text.match(/^Rubric version:\s*(\S+)/m) || [])[1];
    if (!version) fail(`roles/${role}.md has no "Rubric version:" line`);
    const title = ((text.match(/^# (.+)$/m) || [])[1] || role).trim();
    const criteria = [...text.matchAll(/^- \*\*([A-Z][0-9]+)\*\* (.+)$/gm)].map((m) => ({ id: m[1], text: m[2].trim() }));
    if (!criteria.length) fail(`roles/${role}.md lists no criteria`);
    if (new Set(criteria.map((c) => c.id)).size !== criteria.length) fail(`roles/${role}.md: criterion ids must be unique`);
    roles[role] = { role, title, version, criteria, ids: criteria.map((c) => c.id), file };
  }
  const versions = [...new Set(ROLES.map((r) => roles[r].version))];
  if (versions.length !== 1) fail(`every rubric under ${path.join(JUDGE_DIR, 'roles')} must carry the same rubric version (found ${versions.join(', ')})`);
  const strangers = ARRANGEMENT.filter((id) => !ROLES.some((r) => roles[r].ids.includes(id)));
  if (strangers.length) fail(`"arrangement" names criteria that no rubric under ${path.join(JUDGE_DIR, 'roles')} has: ${strangers.join(', ')}`);
  const measured = [...ROLES.map((r) => path.join('roles', `${r}.md`)), ...BRIEF_FILES].map((f) => `${f}\n${readJudgeFile(f).replace(/\r\n/g, '\n')}`).join('\n');
  return { version: versions[0], sha: sha(`${measured}\nscoring\n${scoringRules()}`), roles, set: RUBRIC_SET, arrangement: ARRANGEMENT };
}

// ---------------------------------------------------------------- config
function loadConfig(configPath, rubric) {
  if (!configPath || configPath === true) fail('--config <config.json> is required');
  const file = path.resolve(configPath);
  if (!fs.existsSync(file)) fail(`config not found: ${file}`);
  const config = readJson(file);
  const home = path.dirname(file);
  const problems = [];
  if (!config.app || !config.app.name || !config.app.description) problems.push('app.name and app.description are required');
  const viewports = config.viewports || [];
  if (!viewports.length) problems.push('at least one viewport is required');
  for (const v of viewports) if (!ID_RE.test(v.id || '') || !v.width || !v.height) problems.push(`viewport needs id, width, height: ${JSON.stringify(v)}`);
  const hasViewport = (id) => viewports.some((v) => v.id === id);
  const personas = new Map((config.personas || []).map((p) => [p.id, p]));
  for (const p of personas.values()) if (p.viewport && !hasViewport(p.viewport)) problems.push(`persona ${p.id}: unknown viewport ${p.viewport}`);
  const units = config.units || [];
  if (!units.length) problems.push('at least one unit is required');
  const roleList = (list) => Array.isArray(list) && list.length > 0 && list.every((r) => ROLES.includes(r));

  const unitViewports = (u) => (u.viewports || viewports.map((v) => v.id)).map((id) => viewports.find((v) => v.id === id)).filter(Boolean);
  const stepsFor = (u, role) => (u.steps || []).filter((s) => !s.roles || s.roles.includes(role));
  const unitRoles = (u) => (u.roles || ROLES).filter((r) => stepsFor(u, r).length > 0);
  const userViewport = (u) => {
    const persona = personas.get(u.persona) || {};
    const own = unitViewports(u);
    const id = u.user_viewport || (persona.viewport && own.some((v) => v.id === persona.viewport) ? persona.viewport : (own[0] || {}).id);
    return viewports.find((v) => v.id === id);
  };

  const seen = new Set();
  for (const u of units) {
    if (!ID_RE.test(u.id || '')) problems.push(`unit id must be lowercase letters, digits, "-" or "_": ${u.id}`);
    if (seen.has(u.id)) problems.push(`duplicate unit id: ${u.id}`);
    seen.add(u.id);
    if (!personas.has(u.persona)) problems.push(`unit ${u.id}: unknown persona ${u.persona}`);
    if (!u.goal) problems.push(`unit ${u.id}: goal is required`);
    if (!Array.isArray(u.steps) || !u.steps.length) { problems.push(`unit ${u.id}: at least one step is required`); continue; }
    if (u.roles !== undefined && !roleList(u.roles)) problems.push(`unit ${u.id}: roles must list some of ${ROLES.join(', ')}`);
    for (const s of u.steps) {
      if (!ID_RE.test(s.id || '') || !s.do) problems.push(`unit ${u.id}: each step needs an id (no dots) and "do"`);
      if (s.roles !== undefined && !roleList(s.roles)) problems.push(`unit ${u.id} step ${s.id}: roles must list some of ${ROLES.join(', ')}`);
    }
    for (const v of u.viewports || []) if (!hasViewport(v)) problems.push(`unit ${u.id}: unknown viewport ${v}`);
    if (u.user_viewport && !unitViewports(u).some((v) => v.id === u.user_viewport)) problems.push(`unit ${u.id}: user_viewport must be one of the unit's viewports`);
    for (const key of ['planted', 'clean']) if (u[key] && !u.control) problems.push(`unit ${u.id}: "${key}" is only allowed on a control unit`);
    if (u.control) {
      if (!Array.isArray(u.planted) || !u.planted.length) problems.push(`control unit ${u.id}: "planted" must list at least one planted defect`);
      if (u.clean !== undefined && !Array.isArray(u.clean)) problems.push(`control unit ${u.id}: "clean" must be a list`);
      // A control entry names a role and where that role's reviewers should (planted) or should not
      // (clean) report an issue: a criterion of that role's rubric, a step, or both.
      const key = (e) => `${e.role}|${e.criterion || '*'}|${e.step || '*'}`;
      const planted = new Set((u.planted || []).map(key));
      for (const [kind, list] of [['planted', u.planted || []], ['clean', Array.isArray(u.clean) ? u.clean : []]]) {
        for (const e of list) {
          const where = `control unit ${u.id}: ${kind} entry ${e.id || JSON.stringify(e)}`;
          if (!unitRoles(u).includes(e.role)) { problems.push(`${where} needs a "role" the unit is reviewed by`); continue; }
          if (!e.criterion && !e.step) problems.push(`${where} needs a "criterion", a "step" or both`);
          if (e.criterion && !rubric.roles[e.role].ids.includes(e.criterion)) problems.push(`${where}: ${e.criterion} is not a criterion of the ${e.role} rubric`);
          if (e.step && !stepsFor(u, e.role).some((s) => s.id === e.step)) problems.push(`${where}: step ${e.step} is not one the ${e.role} reviewers see`);
          if (kind === 'clean' && planted.has(key(e))) problems.push(`${where} cannot be both planted and clean`);
        }
      }
    }
  }
  for (const key of ['judges', 'screening_judges']) {
    if (config[key] !== undefined && typeof config[key] !== 'number') {
      if (typeof config[key] !== 'object' || Array.isArray(config[key])) problems.push(`${key}: a number, or an object of numbers by role`);
      else for (const r of Object.keys(config[key])) if (!ROLES.includes(r)) problems.push(`${key}: unknown role ${r}`);
    }
  }
  if (config.combine !== undefined && !COMBINES.includes(config.combine)) problems.push(`combine: one of ${COMBINES.join(', ')}`);
  if (config.reviewer_model !== undefined && !(typeof config.reviewer_model === 'string' && config.reviewer_model.trim())) problems.push('reviewer_model: must be the name of a model to start reviewers with');
  // The project's recorded design decisions, handed to every specialist so that a choice the project
  // made on purpose is not reported as an issue. Not part of the config hash: the file grows by appending.
  const decisionsFile = typeof config.decisions === 'string' && config.decisions.trim() ? path.resolve(home, config.decisions) : null;
  if (config.decisions !== undefined && !(decisionsFile && fs.existsSync(decisionsFile) && fs.statSync(decisionsFile).isFile())) problems.push('decisions: must be the path of a file that exists, relative to the config');
  if (problems.length) fail(`config is invalid:\n  - ${problems.join('\n  - ')}`);
  // Which model plays the reviewers is part of the measurement. Unset means whatever the session uses.
  const reviewerModel = config.reviewer_model ? config.reviewer_model.trim() : null;

  const judges = {};
  for (const r of ROLES) judges[r] = typeof config.judges === 'number' ? config.judges : ((config.judges || {})[r] || DEFAULT_JUDGES);
  // Screening runs (the default) start this many reviewers per role; a confirming run (new-run --confirm)
  // starts `judges`. Unset, both are the same, so a config without it behaves as before.
  const screening = {};
  for (const r of ROLES) screening[r] = typeof config.screening_judges === 'number' ? config.screening_judges : ((config.screening_judges || {})[r] || judges[r]);
  // How a role's reviewers combine into its score for a journey: their mean, or the lowest of them.
  const combine = config.combine || 'mean';
  const controlThreshold = config.control_threshold !== undefined ? Number(config.control_threshold) : DEFAULT_CONTROL_THRESHOLD;
  const falseAlarmThreshold = config.false_alarm_threshold !== undefined ? Number(config.false_alarm_threshold) : DEFAULT_FALSE_ALARM_THRESHOLD;
  // Anything that changes what is measured or how it is combined changes this hash, and so breaks comparability.
  const configSha = sha(JSON.stringify({
    app: config.app,
    viewports,
    personas: [...personas.values()].map((p) => ({ id: p.id, description: p.description, viewport: p.viewport || null })),
    units: units.map((u) => ({
      id: u.id, persona: u.persona, goal: u.goal, weight: u.weight || 1, roles: unitRoles(u), viewports: unitViewports(u).map((v) => v.id),
      user_viewport: (userViewport(u) || {}).id || null, steps: u.steps.map((s) => ({ id: s.id, do: s.do, expect: s.expect || null, roles: s.roles || ROLES })),
      live: Boolean(u.live), control: Boolean(u.control), planted: u.planted || [], clean: u.clean || []
    })),
    judges, controlThreshold, falseAlarmThreshold, ...(reviewerModel ? { reviewerModel } : {}),
    // Only when set, so the hash of a config that does not use them is unchanged.
    ...(config.screening_judges !== undefined ? { screening } : {}), ...(config.combine !== undefined ? { combine } : {})
  }));
  // Reviewers per role a run starts: `judges` in a confirming run, `screening_judges` otherwise. A run
  // opened before runs had a mode counts as confirming, as every run did then.
  const confirming = (run) => !run || !run.meta || run.meta.mode !== 'screen';
  const wanted = (run, role) => (confirming(run) ? judges[role] : screening[role]);
  // What the orchestrator needs to start one reviewer: the prompt, and the model when the config names one.
  const starter = (dir) => ({ dir, prompt: spawnPrompt(dir), ...(reviewerModel ? { model: reviewerModel } : {}) });
  // A control unit's evidence is captured once and kept beside the config, so it is the same in every run.
  const evidenceDir = (run, u) => (u.control ? path.join(home, 'controls', u.id) : path.join(run.dir, 'evidence', u.id));
  return { file, home, config, personas, units, viewports, judges, screening, combine, confirming, wanted, controlThreshold, falseAlarmThreshold, reviewerModel, decisionsFile, starter, unitViewports, stepsFor, unitRoles, userViewport, evidenceDir, configSha };
}

function findEvidence(evidenceDir, kind, step, size, exts) {
  for (const ext of exts) {
    const rel = `${kind}/${step}.${size}${ext}`;
    if (fs.existsSync(path.join(evidenceDir, rel))) return rel;
  }
  return null;
}

// The screenshots a role needs: a specialist sees its steps at every size, the user its steps at the user's size.
function screensFor(cfg, unit, role) {
  const sizes = role === 'user' ? [cfg.userViewport(unit)] : cfg.unitViewports(unit);
  return cfg.stepsFor(unit, role).flatMap((s) => sizes.map((v) => ({ step: s.id, size: v.id })));
}

// Every screenshot a unit needs, for all of its roles.
function expectedScreens(cfg, unit) {
  const list = [];
  for (const role of cfg.unitRoles(unit)) for (const x of screensFor(cfg, unit, role)) if (!list.some((y) => y.step === x.step && y.size === x.size)) list.push(x);
  const order = (x) => [unit.steps.findIndex((s) => s.id === x.step), cfg.viewports.findIndex((v) => v.id === x.size)];
  return list.sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
}

function missingScreens(cfg, run, unit, role) {
  const dir = cfg.evidenceDir(run, unit);
  const wanted = role ? screensFor(cfg, unit, role) : expectedScreens(cfg, unit);
  return wanted.filter((x) => !findEvidence(dir, 'screens', x.step, x.size, IMAGE_EXTS)).map((x) => `screens/${x.step}.${x.size}.png`);
}

function sizesTable(viewportList) {
  const lines = ['## Screen sizes', '', '| Size | Width x height | Input |', '|---|---|---|'];
  for (const v of viewportList) lines.push(`| \`${v.id}\` | ${v.width} x ${v.height} | ${v.touch ? 'touch' : 'mouse and keyboard'} |`);
  return lines;
}

// What a specialist is told about the journey: the product, the person, the goal, its steps and the sizes.
function journeyMd(cfg, unit, role) {
  const persona = cfg.personas.get(unit.persona);
  const lines = ['# Journey', '', `**Product.** ${cfg.config.app.name}: ${cfg.config.app.description}`, '',
    `**Person.** ${persona.description}`, '', `**Goal.** ${unit.goal}`, '',
    '## Steps', '', '| Step | What the person does | What they expect to happen |', '|---|---|---|'];
  for (const s of cfg.stepsFor(unit, role)) lines.push(`| \`${s.id}\` | ${s.do} | ${s.expect || ''} |`);
  lines.push('', ...sizesTable(cfg.unitViewports(unit)));
  return lines.join('\n') + '\n';
}

function newBundleDir(tmpRoot) {
  // Neutral, random names: a path must not tell its reader which run, which round or which reviewer this
  // is. Each folder also gets a parent of its own, so that the folder next door is not another reviewer's.
  const parent = path.join(tmpRoot, crypto.randomBytes(8).toString('hex'));
  const dir = path.join(parent, `review-${crypto.randomBytes(5).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Once a result is in the run (or the reviewer is discarded) its folder goes, so a reviewer started
// later cannot come across an earlier one's work. Only folders this script made are removed.
function retireBundleDir(dir) {
  if (!dir || !/^review-[0-9a-f]{10}$/.test(path.basename(dir))) return;
  const parent = path.dirname(dir);
  fs.rmSync(/^[0-9a-f]{16}$/.test(path.basename(parent)) ? parent : dir, { recursive: true, force: true });
}

function copyEvidence(evidenceDir, dir, stepIds, sizeIds, kinds = ['screens', 'pages', 'facts']) {
  for (const kind of kinds) {
    const src = path.join(evidenceDir, kind);
    if (!fs.existsSync(src)) continue;
    const wanted = fs.readdirSync(src).filter((f) => stepIds.some((s) => sizeIds.some((v) => f.startsWith(`${s}.${v}.`))));
    if (!wanted.length) continue;
    fs.mkdirSync(path.join(dir, kind), { recursive: true });
    for (const f of wanted) fs.copyFileSync(path.join(src, f), path.join(dir, kind, f));
  }
}

function loadRun(runArg, flag = '--run') {
  if (!runArg || runArg === true) fail(`${flag} <run-dir> is required`);
  const dir = path.resolve(runArg);
  const file = path.join(dir, 'run.json');
  if (!fs.existsSync(file)) fail(`not a run directory (no run.json): ${dir}`);
  const bundlesFile = path.join(dir, 'bundles.json');
  return { dir, meta: readJson(file), bundlesFile, bundles: fs.existsSync(bundlesFile) ? readJson(bundlesFile) : [] };
}

function tmpRootFor(args) { return path.resolve(opt(args, 'tmp') || os.tmpdir()); }

function accessText(cfg, unit) {
  const live = Boolean(unit.live && cfg.config.live && cfg.config.live.base_url);
  return {
    block: live
      ? `## The running product\n\nThe product is also running at ${cfg.config.live.base_url}. ${cfg.config.live.access_note || ''}\nUse it for what still images cannot show: keyboard focus, error messages, responses to actions.\nStay inside this journey and do not change or delete anything beyond what its steps require.`
      : '',
    suffix: live ? ' and the running product at that address' : ''
  };
}

// ---------------------------------------------------------------- new-run
function cmdNewRun(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  let commit = opt(args, 'commit');
  if (!commit) {
    try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: cfg.home, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (_) { commit = 'nocommit'; }
  }
  const date = opt(args, 'date') || today();
  const runsDir = path.join(cfg.home, 'runs');
  let runId = `${date.replace(/-/g, '')}-${commit}`;
  for (let n = 2; fs.existsSync(path.join(runsDir, runId)); n += 1) runId = `${date.replace(/-/g, '')}-${commit}-${n}`;
  const runDir = path.join(runsDir, runId);
  const run = { dir: runDir };
  // The decisions are copied into the run once, so that every reviewer of the run is handed the same
  // file, whatever happens to the project's own copy meanwhile.
  let decisionsSha = null;
  if (cfg.decisionsFile) {
    const body = fs.readFileSync(cfg.decisionsFile, 'utf8');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'decisions.md'), body);
    decisionsSha = sha(body.replace(/\r\n/g, '\n'));
  }
  const expected = {};
  const controlsMissing = {};
  for (const u of cfg.units) {
    if (u.control) {
      const missing = missingScreens(cfg, run, u, null);
      if (missing.length) controlsMissing[u.id] = missing;
      continue;
    }
    const ev = path.join(runDir, 'evidence', u.id);
    for (const kind of ['screens', 'pages', 'facts']) fs.mkdirSync(path.join(ev, kind), { recursive: true });
    expected[u.id] = expectedScreens(cfg, u).map((x) => `screens/${x.step}.${x.size}.png`);
  }
  // Screening is the default only when the config sets screening_judges; otherwise every run confirms, as before.
  const mode = args.confirm || cfg.config.screening_judges === undefined ? 'confirm' : 'screen';
  writeJson(path.join(runDir, 'run.json'), { run_id: runId, date, created_at: new Date().toISOString(), commit, mode, rubric_version: rubric.version, rubric_sha: rubric.sha, ...(rubric.set ? { rubric_set: rubric.set } : {}), config_sha: cfg.configSha, ...(decisionsSha ? { decisions_sha: decisionsSha } : {}), units: cfg.units.map((u) => u.id) });
  // A screening run reviews the journeys only; a confirming run adds the control units at `judges` per role.
  const count = (per, withControls) => cfg.units.filter((u) => withControls || !u.control).reduce((n, u) => n + cfg.unitRoles(u).reduce((m, r) => m + per[r], 0), 0);
  const reviewers = mode === 'confirm' ? count(cfg.judges, true) : count(cfg.screening, false);
  const out = { run_dir: runDir, run_id: runId, mode, reviewers_per_full_run: reviewers, reviewers_per_screening_run: count(cfg.screening, false), reviewers_per_confirming_run: count(cfg.judges, true), capture: expected, note: 'Also save pages/<step>.<size>.txt and facts/<step>.<size>.json beside each screenshot where you can.' };
  if (decisionsSha) out.decisions = `${cfg.decisionsFile} copied into the run (${decisionsSha}); the specialists are handed it`;
  if (!cfg.units.some((u) => u.control)) out.no_control_set = 'The config has no control unit, so whether the reviewers are too kind or too harsh will not be measured in this run.';
  if (Object.keys(controlsMissing).length) out.controls_missing = { where: path.join(cfg.home, 'controls'), files: controlsMissing };
  console.log(JSON.stringify(out, null, 2));
}

// ---------------------------------------------------------------- bundle
// What every specialist folder holds, whatever it is for: the brief, the role's rubric, the journey, the
// project's decisions where the run has them, and the evidence the role is handed.
function fillSpecialistDir(cfg, rubric, run, unit, role, dir, briefFile) {
  const access = accessText(cfg, unit);
  const readme = readJudgeFile(briefFile)
    .replace('{{ROLE_TITLE}}', () => rubric.roles[role].title.replace(/ rubric$/i, '').toLowerCase())
    .replace('{{ACCESS_BLOCK}}', () => access.block)
    .replace('{{ACCESS_SUFFIX}}', () => access.suffix);
  fs.writeFileSync(path.join(dir, 'README.md'), readme);
  fs.copyFileSync(rubric.roles[role].file, path.join(dir, 'rubric.md'));
  fs.writeFileSync(path.join(dir, 'journey.md'), journeyMd(cfg, unit, role));
  const decisions = path.join(run.dir, 'decisions.md');
  if (fs.existsSync(decisions)) fs.copyFileSync(decisions, path.join(dir, 'decisions.md'));
  copyEvidence(cfg.evidenceDir(run, unit), dir, cfg.stepsFor(unit, role).map((s) => s.id), cfg.unitViewports(unit).map((v) => v.id), EVIDENCE_KINDS[role]);
}

function buildSpecialistBundle(cfg, rubric, run, unit, role, judge, tmpRoot) {
  const dir = newBundleDir(tmpRoot);
  fillSpecialistDir(cfg, rubric, run, unit, role, dir, 'reviewer-brief.md');
  return { kind: 'judge', role, unit: unit.id, judge, dir };
}

// A folder for a second look at one issue: what a reviewer of that role is handed, and the claim. It
// says nothing of who made the claim or what else was reported.
function buildCheckBundle(cfg, rubric, run, unit, issue, tmpRoot) {
  const dir = newBundleDir(tmpRoot);
  fillSpecialistDir(cfg, rubric, run, unit, issue.role, dir, 'check-brief.md');
  const criterion = rubric.roles[issue.role].criteria.find((c) => c.id === issue.criterion);
  fs.writeFileSync(path.join(dir, 'claim.md'), [
    '# The claim', '',
    '| | |', '|---|---|',
    `| Criterion | \`${issue.criterion}\` ${criterion ? cell(criterion.text) : ''} |`,
    `| Severity claimed | \`${issue.severity}\` |`,
    `| Step | ${issue.step ? `\`${issue.step}\`` : 'every step'} |`,
    `| Screen size | ${issue.size ? `\`${issue.size}\`` : 'every size'} |`, '',
    `**The problem, as claimed.** ${issue.statement}`, '',
    ...(issue.impact ? [`**What it is said to cost the person.** ${issue.impact}`, ''] : []),
    `**Files cited.** ${issue.evidence.map((e) => `\`${e}\``).join(', ')}`, ''
  ].join('\n'));
  return { issue: issue.id, unit: unit.id, role: issue.role, severity: issue.severity, dir };
}

// A user reviewer gets only what the person would have: the screens, in order, on their own device,
// under names that give nothing away, with each step saying only how they got there.
function buildUserBundle(cfg, rubric, run, unit, judge, tmpRoot) {
  const dir = newBundleDir(tmpRoot);
  const steps = cfg.stepsFor(unit, 'user');
  const viewport = cfg.userViewport(unit);
  const persona = cfg.personas.get(unit.persona);
  const access = accessText(cfg, unit);
  const readme = readJudgeFile('user-brief.md')
    .replace('{{STEP_COUNT}}', () => String(steps.length))
    .replace('{{ACCESS_BLOCK}}', () => access.block)
    .replace('{{ACCESS_SUFFIX}}', () => access.suffix);
  fs.writeFileSync(path.join(dir, 'README.md'), readme);
  fs.copyFileSync(rubric.roles.user.file, path.join(dir, 'rubric.md'));
  fs.writeFileSync(path.join(dir, 'start.md'), [
    '# Where you start', '',
    `**The product.** ${cfg.config.app.name}: ${cfg.config.app.description}`, '',
    `**Who you are.** ${persona.description}`, '',
    `**What you want to do.** ${unit.goal}`, '',
    `**What you are using.** ${viewport.touch ? 'A touch screen' : 'A screen with a mouse and keyboard'}, ${viewport.width} by ${viewport.height} pixels.`, '',
    'Begin with `steps/step-01.md`.', ''
  ].join('\n'));
  fs.mkdirSync(path.join(dir, 'steps'));
  fs.mkdirSync(path.join(dir, 'screens'));
  const evidenceDir = cfg.evidenceDir(run, unit);
  const map = steps.map((s, i) => {
    const n = pad(i + 1);
    const source = findEvidence(evidenceDir, 'screens', s.id, viewport.id, IMAGE_EXTS);
    const shown = `screens/screen-${n}${source ? path.extname(source) : '.png'}`;
    if (source) fs.copyFileSync(path.join(evidenceDir, source), path.join(dir, shown));
    const last = i === steps.length - 1;
    fs.writeFileSync(path.join(dir, 'steps', `step-${n}.md`), [
      `# Step ${i + 1} of ${steps.length}`, '',
      `**${i === 0 ? 'Where you begin' : 'How you got here'}.** ${s.do}`, '',
      `Now look at \`${shown}\`. That is what is in front of you.`, '',
      `Write down your answers for this step before you open anything else.${last ? ' This is the last step.' : ` When you have, go on to \`steps/step-${pad(i + 2)}.md\`.`}`, ''
    ].join('\n'));
    return { step: s.id, source: source || `screens/${s.id}.${viewport.id}.png`, shown };
  });
  return { kind: 'judge', role: 'user', unit: unit.id, judge, dir, viewport: viewport.id, steps: map };
}

function cmdBundle(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const run = loadRun(args.run);
  const tmpRoot = tmpRootFor(args);
  // A screening run never reviews the control units: they measure the reviewers of a confirming run.
  const units = (opt(args, 'unit') ? cfg.units.filter((u) => u.id === args.unit) : cfg.units).filter((u) => cfg.confirming(run) || !u.control);
  if (!units.length) fail(opt(args, 'unit') && cfg.units.some((u) => u.id === args.unit) ? `${args.unit} is a control unit: it is reviewed only in a confirming run (new-run --confirm)` : `no such unit: ${args.unit}`);
  if (opt(args, 'role') && !ROLES.includes(args.role)) fail(`--role must be one of ${ROLES.join(', ')}`);
  const out = [];
  for (const unit of units) {
    for (const role of cfg.unitRoles(unit).filter((r) => !opt(args, 'role') || r === args.role)) {
      const missing = missingScreens(cfg, run, unit, role);
      if (missing.length && !args['allow-missing']) fail(`unit ${unit.id} is missing screenshots in ${cfg.evidenceDir(run, unit)} (pass --allow-missing to bundle anyway):\n  - ${missing.join('\n  - ')}`);
      const mine = run.bundles.filter((b) => b.unit === unit.id && b.role === role);
      const active = mine.filter((b) => !b.discarded).length;
      const lastIndex = mine.reduce((m, b) => Math.max(m, b.judge), 0);
      // With no --judges, top the unit up to the configured number, so a discarded reviewer is simply replaced.
      const wanted = opt(args, 'judges') ? Number(args.judges) : Math.max(cfg.wanted(run, role) - active, 0);
      for (let k = 1; k <= wanted; k += 1) {
        const bundle = role === 'user'
          ? buildUserBundle(cfg, rubric, run, unit, lastIndex + k, tmpRoot)
          : buildSpecialistBundle(cfg, rubric, run, unit, role, lastIndex + k, tmpRoot);
        run.bundles.push(bundle);
        out.push({ unit: unit.id, role, judge: bundle.judge, ...cfg.starter(bundle.dir) });
      }
    }
  }
  writeJson(run.bundlesFile, run.bundles);
  console.log(JSON.stringify(out, null, 2));
}

// ---------------------------------------------------------------- validation
const isObject = (x) => x && typeof x === 'object' && !Array.isArray(x);
const text = (x) => typeof x === 'string' && x.trim().length > 0;
const wholeScore = (x) => Number.isInteger(x) && x >= 0 && x <= 100;
function evidenceOk(list, dir) {
  return Array.isArray(list) && list.length > 0 && list.every((rel) => typeof rel === 'string' && !rel.includes('..') && fs.existsSync(path.join(dir, rel)));
}

function validateSpecialist(j, criteria, stepIds, sizeIds, dir) {
  if (!isObject(j)) return ['judgment.json is not a JSON object'];
  const errors = [];
  if (!wholeScore(j.score)) errors.push('score must be a whole number from 0 to 100');
  if (!text(j.reason)) errors.push('reason is required');
  if (!Array.isArray(j.issues)) errors.push('issues must be an array');
  const issues = Array.isArray(j.issues) ? j.issues : [];
  if (j.strengths !== undefined && !(Array.isArray(j.strengths) && j.strengths.every((s) => typeof s === 'string'))) errors.push('strengths must be a list of sentences');
  issues.forEach((f, i) => {
    const tag = `issue ${i + 1}`;
    if (!isObject(f)) { errors.push(`${tag}: must be an object`); return; }
    if (!criteria.includes(f.criterion)) errors.push(`${tag}: criterion must be one of ${criteria.join(', ')}`);
    if (!SEVERITIES.includes(f.severity)) errors.push(`${tag}: severity must be one of ${SEVERITIES.join(', ')}`);
    if (notNull(f.step) && !stepIds.includes(f.step)) errors.push(`${tag}: step ${f.step} is not a step of this journey`);
    if (notNull(f.size) && !sizeIds.includes(f.size)) errors.push(`${tag}: size ${f.size} is not a screen size of this journey`);
    if (!text(f.problem)) errors.push(`${tag}: problem is required`);
    if (!evidenceOk(f.evidence, dir)) errors.push(`${tag}: evidence must cite at least one file that exists in the folder`);
  });
  if (wholeScore(j.score) && j.score < ISSUE_BELOW && !issues.length) errors.push(`a score below ${ISSUE_BELOW} needs at least one issue that says what cost the points`);
  return errors;
}

function validateUser(j, stepCount, kinds, dir) {
  if (!isObject(j)) return ['judgment.json is not a JSON object'];
  const errors = [];
  if (!Array.isArray(j.steps) || j.steps.length !== stepCount) return [`steps must be an array with one entry for each of the ${stepCount} steps`];
  let trouble = 0;
  j.steps.forEach((s, i) => {
    const tag = `step ${i + 1}`;
    if (!isObject(s)) { errors.push(`${tag}: must be an object`); return; }
    if (s.step !== i + 1) errors.push(`${tag}: "step" must be ${i + 1}`);
    if (!text(s.saw)) errors.push(`${tag}: saw is required`);
    if (!OUTCOMES.includes(s.outcome)) errors.push(`${tag}: outcome must be one of ${OUTCOMES.join(', ')}`);
    if (i < stepCount - 1 && !text(s.next)) errors.push(`${tag}: next is required`);
    if (s.good !== undefined && !Array.isArray(s.good)) errors.push(`${tag}: good must be a list`);
    const list = Array.isArray(s.trouble) ? s.trouble : [];
    if (s.trouble !== undefined && !Array.isArray(s.trouble)) errors.push(`${tag}: trouble must be a list`);
    list.forEach((m, k) => {
      if (!isObject(m) || !kinds.includes(m.kind)) { errors.push(`${tag} trouble ${k + 1}: kind must be one of ${kinds.join(', ')}`); return; }
      if (!text(m.what)) errors.push(`${tag} trouble ${k + 1}: what is required`);
      if (!evidenceOk(m.evidence, dir)) errors.push(`${tag} trouble ${k + 1}: evidence must name at least one screenshot that exists in the folder`);
    });
    trouble += list.length;
    if (OUTCOMES.includes(s.outcome) && s.outcome !== 'smooth' && !list.length) errors.push(`${tag}: an outcome other than smooth needs trouble that says why`);
  });
  if (!(j.finished in FINISHED_CAP)) errors.push(`finished must be one of ${Object.keys(FINISHED_CAP).join(', ')}`);
  if (!wholeScore(j.score)) errors.push('score must be a whole number from 0 to 100');
  if (!text(j.reason)) errors.push('reason is required');
  if (wholeScore(j.score) && j.score < ISSUE_BELOW && !trouble) errors.push(`a score below ${ISSUE_BELOW} needs at least one piece of trouble that says what cost the points`);
  return errors;
}

function validateVerdict(v) {
  if (!isObject(v)) return ['verdict.json is not a JSON object'];
  const errors = [];
  if (!HOLDS.includes(v.holds)) errors.push(`holds must be one of ${HOLDS.join(', ')}`);
  if (![...SEVERITIES, 'none'].includes(v.severity)) errors.push(`severity must be one of ${SEVERITIES.join(', ')}, or none`);
  if ((v.holds === 'no') !== (v.severity === 'none')) errors.push('severity is "none" when, and only when, holds is "no"');
  if (!text(v.reason)) errors.push('reason is required');
  return errors;
}

// ---------------------------------------------------------------- collect
function bundleFiles(run, b) {
  const dest = path.join(run.dir, 'judgments', b.unit, `${b.role}-${b.judge}.json`);
  return { src: path.join(b.dir, 'judgment.json'), dest, stored: fs.existsSync(dest) };
}

function cmdCollect(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const run = loadRun(args.run);
  const report = [];
  for (const b of run.bundles) {
    const unit = cfg.units.find((u) => u.id === b.unit);
    if (!unit || b.discarded) continue;
    const note = (status, extra = {}) => report.push({ unit: b.unit, role: b.role, judge: b.judge, status, ...extra });
    const { src, dest, stored } = bundleFiles(run, b);
    if (stored) { retireBundleDir(b.dir); note('collected'); continue; }
    if (!fs.existsSync(src)) { note('missing', { dir: b.dir }); continue; }
    let parsed;
    try { parsed = readJson(src); } catch (e) { note('invalid', { dir: b.dir, errors: [`judgment.json is not valid JSON: ${e.message}`] }); continue; }
    if (b.role === 'user') {
      const errors = validateUser(parsed, b.steps.length, rubric.roles.user.ids, b.dir);
      if (errors.length) { note('invalid', { dir: b.dir, errors }); continue; }
      // Put the real step ids and file names back, so the stored report lines up with the evidence.
      const original = (rel) => { const hit = b.steps.find((s) => s.shown === String(rel).replace(/\\/g, '/')); return hit ? hit.source : rel; };
      writeJson(dest, {
        viewport: b.viewport,
        steps: parsed.steps.map((s, i) => ({
          step: b.steps[i].step, screen: b.steps[i].source, saw: s.saw, outcome: s.outcome, next: s.next || '', good: s.good || [],
          trouble: (s.trouble || []).map((m) => ({ kind: m.kind, what: m.what, evidence: m.evidence.map(original) }))
        })),
        finished: parsed.finished, score: parsed.score, reason: parsed.reason
      });
    } else {
      const errors = validateSpecialist(parsed, rubric.roles[b.role].ids, cfg.stepsFor(unit, b.role).map((s) => s.id), cfg.unitViewports(unit).map((v) => v.id), b.dir);
      if (errors.length) { note('invalid', { dir: b.dir, errors }); continue; }
      writeJson(dest, parsed);
    }
    retireBundleDir(b.dir);
    note('collected');
  }
  // Second looks (challenge): one verdict per issue, kept under <run>/checks/.
  const checks = loadChecks(run);
  for (const c of checks.list) {
    if (c.discarded) continue;
    const note = (status, extra = {}) => report.push({ check: c.issue, unit: c.unit, role: c.role, status, ...extra });
    const dest = verdictFile(run, c.issue);
    if (fs.existsSync(dest)) { retireBundleDir(c.dir); note('collected'); continue; }
    const src = path.join(c.dir, 'verdict.json');
    if (!fs.existsSync(src)) { note('missing', { dir: c.dir }); continue; }
    let parsed;
    try { parsed = readJson(src); } catch (e) { note('invalid', { dir: c.dir, errors: [`verdict.json is not valid JSON: ${e.message}`] }); continue; }
    const errors = validateVerdict(parsed);
    if (errors.length) { note('invalid', { dir: c.dir, errors }); continue; }
    writeJson(dest, { issue: c.issue, unit: c.unit, role: c.role, reported: c.severity, holds: parsed.holds, severity: parsed.severity, reason: parsed.reason });
    retireBundleDir(c.dir);
    note('collected');
  }
  // --discard-bad retires every reviewer whose result is missing or invalid. A discarded reviewer is never
  // asked again: the next `bundle` (or `challenge`) starts a replacement in a new folder.
  if (args['discard-bad']) {
    for (const r of report.filter((x) => x.status !== 'collected')) {
      (run.bundles.find((x) => x.dir === r.dir) || checks.list.find((x) => x.dir === r.dir)).discarded = true;
      retireBundleDir(r.dir);
      r.status = 'discarded';
    }
  }
  writeJson(run.bundlesFile, run.bundles);
  if (checks.list.length) writeJson(checks.file, checks.list);
  console.log(JSON.stringify(report, null, 2));
  if (report.some((r) => r.status === 'missing' || r.status === 'invalid')) process.exitCode = 2;
}

// ---------------------------------------------------------------- status
// Where a run stands and what to do next. Reads only; safe to call at any time, in any session.
function cmdStatus(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const run = loadRun(args.run);
  const only = opt(args, 'unit');
  const inScope = (id) => !only || id === only;
  const live = run.bundles.filter((b) => !b.discarded && inScope(b.unit));
  const waiting = live.filter((b) => !bundleFiles(run, b).stored).map((b) => ({ unit: b.unit, role: b.role, judge: b.judge, result_written: fs.existsSync(bundleFiles(run, b).src), ...cfg.starter(b.dir) }));
  const units = cfg.units.filter((u) => inScope(u.id) && (cfg.confirming(run) || !u.control)).map((unit) => {
    const roles = {};
    for (const role of cfg.unitRoles(unit)) {
      const mine = live.filter((b) => b.unit === unit.id && b.role === role);
      roles[role] = { wanted: cfg.wanted(run, role), collected: mine.filter((b) => bundleFiles(run, b).stored).length, waiting: mine.filter((b) => !bundleFiles(run, b).stored).length, to_start: Math.max(cfg.wanted(run, role) - mine.length, 0) };
    }
    const missing = missingScreens(cfg, run, unit, null);
    const started = Object.values(roles).some((r) => r.collected + r.waiting > 0);
    const all = Object.values(roles).every((r) => r.collected >= r.wanted);
    const state = !started && missing.length ? 'not captured' : !started ? 'captured, no reviewers yet' : !all ? 'reviewers outstanding' : 'ready to score';
    return { unit: unit.id, ...(unit.control ? { control: true } : {}), state, screenshots_missing: missing.length, roles };
  });
  // Second looks: folders waiting for a verdict, and serious issues one reviewer alone reported that
  // have neither a verdict nor a folder yet.
  const verdicts = loadVerdicts(run);
  const checks = loadChecks(run).list.filter((c) => !c.discarded && inScope(c.unit));
  const checksWaiting = checks.filter((c) => !verdicts[c.issue]).map((c) => ({ check: c.issue, unit: c.unit, role: c.role, result_written: fs.existsSync(path.join(c.dir, 'verdict.json')), ...cfg.starter(c.dir) }));
  const unchecked = loneSerious(cfg, run).filter((f) => inScope(f.unit) && !verdicts[f.id] && !checks.some((c) => c.issue === f.id));
  const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
  const newest = [...walk(path.join(run.dir, 'judgments')), ...walk(path.join(run.dir, 'checks'))].reduce((m, f) => Math.max(m, fs.statSync(f).mtimeMs), 0);
  const cardFile = path.join(run.dir, 'scorecard.json');
  const scored = fs.existsSync(cardFile) && fs.statSync(cardFile).mtimeMs >= newest;
  const next = [];
  const stale = run.meta.rubric_sha !== rubric.sha ? 'a rubric, a brief or the scoring rules' : run.meta.config_sha !== cfg.configSha ? 'the config' : null;
  if (stale) next.push(`This run was opened under a different yardstick (${stale} changed since). It cannot be scored: open a new run with new-run.`);
  else {
    const written = waiting.filter((w) => w.result_written).length;
    const silent = waiting.length - written;
    const active = units.filter((u) => u.state !== 'not captured' && u.state !== 'captured, no reviewers yet');
    const toStart = active.reduce((n, u) => n + Object.values(u.roles).reduce((m, r) => m + r.to_start, 0), 0);
    if (written) next.push(`${written} reviewer folder(s) hold a result not yet taken into the run: run collect.`);
    if (silent) next.push(`${silent} reviewer folder(s) have no result yet (listed under "waiting"). If their agents are still running in this session, wait for them. If this is a new session they are gone: run collect --discard-bad, then bundle again, and start one fresh agent per entry printed.`);
    if (toStart) next.push(`${toStart} reviewer(s) still to start for journeys already under review: run bundle and start one fresh agent per entry printed.`);
    const idle = units.filter((u) => u.state === 'captured, no reviewers yet' || u.state === 'not captured');
    if (idle.length && !active.length) next.push(idle.some((u) => u.state === 'not captured') ? 'Nothing is under review. Capture the evidence (capture.cjs), then run bundle.' : 'Evidence is in place and nothing is under review: run bundle and start one fresh agent per entry printed.');
    const verdictsWritten = checksWaiting.filter((w) => w.result_written).length;
    if (verdictsWritten) next.push(`${verdictsWritten} second-look folder(s) hold a verdict not yet taken into the run: run collect.`);
    if (checksWaiting.length - verdictsWritten) next.push(`${checksWaiting.length - verdictsWritten} second-look folder(s) have no verdict yet (listed under "second_looks"). If their agents are still running in this session, wait for them. If this is a new session they are gone: run collect --discard-bad, then challenge again.`);
    const second = `${unchecked.length} major or blocker issue(s) rest on one reviewer's word`;
    if (active.length && active.every((u) => u.state === 'ready to score') && !waiting.length && !checksWaiting.length) {
      next.push(!scored
        ? (unchecked.length ? `Every result is in, and ${second}: run challenge, start one fresh agent per entry printed, run collect, then run score.` : 'Every result is in: run score.')
        : unchecked.length ? `Scored, but ${second} and were counted without a second look: run challenge, start one fresh agent per entry printed, run collect, then run score --rescore.`
          : 'Scored and up to date: read scorecard.md. Any role below target, or whose reviewers disagree, is not done: fix the top of the fix order, commit, run regress on the new capture, and review again in a new run with fresh reviewers.');
    }
  }
  console.log(JSON.stringify({ run_id: run.meta.run_id, commit: run.meta.commit, scored, next, units, waiting, second_looks: { still_to_start: unchecked.map((f) => f.id), waiting: checksWaiting } }, null, 2));
}

// ---------------------------------------------------------------- scoring
// Whether the reviewers of one role disagree: their highest and lowest counted scores are
// CONTESTED_SPREAD or more apart. A role whose reviewers disagree is not at target, whatever its average.
function disagree(scores) {
  return scores.length > 1 && Math.max(...scores) - Math.min(...scores) >= CONTESTED_SPREAD;
}

function loadJudgments(run, unit) {
  const dir = path.join(run.dir, 'judgments', unit.id);
  if (!fs.existsSync(dir)) return [];
  const re = /^([a-z]+)-(\d+)\.json$/;
  return fs.readdirSync(dir).filter((f) => re.test(f) && ROLES.includes(f.match(re)[1]))
    .map((f) => ({ role: f.match(re)[1], judge: Number(f.match(re)[2]), data: readJson(path.join(dir, f)) }))
    .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.judge - b.judge);
}

// A second look at one issue (see challenge): whether it holds, and how serious it is. One file per
// issue under <run>/checks/, written by collect.
function loadVerdicts(run) {
  const dir = path.join(run.dir, 'checks');
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const v = readJson(path.join(dir, f));
    if (v && v.issue) out[v.issue] = v;
  }
  return out;
}
const verdictFile = (run, issueId) => path.join(run.dir, 'checks', `${issueId}.json`);
function loadChecks(run) {
  const file = path.join(run.dir, 'check-bundles.json');
  return { file, list: fs.existsSync(file) ? readJson(file) : [] };
}
const worstOf = (issues) => issues.reduce((s, f) => (s === null || SEVERITY_WEIGHT[f.severity] > SEVERITY_WEIGHT[s] ? f.severity : s), null);

// One reviewer's result: the issues that stand, the score it gave, and the score that counts: the score
// given, held to the ceiling its standing issues set. `verdicts` are second looks at single issues: one
// can leave an issue as it was, lower it, or find it is not there. It never raises one.
function reviewerResult(unit, j, verdicts = {}) {
  const base = { unit: unit.id, role: j.role, judge: j.judge };
  let reported;
  let cap;
  let capBecause = null;
  if (j.role === 'user') {
    reported = j.data.steps.flatMap((s, i) => s.trouble.map((m, k) => ({
      ...base, id: `${unit.id}.${j.role}${j.judge}.s${i + 1}.t${k + 1}`, criterion: m.kind, severity: OUTCOME_SEVERITY[s.outcome],
      step: s.step, size: j.data.viewport, statement: m.what, evidence: m.evidence
    })));
    cap = FINISHED_CAP[j.data.finished];
    if (cap < 100) capBecause = `finished: ${j.data.finished}`;
  } else {
    reported = (j.data.issues || []).map((f, i) => ({
      ...base, id: `${unit.id}.${j.role}${j.judge}.i${i + 1}`, criterion: f.criterion, severity: f.severity, step: f.step || null, size: f.size || null,
      statement: f.problem, impact: f.impact, fix: f.fix, evidence: f.evidence
    }));
    cap = 100;
  }
  const issues = [];
  const refuted = [];
  for (const f of reported) {
    const v = verdicts[f.id];
    if (!v) { issues.push(f); continue; }
    const second = { holds: v.holds, severity: v.severity, reason: v.reason };
    if (v.severity === 'none') { refuted.push({ ...f, second_look: second }); continue; }
    const lowered = SEVERITY_WEIGHT[v.severity] < SEVERITY_WEIGHT[f.severity];
    issues.push({ ...f, ...(lowered ? { severity: v.severity, reported: f.severity } : {}), second_look: second });
  }
  for (const f of issues) if (CAP[f.severity] < cap) { cap = CAP[f.severity]; capBecause = `a ${f.severity} issue`; }
  const given = j.data.score;
  let counted = Math.min(given, cap);
  let rebased = null;
  // The reviewer chose its score with its most serious issue in mind. When a second look lowers or
  // removes that issue, the score is counted at no less than the anchor for what still stands.
  const was = worstOf(reported);
  const now = worstOf(issues);
  if (was !== now) {
    const minors = issues.filter((f) => f.severity === 'minor').length;
    const anchor = now === 'major' ? REBASE.major
      : now === 'minor' ? (minors === 1 ? REBASE.one_minor : minors <= 3 ? REBASE.two_or_three_minors : REBASE.four_or_more_minors)
        : REBASE.nothing_or_polish;
    const again = Math.min(Math.max(given, anchor), cap);
    if (again !== counted) rebased = { from: counted, because: `its most serious issue was a ${was}; after a second look ${now ? `the most serious left is a ${now}` : 'no issue is left'}` };
    counted = again;
  }
  return { ...base, given, counted, ceiling: cap, capped: given > cap ? capBecause : null, rebased, reason: j.data.reason, issues, refuted, strengths: j.data.strengths || [] };
}

function scoreUnit(cfg, run, unit, verdicts = {}) {
  const results = loadJudgments(run, unit).filter((j) => cfg.unitRoles(unit).includes(j.role)).map((j) => reviewerResult(unit, j, verdicts));
  const roles = {};
  for (const role of cfg.unitRoles(unit)) {
    const mine = results.filter((r) => r.role === role);
    if (!mine.length) { roles[role] = { score: null, raw: [], given: [], contested: false, judges: 0 }; continue; }
    const counted = mine.map((r) => r.counted);
    const average = mean(counted);
    // mean: the reviewers' counted scores, averaged. floor: the same average, held to the lowest ceiling
    // any one of them set, so that one reviewer's standing major or blocker is not averaged away.
    const ceiling = Math.min(...mine.map((r) => r.ceiling));
    const held = cfg.combine === 'floor' && ceiling < average;
    roles[role] = { score: held ? ceiling : average, raw: counted, given: mine.map((r) => r.given), contested: disagree(counted), judges: mine.length, ...(held ? { held_to: ceiling } : {}) };
  }
  const scored = Object.values(roles).filter((r) => r.score !== null).map((r) => r.score);
  return { id: unit.id, weight: unit.weight || 1, control: Boolean(unit.control), overall: mean(scored), roles, results };
}

// Issues that rest on one reviewer's word: a major or a blocker that a specialist reported and that no
// other reviewer of the same journey reported. Each is given a second look (challenge) before it holds
// a score down. Grouped as the fix order groups them, from the issues as they were reported.
function loneSerious(cfg, run) {
  const issues = cfg.units.filter((u) => !u.control)
    .flatMap((unit) => loadJudgments(run, unit).filter((j) => cfg.unitRoles(unit).includes(j.role)).flatMap((j) => reviewerResult(unit, j).issues))
    .map((f) => ({ ...f, check: f.criterion }));
  const clustersFile = path.join(run.dir, 'clusters.json');
  const lone = [];
  for (const g of groupFindings(issues, fs.existsSync(clustersFile) ? readJson(clustersFile) : {})) {
    for (const f of g.members) {
      if (f.role === 'user' || SEVERITY_WEIGHT[f.severity] < SEVERITY_WEIGHT.major) continue;
      const reporters = new Set(g.members.filter((m) => m.unit === f.unit).map((m) => `${m.role}.${m.judge}`));
      if (reporters.size === 1) lone.push(f);
    }
  }
  return lone.sort((a, b) => a.id.localeCompare(b.id));
}

// How strict the reviewers were, measured on the control screens: the share of planted defects they
// reported (too low: the reviewers are too kind) and the share of things known to be right that they
// reported as wrong (too high: too harsh). This measures the reviewers, not the product.
function measureSensitivity(cfg, unitResults) {
  const matches = (issue, e) => (!e.criterion || issue.criterion === e.criterion) && (!e.step || !issue.step || issue.step === e.step);
  const blank = () => ({ planted: 0, answers: 0, caught: 0, clean: 0, clean_answers: 0, false_alarms: 0 });
  const total = blank();
  const byRole = {};
  const missed = [];
  const alarmed = [];
  for (const unit of cfg.units.filter((u) => u.control)) {
    const res = unitResults[unit.id];
    for (const [kind, list] of [['planted', unit.planted || []], ['clean', unit.clean || []]]) {
      for (const e of list) {
        const reviewers = res.results.filter((r) => r.role === e.role);
        if (!reviewers.length) continue;
        const hits = reviewers.filter((r) => r.issues.some((i) => matches(i, e))).length;
        const t = (byRole[e.role] = byRole[e.role] || blank());
        for (const acc of [t, total]) {
          if (kind === 'planted') { acc.planted += 1; acc.answers += reviewers.length; acc.caught += hits; } else { acc.clean += 1; acc.clean_answers += reviewers.length; acc.false_alarms += hits; }
        }
        const name = e.id || `${e.role} ${e.criterion || ''} ${e.step || ''}`.trim();
        if (kind === 'planted' && hits * 2 < reviewers.length) missed.push({ unit: unit.id, role: e.role, planted: name, caught_by: hits, of: reviewers.length });
        if (kind === 'clean' && hits * 2 > reviewers.length) alarmed.push({ unit: unit.id, role: e.role, clean: name, flagged_by: hits, of: reviewers.length });
      }
    }
  }
  const rates = (t) => ({ ...t, rate: t.answers ? round(t.caught / t.answers, 2) : null, false_alarm_rate: t.clean_answers ? round(t.false_alarms / t.clean_answers, 2) : null });
  if (!total.answers && !total.clean_answers) return null;
  return { ...rates(total), by_role: Object.fromEntries(Object.entries(byRole).map(([r, t]) => [r, rates(t)])), missed, alarmed };
}

// Reviewers describe one problem in different words, and several reviewers describe it once each.
// This groups issues that are about the same thing, by the distinctive words their statements share,
// so the fix order and the counts show each problem once. It never changes a score.
// `manual` (clusters.json: label -> issue ids) overrides the grouping for the ids it names.
const COMMON_WORDS = new Set('the and for that this with not but are was were has have had its from they them their there what which when where who how does did than then into onto out off per any all one two can could would should will just only also very more most some such about above below after before again been being both each few other over same under until while your you dont cant didnt mine'.split(' '));
function distinctiveWords(statement) {
  return [...new Set(String(statement).toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9@.%$]+/).map((t) => t.replace(/^\.+|\.+$/g, '')).filter((t) => t.length >= 3 && !COMMON_WORDS.has(t)))];
}
// How alike two of these reports are, from 0 to 1: the distinctive words they share, each counted by
// how rare it is among the reports compared. The reports are told apart as objects, not by id, since
// two runs use the same ids.
function alikeness(findings) {
  const words = new Map(findings.map((f) => [f, distinctiveWords(f.statement)]));
  const seenIn = new Map();
  for (const list of words.values()) for (const w of list) seenIn.set(w, (seenIn.get(w) || 0) + 1);
  // A word many issues use says little about which problem an issue is about; a rare one says a lot.
  const vectors = new Map(findings.map((f) => {
    const v = new Map(words.get(f).map((w) => [w, Math.log(1 + findings.length / seenIn.get(w))]));
    return [f, { v, length: Math.sqrt([...v.values()].reduce((s, x) => s + x * x, 0)) || 1 }];
  }));
  return (a, b) => {
    const x = vectors.get(a); const y = vectors.get(b);
    let dot = 0;
    for (const [w, weight] of x.v) if (y.v.has(w)) dot += weight * y.v.get(w);
    return dot / (x.length * y.length);
  };
}
function groupFindings(findings, manual = {}) {
  const labelOf = {};
  for (const [label, ids] of Object.entries(manual)) for (const id of ids) labelOf[id] = label;
  const alike = alikeness(findings);
  const needed = (a, b) => {
    if (a.unit !== b.unit || a.step !== b.step) return ALIKE.elsewhere;
    return a.check && a.check === b.check ? ALIKE.same_check_and_step : ALIKE.same_step;
  };
  const groups = [];
  const byLabel = new Map();
  // Strongest first, so a group is named by its most serious report; the id keeps the order stable.
  const ordered = [...findings].sort((a, b) => SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity] || a.id.localeCompare(b.id));
  for (const f of ordered) {
    if (labelOf[f.id]) {
      if (!byLabel.has(labelOf[f.id])) { byLabel.set(labelOf[f.id], { label: labelOf[f.id], members: [] }); groups.push(byLabel.get(labelOf[f.id])); }
      byLabel.get(labelOf[f.id]).members.push(f);
      continue;
    }
    let best = null; let bestScore = 0;
    for (const g of groups) {
      if (byLabel.has(g.label) && byLabel.get(g.label) === g) continue;
      for (const m of g.members) {
        const s = alike(f, m);
        if (s >= needed(f, m) && s > bestScore) { best = g; bestScore = s; }
      }
    }
    if (best) best.members.push(f);
    else groups.push({ label: f.statement, members: [f] });
  }
  return groups;
}

function computeScorecard(cfg, rubric, run) {
  const warnings = [];
  const verdicts = loadVerdicts(run);
  const unitResults = {};
  for (const unit of cfg.units) {
    unitResults[unit.id] = scoreUnit(cfg, run, unit, verdicts);
    for (const [role, r] of Object.entries(unitResults[unit.id].roles)) if (r.judges && r.judges < cfg.wanted(run, role)) warnings.push(`unit ${unit.id}: ${r.judges} ${role} result(s), ${cfg.wanted(run, role)} wanted`);
  }
  const real = cfg.units.filter((u) => !u.control).map((u) => unitResults[u.id]);
  // An application score per role: the journeys' scores for that role, weighted by journey weight.
  const roleScores = {};
  for (const role of ROLES) {
    const have = real.filter((u) => u.roles[role] && u.roles[role].score !== null);
    const w = have.reduce((s, u) => s + u.weight, 0);
    roleScores[role] = w ? round(have.reduce((s, u) => s + u.weight * u.roles[role].score, 0) / w) : null;
  }
  const overall = mean(Object.values(roleScores).filter(notNull));
  const contested = real.flatMap((u) => Object.entries(u.roles).filter(([, r]) => r.contested).map(([role, r]) => ({ unit: u.id, role, scores: r.raw })));
  const capped = real.flatMap((u) => u.results.filter((r) => r.capped).map((r) => ({ unit: u.id, role: r.role, judge: r.judge, given: r.given, counted: r.counted, because: r.capped })));
  const rebased = real.flatMap((u) => u.results.filter((r) => r.rebased).map((r) => ({ unit: u.id, role: r.role, judge: r.judge, given: r.given, from: r.rebased.from, counted: r.counted, because: r.rebased.because })));
  // Every issue that was given a second look, and how it came out.
  const brief = (f, outcome) => ({ id: f.id, unit: f.unit, role: f.role, criterion: f.criterion, step: f.step, size: f.size, statement: f.statement, reported: f.reported || f.severity, outcome, severity: outcome === 'not upheld' ? 'none' : f.severity, reason: f.second_look.reason });
  const secondLooks = real.flatMap((u) => u.results.flatMap((r) => [
    ...r.issues.filter((f) => f.second_look).map((f) => brief(f, f.reported ? 'lowered' : 'upheld')),
    ...r.refuted.map((f) => brief(f, 'not upheld'))
  ]));
  const unchecked = loneSerious(cfg, run).filter((f) => !verdicts[f.id]);
  if (unchecked.length) warnings.push(`${unchecked.length} major or blocker issue(s) were reported by one reviewer only and have not been given a second look, so each still holds its score down on that reviewer's word: run challenge, start one fresh agent per entry printed, run collect, and score again`);

  const sensitivity = measureSensitivity(cfg, unitResults);
  const reliable = !(sensitivity && sensitivity.rate !== null && sensitivity.rate < cfg.controlThreshold);
  const tooHarsh = Boolean(sensitivity && sensitivity.false_alarm_rate !== null && sensitivity.false_alarm_rate > cfg.falseAlarmThreshold);
  if (!cfg.units.some((u) => u.control)) warnings.push('no control unit: whether the reviewers are too kind or too harsh is not measured');
  else if (!cfg.confirming(run)) warnings.push(`screening run: ${cfg.combine === 'floor' ? 'each role held to the ceiling of the most serious issue any of its reviewers left standing, ' : ''}control units not reviewed, so how strict the reviewers were is not measured; a confirming run (new-run --confirm) settles the target`);
  if (!reliable) warnings.push(`the reviewers caught ${sensitivity.caught} of ${sensitivity.answers} planted defects (${sensitivity.rate}); below ${cfg.controlThreshold}, so the scores are likely too kind`);
  if (tooHarsh) warnings.push(`the reviewers flagged ${sensitivity.false_alarms} of ${sensitivity.clean_answers} things known to be right (${sensitivity.false_alarm_rate}); above ${cfg.falseAlarmThreshold}, so the scores are likely too harsh`);
  const notesFile = path.join(run.dir, 'capture-notes.json');
  const notes = fs.existsSync(notesFile) ? readJson(notesFile) : {};
  const hidden = (notes.hidden || []).filter((h) => real.some((u) => u.id === h.unit));
  for (const what of [...new Set(hidden.map((h) => h.what))]) warnings.push(`the capture hid "${what}" on ${hidden.filter((h) => h.what === what).length} screenshot(s) because the capture plan says it is not part of the product; the reviewers saw those pages without it`);
  // Where the capture could not record the keyboard walk, the control states or the motion, the
  // specialists who are handed those had nothing to judge them by.
  const unprobed = [...new Set((notes.probe_notes || []).filter((n) => real.some((u) => u.id === n.unit)).map((n) => n.unit))];
  if (unprobed.length) warnings.push(`the capture could not record all of the keyboard walk, control states and motion for ${unprobed.map((u) => `\`${u}\``).join(', ')} (see probe_notes in capture-notes.json); keyboard, state and motion criteria were judged there on less than the full evidence`);
  const decisionsFile = path.join(run.dir, 'decisions.md');
  const decisions = run.meta.decisions_sha
    ? { sha: run.meta.decisions_sha, entries: fs.existsSync(decisionsFile) ? numberedDecisions(fs.readFileSync(decisionsFile, 'utf8')) : null }
    : null;

  // Fix order: each problem once, however many reviewers reported it. Grouping never changes a score.
  const allIssues = real.flatMap((u) => u.results.flatMap((r) => r.issues)).map((f) => ({ ...f, check: f.criterion }));
  const clustersFile = path.join(run.dir, 'clusters.json');
  const groups = groupFindings(allIssues, fs.existsSync(clustersFile) ? readJson(clustersFile) : {});
  const standing = Object.fromEntries(real.map((u) => [u.id, Object.fromEntries(SEVERITIES.map((s) => [s, 0]))]));
  const fixList = groups.map((g) => {
    const unitIds = [...new Set(g.members.map((m) => m.unit))];
    const roles = [...new Set(g.members.map((m) => m.role))];
    // Reach: the weight of each journey where it shows, times the share of the reporting roles' reviewers there who reported it.
    const reach = unitIds.reduce((s, id) => {
      const u = unitResults[id];
      const reporters = new Set(g.members.filter((m) => m.unit === id).map((m) => `${m.role}.${m.judge}`)).size;
      const of = roles.reduce((n, r) => n + ((u.roles[r] || {}).judges || 0), 0) || 1;
      return s + u.weight * Math.min(1, reporters / of);
    }, 0);
    const severity = worstOf(g.members);
    // What stands in each journey, each problem once, at the most serious level it was reported there.
    for (const id of unitIds) standing[id][worstOf(g.members.filter((m) => m.unit === id))] += 1;
    const fix = (g.members.find((m) => m.fix) || {}).fix || null;
    return { label: g.label, severity, roles, units: unitIds, reports: g.members.length, priority: round(SEVERITY_WEIGHT[severity] * reach, 2), fix, issues: g.members.map((m) => m.id) };
  }).sort((a, b) => b.priority - a.priority || b.reports - a.reports || a.label.localeCompare(b.label));

  const units = cfg.units.map((u) => {
    const r = unitResults[u.id];
    return { id: r.id, weight: r.weight, control: r.control, overall: r.overall, roles: r.roles, ...(r.control ? {} : { standing: standing[u.id] }), reviewers: r.results.map(({ issues, refuted, ...rest }) => ({ ...rest, issues: issues.length, not_upheld: refuted.length })) };
  });
  return {
    run_id: run.meta.run_id, date: run.meta.date, commit: run.meta.commit, mode: cfg.confirming(run) ? 'confirm' : 'screen', combine: cfg.combine,
    rubric_version: rubric.version, rubric_sha: rubric.sha, config_sha: cfg.configSha, decisions,
    overall_score: overall, role_scores: roleScores, units, contested, capped, rebased, second_looks: secondLooks, unchecked: unchecked.map((f) => f.id),
    sensitivity, reliable, too_harsh: tooHarsh, warnings, hidden_not_product: hidden,
    problem_counts: Object.fromEntries(SEVERITIES.map((s) => [s, fixList.filter((g) => g.severity === s).length])),
    issue_counts: Object.fromEntries(SEVERITIES.map((s) => [s, allIssues.filter((f) => f.severity === s).length])),
    fix_list: fixList, issues: allIssues
  };
}

// How many decisions the file records, where it numbers them (`### D-001`). Any markdown file may be the
// decisions file: one that does not number its entries has no count to give, which is not a count of none.
function numberedDecisions(text) {
  return (text.match(/^###\s+D-\d+/gm) || []).length || null;
}

function readLedger(cfg) {
  const file = path.join(cfg.home, 'ledger.jsonl');
  const entries = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
  return { file, entries };
}
const show = (n) => (n === null || n === undefined ? 'n/a' : String(n));
const delta = (now, before) => (before === null || before === undefined || now === null || now === undefined ? '' : `${now - before >= 0 ? '+' : ''}${round(now - before)}`);
const cell = (s) => String(s).replace(/\|/g, '/').replace(/\s+/g, ' ');

function renderScorecard(card, cfg, rubric, previous, previousUnits) {
  const title = (role) => rubric.roles[role].title.replace(/ rubric$/i, '').replace(/^What to report$/, 'Target user');
  const real = card.units.filter((u) => !u.control);
  const lines = [`# Interface quality scorecard: ${cfg.config.app.name}`, '',
    `Run \`${card.run_id}\` (${card.date}, commit \`${card.commit}\`), rubric ${card.rubric_version} (\`${card.rubric_sha}\`), config \`${card.config_sha}\`; ${card.mode === 'screen' ? 'a screening run (journeys only, no control units)' : 'a confirming run'}.`, '',
    `**Overall: ${show(card.overall_score)}**${previous ? ` (${delta(card.overall_score, previous.overall_score)} against run \`${previous.run_id}\`)` : ''}. Every score is 0 to 100: the mean of what the reviewers of each role scored, each held to the ceiling of its own issues${card.combine === 'floor' ? ', and the role held to the lowest of those ceilings' : ''}.`, ''];
  if (card.decisions) lines.push(`The specialists were handed the project's design decisions (\`${card.decisions.sha}\`${card.decisions.entries !== null ? `, ${card.decisions.entries} recorded decision(s)` : ''}): a choice recorded there is not an issue.`, '');
  // With one reviewer to a role, say what the number rests on before anyone reads it.
  const scored = (u, r) => u.roles[r] && u.roles[r].score !== null;
  const usedRoles = ROLES.filter((r) => real.some((u) => scored(u, r)));
  const oneEach = (r) => real.filter((u) => scored(u, r)).every((u) => u.roles[r].judges === 1);
  const alone = usedRoles.filter(oneEach);
  if (alone.length) lines.push(`**One reviewer to a role.** ${alone.length === usedRoles.length ? 'Each role\'s score' : `The score of ${alone.map(title).join(', ')}`} for a journey is one reviewer's reading. A reviewer who leaves a major issue standing counts 74 at most, and the scale asks for 75 or more when only minor issues are left. So one reviewer's grading of one issue decides which side of that line a role lands on, and this run does not measure whether a second reviewer would agree.`, '');
  // A change between two single reviewers that is smaller than the spread two reviewers of the same
  // screens may have and still count as agreeing is marked: by itself it is not a finding. In the roles
  // table that holds only where one journey made the role's score, so that it too is one reviewer's.
  const within = (now, before) => notNull(now) && notNull(before) && now !== before && Math.abs(now - before) < CONTESTED_SPREAD;
  const oneNow = (r) => real.filter((u) => scored(u, r)).length === 1 && oneEach(r);
  const oneThen = (r) => { const had = ((previous || {}).unit_scores || []).filter((u) => notNull((u.roles || {})[r])); return had.length === 1 && (had[0].judges || {})[r] === 1; };
  let marked = false;
  const mark = (yes) => { if (yes) marked = true; return yes ? '\\*' : ''; };
  lines.push('## Roles, weakest first', '', '| Role | Score | Change | Weakest journey |', '|---|---|---|---|');
  const ranked = ROLES.filter((r) => card.role_scores[r] !== null).sort((a, b) => card.role_scores[a] - card.role_scores[b]);
  for (const role of ranked) {
    const weakest = real.filter((u) => u.roles[role] && u.roles[role].score !== null).sort((a, b) => a.roles[role].score - b.roles[role].score)[0];
    const was = previous && previous.role_scores ? previous.role_scores[role] : null;
    lines.push(`| ${title(role)} | **${card.role_scores[role]}** | ${previous && previous.role_scores ? `${delta(card.role_scores[role], was)}${mark(oneNow(role) && oneThen(role) && within(card.role_scores[role], was))}` : ''} | ${weakest ? `\`${weakest.id}\` ${weakest.roles[role].score}` : ''} |`);
  }
  const used = ROLES.filter((r) => real.some((u) => u.roles[r]));
  lines.push('', '## Journeys, weakest first', '', `| Journey | Overall | ${used.map(title).join(' | ')} |`, `|---|---|${used.map(() => '---').join('|')}|`);
  [...real].filter((u) => u.overall !== null).sort((a, b) => a.overall - b.overall).forEach((u) => {
    const prev = (previousUnits || {})[u.id];
    const cellFor = (r) => { const x = u.roles[r]; if (!x || x.score === null) return ''; return `${x.score}${x.held_to !== undefined ? ' (held)' : ''}${x.contested ? ' (disagree)' : ''}${prev && prev.roles ? ` ${delta(x.score, prev.roles[r])}${mark(x.judges === 1 && (prev.judges || {})[r] === 1 && within(x.score, prev.roles[r]))}` : ''}`; };
    lines.push(`| \`${u.id}\` | ${u.overall}${prev ? ` ${delta(u.overall, prev.overall)}` : ''} | ${used.map(cellFor).join(' | ')} |`);
  });
  if (marked) lines.push('', `\\* One reviewer scored this role in both runs, and the change is under ${CONTESTED_SPREAD} points. Two reviewers of the same screens may differ by that much and still count as agreeing. So the change alone does not show that the interface got better or worse: read it with the comparison of problems below.`);
  const stand = real.filter((u) => u.overall !== null && u.standing);
  if (stand.length) {
    lines.push('', '## What stands in each journey', '', 'Problems left standing, each counted once however many reviewers reported it.', '', `| Journey | ${SEVERITIES.join(' | ')} |`, `|---|${SEVERITIES.map(() => '---').join('|')}|`);
    for (const u of stand) lines.push(`| \`${u.id}\` | ${SEVERITIES.map((x) => u.standing[x]).join(' | ')} |`);
  }
  lines.push(...renderAgainst(card, title));
  lines.push('', '## How strict the reviewers were', '');
  const s = card.sensitivity;
  if (!s) lines.push('Not measured: the config has no control unit.', '');
  else {
    lines.push('| | Chances | Reported | Rate | Verdict |', '|---|---|---|---|---|',
      `| Planted defects | ${s.answers} | ${s.caught} | ${show(s.rate)} | ${s.rate !== null && s.rate < cfg.controlThreshold ? `TOO KIND (below ${cfg.controlThreshold}): treat the scores as an upper bound` : 'acceptable'} |`,
      `| Things known to be right | ${s.clean_answers} | ${s.false_alarms} | ${show(s.false_alarm_rate)} | ${s.false_alarm_rate !== null && s.false_alarm_rate > cfg.falseAlarmThreshold ? `TOO HARSH (above ${cfg.falseAlarmThreshold}): treat the scores as a lower bound` : s.clean_answers ? 'acceptable' : 'not measured'} |`, '');
    if (s.missed.length) lines.push(`Missed by most of their role: ${s.missed.map((m) => `${m.planted} (${m.role}, ${m.caught_by} of ${m.of})`).join('; ')}.`, '');
    if (s.alarmed.length) lines.push(`Flagged by most of their role though known to be right: ${s.alarmed.map((m) => `${m.clean} (${m.role}, ${m.flagged_by} of ${m.of})`).join('; ')}.`, '');
  }
  if (card.warnings.length) lines.push('**Warnings**', '', ...card.warnings.map((w) => `- ${w}`), '');
  if (card.contested.length) lines.push('## Reviewers disagree', '', 'A role whose reviewers disagree is not at target, whatever its average. What they reported is in the fix order: fix it, commit, and review again with fresh reviewers.', '', ...card.contested.map((c) => `- \`${c.unit}\`, ${title(c.role)}: ${c.scores.join(', ')}`), '');
  if (card.capped.length) lines.push('## Scores held to their own issues', '', ...card.capped.map((c) => `- \`${c.unit}\`, ${title(c.role)} reviewer ${c.judge}: gave ${c.given}, counted ${c.counted}, because of ${c.because}`), '');
  if ((card.second_looks || []).length) {
    lines.push('## Issues given a second look', '', 'A major or blocker that one reviewer alone reported is checked by a fresh specialist who sees only that claim and the evidence. The check can keep it, lower it, or find that it does not hold; it cannot raise it.', '',
      '| Journey | Role | Issue | Reported | Now | Why |', '|---|---|---|---|---|---|');
    for (const x of card.second_looks) lines.push(`| \`${x.unit}\` | ${title(x.role)} ${x.criterion} | ${cell(x.statement).slice(0, 140)} | ${x.reported} | ${x.outcome === 'not upheld' ? 'not upheld' : x.severity} | ${cell(x.reason)} |`);
    lines.push('');
  }
  if ((card.rebased || []).length) lines.push('## Scores counted again after a second look', '', 'A reviewer scores with its most serious issue in mind. Where a second look lowered or removed that issue, the score is counted at no less than the anchor for what still stands.', '', ...card.rebased.map((c) => `- \`${c.unit}\`, ${title(c.role)} reviewer ${c.judge}: gave ${c.given}, counted ${c.counted} (was ${c.from}): ${c.because}`), '');
  lines.push('## Fix order (top 20)', '', `Problems: ${SEVERITIES.map((x) => `${card.problem_counts[x]} ${x}`).join(', ')}. Reports: ${SEVERITIES.map((x) => `${card.issue_counts[x]} ${x}`).join(', ')}.`, '',
    '| # | Priority | Severity | Roles | Journeys | Problem | Suggested fix |', '|---|---|---|---|---|---|---|');
  card.fix_list.slice(0, 20).forEach((f, i) => lines.push(`| ${i + 1} | ${f.priority} | ${f.severity} | ${f.roles.map(title).join(', ')} | ${f.units.map((u) => `\`${u}\``).join(', ')} | ${cell(f.label)} | ${f.fix ? cell(f.fix) : ''} |`));
  lines.push('', '## What each reviewer said', '');
  for (const u of real) {
    if (!u.reviewers.length) continue;
    lines.push(`### \`${u.id}\``, '', '| Role | Reviewer | Score | Reason |', '|---|---|---|---|');
    for (const r of u.reviewers) lines.push(`| ${title(r.role)} | ${r.judge} | ${r.counted}${r.counted !== r.given ? ` (gave ${r.given})` : ''} | ${cell(r.reason)} |`);
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

function renderFindings(card, rubric) {
  const title = (role) => rubric.roles[role].title.replace(/ rubric$/i, '').replace(/^What to report$/, 'Target user');
  const lines = ['# Issues', '', `Run \`${card.run_id}\`. Every issue as its reviewer recorded it. A target user never names a severity: it follows from how that step went for them.`, ''];
  for (const unitId of [...new Set(card.issues.map((f) => f.unit))]) {
    lines.push(`## \`${unitId}\``, '');
    for (const f of card.issues.filter((x) => x.unit === unitId).sort((a, b) => SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity] || a.id.localeCompare(b.id))) {
      lines.push(`- **${f.severity}**, ${title(f.role)} ${f.criterion}, \`${f.id}\`${f.step ? `, step \`${f.step}\`` : ''}${f.size ? `, ${f.size}` : ''}: ${f.statement}`);
      if (f.second_look) lines.push(`  - Second look: ${f.reported ? `reported as ${f.reported}, stands as ${f.severity}` : `upheld as ${f.severity}`}. ${f.second_look.reason}`);
      if (f.impact) lines.push(`  - Impact: ${f.impact}`);
      if (f.fix) lines.push(`  - Fix: ${f.fix}`);
      lines.push(`  - Evidence: ${f.evidence.map((e) => `\`${e}\``).join(', ')}`);
    }
    lines.push('');
  }
  const dropped = (card.second_looks || []).filter((x) => x.outcome === 'not upheld');
  if (dropped.length) {
    lines.push(`## Not upheld on a second look (${dropped.length})`, '', 'Reported by one reviewer, checked against the evidence by another, and found not to hold. They are not in the fix order and hold no score down.', '');
    for (const x of dropped) lines.push(`- \`${x.unit}\`, ${title(x.role)} ${x.criterion}, \`${x.id}\`, reported as ${x.reported}: ${x.statement}`, `  - Why not: ${x.reason}`);
    lines.push('');
  }
  const grouped = card.fix_list.filter((g) => g.issues.length > 1);
  if (grouped.length) {
    lines.push(`## Reports taken as one problem (${grouped.length})`, '', 'Grouped by shared wording for the fix order and the problem counts only; no score depends on it. To correct a grouping, write `clusters.json` in the run (a label mapped to the issue ids of one problem) and score again with `--rescore --no-ledger`.', '');
    for (const g of grouped) lines.push(`- ${cell(g.label).slice(0, 160)}`, `  - ${g.issues.map((id) => `\`${id}\``).join(', ')}`);
    lines.push('');
  }
  // Every pair with the earlier run, the least alike first: that is where a wrong pair is most likely.
  const pairs = (card.against || []).flatMap((a) => (a.pairs || []).map((x) => ({ ...x, run_id: a.run_id })));
  if (pairs.length) {
    const order = (x) => (x.alike === null ? 2 : x.alike);
    lines.push(`## Paired with the run before (${pairs.length})`, '', 'Each problem of this run that the earlier run also reported, the least alike first: that is where a wrong pair is most likely. The number says how alike the two reports are, from 0 to 1. To correct a pair, write `same-as.json` in the run: an issue id of this run mapped to the issue id of the earlier run that it repeats, to a list of them, or to `null` when it repeats nothing reported before. Then score again with `--rescore --no-ledger`. No score depends on a pair.', '');
    for (const x of [...pairs].sort((a, b) => order(a) - order(b))) {
      // The two reports the likeness was measured between, which are not always the two the problems are named by.
      const now = x.by ? x.by.now : { id: x.now.id, statement: x.now.label };
      const then = x.by ? x.by.then : { id: x.then.id, statement: x.then.label };
      lines.push(`- ${x.alike === null ? 'set in `same-as.json`' : x.alike}: \`${now.id}\` and \`${then.id}\` of run \`${x.run_id}\` (${x.now.severity} now, ${x.then.severity} then)${x.also ? '; this run\'s problem repeats another earlier one as well' : ''}`,
        `  - Now: ${shortly(now.statement, 200)}`, `  - Then: ${shortly(then.statement, 200)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- between two runs
// A score moves between two runs for three reasons that the number cannot tell apart: the interface
// changed, the screens showed other data, or new reviewers noticed and graded other things. What
// follows reads the second and the third from the files, so that a change in score can be traced to
// its cause. None of it changes a score.

// What a screen showed. Every word of two characters or more with a digit in it (a count, an amount,
// a time, an identifier) is taken as data; the other words are mostly the product's own, and a fix may
// change them. A sample of those numbers is kept with the scorecard, drawn the same way from every
// capture (the lowest of their hashes), so that two captures can be compared later without their pages.
function shownBy(text) {
  const numbers = new Set(String(text).split(/[^A-Za-z0-9.,:%+\-/]+/).map((w) => w.replace(/^[.,:\-/+]+|[.,:\-/]+$/g, '')).filter((w) => w.length >= 2 && /\d/.test(w)));
  // The sample is one string of eight-character hashes, so that it stays one line of the scorecard.
  return { numbers: numbers.size, sample: [...numbers].map((w) => sha(w, 8)).sort().slice(0, SHOWN.kept).join('') };
}
// How much of their numbers two captures of a screen have in common, from 0 to 1: of the numbers of
// the capture that shows fewer, the share that the other shows too. So a screen that gained or lost a
// column of the same data still shows the same data, and only other data brings the share down.
// Null where it cannot be told. A sample is cut where a capture has more numbers than it keeps, and
// beyond its highest hash nothing is known of that capture. So the two are compared up to the lower of
// those cuts, where both samples are whole: the share is exact when neither is cut, and otherwise an
// estimate from that part. It is not told where either capture has too few numbers, or where that
// part holds too few of the smaller capture's numbers (one capture many times the size of the other).
function inCommon(a, b) {
  if (!a || !b || a.numbers < SHOWN.too_few || b.numbers < SHOWN.too_few) return null;
  const hashes = (x) => String(x.sample || '').match(/.{8}/g) || [];
  const [small, large] = a.numbers <= b.numbers ? [a, b] : [b, a];
  const mine = hashes(small); const theirs = hashes(large);
  const cutAt = (x, h) => (h.length && x.numbers > h.length ? h[h.length - 1] : null);
  const limit = [cutAt(small, mine), cutAt(large, theirs)].filter(Boolean).sort()[0] || null;
  const reach = (h) => (limit ? h.filter((x) => x <= limit) : h);
  const told = reach(mine); const other = new Set(reach(theirs));
  if (told.length < SHOWN.too_few) return null;
  return round(told.filter((h) => other.has(h)).length / told.length, 2);
}
// The page text of one journey's evidence: { '<step>.<size>': what that screen showed }.
function shownOf(evidenceDir) {
  const dir = path.join(evidenceDir, 'pages');
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((f) => [f.replace(/\.txt$/, ''), shownBy(fs.readFileSync(path.join(dir, f), 'utf8'))]));
}
// Whether two captures of a journey showed the same data, screen by screen. Null when no screen of it
// can be told: no page text on one side, or too few numbers on every screen.
function sameData(now, then) {
  const rows = [];
  for (const [key, shown] of Object.entries(now || {})) {
    const share = inCommon((then || {})[key], shown);
    if (share === null) continue;
    const [step, size] = key.split('.');
    rows.push({ step, size, in_common: share });
  }
  if (!rows.length) return null;
  const which = rows.filter((r) => r.in_common < SHOWN.same);
  return { screens: rows.length, other_data: which.length, least: rows.reduce((a, b) => (b.in_common < a.in_common ? b : a)), ...(which.length ? { which } : {}) };
}

const serious = (p) => p.severity === 'blocker' || p.severity === 'major';
const moreSerious = (a, b) => SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity];
// A run's problems in one journey, each with the reports made of it there.
function problemsOf(card, unitId) {
  const byId = new Map((card.issues || []).filter((f) => f.unit === unitId).map((f) => [f.id, f]));
  return (card.fix_list || []).map((g) => {
    const members = (g.issues || []).map((id) => byId.get(id)).filter(Boolean);
    if (!members.length) return null;
    const head = [...members].sort((a, b) => moreSerious(b, a) || a.id.localeCompare(b.id))[0];
    return { id: head.id, severity: worstOf(members), roles: [...new Set(members.map((m) => m.role))], step: head.step || null, label: head.statement, members };
  }).filter(Boolean);
}
// same-as.json of a run: an issue id of this run mapped to the issue id of the earlier run that it
// repeats, to a list of them, or to null when it repeats nothing reported before.
function readSaid(file, mine) {
  if (!fs.existsSync(file)) return {};
  let said;
  try { said = readJson(file); } catch (e) { fail(`same-as.json is not valid JSON (${e.message})`); }
  if (!said || typeof said !== 'object' || Array.isArray(said)) fail('same-as.json must be an object: an issue id of this run mapped to the issue id of the earlier run it repeats, to a list of them, or to null');
  for (const [id, to] of Object.entries(said)) {
    if (!mine.has(id)) fail(`same-as.json: ${id} is no issue of this run`);
    const ids = Array.isArray(to) ? to : [to];
    if (to !== null && (!ids.length || ids.some((x) => typeof x !== 'string' || !x))) fail(`same-as.json: ${id} must be mapped to an issue id of the earlier run, to a list of them, or to null`);
  }
  return said;
}
// Which problems of a run an earlier run also reported. Reports are paired by the likeness that groups
// them within one run, with one allowance: a report filed under no step is about the whole journey, so
// it may be the same problem as a report filed under any step. Every problem of this run is paired
// with the earlier problem most like it. An earlier major or blocker left over is then paired with the
// problem of this run most like it (`also`), since one report may repeat two earlier ones and a
// serious problem must not read as gone while a report of this run is like it. `said` (same-as.json)
// settles the pairs of the problems it names. A pair is a reading aid, never a score.
function sameProblems(now, then, said = {}, thenRun = 'the earlier run') {
  const alike = alikeness([...now, ...then].flatMap((p) => p.members));
  const check = (f) => f.check || f.criterion;
  const needed = (a, b) => {
    if (a.step && b.step && a.step !== b.step) return ALIKE.elsewhere;
    return check(a) && check(a) === check(b) ? ALIKE.same_check_and_step : ALIKE.same_step;
  };
  // How alike two problems are: their two most alike reports, where those are alike enough; else 0.
  // `by` names those two reports: they are what a reader has to see to judge the pair.
  const likeness = (p, q) => { let top = 0; let by = null; for (const m of p.members) for (const n of q.members) { const s = alike(m, n); if (s >= needed(m, n) && s > top) { top = s; by = { now: m, then: n }; } } return { top, by }; };
  const thenOf = new Map(then.flatMap((p) => p.members.map((m) => [m.id, p])));
  const pairs = []; const settled = new Set();
  for (const p of now) {
    const named = p.members.map((m) => m.id).filter((id) => Object.prototype.hasOwnProperty.call(said, id));
    if (named.length) {
      settled.add(p);
      // Two reports of one problem may both be named: they must not say opposite things.
      const none = named.filter((id) => said[id] === null);
      const some = named.filter((id) => said[id] !== null);
      if (none.length && some.length) fail(`same-as.json: ${none[0]} and ${some[0]} are reports of one problem of this run, and one is mapped to null while the other is not`);
      if (!some.length) { p.repeats_none = true; continue; }
      const earlier = new Set();
      for (const id of some) for (const to of [].concat(said[id])) {
        if (!thenOf.has(to)) fail(`same-as.json: ${id} is mapped to ${to}, which is no issue of this journey in run ${thenRun}`);
        earlier.add(thenOf.get(to));
      }
      for (const q of earlier) pairs.push({ now: p, then: q, alike: null });
      continue;
    }
    let hit = null; let best = { top: 0 };
    for (const q of then) { const l = likeness(p, q); if (l.top > best.top) { hit = q; best = l; } }
    if (hit) pairs.push({ now: p, then: hit, alike: round(best.top, 2), by: best.by });
  }
  const met = new Set(pairs.map((x) => x.then));
  for (const q of then.filter((x) => !met.has(x) && serious(x))) {
    let hit = null; let best = { top: 0 };
    for (const p of now.filter((x) => !settled.has(x))) { const l = likeness(p, q); if (l.top > best.top) { hit = p; best = l; } }
    if (hit) pairs.push({ now: hit, then: q, alike: round(best.top, 2), by: best.by, also: true });
  }
  const inNow = new Set(pairs.map((x) => x.now)); const inThen = new Set(pairs.map((x) => x.then));
  return { both: pairs, not_then: now.filter((p) => !inNow.has(p)), not_now: then.filter((q) => !inThen.has(q)) };
}
// One journey of this run against the last comparable run that scored it (`runIds`, latest first).
function againstEarlier(cfg, card, unitId, runIds, said, cardOf) {
  const thenId = runIds[0];
  const { card: then, why } = cardOf(thenId);
  const out = { unit: unitId, run_id: thenId };
  if (!then) return { ...out, data: null, problems: null, why };
  // What the earlier run showed: kept in its scorecard, or read from its pages where an older scorecard kept none.
  const thenShown = (then.shown || {})[unitId] || shownOf(path.join(cfg.home, 'runs', thenId, 'evidence', unitId));
  out.data = sameData((card.shown || {})[unitId], thenShown);
  const match = sameProblems(problemsOf(card, unitId), problemsOf(then, unitId), said, thenId);
  // A serious problem that the run before did not report may still be older than that run: look
  // further back, unless same-as.json says that it repeats nothing.
  const older = runIds.slice(1).filter((id) => cardOf(id).card);
  out.looked_back = older.length;
  for (const p of match.not_then.filter((x) => serious(x) && !x.repeats_none)) {
    for (const olderId of older) {
      const hit = sameProblems([p], problemsOf(cardOf(olderId).card, unitId)).both[0];
      if (hit) { p.earlier = { run_id: olderId, id: hit.then.id, severity: hit.then.severity, label: hit.then.label, alike: hit.alike }; break; }
    }
  }
  // Kept with the scorecard: each problem by the id of its most serious report, and its words only where
  // it is serious on either side (the scorecard prints those; the rest are counted, and findings.md
  // lists every pair in full).
  const brief = ({ members, label, ...p }, worded) => (worded ? { ...p, label } : { id: p.id, severity: p.severity });
  out.problems = {
    both: match.both.map((x) => { const worded = serious(x.now) || serious(x.then); return { now: brief(x.now, worded), then: brief(x.then, worded), alike: x.alike, ...(x.also ? { also: true } : {}) }; }),
    not_then: match.not_then.map((p) => brief(p, serious(p))), not_now: match.not_now.map((p) => brief(p, serious(p)))
  };
  // Every pair in full, for findings.md; not written to scorecard.json.
  Object.defineProperty(out, 'pairs', { value: match.both, enumerable: false });
  return out;
}
const bySeverity = (list, of = (p) => p.severity) => Object.fromEntries(SEVERITIES.map((s) => [s, list.filter((p) => of(p) === s).length]));
const shortly = (s, n = 220) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const percent = (x) => `${Math.round(x * 100)} %`;
// The pairs of one comparison read from each side. Every problem of this run that has a pair, with
// the earlier problems it was paired with, the most serious first (`then` is that one: a problem that
// repeats a major and a polish note repeats a major). And every earlier problem that has a pair, with
// the most serious problem of this run it was paired with.
function sides(both) {
  const now = new Map(); const then = new Map();
  for (const x of both) {
    if (!now.has(x.now.id)) now.set(x.now.id, { p: x.now, thens: [] });
    now.get(x.now.id).thens.push(x.then);
    if (!then.has(x.then.id) || moreSerious(x.now, then.get(x.then.id).now) > 0) then.set(x.then.id, { p: x.then, now: x.now });
  }
  for (const side of now.values()) { side.thens.sort((a, b) => moreSerious(b, a)); [side.then] = side.thens; }
  return { now: [...now.values()], then: [...then.values()] };
}

function renderAgainst(card, title) {
  const list = (card.against || []).filter((a) => a.problems || a.why);
  if (!list.length) return [];
  const runs = [...new Set(list.map((a) => a.run_id))];
  const many = list.length > 1;
  const lines = ['', '## Compared with the run before', '',
    runs.length === 1 ? `This run is compared with run \`${runs[0]}\`: the last comparable run scored before it.` : `Each journey is compared with the last comparable run that scored it: ${list.map((a) => `\`${a.unit}\` with \`${a.run_id}\``).join(', ')}.`, ''];
  for (const a of list.filter((x) => x.why)) lines.push(`\`${a.unit}\` was not compared: ${a.why}.`, '');
  const done = list.filter((a) => a.problems);
  if (!done.length) { lines.pop(); return lines; }
  // The data first: a change in score means little where the screens showed something else.
  const told = done.filter((a) => a.data);
  const screens = told.reduce((n, a) => n + a.data.screens, 0);
  const other = told.reduce((n, a) => n + a.data.other_data, 0);
  const least = told.map((a) => ({ unit: a.unit, ...a.data.least })).sort((x, y) => x.in_common - y.in_common)[0];
  const where = least ? `${many ? `\`${least.unit}\` ` : ''}\`${least.step}\` at \`${least.size}\`, ${percent(least.in_common)}` : '';
  if (!told.length) lines.push('**The same data?** Not compared: one of the two runs kept no page text, or no screen shows enough numbers to tell by.', '');
  else if (other) lines.push(`**The same data?** No. On ${other} of ${screens} screens the two runs have under half of their numbers in common (least alike: ${where}). They did not show the same data, so part of any change in score is the data and not the interface.`, '');
  else lines.push(`**The same data?** Yes, as far as the numbers on the screens tell: on each of ${screens} screens the two runs have half or more of their numbers in common (least alike: ${where}).`, '');
  const seen = done.map((a) => ({ a, ...sides(a.problems.both) }));
  const inBoth = seen.flatMap((s) => s.now.map((x) => ({ ...x, unit: s.a.unit })));
  const wasThen = seen.flatMap((s) => s.then.map((x) => ({ ...x, unit: s.a.unit })));
  const notThen = done.flatMap((a) => a.problems.not_then.map((p) => ({ ...p, unit: a.unit, older: a.run_id, looked_back: a.looked_back || 0 })));
  const notNow = done.flatMap((a) => a.problems.not_now.map((p) => ({ ...p, unit: a.unit })));
  const row = (name, counts) => `| ${name} | ${SEVERITIES.map((s) => counts[s]).join(' | ')} |`;
  lines.push('**The same problems?** Every run has new reviewers, and each reports what it notices. So a problem not reported now is not proved gone, and a problem not reported then is not proved new. Reports are paired by the words they share, which errs both ways, so the counts are as good as the pairs. `findings.md` lists every pair, the least alike first.', '',
    `| | ${SEVERITIES.join(' | ')} |`, `|---|${SEVERITIES.map(() => '---').join('|')}|`,
    row('Reported in both runs (severity now)', bySeverity(inBoth, (x) => x.p.severity)),
    row('Reported now, not then', bySeverity(notThen)),
    row('Reported then, not now (severity then)', bySeverity(notNow)), '');
  const rank = (x) => moreSerious(x.p, x.then);
  if (inBoth.length) lines.push(`Of the ${inBoth.length} reported in both runs: ${inBoth.filter((x) => rank(x) > 0).length} more serious now, ${inBoth.filter((x) => rank(x) < 0).length} less serious, ${inBoth.filter((x) => rank(x) === 0).length} the same.`, '');
  const head = (p, unit) => `${(p.roles || []).map(title).join(', ')}${many ? `, \`${unit}\`` : ''}${p.step ? `, \`${p.step}\`` : ''}, \`${p.id}\``;
  const seriousNow = [...inBoth.filter((x) => serious(x.p)), ...notThen.filter(serious).map((p) => ({ p, thens: [], unit: p.unit }))].sort((a, b) => moreSerious(b.p, a.p));
  if (seriousNow.length) {
    lines.push(`### Serious now (${seriousNow.length})`, '');
    for (const { p, thens, unit } of seriousNow) {
      lines.push(`- **${p.severity}**, ${head(p, unit)}: ${shortly(p.label)}`);
      // The id of a run further back is not printed: same-as.json takes ids of the run compared with only.
      if (thens.length) for (const t of thens) lines.push(`  - Then **${t.severity}**, \`${t.id}\`: ${shortly(t.label)}`);
      else if (p.earlier) lines.push(`  - Not reported in run \`${p.older}\`. Run \`${p.earlier.run_id}\` reported it as **${p.earlier.severity}**: ${shortly(p.earlier.label)}`);
      else if (p.repeats_none) lines.push(`  - Not reported in run \`${p.older}\`. \`same-as.json\` says that it repeats nothing reported before.`);
      else lines.push(`  - Not reported in run \`${p.older}\`${p.looked_back ? `, nor in the ${p.looked_back} comparable run${p.looked_back === 1 ? '' : 's'} before it` : ''}.`);
    }
    lines.push('');
  }
  const seriousThen = [...wasThen.filter((x) => serious(x.p) && !serious(x.now)), ...notNow.filter(serious).map((p) => ({ p, now: null, unit: p.unit }))].sort((a, b) => moreSerious(b.p, a.p));
  if (seriousThen.length) {
    lines.push(`### Serious then, not serious now (${seriousThen.length})`, '');
    for (const { p, now, unit } of seriousThen) {
      lines.push(`- **${p.severity}** then, ${head(p, unit)}: ${shortly(p.label)}`);
      lines.push(now ? `  - Now **${now.severity}**, \`${now.id}\`: ${shortly(now.label)}` : '  - Not reported now.');
    }
    lines.push('');
  }
  while (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function cmdScore(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const run = loadRun(args.run);
  if (run.meta.rubric_sha !== rubric.sha) fail(`a rubric, a brief or the scoring rules changed since this run was created (${run.meta.rubric_sha} -> ${rubric.sha}); start a new run`);
  if (run.meta.config_sha !== cfg.configSha) fail(`the config changed since this run was created (${run.meta.config_sha} -> ${cfg.configSha}); start a new run`);
  const card = computeScorecard(cfg, rubric, run);
  if (card.overall_score === null) fail('nothing to score: no collected results');
  const ledger = readLedger(cfg);
  // A run may cover only some journeys (one journey re-reviewed after a fix). Its overall score is then
  // those journeys' score: it is compared with nothing, and each journey is compared with the last time
  // that journey was scored.
  const realUnits = card.units.filter((u) => !u.control);
  const scoredUnits = realUnits.filter((u) => u.overall !== null);
  const complete = scoredUnits.length === realUnits.length;
  card.complete = complete;
  if (!complete) card.warnings.push(`partial run: ${scoredUnits.length} of ${realUnits.length} journeys were reviewed (${scoredUnits.map((u) => u.id).join(', ')}), so the overall and role scores are those journeys' scores, not the application's`);
  // What this run is compared with: the runs first scored before it, the latest first, each by its
  // last line (a --rescore replaces the line before it). So an older run that is scored again is not
  // compared with the runs that came after it, and an earlier run counts as it was last corrected.
  const firstAt = new Map(); const lastOf = new Map();
  ledger.entries.filter((e) => e.kind === 'score').forEach((e, i) => { if (!firstAt.has(e.run_id)) firstAt.set(e.run_id, i); lastOf.set(e.run_id, e); });
  const mineAt = firstAt.has(card.run_id) ? firstAt.get(card.run_id) : Infinity;
  const comparable = [...firstAt.entries()].filter(([id, at]) => id !== card.run_id && at < mineAt).sort((a, b) => b[1] - a[1]).map(([id]) => lastOf.get(id))
    .filter((e) => e.rubric_sha === card.rubric_sha && e.config_sha === card.config_sha);
  const previous = complete ? comparable.find((e) => e.complete !== false) || null : null;
  const previousUnits = {};
  for (const u of scoredUnits) {
    const hit = comparable.map((e) => (e.unit_scores || []).find((x) => x.id === u.id && x.overall !== null)).find(Boolean);
    if (hit) previousUnits[u.id] = hit;
  }
  // The decisions the specialists were handed are part of what they measured against. A change does not
  // break comparison (the file grows by appending), but the scorecard says when it happened.
  const before = comparable[0];
  if (before && (before.decisions_sha || null) !== ((card.decisions || {}).sha || null)) card.warnings.push(`the design decisions handed to the specialists changed since run ${before.run_id} (${before.decisions_sha || 'none'} -> ${(card.decisions || {}).sha || 'none'}); part of any change in score may come from that`);
  // What each screen of this run showed, kept with the scorecard so that a later run can be compared
  // with this one without its evidence.
  // A run scored again after evidence was cleared away keeps, screen by screen, the samples its
  // scorecard already holds: a page that is still there is read, a page that is gone keeps its sample.
  let keptShown = {};
  try { keptShown = readJson(path.join(run.dir, 'scorecard.json')).shown || {}; } catch (_) { /* not scored before, or its scorecard cannot be read */ }
  card.shown = {};
  for (const u of scoredUnits) {
    const shown = { ...(keptShown[u.id] || {}), ...shownOf(cfg.evidenceDir(run, cfg.units.find((x) => x.id === u.id))) };
    if (Object.keys(shown).length) card.shown[u.id] = shown;
  }
  // Each journey against the last comparable run that scored it: the same data, the same problems?
  const said = readSaid(path.join(run.dir, 'same-as.json'), new Set(card.issues.map((f) => f.id)));
  // An earlier scorecard that is missing or damaged is no reason not to score this run: that run is
  // then not compared with, and the scorecard says why.
  const cards = new Map();
  const cardOf = (runId) => {
    if (!cards.has(runId)) {
      const file = path.join(cfg.home, 'runs', runId, 'scorecard.json');
      let earlier = null; let why = `run ${runId} has no scorecard.json in this review home`;
      if (fs.existsSync(file)) {
        try { earlier = readJson(file); } catch (_) { earlier = null; }
        if (!earlier || typeof earlier !== 'object' || Array.isArray(earlier)) { earlier = null; why = `the scorecard.json of run ${runId} cannot be read`; }
      }
      cards.set(runId, { card: earlier, why });
    }
    return cards.get(runId);
  };
  card.against = [];
  for (const u of scoredUnits) {
    const runIds = [...new Set(comparable.filter((e) => (e.unit_scores || []).some((x) => x.id === u.id && x.overall !== null)).map((e) => e.run_id))];
    if (runIds.length) card.against.push(againstEarlier(cfg, card, u.id, runIds, said, cardOf));
  }
  const moved = card.against.filter((a) => a.data && a.data.other_data);
  if (moved.length) card.warnings.push(`other data than in the run compared with (${moved.map((a) => `${a.unit}: ${a.data.other_data} of ${a.data.screens} screens`).join('; ')}): the two captures of those screens have under half of their numbers in common, so part of any change in score is the data and not the interface; capture every run from the same known data (a seed or a fixture)`);
  // A confirming run is the one that settles a result, and with one reviewer to a role it settles less
  // than its name says. A screening run is known to be one reviewer's reading.
  const alone = scoredUnits.filter((u) => Object.values(u.roles).some((r) => r.score !== null && r.judges === 1)).map((u) => u.id);
  if (alone.length && card.mode === 'confirm') card.warnings.push(`one reviewer to a role (${alone.join(', ')}): whether a second reviewer would agree is not measured, and one reviewer's grading of one issue decides whether a role counts 74 at most (a major stands) or 75 and more; a change of under ${CONTESTED_SPREAD} points against a run that also had one reviewer is within what two reviewers of the same screens may differ by`);
  writeJson(path.join(run.dir, 'scorecard.json'), card);
  fs.writeFileSync(path.join(run.dir, 'scorecard.md'), renderScorecard(card, cfg, rubric, previous, previousUnits));
  fs.writeFileSync(path.join(run.dir, 'findings.md'), renderFindings(card, rubric));
  const s = card.sensitivity;
  const entry = {
    kind: 'score', run_id: card.run_id, date: card.date, commit: card.commit, mode: card.mode, combine: card.combine, rubric_version: card.rubric_version, rubric_sha: card.rubric_sha, config_sha: card.config_sha, decisions_sha: (card.decisions || {}).sha || null,
    complete, overall_score: card.overall_score, role_scores: card.role_scores, reliable: card.reliable, too_harsh: card.too_harsh,
    sensitivity: s ? { planted: s.planted, answers: s.answers, caught: s.caught, rate: s.rate, clean: s.clean, clean_answers: s.clean_answers, false_alarms: s.false_alarms, false_alarm_rate: s.false_alarm_rate } : null,
    unit_scores: realUnits.map((u) => ({
      id: u.id, overall: u.overall,
      roles: Object.fromEntries(Object.entries(u.roles).map(([r, x]) => [r, x.score])),
      contested: Object.entries(u.roles).filter(([, x]) => x.contested).map(([r]) => r),
      judges: Object.fromEntries(Object.entries(u.roles).map(([r, x]) => [r, x.judges])),
      standing: u.standing
    })),
    problem_counts: card.problem_counts, issue_counts: card.issue_counts, capped: card.capped.length,
    second_looks: Object.fromEntries(['upheld', 'lowered', 'not upheld'].map((o) => [o, card.second_looks.filter((x) => x.outcome === o).length])), unchecked: card.unchecked.length,
    warnings: card.warnings.length
  };
  let ledgerNote = 'not written (--no-ledger)';
  if (!args['no-ledger']) {
    if (ledger.entries.some((e) => e.kind === 'score' && e.run_id === card.run_id) && !args.rescore) ledgerNote = 'already has this run; pass --rescore to append a corrected entry';
    else {
      if (args.rescore) entry.rescore = true;
      // Append only: the ledger is the lifetime record, so earlier lines are never rewritten.
      fs.appendFileSync(ledger.file, JSON.stringify(entry) + '\n');
      ledgerNote = `appended to ${ledger.file}`;
    }
  }
  console.log(JSON.stringify({
    overall_score: card.overall_score, role_scores: card.role_scores, complete, reliable: card.reliable, too_harsh: card.too_harsh,
    previous: previous ? { run_id: previous.run_id, overall_score: previous.overall_score } : null,
    contested: card.contested, capped: card.capped, rebased: card.rebased, second_looks: card.second_looks.map(({ id, reported, outcome, severity }) => ({ id, reported, outcome, severity })), unchecked: card.unchecked,
    sensitivity: card.sensitivity, problem_counts: card.problem_counts,
    // Against the run before, in short; the scorecard lists the serious problems on each side.
    against: card.against.map((a) => (a.problems ? {
      unit: a.unit, run_id: a.run_id, screens_with_other_data: a.data ? `${a.data.other_data} of ${a.data.screens}` : 'not compared',
      reported_in_both: sides(a.problems.both).now.length, more_serious_now: sides(a.problems.both).now.filter((x) => moreSerious(x.p, x.then) > 0).length,
      reported_now_not_then: bySeverity(a.problems.not_then), reported_then_not_now: bySeverity(a.problems.not_now)
    } : { unit: a.unit, run_id: a.run_id, not_compared: a.why })),
    warnings: card.warnings, scorecard: path.join(run.dir, 'scorecard.md'), ledger: ledgerNote
  }, null, 2));
}

// ---------------------------------------------------------------- trend
function cmdTrend(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const { entries } = readLedger(cfg);
  if (!entries.length) { console.log('The ledger is empty.'); return; }
  const lines = [`| Date | Run | Commit | Overall | ${ROLES.join(' | ')} | Reviewers | Rubric | Comparable with previous |`, `|---|---|---|---|${ROLES.map(() => '---').join('|')}|---|---|---|`];
  let prev = null;
  for (const e of entries.filter((x) => x.kind === 'score')) {
    const comparable = !prev ? 'first run' : (prev.rubric_sha === e.rubric_sha && prev.config_sha === e.config_sha ? 'yes' : (prev.rubric_sha !== e.rubric_sha ? 'no: rubric changed' : 'no: config changed'));
    const strict = e.sensitivity ? `caught ${e.sensitivity.caught}/${e.sensitivity.answers}${e.sensitivity.clean_answers ? `, false alarms ${e.sensitivity.false_alarms}/${e.sensitivity.clean_answers}` : ''}${e.reliable === false ? ', too kind' : ''}${e.too_harsh ? ', too harsh' : ''}` : 'not measured';
    lines.push(`| ${e.date} | ${e.run_id}${e.rescore ? ' (rescore)' : ''}${e.complete === false ? ' (some journeys only)' : ''} | ${e.commit} | ${show(e.overall_score)} | ${ROLES.map((r) => show((e.role_scores || {})[r])).join(' | ')} | ${strict} | ${e.rubric_version} | ${comparable} |`);
    prev = e;
  }
  console.log(lines.join('\n'));
}

// ---------------------------------------------------------------- progress
// Where every journey stands against a target, read from the ledger alone, so an improvement effort can
// be picked up in any session: which journeys are there, which is next, which have stopped moving.
function cmdProgress(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  // The target is the user's to set; there is no default, so a loop never runs to a number nobody chose.
  if (!opt(args, 'target')) fail('--target <N> is required: ask the user which score every role of every journey must reach, and record it in improve.md');
  const target = Number(args.target);
  if (!(target > 0 && target <= 100)) fail('--target must be a number from 1 to 100');
  const { entries } = readLedger(cfg);
  // Only lines measured with today's yardstick and journey list, and only the last line of each run.
  const series = entries.filter((e) => e.kind === 'score' && e.rubric_sha === rubric.sha && e.config_sha === cfg.configSha);
  const lastOfRun = series.filter((e, i) => !series.slice(i + 1).some((x) => x.run_id === e.run_id));
  const real = cfg.units.filter((u) => !u.control);
  const journeys = real.map((unit, order) => {
    const history = lastOfRun.map((e, at) => ({ at, e, u: (e.unit_scores || []).find((x) => x.id === unit.id && x.overall !== null) })).filter((h) => h.u);
    const base = { journey: unit.id, weight: unit.weight || 1, order };
    if (!history.length) return { ...base, state: 'not reviewed', rounds: 0 };
    const last = history[history.length - 1];
    const below = Object.entries(last.u.roles).filter(([, s]) => s !== null && s < target).map(([role, score]) => ({ role, score })).sort((a, b) => a.score - b.score);
    // A role whose reviewers disagree is not at target either, whatever its average: what they reported
    // is fixed and the journey reviewed again with fresh reviewers, like any role below target.
    const disputed = last.u.contested || [];
    const gains = history.slice(1).map((h, i) => round(h.u.overall - history[i].u.overall));
    // Stopped moving: two rounds in a row, each gaining less than STALL_GAIN on the journey's overall
    // score. A stalled journey is not given up: it waits until nothing else is open, then needs a
    // different approach from the rounds that stalled.
    const open = below.length > 0 || disputed.length > 0;
    const stalled = open && gains.length >= 2 && gains.slice(-2).every((g) => g < STALL_GAIN);
    const state = !open ? 'at target' : stalled ? 'stalled' : 'below target';
    return { ...base, state, runs: history.map((h) => ({ run_id: h.e.run_id, at: h.at })), rounds: history.length, last_run: last.e.run_id, last_at: last.at, overall: last.u.overall, roles: last.u.roles, below, disputed, ...(last.u.standing ? { standing: last.u.standing } : {}), last_gain: gains.length ? gains[gains.length - 1] : null };
  });
  // Next: carry on with the journey worked on most recently if it is still open; otherwise the heaviest
  // untouched one; and when only stalled journeys are left, the one that has waited longest.
  const open = journeys.filter((j) => j.state === 'below target').sort((a, b) => b.last_at - a.last_at);
  const fresh = journeys.filter((j) => j.state === 'not reviewed').sort((a, b) => b.weight - a.weight || a.order - b.order);
  const waited = journeys.filter((j) => j.state === 'stalled').sort((a, b) => a.last_at - b.last_at || b.weight - a.weight);
  const nextJourney = (open[0] || fresh[0] || waited[0] || {}).journey || null;
  // The target is settled only by a confirming run (a line with no mode predates modes and counts as one).
  const isConfirm = (e) => e.mode !== 'screen';
  const lastComplete = [...lastOfRun].reverse().find((e) => e.complete !== false) || null;
  const full = [...lastOfRun].reverse().find((e) => e.complete !== false && isConfirm(e)) || null;
  const screenAllAtTarget = journeys.length > 0 && journeys.every((j) => j.state === 'at target');
  const fullAtTarget = full ? (full.unit_scores || []).every((u) => Object.values(u.roles || {}).every((s) => s === null || s >= target)) : false;
  const fullDisputed = full ? (full.unit_scores || []).filter((u) => (u.contested || []).length).map((u) => ({ journey: u.id, roles: u.contested })) : [];
  const measured = Boolean(full && full.sensitivity && full.sensitivity.rate !== null && full.sensitivity.rate !== undefined);
  const count = (state) => journeys.filter((j) => j.state === state).length;
  // What the number asks for, in issues: the bands the reviewers score in tie a score to what they left standing.
  const inIssues = target >= 90 ? 'no reviewer leaves a blocker, a major or a minor issue standing; only polish is left'
    : target >= 86 ? 'no reviewer leaves a blocker or a major standing, and none leaves more than one minor issue'
      : target >= 80 ? 'no reviewer leaves a blocker or a major standing, and none leaves more than three minor issues'
        : target >= 75 ? 'no reviewer leaves a blocker or a major issue standing'
          : target >= 25 ? 'no reviewer leaves a blocker standing' : 'nothing in particular: a score this low allows a blocker';
  const out = {
    target, target_in_issue_terms: `For every role of every journey, ${target} or more means roughly: ${inIssues}.`, journeys_at_target: count('at target'), below_target: count('below target'), stalled: count('stalled'), not_reviewed: count('not reviewed'),
    next_journey: nextJourney,
    last_screening_full_run: lastComplete && !isConfirm(lastComplete) ? { run_id: lastComplete.run_id, overall_score: lastComplete.overall_score, role_scores: lastComplete.role_scores } : null,
    last_full_run: full ? { run_id: full.run_id, date: full.date, overall_score: full.overall_score, role_scores: full.role_scores, every_role_at_target: fullAtTarget, reviewers_agree: !fullDisputed.length, disputed: fullDisputed, reviewers_strict_enough: full.reliable, reviewers_too_harsh: Boolean(full.too_harsh) } : null,
    // The target is met only by one run of every journey together: every role of every journey at target,
    // the reviewers agreeing on every one, and the control journey showing the reviewers catch enough.
    target_met: Boolean(full && fullAtTarget && !fullDisputed.length && full.reliable && measured),
    journeys: journeys.map(({ order, last_at, runs, ...j }) => j)
  };
  // A plateau: the scores have stopped answering to the work. Either the last two runs of every journey
  // together each gained under STALL_GAIN overall and nothing has been tried since, or every journey
  // still open has itself stopped moving. Going on is then the user's call, not the loop's.
  const completeRuns = lastOfRun.filter((e) => e.complete !== false && notNull(e.overall_score));
  const overallGains = completeRuns.slice(1).map((e, i) => round(e.overall_score - completeRuns[i].overall_score));
  const stillOpen = count('below target') + count('stalled') > 0;
  const flat = stillOpen && overallGains.length >= 2 && overallGains.slice(-2).every((g) => g < STALL_GAIN) && lastOfRun[lastOfRun.length - 1] === completeRuns[completeRuns.length - 1];
  const onlyStalled = count('stalled') > 0 && count('below target') === 0 && count('not reviewed') === 0;
  out.plateau = !out.target_met && (flat || onlyStalled);
  const next = journeys.find((j) => j.journey === nextJourney);
  const what = (j) => [...j.below.map((b) => `${b.role} at ${b.score}`), ...j.disputed.filter((r) => !j.below.some((b) => b.role === r)).map((r) => `${r} reviewers disagree`)].join(', ');
  if (!out.target_met) {
    const why = flat
      ? `the last two runs of every journey together gained ${overallGains.slice(-2).join(' and ')} points overall, each under ${STALL_GAIN}`
      : next && next.state === 'stalled' ? `only stalled journeys are left below target; ${next.journey} has waited longest (${what(next)}): two reviews in a row gained under ${STALL_GAIN} points` : '';
    out.then = out.plateau
      ? `Stop and ask the user: ${why}. More of the same fixing is unlikely to move the score. Their choices: accept the scores as they stand; try a different approach (say what changes from the work recorded in improve.md); lower the target; or go through the standing issues by hand (findings.md of the last run) and choose which are worth fixing. Record the answer in improve.md before any more fixing.${full && full.too_harsh ? ' The control screens show the reviewers flagging things known to be right: tell the user, since the target may be out of reach for the reviewers rather than for the product.' : ''}`
      : next && next.state === 'below target' ? `Work on ${next.journey} (${what(next)}): fix the top of its fix order, commit, and review it again in a new run with fresh reviewers.`
        : nextJourney ? `Review ${nextJourney}: it has not been reviewed yet.`
          : screenAllAtTarget && !(full && fullAtTarget && !fullDisputed.length) ? 'Every journey is at target in screening runs: confirm it with a confirming run of every journey and the control journey (new-run --confirm).'
          : full && fullAtTarget && !fullDisputed.length ? 'Every role is at target in the last confirming run, but how strict the reviewers were was not shown: run a confirming run with the control journey.'
            : 'No journey is left to work on one at a time: run every journey together in a confirming run (new-run --confirm), with the control journey.';
  }
  // Screens whose arrangement the reviewers keep reporting, and the studies already under way.
  out.layout_studies = studiesDue(cfg, rubric, journeys, (runId) => lastOfRun.findIndex((e) => e.run_id === runId));
  const due = out.layout_studies.due;
  if (!out.target_met && due.length) {
    out.then += ` A layout study is due on ${due.length} screen${due.length === 1 ? '' : 's'} (layout_studies), first ${due[0].journey}${due[0].step ? ` ${due[0].step}` : ''}: reviewers keep reporting how it is arranged, and fixing it in place has not answered them. ${out.plateau ? 'That is one different approach to offer the user' : 'Before more fixes to such a screen, tell the user what a study costs and, unless improve.md records that they do not want one, run it'}: study open.`;
  }
  console.log(JSON.stringify(out, null, 2));
}

// ---------------------------------------------------------------- challenge
// A second look at every major or blocker that one reviewer alone reported: one folder per issue, for a
// fresh specialist of the same role who sees the claim and the evidence and nothing else.
function cmdChallenge(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const run = loadRun(args.run);
  if (run.meta.rubric_sha !== rubric.sha) fail(`a rubric, a brief or the scoring rules changed since this run was created (${run.meta.rubric_sha} -> ${rubric.sha}); start a new run`);
  const only = opt(args, 'unit');
  if (only && !cfg.units.some((u) => u.id === only && !u.control)) fail(`no such journey: ${only}`);
  const tmpRoot = tmpRootFor(args);
  const checks = loadChecks(run);
  const verdicts = loadVerdicts(run);
  const out = [];
  for (const issue of loneSerious(cfg, run)) {
    if (only && issue.unit !== only) continue;
    if (verdicts[issue.id] || checks.list.some((c) => c.issue === issue.id && !c.discarded)) continue;
    const unit = cfg.units.find((u) => u.id === issue.unit);
    const bundle = buildCheckBundle(cfg, rubric, run, unit, issue, tmpRoot);
    checks.list.push(bundle);
    out.push({ issue: issue.id, unit: issue.unit, role: issue.role, severity: issue.severity, ...cfg.starter(bundle.dir) });
  }
  if (checks.list.length) writeJson(checks.file, checks.list);
  console.log(JSON.stringify(out, null, 2));
}

// ---------------------------------------------------------------- regress
// What the capture measured worse than in the earlier run of the same journey, read from the evidence
// alone, before any reviewer is started: a fix that breaks something else shows here first.
const count = (x) => (typeof x === 'number' ? x : typeof x === 'boolean' ? Number(x) : Array.isArray(x) ? x.length : x && typeof x.count === 'number' ? x.count : undefined);
const at = (o, p) => p.split('.').reduce((x, k) => (x === null || x === undefined ? undefined : x[k]), o);
const flip = (x) => (x === undefined ? undefined : Number(!x));
const MEASURES = {
  facts: [
    ['the page scrolls sideways', (f) => count(at(f, 'layout.scrolls_sideways'))],
    ['elements wider than the page', (f) => count(at(f, 'layout.overflowing_elements'))],
    ['text lying on other text', (f) => count(at(f, 'layout.lies_on_something_else.text_on_text'))],
    ['controls lying on other controls', (f) => count(at(f, 'layout.lies_on_something_else.control_on_control'))],
    ['text and a control crossing', (f) => count(at(f, 'layout.lies_on_something_else.text_and_control'))],
    ['text or controls that a pinned bar always covers', (f) => count(at(f, 'layout.under_a_pinned_bar_wherever_the_page_is_scrolled'))],
    ['blocks of words that keep their room and are not drawn', (f) => count(at(f, 'layout.takes_room_but_is_not_drawn'))],
    ['controls smaller than 24 px', (f) => count(at(f, 'targets.smaller_than_24px'))],
    ['controls smaller than 24 px with no room around them', (f) => count(at(f, 'targets.smaller_than_24px_with_no_room_around'))],
    ['form fields without a label', (f) => count(at(f, 'labels.fields_without_label'))],
    ['controls without a name', (f) => count(at(f, 'labels.controls_without_name'))],
    ['images without a text alternative', (f) => count(at(f, 'labels.images_without_alt'))],
    ['pictures that did not load', (f) => count(at(f, 'pictures.did_not_load'))],
    ['pictures drawn larger than their file', (f) => count(at(f, 'pictures.drawn_larger_than_the_file'))],
    ['pictures out of proportion', (f) => count(at(f, 'pictures.out_of_proportion'))],
    ['typefaces the page brings that are not drawn', (f) => (Array.isArray(at(f, 'styles.typefaces')) ? f.styles.typefaces.filter((t) => t.drawn === false && t.comes_with_the_page).length : undefined)],
    ['different looks of button', (f) => count(at(f, 'styles.button_looks'))],
    ['text below the required contrast', (f) => count(at(f, 'text.below_required_contrast'))],
    ['text smaller than 12 px', (f) => count(at(f, 'text.smaller_than_12px'))],
    ['text that was never filled in', (f) => count(at(f, 'text.never_filled_in'))],
    ['links that lead nowhere', (f) => count(at(f, 'links.lead_nowhere'))],
    ['skipped heading levels', (f) => count(at(f, 'structure.skipped_heading_levels'))],
    ['not exactly one top-level heading', (f) => (typeof at(f, 'structure.h1_count') === 'number' ? Number(f.structure.h1_count !== 1) : undefined)],
    ['no main landmark', (f) => flip(at(f, 'structure.has_main_landmark'))],
    ['dialogs larger than the screen', (f) => (Array.isArray(at(f, 'structure.open_dialogs')) ? f.structure.open_dialogs.filter((d) => d.exceeds_viewport).length : undefined)]
  ],
  keyboard: [
    ['keyboard stops that show no focus', (k) => count(at(k, 'summary.nothing_shows_focus'))],
    ['controls the keyboard never reached', (k) => count(at(k, 'summary.never_reached'))],
    ['keyboard stops covered by something else', (k) => count(at(k, 'summary.focus_covered_by_something_else'))]
  ],
  motion: [
    ['things that still move when reduced motion is asked for', (m) => count(at(m, 'with_reduced_motion.elements_that_can_still_move'))],
    // The browser's own score for what moved with no input after the screen was drawn. A third entry is
    // the least change that counts: this one is a fraction, and a small one comes and goes by itself.
    ['layout shift with no input', (m) => count(at(m, 'layout_shift.unexpected.total')), SHIFT_LEAST]
  ]
};
const LEAST_CHANGE = Object.fromEntries(Object.values(MEASURES).flat().filter((x) => x[2]).map(([what, , least]) => [what, least]));
function measuresOf(evidenceDir) {
  const out = new Map();
  for (const [kind, list] of Object.entries(MEASURES)) {
    const dir = path.join(evidenceDir, kind);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      let data;
      try { data = readJson(path.join(dir, file)); } catch (_) { continue; }
      const key = file.replace(/\.json$/, '');
      for (const [what, read] of list) {
        const n = read(data);
        if (n === undefined) continue;
        if (!out.has(key)) out.set(key, {});
        out.get(key)[what] = n;
      }
    }
  }
  return out;
}

function cmdRegress(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const run = loadRun(args.run);
  const against = opt(args, 'against') ? loadRun(args.against, '--against') : null;
  const only = opt(args, 'unit');
  const runsDir = path.dirname(run.dir);
  // When a run was opened: what it recorded itself, or the time of its run.json for runs opened before that was recorded.
  const born = (dir) => { const file = path.join(dir, 'run.json'); let at = NaN; try { at = Date.parse(readJson(file).created_at); } catch (_) { /* fall through */ } return Number.isNaN(at) ? fs.statSync(file).mtimeMs : at; };
  const earlier = against ? [against.dir]
    : fs.readdirSync(runsDir).map((d) => path.join(runsDir, d)).filter((d) => d !== run.dir && fs.existsSync(path.join(d, 'run.json')) && born(d) < born(run.dir)).sort((a, b) => born(b) - born(a));
  const out = {
    how_to_read: `Each entry under "regressions" is something the capture counted that is higher than in the earlier capture of the same journey, step and screen size. A rise is a reason to look at that screen and put it right before any reviewer is started; it is not a verdict, and a rise that is intended can be left. "fixed" lists what went down. "layout shift with no input" is the browser's score for what moved by itself after the screen was drawn; a change under ${SHIFT_LEAST} is not listed. "other_data" lists the screens whose two captures have under half of their numbers in common, counted against the capture that shows fewer (so a column added or removed is not other data): the two captures did not show the same data there, so a count that rose or fell on such a screen may be the data, and so may a change in the reviewers' scores. It is not a regression.`,
    against: {}, regressions: [], fixed: [], other_data: [], not_compared: []
  };
  for (const unit of cfg.units.filter((u) => !u.control && (!only || u.id === only))) {
    const now = measuresOf(path.join(run.dir, 'evidence', unit.id));
    if (!now.size) { out.not_compared.push({ unit: unit.id, why: 'this run holds no measurements for it' }); continue; }
    const prevDir = earlier.find((d) => measuresOf(path.join(d, 'evidence', unit.id)).size > 0);
    if (!prevDir) { out.not_compared.push({ unit: unit.id, why: 'no earlier run holds measurements for it' }); continue; }
    out.against[unit.id] = path.basename(prevDir);
    const before = measuresOf(path.join(prevDir, 'evidence', unit.id));
    for (const [key, values] of now) {
      const [step, size] = key.split('.');
      const old = before.get(key);
      if (!old) { out.not_compared.push({ unit: unit.id, step, size, why: 'not in the earlier capture' }); continue; }
      for (const [what, after] of Object.entries(values)) {
        if (old[what] === undefined || old[what] === after) continue;
        // Rounded first: 0.06 - 0.01 is a hair under 0.05 as a computer holds it, and is a change of 0.05.
        if (round(Math.abs(after - old[what]), 3) < (LEAST_CHANGE[what] || 0)) continue;
        (after > old[what] ? out.regressions : out.fixed).push({ unit: unit.id, step, size, what, before: old[what], after });
      }
    }
    const data = sameData(shownOf(path.join(run.dir, 'evidence', unit.id)), shownOf(path.join(prevDir, 'evidence', unit.id)));
    for (const x of (data && data.which) || []) out.other_data.push({ unit: unit.id, ...x });
  }
  console.log(JSON.stringify(out, null, 2));
  if (out.regressions.length) process.exitCode = 2;
}

// ---------------------------------------------------------------- layout studies
// The loop repairs the arrangement a screen has; it never asks whether another arrangement would serve
// the person better. A layout study does. Two to four other arrangements of the same steps, holding the
// same content and the same actions, are captured beside the one the product has, and fresh reviewers
// who see them under letters rank them. A study measures nothing: it writes no score and no ledger
// line. It ends in a choice, and the choice is the user's; the arrangement chosen is then measured like
// any other change. Everything of a study lives under <review home>/studies/<id>/.
const STUDY_JUDGES = 3;
const STUDY_ALTERNATIVES = { min: 2, max: 4 };
const MARGINS = ['clear', 'close'];
const LETTERS = 'ABCDEFGH';
const CURRENT = 'current';

function loadStudy(arg, flag = '--study') {
  if (!arg || arg === true) fail(`${flag} <study-dir> is required`);
  const dir = path.resolve(arg);
  const file = path.join(dir, 'study.json');
  if (!fs.existsSync(file)) fail(`not a study directory (no study.json): ${dir}`);
  const bundlesFile = path.join(dir, 'bundles.json');
  const bundles = fs.existsSync(bundlesFile) ? readJson(bundlesFile) : [];
  // bundles.json names temporary folders of one machine and is not committed. In a checkout without
  // it, the comparisons already stored say which reviewers reported and in which order each was dealt.
  const stored = path.join(dir, 'comparisons');
  for (const name of fs.existsSync(stored) ? fs.readdirSync(stored).sort() : []) {
    const found = /^judge-(\d+)\.json$/.exec(name);
    if (!found || bundles.some((b) => b.judge === Number(found[1]))) continue;
    bundles.push({ judge: Number(found[1]), dir: null, order: Object.values(readJson(path.join(stored, name)).letters || {}) });
  }
  bundles.sort((a, b) => a.judge - b.judge);
  return { dir, file, meta: readJson(file), bundlesFile, bundles };
}
// A candidate's evidence is laid out as a run's is, so the capture script fills it the same way.
const candidateRun = (study, id) => ({ dir: path.join(study.dir, 'candidates', id), meta: {} });
const comparisonFile = (study, judge) => path.join(study.dir, 'comparisons', `judge-${judge}.json`);
// The screens a study compares: its steps, at every size the journey captures them at.
const studyScreens = (cfg, unit, steps) => expectedScreens(cfg, unit).filter((x) => steps.includes(x.step));
// Beside the picture of a screen that is longer than its window, a study keeps the window alone, as the
// person finds it on arrival: what is in view, and where what is pinned to the window sits, are read there.
const windowPicture = (dir, x) => { const rel = `screens/${x.step}.${x.size}.window.png`; return fs.existsSync(path.join(dir, rel)) ? rel : null; };
const screenOf = (rel) => String(rel).replace(/\.window(\.[a-z]+)$/i, '$1');
function pngHeight(file) {
  const b = Buffer.alloc(24);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, b, 0, 24, 0); } finally { fs.closeSync(fd); }
  return b.toString('latin1', 1, 4) === 'PNG' ? b.readUInt32BE(20) : null;
}

// The arrangements of a study are meant to say the same things. This reads what the pages of each
// candidate say that the pages of the arrangement the product has do not, and the reverse, at the
// steps compared: pages/<step>.<size>.txt, line by line. Lines that are the same but for their
// figures are listed apart (a clock that runs, or data that was not the same), and so are the screens
// where the same words are only set out in other lines.
function studyWording(cfg, study, unit) {
  const m = study.meta;
  const read = (id, x) => {
    const file = path.join(cfg.evidenceDir(candidateRun(study, id), unit), 'pages', `${x.step}.${x.size}.txt`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean) : null;
  };
  // The lines of a that b does not have, each line counted as often as it is there.
  const less = (a, b) => { const left = new Map(); for (const l of b) left.set(l, (left.get(l) || 0) + 1); return a.filter((l) => { const n = left.get(l) || 0; if (n) left.set(l, n - 1); return !n; }); };
  const figureless = (l) => l.replace(/\d+/g, '0');
  // A clock that shows its seconds is read a few seconds apart in each capture: the moment, not the data.
  const clockless = (l) => l.replace(/\b(?:\d{1,2}:\d{2}:\d{2}|\d{4}:\d{2})\b/g, '#');
  const clockOnly = (a, b) => clockless(a) !== a && clockless(a) === clockless(b);
  const wordsOf = (list) => (list.join(' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).sort().join(' ');
  return m.candidates.filter((c) => !c.current).map((c) => {
    const lists = { candidate: new Map(), current: new Map(), figures: new Map(), clock: new Map() };
    const add = (map, key, value, screen) => { if (!map.has(key)) map.set(key, { ...value, screens: [] }); map.get(key).screens.push(screen); };
    const notRead = []; const otherLines = [];
    for (const x of studyScreens(cfg, unit, m.steps)) {
      const screen = `${x.step}.${x.size}`;
      const a = read(CURRENT, x); const b = read(c.id, x);
      if (!a || !b) { notRead.push(screen); continue; }
      const came = less(b, a);
      const gone = less(a, b).filter((g) => {
        const k = came.findIndex((n) => figureless(n) === figureless(g));
        if (k < 0) return true;
        add(clockOnly(g, came[k]) ? lists.clock : lists.figures, figureless(g), { current: g, candidate: came[k] }, screen);
        came.splice(k, 1);
        return false;
      });
      if ((gone.length || came.length) && wordsOf(gone) === wordsOf(came)) { otherLines.push(screen); continue; }
      for (const l of gone) add(lists.current, l, { text: l }, screen);
      for (const l of came) add(lists.candidate, l, { text: l }, screen);
    }
    return { candidate: c.id, only_in_candidate: [...lists.candidate.values()], only_in_current: [...lists.current.values()], figures: [...lists.figures.values()], clock: [...lists.clock.values()], same_words_other_lines: otherLines, not_read: notRead };
  });
}
const worded = (w) => w.only_in_candidate.length + w.only_in_current.length > 0;

function listStudies(cfg) {
  const root = path.join(cfg.home, 'studies');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).sort().map((name) => path.join(root, name)).filter((d) => fs.existsSync(path.join(d, 'study.json'))).map((d) => loadStudy(d));
}

// Where a study stands, from its files alone.
function studyState(cfg, study) {
  const m = study.meta;
  const unit = cfg.units.find((u) => u.id === m.unit && !u.control);
  const stale = !unit || m.config_sha !== cfg.configSha;
  const missing = {};
  if (unit) {
    for (const c of m.candidates) {
      const dir = cfg.evidenceDir(candidateRun(study, c.id), unit);
      const gone = studyScreens(cfg, unit, m.steps).filter((x) => !findEvidence(dir, 'screens', x.step, x.size, IMAGE_EXTS)).map((x) => `screens/${x.step}.${x.size}.png`);
      if (gone.length) missing[c.id] = gone;
    }
  }
  const active = study.bundles.filter((b) => !b.discarded);
  const collected = active.filter((b) => fs.existsSync(comparisonFile(study, b.judge)));
  const compared = fs.existsSync(path.join(study.dir, 'result.json'));
  const state = m.picked ? 'picked' : stale ? 'out of date' : compared ? 'compared' : collected.length >= m.judges ? 'collected' : active.length ? 'comparing' : Object.keys(missing).length ? 'open' : 'captured';
  return { unit, state, missing, active, collected, compared, waiting: active.filter((b) => !collected.includes(b)) };
}

// The arrangement issues one review of a journey reported, by step ("*" where the issue names none).
// Polish is left out: a finishing detail is no reason to rearrange a screen.
function arrangementReports(cfg, runId, unit, ids) {
  const file = path.join(cfg.home, 'runs', runId, 'scorecard.json');
  if (!fs.existsSync(file)) return null;
  // The person's trouble is filed under the number of the step as they met it; a specialist's under the step's id.
  const walked = cfg.stepsFor(unit, 'user');
  const stepOf = (f) => (typeof f.step === 'number' ? (walked[f.step - 1] || {}).id : f.step) || '*';
  return (readJson(file).issues || []).filter((f) => f.unit === unit.id && ids.includes(f.criterion) && f.severity !== 'polish').map((f) => ({ ...f, step: stepOf(f) }));
}
function arrangementIssues(cfg, runId, unit, ids) {
  const reports = arrangementReports(cfg, runId, unit, ids);
  if (!reports) return null;
  const at = {};
  for (const f of reports) (at[f.step] = at[f.step] || []).push(f.criterion);
  return at;
}

// Which screens a layout study is due on. Fixing answers an arrangement issue once; when reviewers who
// never saw the earlier review report one at the same step again, the arrangement itself is in
// question. So: a step of a journey still below target where arrangement issues were reported in both
// of the journey's last two reviews, or in the last review of a journey that has stalled. A step whose
// study is still open is not due, and one whose study was settled is given two reviews first.
function studiesDue(cfg, rubric, journeys, runIndex) {
  const studies = listStudies(cfg);
  const open = studies.filter((s) => !s.meta.picked).map((s) => ({ study: s.dir, journey: s.meta.unit, steps: s.meta.steps, state: studyState(cfg, s).state }));
  if (!rubric.arrangement.length) return { due: [], open, note: 'this reviewer set names no arrangement criteria ("arrangement" in its set.json), so no study is suggested from what the reviewers report' };
  const due = [];
  for (const j of journeys) {
    if (!['below target', 'stalled'].includes(j.state)) continue;
    const runs = j.runs;
    const unit = cfg.units.find((u) => u.id === j.journey);
    const last = arrangementIssues(cfg, runs[runs.length - 1].run_id, unit, rubric.arrangement);
    if (!last) continue;
    const before = (runs.length > 1 ? arrangementIssues(cfg, runs[runs.length - 2].run_id, unit, rubric.arrangement) : null) || {};
    for (const [key, list] of Object.entries(last)) {
      const again = Boolean(before[key]);
      if (!again && j.state !== 'stalled') continue;
      const step = key === '*' ? null : key;
      const mine = studies.filter((s) => s.meta.unit === j.journey && (step === null || s.meta.steps.includes(step)));
      if (mine.some((s) => !s.meta.picked)) continue;
      if (mine.length) {
        const settled = Math.max(...mine.map((s) => runIndex(s.meta.after_run)));
        if (runs.filter((r) => r.at > settled).length < 2) continue;
      }
      const where = step ? 'at this step' : 'across the journey, at no one step';
      due.push({
        journey: j.journey, step, reports: list.length, reports_before: again ? before[key].length : 0, criteria: [...new Set(list)].sort(), weight: j.weight,
        why: again ? `arrangement issues were reported ${where} in both of the last two reviews of the journey` : `the journey has stalled, and its last review reported arrangement issues ${where}`
      });
    }
  }
  due.sort((a, b) => b.reports - a.reports || b.weight - a.weight || a.journey.localeCompare(b.journey));
  return { due: due.map(({ weight, ...d }) => d), open };
}

// What the reviewers said about the arrangement of a journey's steps, review by review: what a new
// arrangement has to answer. Unlike the list in `progress`, this reads the journey's last reviews
// whatever series they belong to: after a change of rubric or config the scores no longer compare,
// but what was said about a screen still describes it.
function studyIssues(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const unit = cfg.units.find((u) => u.id === opt(args, 'unit') && !u.control);
  if (!unit) fail('--unit <journey> is required');
  if (!rubric.arrangement.length) fail('this reviewer set names no arrangement criteria ("arrangement" in its set.json): read the journey\'s findings.md instead');
  const named = (opt(args, 'steps') || '').split(',').map((x) => x.trim()).filter(Boolean);
  const unknown = named.filter((x) => !unit.steps.some((st) => st.id === x));
  if (unknown.length) fail(`--steps: not a step of ${unit.id}: ${unknown.join(', ')}`);
  const count = opt(args, 'runs') ? Number(args.runs) : 2;
  if (!(Number.isInteger(count) && count >= 1)) fail('--runs must be a whole number, 1 or more');
  const scored = readLedger(cfg).entries.filter((e) => e.kind === 'score' && (e.unit_scores || []).some((x) => x.id === unit.id && x.overall !== null));
  const lastOfRun = scored.filter((e, i) => !scored.slice(i + 1).some((x) => x.run_id === e.run_id));
  const reviews = [];
  for (const e of lastOfRun.slice(-count)) {
    const reports = arrangementReports(cfg, e.run_id, unit, rubric.arrangement);
    const present = e.rubric_sha === rubric.sha && e.config_sha === cfg.configSha;
    if (!reports) { reviews.push({ run_id: e.run_id, date: e.date, present_series: present, issues: null, note: 'this run has no scorecard.json here' }); continue; }
    reviews.push({
      run_id: e.run_id, date: e.date, present_series: present,
      issues: reports.filter((f) => !named.length || named.includes(f.step))
        .sort((a, b) => String(a.step).localeCompare(String(b.step)) || SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity] || a.id.localeCompare(b.id))
        .map((f) => ({ step: f.step === '*' ? null : f.step, criterion: f.criterion, severity: f.severity, role: f.role, ...(f.size ? { size: f.size } : {}), statement: f.statement, ...(f.fix ? { fix: f.fix } : {}) }))
    });
  }
  const earlier = reviews.some((r) => !r.present_series);
  console.log(JSON.stringify({
    journey: unit.id, steps: named.length ? named : unit.steps.map((st) => st.id), criteria: rubric.arrangement, reviews,
    ...(reviews.length ? {} : { note: 'this journey has not been scored yet' }),
    ...(earlier ? { earlier_series: 'A review marked "present_series": false was measured with an earlier rubric or config. Its issues still describe the screens; its scores do not compare with today\'s, and an issue filed under a criterion this rubric does not have is not listed.' } : {})
  }, null, 2));
}

function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) { const k = crypto.randomInt(i + 1); [out[i], out[k]] = [out[k], out[i]]; }
  return out;
}

function studyOpen(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const unit = cfg.units.find((u) => u.id === opt(args, 'unit') && !u.control);
  if (!unit) fail('--unit <journey> is required: the journey whose screens are to be arranged another way');
  const list = (key) => (opt(args, key) || '').split(',').map((s) => s.trim()).filter(Boolean);
  const named = list('steps');
  const unknown = named.filter((s) => !unit.steps.some((x) => x.id === s));
  if (unknown.length) fail(`--steps: not a step of ${unit.id}: ${unknown.join(', ')}`);
  const steps = unit.steps.map((s) => s.id).filter((s) => !named.length || named.includes(s));
  const others = list('candidates');
  const bad = others.filter((c, i) => !ID_RE.test(c) || c === CURRENT || others.indexOf(c) !== i);
  if (bad.length) fail(`--candidates: each name is lowercase letters, digits, "-" or "_", used once, and "${CURRENT}" is taken (the arrangement the product has is always in the study): ${bad.join(', ')}`);
  if (others.length < STUDY_ALTERNATIVES.min || others.length > STUDY_ALTERNATIVES.max) fail(`--candidates <a,b[,c]>: name ${STUDY_ALTERNATIVES.min} to ${STUDY_ALTERNATIVES.max} other arrangements. One alone is a single idea set against the screen as it is; a study is for choosing among several.`);
  const judges = opt(args, 'judges') ? Number(args.judges) : STUDY_JUDGES;
  if (!(Number.isInteger(judges) && judges >= 3 && judges % 2 === 1)) fail('--judges must be an odd number, 3 or more, so that a majority exists');
  const clash = listStudies(cfg).find((s) => !s.meta.picked && s.meta.unit === unit.id && s.meta.steps.some((x) => steps.includes(x)));
  if (clash) fail(`a study of these steps is still open: ${clash.dir}. Finish it (study pick) before opening another.`);
  const date = opt(args, 'date') || today();
  const root = path.join(cfg.home, 'studies');
  let id = `${date.replace(/-/g, '')}-${unit.id}`;
  for (let n = 2; fs.existsSync(path.join(root, id)); n += 1) id = `${date.replace(/-/g, '')}-${unit.id}-${n}`;
  const dir = path.join(root, id);
  // The last review of this journey when the study opened: a later study of the same step waits for two more.
  const scored = readLedger(cfg).entries.filter((e) => e.kind === 'score' && e.rubric_sha === rubric.sha && e.config_sha === cfg.configSha && (e.unit_scores || []).some((x) => x.id === unit.id && x.overall !== null));
  const candidates = [{ id: CURRENT, current: true }, ...others.map((c) => ({ id: c }))];
  const meta = {
    study_id: id, date, created_at: new Date().toISOString(), unit: unit.id, steps, judges, candidates,
    // Each reviewer meets the candidates in this order turned by one more place, so each letter falls on each candidate in turn.
    base_order: shuffled(candidates.map((c) => c.id)),
    config_sha: cfg.configSha, ...(rubric.set ? { rubric_set: rubric.set } : {}), after_run: scored.length ? scored[scored.length - 1].run_id : null
  };
  writeJson(path.join(dir, 'study.json'), meta);
  const study = { dir, meta };
  const screens = studyScreens(cfg, unit, steps).map((x) => `screens/${x.step}.${x.size}.png`);
  for (const c of candidates) fs.mkdirSync(path.join(cfg.evidenceDir(candidateRun(study, c.id), unit), 'screens'), { recursive: true });
  console.log(JSON.stringify({
    study_dir: dir, study_id: id, journey: unit.id, steps, reviewers: judges,
    candidates: candidates.map((c) => ({ id: c.id, ...(c.current ? { is: 'the arrangement the product has now' } : {}), evidence: cfg.evidenceDir(candidateRun(study, c.id), unit) })),
    capture: screens,
    then: `Build each other arrangement as real screens, apart from the product (a branch or worktree each): the same content, the same actions and the same journey steps, arranged differently. Serve each from data freshly reset and capture it straight away, with the same journey: capture.cjs --config <config.json> --study ${dir} --candidate <id> [--base-url <address>]. One after another is fine. A candidate that runs a server of its own behind its pages (its own data, its own clock) needs a capture plan of its own, at candidates/<id>/capture.json in the study folder: --base-url moves the pages only. Capture "${CURRENT}" the same way, from the product as it is. In candidates.md, list for each candidate what moved and, apart, anything else that changed (a wording, a figure, a line added or dropped), and put the second list to the user before capturing. Then: study text, study bundle.`
  }, null, 2));
}

function studyTaskMd(cfg, unit, steps, screens, labels, windows) {
  const persona = cfg.personas.get(unit.persona);
  const own = cfg.userViewport(unit);
  const sizes = cfg.viewports.filter((v) => screens.some((x) => x.size === v.id));
  const lines = ['# The task', '', `**Product.** ${cfg.config.app.name}: ${cfg.config.app.description}`, '',
    `**Person.** ${persona.description}`, '', `**Goal.** ${unit.goal}`, '',
    ...(own && sizes.some((v) => v.id === own.id) ? [`**Their own device.** The \`${own.id}\` size below. The product is used at the other sizes too.`, ''] : []),
    '## Steps', '', '| Step | What the person does | What they expect to happen |', '|---|---|---|'];
  for (const s of unit.steps.filter((x) => steps.includes(x.id))) lines.push(`| \`${s.id}\` | ${s.do} | ${s.expect || ''} |`);
  lines.push('', ...sizesTable(sizes), '', '## The arrangements', '',
    `${labels.map((l) => `\`${l}/\``).join(', ')}: one folder each, holding \`screens/<step>.<size>.png\` for the steps and sizes above${windows ? ', and \`screens/<step>.<size>.window.png\` beside every screen that is longer than its window' : ''}.`);
  return lines.join('\n') + '\n';
}

function studyBundle(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const m = study.meta;
  if (m.picked) fail(`this study is settled: ${m.picked.candidate} was picked`);
  if (m.config_sha !== cfg.configSha) fail(`the config changed since this study was opened (${m.config_sha} -> ${cfg.configSha}), so its screens no longer show the journey as it is: open a new study`);
  const { unit, missing, active } = studyState(cfg, study);
  if (Object.keys(missing).length) fail(`not every candidate is captured:\n${Object.entries(missing).map(([c, files]) => `  - ${c}: ${files.join(', ')}`).join('\n')}`);
  const screens = studyScreens(cfg, unit, m.steps);
  const dirOf = (id) => cfg.evidenceDir(candidateRun(study, id), unit);
  const fileOf = (id, x) => findEvidence(dirOf(id), 'screens', x.step, x.size, IMAGE_EXTS);
  // Two candidates with the same pictures are one arrangement captured twice (the wrong branch, the wrong address).
  const print = (id) => sha(screens.map((x) => sha(fs.readFileSync(path.join(dirOf(id), fileOf(id, x))).toString('base64'), 64)).join('\n'), 64);
  const prints = m.candidates.map((c) => [c.id, print(c.id)]);
  const twin = prints.find(([id, p], i) => prints.slice(i + 1).some(([, q]) => q === p));
  if (twin) fail(`${prints.filter(([, p]) => p === twin[1]).map(([id]) => id).join(' and ')} show exactly the same screens: one arrangement was captured twice. Capture each candidate from its own build.`);
  // A picture longer than its window shows neither what is in view on arrival nor where what is pinned
  // to the window sits: the capture keeps the window alone beside it, and a reviewer is given both.
  const windowOf = (x) => cfg.viewports.find((v) => v.id === x.size).height;
  const bare = m.candidates.flatMap((c) => screens.filter((x) => /\.png$/i.test(fileOf(c.id, x)) && pngHeight(path.join(dirOf(c.id), fileOf(c.id, x))) > windowOf(x) && !windowPicture(dirOf(c.id), x)).map((x) => `  - ${c.id}: screens/${x.step}.${x.size}.png (${pngHeight(path.join(dirOf(c.id), fileOf(c.id, x)))} px, in a window of ${windowOf(x)})`));
  if (bare.length) fail(`these screens are longer than their window and have no picture of the window alone beside them (<step>.<size>.window.png), so a reviewer could not tell what is in view on arrival, or where what is pinned to the window sits:\n${bare.join('\n')}\nCapture those candidates again (capture.cjs --study writes both pictures), each from data freshly reset.`);
  const windows = m.candidates.some((c) => screens.some((x) => windowPicture(dirOf(c.id), x)));
  const tmpRoot = tmpRootFor(args);
  const wanted = Math.max((opt(args, 'judges') ? Number(args.judges) : m.judges) - active.length, 0);
  const lastIndex = study.bundles.reduce((n, b) => Math.max(n, b.judge), 0);
  const out = [];
  for (let k = 1; k <= wanted; k += 1) {
    const judge = lastIndex + k;
    const turn = (judge - 1) % m.base_order.length;
    const order = [...m.base_order.slice(turn), ...m.base_order.slice(0, turn)];
    const labels = order.map((_, i) => LETTERS[i]);
    const dir = newBundleDir(tmpRoot);
    fs.writeFileSync(path.join(dir, 'README.md'), readJudgeFile('compare-brief.md')
      .replace(/\{\{COUNT\}\}/g, () => String(order.length))
      .replace(/\{\{LETTERS\}\}/g, () => labels.map((l) => `\`${l}\``).join(', ')));
    fs.writeFileSync(path.join(dir, 'task.md'), studyTaskMd(cfg, unit, m.steps, screens, labels, windows));
    order.forEach((id, i) => {
      fs.mkdirSync(path.join(dir, labels[i], 'screens'), { recursive: true });
      for (const x of screens) for (const rel of [fileOf(id, x), windowPicture(dirOf(id), x)].filter(Boolean)) fs.copyFileSync(path.join(dirOf(id), rel), path.join(dir, labels[i], rel));
    });
    study.bundles.push({ judge, dir, order });
    out.push({ study: m.study_id, judge, ...cfg.starter(dir) });
  }
  writeJson(study.bundlesFile, study.bundles);
  console.log(JSON.stringify(out, null, 2));
  const differ = studyWording(cfg, study, unit).filter(worded).map((w) => w.candidate);
  if (differ.length) console.error(`study bundle: at the steps compared, the pages of ${differ.join(', ')} do not say what the pages of ${CURRENT} say. A reviewer may prefer a wording, not an arrangement: read the lines with study text, and make sure the user accepted each one (candidates.md) before the reviewers are started. The result will list them.`);
}

// A comparison ranks every arrangement, best first, and says what each does better and worse than the
// others, each point citing a screen of that arrangement.
function validateComparison(j, labels, dir) {
  if (!isObject(j)) return ['comparison.json is not a JSON object'];
  const errors = [];
  const ranked = Array.isArray(j.ranking) && j.ranking.length === labels.length && labels.every((l) => j.ranking.includes(l));
  if (!ranked) errors.push(`ranking must list each of ${labels.join(', ')} once, best first`);
  if (!MARGINS.includes(j.margin)) errors.push(`margin must be one of ${MARGINS.join(', ')}`);
  if (!text(j.reason)) errors.push('reason is required');
  const points = (list, tag, label) => {
    if (!Array.isArray(list)) { errors.push(`${tag} must be a list`); return 0; }
    list.forEach((p, i) => {
      if (!isObject(p) || !text(p.what)) { errors.push(`${tag} ${i + 1}: what is required`); return; }
      if (!evidenceOk(p.evidence, dir) || !p.evidence.every((rel) => String(rel).replace(/\\/g, '/').startsWith(`${label}/screens/`))) errors.push(`${tag} ${i + 1}: evidence must cite at least one screen of arrangement ${label} that exists in the folder`);
    });
    return list.length;
  };
  const all = isObject(j.arrangements) ? j.arrangements : {};
  if (!isObject(j.arrangements)) errors.push('arrangements must be an object with one entry per arrangement');
  for (const l of labels) {
    if (!isObject(all[l])) { errors.push(`arrangements.${l} is missing`); continue; }
    const better = points(all[l].better, `arrangements.${l}.better`, l);
    const worse = points(all[l].worse, `arrangements.${l}.worse`, l);
    if (ranked && l === j.ranking[0] && !better) errors.push(`arrangements.${l}.better: the arrangement ranked first needs at least one point that says what puts it first`);
    if (ranked && l === j.ranking[labels.length - 1] && !worse) errors.push(`arrangements.${l}.worse: the arrangement ranked last needs at least one point that says what puts it last`);
  }
  if (ranked) points(j.still_wrong, 'still_wrong', j.ranking[0]);
  else if (!Array.isArray(j.still_wrong)) errors.push('still_wrong must be a list');
  return errors;
}

function studyCollect(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const report = [];
  for (const b of study.bundles) {
    if (b.discarded) continue;
    const note = (status, extra = {}) => report.push({ judge: b.judge, status, ...extra });
    const dest = comparisonFile(study, b.judge);
    if (fs.existsSync(dest)) { retireBundleDir(b.dir); note('collected'); continue; }
    const src = path.join(b.dir, 'comparison.json');
    if (!fs.existsSync(src)) { note('missing', { dir: b.dir }); continue; }
    let parsed;
    try { parsed = readJson(src); } catch (e) { note('invalid', { dir: b.dir, errors: [`comparison.json is not valid JSON: ${e.message}`] }); continue; }
    const labels = b.order.map((_, i) => LETTERS[i]);
    const errors = validateComparison(parsed, labels, b.dir);
    if (errors.length) { note('invalid', { dir: b.dir, errors }); continue; }
    // Put the candidates' names and the real files back, so the stored comparison lines up with the evidence.
    const named = (l) => b.order[labels.indexOf(l)];
    const real = (rel) => { const [l, ...rest] = String(rel).replace(/\\/g, '/').split('/'); return path.posix.join('candidates', named(l), 'evidence', study.meta.unit, ...rest); };
    const point = (p) => ({ what: p.what, evidence: p.evidence.map(real) });
    writeJson(dest, {
      judge: b.judge, letters: Object.fromEntries(labels.map((l) => [l, named(l)])),
      ranking: parsed.ranking.map(named), margin: parsed.margin, reason: parsed.reason,
      arrangements: Object.fromEntries(labels.map((l) => [named(l), { better: parsed.arrangements[l].better.map(point), worse: parsed.arrangements[l].worse.map(point) }])),
      still_wrong: parsed.still_wrong.map(point)
    });
    retireBundleDir(b.dir);
    note('collected');
  }
  if (args['discard-bad']) {
    for (const r of report.filter((x) => x.status !== 'collected')) {
      study.bundles.find((x) => x.dir === r.dir).discarded = true;
      retireBundleDir(r.dir);
      r.status = 'discarded';
    }
  }
  writeJson(study.bundlesFile, study.bundles);
  console.log(JSON.stringify(report, null, 2));
  if (report.some((r) => r.status === 'missing' || r.status === 'invalid')) process.exitCode = 2;
}

// Reviewers of a study make the same point each in their own words. Two points are taken as one when
// they are about the same arrangement, on the same side (better or worse), from different reviewers,
// cite a screen in common and share enough distinctive words; a reviewer's own points are never
// joined to each other. Used only to list each point once in result.md: the comparisons keep every word.
const SAME_POINT = 0.15;
function joinPoints(points) {
  const words = points.map((p) => distinctiveWords(p.what));
  const seenIn = new Map();
  for (const list of words) for (const w of list) seenIn.set(w, (seenIn.get(w) || 0) + 1);
  const vectors = words.map((list) => {
    const v = new Map(list.map((w) => [w, Math.log(1 + points.length / seenIn.get(w))]));
    return { v, length: Math.sqrt([...v.values()].reduce((sum, x) => sum + x * x, 0)) || 1 };
  });
  const alike = (i, k) => { let dot = 0; for (const [w, x] of vectors[i].v) if (vectors[k].v.has(w)) dot += x * vectors[k].v.get(w); return dot / (vectors[i].length * vectors[k].length); };
  const pairs = [];
  for (let i = 0; i < points.length; i += 1) {
    for (let k = i + 1; k < points.length; k += 1) {
      const a = points[i]; const b = points[k];
      if (a.candidate !== b.candidate || a.side !== b.side || a.judge === b.judge || !a.evidence.some((e) => b.evidence.some((o) => screenOf(o) === screenOf(e)))) continue;
      const score = alike(i, k);
      if (score >= SAME_POINT) pairs.push({ i, k, score });
    }
  }
  const group = points.map((_, i) => [i]);
  for (const { i, k } of pairs.sort((a, b) => b.score - a.score || a.i - b.i || a.k - b.k)) {
    const g = group[i]; const h = group[k];
    if (g === h || g.some((x) => h.some((y) => points[x].judge === points[y].judge))) continue;
    const joined = [...g, ...h].sort((a, b) => a - b);
    for (const x of joined) group[x] = joined;
  }
  return [...new Set(group)].map((g) => g.map((x) => points[x]));
}

// The candidates' screens side by side, for whoever chooses: one row per step and size, one column per
// arrangement, under their names. It names the arrangements, so it is never handed to a reviewer.
const SHEET = 'side-by-side.html';
const html = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function writeStudySheet(cfg, study, embed) {
  const m = study.meta;
  const unit = cfg.units.find((u) => u.id === m.unit && !u.control);
  if (!unit) fail(`the config no longer has the journey this study compares (${m.unit})`);
  const resultFile = path.join(study.dir, 'result.json');
  const result = fs.existsSync(resultFile) ? readJson(resultFile) : null;
  const rowOf = (id) => (result ? result.table.find((r) => r.candidate === id) : null);
  const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
  const figure = (c, x) => {
    const dir = cfg.evidenceDir(candidateRun(study, c.id), unit);
    const rel = findEvidence(dir, 'screens', x.step, x.size, IMAGE_EXTS);
    const row = rowOf(c.id);
    const caption = `<figcaption>${html(c.id)}${c.current ? ' <span>as it is now</span>' : ''}${row ? ` <span>ranked first by ${row.first} of ${result.reviewers}</span>` : ''}${m.picked && m.picked.candidate === c.id ? ` <span>chosen by ${html(m.picked.by)}</span>` : ''}</figcaption>`;
    if (!rel) return `<figure>${caption}<p class="none">not captured</p></figure>`;
    const file = path.join(dir, rel);
    const srcOf = (f) => (embed ? `data:${mime[path.extname(f).toLowerCase()]};base64,${fs.readFileSync(f).toString('base64')}` : path.relative(study.dir, f).split(path.sep).map(encodeURIComponent).join('/'));
    const picture = (f, alt) => { const img = `<img src="${srcOf(f)}" alt="${html(alt)}" loading="lazy">`; return embed ? img : `<a href="${srcOf(f)}">${img}</a>`; };
    // Where the screen is longer than its window, the window alone comes first: it is what the person sees.
    const alone = windowPicture(dir, x);
    if (alone) return `<figure>${caption}<p class="what">On arrival, the window alone</p>${picture(path.join(dir, alone), `${c.id}: ${x.step} at ${x.size}, the window on arrival`)}<p class="what">The whole screen, as scrolling shows it. What is pinned to the window may be drawn out of place here.</p>${picture(file, `${c.id}: ${x.step} at ${x.size}, the whole screen`)}</figure>`;
    return `<figure>${caption}${picture(file, `${c.id}: ${x.step} at ${x.size}`)}</figure>`;
  };
  const sections = studyScreens(cfg, unit, m.steps).map((x) => {
    const step = unit.steps.find((st) => st.id === x.step);
    const v = cfg.viewports.find((vp) => vp.id === x.size);
    return [`<section><h2>${html(x.step)} <span>${html(x.size)}, ${v.width} x ${v.height}</span></h2>`, `<p>${html(step.do)}</p>`,
      `<div class="row" style="--w:${Math.min(Math.max(Math.round(v.width / 2), 240), 640)}px">`, ...m.candidates.map((c) => figure(c, x)), '</div></section>'].join('\n');
  });
  const verdict = !result ? '' : result.preferred ? ` The reviewers preferred ${html(result.preferred)}, ranked first by ${result.table.find((r) => r.candidate === result.preferred).first} of ${result.reviewers}; their reasons are in result.md.` : ' The reviewers were split; their reasons are in result.md.';
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Layout study ${html(m.study_id)}</title>
<style>
:root { color-scheme: light dark; }
body { font: 15px/1.45 system-ui, sans-serif; margin: 0; padding: 16px 20px 48px; }
h1 { font-size: 20px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 36px 0 2px; }
h2 span, figcaption span { font-weight: 400; opacity: 0.7; }
figcaption span::before { content: "· "; }
p { margin: 0 0 12px; max-width: 80ch; opacity: 0.8; }
.row { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(var(--w), 1fr); gap: 14px; overflow-x: auto; align-items: start; }
figure { margin: 0; }
figcaption { font-weight: 600; margin: 0 0 6px; }
img { display: block; width: 100%; height: auto; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); }
.none { padding: 24px 12px; border: 1px dashed; }
.what { font-size: 13px; margin: 10px 0 4px; }
</style>
</head>
<body>
<h1>Layout study ${html(m.study_id)}</h1>
<p>Journey ${html(m.unit)}: the same step at the same size in each arrangement, ${m.candidates.length} arrangements side by side.${verdict} This page names the arrangements. It is for whoever chooses, never for a reviewer.</p>
${sections.join('\n')}
</body>
</html>
`;
  const file = path.join(study.dir, SHEET);
  fs.writeFileSync(file, page);
  return file;
}
function studySheet(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const { missing } = studyState(cfg, study);
  const file = writeStudySheet(cfg, study, Boolean(args.embed));
  console.log(JSON.stringify({ sheet: file, ...(args.embed ? { embedded: 'the pictures are inside the file, so it can be sent on its own' } : { needs: 'the candidates\' screens beside it, where they are: open it from the study folder, or write it with --embed to send it on its own' }), ...(Object.keys(missing).length ? { not_captured: missing } : {}) }, null, 2));
}

// What the comparisons add up to. An arrangement is preferred when more than half of the reviewers
// ranked it first; anything less is a split, and is reported as one.
function studyTally(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const m = study.meta;
  const { collected, unit } = studyState(cfg, study);
  if (collected.length < m.judges) fail(`${collected.length} of ${m.judges} comparisons are in: collect the rest, or replace the reviewers that did not report (study collect --discard-bad, then study bundle)`);
  const comps = collected.map((b) => readJson(comparisonFile(study, b.judge)));
  const n = comps.length;
  const ids = m.candidates.map((c) => c.id);
  const rank = (c, id) => c.ranking.indexOf(id) + 1;
  const table = ids.map((id) => {
    const ranks = comps.map((c) => rank(c, id));
    return {
      candidate: id, ...(id === CURRENT ? { current: true } : {}), first: ranks.filter((r) => r === 1).length, last: ranks.filter((r) => r === ids.length).length,
      mean_rank: round(ranks.reduce((a, b) => a + b, 0) / n, 2), ranks,
      // Ranked above each of these by more than half of the reviewers.
      ahead_of: ids.filter((o) => o !== id && comps.filter((c) => rank(c, id) < rank(c, o)).length > n / 2)
    };
  }).sort((a, b) => a.mean_rank - b.mean_rank || b.first - a.first || ids.indexOf(a.candidate) - ids.indexOf(b.candidate));
  const winner = table.find((r) => r.first > n / 2) || null;
  const close = comps.filter((c) => c.ranking[0] === (winner || {}).candidate && c.margin === 'close').length;
  const pick = `study pick --config <config.json> --study ${study.dir} --candidate <id> --by "<the user>"`;
  const wording = unit ? studyWording(cfg, study, unit) : null;
  const then = !winner
    ? `No arrangement was ranked first by more than half of the reviewers: the study is split. Show the user result.md and the screens of each arrangement side by side (side-by-side.html). They may pick one all the same, keep the arrangement the product has, or ask for a new study with a candidate that joins what the reviewers preferred in each. The choice is theirs: ${pick}.`
    : winner.candidate === CURRENT
      ? `The reviewers prefer the arrangement the product has (${winner.first} of ${n} ranked it first): another arrangement of these steps is not what the journey is missing. Show the user result.md; unless they choose otherwise, record that the arrangement stays (${pick.replace('<id>', CURRENT)}) and go on with the ordinary fixes, taking what the reviewers say it still gets wrong.`
      : `${winner.first} of ${n} reviewers ranked ${winner.candidate} first${close ? `; ${close} of them called it close` : ''}. Show the user result.md and the screens of each arrangement side by side (side-by-side.html), with what the preferred one still gets wrong. The choice is theirs, and it need not be the reviewers': ${pick}.`;
  const result = { study_id: m.study_id, journey: m.unit, steps: m.steps, reviewers: n, outcome: winner ? 'clear' : 'split', preferred: winner ? winner.candidate : null, current_preferred: Boolean(winner && winner.candidate === CURRENT), called_close: close, table,
    // What the candidates' pages say that the pages of the arrangement the product has do not: a preference may rest on it.
    ...(wording ? { words_differ: wording.filter((w) => worded(w) || w.figures.length || w.not_read.length).map((w) => ({ candidate: w.candidate, only_in_candidate: w.only_in_candidate.length, only_in_current: w.only_in_current.length, figures: w.figures.length, ...(w.not_read.length ? { not_read: w.not_read } : {}) })) } : {}),
    ...(m.redone ? { earlier: m.redone } : {}), then };
  writeJson(path.join(study.dir, 'result.json'), result);
  const bullets = (list) => (list.length ? list.map((p) => `- ${cell(p.what)} (${p.evidence.map((e) => `\`${e}\``).join(', ')})`) : ['- nothing recorded']);
  // Each point once, in the words of the first reviewer who made it, with who else made it and every
  // screen cited for it. The points several reviewers made come first.
  const said = (judges) => (judges.length === n ? `All ${n} reviewers` : judges.length === 1 ? `Reviewer ${judges[0]}` : `Reviewers ${judges.slice(0, -1).join(', ')} and ${judges[judges.length - 1]}`);
  const joined = joinPoints(comps.flatMap((c) => ids.flatMap((id) => ['better', 'worse'].flatMap((side) => c.arrangements[id][side].map((p) => ({ candidate: id, side, judge: c.judge, what: p.what, evidence: p.evidence }))))));
  const points = (id, side) => {
    const mine = joined.filter((g) => g[0].candidate === id && g[0].side === side);
    if (!mine.length) return ['- nothing recorded'];
    return mine.map((g, at) => ({ at, first: g[0], judges: g.map((x) => x.judge).sort((a, b) => a - b), evidence: [...new Set(g.flatMap((x) => x.evidence))] }))
      .sort((a, b) => b.judges.length - a.judges.length || a.at - b.at)
      .map((g) => `- **${said(g.judges)}.** ${cell(g.first.what)} (${g.evidence.map((e) => `\`${path.posix.basename(e)}\``).join(', ')})`);
  };
  const lines = [`# Layout study ${m.study_id}`, '', `Journey \`${m.unit}\`, steps ${m.steps.map((s) => `\`${s}\``).join(', ')}. ${n} reviewers each ranked ${ids.length} arrangements shown under letters, in a different order for each reviewer.`, '',
    winner ? `**Preferred: \`${winner.candidate}\`**${winner.candidate === CURRENT ? ' (the arrangement the product has)' : ''}, ranked first by ${winner.first} of ${n}.` : '**Split:** no arrangement was ranked first by more than half of the reviewers.', '',
    '| Arrangement | Ranked first by | Ranked last by | Mean rank | Ranked above, by most reviewers |', '|---|---|---|---|---|',
    ...table.map((r) => `| \`${r.candidate}\`${r.current ? ' (as it is now)' : ''} | ${r.first} of ${n} | ${r.last} of ${n} | ${r.mean_rank} | ${r.ahead_of.map((o) => `\`${o}\``).join(', ') || 'none'} |`), ''];
  for (const r of m.redone || []) lines.push(`This comparison replaces an earlier one, set aside on ${r.date}. The reason given: "${cell(r.why)}" Captured again: ${r.recaptured.map((c) => `\`${c}\``).join(', ')}. The earlier comparisons${r.result ? ` and their result (${r.preferred ? `\`${r.preferred}\` preferred` : 'split'})` : ''} are in \`${r.kept}/\`.`, '');
  if (wording) {
    const some = (list) => `${list.slice(0, WORDING_SHOWN).map((l) => `"${cell(l.text)}"`).join('; ')}${list.length > WORDING_SHOWN ? ` (and ${list.length - WORDING_SHOWN} more)` : ''}`;
    const notes = wording.flatMap((w) => [
      ...(w.only_in_candidate.length ? [`- \`${w.candidate}\` says, and \`${CURRENT}\` does not: ${some(w.only_in_candidate)}`] : []),
      ...(w.only_in_current.length ? [`- \`${CURRENT}\` says, and \`${w.candidate}\` does not: ${some(w.only_in_current)}`] : []),
      ...(w.figures.length ? [`- \`${w.candidate}\`: figures differ on ${new Set(w.figures.flatMap((x) => x.screens)).size} screen(s), for example "${cell(w.figures[0].current)}" in \`${CURRENT}\` and "${cell(w.figures[0].candidate)}" here. Check that the candidates showed the same data at the same moment.`] : []),
      ...(w.not_read.length ? [`- \`${w.candidate}\`: the text of ${w.not_read.length} screen(s) was not captured, so it was not compared.`] : [])
    ]);
    lines.push('## Besides the arrangement', '', ...(notes.length
      ? [`The arrangements were to hold the same content. At the steps compared, the text of the candidates' pages differs from the text of \`${CURRENT}\` as listed here, so a reviewer may have preferred a wording, a figure or a piece of content, not an arrangement. Every line, with its screens: \`study text\`.`, '', ...notes]
      : [`At the steps compared, the pages of every candidate say what the pages of \`${CURRENT}\` say, line for line.`]), '');
  }
  lines.push('## What each reviewer said of their first choice', '');
  for (const c of comps) {
    lines.push(`**Reviewer ${c.judge}** ranked ${c.ranking.map((id) => `\`${id}\``).join(', ')} (first and second: ${c.margin}). ${cell(c.reason)} (This reviewer's letters: ${Object.entries(c.letters).map(([l, id]) => `${l} = ${id}`).join(', ')}.)`, '');
    if (c.still_wrong.length) lines.push(`What \`${c.ranking[0]}\` still gets wrong:`, '', ...bullets(c.still_wrong), '');
  }
  lines.push('## Arrangement by arrangement', '',
    `A point that several reviewers made, each in their own words, is listed once, in the words of the first, with every screen cited for it (under \`candidates/<arrangement>/evidence/${m.unit}/screens/\`). Each reviewer's own points are in \`comparisons/\`.`, '');
  for (const r of table) {
    lines.push(`### \`${r.candidate}\`${r.current ? ' (as it is now)' : ''}`, '', '**Better than the others**', '', ...points(r.candidate, 'better'), '', '**Worse than the others**', '', ...points(r.candidate, 'worse'), '');
  }
  lines.push(`The screens of every arrangement, side by side: \`${SHEET}\`.`, '', 'A study chooses between arrangements; it gives no score. The arrangement chosen is measured by the next review of the journey.', '');
  fs.writeFileSync(path.join(study.dir, 'result.md'), lines.join('\n'));
  const sheet = writeStudySheet(cfg, study, false);
  console.log(JSON.stringify({ ...result, result: path.join(study.dir, 'result.md'), sheet }, null, 2));
}

// The choice is the user's, and is recorded with their name. It need not be the reviewers' preference.
function studyPick(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const m = study.meta;
  const resultFile = path.join(study.dir, 'result.json');
  if (!fs.existsSync(resultFile)) fail('this study has no result yet: the user picks after seeing the comparison (study tally)');
  if (m.picked) fail(`already settled: ${m.picked.by} picked ${m.picked.candidate} on ${m.picked.date}`);
  const candidate = m.candidates.find((c) => c.id === opt(args, 'candidate'));
  if (!candidate) fail(`--candidate must be one of ${m.candidates.map((c) => c.id).join(', ')}`);
  if (!opt(args, 'by')) fail('--by "<name>" is required: the choice between arrangements is the user\'s, and is recorded with who made it');
  const result = readJson(resultFile);
  m.picked = { candidate: candidate.id, by: args.by, date: opt(args, 'date') || today(), ...(opt(args, 'why') ? { why: args.why } : {}), reviewers_preferred: result.preferred };
  writeJson(study.file, m);
  // The page that shows the candidates side by side names the choice too, written the way it was.
  const sheetFile = path.join(study.dir, SHEET);
  if (fs.existsSync(sheetFile)) writeStudySheet(cfg, study, fs.readFileSync(sheetFile, 'utf8').includes('src="data:'));
  console.log(JSON.stringify({
    study_id: m.study_id, picked: m.picked,
    then: candidate.current
      ? 'The arrangement stays as it is. Go on with the ordinary fixes; the other candidates can be discarded.'
      : `Bring ${candidate.id} into the product through the project's own change process (where the screens' structure is specified or approved somewhere, that is changed first, by whoever owns it), record the choice where the project keeps its design decisions, commit, and review the journey in a new run with fresh reviewers. The other candidates can be discarded.`
  }, null, 2));
}

function studyStatus(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const studies = opt(args, 'study') ? [loadStudy(args.study)] : listStudies(cfg);
  console.log(JSON.stringify(studies.map((study) => {
    const m = study.meta;
    const s = studyState(cfg, study);
    const next = {
      picked: null,
      'out of date': 'The config changed since this study was opened: its screens no longer show the journey as it is. Open a new study if one is still wanted.',
      open: `${(m.redone || []).length ? 'The comparison is being done again. ' : ''}Capture the candidates still missing screens (capture.cjs --config <config.json> --study ${study.dir} --candidate <id>): ${Object.keys(s.missing).join(', ')}.`,
      captured: 'Every candidate is captured: study text, to see that the candidates say what current says; then study bundle, and start one fresh agent per entry printed.',
      comparing: `${s.waiting.length} reviewer(s) have not reported: study collect; replace any that never will with study collect --discard-bad and study bundle.`,
      collected: 'Every comparison is in: study tally.',
      compared: 'Show the user result.md and the screens of each arrangement side by side (side-by-side.html in the study folder; study sheet --embed writes it as one file that can be sent); record their choice with study pick.'
    }[s.state];
    return { study: study.dir, study_id: m.study_id, journey: m.unit, steps: m.steps, candidates: m.candidates.map((c) => c.id), state: s.state, reviewers: { wanted: m.judges, started: s.active.length, reported: s.collected.length }, ...(Object.keys(s.missing).length && !m.picked ? { missing: s.missing } : {}), ...(m.picked ? { picked: m.picked } : {}), ...(m.redone ? { redone: m.redone } : {}), ...(next ? { next } : {}) };
  }), null, 2));
}

// What the candidates' pages say that the pages of the arrangement the product has do not, before a
// reviewer sees them.
function studyText(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const m = study.meta;
  const unit = cfg.units.find((u) => u.id === m.unit && !u.control);
  if (!unit) fail(`the config no longer has the journey this study compares (${m.unit})`);
  const candidates = studyWording(cfg, study, unit).map((w) => ({ ...w, same: !worded(w) && !w.figures.length && !w.not_read.length }));
  const clean = candidates.every((w) => w.same);
  console.log(JSON.stringify({
    study_id: m.study_id, journey: m.unit, steps: m.steps, compared: `the text of each candidate's pages (pages/<step>.<size>.txt) with the text of ${CURRENT}, line by line, at the steps compared`,
    candidates,
    then: clean
      ? `Every candidate says what ${CURRENT} says. A picture, an icon or a control without words that was added or taken away does not show here: look at the screens too.`
      : `A line listed here is a difference besides the arrangement. Hold each against candidates.md: one the user accepted stays, and the result will say it; any other is taken out of the candidate (or brought into every candidate, ${CURRENT} included) and that candidate is captured again before a reviewer is started. Figures that differ mean the candidates did not show the same data at the same moment: capture them again, each from data freshly reset. Screens under same_words_other_lines only set the same words out in other lines, which an arrangement may do. Lines under clock are a clock on the page that shows its seconds, read a little apart in each capture: they are listed and not counted.`
  }, null, 2));
  if (!clean) process.exitCode = 2;
}

// A comparison is done again only when the reviewers were shown the wrong thing: pictures captured the
// wrong way, or a candidate that differed from the others in more than its arrangement. What they were
// shown and what they said is set aside, never deleted, and the candidates named are captured again.
function studyRedo(args) {
  const rubric = loadRubric(args.config);
  const cfg = loadConfig(args.config, rubric);
  const study = loadStudy(args.study);
  const m = study.meta;
  if (m.picked) fail(`this study is settled: ${m.picked.by} picked ${m.picked.candidate} on ${m.picked.date}. A choice already made is not compared again; a new study of the same steps can be opened.`);
  const s = studyState(cfg, study);
  if (!s.unit) fail(`the config no longer has the journey this study compares (${m.unit})`);
  if (!s.active.length && !s.compared) fail('no reviewer has been started for this study, so nothing needs setting aside: capture the candidate again and go on');
  if (!opt(args, 'why')) fail('--why "<what was wrong with what the reviewers were shown>" is required. A comparison is done again because the pictures were wrong, never because its result is unwelcome; a reviewer that did not report is replaced with study collect --discard-bad and study bundle.');
  const named = (opt(args, 'recapture') || '').split(',').map((x) => x.trim()).filter(Boolean);
  const ids = named.length === 1 && named[0] === 'all' ? m.candidates.map((c) => c.id) : named;
  const unknown = ids.filter((id) => !m.candidates.some((c) => c.id === id));
  if (!ids.length || unknown.length) fail(`--recapture <all|id,id> is required: the candidates whose pictures were wrong and will be captured again (${m.candidates.map((c) => c.id).join(', ')}). Fresh reviewers on the same pictures are not a second opinion, they are a second draw.`);
  const n = (m.redone || []).length + 1;
  const kept = path.posix.join('earlier', String(n));
  const aside = path.join(study.dir, 'earlier', String(n));
  if (fs.existsSync(aside)) fail(`${aside} already exists: move it away first`);
  fs.mkdirSync(aside, { recursive: true });
  const result = s.compared ? readJson(path.join(study.dir, 'result.json')) : null;
  for (const name of ['comparisons', 'result.json', 'result.md']) if (fs.existsSync(path.join(study.dir, name))) fs.renameSync(path.join(study.dir, name), path.join(aside, name));
  for (const id of ids) {
    const from = path.join(candidateRun(study, id).dir, 'evidence');
    if (fs.existsSync(from)) { fs.mkdirSync(path.join(aside, 'candidates', id), { recursive: true }); fs.renameSync(from, path.join(aside, 'candidates', id, 'evidence')); }
    fs.rmSync(path.join(candidateRun(study, id).dir, 'capture-notes.json'), { force: true });
    fs.mkdirSync(path.join(cfg.evidenceDir(candidateRun(study, id), s.unit), 'screens'), { recursive: true });
  }
  for (const b of study.bundles) retireBundleDir(b.dir);
  fs.rmSync(study.bundlesFile, { force: true });
  fs.rmSync(path.join(study.dir, SHEET), { force: true });
  const entry = { date: opt(args, 'date') || today(), why: args.why, recaptured: ids, reviewers_reported: s.collected.length, result: Boolean(result), ...(result ? { preferred: result.preferred } : {}), kept };
  m.redone = [...(m.redone || []), entry];
  writeJson(study.file, m);
  console.log(JSON.stringify({
    study_id: m.study_id, set_aside: aside, ...entry,
    then: `Tell the user that the comparison is being done again, and why. Capture ${ids.join(', ')} again, each from data freshly reset (capture.cjs --config <config.json> --study ${study.dir} --candidate <id>); the candidates not named keep their pictures, so the data and the moment shown must be the same as theirs. Then study text, study bundle, and one fresh agent per entry printed: never a reviewer that saw the earlier pictures. The pictures, comparisons and result set aside stay in ${kept}/ and are committed with the study.`
  }, null, 2));
}

const WORDING_SHOWN = 8;
const STUDY = { issues: studyIssues, open: studyOpen, text: studyText, bundle: studyBundle, collect: studyCollect, tally: studyTally, sheet: studySheet, pick: studyPick, redo: studyRedo, status: studyStatus };
function cmdStudy(args) {
  const action = STUDY[args._[1]];
  if (!action) fail(`usage: uxq.cjs study <${Object.keys(STUDY).join('|')}> --config <config.json> [--study <study-dir>] ...`);
  action(args);
}

const COMMANDS = { status: cmdStatus, progress: cmdProgress, 'new-run': cmdNewRun, bundle: cmdBundle, collect: cmdCollect, challenge: cmdChallenge, score: cmdScore, regress: cmdRegress, trend: cmdTrend, study: cmdStudy };

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = COMMANDS[args._[0]];
  if (!cmd) fail(`usage: uxq.cjs <${Object.keys(COMMANDS).join('|')}> --config <config.json> [--run <run-dir>] ...`);
  cmd(args);
}

// The roles and their evidence are read when asked for: they are the set's once a config names one.
module.exports = { get ROLES() { return ROLES; }, get SPECIALISTS() { return SPECIALISTS; }, get EVIDENCE_KINDS() { return EVIDENCE_KINDS; }, REBASE, disagree, reviewerResult, validateVerdict, numberedDecisions, groupFindings, shownBy, inCommon, sameData, problemsOf, sameProblems, sides, joinPoints, validateSpecialist, validateUser, loadRubric, loadConfig, loadRun, loadStudy, candidateRun, studyScreens, validateComparison, expectedScreens, spawnPrompt, CAP, FINISHED_CAP, OUTCOME_SEVERITY, SEVERITY_WEIGHT };
