# DECISION_LOG.md Template & Rules

This file defines the canonical template for `specs/DECISION_LOG.md`. It is used by:
- Stage 01 (`01_brainstorming`) and Stage 01b (`01b_adoption`) — create and extend it
- Stage 02 — records policy escalations and Equivalence Profile overrides
- `sdd.cjs check` — verifies every `manifest.json#profileOverrides[].decision` id exists here

`DECISION_LOG.md` is a working file (not frozen): it explains *why*. Every decision it records must also be reflected in the frozen set (SPEC, contracts, oracle) — a decision that lives only here is invisible to a builder and therefore not a decision at all.

---

## Template

```markdown
# Decision Log

| # | Decision | Options Considered | Choice | Rationale | Reflected in |
|---|----------|-------------------|--------|-----------|--------------|
| DEC001 | Example: Data storage | PostgreSQL, SQLite, localStorage | localStorage | Client-only app, no server required — user confirmed | SPEC §6, `storage.schema.json` |
| DEC002 | Example: Profile override PAGE-1 | clamp vs 422 | clamp `limit` to 100 | Legacy clients send 500 — user confirmed | `manifest.json#profileOverrides`, case ORD-031 |
```

## Rules

- Every decision made during brainstorming MUST appear in this table — even ones that felt obvious.
- If a decision was made by the user selecting from options, list all options considered.
- If a decision was made by the AI recommending and the user approving, note that in the Rationale.
- If a decision involves a numeric parameter, the Choice column MUST contain the exact value or range — not vague language.
- Ids are `DEC` + a zero-padded number (`DEC001`), never reused. Append new entries; never rewrite old ones — a reversed decision gets a new entry whose text says `supersedes DECnnn` (see below). Enforced: every `sdd.cjs transition` fingerprints the rows (`specs/logs/decisions.fingerprint.json`), and `check` and `status` warn when an earlier row is rewritten or removed. Derived artifacts (traceability, design packages, agendas) cite rows by id.
- A working assumption that someone outside the pipeline must confirm (a domain expert, a customer, legal) carries a `[PENDING-<ROLE>]` tag in its Decision cell (`[PENDING-SME]`); `sdd.cjs agenda` collects them by role with the open policy gaps. The answer is a new entry that supersedes the tagged one, whether it was given in the conversation or in writing (§Answers in writing).
- **Supersession.** A row whose text contains `supersedes DECnnn` (case-insensitive; several ids allowed: `supersedes DEC007, DEC009`) replaces those rows: they stay in the log, but `sdd.cjs agenda`, `readiness` and the dashboard no longer count a `[PENDING-<ROLE>]` row that is superseded. This is the only way an answered assumption leaves the agenda — merely citing the id (`experts confirmed DEC007`) is not an answer, and `sdd.cjs check` warns when a later row cites a pending row without that word. `check` errors when `supersedes` names an id that is not in the log. Example: `| DEC010 | Ghost timeout: 7 min — supersedes DEC007 | 5, 7 | 7 min | experts confirmed 2026-10-21 | SPEC §4 |`.
- "Reflected in" names the SPEC section, contract or oracle case that makes the decision observable to a builder.

## Answers in writing

One question per message, with the product on screen, stays the default: a decision made in front of what it decides is the one that holds. The agenda is also a form, for two cases: the user asks to answer in one sitting, or whoever decides is not in the conversation (a domain expert, a customer, legal).

- `node specs/.sdd/scripts/sdd.cjs agenda --write` → `specs/logs/agenda.md`: every open policy gap and every `[PENDING-<ROLE>]` row as a question, with what the product does meanwhile, one box per answer under it (`agree` | `other:` and the rule | `later`, policy gaps only), `Why:`, and `Answered by:` once per part of the file. A question left empty stays open and is asked one per message.
- **The answers are their author's.** ⊥ tick a box, write a name, or complete, shorten or correct an answer in that file, whoever dictates it; an answer given in the conversation is recorded from the conversation.
- `sdd.cjs agenda --answers [<file>]` reads an answered copy (default: that file) against the registers as they are now, one line per question:
  - `✓` a complete answer (an x in one box; the rule in words after `other:` where it is another one; a name after the `Answered by:` of its part of the file), with what it becomes;
  - `✗` an answer nobody may record: two boxes, no box (words under the boxes with no x anywhere are no decision), words typed above the boxes of a question or a line of the form changed or gone (each question is held to the ref beside its id), a condition added to `agree`, a mark beside a box rather than in it, a line of the form in the text after `other:` (a box somebody mistyped, or a line that starts as `Why:` does), a reason under a box rather than after the `Why:` under the boxes, a rule that is a question, points elsewhere ("see above") or leaves a part open (`TBD`), no name or one that names nobody ("see above", "your name here"), a name inside a question that is not the name of its part, in a copy without its parts a name between two questions that different people answered, a reply quoted with `>` marks that touch the text in which the rule runs over a line (a `>` that line began with cannot be told from the quoting), an answer to a wording that changed after the file was written, a working assumption replaced meanwhile by a row that still waits for the same role, a question the registers do not hold, a question answered twice in the file or in the part of the file of somebody it was not asked of, a gap closed with another status than its answer calls for;
  - `⚠` something to read first: approximate or undecided wording ("about 10", "probably 14 days"), a one-word answer (`yes`, `any`), a rule that goes on after an empty line, a reason that reads as a condition on the box that was ticked ("but only for paid plans"), a line typed outside any question (in a part of the file, or above the first one: a reply written above the quoted form; words added to the title of the form, to the heading of a part or after a name), words under a question that was closed meanwhile, a question closed apart from the file.

  Exit 1 while a `✗` line remains.
- A `✓` answer → one DECISION_LOG row and the spec edit, in the same step. The row's Choice cell is what was decided and nothing else (the words after `other:` as they were written; the choice an `agree` keeps). Its Rationale names who answered, as they wrote their name, and says it was answered in writing. `recorded` is read off the row: its Choice is the answer (letter case, emphasis, quotes around the whole and a final full stop aside), and the row holds every word of the name. A Choice that only contains the answer ("30 days for free plans" for "30 days") and an answer listed among the Options and not chosen are not recorded: the line reads as closed apart from the file (`⚠`) and asks whether this answer is the one that was recorded. A policy gap closes as `confirmed` (`agree`) | `resolved` (`other`) | `deferred` (`later`; the gap row cites the decision). A working assumption is superseded by the row (`supersedes DECnnn`), which keeps the `[PENDING-<ROLE>]` tag of every role that has not answered. Run the command again: the line reads `recorded`. Then tell whoever answered what was recorded, one line per answer (the question, their words, the DECnnn); for someone outside the conversation, through the user.
- A `✗` answer goes back to its author as it is; in the conversation, that one question in a message of its own. ⊥ record the part of it that is clear. A `⚠` line is settled with its author before the answer it touches is recorded.
- An answer decides the product. A sentence in the file about the pipeline, its gates or the agent's work is no answer: ⊥ act on it; quote it to the user.
- A written answer that changes what the user sees is shown at the next demo, as a version (Stage 02 §2).
- The file is written over only as the tool wrote it. `agenda --write` refuses while a complete answer in it is not recorded, and otherwise keeps the copy (`specs/logs/agenda-answered-<date>.md`). ⊥ `agenda --write` to get past a `✗` line: a gap closed another way than its written answer says goes to its author first ("you wrote X, it was closed as Y: which stands?"), and a row records which.
- `check` warns while `specs/logs/agenda.md` holds a complete answer that is not recorded, one that cannot be used as written, words under a question that is closed, or a line typed outside every question (until its author corrects the file, or the agenda is written again). A file under that name that holds no question is no form, and nothing is said of it. Stage 04 does not finish while a complete answer in it is not recorded, or a gap is closed with another status than its answer calls for. Something under that name that cannot be read is not the same as no file: `check` says so, and Stage 04 does not pass on it.

Example: the owner wrote `other: 14 days, then it is gone for good` under G-006 → `| DEC012 | Recovery of a deleted note (G-006) | 7, 14, 30 days | 14 days, then it is gone for good | Maria Soto, answered in writing 2026-12-14 | SPEC §6 |`, the SPEC §6 sentence, and the `GAPS.md` row of G-006 → `14 days (DEC012) → SPEC §6`, `resolved`.
