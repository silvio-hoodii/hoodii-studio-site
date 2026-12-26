import { getCarriedSession, getEndedDays, getKnownWeights, getReviews, getSessionForHydrate, getTurns, getWorkouts } from '@/lib/gym/db';
import { buildPlan, COUNTS_FROM } from '@/lib/gym/plan.mts';
import { loadCatalogue, loadEquipment, loadProgram } from '@/lib/gym/program';
import { dayAfter, isDay, ROTATION, weekOf, weeks } from '@/lib/gym/rotation.mts';
import type { SavedSet } from '@/lib/gym/types';
import { isAuthed } from '@/lib/auth-server';
import { today } from '@/lib/day';
import GymApp from './GymApp';
import Tabs from './Tabs';

export const dynamic = 'force-dynamic';

const longDate = (iso: string) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

export default async function GymToday() {
  const now = today();
  const [program, catalogue, equipment] = await Promise.all([loadProgram(), loadCatalogue(), loadEquipment()]);
  /* A workout begun before midnight stays on its own date. */
  const [carried, workouts, turnsNow, known, reviewsAll, savedNow, endedNow, mine] = await Promise.all([
    getCarriedSession(now), getWorkouts(ROTATION, program.countFrom), getTurns(equipment.since, now), getKnownWeights(equipment.since),
    getReviews(), getSessionForHydrate(now), getEndedDays(now), isAuthed(),
  ]);
  /* The words about a workout answer his notes: only his own devices show them. The numbers stay the same for all. */
  const reviews = mine ? reviewsAll : reviewsAll.map((r) => ({ ...r, line: '', adjust: r.adjust.map((a) => ({ ...a, why: 'Changed after the last workout.' })) }));
  const back = carried && isDay(carried.day) ? carried.date : null;
  const date = back ?? now;
  const [turns, saved, ended] = back
    ? await Promise.all([getTurns(equipment.since, back), getSessionForHydrate(back), getEndedDays(back)])
    : [turnsNow, savedNow, endedNow];

  const todays = workouts.find((w) => w.date === date && w.sets > 0)?.day;
  const last = workouts.find((w) => w.date < date && w.sets >= COUNTS_FROM)?.day;
  const due = dayAfter(last), dayKey = isDay(todays) ? todays : due;
  /* The line is about his last workout or it is not shown: an old one would read as news. */
  const lastDate = workouts.find((w) => w.date < date && w.sets > 0)?.date;

  const plan = buildPlan({ program, catalogue, equipment, turns, known, reviews, date });
  const w = weekOf(date, program.start, program.end), all = weeks(program.start, program.end);
  const weekText = w === 0 ? `Practice until ${longDate(program.start).replace(/^\w+, /, '')}` : w > all ? 'The 12 weeks are done' : `Week ${w} of ${all}, ${longDate(date)}`;
  const newest = reviews[0];

  return (
    <div className="wrap">
      <Tabs on="today" />
      <GymApp
        key={date}
        days={plan.days} others={plan.others} gear={plan.gear}
        date={date} dateText={longDate(date)} dayKey={dayKey} due={due} weekText={weekText} countsFrom={COUNTS_FROM}
        ended={ended.some((e) => e.day === dayKey)} mine={mine}
        review={newest && newest.date === lastDate && newest.line ? newest.line : null}
        saved={(saved as unknown as Record<string, unknown>[]).filter((r) => isDay(r.day)).map((r): SavedSet => ({
          exerciseId: String(r.exercise_id), name: String(r.exercise_name ?? r.exercise_id), idx: Number(r.set_idx),
          w: r.weight == null ? null : Number(r.weight), r: r.reps == null ? null : Number(r.reps), done: !!r.done,
          swappedFrom: (r.swapped_from as string) ?? null, day: (r.day as string) ?? null, at: r.at ? new Date(r.at as string).getTime() : 0,
        }))}
      />
    </div>
  );
}
