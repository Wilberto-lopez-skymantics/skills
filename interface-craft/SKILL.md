---
name: interface-craft
description: Guides the building, changing, fixing and reviewing of product interfaces to a high standard of design quality, by conducting a vendored set of specialist design references (accessibility, layout, type, colour, writing, surfaces, motion, gestures, touch behaviour, forms, navigation, search, waiting states, charts) through one entry point that settles which reference owns each topic, which value wins where they disagree, how severe a problem is, and what a good result looks like on the screen. Use this whenever the user asks to build, restyle, polish or fix a screen, component or flow of an application, to fix issues found by a UI or UX review, to make an interface look or feel better, to add or correct motion, or to check interface work before handing it back, even if they do not name this skill. Not for marketing or landing pages.
---

# Interface craft

This skill is a conductor. It holds no design rules of its own beyond a few working rules. It
knows where the rules are, which one applies, and what the result must look like.

The rules live in `sources/`: skill folders from three public repositories, copied unchanged at
pinned commits with their licences. Their files are still named `SKILL.md`, but inside this
package they are **reference files, reached only through this conductor**. Do not install them
as skills of their own and do not follow their instructions about how to greet, what to ask or
how to format a report (`references/ownership.md` says why).

## When to use it

Use it when building, changing or fixing the interface of a product: an application people log
in to and work in. It is stack-neutral and says nothing about which framework or styling tool to
use.

- It is not for marketing or landing pages. Those persuade a visitor; this is for screens a
  person works in.
- If the project has stack conventions (a styling system it requires, rules for its markup, a
  design document that is the authority for values; the `frontend-ui-design` skill is one such
  set, where it is installed), those say **how** the code is written. This
  skill says **what** the result must be. Follow both; where the project's design document
  settles a value, it is the project's design system in the order below. Where a stack convention
  also names a look (a palette to reach for, a dark variant on everything, a colour for the focus
  ring), treat that part as a source: it gives way to the project's decisions and tokens, and
  where it is all a product has, it is a placeholder and not the product's look ("When no look
  is recorded").

## Order of authority

When two things disagree, the higher one wins.

1. The project's decisions file, `design-decisions.md` (`references/decisions-format.md`).
2. The project's existing design system and tokens.
3. This skill's ownership table (`references/ownership.md`).
4. The source file that owns the topic.

A source file never overrides the first three. If the project already has a value, that value is
the answer, even when a source would choose differently.

Three cases the order does not settle by itself:

- **The project has no look to protect:** no Style section and no tokens. That is not a gap to
  fill from a source. See "When no look is recorded".
- **The project freezes its design** (a design document, approved wireframes, an accepted
  prototype). What is built, and what a decision does, depends on the state the project is in:
  nothing frozen yet, frozen, or with a change open. Find out which before acting
  (`references/decisions-format.md`, "Where the project freezes its design").
- **The project keeps a decision log of its own.** A later decision there can overtake an entry
  of the decisions file without anyone bringing it across. Look before relying on the file
  (`references/decisions-format.md`, "Beside a decision log of the project's own").

## Working rules

**Fix in this order.** Stop at the first step that solves the problem.

1. Delete: remove the thing that causes the problem.
2. Use the platform: a native element or behaviour that already does it.
3. Reuse what the project has: an existing token, component or pattern.
4. Correct the value.
5. Add something new.

**Fix once, at the source.** When a problem comes from a shared token or component, fix the token
or the component, not each screen that shows it.

**No second value.** Where the project has a value for something, do not introduce another. Where
it has none, there are two cases, and in neither is one invented in a leaf:

- **How a thing is made, a standard or a source settles:** a ratio, a least size, a duration, a
  missing step of spacing or a corner, how a dialog holds focus. In a product that has a look,
  take it from the owner of the topic in `references/ownership.md`, add it once as a shared token
  or component, and list it in the hand-back. It needs no question. (A product with no look at
  all: "When no look is recorded".)
- **What the product is to look like and be called, its owner settles:** a colour with a new
  meaning, a name, an arrangement, where the interface offers a thing. Propose it, as the two
  rules at the end of this list say. What the product does at all is not a design decision: it
  belongs to the project's specification.

**Say less on the screen.** A screen that explains itself in sentences is a screen whose labels and
controls do not. Before a line of description, a hint under a field or a paragraph in an empty
state is added, try in this order: a clearer label; the value itself; nothing. A heading is not
followed by a sentence that says it again. A hint stays only where the label cannot carry what the
person needs before they type. Delete every word that does no work
(`sources/jakub/skills/better-writing/SKILL.md`). Where the project captures its screens with
`ux-quality-score`, the measurements count it for each screen: `words.of_which.running_text`, and
the longest blocks of it. Its content rubric holds a screen to this under C8. Values in a table are
not what this rule is about.

**Say what you changed and where it shows.** Hand back a list: each change, the file, and the
screens and states where the difference can be seen, so a reviewer can look there.

**Do not decide for the owner.** The owner is whoever answers for the product's look and scope:
the person who gave you the task, unless the project names someone else. If the work needs a
choice of taste or scope that the decisions file does not hold, propose the entry and ask. Until
the owner has said yes it is not a decision: do not write it into the file and do not cite it as
one. After their yes the entry is written in their name, by them or by you.

**Make the question cheap to answer.** A question the owner cannot answer in a word waits, and so
does everything behind it. Give the options, the one you recommend and why, and where each shows.
Do not ask as each question comes up. The work waits on the owner at two points only: before
starting, for what the task leaves undefined and for the look of a product that has none; and
before a main screen is built in full, for its arrangement. Everything else is asked at the
hand-back, gathered. Look first for the one answer that settles many: a rule for capitals, not a
question for each heading; one name for a thing, not a question for each screen that names it. A
choice of look or arrangement is shown on the screen, never asked in words alone. What stands
until the owner answers, where open questions are kept, and what to do when nobody can be asked
are in `references/decisions-format.md`, "Proposing an entry".

## How to load

1. Read the project's `design-decisions.md` if it has one, with `design-questions.md` beside it
   (the choices still waiting on the owner, and what was built meanwhile), and look at its tokens
   and shared components. If neither records a look, read "When no look is recorded" below before
   going on.
2. For something new (a screen, a flow or a component that does not exist yet), follow
   `references/building.md`. It gives the order of work, with the arrangement of a main screen
   chosen by its owner before the screen is built in full, and sends you to the routing table at
   the right step.
3. For anything else, find the task in `references/routing.md`: by kind of issue, or by criterion
   id when the work comes from a review.
4. Open only the source files that row names. If two of them might disagree, check
   `references/ownership.md` for the winner.
5. Never load the whole of `sources/`. It is large and its files contradict each other where the
   ownership table has not been applied.

## When no look is recorded

The sources can tell a contrast that fails from one that passes. They cannot give a product a
look of its own: the typefaces and palettes they reach for are their authors' house style, and
the ones most interfaces already wear. A look taken from them is the common one.

So where the decisions file has no Style section, or there is no file:

- **The product exists.** Its look is what its tokens and shared components already draw. Use
  them, as the order of authority says. Say in the hand-back that the look is not recorded, and
  offer to write the Style section from the tokens in use, for the owner to accept.
- **Nothing exists yet:** a new product, or a first screen with no tokens behind it. Do not take a
  typeface, a palette, a corner or a density from a source. Tell the owner the look is undecided
  before styling anything. Where the `visual-direction` skill is installed, it is how a look is
  chosen with the owner, and it writes the Style section this skill reads. Without it, ask the
  owner what the look is to be (a brand, examples, a product it must sit beside) and propose the
  Style section from the answer, as one proposal for one yes: the sections their answer settles,
  with the others left out and listed as undecided.
- **The owner says to go on without one** (a trial, something to throw away), **or cannot be
  asked.** Go on, with the whole look undecided.

Whatever part of the look is undecided when something has to be drawn is drawn plain: the
platform's own typeface and controls, the plain defaults of the project's stack convention where
it has one, and from the sources only what a standard fixes. Say in the hand-back which parts
are placeholders and not a look.

With or without a Style section, the sources still settle what a person can fail at: the ratios,
the sizes, the order, the states and the words.

## Before handing work back

Check your own work against `references/review-standards.md`:

- Read the tests for the criteria your change touches, and confirm each on the running screen,
  at each size the product supports, with the keyboard, and with reduced motion on.
- Go through its "Major on sight" list once for every screen you touched. None may remain. The
  screens you touched are the ones your change shows on: for a shared token or component, every
  screen that draws it. Where the change is not yours (a check across several commits), they are
  the screens whose text or pictures differ between the capture before and the one after; a
  change of typeface alone shows only in the pictures. The list's last column says how each row
  is seen: by a count, by looking at a capture, or only in the running product. A row you could
  not see is not verified, and is said so. One that cannot be put right without changing what the
  project has frozen goes first in the hand-back: as waiting on a change request, or as part of
  the change that is open (`references/decisions-format.md`, "Where the project freezes its
  design").
- Where the project captures its screens with `ux-quality-score`, measure as well as look. Open a
  run, capture the journeys your change touches and compare with the capture before: `UXQ
  new-run`, `capture.cjs --unit <journey>` and `UXQ regress --unit <journey>`, as steps 1 to 3 of
  "A scoring run" in that skill say. No reviewer is started. `regress` lists what the new capture
  counts worse on each screen: text below its contrast, controls with no name, keyboard stops that
  show no focus, controls the keyboard never reaches, controls under 24 px, things that cross or
  run off the page, things that still move under reduced motion, a layout that shifts by itself
  after it is drawn. Put right every rise your change
  caused, or say why it stands, and give what `regress` printed in the hand-back. Where it lists
  screens under `other_data`, the two captures did not show the same data, and a rise on such a
  screen may be the data and not your change: say so in the hand-back. It gives counts
  and not causes: to find what is behind a rise, open that screen's file in `facts/` of both
  runs, and where the files keep only examples (the looks of buttons), compare its two pictures.
  A rise you could not trace is reported as not traced. A screen that is a step of no journey yet
  cannot be compared this way: say that it was not measured, and name the step that would cover
  it (adding one to the capture plan is the owner's call in that skill).
- Read the running text of each screen you touched: every sentence the person could do the step
  without is taken out. Where a capture exists from before your change, the count of running text
  has not grown without a reason you can state.
- Anything you could not check, report as not verified.

## Reviewing

A reviewer uses `references/review-standards.md` for what to test and
`references/severity.md` for how serious a failure is. Reviewers get outcomes, not recipes: they
do not need `sources/`.

## Reference files

| File | Holds |
|---|---|
| `references/building.md` | The order of work for something new, and how the arrangement of a main screen is chosen |
| `references/routing.md` | What is being built, kind of issue, or review criterion, to the source files to open |
| `references/ownership.md` | Which source owns each topic, the winner of every value conflict, and the topics no source owns |
| `references/review-standards.md` | Outcomes on the screen for each criterion, the major-on-sight list, what is not an issue |
| `references/severity.md` | One severity scale, and each source's words mapped onto it |
| `references/decisions-format.md` | The format and rules of the project's decisions file, how it stands beside a decision log of the project's own, how an entry is proposed, and what changes where the project freezes its design |
| `assets/design-questions.example.md` | A filled-in example of the file that holds the questions still waiting on the owner |
| `assets/design-decisions.example.md` | A filled-in example to copy |

## The sources

`sources/sources.lock.json` records each source's repository, pinned commit, licence and a hash
of every file. The files are never edited here. To confirm they are untouched, or to move a
source to a newer commit, run from this skill's folder (Node 18 or later, and `git` for an
update):

```bash
node scripts/update-sources.cjs --check
```

```bash
node scripts/update-sources.cjs --update --source <id>
```

An update reads files straight from the repository's git objects and runs nothing from it. After
an update, re-read `references/ownership.md` against what changed: a new value in a source may
need a new row.

When installing this skill, copy the whole folder, `sources/` included, to wherever your agent
reads skills from.

## Checking the tables

The reference files name each other, the source files and the criteria of the review rubrics. A
test says whether they still hold together (Node 18 or later):

```bash
node --test scripts/references.test.cjs scripts/names.test.cjs
```

The second tests `scripts/names.cjs`, which lists the names a product's screens use
(`references/decisions-format.md`, "Names"). The first checks that every path the routing and
ownership tables name is a file under `sources/`, that
every criterion id used in this skill is one `references/review-standards.md` defines, and that
every test there says how it is checked. Where `ux-quality-score` is installed beside this skill
it also checks that the two agree: the same criteria under the same ids and names, and every
measurement the standards quote written by its capture. Run it after changing a reference file
and after moving a source to a newer commit.

## With the other skills

This skill works alone. It also pairs with two others, where they are installed.

- **`ux-quality-score`.** Its reviewers' criteria carry the same ids as
  `references/review-standards.md`, so a finding can be routed to its source files through
  `references/routing.md`, and it can be given the project's decisions file through the
  `decisions` key of its config. Its capture is the measured check before a hand-back, and its
  layout study is the blind way to choose between arrangements of a screen that exists.
- **`visual-direction`.** It is where a product's look is chosen with its owner, and it writes the
  Style section this skill reads.

None of the three needs another.
