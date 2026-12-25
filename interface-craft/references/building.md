# Building something new

The order of work for a screen, a flow or a component that does not exist yet, and where the rules
for each step are. Fixing starts from a problem and goes through `routing.md`. Building starts
here, because a new screen has no problem to look up: it has choices, and a choice nobody makes
comes out the commonest way.

This file holds no design rules. Each step names the criteria it will be tested under
(`review-standards.md`), and `routing.md` names the source files that say how.

## The order

Do these in order. Each is cheap to change before the next one and dear after it.

1. **Say what the screen is for.** One sentence: who is here, what they came to do, and what they
   must see to do it. Name the one action the screen exists for (V1, I10). Where the screen is a
   choice between two outcomes (approve or deny), say which of the two leads. If the product has
   not settled that, it is a question for the hand-back, and the one you recommend leads
   meanwhile. Take all of it from the project's specification or its journeys where there are
   any, with the sizes of screen it must work at. If you cannot write the sentence, the screen's
   job is not defined yet: ask before starting, and do not draw. With nobody to ask, stop and say
   what is missing.
2. **Read what the product already has.** Its decisions file, its tokens and shared components,
   and the screens beside this one: where the navigation is, how a screen of the same kind is
   arranged, what a thing of this kind is called. A new screen is first of all one more screen of
   this product (V6, V9, C1). If the product has no recorded look, read "When no look is
   recorded" in `SKILL.md` before styling anything.
3. **List what the screen holds, in the product's words.** The things shown and the things done,
   each under its one name: the name the Names part of the decisions file gives, or the one the
   product's screens already use. The name of a new thing is proposed as a row. Give each thing
   real content at its worst: the longest name, the largest number, none, one, and more than fit
   (`routing.md`, "A component that breaks with long, missing or odd content"). Where the product
   has no data yet, write content shaped like the real thing and mark it as sample (C3).
   Sentences of explanation are not on the list (`SKILL.md`, "Say less on the screen").
4. **List its states before drawing any.** Empty, waiting, failed, partly loaded, full; what a
   person without the right or the plan sees; each control at rest, hovered, focused, pressed,
   disabled and working (I4, I5, I12). The source file for `routing.md`, "Seeing every state of a
   component" has a table of the kinds of state to think of; the rest of that file is for a
   component that already exists, and serves at step 7. A state left off the list is drawn last
   and worst. Where the project's specification keeps a table of states, that table is this
   list.
5. **Choose the arrangement** ("The arrangement" below): for a main screen, with the owner, from
   candidates; for any other, from the product's nearest screen of the same kind.
6. **Build it**, opening sources by `routing.md`, "By what is being built". Shared things first: a
   token or a component the screen needs and the product lacks is built once, as a shared thing.
   What the product lacks is settled as `SKILL.md`, "No second value" says: by the source that
   owns it, or by the owner.
7. **Check it and hand it back** (`SKILL.md`, "Before handing work back"): every state on the
   list, at every size the product supports. The throwaway page of states from step 4's source
   file is one way to see them all; take it out before the hand-back.

## The arrangement

How a screen is arranged costs more to change afterwards than anything else about it, and it is
the choice most often never made. What is not decided comes out the commonest way: the same frame,
a heading, then cards or a table, whatever the person came to do. Two products built that way
differ in their colours and are otherwise one product.

An arrangement is drawn in the product's look. It chooses no typeface, colour, corner or spacing:
those are in the Style section of the decisions file, and they are the same in every candidate.
Where no look is recorded yet, the candidates are drawn plain (`SKILL.md`, "When no look is
recorded"). The arrangement does not wait for the look.

### Which screens get a choice

- **A main screen:** one the product is for, for one kind of person who uses it: where that
  person does what they opened it to do and spends most of their time. Each kind of person has
  few, often one, so a product has about as many main screens as it has kinds of person. Say
  which screens you take to be main, and for whom, when you begin; the owner can add one or
  strike one. The owner chooses a main screen's arrangement from candidates, before it is built
  in full.
- **Any screen the owner asks to see options for.**
- **Every other screen** (one more list like the product's lists, a settings page, a dialog that
  asks one thing) follows the arrangement the product already uses for that kind of screen.
  Arranging it another way is a choice for the owner, like any other.

### What an arrangement decides

The choices listed are the usual ones, not all of them.

| Decision | It usually comes down to |
|---|---|
| **1. What leads** | The one thing given the first look and the most room: the list, the one record, the figure, the thing to do next |
| **2. Together or in turn** | One column read down; a list with its detail beside it; two things compared side by side; one step at a time |
| **3. The form of many things** | Rows of a table; cards; a board by stage; a calendar or a line of time; a map. By what the person does with them: compare, scan, move, place |
| **4. Where the action is** | Beside the thing it acts on; at the end of what must be read first; held in view |
| **5. What is in view** | What the person needs in order to decide is in view where they decide; the rest is folded away, with a cue that it is there |
| **6. What stays while the rest scrolls** | Nothing; the headings of a table; the action; a summary |
| **7. What the small screen leads with** | Its own first thing, and not the wide screen squeezed |

Decisions 1 to 3 carry most of what makes two arrangements different.

### What is fixed

A candidate is free inside these, and only inside them. Each is tested in `review-standards.md`.
A candidate that breaks one is not a bold arrangement, it is a screen that will be sent back.

| Fixed | Tested under |
|---|---|
| The thing the screen is for is the most prominent thing on it, and one action leads | V1 |
| What the person needs in order to decide is on the screen where they decide, and what is folded away has a cue | I9 |
| The action sits where reading ends, and is in view when the person gets there | I10 |
| The navigation and the mark of the current place are where they are on every other screen | I1 |
| What can be done at the largest size can be done at the smallest, in a form made for that size | R2, R5, R7 |
| Nothing on the major-on-sight list | "Major on sight" |
| The look, the names and every recorded decision | V9, C1, the decisions file |

### Where candidates come from

Two or three, different in kind: each a different answer to at least one of decisions 1 to 3, not
three spacings of one. Draw them from more than one place:

- how the work is done away from the screen: the form, the wall board, the logbook, the
  spreadsheet the person keeps;
- how another kind of software arranges work of the same shape: a mail client for a queue to
  clear, a calendar for things in time, a spreadsheet for things to compare;
- the product's own nearest screen;
- an example the owner names.

The common form may be one of the candidates. It is never the only one. Say in a line where each
came from.

### Showing them

- **Rough, real and equal.** Each candidate is a working screen, or a rough page that behaves
  like one where the product does not run yet. Each has the same content, the same words and the
  same actions as the others, with content at its worst (real, or shaped like the real thing and
  marked as sample), at the smallest and the largest size the product supports. No polish and no
  motion yet: polish on a candidate that loses is thrown away.
- **Only the arrangement differs.** Keep, for each candidate, a list of anything else it changes:
  a word, a control added or dropped, a behaviour. The list should be empty. What is on it goes to
  the owner with the candidates, because a liking for a wording looks like a liking for an
  arrangement. A candidate that needs another step, other data or another operation changes what
  the product does: it goes to the owner first.
- **On the screen, side by side.** The owner is shown the candidates running, or pictured at the
  same sizes, each with one sentence for its idea and one for what it gives up. An arrangement is
  never put to the owner in words alone.
- **The owner chooses.** Say which one you recommend and why. After their yes the choice is
  written as a decision in their name (`decisions-format.md`), so that the next screen of the
  same kind follows it and a reviewer is handed it. Where nobody can be asked, build the one you
  recommend and record the question (`decisions-format.md`, "Proposing an entry").

Where `ux-quality-score` is installed and the screen is a step of a journey it reviews, its layout
study does the showing for a screen that already exists: it captures every candidate the same way,
checks that their words are the same, and has fresh reviewers rank them blind before the owner
chooses ("Layout studies" in that skill; it can be opened for any screen at any time). For a
screen that does not exist yet, showing them side by side is enough.

### When

Before the screen is built in full, and before anything is approved that fixes its arrangement: a
wireframe, a specification, an accepted prototype. In a project that freezes its design the
arrangement is chosen while the owner is looking at the prototype. After the freeze another
arrangement is a change to the specification (`decisions-format.md`, "Where the project freezes
its design").
