#!/usr/bin/env node
'use strict';
/**
 * The notes-service example's oracle, pointed at instances of the reference build that run in this process.
 * It needs no database and no free port: every instance listens on a port the system picks.
 *
 *   node harness.cjs run [variant]        the oracle on the reference build, or on one of its broken variants
 *   node harness.cjs diff [variant]       two builds compared: the reference against a second instance in the
 *                                         other dialect, or against a broken variant
 *   node harness.cjs repeat [variant]     one build observed twice over every case and probe; with
 *                                         `-- --twin twin`, on two instances of it
 *   node harness.cjs matrix [variant...]  the oracle on every variant: which cases notice which defect
 *   node harness.cjs variants             the broken variants and the rule each one breaks
 *
 * Arguments after `--` go to the oracle, e.g. `run wrong-title -- --case NOTE-003 --verbose`.
 * tests/oracle-reference.test.cjs uses prepare() and pool() from here.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const reference = require('./notes-service.cjs');

const TEMPLATE = path.resolve(__dirname, '../..');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const SDD = path.join(TEMPLATE, 'specs/.sdd/scripts/sdd.cjs');
const BUILD = path.join(__dirname, 'notes-service.cjs');

/**
 * A throwaway copy of the example whose oracle targets are the given instances of the reference build.
 * `instances`: { <target name>: { variant, dialect, delayMs, granularityMs, resetKeepsKeys } }. What an instance leaves out comes
 * from the example's frozen `buildEnv`, as it would for a graded build. The oracle wants a target named
 * `default`: unless the caller names one, it is one more instance of the reference build.
 * Returns { root, urls, cases, oracle(...args) → { code, out }, sdd(...args) → { code, out }, report(name),
 * diary(): the lines of specs/logs/activity.jsonl, swap(name, options): another build behind the same target, close() }.
 */
async function prepare(instances) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-reference-'));
  fs.cpSync(EXAMPLE, path.join(root, 'specs'), { recursive: true });
  const configFile = path.join(root, 'specs/fixtures/oracle.config.json');
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  const running = await reference.start({ default: {}, ...instances }, {
    delayMs: Number(config.buildEnv.SDD_MUTATION_DELAY_MS),
    granularityMs: Number(config.buildEnv.SDD_TIMESTAMP_GRANULARITY_MS),
  });
  // The example resets its database with psql; here the reset hook empties the instance over HTTP.
  config.targets = Object.fromEntries(Object.keys(running.urls).map(name => [name, { baseUrl: running.urls[name], env: { NOTES_RESET_URL: running.resets[name] } }]));
  config.hooks = { reset: { cmd: process.execPath, args: [BUILD, '--reset', '${NOTES_RESET_URL}'] } };
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));

  const casesDir = path.join(root, 'specs/fixtures/cases');
  const cases = fs.readdirSync(casesDir).sort().flatMap(file => JSON.parse(fs.readFileSync(path.join(casesDir, file), 'utf8')).cases);
  // The instances answer from this process, so the oracle must not block it: spawn, never spawnSync.
  const tool = script => (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
  const oracle = tool(ORACLE);
  const sdd = tool(SDD);
  const report = name => JSON.parse(fs.readFileSync(path.join(root, 'specs/logs/oracle', `${name}.json`), 'utf8'));
  // The lines the oracle left in its diary. Read strictly: several oracles append to it at once, and every line must be whole.
  const diaryFile = path.join(root, 'specs/logs/activity.jsonl');
  const diary = () => (fs.existsSync(diaryFile) ? fs.readFileSync(diaryFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const close = async () => { await running.close(); fs.rmSync(root, { recursive: true, force: true }); };
  return { root, urls: running.urls, cases, oracle, sdd, report, diary, swap: running.swap, close };
}

/** Run `work` over `items`, at most `size` at a time; the results keep the order of `items`. */
async function pool(items, size, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i], i); }
  }));
  return results;
}

async function main(argv) {
  const cut = argv.indexOf('--');
  const [command, ...names] = cut < 0 ? argv : argv.slice(0, cut);
  const extra = cut < 0 ? [] : argv.slice(cut + 1);
  for (const name of names) if (!reference.VARIANTS[name]) throw new Error(`unknown variant "${name}" (harness.cjs variants lists them)`);

  if (command === 'variants') {
    for (const [name, defect] of Object.entries(reference.VARIANTS)) console.log(`${name.padEnd(28)} ${defect}`);
    return 0;
  }
  const variants = command === 'matrix' && !names.length ? Object.keys(reference.VARIANTS) : names;
  const instances = {
    run: () => ({ default: { variant: names[0] || null } }),
    diff: () => ({ a: {}, b: names[0] ? { variant: names[0] } : { dialect: 'alt' } }),
    repeat: () => ({ default: { variant: names[0] || null }, twin: { variant: names[0] || null } }),
    matrix: () => Object.fromEntries(variants.map(name => [name, { variant: name }])),
  }[command];
  if (!instances) {
    console.error('usage: harness.cjs run [variant] | diff [variant] | repeat [variant] | matrix [variant...] | variants   [-- <oracle arguments>]');
    return 2;
  }
  const project = await prepare(instances());
  try {
    if (command !== 'matrix') {
      const result = await (command === 'diff' ? project.oracle('diff', '--a', 'a', '--b', 'b', ...extra) : project.oracle(command, ...extra));
      process.stdout.write(result.out);
      return result.code;
    }
    const unnoticed = [];
    await pool(variants, Math.min(8, Math.max(2, os.cpus().length - 1)), async name => {
      const { code, out } = await project.oracle('run', '--target', name, ...extra);
      if (code !== 0 && code !== 1) throw new Error(`the oracle did not run on "${name}":\n${out}`);
      const failing = project.report(`run-${name}`).results.filter(r => r.status !== 'pass');
      if (code === 0) unnoticed.push(name);
      const first = r => (r.failures[0] ? `@${r.failures[0].step} ${r.failures[0].path}` : ' error');
      console.log(`${name.padEnd(28)} ${failing.length ? failing.map(r => r.id.replace(/^NOTE-/, '') + first(r)).join(' · ') : 'NOT NOTICED'}`);
    });
    console.log(unnoticed.length ? `\n${unnoticed.length} of ${variants.length} defect(s) no case notices: ${unnoticed.join(', ')}` : `\nevery one of ${variants.length} defect(s) fails at least one case`);
    return unnoticed.length ? 1 : 0;
  } finally {
    await project.close();
  }
}

if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error(e.message); process.exitCode = 2; });

module.exports = { prepare, pool };
