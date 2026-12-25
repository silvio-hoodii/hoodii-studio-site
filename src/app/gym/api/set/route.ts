import { NextResponse } from 'next/server';
import { appendOffPlanSet, deleteOffPlanSet, upsertSet, SetConflict } from '@/lib/gym/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* WHEN HE LOGGED IT, from the phone (2026-12-04). A set that waited in the offline queue was stamped when it
   finally arrived, later than a swap he tapped after doing it, and the card followed the stale set. Not in the future
   (five minutes of clock slack) and two weeks back at most; anything else is the arrival time. It was six hours until
   2026-12-24: a set sent the next morning read as done that morning, and the page went back to yesterday's workout.
   Added sets too since 2026-12-21: one that waited past a Finish read as work done after it. */
function loggedAtOf(v: unknown): string | undefined {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  const now = Date.now();
  return Number.isFinite(t) && t >= now - 14 * 86400e3 && t <= now + 5 * 60e3 ? new Date(t).toISOString() : undefined;
}
/** The same time as a rank between two taps on one set: any age, and never ahead of now for a phone set wrong. */
function tappedAtOf(v: unknown): string | null {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t <= Date.now() + 5 * 60e3 ? t : Date.now()).toISOString() : null;
}
/** Since when the page saw the set empty. Left out only for a phone whose clock runs minutes ahead: its first tap was cut to
 *  our time (tappedAtOf, past five minutes), so this would read as later than his own set and refuse his correction. Four
 *  minutes, inside those five: "ahead of now at all" was half a second of clock, and another screen went over his set
 *  (adversary, 2026-12-24). */
const AHEAD = 4 * 60e3;
function emptySince(b: { ifEmptyAt?: unknown; sentAt?: unknown }): string | null {
  const t = Date.parse(String(b.ifEmptyAt ?? '')), sent = Date.parse(String(b.sentAt ?? '')), now = Date.now();
  return Number.isFinite(t) && t <= now + AHEAD && !(sent > now + AHEAD) ? new Date(t).toISOString() : null;
}
/** One tap's key. A name he typed is part of it, so it is long at worst, never unbounded. */
const keyOf = (v: unknown): string | null => (typeof v === 'string' && v && v.length <= 500 ? v : null);

/** Autosave for one set. Fired on every field change from the client, same as gym.html's postSet:
 *  the client queues on failure and retries, this route just has to be idempotent (it is, via the
 *  ON CONFLICT upsert in db.ts). */
export async function POST(req: Request) {
  try {
    const b = await req.json();

    /* NUMBERS A SET CAN HAVE (2026-12-20 audit: the extra box sent reps -3 and 1000). Null is fine (an
       empty box); a negative, a non-number or one over 1000 is a typo that would sit in his history. */
    const bad = (v: unknown) => v != null && v !== '' && !(Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1000);
    if (bad(b?.weight) || bad(b?.reps)) {
      return NextResponse.json({ ok: false, error: 'weight and reps must be 0 to 1000' }, { status: 400 });
    }

    /* OFF-PLAN SETS ARE APPENDED AND THE SERVER PICKS THE INDEX. Added 2026-08-28 for 10-gym P0-1.
     *
     * The client used to count them in React state that is never rehydrated, so a reload restarted
     * the counter at 1 and the upsert below REPLACED the set he had already logged. The index is now
     * the max for that (date, exercise_id) plus one, so an append never lands on a row that exists.
     *
     * THE OTHER DIRECTION WAS STILL OPEN until 2026-09-27, and this comment said it was closed. The
     * off-plan id is slugged from the typed name, so "Dead Bug" is the prescribed dead-bug id, and
     * on a day whose card had nothing logged the append took set 1. The card's own set 1 then went
     * through the upsert below and overwrote it, because the store compared only `fill_for` and both
     * rows had none. `upsertSet` now compares `off_plan` as well and refuses (409) a card write onto
     * an off-plan row with numbers in it. See the WHERE clause in db.ts.
     *
     * Handled before the `setIdx` check on purpose: an off-plan request carries no index, and the
     * server's is the only one used. */
    /* TAKING BACK AN EXTRA SET (2026-12-18, his note #106). Same route, so the probe's write stub and
       the auth gate already cover it. See deleteOffPlanSet in db.ts for what it may touch. */
    if (b?.removeOffPlan) {
      if (!b?.date || !b?.exerciseId) {
        return NextResponse.json({ ok: false, error: 'date and exerciseId required' }, { status: 400 });
      }
      const n = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
      const removed = await deleteOffPlanSet({ date: String(b.date), exerciseId: String(b.exerciseId), weight: n(b.weight), reps: n(b.reps),
        fillFor: typeof b.fillFor === 'string' && b.fillFor ? b.fillFor : null, clientKey: keyOf(b.removeKey) });
      return NextResponse.json({ ok: true, removed });
    }

    if (b?.offPlan) {
      if (!b?.date || !b?.exerciseId) {
        return NextResponse.json({ ok: false, error: 'date and exerciseId required' }, { status: 400 });
      }
      await appendOffPlanSet({
        date: String(b.date),
        day: b.day ?? null,
        dayTitle: b.dayTitle ?? null,
        exerciseId: String(b.exerciseId),
        exerciseName: b.exerciseName ?? null,
        weight: b.weight ?? null,
        reps: b.reps ?? null,
        clientKey: keyOf(b.clientKey),
        loggedAt: loggedAtOf(b.loggedAt),
      });
      /* NO `setIdx` IN THE ANSWER, 2026-09-27. It was returned so the client could render the index it
       * wrote, and the client never read it: the off-plan list shows names and numbers, not indices. */
      return NextResponse.json({ ok: true });
    }

    if (!b?.date || !b?.exerciseId || b?.setIdx == null) {
      return NextResponse.json({ ok: false, error: 'date, exerciseId, setIdx required' }, { status: 400 });
    }
    await upsertSet({
      date: String(b.date),
      day: b.day ?? null,
      dayTitle: b.dayTitle ?? null,
      exerciseId: String(b.exerciseId),
      exerciseName: b.exerciseName ?? null,
      setIdx: Number(b.setIdx),
      weight: b.weight,
      reps: b.reps,
      done: !!b.done,
      swappedFrom: b.swappedFrom ?? null,
      suggW: b.suggW,
      suggR: b.suggR,
      estimated: b.estimated ?? null,
      ifEmpty: b.ifEmpty === true,
      ifEmptyAt: emptySince(b),
      loggedAt: loggedAtOf(b.loggedAt),
      tappedAt: tappedAtOf(b.loggedAt),
      /* A SET DONE IN ANOTHER LIFT'S REST, on a partner he chose at the rack.
       *
       * It goes through this UPSERT and not through `appendOffPlanSet` above, and the difference is
       * what the two record. That function APPENDS because an off-plan set is a thing he did and has
       * no edit affordance: the only correct operation is adding one more. A fill partner is a
       * different shape. It renders as three numbered set rows exactly like a prescribed exercise,
       * he types into them between sets of the lead lift, and he has to be able to fix a typo. So
       * the index is STRUCTURAL rather than counted, and the write has to be idempotent.
       *
       * The hazard that made appendOffPlanSet necessary (a client deriving an index from state that
       * is never rehydrated, then overwriting a row it had already written) is removed at the source
       * rather than guarded: `computeFillOptions` in src/lib/gym/fill.ts excludes every id the day
       * already prescribes, so a fill set and a prescribed set can never share a key space. */
      fillFor: typeof b.fillFor === 'string' && b.fillFor ? b.fillFor : null,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    /* A refused overwrite is the client's to stop retrying, so it gets its own status. See
       SetConflict in db.ts and the 409 branch of sendNow in use-saves.ts. */
    if (e instanceof SetConflict) return NextResponse.json({ ok: false, error: e.message, held: e.held }, { status: 409 });
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
