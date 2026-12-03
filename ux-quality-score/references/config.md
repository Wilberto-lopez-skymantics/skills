# Config, evidence, scoring and ledger reference

Contents: 1. Review home. 2. config.json. 3. Designing journeys. 4. Personas. 5. Control units.
6. Evidence layout, who is handed what, comparing two captures. 7. What a reviewer folder contains,
including a second look. 8. Scoring arithmetic, and what is read between two runs. 9. Ledger and
progress. 10. Run directory.
11. Capture plan, the probe pass and what the probes cannot show. 12. Reviewer sets. 13. Layout
studies.

## 1. Review home

One directory per application, by default `quality/ux/` in the application's repository:

```
quality/ux/
  config.json        what is measured
  capture.json       how to reach each step (section 11)
  ledger.jsonl       one line per scored run, append-only
  improve.md         during an improvement effort: the instruction, the open run, what each round
                     changed, what is waiting on the user (SKILL.md, "Stopping and picking up again")
  controls/<unit>/   evidence of control units, captured once
  runs/<run-id>/     evidence, results, scorecard
  studies/<study-id>/  layout studies: candidates' screens, comparisons, result (section 13)
```

The directory that contains `config.json` is the review home. Commit `config.json`, `capture.json`, `ledger.jsonl`
and `improve.md`, and of each run `scorecard.md`, `scorecard.json` and `findings.md`. Keep screenshots,
page text and measurements (`runs/*/evidence/`) out of version control unless the project wants them:
any run can be captured again from its commit. Keep `controls/` too (committed, or backed up where
the project does not commit images): a recaptured control starts a new series. What is committed of
a layout study is in section 13.

No command writes the project's ignore file. When the review home is set up, add these lines to it
yourself (shown for Git, with the review home at `quality/ux`; put the project's own path in front):

```
quality/ux/runs/*/evidence/
quality/ux/runs/*/bundles.json
quality/ux/runs/*/check-bundles.json
quality/ux/studies/*/bundles.json
quality/ux/studies/*/side-by-side.html
```

`bundles.json` and `check-bundles.json` name temporary folders of one machine; nothing later needs
them once the results are collected. Where the project does not commit images, add
`quality/ux/controls/` and `quality/ux/studies/*/candidates/*/evidence/` as well, and back both up:
neither can be captured again.

## 2. config.json

| Field | Required | Meaning |
|---|---|---|
| `app.name`, `app.description` | yes | Shown to reviewers. One neutral sentence saying what the product is and who uses it. No history, no plans, no adjectives. |
| `viewports[]` | yes | `id`, `width`, `height`, optional `touch: true`. Typical: `phone` 375x812 touch, `tablet` 768x1024 touch, `desktop` 1280x800. |
| `personas[]` | yes | `id`, `description`, optional `viewport` (the device this person really uses). See section 4. |
| `units[]` | yes | The journeys. See below. |
| `judges` | no | Reviewers per role per journey: a number (default 2), or `{ "accessibility": 2, "user": 3, ... }`. In a config with `screening_judges`, this is the number for confirming runs. |
| `screening_judges` | no | Reviewers per role per journey in a screening run, in the same form as `judges` (typically 1). Set, it makes every run a screening run (journeys only, no control units) unless opened with `new-run --confirm`, which uses `judges` and the control units; only a confirming run can meet a target. Unset, every run confirms, as before. |
| `combine` | no | How a role's reviewers make its score for a journey: `"mean"` (default) or `"floor"`: the mean, held to the lowest ceiling any of the role's reviewers set with its issues. Floor is stricter where it matters: one reviewer's major holds the role to 74, a blocker to 24, whatever the others gave; minor and polish issues set no ceiling, so they only move the mean. Agreement (25 points) is checked either way. |
| `decisions` | no | Path, relative to the config, of the file that records the design choices the project has made on purpose (its type, colour, spacing, shape, density, motion and voice, and a list of dated decisions; the `interface-craft` skill's `design-decisions.md` is one such file, and any markdown file will do; the scorecard states how many decisions were handed over only where the file numbers them as `### D-001` headings). `new-run` copies it into the run and every specialist and every second look is handed that copy; the reviewer playing the user never is. It is not part of the config hash: see section 9. A path that names no file is refused. |
| `rubric_set` | no | Path, relative to the config, of a folder holding a reviewer set of its own: other roles, with their own rubrics, for a kind of screen the six shipped roles were not written for (a landing page, for example). See section 12. Unset, the six shipped roles review. A different set is a different yardstick, so it starts a new series. |
| `control_threshold` | no | Default 0.67. Reviewers who report a smaller share of the planted defects are marked too kind. |
| `false_alarm_threshold` | no | Default 0.34. Reviewers who report a larger share of the `clean` entries as wrong are marked too harsh. |
| `reviewer_model` | no | The model every reviewer is started with, by whatever name your agent tool accepts for a model. The script prints it as `model` beside each prompt. Unset, reviewers run on whatever the session uses. A different model is a different reviewer, so changing it starts a new series. |
| `live` | no | `base_url` and `access_note` for units marked `live`. The note tells a reviewer how to sign in with a test account; it is shown verbatim, so it must contain test credentials only and nothing about the review. |

The six roles are `accessibility`, `visual`, `interaction`, `content`, `responsive` and `user`. Each
has its rubric in `judge/roles/<role>.md`. A config that names a `rubric_set` has that set's roles
instead, and everything below that speaks of the six roles holds for them (section 12).

Each unit:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Lowercase letters, digits, `-`, `_`. Stable for the life of the product. |
| `persona` | yes | A persona id. |
| `goal` | yes | What the person is trying to get done, in their words. |
| `steps[]` | yes | `id` (no dots, sorts in order, e.g. `03-pay`), `do` (what the person does to reach this screen), optional `expect` (what they expect to happen; specialists see it, the user does not), optional `roles` (e.g. `["accessibility", "interaction"]` for a keyboard-focus step a person would not take). |
| `weight` | no | Default 1. How much this journey counts in the application's role scores and in the fix order. |
| `roles` | no | The roles that review this journey. Default: all of them. An overview unit might take `["visual", "content"]`. |
| `viewports` | no | Viewport ids for this unit. Default: all. Specialists see every one. |
| `user_viewport` | no | The one screen size the user sees. Default: the persona's `viewport` if the unit has it, otherwise the unit's first. |
| `live` | no | `true` gives reviewers the running product as well as the files. |
| `control`, `planted[]`, `clean[]` | no | Marks a control unit, lists its planted defects and what it gets right. See section 5. |

Ids of units, steps and viewports become file names and ledger keys. Renaming one starts a new series.

## 3. Designing journeys

A unit is one person with one goal. The set of units is the definition of "the whole application" for
scoring purposes, so cover it deliberately:

- every persona at least once, on the device they really use;
- the journeys the product exists for, weighted highest;
- first use (sign-up, invitation, onboarding) as well as routine use;
- the unhappy states: a validation error, an empty list, a refusal, a destructive action and its
  confirmation. Give each its own step, because a still image only shows a state that was captured;
- keyboard focus needs no step of its own: the probe pass (section 11) walks the Tab key through every
  step and records what shows focus at each stop. Add a step that tabs to the primary action, for
  `["accessibility", "interaction"]` only, where the focused look of that one control at every screen
  size matters, since the probe pass runs at one size;
- the moments where something moves: name those steps under `motion_steps` in the capture plan, so a
  strip of frames is taken while they play out;
- an overview unit: one key screen from each area, for `["visual", "content"]`, so that consistency
  across the product is judged somewhere.

Each screenshot shows the screen **after** the step's `do`. Write `do` from the person's side, as an
action a person could describe ("Presses Pay", "Presses continue without having chosen a time"), never
from the implementation's ("POST /payments returns 201"). A user reviewer reads the `do` of a step
only when arriving at it, as "how you got here"; so a `do` that names the control gives the path away
one step late, which is what you want, and a `do` that describes the destination ("Is on the receipt
page") tells them nothing. Do not describe how the screen looks; the screenshot does that.

Live mode trades isolation for coverage. A reviewer with the running product can see behaviour, but
it also changes data and can wander. Prefer still evidence with well-chosen steps; mark a unit live
only when behaviour over time is the point, and run live units against a disposable instance.

## 4. Personas

The user reviewer is a model playing the person, and it plays whoever the description gives it. Left
vague, it plays a patient expert who reads every word, which is nobody. Write four things:

- who they are and how often they use the product ("a retired owner who signs in once a quarter");
- the device and the situation ("on a phone, in the evening, with the letter from the board beside them");
- what they know and do not know ("knows what an assessment is, has never heard of ACH");
- how they behave when unsure ("taps the biggest button; gives up and phones the office after two tries").

Keep it neutral about the product: no hopes, no known problems. The specialists read the persona too:
it is who they review for. A change to a persona's description changes the measurement and starts a
new comparable series.

## 5. Control units

A control unit is a journey whose screens carry defects you planted. Reviewers get it like any other
journey. The share of planted defects they report says whether they are too kind; the share of things
known to be right that they report as wrong says whether they are too harsh. Both are recorded in every
ledger line. A control unit is left out of all scores and the fix order.

To make one:

1. Pick two or three real screens of the application, reachable by the unit's persona. Give the unit
   the `roles` whose defects you will plant.
2. In the capture plan, end each of the unit's steps with a `plant` action listing the defects for
   that screen (the header of `scripts/plant-defects.js` lists the kinds and which role and criterion
   should catch each). A selector that matches nothing visible stops the capture, so nothing is
   planted silently.
3. Run `capture.cjs --config CFG --run RUN --controls`. It saves screenshots, page text and
   measurements, taken after planting so the numbers agree with the picture, and the probe pass's
   files, into `controls/<unit-id>/`. It will not capture a control unit a second time unless you pass
   `--recapture-controls`.
4. In the config, mark the unit `"control": true` and list what you planted, each by the role that
   should catch it and where: `{ "id": "faint-prices", "role": "accessibility", "criterion": "A1",
   "step": "01-basket" }`. A reviewer of that role catches it by recording an issue under that
   criterion at that step. Leave out `criterion` to accept any issue at that step (the usual choice
   for the `user` role, whose kinds of trouble overlap), or `step` to accept that criterion anywhere.
5. Name two or three things the control screens plainly get right, under `clean`, in the same form:
   `{ "id": "fields-labelled", "role": "accessibility", "criterion": "A2" }`. A reviewer of that role
   who records an issue there raises a false alarm. Choose things the measurements in `facts/` settle,
   such as A1, A2, R1 or R3, so that "right" is a measurement and not your opinion. Nothing can be
   both planted and clean.

Plant four to eight defects, of mixed kinds, roles and obviousness. Plant them in the browser only:
never in the product's code or data. Capture once and never recapture: the control is only a yardstick
if it stays the same. Do not plant on screens that already fail the same criterion for real, or a
catch proves nothing.

The false-alarm rate matters most in an effort to reach a target: harsh reviewers can keep a product
below target however good it gets, and the clean entries are how you tell that apart from a product
that still falls short.

## 6. Evidence layout

```
runs/<run-id>/evidence/<unit-id>/      (controls/<unit-id>/ for a control unit)
  screens/<step>.<size>.png     required; .jpg, .jpeg and .webp are also accepted
  pages/<step>.<size>.txt       optional; visible text or accessibility tree
  facts/<step>.<size>.json      optional; output of scripts/page-facts.js
  keyboard/<step>.<size>.json   optional; the walk with the Tab key: every stop in order, what shows
                                focus there, what was never reached
  states/<step>.<size>.json     optional; the main controls at rest, hovered, focused, pressed and
                                disabled, with what changed, and one picture per control and state:
                                <step>.<size>.<control>.<state>.png
  motion/<step>.<size>.json     optional; what the page moves and for how long, with and without the
                                reduced-motion preference; layout shifts; whether the screen settles
  frames/<step>.<size>.json     optional; for the steps under motion_steps: the times of the pictures
                                taken while the step's last action played out, <step>.<size>.<nn>.png
  scripts_off/<step>.<size>.json  optional; each page a journey arrives at, loaded once more with its
                                scripts turned off: what is missing then, and what keeps its room
                                and is never painted
```

The last five come from the capture's probe pass (section 11) and exist at one screen size per
journey. Every `.json` file among them starts with a line on how to read it. `scripts_off/` is taken
only where a role reads it or the capture plan asks for it: no shipped role does, because an
application shows nothing without its scripts and that is no fault. Who is handed what:

| Role | Handed |
|---|---|
| `accessibility` | `screens/`, `pages/`, `facts/`, `keyboard/`, `motion/`, `states/` |
| `visual` | `screens/`, `pages/`, `facts/`, `states/`, `frames/`, `motion/` |
| `interaction` | `screens/`, `pages/`, `facts/`, `keyboard/`, `motion/`, `states/`, `frames/` |
| `content`, `responsive` | `screens/`, `pages/`, `facts/` |
| `user` | its own device's screenshots, renamed and numbered (section 7) |

A role is handed only what its rubric can judge; this table is part of the scoring rules, so changing
it starts a new series. In a reviewer set of its own, `set.json` says what each of its specialists is
handed (section 12). A folder that is missing is simply not handed: evidence saved by other means
than `capture.cjs` can stop at `screens/`.

`new-run` lists the screenshots it expects (every specialist step at every screen size of the unit,
and every user step at the user's screen size) and how many reviewers a full run starts.

Capture rules that keep runs comparable:

- the same starting data every run;
- the page laid out at exactly the configured width and height (check `document.documentElement.clientWidth`), full-page
  screenshot;
- wait until the screen has settled (no spinners, fonts loaded);
- nothing in frame that is not the product: no devtools, no cursor overlays, no annotations;
- real states reached by using the product, not mocked markup.

`page-facts.js` is an expression that returns an object. Evaluate its text in the page and write the
result as JSON. It only reads the page. Beside contrast, sizes, labels and structure it records what
is in front of someone before they scroll (`first_window`: its headings, buttons and links, and how
many form fields), how many windows tall the page is (`layout.screens_tall`), what stays in the window
while the page scrolls (`layout.stays_in_window_while_scrolling`), links that lead nowhere
(`links.lead_nowhere`: no address, `#`, or a script), text that was never filled in
(`text.never_filled_in`: `{{...}}` markers and lorem ipsum), and what the page says about itself to a
search engine and a link preview (`head`: title, description, canonical address, robots, sharing card,
icon, structured data).

It also counts the words (`words`): how many are on the screen, how many of them are running text
and how many are headings, the words of controls, or values in a table or a list of terms
(`of_which`), how many are in the first window, how many fall in each window down the page
(`in_each_window_down_the_page`), and the three longest blocks of running text. Running text is
sentences, descriptions and hints: what is left when headings, controls and values are taken out.
It is the number to look at when a screen is said to say too much. A table full of names is many
words and nothing to cut. One more count leaves out the navigation, the footer and anything the
page marks `data-words="off"` (a picture made of words, such as a demonstration on sample
material): `outside_navigation_footer_and_samples`, the count to hold against a length that was
agreed for a page.

Five more readings are worked out from where things lie on the screen, not read off one element.
Each is a reason to look at the picture, never a verdict, and each leaves things out on purpose.
They were tried on public pages and narrowed until they stopped listing what was there on purpose;
what they still cannot tell is said with each.

- **What lies on what** (`layout.lies_on_something_else`). Lines of text from two different blocks
  that cross where both still show (`text_on_text`), two controls that cross without one being set
  inside the other (`control_on_control`), and a line of text that crosses a control it does not
  belong to (`text_and_control`), each with the two things, where on the page, and by how many
  pixels. Left out: what a menu, a tip or a card with a fill of its own covers; anything pinned to
  the window, or inside something an animation is moving; a control laid over a strip that slides
  sideways (the arrows of a carousel); the lines of one block, however tight; the same words drawn
  twice in one place; a control that paints nothing; and text cut out of sight for a screen
  reader's sake. Which of two things is painted above the other is worked out from their styles,
  and asked of the browser only for a point inside the window, so further down a long page a
  crossing can be listed although a third thing covers both. A stack of faces, each overlapping
  the next, is listed: it is on purpose, and the picture says so.
- **What a pinned bar always covers** (`layout.under_a_pinned_bar_wherever_the_page_is_scrolled`).
  The lines and controls that a filled bar fixed to the window covers at every scroll position: the
  first lines under a header that stays, the last lines under a banner along the bottom. A bar with
  no fill is not looked at.
- **Words that keep their room and are not painted** (`layout.takes_room_but_is_not_drawn`). A
  block that is laid out in the page's flow, with words in it, and is not painted because it or
  something above it is at opacity 0 or set not to show: a section waiting for a script or an
  animation to reveal it. Left out: what is laid over the page (a tip, a closed menu) and what
  waits its turn where something else is showing (the other slides of a carousel). A row's actions
  that show only on hover are listed. The words of such a block are still counted under `words`.
- **How close small controls are** (`targets`). `smaller_than_24px_with_no_room_around` lists the
  controls under 24 px whose 24 px circle, centred on them, touches another control or another
  small control's circle: the ones the clear-space exception does not excuse.
  `under_44px_and_closer_than_8px_to_another` lists every control under 44 px with another less
  than 8 px away, the nearest first, each with its neighbour and the gap. A small control set
  inside a field (the cross that clears it) is taken as part of the field, and a control under
  4 px, cut down to a dot for a screen reader, is in none of the lists.
- **How many looks one kind of thing has** (`styles`). Every look of button and of link on the
  screen, in words (fill, text colour, border, corners, height, the size and weight of its words,
  the room at its sides), with how many carry it and one example; the corner sizes and the shadows
  in use; the sizes and weights of text; each typeface with whether it is the one drawn, whether the
  page brings it, and what is drawn in its place; heading levels drawn at more than one size; and
  how deep boxes sit inside boxes. The counts are per screen: read them across the screens of a
  journey. A typeface is "drawn" when one of the files the page brings for it has arrived, or when
  text set in it measures unlike the generic faces on the machine that took the capture, so a face
  named first in a list of a device's own faces can read as not drawn on another machine. A box is
  something drawn round its content (three edges or more, a shadow, or a fill unlike what is behind
  it), at least 120 by 60 px and narrower than the page.
- **The pictures** (`pictures`). Each `img` that did not load, that is drawn more than a fifth
  larger than its file, that is out of proportion, that the markup gives no size, or that is used
  twice at a size a person takes for a picture; the three heaviest and the total, in kilobytes; and
  how many are a one-pixel stand-in or were still arriving. Pictures drawn as backgrounds are
  counted and not measured. The capture runs at one device pixel per pixel, so a picture that is
  sharp here can still be soft on a phone's denser screen. "No size" reads the markup and
  `aspect-ratio` only: a stylesheet may still fix the size, and the layout shift in `motion/` says
  whether anything jumped.

A size 320 px wide among the config's `viewports` has the narrowest phones measured like any other
size.

The shipped visual rubric reads `styles`, `pictures` and what lies on what under V2, V4, V6, V7 and
V9, and the responsive rubric reads what lies on what, the pinned bars and the small controls under
R1 and R3.

The shipped content rubric uses these under C8: a reviewer reads the longest blocks and quotes
their counts, a block of more than 40 words has to be what the person came to read or something
the step cannot be done without, and a screen for doing on which running text outnumbers controls
and values is read sentence by sentence. The count says where to look. Whether a sentence is
needed is still the reviewer's judgement.

**Comparing two captures.** `uxq.cjs regress --config CFG --run RUN [--against <earlier run>]
[--unit <id>]` reads the counts in `facts/`, `keyboard/` and `motion/` of this run and of the latest
earlier run that measured the same journey, and prints, per journey, step and screen size, what rose
(`regressions`), what fell (`fixed`) and what could not be compared (`not_compared`: a journey or a
step the earlier capture does not hold). Control units are left out: they never change. It counts: sideways scrolling, elements wider than the page,
text lying on text, controls lying on controls, text and a control crossing, what a pinned bar
always covers, blocks of words that keep their room and are not drawn,
controls under 24 px and those of them with no room around, fields without a label, controls without a name, images without a text
alternative, pictures that did not load, are drawn larger than their file or are out of proportion,
typefaces the page brings that are not drawn, the number of looks of button, text below the required contrast, text under 12 px, text that was never filled in, links that lead
nowhere, skipped heading levels, a missing or
repeated top-level heading, a missing main landmark, dialogs larger than the screen; keyboard stops
that show no focus, controls the keyboard never reached, stops covered by something else; things
that can still move when reduced motion is asked for; and the layout shift with no input
(`layout_shift.unexpected.total` in `motion/`: the browser's score for what moved by itself after the
screen was drawn). That last one is a fraction, not a count: a change of less than 0.05 is listed
neither as a rise nor as a fall, because that much comes and goes with the timing of a capture. It
exits with code 2 when anything rose. A rise is a reason to look, not a verdict: a screen that gained
a table gained cells to count. It never compares with a newer run, and uses no reviewer.

Under `other_data` it also lists each screen whose two captures have under half of their numbers in
common (section 8, "Between two runs"). That is no regression and does not change the exit code. It
says that the two captures did not show the same data: a count that rose or fell on such a screen may
be the data, and so may a change in what the reviewers score next. `regress` compares with the latest
earlier capture and `score` with the last run that was scored. Where a run was captured and never
scored, those are two different runs, and the two checks may answer differently.

## 7. What a reviewer folder contains

`bundle` creates, under the system temp directory (or `--tmp`), one folder per reviewer named
`review-<random>`, alone inside a parent folder with a random name of its own. The path carries no run,
unit, role or reviewer name, and nothing else is ever placed in it. `collect` deletes the folder and
its parent once the result is in the run, and `collect --discard-bad` deletes those it retires, so no
folder outlives its round. `runs/<id>/bundles.json` maps folders back to units and stays on your side.

| Reviewer | Folder | Writes |
|---|---|---|
| Specialist (accessibility, visual, interaction, content, responsive) | `README.md` (the shared brief, naming the specialism), `rubric.md` (its own role rubric), `journey.md` (product, person, goal, the steps it reviews with `do` and `expect`, sizes), `screens/`, `pages/`, `facts/` for those steps at every size, the probe folders its role is handed (section 6), and `decisions.md` when the run has one | `judgment.json`: `score`, `reason`, `issues[]`, `strengths[]` |
| User | `README.md`, `rubric.md` (the user rubric: outcomes, kinds of trouble, the score scale in a person's terms), `start.md` (product, who you are, what you want, your device), `steps/step-NN.md` (how you got here, which screenshot to open), `screens/screen-NN.png` at one size | `judgment.json`: how each step went, trouble, `finished`, `score`, `reason` |

A user folder holds no page text, no measurements, no probe files, no decisions, no other screen
sizes, no step ids and no `expect` text: only what the person would have in front of them. File names
are numbered so that they do not give away what is coming.

**A second look.** `challenge` creates, in the same way, one folder per major or blocker that one
specialist alone reported: `README.md` (the check brief, naming the specialism), `claim.md` (the
problem as claimed, its criterion, the severity claimed, where it is said to be and the files cited),
`rubric.md`, `journey.md`, the evidence that role is handed, and `decisions.md` when the run has one.
It holds no score, no reason, no other issue and nothing that says who made the claim or that anyone
else looked. The checker writes `verdict.json`: `holds` (`yes`, `partly` or `no`), `severity`
(`blocker`, `major`, `minor`, `polish`, or `none` exactly when `holds` is `no`) and `reason`.
`collect` validates it, stores it as `runs/<id>/checks/<issue-id>.json` and deletes the folder;
`runs/<id>/check-bundles.json` maps folders to issues and stays on your side.

## 8. Scoring arithmetic

All scores are 0 to 100. Every reviewer gives one, with its reason; the script decides only whether it
agrees with the reviewer's own issues, and how scores combine.

**What counts of one reviewer's score.** The score given, held to the ceiling its own issues set: a
`blocker` issue means 24 at most, a `major` 74 at most; `minor` and `polish` set no ceiling. A score
above the ceiling counts at the ceiling, and the scorecard lists it as "gave X, counted Y, because of".
A result with a score below 100 and no issue (or, for a user, no trouble) is rejected at `collect`: every point lost is something
to fix.

**A user's issues and ceiling.** A person never names a severity: each piece of trouble takes it from
how that step went: `gave_up` blocker, `struggled` major, `hesitated` minor, `smooth` polish.
`finished: unsure` sets a ceiling of 74, `finished: no` of 24.

**Second looks.** A specialist's major or blocker is "lone" when, within its journey, no other
reviewer's report was grouped with it (see "Problems and reports": a second reviewer of the role,
a reviewer of another role, or the user, each counts). Control units are left out. `challenge` has
each lone issue checked once by a fresh specialist (section 7). The verdict's severity replaces the
reported one when it is lower; a higher one is ignored; `none` removes the issue from the reviewer's
issues, the fix order and the counts, and `findings.md` lists it as not upheld. A lone issue with no
verdict counts as reported, and the scorecard warns of it and lists it under `unchecked`.

**Counting a score again.** A reviewer chose its score with its most serious issue in mind. When a
second look lowers or removes that issue, so that the reviewer's most serious issue is now of a
lower severity, the score counts at no less than the anchor for what still stands, and never above
the ceiling: a major still standing 50; four or more minors 75; two or three 80; one 86; polish or
nothing 90. So: counted = the lower of the ceiling and (the higher of the score given and the
anchor). A reviewer who had already scored above the anchor keeps its score. The scorecard lists each
such score under `rebased`.

**A role's score for a journey** is the mean of its reviewers' counted scores. With
`combine: "floor"` it is that mean held to the lowest ceiling any of the role's reviewers set (after
second looks): with reviewers at 95 and 78, the second reporting a major, the counted scores are 95
and 74, the mean 84.5 and the role's score 74, shown as `74 (held)`. Every result counts; none is
dropped. With one reviewer (a screening run with `screening_judges: 1`) both are that reviewer's
counted score and agreement is not measured; the confirming run measures it.

**Agreement.** A role's reviewers disagree when their highest and lowest counted scores are 25 or more
apart. A role whose reviewers disagree is not at target, whatever its average: the issues they reported
are fixed like any other, and the journey is reviewed again with fresh reviewers.

**A journey's overall score** is the mean of its roles' scores. **The application's score for a role**
is the mean over journeys, weighted by journey weight; **the overall score** is the mean of the
role scores (six of them with the shipped set). Control units are left out of all of these.

**Strictness.** On the control units: the share of planted defects reported by the reviewers of the
role each names (`reliable` is false below `control_threshold`), and the share of clean entries
reported as wrong (`too_harsh` is true above `false_alarm_threshold`).

**Problems and reports.** A report is one issue as one reviewer wrote it. Reports are grouped into
problems so that the fix order shows each problem once. Two reports are taken as one problem when
their statements share enough distinctive words (words many reports use count for little, rare ones
such as a quoted label or a measured number count for a lot): a similarity of 0.2 when both name the
same criterion at the same step, 0.3 at the same step, 0.45 anywhere else, including across journeys
and roles. A problem is named by its most serious report and takes that severity. `findings.md` lists
every group. `clusters.json` (a label mapped to issue ids) overrides the grouping for the ids it names.
No score depends on grouping.

**Fix order.** Priority = severity weight (blocker 8, major 4, minor 2, polish 1) x reach. Reach is the
sum, over the journeys where the problem appears, of journey weight x the share of the reporting roles'
reviewers there who reported it. Equal priorities are ordered by the number of reports. The suggested
fix is the first a reviewer offered.

**Between two runs.** A score moves between two runs for three reasons that the number cannot tell
apart: the interface changed, the screens showed other data, or new reviewers noticed and graded
other things. `score` reads the second and the third from the files. It compares each journey with
the last comparable run that scored it and was scored before it, and writes what it finds into the
scorecard ("Compared with the run before") and into `scorecard.json` (`against`). No score depends on
any of it.

*The same data?* In a screen's page text, every word of two characters or more with a digit in it
is taken as data: a count, an amount, a time, an identifier. A single digit is not. The other words
are mostly the product's own, and a fix may change them. For each screen, `scorecard.json` keeps
under `shown` how many such numbers the screen showed and a sample of up to 512 of them. The sample
is the lowest of their hashes, so it is drawn the same way from every capture, and two runs can be
compared without their evidence.

What two captures of a screen have in common is counted against the capture that shows fewer
numbers: the share of its numbers that the other capture shows too. So a screen that gained or lost
a column of the same data still shows the same data. With half or more in common the two captures
showed the same data. Under half, the screen counts as showing other data. When any screen showed
other data, the scorecard says how many did and `score` warns: part of the change in score is then
the data and not the interface.

The share is exact while neither capture has more than 512 numbers. Beyond that, the two samples are
compared as far as both reach, and the share is an estimate from that part. A screen is not judged
in two cases: either capture has fewer than 20 numbers, or the part that both samples reach holds
fewer than 20 of the smaller capture's numbers. The second happens when one capture has many times
the numbers of the other.

This reads numbers, not meaning. A fix that changes how the same numbers are written (a new time
format, a new unit) reads as other data: say so in the run's `notes.md` when it happens. A run scored
before samples were kept has none; its page text is read instead where it is still there. A run
scored again after evidence was cleared away keeps, screen by screen, the samples that its scorecard
already holds.

*The same problems?* Each problem of this run is paired with the problem of the earlier run whose
reports are most like its own. The likeness and the thresholds are those of "Problems and reports",
measured over the reports of both runs together. There is one allowance. A report filed under no
step is about the whole journey, so against a report filed under any step it needs only the
same-step threshold.

One report may repeat two earlier problems. So an earlier major or blocker that no problem of this
run chose is then paired with the problem of this run most like it, where one is like enough. A
lesser earlier problem is not: it stays as it is. A problem with no pair was reported now and not
then. An earlier problem with no pair was reported then and not now. For a major or blocker reported
now and not then, the earlier comparable runs are searched in turn, latest first, and the scorecard
names the latest one that reported it.

The scorecard counts the three groups by severity. It lists every problem that is a major or a
blocker on either side, beside what the other run said of it, each with the id of its report. A
problem that repeats several earlier ones is set beside each, the most serious first, and counts as
repeating that one. `findings.md` lists every pair, the least alike first, with the likeness from 0
to 1 and the two reports it was measured between.

Read that comparison for what it can show. Every run's reviewers are new, and each reports what it
notices: "not reported now" does not prove a problem gone, and "not reported then" does not prove it
new. The pairing goes by shared words, so it errs both ways: two reports of one problem in very
different words are not paired, and two problems told in similar words are. The counts are as good as
the pairs, and among minor and polish problems a good share of the least alike pairs may be wrong.

To correct a pair, write `runs/<id>/same-as.json`: an object whose keys are issue ids of this run.
The value is the issue id of the earlier run that the issue repeats, a list of such ids when it
repeats several, or `null` when it repeats nothing reported before:
`{ "pay.content1.i1": "pay.content1.i3", "pay.user1.s2.t1": ["pay.user1.s2.t1", "pay.user1.s3.t2"], "pay.visual1.i2": null }`.
Then score again with `--rescore --no-ledger`. A problem named there is paired as the file says and
with nothing else, and `null` also ends the search of the runs further back.

Issue ids repeat from run to run. A value is always an id of the run that the section's first line
names: the scorecard and `findings.md` print those ids in backticks, beside "Then". A run further
back cannot be named in the file, and its line on the scorecard prints no id.

The file is refused in four cases:

- it is not such an object;
- a key is no issue of this run;
- a value is no issue of that journey in the run compared with;
- two reports of one problem say opposite things.

*One reviewer to a role.* Where a role's score is one reviewer's (a screening run, or `judges: 1`),
the scorecard says so under the overall score, and a confirming run with one reviewer to a role
carries a warning. In the journeys table, a role's change against a run that also had one reviewer
for it is marked `*` when it is under 25 points. Two reviewers of the same screens may differ by that
much and still count as agreeing ("Agreement" above), so the change alone does not show that the
interface got better or worse. The roles table carries the mark only where one journey made the
role's score in both runs; with more journeys that score is a mean of several reviewers.

## 9. Ledger

`ledger.jsonl` has one JSON object per line, one per scored run:

`kind: "score"`, `run_id`, `date`, `commit`, `mode` (`screen` or `confirm`; a line without it is a
confirming run), `combine`, `rubric_version`, `rubric_sha`, `config_sha`, `decisions_sha` (the hash
of the decisions the specialists were handed, or null), `complete`
(false when the run reviewed only some journeys; its scores are then those journeys' scores and are
compared with nothing), `overall_score`, `role_scores`, `reliable`, `too_harsh`, `sensitivity`
(`planted`, `answers`, `caught`, `rate`, `clean`, `clean_answers`, `false_alarms`,
`false_alarm_rate`, or null), `unit_scores[]` (`id`, `overall`, `roles` with a score per role,
`contested` roles, `judges` per role, `standing`: the problems left standing, by severity; a journey not
reviewed in the run has nulls), `problem_counts`, `issue_counts`, `capped`, `second_looks` (how many
were `upheld`, `lowered` and `not upheld`), `unchecked` (lone serious issues with no verdict),
`warnings`, and `rescore: true` on a corrected entry.

`rubric_sha` covers the rubrics of the set in use (the six shipped ones, unless the config names a
set of its own), the three briefs and the scoring rules (section 8, and which
evidence each role is handed, section 6), so a change to any of them starts a new series. Two lines
are comparable when both `rubric_sha` and `config_sha` match. `decisions_sha` is recorded beside them
but breaks nothing: the decisions file grows as the project decides things. When it differs from the
line a run is compared with, `score` adds a warning, since part of the change may be the decision and
not the interface. `score` reports the change against the latest comparable run that covered every
journey, and each journey's change against the last run that scored it. Only runs first scored
before this run count, each by its last line. So an older run that is scored again is not compared
with the runs that came after it, and an earlier run counts as it was last corrected. `trend` shows where a series
breaks and why. `progress --target N` (required: the target the user chose; there is no default) reads the current series and reports each journey as at target,
below target (with the roles below target and the roles whose reviewers disagree), stalled (two
rounds in a row gaining under 2 points overall; it waits until no other journey is open) or not
reviewed, each with the problems left `standing`, and whether the target is met: one run of
every journey, every role of every journey at target, no role contested, and the control units showing
the reviewers catch enough. The last line of a run counts, so a `--rescore` replaces the line before it.

`progress` also prints `target_in_issue_terms`, the target as what reviewers may leave standing (90
or more: only polish; 86: no major and at most one minor each; 80: at most three; 75: no major; 25:
no blocker), and `plateau`. A plateau is the target not met and either only stalled journeys left
below it, or something still open while the last two runs of every journey together each gained
under 2 points overall and nothing has been scored since. `then` then begins "Stop and ask the user"
and names the choices: accept the scores, try a different approach, lower the target, or pick the
standing issues by hand (SKILL.md, "A plateau stops the loop").

## 10. Run directory

```
runs/<run-id>/
  run.json            id, date, when it was opened, commit, rubric, config and decisions hashes, and the
                      name of the reviewer set when the config names one
  decisions.md        the project's decisions as they were when the run was opened, if the config names them
  evidence/<unit>/    see 6
  bundles.json        reviewer folders and what each was for
  judgments/<unit>/<role>-<n>.json
  check-bundles.json  second-look folders and the issue each was for
  checks/<issue-id>.json   the verdict of each second look
  capture-notes.json  what the capture hid as not part of the product, and probes that failed (written by capture.cjs)
  clusters.json       optional: corrects the grouping of reports into problems
  same-as.json        optional: corrects which problems of the earlier run this run's problems repeat (section 8)
  notes.md            optional: your own remarks for the user
  scorecard.json, scorecard.md, findings.md
```

A run is tied to the rubrics and config it was opened with. If either changes, `score` refuses and a
new run is needed.

Besides the scores, the fix order and every issue, `scorecard.json` holds a sample of what each screen
showed (`shown`) and the comparison with the earlier run (`against`: the data, and the problems
reported in both runs, now only and then only). `score` compares the next run with this file, so it
is committed. `regress` compares evidence with evidence, and needs both captures on the machine.

## 11. Capture plan

`capture.json`, beside `config.json`, tells `scripts/capture.cjs` how to reach each step. It is
orchestrator-side: no reviewer ever sees it.

```json
{
  "base_url": "http://localhost:3000",
  "flows": {
    "sign-in-customer": [
      { "goto": "/login" },
      { "fill": ["label=Email", "customer@example.test"] },
      { "fill": ["label=Password", "${SHOP_TEST_PASSWORD}"] },
      { "click": "text=Sign in" },
      { "wait_for": "text=Your orders" }
    ]
  },
  "units": {
    "customer-reorders-last-basket": {
      "steps": {
        "01-home": [{ "use": "sign-in-customer" }],
        "02-past-order": [{ "click": "text=Order again" }, { "wait_for": "text=Basket" }],
        "03-slot": [{ "click": "text=Choose a delivery time" }],
        "04-slot-error": [{ "click": "text=Continue" }, { "wait_for": "[role=alert]" }],
        "05-confirm": [{ "click": "text=Tomorrow 8-10" }, { "click": "text=Confirm order" }, { "wait_for": "text=Order placed" }],
        "06-focus": [{ "press": "Tab", "times": 4 }]
      },
      "motion_steps": ["03-slot", "05-confirm"]
    }
  }
}
```

| Field | Meaning |
|---|---|
| `base_url` | Where the application runs. Must be a local address (`localhost`, `127.0.0.1`, `*.localhost`, `*.test`) unless `--allow-remote` is passed for a test instance you own. |
| `flows` | Named lists of actions to reuse with `{ "use": "name" }`, typically signing in. |
| `units.<id>.start` | Optional actions before the first step. |
| `units.<id>.keep_not_product` | Optional, `true` for a journey whose subject is what `not_product` lists (a prospect trying a demo): nothing is hidden or stopped on in that journey. |
| `units.<id>.steps.<step>` | The actions that take the person from the previous step's screen to this one. Required for every step; `[]` when nothing needs doing. The picture is taken after them. |
| `settle_ms` | Pause after the page has loaded before the picture. Default 400. |
| `timeout_ms` | How long to wait for something to appear. Default 8000. |
| `reduce_motion` | Default true: asks the page for reduced motion so animations do not blur a picture. The probe pass always runs with motion on. |
| `probes` | Default true: after its screenshots, each journey is replayed once more for what a still picture cannot show (below). `false` turns the probe pass off; a list picks kinds: `["keyboard", "states", "motion", "frames"]`. |
| `units.<id>.probes` | The same, for one journey; it overrides the plan's. |
| `scripts_off` | Whether each page a journey arrives at is loaded once more with its scripts turned off (`scripts_off/`, below). Without it, this is done when the probe pass runs and some role of the reviewer set in use is handed `scripts_off`; `true` has it done in any case, `false` never. |
| `units.<id>.scripts_off` | The same, for one journey; it overrides the plan's. |
| `keyboard_stops` | How many stops the walk with the Tab key records at a step before it gives up. Default 60, at most 400. Raise it for a screen with more controls than that (a grid, a long table with a control in every row): a walk that ends with "stopped after 60 stops; there are more" never reached the rest, and the keyboard criteria were judged on the part it did reach. |
| `units.<id>.keyboard_stops` | The same, for one journey; it overrides the plan's. |
| `units.<id>.motion_steps` | Step ids of this journey where something moves that matters. While the last click, key, hover or selection of such a step plays out, pictures are taken for up to 600 ms (at most seven kept, identical ones dropped) and saved under `frames/`. |
| `units.<id>.window_steps` | Step ids of this journey that are pictured as the window alone, exactly as tall as the configured screen, and not the whole page: what someone sees on arrival, before they scroll. For the first step of a page where that decides whether a visitor stays. The measurements of such a step still cover the whole page. |
| `dialogs` | `"dismiss"` to cancel native alert and confirm boxes; default is to accept them. Either way they are listed in the output, since they cannot be photographed. |
| `reset_command` | Optional shell command run before every journey and screen size, for example to reseed the data. |
| `clock` | Optional `{ "at": "<ISO instant>", "since_file": "<path>", "max_past_s": <seconds> }`: every page's `Date` runs from `at`, counted from the epoch in ms that `since_file` holds (written when the application's server started with the same instant; a path relative to the review home), so captures on different days and hours see the same day and hour. Without it, pages use the real time. The clock runs on from `at` for as long as the server has been up, so a capture started late shows a later moment. With `max_past_s`, a capture is refused when the server has already been up longer than that when it starts. Without it, a run's capture goes through and prints a warning past 60 seconds (`warnings`, with `clock_past_s`), and a layout study's capture is refused past 60 seconds, since its candidates must all show the same moment. Start the server just before the capture. |
| `not_product` | Optional list of things that can appear on screen but are not part of the product: `{ "selector": "<CSS selector>", "what": "<a few words>", "if_found": "stop" or "hide" }`. See below. |

Actions, one per object:

| Action | Does |
|---|---|
| `{ "goto": "/path" }` | Opens a page of the application. |
| `{ "click": target }`, `{ "hover": target }` | A real mouse click or move on the first visible match. |
| `{ "fill": [target, value] }` | Clears a field and types the value. An empty value only clears it, for a field that arrives filled in. |
| `{ "select": [target, value] }` | Picks an option of a dropdown by value or visible text. |
| `{ "press": "Tab", "times": 3, "shift": false }` | Presses a key: Tab, Enter, Escape, Space, Backspace or an arrow key. |
| `{ "wait_for": target }`, `{ "wait_gone": target }` | Waits until something is, or is no longer, on screen. |
| `{ "wait_ms": 500 }` | Waits a fixed time. Prefer `wait_for`. |
| `{ "scroll": "through" }` | Goes down the page a window at a time and back to the top, as a reader does, so that sections which appear on scrolling have appeared and pictures that load late have loaded before the whole page is pictured. `"through"` is the only value. |
| `{ "eval": "expression" }` | Runs JavaScript in the page, for the rare state nothing else reaches. |
| `{ "plant": [...] }` | Plants defects, for control units only (section 5). |
| `{ "use": "flow" }` | Runs a named flow. |

A target is a CSS selector, or `text=...` for a button, link or tab by its visible text, or
`label=...` for a form field by its label. In `wait_for`, `text=...` matches any visible text. Prefer
`text=` and `label=`: they follow what a person sees and survive refactoring.

Things to know:

- **Each journey is replayed once per screen size**, in a fresh private window. A journey that changes
  data (pays an invoice, submits a request) therefore does it once per size. Either make the journey
  repeatable, give each size its own test account, or set `reset_command`.
- **Passwords stay out of the plan.** `${NAME}` in a `goto`, `fill` or `select` value is read from the
  environment at run time and is never printed. The measurements never record what is typed into a
  field, and screenshots show password fields masked.
- **Pictures are the full page from the top**, at the configured width, except for a step named under `window_steps`, which is the window alone. A page that reveals its sections as they are scrolled to is pictured with them still hidden unless the step scrolls through it first (`{ "scroll": "through" }`). An application whose window never scrolls but whose main panel does (a panel at least 60 % of the width and 40 % of the height) is photographed with the window grown by what that panel hides, so the picture shows the whole screen; the output lists every such screen under `grown`, with how much taller the window was made. That picture does not mark where the first window ends: where what is in view on arrival is the point of a step, name it under `window_steps`. (A layout study needs no such entry: there, every screen longer than its window is pictured a second time as the window alone, section 13.) A header that sticks to the
  top is drawn once, at the top. A bar fixed to the bottom of the window is drawn where it sits on the
  first screenful, not at the end of the page. A footer that sticks inside a panel that was grown is
  drawn at the end of that panel. So a picture alone does not show that such a bar stays within reach
  while the page scrolls: the measurements list what does (`layout.stays_in_window_while_scrolling`
  in `facts/`, with the edge each one keeps to). Pages taller than 12000 pixels are cut there.
  To picture a page that runs past its window, the browser shrinks the window to nothing and back for
  an instant; a page that answers to its window's size (a grid that scrolls itself into place, content
  sized by the window) may not stand as it did afterwards. A window that was grown for a panel is
  pictured as it stands, without that, so such screens are not touched; on a page that scrolls as a
  whole, compare the picture with the window alone (`window_steps`, or the second picture of a study)
  if something sideways looks out of place.
- **Test fixtures are not the product.** A demo or development mode may show sign-in shortcuts for
  seeded accounts, a form already filled in with a test account, a debug bar. Reviewers report what
  they see, so anything of that kind is scored as a defect of the product and can sink trust on its
  own. The right fix is to capture a build or mode without it. Declare what can appear under
  `not_product`: before every picture the capture looks for each selector, and with `"if_found":
  "stop"` (the default) it stops and names what it found, so a fixture cannot slip into a run
  unnoticed. With `"if_found": "hide"` it hides the element instead, the page closes up as if it were
  not there, and every screen it was hidden on is listed in the output, kept in
  `runs/<id>/capture-notes.json` and repeated as a warning on the scorecard. Hiding is a statement
  that real users never see this; do not use it for anything that ships. A field that arrives
  pre-filled is emptied with `{ "fill": [target, ""] }` at the step where it first shows.
- **The probe pass.** After a journey's screenshots, it is replayed once more in a fresh private
  window, with motion on, at the journey's first screen size without touch (or its first size), so
  the journey runs one more time than it has sizes. At each step it records the walk with the Tab key
  (`keyboard/`, at most 60 stops unless `keyboard_stops` says otherwise), the looks of up to four main controls not yet pictured in the
  journey at rest, hovered, focused and pressed, and of disabled ones (`states/`), the movement the
  page declares (`motion/`), and frames for the `motion_steps` (`frames/`). Where it is asked for
  (`scripts_off`, above), each page the journey arrives at is also loaded once more in a second tab
  of the same private window, so signed in as the journey is, with its scripts turned off, and
  measured as the page with its scripts on is: the headings, the buttons and links of the first
  window and the pictures that are there with scripts and not without, the words on the page each
  way, and what keeps its room and is not painted (`scripts_off/`). A step that stays on the page
  of the step before is not read again. It never changes a
  screenshot. A probe that fails is listed under `probe_notes` in the output and in
  `capture-notes.json`, and the capture goes on; if the replay itself stops at an action, later steps
  have no probe files. Control units are probed like any other journey, with their planted defects.
- **What the probes cannot show.** Say these when you report, and do not read more into the files:
  - the states are forced: the browser is told to apply the hovered, focused and pressed styles, no
    event is fired and nothing is activated, so an effect a script makes (a tooltip, a menu opening,
    a class added on press) does not show;
  - `motion/` reads what the stylesheet declares; movement driven by script shows only as "running
    now" at the moment of reading, and in a frame strip;
  - under reduced motion, anything whose position or size can still change is counted as "can still
    move", including a small scale on press; a reviewer decides whether it matters;
  - the walk with the Tab key really moves focus, so a page that reacts to focus (a menu that opens,
    a field that validates on leaving) may look different afterwards; that is why the probe pass is a
    replay of its own after the screenshots and the walk comes last at each step, but the next step's
    actions start from wherever the walk left the page;
  - frame times are approximate (taking a picture takes a few tens of milliseconds), a strip is a
    handful of pictures and not the feel of a movement, and a spinner that never stops makes every
    frame differ;
  - while frames are taken the pointer stays where it clicked, so a control under it shows its
    hovered look;
  - the load with scripts off says what the page holds before any script has run, not how long a
    visitor waits for the scripts: nothing here measures a network. A picture that waits to be near
    the window loads at once when scripts are off, so more pictures can be drawn without scripts
    than with them. Headings and buttons are matched by their words, so one whose words a script
    changes reads as missing;
  - everything is measured at one screen size, in one browser, without a screen reader or any other
    assistive technology.
- **An overflowing page is recorded, not refused.** The picture stays at the configured width, and
  the measurements say that the page scrolls sideways and which elements stick out.
- **The browser** is the first Chrome, Edge or Chromium found; pass `--browser <path>` or set
  `UXQ_BROWSER` to choose. `--headed` shows the window while it works. `--unit <id>` captures one
  journey.

## 12. Reviewer sets

The six shipped roles were written for the screens of an application. Another kind of screen asks
other questions: a landing page is judged on whether a stranger understands the offer and takes it,
not on whether a returning user gets a task done. A config can therefore name a set of its own:

```json
"rubric_set": "rubric-set"
```

The value is the path of a folder, relative to the config:

```
rubric-set/
  set.json             the name of the set, its specialist roles, and what each is handed
  roles/<role>.md      one rubric per specialist role named in set.json
  roles/user.md        the rubric of the person the journey is for; every set has one
  reviewer-brief.md    optional: what its specialists are told
  user-brief.md        optional: what the person is told
  check-brief.md       optional: what the specialist giving a second look is told
```

```json
{
  "name": "landing-page",
  "specialists": {
    "conversion": ["screens", "pages", "facts"],
    "brand": ["screens", "pages", "facts", "states", "motion", "frames", "scripts_off"]
  }
}
```

- **`name`**: lowercase letters, digits, `-` or `_`. `run.json` records it as `rubric_set`.
- **`arrangement`**, optional: the ids of the criteria that are about how a screen is arranged, from
  any of the set's rubrics. `progress` uses them to say when a layout study is due (section 13).
- **`specialists`**: each role id (lowercase letters only) with the kinds of evidence it is handed.
  `screens` is always among them; the others are `pages`, `facts`, `keyboard`, `states`, `motion`,
  `frames` and `scripts_off` (section 6). A set that hands `scripts_off` to a role has the capture
  take it (section 11). `user` cannot be listed: it is the person, in every set, and is handed its own
  device's screenshots one step at a time.
- **A rubric** opens with `# <Title> rubric`: the title without the word "rubric", in lowercase, is
  what the reviewer is told its specialism is. It carries a line `Rubric version: X.Y.Z`, the same in
  every rubric of the set, and lists its criteria as `- **K1** text`: one capital letter and a number,
  unique within the rubric. An issue must name a criterion of its own role's rubric. Follow the
  sections of the shipped rubrics: where to look, the criteria, what is always at least major, and
  what a 90 looks like there.
- **A brief** the set does not hold is the shipped one. A brief of its own keeps the placeholders of
  the shipped one it replaces (`{{ROLE_TITLE}}`, `{{STEP_COUNT}}`, `{{ACCESS_BLOCK}}`,
  `{{ACCESS_SUFFIX}}`) and the same result format, since the script checks results the same way for
  any set.
- **Everything in the folder is read by reviewers.** The rule for `judge/` holds: nothing about how
  the reviewing is organised.

What stays the same for any set: the result a reviewer returns, severities and their ceilings, second
looks, agreement, how scores combine, the strictness check, screening and confirming runs, the ledger.
Wherever the config takes a role (`units[].roles`, `steps[].roles`, `judges` per role, `planted[].role`),
it takes the set's role ids. The planting kinds of `plant-defects.js` were written against the shipped
criteria; a `planted` entry names its role and criterion itself, so they can be used with another set
by naming the criterion of that set which the defect breaks.

Keep the set inside the review home and commit it with the scores. It is the yardstick: `rubric_sha`
covers its rubrics and the briefs it uses, so a run is tied to the set as it was when the run was
opened, and a changed set starts a new series, exactly as a changed `judge/` does. Scores from two
different sets are never compared.

The `landing-page-craft` skill, where it is installed, ships such a set under `review/`.

## 13. Layout studies

A layout study compares several arrangements of the same screens and ends in a choice by the user
(SKILL.md, "Layout studies"). It gives no score: nothing is written to the ledger, and neither
`rubric_sha` nor `config_sha` changes.

### When one is due

`progress` prints `layout_studies`:

```json
{
  "due": [
    { "journey": "customer-reorders-last-basket", "step": "03-slot", "reports": 4, "reports_before": 2,
      "criteria": ["I9", "V1"], "why": "arrangement issues were reported at this step in both of the last two reviews of the journey" }
  ],
  "open": [{ "study": "quality/ux/studies/20260403-customer-checks-out", "journey": "customer-checks-out", "steps": ["02-pay"], "state": "comparing" }]
}
```

- An **arrangement issue** is an issue of a review, of any severity but `polish`, filed under one of
  the arrangement criteria. For the shipped rubrics these are `V1` hierarchy, `V2` grouping, `I9`
  information at hand, `I10` next step, `R2` complete at the smallest size, `R5` reshaped not shrunk,
  `R7` designed for each size, `U1` the person did not know what to do or where to look, `U5` the
  person was asked for more than the task should need.
- A step is **due** when its journey is below target or stalled and arrangement issues were reported
  at that step in both of the journey's last two scored runs, or in the last one when the journey is
  stalled. Issues that name no step are counted together, with `"step": null`: a study of those covers
  the journey's main steps. What the person reported is counted at the step they were on.
- A step with a study still open is not due. A step whose study was settled is not due again until
  the journey has been scored twice after the run that was the last one when that study opened.
- `due` is ordered by the number of reports in the last run, then by the journey's weight.

A reviewer set of its own (section 12) says which of its criteria are about arrangement, in `set.json`:

```json
"arrangement": ["K2", "K5", "S6"]
```

Every id must be a criterion of one of the set's rubrics. The key is not part of `rubric_sha`, so
adding or changing it does not start a new series. A set without it gets no suggestions
(`layout_studies.note` says so); a study can still be opened by hand.

### The commands

| Command | Does |
|---|---|
| `study issues --unit <journey> [--steps <a,b>] [--runs <n>]` | Prints the arrangement issues of the journey's last scored runs (two unless `--runs` says otherwise), per run and in the reviewers' words: step, criterion, severity, role, size, statement and the fix proposed. It reads every scored run in the ledger, whatever series it belongs to: `present_series` is `false` for a run measured with an earlier rubric or config, whose issues still describe the screens while its scores no longer compare. Needs each run's `scorecard.json`. What the candidates are thought out from. |
| `study open --unit <journey> [--steps <a,b>] --candidates <x,y[,z]> [--judges <n>] [--date <yyyy-mm-dd>]` | Creates the study folder and prints, per candidate, where its screens go. Two to four names; `current`, the arrangement the product has, is added. Without `--steps`, every step of the journey. Three reviewers unless `--judges` gives another odd number. Refused while a study of one of the same steps is open. The id takes `--date`, or today's date in local time. |
| `capture.cjs --study <dir> --candidate <id> [--base-url <address>] [--plan <file>]` | Captures the study's journey for one candidate, into the study: the whole journey from its first step, every step at the same sizes as a run, screens, page text and measurements, no probe pass. A screen longer than its window gets a second picture, the window alone ("Long screens" below). `--base-url` is the address of that candidate's pages when it is not the plan's; it must be local unless `--allow-remote` is given. It moves the pages only: see "A candidate with a server of its own" below. The output names the `plan` used and, where the plan pins the clock, `clock_past_s`. |
| `study text --study <dir>` | Holds the page text of each candidate against that of `current`, at the steps and sizes compared, and prints per candidate: `only_in_candidate` and `only_in_current` (lines of one that the other does not have, with the screens they are on), `figures` (lines that differ in their numbers only), `clock` (lines that differ only in a clock showing its seconds: listed, never counted), `same_words_other_lines` (screens that say the same in lines broken elsewhere, which is not a difference) and `not_read` (screens with no page text). Exit code 2 when anything differs. Writes nothing. See "Words that differ" below. |
| `study bundle --study <dir> [--tmp <dir>]` | Builds one folder per comparison reviewer still wanted and prints `dir`, `prompt` and, when the config sets one, `model`. Refused until every candidate has every screen, when two candidates' screens are identical (one build captured twice), and when a screen is longer than its window and has no picture of the window alone beside it. Warns, on the error stream, when `study text` would list anything. |
| `study collect --study <dir> [--discard-bad]` | Validates and stores each `comparison.json`, deletes its folder. Exit code 2 while any is `missing` or `invalid`; `--discard-bad` retires those reviewers so that `study bundle` replaces them. |
| `study tally --study <dir>` | Needs every comparison. Writes `result.json`, `result.md` and `side-by-side.html`. |
| `study redo --study <dir> --why "<reason>" --recapture <all\|id,id> [--date <yyyy-mm-dd>]` | Sets a comparison aside to do it again: see "A comparison done again" below. From the first reviewer started until the choice is recorded. |
| `study sheet --study <dir> [--embed]` | Writes `side-by-side.html` in the study folder: one row per step and size, one column per candidate under its name, with how many reviewers ranked it first once there is a result, and the choice once it is made. The pictures are linked from the study folder; with `--embed` they are inside the file, so it can be sent on its own. Works at any state of the study; a screen not yet captured is shown as such and listed in `not_captured`. It names the candidates: for the user, never for a reviewer. |
| `study pick --study <dir> --candidate <id> --by "<name>" [--why "<reason>"]` | Records the user's choice. Needs the result; once only. |
| `study status [--study <dir>]` | Every study, or one: its state (`open`, `captured`, `comparing`, `collected`, `compared`, `picked`, `out of date`), the screens still missing and, in `next`, what to do. |

All take `--config`. A study belongs to the config it was opened under: when the config changes, the
study is `out of date` and a new one is opened.

### The study folder

```
studies/<yyyymmdd>-<journey>[-n]/
  study.json           the journey, steps, candidates, number of reviewers, config hash, the order
                       the arrangements are dealt in, and, once made, the choice
  candidates.md        yours: for each candidate, the idea in a sentence, what it gives up, what
                       moved and, apart, anything else that changed and who accepted it
  candidates/<id>/evidence/<journey>/screens/<step>.<size>.png   (and pages/, facts/)
  candidates/<id>/evidence/<journey>/screens/<step>.<size>.window.png   the window alone, where the
                       screen is longer than its window
  candidates/<id>/capture.json   optional: that candidate's own capture plan (below)
  bundles.json         reviewer folders and the order of arrangements each was given; not committed
  comparisons/judge-<n>.json     with the names in place of the letters, and the letters each reviewer had
  result.json, result.md
  side-by-side.html    the candidates' screens in rows, for the user; written again by `study sheet`
  earlier/<n>/         after `study redo`: the comparisons, the result and the screens set aside
```

Commit `study.json`, `candidates.md`, `comparisons/`, `result.json`, `result.md`, any candidate's
own `capture.json` and `earlier/` (its screens as the project treats the others). Do not commit `bundles.json`: it names temporary folders of one machine, and a
checkout without it reads the reviewers and the order each was dealt from `comparisons/`. Keep the
screens of a study where the project allows images (or back them up): unlike a run's, they cannot be
captured again once the branches of the candidates not chosen are deleted. `side-by-side.html` is
written again at any time and need not be kept.

### A candidate with a server of its own

`--base-url` changes where the pages are fetched from, and nothing else. Two things in a capture plan
belong to the application behind the pages: `reset_command`, which puts its data back, and
`clock.since_file`, which says when its server started. Where every candidate is the same server
with other pages in front, the plan of the review home serves them all. Where each candidate runs a
server of its own (its own data, its own clock), captured with `--base-url` alone it would have its
pages pictured while the product's data was reset and the product's clock was read.

Give such a candidate a plan of its own: a copy of `capture.json` with its `base_url`, its
`reset_command` and its `clock.since_file`, saved as `candidates/<id>/capture.json` in the study
folder. The capture uses it when it is there (`--plan <file>` still overrides), and needs no
`--base-url`. Paths in it are still read from the review home, and the journey's steps stay those of
the config. A capture made with `--base-url` and the home's plan prints a warning when that plan has
a reset command or a clock file.

Candidates need not run at the same time. Serve one, capture it, stop it, serve the next: what makes
their screens comparable is the same data, freshly reset, and the same moment on the clock. Where
the plan pins the clock, each candidate's server is started just before its capture; a capture that
starts more than 60 seconds after the server did is refused (`clock.max_past_s` changes the limit).

### Long screens

A picture of a whole screen is as long as the screen, so it cannot show what the person has in view
before they scroll. Where the window does not scroll and a panel inside it does, the picture is taken
in a window made taller by what the panel hides (section 11), and a bar pinned to the bottom of the
window is drawn at the bottom of that taller window: lower than the person sees it. In a run each
screen is scored on its own and the measurements say what stays in the window. In a study, reviewers
argue from what is in view ("the button is there on arrival", "the total is below the first screen"),
and the pictures have to carry it.

So a capture into a study writes, for every screen longer than its window, `<step>.<size>.window.png`
beside `<step>.<size>.png`: the window alone, at the configured size, taken on arrival before anything
is scrolled or grown. The output lists these files under `window_pictures`, and the screens whose
window was grown under `grown`. A screen that fits its window has one picture, and a second one left
by an earlier capture is removed. `study bundle` hands the reviewers both, `judge/compare-brief.md`
tells them which to take what from, a point may cite either, and `side-by-side.html` shows the window
alone first. A study whose long screens have no second picture was captured by an earlier version:
`study bundle` refuses it and names the screens; capture those candidates again.

### Words that differ

The candidates are meant to hold the same content. A candidate that also rewords a label, drops a
line or shows another figure can be preferred for that, and nothing in the comparison tells the two
apart. Two things guard against it:

- `candidates.md` lists, per candidate, what moved and, apart, everything else that changed. The
  second list goes to the user before capture: each entry accepted by name, or taken out.
- `study text` reads what was captured. It compares `pages/<step>.<size>.txt` of each candidate with
  that of `current`, line by line and regardless of order, so that content moved is not content
  changed. Lines that differ only in their numbers are listed as `figures`: usually the data or the
  clock was not the same, and the candidate is captured again. A clock on the page that shows its
  seconds (`10:04:31`, `1004:31`) reads a little later in each capture; those lines are listed under
  `clock` and are not a difference. Text that is the same but broken into other lines is not one
  either.

Run it after the captures and before `study bundle`. Every line it prints should be an entry the
user accepted; anything else is taken out and the candidate captured again. `study tally` writes the
count per candidate to `result.json` (`words_differ`) and the lines to `result.md`, under "Besides
the arrangement", so that whoever chooses knows what else a reviewer may have been preferring. It
reads words only: a changed icon, image or chart is not in the page text.

### A comparison done again

`study redo` is for a comparison whose reviewers were shown the wrong thing. It is refused before any
reviewer was started (capture the candidate again; nothing needs setting aside) and once the user's
choice is recorded (open a new study). `--why` is required and says what was wrong with what was
shown; `--recapture` is required and names the candidates to capture again, or `all`. It:

- moves `comparisons/`, `result.json`, `result.md` and the named candidates' `evidence/` into
  `earlier/<n>/`, and removes `bundles.json` and `side-by-side.html`;
- records in `study.json`, under `redone`, the date, the reason, the candidates captured again, how
  many reviewers had reported, and the result there was, if any;
- leaves the study `open`, the named candidates missing their screens. Reviewer numbers start again
  at 1, and the order the arrangements are dealt in is kept.

`study status` says that the comparison is being done again, and the new `result.md` says that it
replaces an earlier one, on what date and for what reason, and where that one is kept. The candidates
not named keep their pictures, so those captured again must show the same data at the same moment.
It is never a way to draw other reviewers for the same pictures, or to try again for another result.

### What a comparison reviewer is handed, and returns

A folder under a random neutral name with `README.md` (`judge/compare-brief.md`), `task.md` (the
product in a sentence, the person, their goal, the steps compared, the screen sizes, and which size
is the person's own) and one folder per arrangement, `A/`, `B/`, `C/`..., each holding
`screens/<step>.<size>.png` and, for a screen longer than its window, `<step>.<size>.window.png`.
Only screenshots: a comparison is made by eye, for the person. The
candidates are dealt in one random order, turned by one place for each reviewer, so each arrangement
is `A` for one reviewer, `B` for the next, and so on; a replacement reviewer takes the next turn.

The reviewer writes `comparison.json`: `ranking` (every letter once, best first), `margin` (`clear`
or `close`), `reason`, per arrangement the points it does `better` and `worse` than the others, and
`still_wrong` for the one ranked first. Every point cites a screenshot of the arrangement it is
about; the first has at least one `better`, the last at least one `worse`. `collect` stores it with
the candidates' names and the paths of the real files in place of the letters.

### The result

`result.json` holds, per candidate, how many reviewers ranked it first and last, its mean rank, and
the candidates it was ranked ahead of by more than half of the reviewers. `outcome` is `clear` when
one candidate was ranked first by more than half, and `preferred` names it; otherwise `split`, with
`preferred` null. `current_preferred` says whether the preferred one is the arrangement the product
already has; `called_close` counts the reviewers who said first and second were close. Three
reviewers settle a preference, not a measurement: read the reasons in `result.md` before the count.
`words_differ` lists the candidates whose pages do not say what the pages of `current` say, with the
number of lines and figures ("Words that differ" above); `earlier` repeats `redone` of `study.json`
when the comparison was done again.

`result.md` gives the outcome and the table, then each reviewer's ranking and reason and what the one
they ranked first still gets wrong, then each arrangement's points, better and worse. Two reviewers'
points are listed as one, under both, in the words of the first, when they are about the same
arrangement, on the same side, cite a screen in common (either picture of it) and share enough of
their distinctive words.
A reviewer's own points are never joined to each other, and `comparisons/` keeps every point as
written. It ends with "Besides the arrangement": the lines and figures that differ from `current`,
candidate by candidate, or a sentence saying that there are none.
