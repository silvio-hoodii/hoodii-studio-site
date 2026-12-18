/* WHICH DAYS OF THE ROTATION HE HAS ALREADY DONE THIS ROUND, since 2026-12-10.
 *
 * His words, 2026-12-10, about the week of 12-03: "I went to the day before and I can see still those
 * marks ... it makes me feel like they have not been completed." Every tab opened the same way, the
 * day's cards with empty boxes and "0/21 sets", so a day he trained on Thursday looked, on Saturday,
 * exactly like a day still owed. The page now says which days are done and folds their cards.
 *
 * THE ROUND is everything since the last time he did `nextDay`: the rotation offers nextDay because
 * every other day came after it. A rolling window, not a week: each done day carries its own date. Walk the sessions newest first, keep the first (newest) session of
 * each rotation day, and stop at a finished `nextDay` or at a day already kept (a lap). A `nextDay`
 * that was CUT SHORT is the newest row and is being repeated, so it is passed over, not a stop. Today's
 * date is left out (that session is live on its own tab), so are the free day and anything older than
 * MAX_AGE_DAYS: after a long break "done" would be true and useless.
 *
 * Pure, no database, so it runs under `node --experimental-strip-types` (round.test.ts). */

export interface RoundRow {
  date: string;
  day: string | null;
  status: string | null;
  setsLogged: number;
  setsPrescribed: number | null;
  extrasLogged: number;
}

export interface DoneDay {
  date: string;
  status: string | null;
  setsLogged: number;
  setsPrescribed: number | null;
  extrasLogged: number;
}

export const MAX_AGE_DAYS = 14;

const dayNum = (d: string) => Math.round(Date.parse(d.slice(0, 10) + 'T00:00:00Z') / 86400000);

export function doneThisRound(
  rowsNewestFirst: RoundRow[],
  rotation: readonly string[],
  nextDay: string,
  today: string,
): Record<string, DoneDay> {
  const out: Record<string, DoneDay> = {};
  for (const r of rowsNewestFirst) {
    const date = r.date.slice(0, 10);
    if (date >= today) continue;
    if (dayNum(today) - dayNum(date) > MAX_AGE_DAYS) break;
    if (!r.day || !rotation.includes(r.day)) continue;
    if (r.day === nextDay) {
      if (r.status === 'cutshort' && Object.keys(out).length === 0) continue;
      break;
    }
    if (out[r.day]) break;
    /* A session opened and nothing logged is not a day done. */
    if (r.setsLogged + r.extrasLogged === 0) continue;
    out[r.day] = {
      date, status: r.status, setsLogged: r.setsLogged,
      setsPrescribed: r.setsPrescribed, extrasLogged: r.extrasLogged,
    };
  }
  return out;
}

/* WHICH SESSION COMES NEXT, since 2026-12-18. His words, the morning after Lower 3: "even though I did
 * lower yesterday to do lower again ... it doesn't take into account the fact that maybe I just go back
 * to back and apply rest days in between." The rotation starts and ends on a lower day and counted on a
 * weekend between them, so Lower 3 on a Thursday offered Lower 1 on the Friday.
 *
 * The session done longest ago comes next. With every day done in order that IS the rotation order. If
 * the last session was yesterday or today, its half of the body (lower or upper) is passed over. Longest
 * ago, not "one step on", because stepping from the Upper 1 he is sent to would skip Lower 1 for good.
 *
 * `daysNewestFirst`: each rotation day once, the most recently done first. `gapDays`: days from the last
 * session to today. */
const half = (day: string) => day.slice(0, 2);

export function pickNextDay<K extends string>(
  daysNewestFirst: readonly string[],
  rotation: readonly K[],
  gapDays: number | null,
): K {
  const last = daysNewestFirst[0];
  const start = last ? rotation.indexOf(last as K) + 1 : 0;
  /* From the day after the last one, so days never done keep the rotation's order. */
  const order = rotation.map((_, i) => rotation[(start + i) % rotation.length]!);
  const age = (d: K) => { const i = daysNewestFirst.indexOf(d); return i === -1 ? Infinity : i; };
  const tooSoon = last !== undefined && gapDays !== null && gapDays <= 1;
  const rested = tooSoon ? order.filter((d) => half(d) !== half(last)) : order;
  const pool = rested.length ? rested : order;
  return pool.reduce((best, d) => (age(d) > age(best) ? d : best));
}