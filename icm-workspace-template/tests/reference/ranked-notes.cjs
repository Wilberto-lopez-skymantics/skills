#!/usr/bin/env node
'use strict';
/**
 * The notes-service reference build with a number in its request body (tests/number-forms.test.cjs).
 *
 * The example sends no number in a body, so none of its cases shows how a build reads one that is written
 * another way (profile SER-14, IDEM-3), nor a build that answers with the float it made of it (SER-15). Here a
 * throwaway copy of the example gets one more member in its
 * contract, an integer `rank` from 1 to 5 that a create must send and a patch may send, and the reference build
 * answers for it (notes-service.cjs, `rank: true`).
 * The copy holds what the generators derive from that contract and nothing else: the example's own cases make
 * notes without a rank. Like the build it uses, this is a stand-in for grading, not a certified build.
 *
 *   rank(doc)                     the example's contract with the member
 *   prepare(instances, options)   the copy, its oracle pointed at instances of the build
 *   VARIANTS                      one deliberate defect each (RANKED_VARIANTS of notes-service.cjs)
 *   node ranked-notes.cjs --variants
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const reference = require('./notes-service.cjs');

const TEMPLATE = path.resolve(__dirname, '../..');
const EXAMPLE = path.join(TEMPLATE, 'specs/.sdd/_config/examples/notes-service/specs');
const ORACLE = path.join(TEMPLATE, 'specs/.sdd/scripts/oracle.cjs');
const BUILD = path.join(__dirname, 'notes-service.cjs');
const L = require(path.join(TEMPLATE, 'specs/.sdd/scripts/sdd-lib.cjs'));

const VARIANTS = reference.RANKED_VARIANTS;
const RANK = { type: 'integer', minimum: 1, maximum: 5 };

/** The example's contract with `rank`: required in a note and in a create, optional in a patch. */
function rank(doc) {
  const schemas = doc.components.schemas;
  for (const name of ['Note', 'NoteCreate', 'NotePatch']) schemas[name].properties.rank = { ...RANK };
  for (const name of ['Note', 'NoteCreate']) schemas[name].required = [...schemas[name].required, 'rank'];
  return doc;
}

/**
 * A throwaway copy of the example with `rank` in its contract, whose oracle targets are the given instances of
 * the build. `instances`: { <target>: { variant, dialect } }; a target named `default` is added unless the caller
 * names one. `contract(doc)` changes the contract further before anything is derived from it.
 * Returns { root, urls, oracle(...args) → { code, out }, json(rel), made: the output of the two generators,
 * report(name), cases(file), close() }.
 */
async function prepare(instances = {}, { contract = () => {} } = {}) {
  for (const options of Object.values(instances)) {
    if (options.variant && !VARIANTS[options.variant] && !reference.VARIANTS[options.variant]) throw new Error(`unknown variant "${options.variant}" (--variants lists them)`);
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-ranked-'));
  try { return await rankedCopy(root, instances, contract); } catch (e) { fs.rmSync(root, { recursive: true, force: true }); throw e; }
}

/** prepare(), in a folder that exists: the caller removes it when this throws. */
async function rankedCopy(root, instances, contract) {
  const at = rel => path.join(root, rel);
  fs.cpSync(EXAMPLE, at('specs'), { recursive: true });
  const json = rel => JSON.parse(fs.readFileSync(at(rel), 'utf8'));
  const write = (rel, value) => fs.writeFileSync(at(rel), JSON.stringify(value, null, 2));

  const { doc } = L.loadOpenApi(at('specs/contracts/openapi.yaml'), root);
  rank(doc);
  contract(doc);
  write('specs/contracts/openapi.json', doc);
  fs.rmSync(at('specs/contracts/openapi.yaml'));
  const manifest = json('specs/contracts/manifest.json');
  manifest.artifacts.openapi = 'openapi.json';
  write('specs/contracts/manifest.json', manifest);
  for (const file of fs.readdirSync(at('specs/fixtures/cases'))) fs.rmSync(at(`specs/fixtures/cases/${file}`));

  const config = json('specs/fixtures/oracle.config.json');
  // Concurrency is not what this copy is for: without the ENV-5 delay no case of it is derived, and a run is short.
  delete config.buildEnv.SDD_MUTATION_DELAY_MS;
  const named = { default: {}, ...instances };
  const running = await reference.start(
    Object.fromEntries(Object.entries(named).map(([name, options]) => [name, { ...options, rank: true }])),
    { granularityMs: Number(config.buildEnv.SDD_TIMESTAMP_GRANULARITY_MS) },
  );
  config.targets = Object.fromEntries(Object.keys(named).map(name => [name, { baseUrl: running.urls[name], env: { NOTES_RESET_URL: running.resets[name] } }]));
  config.hooks = { reset: { cmd: process.execPath, args: [BUILD, '--reset', '${NOTES_RESET_URL}'] } };
  config.profileCases = { phases: { getHealth: 1, listNotes: 1, createNote: 1, getNote: 1, updateNote: 1, deleteNote: 1, publishNote: 1 } };
  write('specs/fixtures/oracle.config.json', config);

  // The instances answer from this process, so the oracle must not block it: spawn, never spawnSync.
  const oracle = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ORACLE, ...args, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, out }));
  });
  const close = async () => { await running.close(); fs.rmSync(root, { recursive: true, force: true }); };
  const made = {};
  try {
    made.profile = await oracle('gen-profile-cases');
    made.probes = await oracle('gen-probes');
    if (made.profile.code !== 0 || made.probes.code !== 0) throw new Error(`the generators did not run:\n${made.profile.out}\n${made.probes.out}`);
  } catch (e) { await running.close(); throw e; }
  return {
    root, urls: running.urls, oracle, json, made, close,
    cases: file => json(`specs/fixtures/cases/${file}`).cases,
    report: name => json(`specs/logs/oracle/${name}.json`),
  };
}

if (require.main === module) {
  if (process.argv.includes('--variants')) for (const [name, defect] of Object.entries(VARIANTS)) console.log(`${name.padEnd(28)} ${defect}`);
  else { console.error('usage: ranked-notes.cjs --variants   (tests/number-forms.test.cjs runs the oracle on this build)'); process.exitCode = 2; }
}

module.exports = { VARIANTS, RANK, rank, prepare };
