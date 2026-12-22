<!-- CAVEMAN-ENCODED. DECODER: ! = must/required | ⊥ = forbidden/never | → = leads to/becomes | ∀ = for all | ∃ = exists | ∄ = does not exist | ∈ = in | § = section ref | & = and | | = or -->

# Stage 07: Verification Before Completion & Equivalence Certification

Use when about to claim work is complete, fixed, or passing — requires running verification commands and confirming output before making any success claims; evidence before assertions always. For SDD projects, "complete" means certified at the project's equivalence target.

Claiming work is complete without verification is dishonesty, not efficiency.

## Inputs
- Layer 4 (working): Source code / running build(s)
- Layer 4 (frozen): `specs/SPEC.md`, `specs/contracts/*`, `specs/fixtures/*`, `specs/spec.lock.json`
- Layer 4 (working): `specs/IMPLEMENTATION_PHASES.md`, `specs/dev-swarm-reconciliation.md`
- Layer 4 (working): `specs/vat-checklist.md`, `specs/VAT_REPORT.md` (? UI project)
- Layer 4 (working): `node specs/.sdd/scripts/sdd.cjs status`

## Process

**Core principle:** Evidence before claims, always.

**Violating the letter of this rule is violating the spirit of this rule.**

### The Iron Law

```
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE
```

If you haven't run the verification command in this stage, you cannot claim it passes. The transition gate enforces this: oracle, repeat, UI reference and diff reports older than the start of Stage 07 are rejected, and so is a UI report whose run began before it. Each is read by the moment the report states; the time of a file is never read.

### The Gate Function

```
BEFORE claiming any status or expressing satisfaction:

1. IDENTIFY: What command proves this claim?
2. RUN: Execute the FULL command (fresh, complete)
3. READ: Full output, check exit code, count failures
4. VERIFY: Does output confirm the claim?
   - If NO: State actual status with evidence
   - If YES: State claim WITH evidence
5. ONLY THEN: Make the claim

Skip any step = lying, not verifying
```

### Equivalence Certification

Run in order; stop at the first failure and route it (Failure Routing).

**L1 — Oracle-conformant** (always required; with the default `equivalenceTarget` of 1 it is the whole certification: one build)
1. `node specs/.sdd/scripts/sdd.cjs verify` → frozen set intact.
2. `node specs/.sdd/scripts/sdd.cjs check` → contracts, fixtures, coverage clean.
3. Build + typecheck (`tsc --noEmit` for TypeScript) → exit 0.
4. `node specs/.sdd/scripts/oracle.cjs run` (unfiltered) → 100% passed, 0 errored.
5. `node specs/.sdd/scripts/oracle.cjs repeat` (unfiltered) → every case AND probe observed twice on build A: 0 divergent, 0 errored; and where this lock was certified before (a Class 0 change, a class A fix): 0 changed since that baseline. `--twin <target>` makes the second observation on a second instance of build A (own empty storage).
6. UI projects: frozen UI specs, run with `SDD_UI_OBS_FILE=specs/logs/ui-obs.jsonl` → `specs/logs/ui-e2e.json` with 0 failed, 0 flaky; then `node specs/.sdd/scripts/oracle.cjs diff-ui --a specs/logs/ui-obs.jsonl --reference` → ∀ captured state of the frozen wireframes 0 divergent: the build renders what was frozen (test ids in order, roles, names, text; free only what `uiVariableText` declares). `VAT_REPORT.md` verdict PASS.
7. `IMPLEMENTATION_PHASES.md`: every task `[x]`; `dev-swarm-reconciliation.md`: zero ❌.

Build A that grew from the Stage 02 prototype passing L1 proves the CODE conforms to the oracle — not that the spec alone determines it (the oracle's expectations were partly recorded from that same code). An L1-only certificate ! say so in `EQUIVALENCE_REPORT.md` (row "Build A origin"). Only L2 — a spec-only build B — certifies the spec as sufficient. L1 is nevertheless the default: a second build is a second implementation of every phase, even as a proof build that leaves out what the comparison does not read, so the user asks for it (`equivalenceTarget: 2`) when the spec must be proven sufficient on its own, typically before a release or a hand-over. What they have to decide by is in the report: §Equivalence Report, `What one build leaves open`. Step 5 is what one build can show about itself: on every frozen request, probes included, it answers the same twice outside the declared freedoms, and it still answers as it did when this lock was last certified. It says nothing about a second builder: ⊥ report it as L2. Nor does step 6: it compares one build with the screens captured from its own prototype (a spec-only build B is held to the same captures in its own workspace, Stage 05 there).

**L2 — Equivalence-verified** (only when `manifest.json#equivalenceTarget` = 2, set at the user's request; the default is 1)
1. `node specs/.sdd/scripts/sdd.cjs export ../<project>-eqb` — copies ONLY the frozen set (plus unchecked phases and regenerated entry files) into a fresh directory and marks it as a **proof build**. If build B ran in lockstep (Stage 05 tip), run `sdd.cjs export ../<project>-eqb --update` instead to bring it to the current lock.
2. In a **fresh agent session** opened on that directory — no access to the first implementation, its git history or this conversation; a different model or seed when available — run Stage 05 there. In a proof build that is the Decision Inventory, the build and the oracle loop (`05_development_swarm/CONTEXT.md` §Proof build): ∄ Red Team pass, ∄ README, ∄ reconciliation, ∄ Stage 06 | 07 of its own, because the comparison reads none of them. Done = `sdd.cjs status` there says "Proof build complete"; the same output gives its start command and the SCR drafts it raised.
3. Start both builds against separate, empty storage, each with the frozen build environment (`eval "$(node specs/.sdd/scripts/oracle.cjs env)"`); build B with the `**Run:**` line of its `specs/logs/05-decisions.md`. Set the env vars that `oracle.config.json` targets `a` and `b` reference (e.g. `ORACLE_A_URL`, `ORACLE_B_URL`, their database URLs). Rehearse with build A alone first: `oracle.cjs repeat --twin <second instance of build A>` — what differs between two instances of one build would differ between A and B for the same reason, and costs no build B to find.
4. HTTP / CLI / library interfaces: `node specs/.sdd/scripts/oracle.cjs diff --a a --b b --b-root ../<project>-eqb` → zero divergent cases, zero errored. Probes are included. `--b-root` binds the report to build B's frozen set: the gate refuses if B's lock differs from A's (e.g. B's session re-froze its own copy).
5. Browser interface: run the frozen UI suite against each build with `SDD_UI_OBS_FILE=specs/logs/ui-obs-a.jsonl` and `…-b.jsonl`, and with `SDD_UI_TARGET=a` | `b` (a test that starts from the reset then resets the storage of the build it runs against), then `node specs/.sdd/scripts/oracle.cjs diff-ui --a specs/logs/ui-obs-a.jsonl --b specs/logs/ui-obs-b.jsonl --b-root ../<project>-eqb` → zero divergent observations.
6. Every divergence is an unconstrained degree of freedom: route it to Stage 00 as class C, even when both builds pass the oracle. A spec gap that builder B raises (the `specs/changes/SCR-*.md` drafts of its workspace) is handled the same way — in THIS workspace, never in B's copy, where the tool refuses Stage 00 and `freeze` — and B is re-exported afterwards (`sdd.cjs export ../<project>-eqb --update`: its Stage 05 is open again for what changed). Re-certify after the SCR is applied and both builds are fixed.

Raising the target to L2 is a manifest change (`equivalenceTarget: 2`; after the first freeze a frozen change → user-approved re-freeze), recorded in a DECISION_LOG entry cited by `equivalenceTargetDecision`. Lowering it back takes the same route. ⊥ raise it on the user's behalf.

**Equivalence cadence** (`manifest.json#equivalenceCadence`, default `iteration`; applies only when the target is 2): with `iteration`, every slice certifies L2 before it is complete. With `release`, intermediate slices certify **L1 only**: run the L1 list, keep the lockstep build B green (`sdd.cjs export --update` after each re-freeze, `oracle.cjs diff --phase N` as an early warning), and write `L2 pending` in the report's Certified level row — the gate refuses the report without it. Before a release (or whenever the user asks), run the L2 list and complete with `transition --completed 07 --release`, which requires the fresh zero-divergence diff. ⊥ claim L2 for a slice certified under a pending row; ⊥ release on a pending row.

### Equivalence Report

Write `specs/EQUIVALENCE_REPORT.md`:

```markdown
# Equivalence Report — <system> — YYYY-MM-DD

| Item | Evidence |
|------|----------|
| Lock | v<N> <hash12> — `sdd.cjs verify` ✓ |
| Coverage | <coverage line from `sdd.cjs check`> |
| Build A origin | prototype (02) → Stage 05 / fresh Stage 05 build |
| Oracle (build A) | <passed>/<total> — `specs/logs/oracle/run-default.json` @ <finishedAt> |
| Repeat (build A) | <totalCases> cases and probes observed twice, 0 divergent — `specs/logs/oracle/repeat-default.json` @ <finishedAt>; baseline: first certification of this lock / unchanged since <certifiedAt> |
| UI specs | <expected> passed, 0 failed, 0 flaky — `specs/logs/ui-e2e.json` (UI only) |
| UI reference | <totalCases> captured states rendered as captured, 0 divergent — `specs/logs/oracle/uiref-default.json` @ <finishedAt> (UI only; a frozen set without captured states: "none: compared with nothing") |
| VAT | PASS — `specs/VAT_REPORT.md` (UI only) |
| Dual build | build B from `sdd.cjs export` @ <commit/dir>, model/session: <…> |
| Diff A vs B | <totalCases> cases, 0 divergent — `specs/logs/oracle/diff-a-b.json` @ <finishedAt>, B lock <hash12> |
| UI diff A vs B | <n> observations, 0 divergent — `specs/logs/oracle/uidiff-a-b.json` (UI only) |
| Declared degrees of freedom | <variablePaths + variable matchers summary; UI: every `uiVariableText` pattern> |
| Certified level | L1 Oracle-conformant (default: one build) / L2 Equivalence-verified (DECnnn) / L1 Oracle-conformant, L2 pending (cadence `release`; lockstep diff: <n> cases, <d> divergent) |
| Deferred to next slice | <`GAPS.md` deferred rows: G-nnn (DECnnn), …> |

## What one build leaves open

<the table `node specs/.sdd/scripts/sdd.cjs proof-facts` prints, as printed: 5 rows>
```

**What one build leaves open** = what the tools recorded, in the 5 rows of `node specs/.sdd/scripts/sdd.cjs proof-facts`, pasted as printed: every re-freeze after the freeze of this slice with its SCR and class (+ the SCR files no freeze names); the interpretation diff of the frozen cases and how often it found gaps on the way; what no case would notice; how much of the oracle a spec-only author predicted; where that author worked and who it was declared to be. ! in every report, L1 | L2: the user weighs these rows when deciding on a proof build (§L2), and they stay true of the oracle after one. Counts and their sources only: ⊥ a figure of your own, ⊥ a score | a grade | a verdict made of them, ⊥ a row left out or reworded because it reads badly. The gate holds the report to the rows as the command prints them at the transition (something changed since you pasted → print and paste again); no value in them is refused.

### Common Failures

| Claim | Requires | Not Sufficient |
|-------|----------|----------------|
| Tests pass | Test command output: 0 failures | Previous run, "should pass" |
| Linter clean | Linter output: 0 errors | Partial check, extrapolation |
| Build succeeds | Build command: exit 0 | Linter passing, logs look good |
| Bug fixed | Test original symptom: passes | Code changed, assumed fixed |
| Requirements met | Line-by-line checklist | Tests passing |
| UI looks correct | Stage 06 VAT screenshot evidence | Code inspection, "CSS looks right" |
| Reconciliation complete | `specs/dev-swarm-reconciliation.md` verified zero drift | claim zero drift without file read |
| Oracle-conformant (L1) | Fresh unfiltered `oracle.cjs run` against the current lock + `sdd.cjs verify` | A filtered run, a run against an older lock, builder-written tests |
| Deterministic and unchanged (L1) | Fresh unfiltered `oracle.cjs repeat`: 0 divergent, 0 changed since the baseline | A green `oracle run`: it sends no probe and asserts only what the cases state |
| Renders the frozen screens (L1, UI) | Fresh `oracle.cjs diff-ui --reference` on what this stage's UI run observed: 0 divergent | Green UI specs: a generated test asserts that each test id is there, not their order, their number or the text |
| Equivalence-verified (L2) | Fresh `oracle.cjs diff` between two independently built implementations: 0 divergences | Both builds passing the oracle separately; one build "looking like" the spec; `oracle.cjs repeat` on two instances of one build |
| The spec alone decides the behaviour | L2, as above: only a spec-only build B shows it | An L1 certificate whose rows `What one build leaves open` read well: they count what was looked for and found, not what nobody looked for |

### Failure Routing

- Oracle / UI spec failure, VAT failure, reconciliation drift → Stage 05 (code defect, class A), unless the builder disputes the case → Stage 00.
- `sdd.cjs verify` fails → STOP. Someone changed the frozen set outside change control: restore it (`git checkout`), or route the change through Stage 00 for approval.
- `oracle diff` divergence → Stage 00, class C (spec gap).
- `oracle diff-ui --reference` divergence → the build renders a captured state otherwise: Stage 05 (class A) | the state cannot be reached as captured (stored data that the reset and the setup module of the capture do not create): Stage 00, class B (capture again, `ui-specgen.cjs`) | a value that varies by nature and is not declared: Stage 00, class C (SPEC §9 + `uiVariableText`). ⊥ capture again to make a wrong build pass: a capture is the screen the user approved.
- `oracle repeat`, the two observations differ → a value that varies without being declared: Stage 00, class C (SPEC §9 + `variablePaths`); nondeterminism in the build: Stage 05; state the `reset` hook leaves behind: Stage 00 (the hook is frozen).
- `oracle repeat`, changed since the baseline → the build no longer answers as when this lock was certified: undo the change (Stage 05), or Stage 00 to pin the new behaviour. ⊥ delete or edit `specs/logs/oracle/baseline.json` to pass: the transition log holds its hash, and the gate refuses a certified lock without that file (lost for good → the user records it in `DECISION_LOG.md`; the gate names the row it needs).
- ⊥ patch code or fixtures directly in this stage.

### Red Flags - STOP

- Using "should", "probably", "seems to"
- Expressing satisfaction before verification ("Great!", "Perfect!", "Done!", etc.)
- About to claim completion without verification
- Relying on partial verification (`--phase`, `--case`, `--suite` runs are not evidence)
- Thinking "just this once"
- **ANY wording implying success without having run verification**

### Key Patterns

**Tests:**
```
✅ [Run oracle.cjs run] [See: 34/34 passed] "All oracle cases pass against lock v3"
❌ "Should pass now" / "Looks correct"
```

**Build:**
```
✅ [Run build] [See: exit 0] "Build passes"
❌ "Linter passed" (linter doesn't check compilation)
```

**TypeScript Compilation:**
```
✅ [Run `npx tsc --noEmit`] [See: exit code 0] "No TypeScript errors"
❌ "Build passes" (if the build tool like Vite skips typechecking)
```

**Equivalence:**
```
✅ [Run oracle.cjs diff] [See: 41 cases, 0 divergent] "Builds A and B are equivalent under the oracle"
❌ "Both builds pass the oracle, so they're equivalent"
```

**Reconciliation:**
```
✅ read `specs/dev-swarm-reconciliation.md` → verify zero drift
❌ claim zero drift from memory
```

## Outputs
- Terminal output of verification commands
- `specs/EQUIVALENCE_REPORT.md`
- `specs/logs/oracle/run-*.json`, `repeat-*.json`, `observed-*.json`, `diff-*.json`, `uiref-*.json` (UI); `specs/logs/oracle/baseline.json` (written by the transition)
- `specs/.sdd/_config/sdd-state.json` (via `sdd.cjs transition`)

### Handoff / Transitions
1. **Update state:** `node specs/.sdd/scripts/sdd.cjs transition --completed 07 [--release]` (refuses unless the lock is intact, a fresh unfiltered oracle run is green, a fresh unfiltered `oracle.cjs repeat` shows 0 divergent and nothing changed since the baseline of the lock, (browser) the frozen UI suite passed and a fresh `diff-ui --reference` shows every captured state rendered as captured, `EQUIVALENCE_REPORT.md` was written this stage and carries the rows of `sdd.cjs proof-facts` as the command prints them now, and — for target L2 with cadence `iteration`, or with `--release` — a fresh diff shows zero divergences; cadence `release` without `--release` requires the `L2 pending` row instead). On success the observations of that `repeat` become `specs/logs/oracle/baseline.json`: what the certified build answered on this lock.
2. **Handoff:** Report the certified level with its evidence. Present walkthrough. Give the user the rows `What one build leaves open` as they stand in the report: what a decision on a proof build reads (§L2; the same rows are on the dashboard). ⊥ a score, ⊥ advice for | against a second build that they did not ask for, ⊥ raise the target on their behalf. Show what the slice took: `node specs/.sdd/scripts/sdd.cjs metrics` → the rows of this iteration and its `This iteration` lines (per stage: the time since the previous transition, wall-clock with the waiting in it; the oracle's commands and how long they ran; questions, versions, rounds). ⊥ a figure of your own. List the `deferred` rows of `specs/GAPS.md` (with their DECnnn) as the candidates for the next slice; the user picks, and Stage 01 of the next iteration starts from that list. Next change: Class 0 → Stage 05, Class 1 (next slice) → Stage 01, Class 2 → Stage 00.
