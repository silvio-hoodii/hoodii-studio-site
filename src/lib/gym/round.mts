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
