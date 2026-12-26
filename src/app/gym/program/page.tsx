import type { Metadata } from 'next';
import { today } from '@/lib/day';
import { getKnownWeights, getReviews, getSetsOf, getTurns, getWorkouts } from '@/lib/gym/db';
import { bestSet } from '@/lib/gym/next.mts';
import { buildPlan } from '@/lib/gym/plan.mts';
import { loadCatalogue, loadEquipment, loadProgram } from '@/lib/gym/program';
import { isDay, mondays, ROTATION, weekdays, weekOf } from '@/lib/gym/rotation.mts';
import { low, num, setsText } from '@/lib/gym/session.mts';
import type { Lift, PlanLift } from '@/lib/gym/types';
import Tabs from '../Tabs';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'The program',
  description: 'Twelve weeks, three workouts, the same list to the end.',
  alternates: { canonical: '/gym/program' },
  robots: { index: false, follow: false },
};

/* THE PROGRAM, ON ONE PAGE HE CAN READ. His words, 2026-12-24: "ill have to see that program", and before it: "If
 * something it's grounded and tells me, okay, this is the program that you're gonna follow it to the T ... Then I will
 * actually believe it."
 *
 * So this page says why each lift is there and, as plainly, when the only reason is that everybody does it. The names
 * of studies are here for that and nowhere else on the site (docs/agents/gym.md). */
const long = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const short = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const LETTER = { w1: 'S', w2: 'D', w3: 'H' } as const;
const BASIS = { research: 'Tested in studies', 'your log': 'From your own log', 'common practice': 'Common practice, nobody has tested it well' } as const;

const load = (l: Lift) => (l.target.w == null ? '' : `${num(l.target.w)} ${l.unit}`);
const range = (l: PlanLift) => `${l.sets} × ${l.reps[0]} to ${l.reps[1]}${l.seconds ? ' s' : ''}`;

export default async function ProgramPage() {
  const now = today();
  const [program, catalogue, equipment] = await Promise.all([loadProgram(), loadCatalogue(), loadEquipment()]);
  const [turns, known, reviews, workouts, tested] = await Promise.all([
    getTurns(equipment.since, now), getKnownWeights(equipment.since), getReviews(), getWorkouts(ROTATION, program.countFrom), getSetsOf(program.tests, program.start),
  ]);
  const { days } = buildPlan({ program, catalogue, equipment, turns, known, reviews, date: now });
  const all = Object.values(days).flatMap((d) => d.blocks.flatMap((b) => b.lifts));

  const did = new Map(workouts.filter((w) => w.sets > 0 && isDay(w.day)).map((w) => [w.date, w.day as keyof typeof LETTER]));
  const starts = mondays(program.start, program.end);
  const lastWeek = starts[starts.length - 1]!;

  /* His best set in the first week he did it, and in the latest one. */
  const table = program.tests.map((id) => {
    const mine = tested.filter((s) => s.id === id), wk = (s: { date: string }) => weekOf(s.date, program.start, program.end), all12 = [...new Set(mine.map(wk))].sort((a, b) => a - b);
    const best = (week: number | undefined) => { const b = bestSet(mine.filter((s) => wk(s) === week).map((s) => ({ w: s.w, r: s.r }))); return b ? setsText([b]) : '-'; };
    return { id, name: all.find((l) => l.id === id)?.name ?? id, first: best(all12[0]), latest: all12.length > 1 ? best(all12[all12.length - 1]) : '-', done: all12.length };
  });

  return (
    <div className="wrap prog">
      <Tabs on="program" />
      <p className="gym-when">{long(program.start)} to {long(program.end)}</p>
      <h1>The 12 weeks</h1>
      <p className="prog-lede">Your squat and your glutes come first. Chest, back and shoulders are trained every week, with stomach and posture work in between. Three workouts, five mornings a week, the same list until the end.</p>

      <div className="prog-glance">
        {Object.values(days).map((d, n) => (
          <section key={d.key}>
            <h2>{n + 1}. {d.title}</h2>
            <ol>{d.blocks.map((b, i) => <li key={i}>{b.lifts.map((l, k) => (k ? low(l.name) : l.name)).join(' + ')}</li>)}</ol>
          </section>
        ))}
      </div>

      <h2>Why each lift is there</h2>
      {Object.values(days).map((d, n) => (
        <section className="prog-day" key={d.key}>
          <h2>{n + 1}. {d.title}</h2>
          {d.blocks.map((b, i) => (
            <div key={i}>
              <p className="prog-place">{b.place}. Rest {b.rest === 120 ? '2 minutes' : `${b.rest} seconds`} after each {b.lifts.length > 1 ? 'pair' : 'set'}.</p>
              {b.lifts.map((l) => {
                const file = program.days[d.key].blocks[i]!.exercises.find((e) => e.id === l.id)!;
                return (
                  <div className="prog-lift" key={l.id}>
                    <div className="prog-lift-top"><h3>{l.name}</h3><span>{range(l)}{load(l) ? `, ${load(l)}` : ''}</span></div>
                    <p>{l.why}</p>
                    <p className="gym-small">{BASIS[file.basis]}. If it is taken: {low(l.backup.name)}.</p>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}

      <h2>How it works</h2>
      <ul className="prog-list">
        {program.rules.map((r) => <li key={r.title}><b>{r.title}.</b> {r.text}</li>)}
      </ul>

      <h2>The test</h2>
      <p className="prog-lede">Your best set of each main lift in the first week, against your best set in the last one. The last week is Monday to Wednesday, {long(lastWeek)} to {long(weekdays(lastWeek)[2]!).split(' ')[1]}, one of each workout, because Thursday and Friday are Holy Week.</p>
      {table.some((t) => t.done) ? (
        <table className="prog-table">
          <thead><tr><th scope="col">Best set, kilos × reps</th><th scope="col">First week</th><th scope="col">Latest week</th></tr></thead>
          <tbody>{table.map((t) => <tr key={t.id}><td>{t.name}</td><td>{t.first}</td><td>{t.latest}</td></tr>)}</tbody>
        </table>
      ) : (
        <ul className="prog-list">{table.map((t) => <li key={t.id}>{t.name}</li>)}</ul>
      )}

      <h2>The calendar</h2>
      <div className="prog-weeks" role="img" aria-label={`${[...did.keys()].filter((x) => x >= program.start).length} workouts done out of ${starts.length * 5 - 2} mornings`}>
        {starts.map((m, w) => [
          <span key={`w${w}`}>{w + 1}. {short(m)}</span>,
          ...weekdays(m).map((x) => (
            <i key={x} className={`${did.has(x) ? 'did' : ''}${x === now ? ' today' : ''}${m === lastWeek && x < weekdays(m)[3]! ? ' test' : ''}`.trim()}>
              {did.has(x) ? LETTER[did.get(x)!] : m === lastWeek && x >= weekdays(m)[3]! ? '' : Number(x.slice(8))}
            </i>
          )),
        ])}
      </div>
      <p className="gym-small">A morning fills in when you train: S squat, D deadlift, H hip thrust.</p>

      <h2>What the studies say, and what they do not</h2>
      <ul className="prog-list all-external">
        {program.sources.map((s) => (
          <li key={s.url}><b>{s.claim}</b> {s.limit} <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a></li>
        ))}
      </ul>
    </div>
  );
}
