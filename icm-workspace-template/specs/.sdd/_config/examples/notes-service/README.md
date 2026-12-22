# Reference Example: Notes Service

**This is not your project.** It is a small, complete frozen spec set that shows what the pipeline's outputs look like when they are done right. Imitate its structure and level of precision, not its domain.

| File | Shows |
|---|---|
| `specs/SPEC.md` | `spec-template.md` filled in: invariants as `- **Vn:**`, an explicit Equivalence Boundary, no restated contract content |
| `specs/DECISION_LOG.md` | Policy decisions with the frozen artifact each one is reflected in |
| `specs/contracts/manifest.json` | Project type, artifacts, a justified coverage exemption |
| `specs/contracts/openapi.yaml` | Every operation with an `operationId` and every response status enumerated; shared problem response; `additionalProperties: false`; the default of an optional member declared (`body`), so the generated cases can state it |
| `specs/contracts/errors.json` | Canonical codes with profile statuses plus one domain code |
| `specs/contracts/statecharts.json` | A lifecycle with a guarded transition, terminal retention and the illegal-transition error |
| `specs/contracts/schema.sql` | OCC `version`, millisecond timestamps, keyset index, idempotency table |
| `specs/fixtures/oracle.config.json` | Targets via `${ENV}`, reset hook, `buildEnv` (ENV-5 delay, ENV-6 timestamp granularity), `variablePaths` mirroring SPEC §9, `profileCases.phases` for the one operation no domain case calls (`getHealth`) |
| `specs/fixtures/cases/{create,list,update,publish}.json` | 15 domain cases, written by hand and predicted by a spec-only author. Each cites the SPEC.md rule, invariant or decision it comes from: a note created with `created_at` = `updated_at`, the version moving by one with each change (V1), the default body, the title limits of §13, a replay that creates nothing (V4), order and traversal (V3), the edit of a published note refused (V2) with its preconditions still checked first, a published note deleted |
| `specs/fixtures/cases/generated-profile.json` | 49 cases derived by `oracle.cjs gen-profile-cases` from the contracts and the profile, never edited: routes and undeclared methods, every invalid request with its full sorted `errors[]`, a `limit` written as anything but plain digits (SER-14), content type before parse, lookup before preconditions, idempotency replay / mismatch / in flight (`parallel`), the fingerprint of the body as sent (a default spelled out, a title sent decomposed and then composed) and a stored error replayed, 412 for every form of a non-matching `If-Match` and a concurrent race, merge patch, the publish transition legal and illegal, pagination with an exactly-full last page, a limit written with a leading zero, the default page size and a cursor under another filter. None cites SPEC.md; no case that cites only the profile and the contracts is written by hand |
| `specs/fixtures/cases/generated-probes.json` | 26 probes produced by `oracle.cjs gen-probes`: requests that pass every check the profile puts in order, so that the answer is the operation's own (item probes create a real note first). The other 84 probes of the contract are steps of the generated cases, so `oracle run` grades them on one build |
| `specs/IMPLEMENTATION_PHASES.md` | Phases bound to cumulative `oracle.cjs run --phase N` |
| `specs/GAPS.md` | Gap register: a deferred feature citing its DECnnn, a technical gap resolved via the profile, two prototype decisions confirmed into the contracts |
| `specs/logs/03-rulings.md` | Rulings ledger across rounds 1 and 2 (Stage 03, prototype running): fixed, rejected, advisory and gap rows with their forks |
| `specs/logs/02-prototype.md` | Prototype record (Stage 02): the `Run:` line Stages 03 and 04 start the prototype with, and the Versions table (one row per demo); acceptance lives in `transitions.jsonl`, not here |
| `specs/logs/01-interview.md` | Interview log: one row per question asked, with its answer and the decision or gap it became |
| `specs/logs/03-decisions.md` | Prototype Decision Inventory (Stage 03): every observable decision with its SPEC / contract / profile citation or the gap it opened |

Validated: `node specs/.sdd/scripts/sdd.cjs check --root specs/.sdd/_config/examples/notes-service` passes with full coverage (30/30 operation outcomes, every transition, invariant and error code, 254/254 response fields pinned). The template's repository also runs the cases on every push (`tests/oracle-reference.test.cjs`; the build it uses is not copied into projects): a reference build of this service passes 64/64; `oracle diff` between two instances of it that differ in JSON key order, charset parameter, `detail` wording, cursor form and non-contractual headers reports zero divergences over all 90 cases and probes; and 72 variants that each break one rule (no id tie-breaker, no `has_more` look-ahead, no NFC normalization, a stale `If-Match` accepted, a published note that cannot be deleted, …) each fail the case that pins that rule.

Full coverage is not that proof. An earlier set of 55 cases had the same coverage numbers, and 17 of the 62 variants written by then passed all of it: no case sent `If-Match: *`, a body that is not an object, a key reused on another operation or a 21st note. A rule is pinned only by a request that a wrong build answers differently. Of those 17 defects, 16 broke a clause of a profile rule that no hand-derived case exercised. Those cases are now derived by `gen-profile-cases`, which walks every clause; a person deriving them skipped some.

The cases state headers as a set (`oracle-standard.md` §Matching): a step names the contractual headers its response carries, and `oracle run` fails any other. No case says `{"$absent": true}` about a header. The two newest variants send `Location` on an update and `Allow` on a 404; they passed every case while the grader checked only the headers a step named.

The shipped `oracle.config.json` resets a PostgreSQL database (`psql … TRUNCATE`); point the targets' `DATABASE_URL` at a scratch database to run it against your own build.
