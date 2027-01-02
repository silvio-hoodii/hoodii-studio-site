# Gym

Rewritten 2026-12-24 with the app. The old app, its 550 lines of rules and every incident behind them are at the tag
`before-rebuild-2026-12-24`.

Deciding something no rule here settles: `gym-goal.md`. How to reach and prove each feature: `gym-features.md`.

## What it is, and why it is this small

He asked for the rebuild in these words: "the app requires so much thinking and scrolling and swapping", "I don't
actually believe the program, I can go off and do it however I want", "If something it's grounded and tells me, okay,
this is the program that you're gonna follow it to the T for 6 months, 3 months, and then we'll see if there was
progress made. Then I will actually believe it", and "You figure out the best program ... Don't ask me more questions."

So: one program of 12 weeks (January 4 to March 26, 2027), three workouts in rotation, the same list to the end, and an
app whose only job is to show it and write down what he did.

| Page | What it does |
|---|---|
| `/gym` | Today's workout. Above, one line a lift. Below, the one set he is on: change the weight or reps first (tap the number beside it, or type), then Save. A saved set is fixed by tapping it. |
| `/gym/program` | The program to read: why each lift is there, how sure anybody is of that, the rules, the test, the calendar, the studies. |
| `/gym/log` | Past workouts. A date only the watch saw is listed as "No sets written down". |

## Rules he set

Each has the thing that enforces it. A rule without one is only advice.

- **The list is locked until `frozen.until`.** Lifts, sets, rep ranges and backups. `content/gym/validate.mjs` refuses a
  change without his words in `frozen.changes`. A remark ("curls would go better with the leg press") is written in
  `gym_note` and waits for the end of March. Exceptions: something hurts, the machine is not in the gym, or the list has a MISTAKE in it (two machines in one superset, 2026-12-26). A mistake is fixed the day he finds it: "you said im nor moving [the program] because we've almost changed 50 times this is exactly why". The lock is against taste, never a reason to defend an error.
- **Never answer a remark with a new week.** The list changed 48 times between August and December, and that is why he
  stopped believing it.
- **Supersets stay.** "I like supersets. I feel like it saves a lot of time." A big lift and a smaller one, in one place:
  he will not walk to the dumbbells while he has the squat rack. **A superset holds one machine at most** (`heldBy` and `apart` in
  `weights.mts`): the validator refuses two in the program, and after a swap that makes two the app does one lift to its end. A lift
  whose machine does nothing else goes alone, with the reason in `alone`. Hip abduction and adduction are one machine.
- **Never show a weight nobody saw on the machine.** Pins are pound plates with kilo labels (64, 70, 77, 84). `pinBeside` learns them
  from what he logs; an unknown pin is asked for, never guessed. A "6.8 kg" step was once shown.
- **Nothing on the open floor** (2026-12-29: "you take so much space. It's the same principle as me using two machines at the same time ... The
  space is really limited"). No push-ups, planks or mat work in the program, not as a backup either: `validate.mjs` refuses them. The farmer
  carry stays, on his words: other people walk the same path. The lat pulldown and the hip thrust go alone for the same reason.
- **A workout at another gym says nothing about this one's machines.** Its date goes in `elsewhere` in `equipment.json`, on his words only. On
  2026-12-11 he trained somewhere else, and one note of that day put a pulldown in the program that is not here, and a 54 on the hip machine.
- **The order he really did things in is kept:** `coalesce(tapped_at, logged_at)` in `gym_set`, or `node scripts/gym-taps.mjs`. Sets saved within
  seconds of each other were done earlier and written down together: their order among themselves is not known. A lift done last is judged as a
  lift done tired (100 kg pulldown, last both times: 5, 4, 4 and 5, 3, 4).
- **He may be training when a fix is ready: ship it** ("if there a rule that dont update while im.iseing it, fix it"), with
  `GYM_GUARD_OFF=1`, after the phone test. His sets are on the phone and in the database, and a page opened again shows them.
- **The look, 2026-12-26 (his words: "everything looks the same").** One look has one meaning. Yellow: the one button that saves or
  finishes, and it says what it saves. Green: done. Grey key: a tap changes or opens something. Dark box with a pencil: a value he
  can type, its name above it. Plain text: information. Minus and plus say the number they lead to ("to 30"). The yellow button
  stays at the same height through resting and fixing, and nothing that deletes is ever where it was. The colours are the
  `--gym-*` tokens in `globals.css`; the type is Barlow. His page is 384 x 671, not 750.
- **The search answers to how people talk (his words: "trying every single word in there and it doesn't show up").** A lift is found by
  its name, the catalogue's name, what people call it (`CALLED` in `search.mts`), its muscles and its equipment, with typos and
  misplaced spaces, and every match is listed. `session.test.ts` types every word of every lift. Never cap the list.
- **What comes next goes forward** (`nextStep`). From the stop of his newest set to the end, then round to what is left; a lift he walked away
  from without a set waits until last. On 2026-12-26 it went back to one passed-over plank after every lift of the day.
- **A taken machine needs no typing.** Swap lists every lift with the same movement, what needs the same machine last. He also logs three
  sets at once at the end of a lift: between sets of one lift the button waits 0.3 s, not 0.9.
- **After a deploy, open the live page once and look at it.** On 2026-12-26 every check was green and the live page had no colours: Vercel
  had reused an old stylesheet. Builds no longer reuse that cache, and `lint-built-css.mjs` stops a build without its colours.
- **Button tests do not prove a screen.** Before shipping a new one: photograph it at 384 x 671, give one picture each to readers who
  know nothing ("what would you tap if you lifted 30"), and an adversary the code. On 2026-12-26 they found a delete button under
  his thumb after 46 of 51 tests had passed.
- **Read what he tapped before changing the screen:** `node scripts/gym-taps.mjs`. The page records every tap by name on his own
  device (`use-taps.ts`, table `gym_tap`), never what he types.
- **Fix a complaint by taking something away or changing it, never by adding a control.**
- **Do not ask him** why he did something else, or anything the sources hold. He writes a note when he wants to.
- **Leave the stop open while it has sets left**, and put the weight and the reps there for him.
- The words on `/gym/program` may name studies. Nowhere else on the site may (`docs/agents/page-text.md`): he asked for
  something "grounded" that "tells me", and "ill have to see that program". Each claim there carries its limit.
- Legs and glutes first, no calf raises, swim after the lift, form over heavier, posture, stay athletic, step-ups. In his
  words in `goal.inHisWords`; `goal.keep` maps each one to the lift that answers it, and the validator checks the lift is there.

## How the weight moves

`src/lib/gym/next.mts`, one rule, tested in `engine.test.ts`. Every set at the top of the range: the next weight that
exists, back to the bottom of the range. Otherwise the same weight and one rep more than his lowest set. Two workouts in a
row under the range, the second no better: one weight down. Three without a gain, or two weeks away: about a tenth lighter. `weights.mts` knows
what exists: plates on a bar, the dumbbell rack, a machine loaded per side, pins he has used. A weight he sets himself
always wins.

**Doing more is never answered with less.** He often puts a heavier set last (80 x 9, 9, then 100 x 5). The working weight is
the middle one of his sets, a heavier set counts for at least what it is worth there, and of four sets the best three are
judged. The test tries this on thousands of made-up workouts.

`rotation.mts` picks the workout: the one after the last that counted (`COUNTS_FROM` sets, in `plan.mts`). Under that,
the same one comes again. Five sets on Thursday means hip thrust day again on Friday.

## What keeps his sets

Each line is a set that was lost once, here or in the old app. The rules are in `outbox.ts`, `use-saves.ts` and `upsertSet`.

- A tap is on the phone before it is sent, and goes out until the server answers. "Saved" is said only then.
- The later tap wins, not the later arrival (`tapped_at`).
- A set this page showed as empty is not written over numbers saved before he started on it (`ifEmptyAt`): the server
  answers 409 with what it holds, the page shows that, and his next tap goes over it on purpose.
- The same lift in a second place on one day is numbered from 11, in a third from 21 (`numberOf` in `session.mts`).
- A set that arrives late keeps the time of its tap, so yesterday's workout does not reopen this morning.
- A Finish goes after its sets, by itself when there was no signal, and not at all if he went back to training first.
- It carries when he pressed it (`pressedAt`), so one that arrives late does not end the workout over a set he did next.
- What one page of the phone left unsent goes out from whichever page is in front (`adopt` in `use-saves.ts`).
- A page from yesterday without signal shows no workout to log into.

## After each workout

`scripts/gym-review.mjs`, run by the Windows task `HOODII-Gym-Review` at 10:30 and 21:45 through `HOODII/HealthOS/sync/gym-review.ps1`.
It reads what he did against what was asked, and his notes; asks `claude -p` (his login, no key) for one line and at most
two changes of weight or reps; checks the answer (`scripts/lib/gym-review-rules.mjs`); and saves it in `gym_review`. It
cannot change a lift: that is not in the shape of an answer. No answer: a plain line of facts, and the next run asks
again. A workout is looked at again when he adds a note or a set of it changes within four days (`seen`). A number next to a
lift's name has to be that lift's, and "goes up to" or "stays at" has to be what the page will ask. Three plain lines in a row send him one email. The words show only on a device that is
signed in, and only while they are about his last workout; the numbers are the same for everybody.

`node scripts/gym-review.mjs --facts 2027-01-04` prints what it would be told. The logs are in `HealthOS/sync/logs`.

## Files

| File | Holds |
|---|---|
| `content/gym/program.json` | The program: lifts, sets, ranges, starts, reasons, backups, rules, sources, his words. The page and the app read it; nothing repeats it. |
| `content/gym/movements.json` | Every lift this gym allows, for the search. Ids are the ones in `gym_set`: never rename one. |
| `content/gym/equipment.json` | What is in Smart Fit Pizarro, and since when (`since`: older machine weights are another gym's). |
| `content/gym/schema.sql`, `apply-schema.mjs` | The tables. Adding is fine; no table is dropped from this repo. |
| `src/lib/gym/plan.mts` | Puts it together: the lift, its next weight, its backup, the rest of the gym. |
| `src/lib/gym/session.mts` | One workout on the phone: what is done, what is next, the server's copy and the phone's put together. |
| `src/app/gym/GymApp.tsx`, `Panel.tsx`, `Sheets.tsx`, `use-saves.ts`, `outbox.ts` | The screen, the numbers of a set, what opens over it, and the one way out for every save. |

`gym_set` is kilos. `reps` holds seconds for a timed lift and meters for a carry. Machine loaded per side: the number is
one side. Rows with `hm-` or `st-` ids are the old Home and Stations tabs.

## Tests

| Command | Checks |
|---|---|
| `node --experimental-strip-types content/gym/validate.mjs` | The program file (in `pnpm gates`) |
| `node scripts/verify.mjs` | Everything: types, lint, the four gym suites, the build, and the phone test |
| `node scripts/probe-gym.mjs` | A phone of his size pressing every button, on a made-up database and with saves caught. `--only <word>`, `--shots <folder>` |
| `node scripts/gym-stress.mjs` | Saving, under lost signal, double taps, closed pages and two devices: 1,200 invented workouts on the real saving code. After any change to saving, `--runs 4000` (`gym-features.md`) |
| `node scripts/check-ladder.mjs` | Read only, his real log: is any next step bigger than it should be |

The phone test never touches his log. **A new POST route under `/gym/api` goes in `WRITE_ROUTES` in `scripts/probe-gym.mjs`**
(`lint-probe-routes` refuses the build otherwise).

### Real saves

For a change to a write route, `use-saves.ts` or `gym-review.mjs`, use a branch of the Neon project, never his database:
make the branch, `GYM_DATABASE_URL=<branch> node content/gym/apply-schema.mjs`, `next start` with `GYM_DATABASE_URL`,
`KITCHEN_DATABASE_URL` and `HEALTH_DATABASE_URL` set to it, sign in with the `kos` cookie, log a workout, read the rows, delete
the branch. The scripts that do it, and how to run them: `HOODII/_archive/gym-write-harness-2026-12-24/README.md` (`overwrites.mjs`
for sets that must not go over each other, `two-weeks.mjs` for the rest).

## Correcting his log by hand

Only from his own words. Copy the rows to `HOODII/_archive/gym-corrections/` first; one transaction; keep `logged_at` inside
the workout and leave `tapped_at` alone. "X kg per side" on a barbell is plates each side (15 per side is 50 with the
bar). Then `node scripts/gym-notes.mjs --handled <id>`. A workout he calls fake: `HealthOS/disowned-sessions.json`, on his word
only.

## At the end of March

The last week (March 22 to 24) is the test: his best set of each main lift against the first week. `/gym/program` shows both.
Then read every `gym_note` since January, and only then change the list, once, with him.
