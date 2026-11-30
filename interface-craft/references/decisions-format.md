# The decisions file

A project that uses this skill keeps one file, `design-decisions.md`, that records what the
project has settled about its own interface. It is the first thing in the order of authority:
where it speaks, it wins over the project's inherited tokens, over this skill's ownership table
and over every source file.

It exists so that settled questions stay settled. Without it, each new worker re-decides the
corner radius and each new reviewer reports the house style as an issue.

A starting copy is in `assets/design-decisions.example.md`.

## Where it lives

Wherever the project likes, under version control, next to the code or the design notes. Where
the project freezes its design, keep it outside the frozen set ("Where the project freezes its
design" below). Tell workers and reviewers where it is; nothing in this skill searches for it.

## Beside a decision log of the project's own

Some projects log every decision in one place: the decision log of a spec-driven workspace, a
set of decision records, an issue tracker. This file does not replace that log and is not a copy
of it. It holds the decisions about the interface, in the form a worker applies and a reviewer is
handed. Kept apart and not kept in step, it goes stale without anyone noticing, and a screen is
then held to a choice its owner has left behind.

- **A decision of the owner's about the interface belongs in both.** When the owner decides one
  with you (the look, a name, an arrangement, where the interface offers a thing), record it in
  the log as the project requires and here in the same step, the entry here citing the log's id
  ("Also recorded as"). It is not finished until its entry is here.
- **One you find in the log with no entry here goes to the owner, with the others like it, as
  one question.** Where the log's own row says the owner chose or approved it, it is theirs
  already and the recommendation is to add it. It is still their yes that writes the entry.
  Where the row does not say who decided, it is a builder's choice: a proposal like any other.
- **Until it is added, an entry here that a later decision of the owner's has overtaken is
  stale.** Do not bring a screen back to it. Report it first in the hand-back, with the log's
  row.
- **Look before you rely on the file.** At the start of a piece of work and before a review, read
  what the log has gained since the last look. A line at the head of Decisions keeps the place:
  "Compared with the project's log up to: <id>, <date>". Whoever looks moves it. Where the line
  is missing, read the log back to the date of this file's first entry, once.

## The three parts

Style, Names and Decisions, in that order. A file can start with Style and Decisions alone;
Names is added as soon as the screens name things.

### Style

The settled values, written so that a worker can apply them and a reviewer can check them. One
short section for each of these, in this order. Leave a section out rather than fill it with a
guess. A missing section means "not decided": use the project's existing tokens. Where it has
none, the sources settle only what a standard fixes (a ratio, a least size), and the look itself
is reported as undecided, not taken from a source (`SKILL.md`, "When no look is recorded").

| Section | Holds |
|---|---|
| Type | Font families and what each is for, the sizes in use and the role of each, weights, line length for long text |
| Colour | The neutrals, the accent, the status colours and what each means, plus the colour contract table below |
| Spacing | The scale in use and which step goes with which relation (inside a control, between a label and its field, between groups, between sections) |
| Shape | Corner sizes by kind of element, border and shadow use, icon family |
| Density | How tight the product is, by input: pointer screens and touch screens |
| Motion | Whether the product moves at all, durations and curves by kind of element, what happens under reduced motion |
| Voice | Who the product speaks to and how: person, tone by stakes, capitalisation. What things are called is in Names |

The **colour contract** is a table of every foreground and background pair the product is allowed
to put together. A pair that is not in the table is not used.

| Foreground | Background | Used for | Minimum contrast |
|---|---|---|---|

"Minimum contrast" is the ratio the pair must reach (4.5:1 for text, 3:1 for large text and for
the edges and states of controls), not the ratio it happens to have today.

Values in Style point at the project's real tokens by name where they exist. The file records
which token is right, the tokens stay where they are.

### Names

What the interface calls things: one row for each thing, screen, action and state it names.

| It is called | Not used for it today | What it is |
|---|---|---|

- **One thing has one name**, on every screen and in every message, so that every screen says
  the same thing today. The row says which. The second column lists the other names the thing has
  had, so that they do not come back by accident.
- **It records the names as decided to date, not a promise.** The names rest on decisions, and
  decisions go on changing. A later decision changes a row like any other entry and says which
  row; the row is updated in the same edit. Word the table and its entry that way: "as decided to
  date", never "never".
- **It starts with what is settled.** One row is a table. A finding about one name, or one new
  thing on a new screen, is answered with one row, proposed like any entry.
- **Where many names are open, settle them at once.** When names disagree on several screens, or
  a new product is being named, do not ask name by name. List every name the screens use, put the
  names that mean the same thing side by side, recommend one of each, and take the whole table to
  the owner in one sitting. Where the screens' text has been saved, one file a screen (the
  `pages/` of a capture), `node scripts/names.cjs <that folder>` lists the names with the screens
  each is on, the ones written two ways, and the ones that hold another inside them. Offer the
  pass in the hand-back when you see the need. It is done when the owner says so.
- **The owner's yes to a table drafted that way is a decision entry** ("The product's names are
  those in Names, as decided to date"), so that the history shows when the names were settled and
  a reviewer who reads the decisions finds the table.
- **Do not keep a second list.** Where the project has a glossary that is its authority for the
  words of its domain (a ubiquitous language file, the glossary of its specification), Names
  points to it and holds only what it lacks: the names of screens, actions and states. A second
  glossary that the product itself shows (a help page) is a screen like any other: it is held to
  the names, and it is not a source of them.
- **Where the glossary and the screens disagree, the project's state says which is right**
  ("Where the project freezes its design"). While the specification is frozen and no change is
  open, the glossary is right and the screen is fixed. Otherwise each disagreement is a row to
  settle: put the two names side by side with the one you recommend. A row that settles one
  stays in Names until the glossary says the same.

Names is a part of its own, beside Style and not inside it, so that a Style section written again
by a tool leaves it alone.

### Decisions

An append-only list. Each entry has these fields:

```
### D-NNN  <the decision in one line>

- Date: YYYY-MM-DD
- Decision: what was chosen, stated so it can be checked on a screen.
- Why: the reason, in a sentence or two.
- Applies to: the whole product, or the screens, components or sizes it covers.
- Supersedes: D-NNN, or "nothing".
- Also recorded as: the decision's id in the project's own decision log. Left out where the
  project keeps none, or the decision is not in it.
```

`NNN` counts up from 001 and is never reused.

Two lines at the head of this part are edited and not appended: "Decided, not yet built" (rule
7), and, where the project keeps a decision log of its own, "Compared with the project's log up
to" ("Beside a decision log of the project's own").

## Rules

1. **The project's file wins over every source.** A source file that says otherwise is ignored
   for that point.
2. **Entries are appended, never rewritten.** To change a decision, add a new entry that names
   the one it supersedes. The old entry stays, so the history of why can be read. When a decision
   changes a value in Style or a row in Names, update that part in the same edit and cite the
   entry.
3. **Only the owner decides.** An agent that thinks a decision is needed proposes the entry and
   asks ("Proposing an entry" below). Until the owner has said yes it does not write the entry,
   and it does not act as though the entry existed. After their yes the entry is written in
   their name, with the date and the reason they gave, by them or by the agent.
4. **A decision settles taste and scope. It never excuses a failure.** No entry can permit
   anything on the major-on-sight list in `review-standards.md`, or anything that stops a person
   finishing or misleads them. An entry that tries is void for that part, and a reviewer reports
   the failure and the entry together.
5. **Reviewers are given the whole file** and treat a recorded choice as chosen, not as an issue.
   A screen that departs from the file is the finding, not the file's choice. A decision the file
   lists as decided and not yet built is not held against a screen yet.
6. **Workers read it before the sources.** If the file settles the point, the task is to apply
   it, and no source file needs to be opened.
7. **A decision recorded before it is built is listed until it is.** Its number goes on one line
   at the head of Decisions: "Decided, not yet built (screens are not held to these yet): D-NNN,
   D-NNN". Style and Names already say what was decided and cite the entry, which is how a value
   that is not built yet is told from one that is. The line says which entries the screens do
   not show yet. When a decision is built on every screen it applies to, its number leaves the
   line. Building it is ordinary work, except where the project freezes its design: there the
   project's state says when it may be built ("Where the project freezes its design").

## Proposing an entry

Rule 3 puts every undecided choice in front of the owner. That works only while each question is
cheap to answer and there are few of them. A question the owner cannot answer in a word waits,
and the screens it is about wait with it.

### What a proposal has

- **The entry as it would be written:** the decision in one line, and what it applies to.
- **The options and a recommendation.** Each option in a sentence, the one you recommend, and
  why. A question with no recommendation is not ready to be asked.
- **Where the difference shows:** the screens and the states. For a choice of look or
  arrangement, a picture of each option: from the running product, or from a rough page where it
  does not run yet. Such a choice is never put in words alone.
- **What stands meanwhile** (below), and where it was built.

A choice of look or arrangement whose options cannot be shown yet (nothing may be built in this
piece of work, or only the built option has a picture) is **not ready to ask**. Keep it, marked
so, with what drawing its options would take. It is not asked in words, and it is not dropped.

### When it is asked

Proposals are gathered, not sent as each comes up. Where the owner can be asked there are two
sittings before the hand-back, and the work waits only at these:

- **Before starting:** what the task leaves undefined (what the screen is for, at which sizes)
  and, for a product with no recorded look, what the look is to be. One message.
- **Before a main screen is built in full:** its arrangement, with the candidates on the screen.
  A proposal for the Style section, if there is one, goes with it.

Everything else is asked **at the hand-back**, in one list grouped by what each would settle: a
section of Style, Names, one screen (how it is arranged, or what it does that is its own), a
limit of scope. The ones that settle the most screens come first. Look for the one answer that
settles several: a rule for capitals answers every heading, and a row of Names answers every
screen that names the thing. Ask that, and not each case.

Not everything that waits on the owner is a proposal. What the product does (its behaviour), a
fact only the owner has, a chore that needs their word, and a fix that is already decided are
not design decisions and never become entries. Keep them where the project keeps such things. If
they are listed with the proposals so that they are not lost, they go under a heading of their
own, one line each, saying where each belongs.

Scope, in this file, is where the interface offers a thing: at which sizes, on which surface, in
which theme. Whether the product does the thing at all is behaviour, and belongs to the project's
specification.

### What stands meanwhile

For what is asked at the hand-back, and for every question when nobody can be asked (an
unattended run):

- **A thing the product already does some way stays that way** until the owner answers.
- **A new thing that has to be drawn is built as you recommend,** once, in a shared place. A
  later screen that needs the same thing uses the same one, and is added to the proposal. It is
  not written into the decisions file or cited as a decision before the owner's yes, and it is
  not put where nothing needed it.
- **A look is never built on a recommendation.** What is undecided is drawn plain (`SKILL.md`,
  "When no look is recorded").
- **Where the project freezes its design, its state decides** ("Where the project freezes its
  design"). Frozen with no change open: what stands is what the frozen set says, and a thing it
  does not hold is a change request, not a new thing. With a change open: what stands is the
  accepted prototype, and a new thing is built there as that procedure allows.
- **What the task leaves undefined cannot stand open.** With nobody to ask, stop and say what is
  missing.

A thing is new when the product has nothing that does its job: no token with that meaning, no
component of that kind, no name for it. A product with status colours and none for "waiting" has
a new thing to settle; the colours it has are where the recommendation starts.

### Where open proposals are kept

In one file, `design-questions.md`, beside the project's decisions file, so that the list
outlasts the session that wrote it. Read it with the decisions file at the start of a piece of
work, and give it in the hand-back. A starting copy is in `assets/design-questions.example.md`.

It opens by saying what the product is, the commit the questions were written against, where the
pictures are, and what stands until an answer. Then, in this order:

| Part | Holds |
|---|---|
| Waiting on the owner | The proposals that are ready, numbered, under the headings Style, Names, One screen and Scope. Each has its entry as it would be written, its options, the one recommended and why, where it shows, and what stands meanwhile, with where that was built |
| Not ready to ask | Choices of look or arrangement whose options cannot be shown yet, with what drawing them would take |
| Answered yes | One line each: the answer in the owner's words, its date, and the entry it became |
| Answered no | One line each, so that it is not asked again |
| Also waiting, and not for the decisions file | Behaviour, facts, chores and decided fixes that wait on the owner, one line each, with where each belongs |

A number is given once and kept, so that "question 7" means the same thing in every hand-back. A
proposal stays in the same words until the owner answers. A yes becomes an entry in the decisions
file, written in their name, and the proposal moves to "Answered yes". A no moves to "Answered
no".

## What belongs in it and what does not

Belongs: a choice between defensible options that someone would otherwise re-open (dense tables,
sentence-case buttons, no motion on navigation, a 6 px corner on controls), the arrangement the
owner chose for a main screen (`building.md`), and a limit of scope (desktop only for the admin
area, no dark theme this release).

Does not belong: a rule that every product should follow anyway (those are in
`review-standards.md`), an implementation note, a task, or a bug.

## Where the project freezes its design

Some projects specify or freeze how their screens look before they are built: a design document
with the tokens, approved wireframes, an accepted prototype. This file works beside that set and
outside it: it grows by appending, and a frozen set does not change. Style names the frozen
document's tokens; it does not restate their values.

Such a project is in one of three states, and what a decision does depends on which. Find out
which before acting. The project's own tools say. In a project run with the
`icm-workspace-template` pipeline it is the lock that its status command shows: none yet, intact,
or broken while an iteration is in progress.

| State | What is built | A decision of the owner's |
|---|---|---|
| **Nothing is frozen yet** | What the owner is shown and accepts | Is an edit. This is when to settle the look in Style and the arrangement of each main screen (`building.md`) |
| **Frozen, and no change is open** | What the frozen set says | Does not change the product by itself. It waits for the project's own change procedure |
| **A change is open:** the project's procedure has reopened the specification, and a prototype is being changed with the owner before the next freeze | The accepted prototype, with the specification edited in step with it as that procedure requires | Is built into the prototype by that procedure, and frozen with it |

- **While frozen with no change open,** a decision is recorded like any other and listed as
  decided and not yet built (rule 7). Bringing it in is a change request, made by the project's
  own procedure and never beside it. Until then a worker builds what the frozen set says, and
  not the entries the line lists.
- **While a change is open,** a decision joins that change unless the owner says it waits. It is
  built where that procedure builds and recorded where it records, and its entry is written here
  on the owner's yes. Until it is built it is listed like any other (rule 7). What a worker
  follows is the accepted prototype and the specification as it is being edited, not the last
  frozen set.
- **A fix that needs the frozen set to change is not a fix.** While nothing is open, a finding
  whose answer is another token value, another wireframe or another wording in the specification
  is a change request too. Say so and stop, even where the finding is on the major-on-sight
  list: it goes first in the hand-back. While a change is open it is made as part of that change.
  A fix that brings a screen back to what the specification already says is an ordinary fix.
- **Where the specification disagrees with itself** (its wireframe says one thing and its
  glossary another), that is a fault in the specification. When building, report it and do not
  pick. In a proposal to the owner, put the two side by side with the one you recommend: that is
  how it gets settled.

In a project run with the `icm-workspace-template` pipeline, the workspace's routing file says
which door a change goes through. A choice of the owner's made while the set is frozen (a look,
an arrangement, a name) is a Class 1 iteration. Every door ends in a freeze the user approves.

## Use by other tools

A review tool can be pointed at the file so its reviewers receive it. `ux-quality-score` reads it
through a `decisions` key in its config, a path relative to that config file. This skill does not
depend on that or on any other tool: the file is plain Markdown for people and agents to read.
