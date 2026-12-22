---
moved: 2026-10-18, verbatim from AGENTS.md, which now points here. Not re-audited beyond the dead paths fixed that day.
---

# Gym: the gates, then co-building with him

## The /gym row (moved from the routes table in AGENTS.md)

| Route | What | Writes gated |
|---|---|---|
| `/gym` | Lifting log + a note box, and lifting ONLY since 2026-08-27. **TWO FULL-BODY SESSIONS SINCE 2026-10-11, Session A (key `fa`, Mon and Thu) and Session B (`fb`, Tue and Fri), alternating: whatever the day, the next one is the other one. Three sets minimum on every exercise and about 90 minutes, his rulings that day ("why are there exercise of 2 sets thats a waste of time make ot 3 at leats"; "dont care about 80 or 90 if its a good enough program and reliable").** `goal.keep` in program.json lists what he asked for and validate.mjs refuses a week missing any of it. The four-session week of 2026-10-04 (`l1` `u1` `l2` `u2`) was an agent's call, never trained; his words on it: "I don't remember asking for any of this". A Free tab logs anything off-plan and never moves the rotation. **Passing the gates is not a good week**: show him the per-muscle table and an adversary's findings, never test counts. His binding rules: legs and glutes first, 80 minutes max, four lifting days, pairs, chest in the week, no calf raises, swim after, form over heavier, posture, stay athletic, step-ups. Old rows keyed `a`/`b` (Session A and B, 2026-09-06 to 2026-10-04) render by their stored title. The rotation starts on `ROTATION_SINCE` in `src/lib/gym/program-shared.ts`. Before that, TWO SESSIONS, A AND B, from 2026-09-06 on his word ("Just ship"), with the week frozen: `content/gym/program.json` carries `goal` (his words) and `frozen` (a structural hash `validate.mjs` refuses to let drift without his quoted words). Session C was folded into A and B; the calf raise is gone; the barbell bench is a tracked main lift again. Read `HealthOS/knowledge/PROPOSAL-2026-09-06-WHY-THREE-MONTHS-GOT-NOWHERE-AND-THE-FIX.md` before proposing any change to the week: it holds his five rulings, the log evidence (he completes 52.7% of prescribed sets and skips rather than improvises), and his ruling on gates, that a gate may enforce his rulings, his gym's layout and code correctness, and may never enforce a paper. The per-muscle gate and the per-lift strength gate are both gone and are not coming back. Lifting log + a note box. The notes are READABLE from the page as of the same day, collapsed at the bottom with the count of unanswered ones in the summary; `gym_note` was write-only from the web before that. `content/gym/` + `gym_*` tables | yes |

**THE GYM MOVED ON 2026-11-18, and the unit with it.** He trains at Smart Fit Pizarro, Trujillo (kg,
Matrix machines, no pool; he swims at another pool after the lift). `content/gym/equipment.json` is
Pizarro, labelled `photo` / `carried` / `unknown` per item, with `open` questions for what the photos
could not settle (squat racks vs Smith, hip thrust machine, assisted pull-up, dumbbell steps); the
Calgary file is `content/gym/archive/`. `gym_set` is ALL kg: `content/gym/migrate-to-kg.mjs`
converted it once (typed lb kept in `weight_lb`, `unit` constrained to 'kg'), so no reader converts.
Unit, bar and plates come from equipment.json (`gear()` in ladder.ts); machine, cable and Smith
history from before `equipment.since` is dropped by the plan route and the swap list
(`historyTravels`), because a Calgary pin is not a Pizarro pin. After a gap of 21+ days the engine
starts about 10% under (his "easy return" ruling) and the card prints the real drop.

**The Home tab (2026-12-20, his yes: "let's do a home thing", "different routines").** Bonus sessions with no equipment at the house in Trujillo: Glutes and chest, Core, Stairs. Moves, reasons and the clock: `src/lib/gym/home.ts` (test `home.test.ts`, in verify); screen: `src/app/gym/HomeTab.tsx`. Sets go under `FREE_DAY` with `hm-` ids, no weight, reps or seconds or trips in `reps`, so the frozen week, the rotation and the suggestions never see them. **A new query that asks "which gym day" or "last session" must skip them (`NOT_HOME` in `db.ts`)**, because a home set is often the newest set of a gym day; `/gym/log` shows one row per date for the same reason (`NOT_DOUBLED` in `log.ts`). The bench is measured (2026-12-20): solid concrete, 33 cm deep, 38 cm high from the upper floor and 53 cm from the lower one, about 180 x 300 cm of floor, 19 stair steps. Nothing fits under it, so no Copenhagen-type move. Tabs that are not a gym day (Free, Home, Stations) share one flag in GymClient, `aside`.

**The Stations tab (2026-11-02, on his request while he has no gym).** A timed circuit for up to three people on home gear: `src/lib/gym/stations.ts` holds the exercises and the clock, `src/app/gym/StationsTab.tsx` the screen. Sets go under `FREE_DAY`, reps only, with `st-` ids and the gear in the name, so it cannot move the rotation or a suggestion. A complement, not a programme change: the frozen week in `program.json` is untouched.

**THE QUICK LOG AND "LAST <DAY>, INSTEAD" (2026-12-03), because the gym, not the plan, decides what is
free.** His words: "it's so damn hard for me to, in the UX UI, swap an exercise, then I just find myself
taking notes". From 11-22 to 12-03 most of every session came in through the note box. Now:
- A box at the top of the day reads his note shorthand (`src/lib/gym/quick-log.mts`, tested on his real
  notes by `quick-log.test.ts` in verify). A lift on a card fills that card's sets; an alternative swaps
  an empty card to it and fills it; anything else is an off-plan set; an unreadable line becomes a note.
  He sees every parsed line before it saves. When it misreads one of his phrasings, add the phrase to
  `PHRASES` in that file and a case to the test. Probe: `quickLogRoutesEachLine`.
- **Ambiguous goes to the note, never a pick (2026-12-03 parser replay of his 82 notes).** A line is
  logged only when the lift and every number are certain: a lone `80x3` (three reps or three sets?), a
  bodyweight `57x10x3`, a range `8-10`, `lb`, `per side`, seconds, a count over 10, a zero, "skipped",
  "didnt", "swapped", a word naming a second lift, and a single generic word ("press", "curl") all go
  to the note. "X instead of Y" logs X. Two lifts typed with no joining word are split. Sets after a
  comma carry on the lift before them. The test builds its index with `buildQuickIndex`, the same call
  the page makes; never give it its own.
- **The preview says where each line lands** (`quickPlan` in GymClient: on its card, "in place of
  <card>", "extra lift", or "Note:"), and `logQuick` executes that same plan, so the two cannot
  disagree. "Logged N sets" shows beside the button; "Extra today" lists the off-card lifts under it.
- Phone fixes of 2026-12-03 (audit at 390px): the rest bar shows the next lift and its target (the
  partner in the block first); the swap row sits under the card's name; a tick with no weight on a
  lift with no history focuses the weight box instead of writing a weightless set; inputs 44px.
- Card sets from the quick log go out with `ifEmpty`: a row another device already filled is refused
  (409), not overwritten. Since 2026-12-04 the 409 carries the row's own numbers (`SetConflict.held`),
  the card shows them instead of an empty box, and the refused set goes back into the quick log box.
  That happens in ONE place, the 409 branch of `sendNow`, so a queued write refused on replay comes
  back too; any card set but a fill set, only for the page's own date, and only as a line that reads
  back as that set (`sameAgainText`; no raw fallback). The notice says "back in the quick log box" only
  when one went back (`conflict-back`); otherwise it says the set was not kept.
  A typed line that goes to the note WHOLE is saved as he typed it (his case, his "kg"); a line half
  logged keeps only the unread piece, so a logged set never lands in a note. The Log button sits above the preview, so a
  long preview cannot push it under the keyboard.
- Above it, `getLastDayExtras` (db.ts) shows what he swapped or added the last time he trained that day,
  and "Same again" puts it in the box: every set as he did it (`sameAgainText`), and only lines that
  parse back to exactly those sets.
- **Rows filled from his notes (`estimated = true`) feed the card when they are his newest session of
  that lift and under six weeks old** (`getExerciseHistories`); a measured session always wins. Until
  2026-12-03 they were invisible, and the RDL card asked 62.5 after he had done 80. **Not at the same weight**
  (2026-12-04): a noted session whose top weight equals his newest typed one is left out, because its
  reps are the plan's (the pushdown asked 11 off a note) and a capped copy faked a three-session stall.
  Heavier or lighter noted sessions stay in (the RDL at 80, the farmer carry a week ago), the newest one only, so three note-filled days cannot read as a stall. A session with two
  sets under the range no longer falls back below what he made the bottom of the range at last time.
- Not joined on purpose (2026-12-04): `seated-leg-curl-2` (a second machine, another stack),
  `db-seated-ohp` and `db-overhead-press` (two slots on two days, different loads). An alias merges
  histories, so only one movement on one load scale gets one.
- Two days trained on one date: the rotation takes the one with the newest set (`logged_at`). Set rows
  still key on (date, exercise, index) without the day, so the same lift on two days of one date shares rows.
- **Nothing he logged leaves the screen after a swap** (2026-12-04). A card draws one exercise id, so
  sets of the slot or of another alt (logged before a chip, after a revert, two alts on one slot) are
  named on the card as "Logged as X: 20×10", with "show" to put X back on the card. After a swap the
  original is the first chip ("Back to X"). An id already logged as an extra lift is not offered as a
  chip (its rows are off-plan; a card set on it is refused). Probe: `aSwapAfterLoggingKeepsTheSetsOnScreen`.
- **A repeat Finish changes nothing** (`alreadyEndedSql`): the first ending and its time stand unless a
  set was logged after it. Finish waits for sets still in flight, and is per day of the date (queue key
  `finish:<date>:<day>`), so finishing one day does not show "Session saved" on another tab. The route
  returns the status the row kept and the page shows that ending; a newer press replaces a finish still
  queued; the buttons are disabled while a finish runs; after 8 s with a set still out it refuses.
- **"Also logged today"** (under the quick log) lists any performed card set of this tab that no card,
  fill or extra list draws, e.g. a lift no slot names after a rebuild. Probe: `aSetUnderAnUnknownLiftIsStillListed`.
- **"Other lift" on every logged card (2026-12-08)**, after his notes #90 to #97: six lifts no chip had went
  into notes. It searches every lift (`searchLifts` in quick-log.mts, cases in quick-log.test.ts) and a pick
  is a normal swap: the derived `day` lists the swapped lift among the slot's alts, so "Logged as", skip,
  the catch-all and the reload treat it as one; the reload rebuilds it from `anyLifts` (page.tsx) or the
  row's name. Lifts already on a card or logged as an extra are not offered. Probe:
  `otherLiftSearchSwapsTheCardAndLogs`; its selectors exclude `.alt-other` from the chip tests.
- **Every lift picker searches as he types, and an extra set can be taken back (2026-12-18)**, his notes
  #100 to #108 on 12-11 and 12-12 ("Picker fpr did something else is so bad ... I need to search fast";
  "how do i edit one that I added already that 36 24 is duplicated"). The "Did something else" box has
  no `<datalist>` (a phone draws it as a native list): `searchLifts` hits show as buttons and a tap
  keeps the hit's id (`extraPick`). Each extra set has "edit", then "take it out, numbers back in the
  box": `removeOffPlan` on `/gym/api/set` deletes that set by its key (`deleteOffPlanSet`; a row from before
  2026-12-21 has none and goes by its lift, numbers and date), after its add if that is in flight.
  The rest fill ("Do something in the rest?") has the same search above its legal list. "Other lift"
  shows a hit it cannot use greyed with where it is ("on its own card today") instead of dropping it.
  Plate-loaded lat pulldown and chest-supported row (`plate-lat-pulldown`, `plate-chest-row`, kg a
  side, his #102/#104) are their own ids and alts on Upper 1 and Upper 2. The up1/lo3 "Machine Chest
  Press" alt was the plate-loaded incline (#101) and now carries its name; `bb-curl` reads "EZ Bar Curl
  (fixed bar)" (#105), id kept. Data repaired the same day from #102 #104 #106 #109-#112 #115, backup
  `HOODII/_archive/gym-corrections/2026-12-18-notes-100-115-before.json`.
- **Every machine on his floor list can be logged (2026-12-20)**, his #116 on 12-18: "Why isn't db fly an
  option? Again dont only fix that, are we missing more options?" Twenty lifts joined movements.json: DB fly,
  flat DB press, dip, plank, DB hip thrust and others, plus the eleven machines of his 2026-11-27 list
  that sat in equipment.json `unexplored` among them. All show in "Other lift" and the extra box; DB Fly and the
  plate-loaded fly are chips on Upper 1's Pec Fly. The week is unchanged. Still unexplored: the pin back
  extension, pin leg press, Booty Builder kickback and seated calf raise. The quick log also forgives one dropped letter that
  leaves four ("ches", #118). Upper 1 of 12-18 corrected from #117/#118, backup
  `HOODII/_archive/gym-corrections/2026-12-18-upper1-before.json`.
- **Next session = the one done longest ago, never the same half (lower or upper) the day after
  (2026-12-18)**, after Lower 3 on Thursday offered Lower 1 on Friday. `pickNextDay` (round.mts,
  round.test.ts); a cut-short session is still offered again first.
- **A day done this round opens folded (2026-12-10)**, his words: "I could see all the other sessions,
  sets and logs ... it makes me feel like they have not been completed." `doneThisRound` (round.mts,
  round.test.ts) keeps the newest session of each day since the last `nextDay`, within 14 days, not
  today: its tab gets a CSS tick (`.tab.done::after`, so tab text stays the name) and its cards, quick
  log, extra box and Finish fold under "Done Dec 4 · 18/21 sets. Next: Lower 1." with "Open the cards".
  Never today's session, never once a set is logged on that tab, never on Free/Stations. The probe's
  observer opens a fold only under a ticked tab and logs any other as a violation
  (`doneDayFoldsOnlyItself`).
- **Finish asks once when sets are missing** ("Finish with 2 of 18 sets?"): on 12-07 a tap 20 s after
  "Save note" finished the session at 2/18 and he trained 45 minutes more. A full day finishes in one tap.
- **The lift done most recently in a slot is on its card** (hydrate, `logged_at`; the slot on a tie). A
  chip tapped with nothing logged under it yet still wins over the log. Probe: `theNewestLiftInASlotIsOnItsCard`.
- **Skip** (a link in the card's meta line, only on a card with nothing logged): the card folds to
  "Skipped: X · undo", leaves the Finish count and the rest bar's Next. This device only
  (`gym:skips:<date>`, "<day>:<slot>"); a set written for it unskips it. Probe: `aSkippedCardFoldsAndLeavesTheCount`.
- The quick log button says the day it files under ("Log it to Lower 2"), with a line when today's
  session is on another tab.
- `/gym/log` and the `/gym` table: the plan's x/y plus "+N" extra lifts and filled rests; the expanded
  list includes typed-but-unticked sets (the PERFORMED rule).
- Stations: the "how many" prompt stays while a typed number is unsaved, even after the clock moves on
  (`lastDid`), and an empty box's button reads "Save 12", the number it will write.
- Weights off the 2.5 step on live cards (32.9, 38, 57, 93; checked 2026-12-04) are all weights he
  logged at this gym (fixed bars, stacks, a pin), so nothing snaps them.
- A deload is lighter or not given: when 90% rounds back to the stalled weight it is one step down;
  at the bottom of a rack there is no deload line.
- A stall is three sessions with no rep gained anywhere: the weakest set AND the total at the working
  weight. 9/9/9, 9/9/9, 10/9/9 is progress (his incline, 2026-12-04, was told "deload to 24").
- A fell-short fallback ("done for every set on X") is rounded DOWN to a weight that exists, and the
  newer date wins a tie: old-gym lb history read 70.3 / 18.1 / 27.2 kg on his 12-04 cards.
- Correcting a session from his notes (agent, by hand): back up the rows first to
  `HOODII/_archive/gym-corrections/`, one transaction, keep logged_at inside the session (a row stamped
  after finished_at reopens it), then `gym-notes.mjs --handled`. In his notes "X kg per side" on a
  barbell is plates each side (15 per side = 50 with the bar); on a plate-loaded machine it is the
  per-side number as typed.
- The quick log reads that same rule since 2026-12-05 (`perSide` on the index entry): a loaded barbell
  logs 2 x side + `gear().bar`, a "kg a side" machine logs as typed, and the preview says how ("30 a
  side + 20 bar"). Dumbbells, fixed bars and Smith bars still send a "per side" line to the note (it
  may mean per hand or per leg). "lg" reads as "kg".
- 2026-12-06, from a replay of his real lines at 390px: "X taken did Y" / "No X available did Y" (his
  #89) logs Y; the clause before "did" is the station he could not get, and its "no" is not a negation.
  Without "did" the line stays a note. A one-word name reads when that word (4+ letters) belongs to
  ONE lift in the index and that lift is on the day's card or its swaps ("cossack" on Lower 3);
  "squat", "incline", "press" and "lat" still go to the note, and so does a modifier alone ("sumo",
  "front": `MODIFIER`). Any other "taken"/"busy" in a line sends it to the note whole, because the
  numbers may be on the lift he could not get (adversary, same day). Lower 2 offers what he did there on
  12-03 when its cards were taken (BB OHP, sumo goblet, heavy goblet); Lower 3's hip thrust offers the
  sumo goblet. Fill sets (`fill_for`) are 0 across all nine sessions at Pizarro: his supersets come in
  through the quick log, which does not record the pairing. Left as is: nothing reads the pairing yet.
- 2026-12-06, later: a card bound to a station with no free fallback gets one. Upper 2's pull-up offers
  DB Pullover (his #89: "No vert pull available"; both older swaps are stations too). Lower 1's pushdown
  offers the fixed-bar EZ overhead extension, Lower 3's seated press the standing one. These two are
  inferred from a packed gym, not from what he did. Lower 1's leg extension has none: no knee-extension
  movement exists without the machine. A fixed bar prints no plate math: `barbellIds()` leaves out any
  id the programme names "(fixed bar)" (it printed "5 + 2.5 + 1.25 per side" under the 38 kg curl).
  The swap reload pair can fail ":before no swappable exercise" on a slow first load; rerun once.
  A swapped card shows no `whyHere`: 10 of the 11 reasons on slots with swaps name the slot's lift ("the
  seated dumbbell overhead press rides in its rest on the bench beside you" on the standing press).
  `check-ladder` exits 1 on 9 lifts (since the 12-03 rebuild); `rungIsEarned` in progression.ts already
  holds each for a second session at the top, and the gate's header forbids widening a range only to
  satisfy it. Not a defect. Open: the step between Pizarro's fixed bars (12 to 46 kg) is unknown, so
  the rung above 38 on the curl and EZ extension is not checked against a bar that exists.
- A card note ("Something happened here") the quick log can read shows "Reads as ..." and a "Log it
  with the quick log" button that moves the text there. The card note itself never writes a set.
- `/gym/log` marks note-filled sets with `~`.
- Not changed, decided 2026-12-04: a session left unfinished with a few sets still advances the
  rotation after six hours. A "too few sets" rule would have re-offered 12-03's Lower 2, which he logged
  mostly as extra lifts.
- Weekly, with the Sunday export, the health-sync skill runs `scripts/gym-review.mjs` and the designer
  moves the week toward what he actually does.

## The gym gates (moved from Commits and deploy)

- **Touching `content/gym/program.json`? Run `node scripts/check-ladder.mjs`.** It reads his real
  working weights out of Neon and asks one question of every logged lift: does maxing out the rep
  range actually earn the next weight? Double progression is a ladder, and a rung that cannot be
  reached from the one below means the app asks for a jump he fails, drops back from, and repeats.
  On 2026-08-22 eight of fifteen lifts were in that state, all dumbbell or cable, and it is why the
  overhead press was the only main lift flat all year: at 65 lb, three sets of ten banks an
  estimated max of 86.7 and the jump to 70 demands 88.7. Fixed by a 2.5 lb increment on the cable
  stack (evidenced by the 72.5 and 87.5 he has logged on it) and a per-exercise `rangeWidth` on the
  dumbbell lifts. It cannot live in `validate.mjs`, which is offline by design, so it runs inside the health sync
  (`run-health-sync.ps1`, started by an agent after each export) and `check-ladder.mjs` finishes it: the check depends on his current loads and can break with no file edited.
- **`.ex` ON /gym MEANS AN EXERCISE, and nothing else may answer to it.** `scripts/probe-gym.js`
  selects it to find the day's cards. On 2026-08-27 a notes block reused it and **all 22 tests
  passed** while the harness's `cardNames()` went from 10 entries to 28, because `wholeDayIsShown`
  compares that count against itself. Third borrow on this surface after `.tab`/`.surf-tab` (17
  failing tests) and swap-revert/swap-toggle, and the first two were each "fixed" with a comment
  saying not to do it again. `exSelectorMeansExercise` is the gate now: every `.ex` must carry
  `data-slot`. A shared look is a CSS decision; a shared class name is an API.
- **Touching `/gym`? Run `node scripts/gym-notes.mjs` FIRST.** There is a note box at the bottom of
  the workout, added 2026-08-16 at his request, and it writes to `gym_note`. It is the only place
  the app records anything in his own words: everything else is numbers typed into boxes, and a
  number cannot say "the racks were taken" or "my knee felt off". Act on what is there, then
  `node scripts/gym-notes.mjs --handled <id>`. The kitchen already learned what happens otherwise:
  a captured question nobody answers is worse than no capture, because he stops believing the box
  does anything.

  **That command also prints the `open` questions and exits non-zero on an overdue one.** See the
  co-build section below.
- **A PARTNER EXERCISE CARRIES `whyHere`, AND IT MAY NOT SAY ANYTHING NEW.** `validate.mjs` requires
  the last exercise of every block to have either a `whyHere` or an `open` question, and refuses a
  `whyHere` that is not a **verbatim span of its own block's `why`**, first-character case aside.

  **The failure it fixes was REACH, not reasoning, and that distinction is the whole design.** Five
  of his eighteen gym notes ask a version of "why is this here" (#6 #8 #9 #13 #17), and every
  exercise they name resolves to **eleven placements, all at partner position 2, not one a lead
  lift**. The answer was already there: `why` is required on all 24 blocks, is rendered, is backed by
  61 KB of sourced evidence in `HealthOS/knowledge/training-programme-evidence.md`, and **names the
  questioned partner in 10 of those 11 cases**. It shipped on 2026-08-16 for exactly this complaint.
  He then asked five more times over the next nine days, because the block heading said "Main Lift:
  BB Row", the control said "Why this is here", and he was looking at a calf raise in position 2.
  Nothing told him the tap would explain the calf raise.

  **A fix can ship, validate, render, and still not reach him, and every gate will call that done.**
  An agent handed "explain the programme better" writes more reasoning. There was already more
  reasoning than he had ever seen.

  **Why the verbatim-span gate and not a free-text field.** Note #12, eight days after the others:
  *"Walls of text again why do I need all this, just leave the cue and thats it, it can even be
  hidden"*. A per-exercise prose field is exactly how that wall comes back one honest-looking clause
  at a time, invisible in any diff review. Text that is not already in the accepted `why` does not
  compile. Measured at 390px on the shipped build: 4 to 6 clauses a day, 164 to 246px, **2.1% to
  3.2% of the page, nothing longer than three lines.** Re-measure if you touch it; do not estimate
  it from the source.

  A partner whose block `why` does not explain it **does not get a reason invented for it.** It gets
  an `open` question, which is the honest state. Three currently do.
- **`content/gym/validate.test.mjs` is that validator's regression suite, and `scripts/verify.mjs`
  runs it.** Ten cases; each mutates a copy of `content/gym` in a temp directory and asserts the real
  validator refuses it. **A gate that has only ever been seen to pass has not been seen to work**: it
  may be matching nothing. This one earned its place on its first run by catching a hole in the gate
  it was written to cover, which normalised the first character's case in one direction only. It is
  in `verify.mjs` and deliberately NOT in `pnpm build`: it spawns ten processes and copies a
  directory ten times, which belongs in what a person types before pushing, not in the deploy path.
- **AN OPEN QUESTION FOR SILVIO LIVES ON THE THING IT IS ABOUT.** An `open: [{q, asked, due}]` array
  on an exercise in `program.json` or a station in `equipment.json`. His ruling, 2026-08-27, chosen
  over a separate unknowns file: the question goes where the next agent is already reading.
  `validate.mjs` gates the shape; **`scripts/gym-notes.mjs` surfaces every one and exits non-zero
  past `due`**, which is the command AGENTS.md already requires before any `/gym` edit. It is not in
  the validator because a due date that turns the build red overnight with no file edited would
  block an unrelated deploy, the same reason `check-ladder.mjs` is not in there.

  **The failure it exists to stop:** the farmer carry had three contradictory answers live in the app
  for five days, the card saying 40 reps, his note saying seconds, the cue saying count steps. A
  2026-08-22 audit had already concluded it was *"a decision to put to Silvio, not to invent"*. Nobody
  put it to him. Put as three options with the cost of each, he answered in one word and it shipped
  the same hour. Cost to him: seconds.
- **Adding a POST route under `/gym/api`, `/swim/api` or `/bike/api`? It must go in `WRITE_ROUTES` in `scripts/probe-gym.js`.**
  Nothing is optional about this: the probe drives a real browser against the real Neon store, and
  an unstubbed write route means a test posts into his actual training log. `/gym/api/note` was
  added without it and the first probe went out over the network. `scripts/lint-probe-routes.mjs`
  now fails the build on it, so this is a description of a gate rather than a thing to remember.
  That linter hardcoded ONE directory until 2026-08-26, when the baseline write moved to
  `/swim/api/baseline` and would have left its scope silently. It walks a list of API roots now, and
  `src/proxy.ts` needed TWO edits for the same move: the path-prefix check AND `config.matcher`,
  which named no `/swim` path at all. A prefix added without the matcher reads as a gate and is none.
  **That was demonstrated rather than asserted on 2026-08-27**, when `/bike/api` was added: with
  the prefix present and the matcher entry deleted, an unauthenticated POST reached the handler
  and returned 400 from the route instead of 401 from the gate. Do the same to any new prefix.
- **Touching `/gym`? Run `node scripts/run-probe-gym.mjs <base-url>` as well**, and the reload pair
  with `node scripts/run-probe-gym.mjs <base-url> swapSurvivesReload`. Together that is 24 checks;
  it exits non-zero on any failure. The four other gates are static: they all passed on a build
  whose swap control silently reset on every page load, whose logged sets then became invisible,
  whose write recorded one exercise's id next to another's name, and which opened on the wrong day
  the moment the first set of a session landed. Silvio found all of that by training with it. The
  probe drives the real interactions in a real browser and stubs every write, so nothing reaches his
  log. It is the only test on this repo that presses a button.

  **The driver is in the repo now because a gate nobody can run is not a gate.** `agent-browser`,
  which the probe's header documents, hangs on this machine, so for two sessions the probe was
  driven by a throwaway script rewritten from scratch each time. On 2026-08-21 one of those opened a
  background tab, and Chrome fires no focus or blur events for a document without system focus:
  `el.focus()` moved `document.activeElement` while emitting no `focusout`, React's delegated
  `onBlur` never ran, and five write-path tests reported zero writes. That was written up as "the
  repo's only interaction test is dark on the write path" and queued as its own session. **The app
  was correct the whole time.** `run()` now measures whether the page can produce a blur at all and
  refuses to run rather than blaming the app, and `run-probe-gym.mjs` sets
  `Emulation.setFocusEmulationEnabled`. Verified both directions on one build: 5 failed without the
  flag, 0 with it.
- **`node scripts/gym-coverage.mjs` MEANS SOMETHING NOW, and it is in `verify.mjs`.** It exited 1
  on every run until 2026-08-27 and the handoff that shipped it said so and called that correct:
  11 of 16 muscles sit past the efficient zone and four exercises carry no source, all known. A
  light that is always red is not a light, and it could not get redder, so pushing a muscle BELOW
  its minimum dose would not have moved the exit code by one bit. It compares against
  `content/gym/coverage-baseline.json` instead, a dated snapshot of the three states nobody argues
  should be tolerated (a muscle under 4 fractional sets, a strict Zhang pairing, an unsourced
  exercise). Past-efficient is printed, never gated. Every run also prints which muscles moved and
  by how much since the baseline was stamped, which is how a pairing change gets quoted as a number
  rather than as an intention. To accept a change: `node scripts/gym-coverage.mjs --accept`, which
  REFUSES while a regression is present unless `--accept-regression` is also passed.
- **The arithmetic behind it is `src/lib/gym/coverage.mts`, and `/health?s=volume` imports the same
  file.** That page is the answer to a question he asked three times and got a document for three
  times: "how all those 4 days add up to volume within one period?" The alternative was
  reimplementing fractional sets in the page, which is two implementations of one computation, and
  they drift while both keep printing plausible numbers. It is `.mts` so node runs it with no build
  step; `tsconfig.json` carries `allowImportingTsExtensions` for it, because Turbopack resolves the
  literal path and will not rewrite a `.mjs` specifier to `.mts`.
- **`inProgramme` IS GONE FROM `movements.json` AND MAY NOT COME BACK.** All 103 variants carried
  it and nine were already wrong the day the file shipped, because that morning's rebuild edited
  `program.json` and never touched the flags. `gym-catalogue.mjs` derives the `*` marker now, and
  `validate.mjs` fails the build on the key's return with a regression case behind it. Same disease
  as the body-metrics and immigration copies: every copy of a fact is a fact that goes stale
  silently.
- **A SLOT MAY NOT DISAGREE WITH THE CATALOGUE ABOUT WHERE IT IS DONE.** Until 2026-08-27 nothing
  compared `program.json`'s per-slot zone and station against `movements.json`, so any slot could
  claim any placement. Four disagreed. One was load-bearing: Thursday's calf raise carried
  `station: null` while the catalogue correctly put it on the calf machine, and that null was the
  only reason a leg-curl-machine plus calf-machine block passed the one-station rule. **The block
  passed because the data lied.** The rule is derived rather than a new field: a catalogue station
  means the slot must name it in that zone, and a null station means the slot must be null too while
  its ZONE is free, because a thing that holds no fixture is carried to whatever lift it partners.
  That last clause is the old unmodelled "traveling dumbbell" convention, now executable. Two
  regression cases cover it.
- **AN ALIAS MEANS THE SAME JOB, NOT THE SAME FIXTURE.** Three alts were aliased onto a variant that
  stands somewhere else: a seated lateral raise holds the bench, a side plank is on the floor where
  the Copenhagen it pointed at holds the bench, and a banded straight-arm pulldown anchors to a rack
  post while the cable version is at the high pulley across the gym. All three are their own
  variants now. If the placement gate fires on an alias, the answer is a new variant, never a
  changed slot.
- **`node scripts/gym-catalogue.mjs --fill` is the tool for the partners work**, and `--pairing` is
  not. `--pairing` asks whether an existing pair costs a walk, and as of 2026-08-27 the answer is
  none: every pair in the week is already legal. His complaint is the other shape, ten blocks that
  are a single lift with nobody in the rest, eight of them `main` lifts on two or three minutes.
  `--fill` lists what could ride in each, filtered by the validator's own one-station rule and
  Zhang's no-shared-muscle rule, **with the price attached**: an option already in the week shows
  which block it would move out of and both rest lengths, because moving work from a 45s rest into a
  3 min rest is the entire point; anything else shows what it would do to that muscle's weekly sets.
  It imports `src/lib/gym/coverage.mts` rather than counting sets itself.
- **`--pairing` compares STATIONS, not zones**, and reads the SLOT rather than the catalogue for
  what is already prescribed. It also skips `sequence` blocks, which are two exercises done in turn
  by definition. Each of those three was a batch of false findings. It compared zones until 2026-08-27 and printed the
  results under the word "station", which made it recommend the exact three swaps that had been
  tried and reversed that same hour (cable lateral raise behind the seated row, cable curl behind
  the pushdown, reverse pec deck behind the machine shoulder press). All three fail `validate.mjs`.
  A tool that suggests work the gate will reject is worse than no tool: the suggestion is free and
  the rejection arrives after the work is done.

### Rules added by the 2026-12-20 night audit (each has its executing check)

- **Three sets minimum on every slot and alt** (his rule of 2026-10-11). `validate.mjs` refuses
  `sets < 3`; mutation case in `validate.test.mjs`. The KB swing alt was the one at 2.
- **A near miss holds, it does not drop.** `progression.ts`: a session under the bottom of the range
  drops the load only when the weakest set is 2 or more under his usual reps at that load, or when no
  rep was gained on the previous session at the same load. 20x9x3 on a 10-rep floor holds at 20.
  Cases in `progression.test.ts` (seen failing on the old engine).
- **Barbell steps are 5 kg; Pizarro has no 1.25 plates.** `equipment.json` plates are 20/10/5/2.5;
  `incrementFor` uses `loadStep` for a loaded barbell. Every barbell total he has logged there is a
  multiple of 5. Machines keep 2.5.
- **Loads before `GYM_SINCE` are floored to the ladder; Pizarro loads are taken as logged**, and the
  gap for an easy return counts from the last date he did the lift in any form (`lastSeen`, from
  `getExerciseHistories(..., seen)`), so a lift done as a fill or estimate does not read as 70 days away.
- **Home and Stations sets are not gym extras.** `log.ts` splits `hm-`/`st-` into `awayLogged`;
  `/gym/log` marks the day "+ home" and lists them last. Check in `home.test.ts`.
- **No `<datalist>` picker anywhere on /gym** (his #108, search as he types). Check in `home.test.ts`.
- **The set route refuses weight or reps outside 0 to 1000**, and the extra box needs a name and
  reps (or seconds) from 1 to 600.
- **A rung within 3% counts as earned** (2026-12-21, F7): `RUNG_TOLERANCE` 0.97 in `progression.ts`,
  the same constant in `scripts/check-ladder.mjs`; `progression.test.ts` fails if they differ. One rep
  is about 3.3% of Epley, so a finer test held him a week on noise (incline 28 x 10/10/10 now goes to 30).
- **One lift with different rep ranges on different days is deliberate** (heavier day, lighter day:
  BB OHP, seated DB press, goblet, step-up and others). Each day's ask stays inside its own range; do
  not "unify" them.
- **Upper 1's pec fly and lat pulldown have no rest fill, accepted**: both are main lifts, and nothing
  in the catalogue is legal beside them without sharing a muscle (`gym-catalogue.mjs --fill`).
- **The probe runs inside `verify.mjs`** (2026-12-21) after every build: fresh `next start` on a free
  port, a throwaway headless Chrome with a temp profile, the probe and both reload pairs. So the
  pre-push hook presses the buttons. `--no-probe` skips it and the closing line says so.
- **Emptying both boxes of a ticked set unticks it**; the Finish count includes sets shown as
  "Logged as X" on the card; a card note draft survives opening another card's note.

### Rules added by the 2026-12-21 audit (each has its executing check)

- **What went wrong is said once, under the tabs, for every tab.** `SaveBlocked`, "Today's logged sets did
  not load" and "Your last numbers did not load" sat inside the gym-day block, so on Free, Home, Stations and
  a folded day a refused set read as logged. Do not move them back into a tab. Probe:
  `aFailedSaveIsSaidOnEveryTab`, `aRefusedNoteOnAFoldedDayIsSaid`, `aFailedPlanReadIsSaidAndRetried`.
- **One tap is one row.** Every added set and every note goes out with its queue key, stored as `client_key`
  (unique, null on card sets and on older rows). The same key twice is one row; "take it out" deletes by key;
  a note sent again with more words after the same start replaces itself. A new write that APPENDS must carry
  a key: `appendSet` in GymClient is the only place that adds a set, `draftKey` / `noteKey` the only ones
  for notes. Probe: `oneTapIsOneRow`, `oneDraftIsOneNote`, `twoLinesOfOneLiftAllWaitOffline`.
- **KEPT FIRST, SENT SECOND** (`src/app/gym/outbox.ts`). Every write is stored on the phone at the tap, one storage
  entry per write (`gym:out:<key>`), and let go only when what the server confirmed is what is kept (`owe`,
  `settle`). An adversary lost his words five ways with real writes on the versions before it: a late failure put
  the old text back and the retry sent it over the new; a send that hung was kept nowhere; one tab rewrote the queue
  another tab had waiting; a box that had not loaded overwrote the saved set; words added to a card's note went with
  the box. **Never put a body back into the queue from a failed send, and never write the queue as one list.** The
  first of those was put there by the fix for something else, hours earlier: a change here gets an adversary with
  real writes on a scratch branch, not only the probe. Probe: `aLateFailureNeverPutsOldWordsBack`,
  `everyWriteIsKeptFromTheTap`, `anotherTabsWaitingSetsAreLeftAlone`, `aFullDeviceNeverSendsTheOlderNumber`,
  `wordsAddedWhileACardNoteIsSentStay`, `theNextNoteIsAnotherNote`.
- **THE LATEST TAP ON A SET WINS, AND THE DATABASE DECIDES IT** (`gym_set.tapped_at`, the last clause of
  `upsertSet`). A card set is written several times (weight, reps, tick, a correction), and on a bad signal, in a
  second tab or in a queue from yesterday the older one can arrive last. The page tried to work out which was newer
  from its own storage and three guesses each lost a set. It guesses nothing now: a write goes out until the server
  answers. `logged_at` is when the set was DONE and stays put on a correction; `tapped_at` is when these numbers
  were typed. An agent writing `gym_set` by SQL leaves `tapped_at` alone.
  The time is stamped in one place (`tapped` in `outbox.ts`) and never goes backwards on this phone: phones set
  their clock from the network, and one step back made the reps older than the weight. Probe:
  `aClockThatStepsBackLosesNothing`.
- **A refused set is said until he taps OK, and its numbers are always somewhere**: back in the quick log box, or, when
  that box cannot take them (another day's set, a filled rest, the day's sets not loaded), a note under that day ("Not saved on its card, which already
  had ..."). `refusal` is apart from `saveErr` on purpose: as one state, the next set that landed took the notice
  away. An agent reading such a note asks nothing of him: it decides which numbers stand from the day's other rows.
  Probe: `aRefusalStaysUntilHeTapsIt`, `queueSurvivesReload`.
- **What landed after a session read was asked wins over its answer** (`landedAtRef`, the rule `addedRef` has for
  added sets). Probe: `aSetThatLandsDuringTheReadStays`.
- **A send gives up after 15 s** (`SEND_MS`) and the notice says the server did not answer. Probe:
  `anAnswerThatNeverComesIsSaid`.
- **A box that did not load is not an empty set.** After a failed read a card set goes out with `ifEmpty`; refused,
  the saved set shows and his numbers go to the notes. A weight alone waits for its reps then. Probe: `aBoxThatDidNotLoadNeverOverwrites`.
- **A note row only takes the same words or more** (`starts_with` in `addNote`).
- **The column goes live before the code that reads it**: `scripts/guard-schema.mjs` (pre-push) reads what
  `content/gym/schema.sql` adds and refuses while the live database lacks it.
- **What waits for signal goes out by itself**: on `online`, on coming back to the page, once a minute while
  something waits. Never a Finish, never on a locked device. Probe: `whatWaitsGoesOutWhenTheSignalIsBack`.
- **One flush of the queue at a time, each entry as it is at its turn** (`retryPending`), stopping at the first send
  that cannot get through. It walked a copy: a number corrected meanwhile was overwritten by the old one. Probe: `aRetrySendsTheNewestNumberOnce`.
- **What this page added stays listed until a read asked after it landed** (`addedRef`); after that the server's
  answer is the truth, so a set taken out on another device goes.
- **Appends retry an index race** (`appendOffPlanSet`): a quick-log line sends its sets at once and two inserts
  can read the same max. Checked with real writes on a scratch Neon branch, eight at once, five times.
- **No number, no tick.** A tick needs a weight on a loaded lift and reps on any lift, on cards and in the rest
  fills (`missingNumber`). Probe: `anEmptyFillTickWritesNothing`.
- **An extra that is a card today goes to its card**, like the quick log, unless that lift already has extra sets
  today (they hold the card's first numbers). The extra box always needs reps: an add leaves the weight in it, so
  a second tap logged a set with none. Probe: `anExtraThatIsOnACardFillsTheCard`,
  `anExtraAlreadyLoggedAsOneStaysAnExtra`.
- **A finished day stays finished after a reload**: the session read returns the days that ended
  (`getEndedDays`: only an ending he pressed, not one the next session wrote over a day left open). A set done
  after it opens the day again, or there is no Finish left to press. Probe: `aFinishedDayStaysFinishedAfterAReload`.
- **The rest timer rings and holds the screen on** (`src/app/gym/clock-kit.ts`, shared with Home and Stations).
  The sound is handed to the browser at the tick, so it plays with the page behind another app. Probe:
  `theRestTimerRingsAndKeepsTheScreenOn` (asserts the schedule, not that a phone was heard).
- **Four or more reps under the range asks what that session says he can do** (`farShort` in `progression.ts`):
  his best set's estimated max at the bottom of the range, at most 90% of what he lifted, never a heavier weight
  proven weeks ago. Leg press 170 x 5/5/5 on a 10 floor was asked for 170 x 6 and is now 145 x 10 (it moves in
  fives: plates on both sides, no 1.25). A nearer miss still holds.
- **No ask goes under the empty bar** (`barUnder` in `ladder.ts`, applied in the plan route).
- **Reps in seconds must say `timed: true`** (`validate.mjs`); Lower 2's suitcase carry did not. A loaded carry
  after a gap comes back with its weight, about 10% under.
- **"Last time" and "instead" show what he did, sets filled in from notes included**, marked `~` (`DID` in
  `db.ts`). Progression still reads `HISTORY`.
- **Time on /gym and /gym/log is the watch, or first to last logged set** (`SET_SPAN` in `log.ts`; blank under
  ten minutes or over four hours). The watch has sent no lifting since 2026-10-12.
- **Decided, not built: a service worker.** Without signal the page he has open keeps working and keeps its
  queue; only a cold open with no signal fails, and a cached page would show an old plan as today's.

## CO-BUILDING WITH HIM, rather than designing for him

His ask, 2026-08-27: *"whenever i let the agents design we still have shortcomings so lets come up
with a way to co build it"*. This is that protocol. Four rules, each with the mechanism named, per
the meta-law in `.agents/ENGINEERING.md`: **a rule that does not execute is decoration.**

**1. Agents author MECHANISM. He authors JUDGMENT.** The kitchen's rule, transplanted. `AGENTS DO
NOT WRITE COOKING STEPS` was written 2026-08-09 after a dish that had passed a six-source
cross-check burnt anyway, because **all four failures came from a sentence an agent wrote and none
from a figure a source gave.** The gym produces the same shape of defect.

| An agent may author | Only he can author |
|---|---|
| Arithmetic, unit consistency, gates, validators | What is actually in the gym, and where |
| Evidence lookup and verbatim quotation from a source | How much time he really has that day |
| Rendering, refactors, migrations | Whether a cue he read at the machine actually worked |
| **Drafting a cue from a source**, including rewriting one for a new implement | |
| An option set with the cost of each attached | Whether a reason is legible where it appears |
| Anything a test can prove | How much text is too much |

*Mechanism:* `validate.mjs` refuses an exercise with no `cue`, `station` or `zone`, and refuses a
`whyHere` that is not a verbatim span of an accepted `why`. Agent prose in a judgment field does not
compile.

**THE CUE ROW MOVED ON 2026-08-30, and it moved because he pushed back on it.** It read "what a cue
must say to be followable" in HIS column, and the consequence was that six of eighteen parked
questions were variants of *"THE CUE STILL DESCRIBES THE OLD IMPLEMENT. Read it and say what it
should say."* His answer: *"why are you asking me this? you are the one that should find out"*, and
on the next three, *"same answer"*.

He is right, and the rule was transplanted from a place it does not fit. The kitchen's
`AGENTS DO NOT WRITE COOKING STEPS` exists because agent-written steps burnt a dish: all four
failures came from a sentence an agent wrote, none from a figure a source gave. **A gym cue that
names the wrong implement is not that.** It is research an agent can do from a published source and
did not do, and handing it back to him is asking him to do the agent's job in his own gym time.

The line is now between DRAFTING and REPORTING:

- An agent drafts a cue from a source, and labels it a draft until he has used it.
- Only he can report that a cue did not work at the machine, which is a fact about his body in that
  moment and cannot be looked up. The Pallof's *"feels weird no idea on how form should be"* and the
  success test that needed a second person are both that, and both stay his.

An `open` question with `topic: "cue"` is therefore almost always a smell. Draft it, ship it, and ask
him what broke.

**2. Judgment calls get batched into ONE pass, with costs, before anything is written.** Not buried
in prose: a real question with real options and the consequence of each. The farmer carry proved it
(see the `open` bullet under Commits and deploy): five days of three contradictory answers, then one
word from him and a same-hour ship.

**3. Every ruling is written where the thing lives, and he is never asked twice.** An unanswered
question is an `open` row on the exercise or station. An answered one is deleted and the answer
written into the `why`, the `cue` or `equipment.json`, dated, with the note number. *Mechanism:*
`gym-notes.mjs` prints every `open` row and exits non-zero past its `due` date.

**4. The pairing session has a fixed shape, so it does not become an audit.** An audit produces a
document. This produces a decision and a shipped change.

```
1. READ    gym-notes.mjs --all, program.json's $comment, and the block the notes point at.
           NO PROPOSALS YET.
2. LOCATE  which KIND of failure this is (table below). If it is a new kind, say so.
3. ASK     one batch of judgment calls, options plus costs, in his words not a field name.
4. BUILD   only what he ruled on. All the gates. Screenshot at 390px and LOOK at it. Ship.
5. CLOSE   mark the notes handled, write the ruling where the thing lives.
```

**Step 2 is the one that is new, and it is what stops the session becoming another redesign.** The
taxonomy, from all eighteen notes as of 2026-08-27:

| Kind of failure | Notes | What the work actually is |
|---|---|---|
| Placement unexplained at the point of asking | #6 #8 #9 #13 #17 | **Reach, not reasoning.** The answer usually already exists |
| Equipment reality an agent could not know | #14 #15 #16 #18 | Ask him, then write it into `equipment.json` |
| Unit guessed instead of declared | #5 #19 | Three options with costs; he rules |
| Time budget assumed, not asked | #2 #7 #11 | 40 minutes is the real constraint on at least three days |
| Form and feel, which only he can report | #3 #4 | Cannot be derived. Only he has the instrument |
| Volume of text | #12 | The counterweight to the five at the top. Measure at 390px |
| Improvisation the app did not offer | #10 | The app was missing an option, not wrong |

**THE LAST ROW WAS THE WHOLE TABLE, and it took twelve days and six notes to see it.** #10 became
#28, #50, #52, #54 and #55, always the same complaint: a main lift alone on a two or three minute
rest. Every answer was an agent choosing a partner and writing it into `program.json`, and #52 is
what that gets when the agent chooses differently from him: *"And we regressed to having a hanging
knee raises with a lat pill down wtf os this"*. His standing ruling, 2026-08-29, went unactioned for
six days: **"IN GENERAL I DONT WANT SOLO LIFTS OTHER THAN THE MAIN ONE."**

**Since 2026-09-05 he fills a rest himself, on the card, at the rack.** `src/lib/gym/fill.ts`
computes the legal partners for every solo block against `content/gym/pairing-legal.mjs`, the one
implementation of his pairing rule that `validate.mjs` now also calls. Sets land in `gym_set` with
`fill_for` naming the lead lift, so what he improvises is DATA the next session can read instead of
four sentences in a note box.

**Only ONE pairing went into the week, and the difference is the point.** #54 carries the word
"again" and is the third time he asked for knee raises in the RDL's rest (23 Aug, 3 Sep, 4 Sep):
a standing request, so it is prescribed. #55 records what he did on one evening; the step-back lunge
was tried in the week, the per-lift strength gate (deleted 2026-09-27) went red because a second unilateral squat moved five leg
lifts 33.5 fractional sets further past the strength optimum, and it came back out. **Reading a
record as a request is the reflex behind 53 commits to `program.json` in 24 days and 22 reversals.**

**Three tools carried three copies of that pairing rule and one had drifted.** `gym-catalogue.mjs
--fill`, the tool this file names for the partners work, implemented cases (a) and (b) of his
2026-05-23 rule and skipped (c), "adjacent equipment in arm's reach". `rack` and `rack-pullup-bar`
are declared adjacent, which is exactly what makes his own pairing legal, **so the tool built to
suggest partners could not see the one he asked for three times.** This file already records the
mirror image, that a tool suggesting work the gate rejects is worse than no tool. A tool that HIDES
work the gate allows is worse still: a wrong suggestion gets caught by the validator, and a missing
one reads as "there is nothing to pair with". `content/gym/validate.test.mjs` now asserts every
caller reaches the same verdict, in both directions, eleven cases.

**`check-ladder.mjs` and `validate.mjs` disagreed with each other for a week, and the lift stayed
broken in the gap.** The tool printed `"rangeWidth": 11` for `db-lateral-raise`; the gate refuses
anything above 8, with a source. Both were individually right. The engine handles it now: a lift
whose next rung is not earned by its own rep range holds at the top for a SECOND session before
taking it (`RUNG_NOT_EARNED` in `src/lib/gym/progression.ts`), which is the fix `validate.mjs`
already named in its own failure message. The tool no longer recommends what the gate refuses, and
the test suite asserts the two caps agree.

**`formerIds` DOES SOMETHING NOW.** It was added 2026-08-29 so a renamed slot could say what it used
to be called, was declared in the validator and reported by `check-ladder.mjs`, and **was read by
nothing at progression time**: it silenced the warning without fixing the card. The 2026-09-03
rebuild then deleted every use of it from `program.json`, so `single-leg-rdl` had 21 sets at 40 lb
that the app could not see and the card would have read "First time". Restore an id or declare it;
`equivalentIds` follows both.

**"Done" has to mean it changed what he knows, not that it was rendered.** The block `why` was
required by a validator, present on all 24 blocks, named the questioned exercise in 9 of 11 cases,
was backed by 61 KB of sourced evidence, and shipped specifically to answer this complaint. He asked
the same question five more times over nine days. Nothing was broken. **The note box is currently the
only instrument in this system that measures reach, which is why an unanswered note is worse than no
note box at all.**

