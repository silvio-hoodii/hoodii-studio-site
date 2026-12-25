import type { Metadata } from 'next';
import Link from 'next/link';
import { isAuthed } from '@/lib/auth-server';
import { logDate, shortDate } from '@/lib/format';
import { getNotesForDates } from '@/lib/gym/db';
import { countCombinedLog, getCombinedLog, getSetsForDates } from '@/lib/gym/log';
import { sayName } from '@/lib/gym/plan.mts';
import { loadCatalogue, loadProgram } from '@/lib/gym/program';
import { isDay } from '@/lib/gym/rotation.mts';
import { setsText } from '@/lib/gym/session.mts';
import Tabs from '../Tabs';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Past workouts',
  description: 'Every workout, with its sets and notes.',
  alternates: { canonical: '/gym/log' },
  robots: { index: false, follow: false },
};

/* EVERY WORKOUT, NEWEST FIRST. Tap one for its sets and what he wrote that day. A day the watch saw and the app did not
 * is in the list too: he trained, and nothing was written down. */
const FIRST = 40;

export default async function PastPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const everything = (await searchParams).all !== undefined;
  const [rows, total, program, catalogue] = await Promise.all([getCombinedLog(everything ? 1000 : FIRST), countCombinedLog(), loadProgram(), loadCatalogue()]);
  const dates = rows.filter((r) => r.hasApp).map((r) => r.date);
  /* His notes are his: only a device that is signed in shows them. */
  const [sets, notes] = await Promise.all([getSetsForDates(dates), isAuthed().then((mine) => getNotesForDates(mine ? dates : []))]);

  /* The database keeps one number called reps; only the catalogue knows which lifts are counted in seconds. */
  const seconds = new Set(Object.values(catalogue.movements).flatMap((m) => m.variants).filter((v) => v.timed || v.doseUnit === 'carry').map((v) => v.id));
  /* An older workout keeps its own stored name, cut at its colon or dash. */
  const title = (r: (typeof rows)[number]) => (isDay(r.dayKey) ? program.days[r.dayKey].title : r.dayTitle?.split(/[:\u2014\u2013]/)[0]?.trim() || 'Workout');
  const fmt = new Set(rows.map((r) => r.date.slice(0, 4))).size > 1 ? logDate : shortDate;
  const recalled = Object.values(sets).some((l) => l.some((s) => s.estimated));

  return (
    <div className="wrap">
      <Tabs on="past" />
      <h1>Past workouts</h1>
      <div className="past">
        {rows.map((r) => {
          const mine = sets[r.date] ?? [];
          const min = r.minutes ? `${r.minutes} min` : '';
          if (!mine.length) {
            return <div className="past-row" key={r.date}><span className="tnum">{fmt(r.date)}</span><span>No sets written down</span><span className="past-n">{min}</span></div>;
          }
          const by = new Map<string, typeof mine>();
          for (const s of mine) by.set(s.exerciseId, [...(by.get(s.exerciseId) ?? []), s]);
          return (
            <details key={r.date}>
              <summary><span className="tnum">{fmt(r.date)}</span><b>{title(r)}</b><span className="past-n">{mine.length} sets</span></summary>
              <div className="past-in">
                {[...by.entries()].map(([id, l]) => (
                  <div className="past-lift" key={id}>
                    <span>{sayName(l[0]!.exerciseName ?? id)}</span>
                    <span>{l.some((s) => s.estimated) ? '~ ' : ''}{setsText(l.map((s) => ({ w: s.weight, r: s.reps ?? 0 })), seconds.has(id))}</span>
                  </div>
                ))}
                {(notes[r.date] ?? []).map((n, i) => <p className="past-note" key={i}>{n}</p>)}
                {min && <p className="gym-small">{min}</p>}
              </div>
            </details>
          );
        })}
      </div>
      {recalled && <p className="gym-small">~ filled in from a note.</p>}
      {rows.length < total && <p><Link className="gym-link" href="/gym/log?all" prefetch={false}>Show all {total}</Link></p>}
    </div>
  );
}
