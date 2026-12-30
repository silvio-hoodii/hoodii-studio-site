# Gym: every feature, how to reach it, what proves it, what fools the test

Written 2026-12-30. The phone test (`scripts/probe-gym.mjs`) runs a feature alone with `--only "<words of its name>"`; the words are in the Proof
column. A new feature gets a row here and a test there. Rules and reasons: `gym.md`. What the app is for: `gym-goal.md`.

**To drive it by hand without touching his log:** never open `/gym` on production and press Save. Run the phone test with `--shots <folder>` and look at the
pictures. It starts its own server on the last build (`pnpm build` first) with a made-up database.

| Feature | How he gets to it | Proof (`--only`) | What fools you |
|---|---|---|---|
| Today's workout | opens `/gym` | `first screen`, `whatever the weekday` | The day is the site's clock, UTC-6, not Peru's. Under `COUNTS_FROM` sets the same workout comes again |
| Save a set | the yellow button | `one tap is one set`, `whole workout`, `double tap` | "Saved" on screen is not proof. Read what was posted |
| Change weight or reps | tap the number beside, or the value to type | `different reps`, `different weight`, `typed and left`, `not a number` | Choosing saves nothing. A typed non-number must not save the old one |
| Undo, fix, delete a set | tap a saved set | `undo`, `a saved set` | It has to go from the server too |
| Rest clock | runs after a pair | `rest runs` | It goes on after the page is opened again |
| Swap a lift | Swap on the card | `swap in one tap`, `swap to anything`, `two machines` | The swapped lift has its own weight. A swap can make a pair of two machines |
| Add a lift, find a lift | "Add an exercise" | `finding a lift`, `add a lift`, `nobody listed` | He types how people talk. The keyboard covers half the screen |
| Same lift twice in a day | add it again | `the same lift twice` | The second place is numbered from 11, the third from 21 |
| Skip, come back | tap another line | `skip a lift`, `passes over the plank` | Next goes forward, never back to what he passed |
| Finish | button at the end, or early | `whole workout`, `finish early`, `opens on its summary` | A Finish goes after its sets |
| No signal | nothing, by itself | `no signal`, `finish without signal`, `still on the phone`, `still waiting` | One tap offline is the easy case. See the stress test below |
| Two pages, two devices | leaves one open | `another tab trained`, `other numbers`, `another screen` | The older page must say what is held, not replace it |
| Yesterday's page | leaves the phone overnight | `yesterday`, `earlier day` | A late set keeps the time of its tap |
| Signed out | cookie gone | `signed out` | The set waits while he types the password |
| Notes | the note box | `a note`, `his notes` | Shown only on a signed-in device |
| Line about the last workout | top of the page | `line about the last`, `last time sets today` | Written by `gym-review.mjs` twice a day, not by the page |
| Timed lifts and carries | any of them | `seconds of a carry` | `reps` holds seconds or meters |
| Program page | `/gym/program` | `program page` | Text rules differ here: studies may be named |
| Past workouts | `/gym/log` | `past workouts` | A date only the watch saw is "No sets written down" |
| Every tap recorded | by itself | `every tap is kept` | Names of buttons, never what he typed |
| Looks right on his phone | all pages | `thumbs`, `never moves` | His page is 384 x 671. After a deploy, look at the live page once: a green build once had no colours |
| Database down | nothing | `database down` | The page has to say so |

## Saving, under stress

`node scripts/gym-stress.mjs` invents workouts with lost signal, slow and doubled answers, double taps, pages closed in the middle, a phone and a laptop
at once, a wrong clock and a full phone. It runs the real saving code against a real Postgres in memory. Each invented workout must end with every set
on the server once, with the last number he gave it.

| Command | Does |
|---|---|
| `node scripts/gym-stress.mjs` | 1,200 workouts, about 10 s. `--runs 4000` before a change to saving ships |
| `node scripts/gym-stress.mjs --seed 2194` | One workout, cut to its shortest form, step by step |
| `node scripts/gym-stress.mjs --selftest` | Breaks the code in eight ways and has to notice each. Run after editing the script |

Run it after any change to `outbox.ts`, `use-saves.ts`, `session.mts`, `session-end.mts`, `db.ts` or a write route. The page itself is a model in the script: when
the matching lines of `GymApp.tsx` change, it stops and says which. `KNOWN` in the script lists what is known and small. None of it loses a set, and
anything new is red. It needs PGlite in `%LOCALAPPDATA%\HOODII\pglite`; it is not in `pnpm build`.

It does not cover the browser itself, the service worker, or the real network of the gym.
