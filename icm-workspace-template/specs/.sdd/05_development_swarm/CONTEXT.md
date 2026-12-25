<!-- CAVEMAN-ENCODED. DECODER: ! = must/required | ⊥ = forbidden/never | → = leads to/becomes | ∀ = for all | ∃ = exists | ∄ = does not exist | ∈ = in | § = section ref | & = and | | = or -->

# Stage 05: Spec-Only Development Swarm

Make the frozen oracle pass using only the frozen spec set. Equivalence follows from that narrowness: a second builder with the same files must reach the same observations without anything this builder knew from elsewhere.

**The oracle is the inner loop.** Per phase: Decision Inventory → build → `oracle.cjs run --phase N` until green → one Red Team pass for what the oracle cannot observe. A phase is done when its cases pass on the final code, the green run is pasted in the log and `sdd.cjs phases --tick` has checked its tasks; ⊥ check a task by hand.

**Build A verifies before it builds.** The prototype already passes most of the oracle: a phase whose cases all pass is ⊥ rebuilt (§Build A: verify before building). Only a phase with a failing case goes through the loop.

> **Build A continues the prototype** accepted in Stage 02 and hardened in Stage 03. From the freeze on, every change to it is driven by a failing oracle case or a cited inventory entry; prototype behavior with no citation is either pinned by the frozen set (keep) or a gap (SCR). **Build B is always spec-only**: it starts from `sdd.cjs export` and never sees the prototype. Its workspace is a proof build (§Proof build): this stage without the Red Team pass, the README and the reconciliation, and no stage after it. Only L2 certifies that the spec, not the prototype, determines the observations.

## Inputs (the ONLY inputs)
- Layer 4 (frozen): `specs/SPEC.md` (+ `specs/spec/*.md`), `specs/DESIGN.md` (UI), `specs/contracts/*`, `specs/fixtures/*`, `specs/wireframes/*.html` (UI), `specs/CODING_STANDARDS.md` (if exists: internal conventions only)
- Layer 4 (working): `specs/IMPLEMENTATION_PHASES.md`
- Layer 3 (reference): `../_config/role-standards.md`, `../_config/iteration-log-format.md` §Development Swarm, `../_config/references/systems-standards.md` (the profile is part of the spec: read the §§ for the project's interfaces)

## Gates

### ⛔ Spec-only context
- Run in a fresh session | sub-agent. ⊥ read Stage 01–04 conversation history, `specs/logs/`, `specs/DECISION_LOG.md` rationale, or any other implementation of this spec.
- Build A exceptions (exactly two): its own codebase (the accepted prototype), and `specs/logs/03-decisions.md` as the seed of its Decision Inventory — citations only, each re-verified against the frozen files. Nothing else under `specs/logs/`; never the prototype conversation. The code is a starting point, the frozen set is the truth.
- A fact the frozen set does not state (value, ordering, message, edge case) = **spec gap**: draft `specs/changes/SCR-NNN.md` (Stage 00 format, class C) and stop work on that item; unaffected items continue. A case you believe wrong → same route (class B); the case stays until the user approves the SCR.

### ⛔ Immutable (anti-tampering)
- ⊥ modify, add or delete any file in the frozen set (`SPEC.md`, `spec/`, `DESIGN.md`, `CODING_STANDARDS.md`, `contracts/`, `fixtures/`, `wireframes/`, `.sdd/`). Relaxing an assertion, skipping a case, altering an expected payload = AUTOMATIC PROCESS FAILURE. A failing case means the CODE is defective — unless an approved SCR says otherwise.
- `node specs/.sdd/scripts/sdd.cjs verify` ! pass before and after every phase. Failing → stop, report, restore (`git checkout -- <file>`).
- Writable under `specs/`: checkboxes in `IMPLEMENTATION_PHASES.md`, `dev-swarm-reconciliation.md`, `logs/**`, `changes/SCR-*` drafts.

## Teams
- **Blue Team (builders):** Infrastructure, Backend, Security, Frontend, Writer (+ specialists the stack needs). Standards: `../_config/role-standards.md`, `specs/CODING_STANDARDS.md`. Query Context7 MCP for framework syntax when available; otherwise web search | training knowledge and note "docs not verified" in the log.
- **Red Team (after the oracle is green: once per phase built in the loop; once over all phases that build A verified green; none in a proof build):** Architect (Spec Enforcer), Compliance Enforcer, DX Auditor, Penetration Tester; + Chaos Engineer and Resource Starver for services and fullstack apps; + Visual QA Tester and Design Token Auditor when `manifest.interfaces` includes `browser`. Scope = what the oracle cannot observe: security, resource bounds, orphan code, dependency justification, token use, spec clauses no case observes. The oracle already decided everything it grades.

## Rules
- **Acceptance evidence** = `oracle.cjs run` 100% green against the current lock (browser projects: + the frozen UI specs, and what they observed compared with the captured states of the frozen wireframes, `oracle.cjs diff-ui --reference`: 0 divergent). Nothing else. Builder tests are allowed outside `specs/` and never count.
- **Graded configuration:** start the build for every oracle run with `eval "$(node specs/.sdd/scripts/oracle.cjs env)"`. Other defaults are fine for development, never for evidence.
- **Observable environment** (SPEC §10) ! match: runtime, database engine/version, collation, timezone. Internals (modules, folders, helpers) are free unless SPEC pins them; list every new runtime dependency with a one-line justification in the reconciliation.
- **Design tokens (UI):** read `specs/DESIGN.md` before any component; every color/font/spacing/radius references a token (hardcoded value that exists as a token = FAIL); component names, `data-testid`s, copy and state ids match wireframes and SPEC §14 exactly (profile UI-1…UI-4): `diff-ui --reference` holds the build to it state by state (§Handoff 1; while phases are open its list is the states not yet rendered as captured). Screenshot each screen the phase touches; the formal visual gate is Stage 06.
- **Docker** (backend-service, fullstack-app): `.dockerignore` whenever a `Dockerfile` is created or modified.
- **TypeScript:** `tsc --noEmit` with zero errors; a bundler build is not a typecheck. Mocked unit tests are not evidence of contract behavior.
- **Orphan check:** every helper is imported and called from the main entry; a module used only by tests = FAIL.
- **Logs:** build A's verification entry and every phase iteration written in full (`../_config/iteration-log-format.md` §Development Swarm) to `specs/logs/05-swarm.md`. ⊥ "internally looped".

## Build A: verify before building
The prototype is the codebase. Before the freeze it passed every generated case, and the domain cases are its own answers, reviewed against the spec. ⊥ rebuild what the oracle accepts. Build B skips this section: its export holds no code.
1. **Run:** `sdd.cjs verify` passes → start the build with the graded configuration → full `node specs/.sdd/scripts/oracle.cjs run` → `node specs/.sdd/scripts/sdd.cjs phases`: per phase, its cases in that run.
2. **Green phases (every case passes) — once, together:**
   a. **Decision Inventory** → `specs/logs/05-decisions.md`, seeded from `specs/logs/03-decisions.md`: ∀ row re-verify its citation against the frozen files. Prototype behavior that no frozen line pins = spec gap → SCR. A green run does not replace this step: the oracle was recorded from this code, so only the citations show what the code decided alone.
   b. **Task audit:** ∀ task of these phases → the code that does it (a row of the reconciliation). ∄ code → build it now (loop steps 2–3).
   c. **One Red Team pass** over these phases (scope: §Teams) → fix + re-run the full oracle, or → SCR draft.
   d. `node specs/.sdd/scripts/sdd.cjs phases --tick` after the run on the final code → checks the tasks of every green phase.
3. **Phases with a failing | erroring case** → the loop below, in order. A phase that step 2 left green and a later fix turns red → the loop too (`phases` reports it).

## Oracle-driven loop (∀ phase, in `IMPLEMENTATION_PHASES.md` order; only unchecked `- [ ]` phases)
"Run continuously" | "finish development" → proceed through every phase without returning to the user.
0. **Pre-flight:** `sdd.cjs verify` passes.
1. **Decision Inventory** (before any code) → `specs/logs/05-decisions.md`: every observable decision the phase requires (status, header, field value, ordering, message, default, limit) with the frozen line that pins it. Uncitable = spec gap → SCR now, not after the code exists. Build B writes its own from scratch.
2. **Build (Blue Team)** against the inventory and the contracts.
3. **Oracle loop:** `node specs/.sdd/scripts/oracle.cjs run --phase N` (browser-only phases: the frozen UI suite) → fix the CODE for each failure → `oracle.cjs run --failed` (the cases that did not pass in the last run and no other: a look, ⊥ evidence) until none is left → `run --phase N` again, whole: 0 failed, 0 errored. A fix that turns another case red shows there → same loop. Hard limit 5 rounds without green → halt & ask the user.
4. **Red Team pass** (once, after green; ⊥ in a proof build): findings → fix + re-run the oracle, or → SCR draft when a spec gap is exposed.
5. **Phase gate:** oracle green on the final code, `sdd.cjs verify` passes, log holds the pasted run and the Red Team table (proof build: the pasted run) → `node specs/.sdd/scripts/sdd.cjs phases --tick` (reads the latest run on the intact lock; a phase without oracle cases is checked once the whole frozen UI suite passes).
6. **Run:** single-command start (`docker compose up -d` for services; the documented command otherwise); DX Auditor verifies; Writer updates `README.md`. Proof build: the start command is one line of `specs/logs/05-decisions.md` (§Proof build); ⊥ README, ⊥ audit.

`--phase N` is cumulative: earlier phases are re-graded as regressions. **Class 0 changes** (refactor, dependency bump): no new phases; the full oracle stays green and `sdd.cjs verify` passes unchanged. `node specs/.sdd/scripts/oracle.cjs repeat` holds the changed build against the baseline of its last certification, probes included: 0 changed (gated at Stage 07; run it here to know now). A difference = the change was observable → undo it | Class 1 | Stage 00.

> **Lockstep build B (only when `manifest.equivalenceTarget` is 2 — recommended there, and the required early warning under `equivalenceCadence: "release"`; with the default target of 1 there is no build B):** `sdd.cjs export ../<project>-eqb` after the freeze; a fresh session builds there phase by phase (§Proof build). Both green → `node specs/.sdd/scripts/oracle.cjs diff --phase N --b-root ../<project>-eqb`. A filtered diff is an early warning, not evidence; divergences → Stage 00, re-freeze, `sdd.cjs export ../<project>-eqb --update`.

## Proof build (build B)
`sdd.cjs export` marks the workspace it writes, and `sdd.cjs status` says "proof build" there. The code of a proof build is compared with build A (`oracle.cjs diff`, run in the main workspace) and never shipped. The comparison reads one thing: a build the oracle accepts. The proof yields a second one: every gap this builder's Decision Inventory raises. What this stage produces besides is read by neither, so a proof build does not produce it.
- **Done here:** §Gates in full; §Rules, except what a rule owes to a step left out (the dependency list of the reconciliation, the screenshots for Stage 06); loop steps 0–3 and the phase gate (`sdd.cjs phases --tick`), ∀ phase. Graded configuration & observable environment ! match: the comparison shows what they decide.
- **Decision Inventory first, from scratch** (loop step 1). ⊥ skip, ⊥ write it after the code: a decision this builder cannot cite is what the proof exists to find. Uncitable | a case believed wrong → `specs/changes/SCR-NNN.md` draft (§Spec-only context), then continue with what it does not touch.
- **Not done here:** the Red Team pass (loop step 4), the README and its audit (step 6), §Reconciliation, Stage 06, Stage 07. `specs/logs/05-swarm.md` holds ∀ phase the inventory rows added and the pasted green run.
- **Start command:** one line `**Run:** <start command>` in `specs/logs/05-decisions.md`. The main workspace starts this build with it for the comparison (Stage 07 §L2 step 3). Nothing else is written about running it.
- **⊥ Stage 00 here, ⊥ `sdd.cjs freeze` here** (the tool refuses both, and every stage but this one): the frozen set is a copy. The SCR drafts go through Stage 00 in the main workspace; its re-freeze reaches this copy with `sdd.cjs export <dir> --update`, which restores every frozen file, keeps the code and the checked tasks whose text is unchanged, and opens this stage again: the inventory then gets what the change decides, or one line that it decides nothing new (`<date>, after the resync to lock v<N>: no new decision`).
- **Complete:** `sdd.cjs transition --completed 05` asks for the intact lock, the green unfiltered run (browser: the frozen UI suite, and its observations compared with the captured states: 0 divergent), and the inventory written this stage with its start command. `sdd.cjs status` then says "Proof build complete" and lists what the main workspace takes over: the start command, the comparison to run, the SCR drafts.

## Reconciliation (after all phases; ⊥ in a proof build)
`specs/dev-swarm-reconciliation.md` (format: `../_config/iteration-log-format.md` §Reconciliation, with its `**Checked:**` line): re-read SPEC and contracts against the code — endpoint fields/params/headers ↔ `openapi.yaml`; migrations ↔ `schema.sql`; frontend components exist with their `data-testid`s; SPEC §12 env vars referenced; new dependencies justified; every task of `IMPLEMENTATION_PHASES.md` ↔ the code that does it (build A: the task audit); full unfiltered `oracle.cjs run` pasted. Drift → fix the CODE; spec wrong → SCR. ⊥ edit a frozen file to match the code. **⛔ GATE:** zero ❌ rows.

## Outputs
- Codebase, `README.md`
- `specs/logs/05-decisions.md`, `specs/logs/05-swarm.md`, `specs/logs/oracle/run-*.json`; browser: `specs/logs/ui-e2e.json`, `specs/logs/ui-obs.jsonl`, `specs/logs/oracle/uiref-default.json`
- `specs/dev-swarm-reconciliation.md`, `specs/changes/SCR-*.md` drafts (if any)
- Proof build: the codebase, `specs/logs/05-decisions.md` with its `**Run:**` line, `specs/logs/05-swarm.md`, `specs/logs/oracle/run-*.json`, `specs/changes/SCR-*.md` drafts (if any). ∄ `README.md`, ∄ reconciliation.
- `specs/.sdd/_config/sdd-state.json` (via `sdd.cjs transition`)

### Handoff / Transitions
1. **Final evidence:** unfiltered `node specs/.sdd/scripts/oracle.cjs run` → 100% green; UI projects also `specs/logs/ui-e2e.json`, from a run with `SDD_UI_OBS_FILE=specs/logs/ui-obs.jsonl` (`oracle-standard.md` §UI specs), then `node specs/.sdd/scripts/oracle.cjs diff-ui --a specs/logs/ui-obs.jsonl --reference` → ∀ captured state of the frozen wireframes 0 divergent. A divergence → the build renders the state otherwise: fix the CODE | the state cannot be reached as captured, or a value varies by nature and is not declared: SCR draft (Stage 00); ⊥ edit a capture, ⊥ add a `uiVariableText` pattern here.
2. **Update state:** `node specs/.sdd/scripts/sdd.cjs transition --completed 05` (refuses unless the lock is intact, the latest unfiltered run on this lock is green, (browser) the frozen UI suite passed and the latest `diff-ui --reference` on this lock shows every captured state rendered as captured, and the reconciliation, written this stage, has zero ❌; in a proof build, in place of the reconciliation: `specs/logs/05-decisions.md` written this stage, with its `**Run:**` line).
3. **Handoff:** UI → `06_visual_acceptance_testing`; otherwise → `07_verification_before_completion`. A proof build ends here: the main workspace goes on with Stage 07 §L2.
