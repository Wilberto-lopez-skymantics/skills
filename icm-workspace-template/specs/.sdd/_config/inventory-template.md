# Adoption Inventory Format (`specs/logs/01b-inventory/`)

Working folder, never frozen; build B never sees it. Stage 01b writes down what its scan of the existing code found, for three reasons: nothing the scan found is lost on the way to the draft (the Count below), the evidence for the sections Stage 03 fills survives until then, and the frozen files cite no code — a `path:line` in `SPEC.md` would be frozen in Stage 04 and wrong after the next commit.

It is a snapshot: true at the scanned commit, and nobody updates it afterwards (`--resume 01b` writes a new one). Stage 03 uses it to know where to look, and reads the code again.

## `index.md` (always)

```markdown
# Inventory
**Scanned:** 2026-10-10, commit `3fa91c2`
**Run:** yes — locally, with the Run line of `02-prototype.md` | no — <reason>
**Not read:** `dist/` (build output), `vendor/` (vendored)

## Count
| Kind | Found | Described | In §1.2 |
|---|---|---|---|
| route | 3 | 2 | 1 |
| command | 0 | 0 | 0 |
| exported call | 0 | 0 | 0 |
| screen | 0 | 0 | 0 |
| message handler | 1 | 1 | 0 |
| scheduled job | 1 | 1 | 0 |

Outbound calls: 1 (listed, not counted).

## Rows
| # | Kind | What | Evidence | Spec | Slice |
|---|---|---|---|---|---|
| 1 | route | `POST /notes` | `src/routes/notes.js:41-88`; observed 2026-10-10 → 201 | §5.1 | 1 |
| 2 | route | `GET /notes` | `src/routes/notes.js:90-131` | §5.2 | 1 |
| 3 | route | `GET /debug/dump` | `src/routes/debug.js:12`; never registered (`src/app.js:30-44`) | §1.2 | — |
| 4 | message handler | `notes.import` queue → creates the notes of a batch | `src/queue/import.js:8-52` | §5.7 | G-014 |
| 5 | scheduled job | nightly: deletes drafts older than `DRAFT_TTL_DAYS` | `src/jobs/purge.js:9-30`; `src/config.js:17` | §4.2 | G-015 |
| 6 | outbound call | `POST <MAIL_URL>/send`, made by row 4 | `src/mail/client.js:14-40` | §5.7 | G-014 |
```

- **Kind** — the kinds the contracts know: `route`, `command`, `exported call`, `screen`; and behavior that starts with no caller: `message handler` (a queue or topic consumer), `scheduled job`. A thing is one row, under the kind by which the outside reaches it: a webhook that arrives as an HTTP request is a `route`. A listener for an event raised inside the same process is not a row; it is part of the row that raises the event. `outbound call` (HTTP client, SDK client, publisher) is listed and not counted: it is an effect of the row that makes it.
- **Rows** are written during the scan (Stage 01b step 2): Kind, What, Evidence. **Found** is the number of rows of the kind.
- **Spec** and **Slice** are filled when the draft is written (step 4). *Spec* is the section that describes the row: §5 for a route | command | exported call, §14 for a screen. A handler | job is described in words where it belongs — the transition or rule it carries out (§4), or an operation (§5) — because no contract kind lists it; Stage 03 decides how it is pinned. `§1.2` is only for a row whose code exists and does not run (dead, disabled, never registered), with the reason there: the whole system is in scope, so a row that runs is always described. *Slice* is `1` for the first slice, else the `G-nnn` of the `deferred` row of `GAPS.md` that holds it.
- **Count** — per kind, Found = Described + In §1.2. It shows that nothing the scan found was dropped on the way to the draft. It cannot show that the scan found everything: *Not read* says what was skipped, and the agent's reverse sample (Stage 01b step 5) looks for what no row covers. The Stage 01b review message quotes this table.
- **Evidence** — `path:line` at the scanned commit. Running the system is optional: `observed <date> → <result>` marks a row confirmed on a local instance started with the Run line (⊥ production, ⊥ a shared environment, ⊥ real data).
- **Not read** — every folder the scan skipped, with the reason. A folder that is not named reads as covered.
- Many rows → one file per kind beside this one (`routes.md`, `screens.md`, …); the Count table stays in `index.md`, which names the files.

## Area files (as needed)

Free form, every statement with its `path:line`. They hold the evidence for what the draft says that is not about one row, and what the draft has no section for yet.

| File | Holds | Feeds |
|---|---|---|
| `auth.md` | how callers are identified, the roles, the checks in the code | §3 of the draft |
| `domain.md` | entities, states, transitions and their guards, rules the code enforces | §4 of the draft; §8 in Stage 03 |
| `ui.md` | components, screen flow, where each token and string comes from | §14 of the draft and `DESIGN.md` |
| `storage.md` | engines, tables, retention, cascades | §6 in Stage 03 |
| `errors.md` | every error the code raises, with its trigger | §7 in Stage 03 |
| `config.md` | env vars, formats, defaults; runtime and database versions | §10 and §12 in Stage 03 |
| `limits.md` | exact numbers: payload sizes, page sizes, timeouts, rate limits | §13 in Stage 03 |
| `tests.md` | what the existing tests pin (evidence for the draft, never the oracle) | the draft |
| `spec-vs-code.md` | an existing specification document against the code, one disagreement per entry | the `policy` rows Stage 01b writes in `GAPS.md` |
