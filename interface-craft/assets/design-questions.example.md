# Design questions waiting on the owner

An example to copy and replace, for the made-up warehouse tool of `design-decisions.example.md`.
The format and its rules are in `references/decisions-format.md` of the `interface-craft` skill,
under "Proposing an entry".

Written against the product at commit `4f2a9c1`. The pictures named below are in
`docs/questions/`. Nothing here is a decision until the owner says yes.

Until an answer, a thing the product already does stays as built. The two items marked "built as
recommended" are new things: each is built once, in a shared place, and waits for a yes.

## Waiting on the owner

### Style

#### 3. Colour: a status for an order that waits on stock

- Entry: "An order that waits on stock is shown in `blue`, with a clock icon and the word
  'Waiting'."
- Options: (a) blue, a fourth status colour; (b) amber, shared with "needs attention"; (c) no
  colour, the icon and the word alone.
- Recommended: (a). Amber already means that someone must act, and nobody can act on stock that
  has not arrived. One colour, one meaning.
- Where it shows: Orders on the desk, the order screen, the handheld's list. Pictures:
  `waiting-a.png`, `waiting-b.png`, `waiting-c.png`.
- Meanwhile: new, so built as recommended, as the token `status-waiting` and in the status pill.
  A yes adds two rows to the colour contract.

### Names

#### 4. What the screen of late orders is called

- Entry: a row of Names: "Late orders | Overdue | Every order past its promised time".
- Options: (a) Late orders; (b) Overdue.
- Recommended: (a). Supervisors say "late" on the floor. "Overdue" is the word on the invoices.
- Where it shows: the navigation, the screen's title, two messages.
- Meanwhile: new, so built as recommended, in the one list the navigation and the title both
  read their names from.

### One screen

#### 5. Orders on the desk: the filters stay a row above the table

- Entry: "On the desk, the filters of Orders are a row above the table that folds away, and not
  a column beside it."
- Options: (a) as built, a row above the table; (b) a column on the left, always open.
- Recommended: (a). The table needs its width for the bay and the quantity.
- Where it shows: Orders at 1280 px and wider. Pictures: `orders-filters-a.png`,
  `orders-filters-b.png`.
- Meanwhile: stays as built.

### Scope

#### 6. Printing a pick list from the handheld

- Entry: "Pick lists are printed from the desk only."
- Options: (a) the desk only, as built; (b) the handheld sends a list to the nearest printer.
- Recommended: (a) for this release. No picker asked for it in the trial.
- Where it shows: the order screen on the handheld has no Print action.
- Meanwhile: stays as built.

## Not ready to ask

#### 7. Shape: a denser card in the handheld's list

A choice of look, and only the built card has a picture. Drawing the two denser cards on a rough
page would take about an hour.

## Answered yes

- **1. Handheld rows at least 56 px.** "Yes, gloves." 2026-05-11. Became D-006.
- **2. The names in Names.** "Accept the table." 2026-06-15. Became D-008 and the Names part.

## Answered no

- **8. A dark theme for the night shift.** "No. See D-002." 2026-06-20.

## Also waiting, and not for the decisions file

- Whether a supervisor can reopen a closed order: what the product does. For the specification.
- The promised time for express orders: a fact only the owner has. For the product's settings,
  once they give it.
- Three pictures in the help pages show the order screen as it was before D-007: a fix, already
  decided. For the next piece of work on the help pages.
