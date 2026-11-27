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

| It is called | Never | What it is |
|---|---|---|

- **One thing has one name**, on every screen and in every message. The row says which, and
  "Never" lists the other names it has been given, so that they are not brought back.
- **It starts with what is settled.** One row is a table. A finding about one name, or one new
  thing on a new screen, is answered with one row, proposed like any entry.
- **Where many names are open, settle them at once.** When names disagree on several screens, or
  a new product is being named, do not ask name by name: list every name the screens use (from the
  page text of a capture, where there is one), put the names that mean the same thing side by
  side, recommend one of each, and take the whole table to the owner in one sitting. Offer that
  pass in the hand-back when you see the need. It is done when the owner says so.
- **The owner's yes to a table drafted that way is a decision entry** ("The product's names are
  those in Names"), so that the history shows when the names were settled and a reviewer who
  reads the decisions finds the table.
- **A settled name is changed by a decision** that says which row it changes. The row is updated
  in the same edit.
- **Do not keep a second list.** Where the project has a glossary of its own (a ubiquitous
  language file, a glossary in its specification), Names points to it and holds only what it
  lacks: the names of screens, actions and states.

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
```

`NNN` counts up from 001 and is never reused.

One line of this part is edited and not appended: "Decided, not yet built", at the head of the
list. Only a project that freezes its design has it ("Where the project freezes its design").

## Rules

1. **The project's file wins over every source.** A source file that says otherwise is ignored
   for that point.
2. **Entries are appended, never rewritten.** To change a decision, add a new entry that names
   the one it supersedes. The old entry stays, so the history of why can be read. When a decision
   changes a value in Style or a row in Names, update that part in the same edit and cite the
   entry. The one exception is a decision made after a freeze and not yet built ("Where the
   project freezes its design").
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
   it, and no source file needs to be opened. An entry listed as decided and not yet built is not
   applied until its change is through.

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

### When it is asked

Proposals are gathered, not sent as each comes up. Where the owner can be asked there are two
sittings before the hand-back, and the work waits only at these:

- **Before starting:** what the task leaves undefined (what the screen is for, at which sizes)
  and, for a product with no recorded look, what the look is to be. One message.
- **Before a main screen is built in full:** its arrangement, with the candidates on the screen.
  A proposal for the Style section, if there is one, goes with it.

Everything else is asked **at the hand-back**, in one list grouped by the part of the file each
would settle (a section of Style, Names, a limit of scope), with the ones that settle the most
screens first. Look for the one answer that settles several: a rule for capitals answers every
heading, and a row of Names answers every screen that names the thing. Ask that, and not each
case.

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
- **Where the project freezes its design, what stands is what the frozen set says.** A thing the
  frozen set does not hold is a change request, not a new thing.
- **What the task leaves undefined cannot stand open.** With nobody to ask, stop and say what is
  missing.

A thing is new when the product has nothing that does its job: no token with that meaning, no
component of that kind, no name for it. A product with status colours and none for "waiting" has
a new thing to settle; the colours it has are where the recommendation starts.

### Where open proposals are kept

In one file, `design-questions.md`, beside the project's decisions file, so that the list
outlasts the session that wrote it. Read it with the decisions file at the start of a piece of
work, and give it in the hand-back. A proposal stays there in the same words until the owner
answers. A yes becomes an entry in the decisions file and leaves the list. A no moves under
"Answered no", so that it is not asked again.

## What belongs in it and what does not

Belongs: a choice between defensible options that someone would otherwise re-open (dense tables,
sentence-case buttons, no motion on navigation, a 6 px corner on controls), the arrangement the
owner chose for a main screen (`building.md`), and a limit of scope (desktop only for the admin
area, no dark theme this release).

Does not belong: a rule that every product should follow anyway (those are in
`review-standards.md`), an implementation note, a task, or a bug.

## Where the project freezes its design

Some projects specify or freeze how their screens look before they are built: a design document
with the tokens, approved wireframes, an accepted prototype. There the frozen set is what is
built, and this file works beside it.

- **Keep this file outside the frozen set.** It grows by appending, and the frozen set does not
  change. Style names the frozen document's tokens; it does not restate their values.
- **Settle the look and the arrangement before the freeze**, while the owner is looking at a
  prototype: the look in Style, the arrangement of each main screen as `building.md` says. Before
  the freeze each is an edit. After it each is a change request.
- **A decision made after the freeze does not change the product by itself.** It is appended
  like any other, and its number is added to a line at the head of Decisions: "Decided, not yet
  built (screens are not held to these yet): D-NNN, D-NNN". Style and Names go on describing what
  is built. Bringing the decision in is a change request, made by the project's own procedure and
  never beside it. When it is through, Style and Names are updated and the number leaves the
  line. Until then a worker builds what the frozen set says, and a reviewer does not report a
  screen for lacking what the line lists.
- **A fix that needs the frozen set to change is not a fix.** A finding whose answer is another
  token value, another wireframe or another wording in the specification is a change request
  too. Say so and stop, even where the finding is on the major-on-sight list: it goes first in
  the hand-back. A fix that brings a screen back to what the frozen set already says is an
  ordinary fix. Where the frozen set disagrees with itself (its wireframe says one thing and its
  glossary another), that is a fault in the specification: report it, and do not pick.

In a project run with the `icm-workspace-template` pipeline, the workspace's routing file says
which door a change goes through. A choice of the owner's (a look, an arrangement, a name) is a
Class 1 iteration. Every door ends in a freeze the user approves.

## Use by other tools

A review tool can be pointed at the file so its reviewers receive it. `ux-quality-score` reads it
through a `decisions` key in its config, a path relative to that config file. This skill does not
depend on that or on any other tool: the file is plain Markdown for people and agents to read.
