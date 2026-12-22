'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SaveBlocked from '@/components/SaveBlocked';
import ExerciseDiagram from '@/components/training/ExerciseDiagram';
import StationsTab from './StationsTab';
import HomeTab, { type HomeLast } from './HomeTab';
import { ringIn, stopRing, useWakeLock } from './clock-kit';
import { keep, keptAll, letGo, newerElsewhere, tapped, type PendingWrite } from './outbox';
import { ALL_HOME_MOVES, isHomeId, type HomeMove } from '@/lib/gym/home';
import { logId, logName, type Station, type StationExercise } from '@/lib/gym/stations';
import { shortDate } from '@/lib/format';
import type {
  Program, Day, DayKey, Exercise, Alt, WarmupItem, CooldownItem, FillOptions, FillCandidate,
} from '@/lib/gym/types';
import type { Suggestion, LastSession } from '@/lib/gym/progression';
import type { NextUp } from '@/lib/gym/cycle';
import type { DoneDay } from '@/lib/gym/round.mts';
import {
  DAY_ORDER, FREE_DAY, exType, findExercise, repSuffix,
  parseTargetReps, restSeconds, effectiveExercise, plateMath, warmupRamp, splitName,
} from '@/lib/gym/program-shared';
import type { Gear } from '@/lib/gym/program-shared';
import { NOTE_KINDS, NOTE_KIND_LABELS, type NoteKind } from '@/lib/gym/note-kinds';
import { parseQuickLog, describeSets, sameAgainText, quickPreferFor, searchLifts, type QuickEntry } from '@/lib/gym/quick-log.mts';

/* WHICH BLOCK A FILLED REST BELONGS TO, found by the LEAD LIFT'S ID rather than by a stored index.
 *
 * `fill_for` records the lift he was resting between sets of, which is a fact about what he did. A
 * block index is a position in program.json, and this file has been rewritten 53 times in 24 days:
 * an index stored on Tuesday points at a different block on Thursday. Same reasoning as
 * `swapped_from` holding an id, and as `equivalent-ids.ts` refusing to rewrite ids at write time.
 *
 * Returns null when today's programme no longer holds that lead, which is a real state after a
 * rebuild and not an error: the caller renders the sets it has rather than dropping them. */
function fillKeyForLead(dayKey: DayKey, day: Day, leadId: string): string | null {
  const i = day.blocks.findIndex((b) => b.exercises.some((e) => e.id === leadId));
  return i < 0 ? null : `${dayKey}:${i}`;
}

interface Props {
  program: Program;
  warmups: { lower: WarmupItem[]; upper: WarmupItem[]; posture?: WarmupItem[] };
  cooldowns: Record<string, CooldownItem>;
  extraSuggestions: { id: string; name: string }[];
  nextUp: NextUp;
  /** What could legally ride in each empty rest, keyed `${dayKey}:${blockIndex}`, computed on the
   *  server by src/lib/gym/fill.ts. Only blocks that are one exercise with a rest of 60s or more, and
   *  not a primer, get an entry, so `fillOptions[key]` being undefined is the test for "this block is
   *  not fillable" and no second flag can disagree with it. */
  fillOptions: FillOptions;
  /** The date every write from this page load goes under, decided once on the server (today, or an
   *  open session carried across midnight; see `getCarriedSession` in db.ts). */
  sessionDate: string;
  /** Ids whose implement is a barbell, from the catalogue: where plate math and the ramp apply. */
  barbellIds: string[];
  /** The gym's unit, bar and plates (kg at Smart Fit Pizarro since 2026-11-18), from equipment.json. */
  gear: Gear;
  /** The most recent session with logged work and the heaviest set of each lift in it. Rendered
   *  under the day title. His words, 2026-09-06: "I don't even know what I did last session." */
  lastSession: { date: string; day: string | null; title: string | null; lifts: { id: string; name: string; weight: number | null; reps: number | null; est: boolean }[] } | null;
  /** Every name the quick-log box can read his text as (catalogue variants, aliases, programme slots). */
  quickIndex: QuickEntry[];
  /** Per day key, what he did OFF the card the last time he trained that day. See getLastDayExtras. */
  dayExtras: Record<string, { date: string; lifts: { id: string; name: string; weight: number | null; reps: number | null; sets: number; est: boolean; all: { weight: number | null; reps: number | null }[] }[] }>;
  /** Every lift a card can be swapped to through its "Other lift" search: the programme's, then the catalogue's. */
  anyLifts: Alt[];
  /** Days already trained this round (src/lib/gym/round.mts), keyed by day: a tick on the tab and the
   *  cards folded under one "Done" line, so a day he did does not open looking owed. */
  doneDays: Record<string, DoneDay>;
  /* NO `streak` PROP. It was passed in and read by the line removed on 2026-08-27 below, and a prop
     that arrives and is never read is the exact shape of the `rir` column this repo dropped the same
     day: declared in an interface, sent on every render, used by nothing. Removing it also drops a
     Neon round trip from every load of this page. The hub still counts a streak; /health is where
     days-in-a-row belongs. */
}

/* No `rir`. It was declared here, sent on every POST as null, stored in a column, and never once
 * filled: 396 logged sets, 0 with a value, because no input for it was ever built.
 *
 * Removed rather than given an input. A third box on every set row is real friction on a phone in a
 * gym, and building the capture ahead of any demand for it is what left 1,359 French cards with one
 * review. The gym_set column was dropped on 2026-08-27 and the RIR guide went the same day (see the
 * note above SetRow in src/lib/gym/db.ts); adding either back is a migration, a form field and a
 * payload key. */
interface SetEntry {
  weight: string;
  reps: string;
  done: boolean;
}

/** One set in the extras list, whichever tab added it. `key` is the tap that made it (gym_set.client_key),
 *  absent on rows from before 2026-12-21 and on a filled rest. */
interface ExtraEntry {
  id: string; name: string; weight: string; reps: string;
  fillFor?: string | null;
  key?: string | null;
}

async function postJson(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/* HOW LONG A SEND MAY TAKE, since 2026-12-21. There was no limit: on a dead connection the request hung for
 * minutes with the set drawn as logged and nothing said. Stopping one is safe: it is kept on the device
 * (outbox.ts) and every write can be sent again without a second row. */
const SEND_MS = 15_000;
/* These fail for every write, not for one: the rest of a flush waits instead of failing one by one. */
const NO_WAY_THROUGH = ['offline', 'slow', 'locked'];

/* What the server holds for one set, as a comparable string. Numbers, not the typed text, so "42"
 * and "42.0" are the same set. */
const sigOf = (weight: unknown, reps: unknown, done: unknown): string => {
  const n = (v: unknown) => (v === '' || v == null ? '' : String(Number(v)));
  return `${n(weight)}|${n(reps)}|${done ? 1 : 0}`;
};
const EMPTY_SIG = sigOf('', '', false);
const entryFromSig = (sig: string): SetEntry => {
  const [weight = '', reps = '', done = '0'] = sig.split('|');
  return { weight, reps, done: done === '1' };
};
/** A set counts as done if he ticked it or typed reps into it. The SAME rule as PERFORMED in
 *  src/lib/gym/db.ts, which is what the history and the session log count, so the page's
 *  "12/15 sets" and the log's row for the same session cannot disagree. */
const performed = (s: SetEntry | undefined): boolean =>
  !!s && (s.done || (s.reps !== '' && Number(s.reps) > 0));

/* The top set of a session, which is the one number worth putting on a line.
 *
 * ONE UNIT PER LINE, decided across the sessions and not per session, since 2026-09-27. Deciding it
 * per session let one line join a 45 lb point to a 12-rep point whenever a lift had some sessions
 * with a weight and some without. Weighted if ANY session carries a weight; the sessions in the
 * other unit are dropped from the line rather than plotted on the wrong scale. Reps alone only when
 * no session has a weight: a bodyweight or timed exercise progresses by count and would otherwise
 * draw a flat line at zero. */
const hasWeight = (sets: { weight: number | null }[]) => sets.some((s) => s.weight != null && s.weight > 0);

function topSet(sets: { weight: number | null; reps: number | null }[], weighted: boolean, byMax = false): number | null {
  let best: number | null = null;
  for (const s of sets) {
    const v = weighted
      ? (s.weight != null && s.weight > 0 ? (byMax ? estMax(s.weight, s.reps) : s.weight) : null)
      : s.reps;
    if (v == null) continue;
    if (best == null || v > best) best = v;
  }
  return best;
}

/* THE LINE IS THE ESTIMATED MAX, NOT THE HEAVIEST WEIGHT, since 2026-10-10. His words: "if I do
 * that number three times versus ... another number, maybe lower number of weight, I don't know,
 * eight times, that might not necessarily mean a decrease." The top weight called 165 x 8 a drop
 * from 185 x 3, on the day the squat moved to eight to twelve on purpose. Epley (w x (1 + reps/30)),
 * the formula progression.ts, validate.mjs and check-ladder.mjs already use, so the line and the
 * engine weigh a set the same way. Rounded to whole pounds: the decimals are not real precision.
 * An ASSISTED lift keeps its raw number, because its weight is counterweight and less is harder. */
const estMax = (w: number, reps: number | null): number => Math.round(w * (1 + (reps ?? 0) / 30));

/* Eight sessions, one line, no text inside the drawing.
 *
 * Deliberately no axis, no labels and no numbers in the SVG. The range is stated in HTML beside it,
 * because text inside a viewBox scales with the box and /health spent this week rendering its axis
 * labels at 6.1px on a phone for exactly that reason. Fixed pixel size for the same reason: this
 * one cannot be stretched.
 *
 * It only appears from three sessions on. Two points is a line between two points, not a trend, and
 * a chart on an exercise he has done once is decoration on a screen he already found cluttered. */
function Trend({ recent, countUnit, assisted, timed, unit: weightUnit }: { recent: LastSession[]; countUnit: string; assisted?: boolean; timed?: boolean; unit: string }) {
  const weighted = recent.some((s) => hasWeight(s.sets));
  /* No estimated max for a timed carry (2026-12-20 audit): reps x weight math on seconds read "est. max 68 to 47". */
  const byMax = weighted && !assisted && !timed;
  const unit = weighted ? weightUnit : countUnit;
  const pre = byMax ? 'est. max ' : '';
  const points = [...recent]
    .reverse()
    .filter((s) => !weighted || hasWeight(s.sets))
    .map((s) => topSet(s.sets, weighted, byMax))
    .filter((v): v is number => v != null);
  if (points.length < 3) return null;

  const W = 92;
  const H = 20;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * (W - 4) + 2;
  const y = (v: number) => H - 3 - ((v - min) / span) * (H - 6);
  const d = points.map((v, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const lastX = x(points.length - 1);
  const lastY = y(points[points.length - 1] as number);
  const first = points[0] as number;
  const latest = points[points.length - 1] as number;

  return (
    <span className="trend">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`last ${points.length} sessions, ${first} to ${latest} ${unit}`}
      >
        <path d={d} />
        <circle cx={lastX} cy={lastY} r={2.5} />
      </svg>
      {/* "flat at 10" over a line with a visible hump in it is the drawing and the caption
          disagreeing. Only the genuinely unchanging series gets called held; a series that ended
          where it started but moved in between says so and lets the line show the shape. */}
      {/* "over the last 8", not "over 8". The window is HARD-CAPPED at 8 in
          src/app/gym/api/plan/route.ts (`getExerciseHistories(..., date, 8)`) and the caption said
          "over 8" as if that were every session on record. On a lift he has done thirty times it
          read as a complete history of it. Finding 42 of the 2026-08-27 audit, and the same class as
          the notes list's silent 20-row cap: a cap that does not say it is a cap. */}
      <span className="trend-n tnum">
        {points.every((v) => v === points[0])
          ? `${pre}held at ${latest} ${unit}`
          : `${pre}${first} to ${latest} ${unit}`} over the last {points.length}
      </span>
    </span>
  );
}

/* Where a swap chosen but not yet lifted is kept.
 *
 * The DB is the record of what he DID: a set logged under an alternative carries `swapped_from`, so
 * the swap is recoverable from the log the moment one set lands. This holds the other half, the
 * minute between picking an alternative and finishing the first set of it, which no server knows
 * about. Per date, so yesterday's substitutions do not follow him into today. */
const swapKey = (date: string) => `gym:swaps:${date}`;
/** Cards he skipped on this date, as "<day>:<slot id>". This device only: a skip writes nothing, and the
 *  Sunday review reads a skipped lift as what it is, a lift with no sets. */
const skipKey = (date: string) => `gym:skips:${date}`;
/** Where a running rest timer's end time is kept, so a discarded tab comes back with it. */
const TIMER_KEY = 'gym:timer';

export default function GymClient({ program, warmups, cooldowns, extraSuggestions, nextUp, fillOptions, lastSession, sessionDate, barbellIds, gear, quickIndex, dayExtras, anyLifts, doneDays }: Props) {
  const U = gear.unit;
  /* `todayDay` first. `nextDay` is what to train NEXT, and once today's first set lands the cycle
   * has already advanced past today, so opening on it showed a different workout with every box
   * empty. See the comment on NextUp.todayDay. */
  const [activeDay, setActiveDay] = useState<DayKey>(nextUp.todayDay ?? nextUp.nextDay);
  /* FIXED FOR THE LIFE OF THE PAGE, since 2026-09-27. It was `today()` on every render, so a session
   * that crossed midnight Calgary wrote its first sets under one date and the rest under the next,
   * and a reload at 00:30 opened an empty day. The server decides the date once per load (today, or
   * yesterday's session if it is still open and was written to in the last three hours; see
   * `getCarriedSession` in db.ts) and every write of this session carries it. Calgary, from
   * lib/day.ts, not the phone's timezone. */
  const [date] = useState(sessionDate);
  /* WHETHER THE BOXES SHOW WHAT THE SERVER HOLDS YET, since 2026-09-27. Before the session read
     returns every box is empty, and an empty box tapped and left used to post nulls over a set
     already logged. So the set inputs are disabled while this is 'loading', and a failed read is
     said on screen instead of being swallowed. */
  const [sessionRead, setSessionRead] = useState<'loading' | 'ready' | 'failed'>('loading');
  /* The same, for an answer that comes back long after the render that sent it. */
  const sessionReadRef = useRef(sessionRead);
  useEffect(() => { sessionReadRef.current = sessionRead; }, [sessionRead]);
  const [readNonce, setReadNonce] = useState(0);
  /* THE PLAN READ FAILED, per kind of tab, since 2026-12-21. It was swallowed in all three places: every card
     came up with no weight and nothing said why. Said under the tabs, with a button that reads again. */
  const [planErr, setPlanErr] = useState<Record<string, boolean>>({});
  const [planNonce, setPlanNonce] = useState(0);
  const planRead = useCallback((which: 'day' | 'free' | 'home', failed: boolean) => {
    setPlanErr((p) => (!!p[which] === failed ? p : { ...p, [which]: failed }));
  }, []);
  /* THE FREE DAY, since 2026-10-10. His words: "if I only have 30 minutes ... I'm gonna do like some
   * rows ... pull downs", and "there's no way for me to register that anywhere ... why do I even
   * bother opening the app?" He picks any exercise, it comes up with his last numbers, and every set
   * is written under FREE_DAY. His worry the same night was that this would pull him off the
   * programme for good; the answer is structural, not a nag: nothing logged here moves the rotation
   * (see getRotationState in db.ts), so the programmed session he skipped is still the one offered
   * next, and this tab says which. `activeDay` is left alone underneath so the rest of the page keeps
   * a real programme day to read. */
  const [free, setFree] = useState(nextUp.todayFree);
  /* THE STATIONS TAB, since 2026-11-02: a timed circuit for when there is no gym. Sets go under
   * FREE_DAY, so it moves the rotation exactly as much as the Free tab does: not at all. Which tab he
   * was on is remembered for the day, because a phone that drops the tab mid-circuit otherwise reopens
   * on Free, with the clock still running behind it. */
  /* HOME joined it on 2026-12-20 (src/lib/gym/home.ts): the same kind of tab, so one state holds which of
   * the two is open and they can never both be. `aside` is "not on a gym day": every gym-day block on
   * this page is gated on it, so a fourth tab of this kind is one word here and not eight conditions. */
  const [side, setSide] = useState<'stations' | 'home' | null>(null);
  const stations = side === 'stations';
  const home = side === 'home';
  const aside = free || side !== null;
  const openSide = (next: 'stations' | 'home' | null) => {
    setSide(next);
    try {
      if (next) localStorage.setItem('gym:side:open', `${date}:${next}`);
      else localStorage.removeItem('gym:side:open');
    } catch { /* a private window */ }
  };
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem('gym:side:open'); } catch { /* a private window */ }
    const [d, which] = (saved ?? '').split(':');
    if (d === date && (which === 'stations' || which === 'home')) queueMicrotask(() => setSide(which));
  }, [date]);
  /* Done days he opened anyway this page load ("Open the cards"). */
  const [unfolded, setUnfolded] = useState<Set<string>>(() => new Set());
  const selectDay = (k: DayKey) => {
    setFree(false);
    openSide(null);
    if (k === activeDay) return;
    setSessionRead('loading');
    setActiveDay(k);
  };
  const barbell = useMemo(() => new Set(barbellIds), [barbellIds]);
  /* EXTRA SETS, since 2026-09-04, on his note #48: "Add set option to each?" A card prescribes a
     count and he sometimes does one more; until now the only place for that fourth set was the
     off-plan box, which files it as a different exercise. This adds a row to THIS exercise, logged
     under the same id at the next set index, so the ladder and the history see it as what it was.
     Per exercise, per page load: a set he logged survives a reload because the hydrate below renders
     as many rows as the log holds. */
  const [extraSets, setExtraSets] = useState<Record<string, number>>({});
  /* WHAT HE PUT IN EACH EMPTY REST TODAY, keyed `${dayKey}:${blockIndex}`, since 2026-09-05.
   *
   * The complaint this answers is the most-repeated one in the whole log: six notes over twelve days
   * asking why a main lift sits alone on a three-minute rest, ending in #54, "Why no superset
   * again?", written after he had supersetted three blocks himself that evening. Every previous
   * answer was an agent choosing a partner and writing it into program.json, which is what produced
   * #52: "we regressed to having a hanging knee raises with a lat pill down wtf os this".
   *
   * SO HE PICKS, AND THE APP RECORDS IT. Sets land in gym_set with `fill_for` naming the lead lift,
   * which is what turns his improvisation from four sentences in a note box into rows anything can
   * read. The choice itself rehydrates from those rows below, so nothing is held only in this state.
   *
   * The list he picks from is `fillOptions`, computed on the server against the SAME legality rules
   * validate.mjs enforces. Nothing offered here can be refused by the gate. */
  const [fills, setFills] = useState<Record<string, FillCandidate>>({});
  /* Which block's chooser is open. One at a time: this is a list of 20 to 40 options and two of them
     unrolled at once is the wall of text he has objected to three times. */
  const [fillOpen, setFillOpen] = useState<string | null>(null);
  /* THE TIME BUDGET IS GONE, 2026-08-22, and he designed the replacement.
   *
   * It made him predict his own session before starting it, which he said he gets wrong in both
   * directions: "even if I pick 45, maybe I didn't have 45 minutes, I thought I hadn't and I didn't
   * really so I want to switch to 25." Then he noticed what the cap actually does: "what you do
   * between the full and the 25 is just you're taking out everything that comes after the main
   * lift. Why don't you just have one and I'll check everything that I will do?"
   *
   * He is right, and the ordering already encodes it. The day is one list in priority order, every
   * block always visible, and he ticks what he did. A short session is now a fact recorded after
   * the fact instead of a prediction made before it, which is also the only version that can be
   * true. budgetKeep and the chips are deleted rather than hidden. */
  const [swaps, setSwaps] = useState<Record<string, Alt>>({});
  const [skipped, setSkipped] = useState<string[]>([]);
  /* Slots whose swap HE changed on this page (a chip, Back, show), with when. A tap beats the log on a
     later hydrate until a set is logged in that slot after the tap (another device moved on); a swap
     the log itself set earlier always yields to a newer log. Before this, every swap in state beat the
     log, so a tab switch kept the card on a lift he had left. */
  const tappedRef = useRef<Map<string, number>>(new Map());
  const [sets, setSets] = useState<Record<string, SetEntry[]>>({});
  const [plan, setPlan] = useState<Record<string, { last: LastSession | null; suggestion: Suggestion; recent: LastSession[]; assisted?: boolean }>>({});
  /* `openAlts` IS GONE, 2026-09-06: the alternatives render as a visible row of names, so there is no
     picker to open or close. */

  /* OFF-PLAN CAPTURE. Added 2026-08-27, and it is the most load-bearing thing on this page.
   *
   * His words, walking out the door: "I'm going to go there right now, I'm going to do whatever,
   * like lower A. Because there are no knee raises here, I'm going to do them and you're not going
   * to see it. Then you're going to conclude, oh you did this and that, but because you didn't do
   * this, you didn't train completely."
   *
   * He is describing a measurement error, not a feature request. Ten sessions read 7% to 71%
   * complete, and every analysis built on those numbers, including the one that cut this programme
   * from 148 sets to 110 today, treated the shortfall as work he skipped. Some of it was work he
   * SUBSTITUTED and had nowhere to record. The app could only ever see its own plan, so the plan
   * was the only thing it could measure against, and reality had no way in.
   *
   * OFF-PLAN IS STORED since 2026-08-28: `gym_set.off_plan`, written by the server on every append
   * through this box (and on every fill set). This comment said it was derived and had no column;
   * it has one, and the store's overwrite guard reads it. */
  const [extraName, setExtraName] = useState('');
  const [extraWeight, setExtraWeight] = useState('');
  const [extraReps, setExtraReps] = useState('');
  const [otherDayIds, setOtherDayIds] = useState<Set<string>>(new Set());
  /* The tab each lift was typed under in this page load: a set typed on another tab and not yet on the
     server carries no day in any row, so the catch-all below would list it here. */
  const [typedDay, setTypedDay] = useState<Record<string, string>>({});
  /* Names of the lifts in today's rows, for the catch-all line below the quick log. */
  const [rowNames, setRowNames] = useState<Record<string, string>>({});
  const [extraLog, setExtraLog] = useState<ExtraEntry[]>([]);
  /* WHAT THIS PAGE ADDED AND TOOK OUT, by key, since 2026-12-21. A session read replaces the list with the
     server's, and a set still on its way (or waiting for signal) is not in that answer. `landed` is when the
     server confirmed it: a read asked after that is the whole truth, so a set taken out on another device goes. */
  const addedRef = useRef(new Map<string, { entry: ExtraEntry; landed: number | null }>());
  /* The same for a finished day a new set opened again: day to when that set landed, Infinity while it waits. */
  const reopenedRef = useRef(new Map<string, number>());
  const takenRef = useRef(new Set<string>());
  /* The free day's cards: picked and not yet logged (cards with a set come back from `extraLog`),
     what is typed in each card's one entry row, and his last session of each for the ghost. */
  const [freeAdded, setFreeAdded] = useState<{ id: string; name: string }[]>([]);
  const [freePick, setFreePick] = useState('');
  /* The lift tapped in the Free search, so its catalogue id is kept (the same contract as `extraPick`). */
  const [freePickHit, setFreePickHit] = useState<{ id: string; name: string } | null>(null);
  /* A free set's "edit" asks once, like the extras list: `${cardId}:${index in that card}`. */
  const [freeRmArmed, setFreeRmArmed] = useState<string | null>(null);
  const [freeIn, setFreeIn] = useState<Record<string, { weight: string; reps: string }>>({});
  const [freeLast, setFreeLast] = useState<Record<string, LastSession | null>>({});
  const [timer, setTimer] = useState<{ label: string; targetEnd: number } | null>(null);
  /* WHICH DAYS OF THIS DATE ARE FINISHED, not one flag for the page, since 2026-12-04. The flag was
     never reset, so after finishing one day, the other tab of the same date showed "Session saved"
     over sets nobody had finished, and its Finish could not be pressed. */
  const [finishedDays, setFinishedDays] = useState<string[]>([]);
  const markFinished = (d: string) => setFinishedDays((cur) => (cur.includes(d) ? cur : [...cur, d]));
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* Everything owed to the server: each write from the tap until its answer (outbox.ts keeps the same on the
   * device). A ref because autosave fires from an onBlur and must not depend on having re-rendered since the
   * last one. `failedRef` is the part whose last try failed: what the banner counts and a retry sends. */
  const pendingRef = useRef<Map<string, PendingWrite>>(new Map());
  const failedRef = useRef<Set<string>>(new Set());
  /* The quick log's tie-break for the tab on screen, for the 409 put-back in `sendNow` (which is
     memoised and must not read a stale tab). Kept current by an effect next to `quickPrefer`. */
  const quickPreferRef = useRef<(id: string) => number>(() => 0);
  /* ONE WRITE IN FLIGHT PER KEY, since 2026-09-27. Two quick saves of one set went out together and
     could land out of order, so the older value won. `inflightRef` holds the chain for a key and
     `latestRef` the newest body waiting on it: a write that arrives while another is out waits, then
     sends whatever is newest, and a write whose body was already sent by an earlier link sends
     nothing. */
  const inflightRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const latestRef = useRef<Map<string, PendingWrite>>(new Map());
  /* What the server has confirmed for each set, and what was last asked of it. A blur posts only
     when the box differs from the newer of the two, so an empty box tapped and left posts nothing. */
  const confirmedRef = useRef<Map<string, string>>(new Map());
  const requestedRef = useRef<Map<string, string>>(new Map());
  /* Refused with a set already there, and not read or saved since: see `ifEmpty` in autosave. */
  const refusedRef = useRef<Set<string>>(new Set());
  /* When each card set landed: a session read asked before that does not know it. */
  const landedAtRef = useRef<Map<string, number>>(new Map());
  /* Why the last write failed, so the line under the finish button can say the true thing. */
  const lastFailRef = useRef<string | null>(null);
  const [queueKept, setQueueKept] = useState(true);
  /* Only the SETS, not the finish. The banner counts what it can name, and the first version passed
   * the whole queue size next to the word "set": pressing Finish on a locked device with nothing
   * typed produced "1 set waiting to be saved" over a queue holding one finish and no sets. A
   * component built to stop the UI asserting unconfirmed things must not assert one itself. */
  const [pendingSets, setPendingSets] = useState(0);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  /* A SET THAT WAS REFUSED, AND WHERE ITS NUMBERS WENT. Apart from `saveErr` (something is waiting) since
     2026-12-21: they were one, so the next set that landed took the refusal off the screen and nothing said that
     one was not saved. Only his tap on the notice takes it down. */
  const [refusal, setRefusal] = useState<string | null>(null);
  /* Per day (2026-12-04): a refusal on one day's Finish showed under every tab's Finish. */
  const [finishBlocked, setFinishBlocked] = useState<{ day: string; reason: string } | null>(null);
  const [note, setNote] = useState('');
  const [notesSaved, setNotesSaved] = useState(0);
  /* Every note is its own queue key. A set upserts on (date, exercise, index) so re-typing corrects
   * it; two notes on one evening are two separate things he said and neither replaces the other.
   * The key carries the time as well as the counter, because the counter restarts on a reload while
   * a queued note from before the reload is replayed under its old key. */
  const noteSeq = useRef(0);
  const noteKey = () => `note:${date}:${Date.now()}:${noteSeq.current++}`;
  /* ONE DRAFT, ONE KEY, since 2026-12-21. A note that did not land stays in its box AND in the queue, so a
     second Save (or Finish, which saves it too) put it in twice. The same words, or those words with more
     after them, go out under the draft's first key and the server keeps one row. Anything else is another
     note. '' is the box at the end; a card's box goes by its slot. */
  const drafts = useRef<Partial<Record<string, { key: string; sent: string; landed: boolean }>>>({});
  function draftKey(box: string, body: string): string {
    const d = drafts.current[box];
    /* The same words again AFTER they landed were typed again: the box empties when a note lands. */
    if (d && body.startsWith(d.sent) && !(d.landed && body === d.sent)) { d.sent = body; return d.key; }
    const key = noteKey();
    drafts.current[box] = { key, sent: body, landed: false };
    return key;
  }

  /* ---- the per-exercise capture, added 2026-08-31 ------------------------------------------------
   *
   * WHAT IT IS FOR. Eleven of his 37 notes record work, or the deliberate absence of work, that
   * gym_set cannot express: "I ended up doing knee raises with rdl" (#10), "Db tri overhead is cable
   * overhead tri today" (#16), "Did farmer carry x2 x 120 s" (#36), "Didn't do ever head extension
   * because at i said before taht pairing doesn't make sense" (#37). All of it arrived as prose in
   * the box at the bottom of the page, so nothing that counts a set can see any of it, and an
   * exercise with no row is "he chose not to" and "nobody wrote it down" wearing the same face.
   *
   * THE SHAPE IS THE KITCHEN'S, transplanted rather than invented: one collapsed button per step,
   * three kinds, a textarea, and the step index rides along automatically. See the StepNote
   * component in src/app/kitchen/[id]/CookClient.tsx, which has carried this on cook_log since it
   * shipped. The reason it can exist here at all, against gym_note's own founding comment ("nine
   * empty boxes on screen while he is trying to lift"), is that the collapsed state is one button
   * and there is no box until it is pressed.
   *
   * ONE OPEN AT A TIME, so the page cannot grow by ten textareas. A string, not a Set.
   *
   * `exNoteSent` IS PER EXERCISE AND NOT A BOOLEAN, because two exercises can each take a note in
   * one session and the confirmation belongs on the card it was written from. This is the same
   * mistake `notesSaved` avoids by counting rather than flagging.
   *
   * KIND IS PRESELECTED TO NULL AND SAVE IS NOT BLOCKED ON IT. The kitchen requires a kind; this
   * does not, because the ruling in src/app/gym/api/note/route.ts is that the moment the app asks
   * him to categorise, it stops being the thing he asked for. A note with no kind is still a note
   * with an exercise attached to it, which is the harder half of the join. */
  const [exNoteOpen, setExNoteOpen] = useState<string | null>(null);
  /* The card whose "Other lift" search is open, and what is typed in it. One at a time, like the note. */
  const [otherOpen, setOtherOpen] = useState<string | null>(null);
  const [otherQuery, setOtherQuery] = useState('');
  /* THE EXTRA BOX SEARCHES AS HE TYPES (2026-12-18, his #108: "Picker fpr did something else is so bad
     how do i find something I don't need a lost I need to search fast"). It was a <datalist>, which a
     phone shows as a native list. `extraPick` is the lift he tapped, so its id is the catalogue's even
     when the shown name differs from the datalist's. The rest fill gets the same search (`fillQuery`). */
  const [extraPick, setExtraPick] = useState<{ id: string; name: string } | null>(null);
  const [fillQuery, setFillQuery] = useState('');
  /* An extra set's "remove" asks once: the index in the list armed by the first tap. */
  const [rmArmed, setRmArmed] = useState<number | null>(null);
  /* He typed in the extra box since the last add (2026-12-21): taking a set out then leaves the box alone.
     What an add leaves behind (the name and weight, ready for the next set) is not typing. */
  const [extraTouched, setExtraTouched] = useState(false);
  /* "Set 4 on its card." after an extra-box add that went to a card (see logExtra). */
  const [extraWent, setExtraWent] = useState<string | null>(null);
  /* Finish pressed with sets still to do: the page asks once (see the Finish button). The DAY it was pressed
     on, since 2026-12-21: one flag for the page asked under the next tab too. */
  const [confirmFinish, setConfirmFinish] = useState<string | null>(null);
  const [exNoteKind, setExNoteKind] = useState<NoteKind | null>(null);
  const [exNoteBody, setExNoteBody] = useState('');
  const [exNoteSent, setExNoteSent] = useState<Record<string, number>>({});
  /* WHICH DAY AND WHICH ENDING, since 2026-12-04 (adversary). It was a bare flag and the banner's
     retry called flushAndFinish() with the default, so a blocked "Ran out of time" went out as a plain
     finish (the rotation moved on), and a retry after switching tabs finished the tab on screen. */
  const finishWantedRef = useRef<{ day: string; status: 'finished' | 'cutshort' } | null>(null);
  /* Which ending he chose, so a finish that lands LATER through the banner's unlock is still the
   * ending he picked rather than a plain finish. Same reasoning as finishWantedRef above. */
  const endingRef = useRef<Record<string, 'finished' | 'cutshort'>>({});
  const finishLandedRef = useRef<Set<string>>(new Set());
  const finishingRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  /* `extra:` too, since 2026-12-21: the Free, Home and Stations sets and the extras queue under it, and the
     banner said "not saved" with no count over them. */
  const countSets = () => [...failedRef.current].filter((k) => k.startsWith('set:') || k.startsWith('extra:')).length;
  /* EVERY ADDED SET HAS ITS OWN KEY, since 2026-12-21. It was the lift and the millisecond, and two lines of
     one lift in one quick log share both: with no signal, line two replaced line one in the queue and those
     sets were lost. The counter makes that impossible; the time keeps it unique across a reload, and the tail
     across two devices, because the server keeps one row per key. */
  const appendSeq = useRef(0);
  const appendKey = (id: string) => `extra:${date}:${id}:${Date.now()}:${appendSeq.current++}:${Math.random().toString(36).slice(2, 8)}`;

  /* OWED, on the page and on the device, before anything is sent. `queueKept` records whether the device took
     it, because the banner's sentence depends on it. */
  const owe = useCallback((p: PendingWrite) => {
    pendingRef.current.set(p.key, p);
    setQueueKept(keep(p));
  }, []);
  /* No longer owed. With the write that was answered, only if that is still the newest: a number typed while the
     older one was on its way stays owed. Nothing left waiting: the notice goes. */
  const settle = useCallback((key: string, answered?: PendingWrite) => {
    const cur = pendingRef.current.get(key);
    if (answered && cur && cur.body !== answered.body) return;
    pendingRef.current.delete(key);
    failedRef.current.delete(key);
    letGo(key, answered);
    setPendingSets(countSets());
    if (failedRef.current.size === 0) setSaveErr(null);
  }, []);

  /* Puts a saved value in a card's box. Only for this page's own date. */
  const showSet = useCallback((key: string, sig: string) => {
    const [, d, effId, idxStr] = key.split(':');
    if (d !== date || !effId || idxStr == null) return;
    const idx = Number(idxStr);
    setSets((prev) => {
      const arr = prev[effId] ? [...prev[effId]!] : [];
      arr[idx] = entryFromSig(sig);
      return { ...prev, [effId]: arr };
    });
  }, [date]);
  /* A set the server refused (409) goes back to what the server last confirmed for it, so the box
     never shows a number that is not saved. */
  const revertSet = useCallback((key: string) => {
    requestedRef.current.delete(key);
    showSet(key, confirmedRef.current.get(key) ?? EMPTY_SIG);
  }, [showSet]);
  /* A note that landed, whichever send carried it: `noteLanded` below, kept current by an effect. */
  const noteLandedRef = useRef<(key: string, sent: string) => void>(() => {});
  /* A refused set whose numbers have no box to go back to is written down as a note, through the same `write`. */
  const noteDownRef = useRef<(p: PendingWrite, held: { weight: number | null; reps: number | null } | null) => void>(() => {});

  /* A SET DONE AFTER A FINISH OPENS THE DAY AGAIN (adversary, 2026-12-21). The server already reads it so (its
     ending is older than its last set); the page kept "Session saved" and had no Finish left to press. A
     corrected number on a set already in does not: that day is still over. */
  const reopenDay = useCallback((key: string, body: unknown, at: number) => {
    if (!/^(set|extra):/.test(key)) return;
    const b = body as { date?: unknown; day?: unknown; done?: unknown; reps?: unknown; offPlan?: unknown };
    if (b.date !== date || typeof b.day !== 'string' || !(b.done || b.offPlan || Number(b.reps) > 0)) return;
    if (key.startsWith('set:') && performed(entryFromSig(confirmedRef.current.get(key) ?? EMPTY_SIG))) return;
    const d = b.day;
    reopenedRef.current.set(d, at);
    finishLandedRef.current.delete(d);
    delete endingRef.current[d];
    setFinishedDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : cur));
  }, [date]);

  /* One POST, and what its answer means for the queue. Called only through `write` below. */
  const sendNow = useCallback(async (p: PendingWrite): Promise<boolean> => {
    const { key, url, body } = p;
    /* It is owed already, and maybe with newer numbers by now, so nothing is put back here. Not owed any more:
       he took it out while it was on its way. */
    const failed = (reason: string) => {
      if (!pendingRef.current.has(key)) return false;
      failedRef.current.add(key);
      lastFailRef.current = reason;
      setPendingSets(countSets());
      setSaveErr(reason);
      return false;
    };
    /* Refused, but he has changed it since: the newer one is right behind and gets its own answer. */
    const superseded = () => (pendingRef.current.get(key)?.body ?? body) !== body;
    try {
      const r = await fetch(url, {
        method: 'POST',
        /* Checked: on a browser without it every save would throw here and read as "no connection". */
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(SEND_MS) : undefined,
        headers: { 'Content-Type': 'application/json' },
        /* An added set and a note say which tap they are, so the server keeps one row however often it is
           sent. Here and not in the callers: a write queued by an older version of the page has a key too. */
        body: JSON.stringify(/^(extra|note):/.test(key) ? { ...(body as object), clientKey: key } : body),
      });
      /* 409 IS NOT RETRIED. For a set, the server refused to overwrite a row of the other kind (a
         fill, an off-plan set, or a prescribed set), and retrying it forever with the banner up is a
         queue that can never drain. It is dropped, the box goes back to the server's value, and the
         banner says what happened. For a finish, it means no session is logged under that date and
         day: nothing to retry, and the line under the button says so. Every other failure keeps the
         old behaviour: queue and retry. */
      if (r.status === 409) {
        if (superseded()) { lastFailRef.current = 'conflict'; return false; }
        settle(key, p);
        if (key.startsWith('finish:')) {
          lastFailRef.current = 'nothing';
          const d409 = String((body as { day?: unknown }).day ?? '');
          if (finishWantedRef.current?.day === d409) finishWantedRef.current = null;
          return false;
        }
        lastFailRef.current = 'conflict';
        if (key.startsWith('set:')) {
          /* THE BOX SHOWS WHAT THE SERVER HOLDS, AND HIS NUMBERS COME BACK TO THE QUICK LOG (2026-12-04,
             adversary #9 of 12-03). The revert used to fall back to an empty box when this device had
             never seen the row (another device filled it), so a logged set looked missing, and the
             numbers in a queued write refused on replay were dropped with nothing on screen holding
             them. Now the 409 carries the row, and the refused set goes into the quick log box, where a
             tap on Log adds it as the next set on that card. One place does this for every refused
             quick-log set, a replayed queued one included. Any card set, quick-log or typed into a card box
             (the revert puts the server's row in the box, so the typed number would exist nowhere), but
             not a fill set (it would come back as a card set) and only for this page's date. */
          const held = (await r.json().catch(() => null) as { held?: { weight: number | null; reps: number | null; done?: boolean } | null } | null)?.held ?? null;
          /* REFUSED TWICE, the box already held the saved set and he typed over half of it: the mix is nobody's
             set, so it is not handed back as one. The notice says it was not kept. */
          const mixed = refusedRef.current.has(key) && sessionReadRef.current !== 'ready';
          refusedRef.current.add(key);
          if (held) confirmedRef.current.set(key, sigOf(held.weight, held.reps, held.done ?? (held.weight != null || held.reps != null)));
          revertSet(key);
          const b = body as { date?: string; exerciseId?: string; exerciseName?: string; weight?: number | null; reps?: number | null; done?: boolean; fillFor?: string | null };
          const did = !!b.done || (b.reps ?? 0) > 0;
          const numbers = !!held && (b.weight ?? null) === held.weight && (b.reps ?? null) === held.reps;
          /* NOTHING TO SAY ONLY WHEN ALL OF IT IS SAVED: the very same set, or a weight typed on the way to it. Reps
             alone that match the saved ones may be another set he did (adversary, third round). */
          if (held && (did ? numbers && (held.done === undefined || held.done === !!b.done) : b.weight != null && b.weight === held.weight)) return true;
          let went = b.date === date ? 'conflict' : null;
          /* Only while the quick log can add it: with the sets not loaded its button is off, and a reload empties
             the box, so then the numbers are written down like the ones with no box. */
          if (!mixed && did && !numbers && !b.fillFor && b.date === date && sessionReadRef.current === 'ready') {
            /* Only a line that READS BACK as this lift and this set (`sameAgainText` checks the round
               trip). No raw fallback: "Curl and Press 20x8" would log 20x8 under Press. With no such line
               the notice does not claim the numbers are in the box. */
            const sets = [{ weight: b.weight ?? null, reps: b.reps ?? null }];
            const line = sameAgainText([{ id: String(b.exerciseId ?? ''), name: String(b.exerciseName ?? ''), sets }], quickIndex, quickPreferRef.current);
            if (line) {
              went = 'conflict-back';
              setQuickDone(null);
              setQuick((cur) => [cur, line].filter((x) => x.trim()).join('\n'));
            }
          }
          /* NO BOX TO GO BACK TO (another day's set, a filled rest, a lift the quick log cannot name): written
             down in that day's notes. It was in no box, no storage and no row (adversary, 2026-12-21). */
          if (!mixed && did && !numbers && went !== 'conflict-back') { noteDownRef.current(p, held); went = 'conflict-note'; }
          /* The notice says where the numbers are only when they are there. */
          if (went) setRefusal(went);
        }
        return false;
      }
      /* 400 IS NOT RETRIED EITHER (2026-12-20): the route refuses a number no set can have, and the
         same body would be refused on every replay. Dropped, the box goes back to the server's value. */
      if (r.status === 400) {
        if (superseded()) { lastFailRef.current = 'conflict'; return false; }
        settle(key, p);
        if (key.startsWith('set:')) revertSet(key);
        if (addedRef.current.delete(key)) setExtraLog((prev) => prev.filter((x) => x.key !== key));
        lastFailRef.current = 'conflict';
        setRefusal('refused');
        return false;
      }
      if (!r.ok) return failed(r.status === 401 ? 'locked' : `failed ${r.status}`);
      settle(key, p);
      const now = performance.now();
      reopenDay(key, body, now);
      const added = addedRef.current.get(key);
      if (added) added.landed = now;
      // Recorded here rather than at the call site, so a finish that goes out inside a queue flush
      // counts as landed and is never posted a second time. THIS page's finish only: a replayed
      // finish for another date must not stop today's from being sent.
      if (key.startsWith('finish:') && (body as { date?: unknown }).date === date) {
        const fd = String((body as { day?: unknown }).day ?? '');
        finishLandedRef.current.add(fd);
        reopenedRef.current.delete(fd);
        /* THE ENDING SHOWN IS THE ONE THE SERVER KEPT (2026-12-04 adversary): a repeat finish keeps the
           first ending, so the pressed one can differ. Falls back to what was sent. */
        const kept = (await r.json().catch(() => null) as { status?: unknown } | null)?.status;
        const sent = (body as { status?: unknown }).status;
        endingRef.current[fd] = (kept ?? sent) === 'cutshort' ? 'cutshort' : 'finished';
      }
      if (key.startsWith('set:')) {
        const b = body as { weight?: unknown; reps?: unknown; done?: unknown };
        const sig = sigOf(b.weight, b.reps, b.done);
        confirmedRef.current.set(key, sig);
        landedAtRef.current.set(key, now);
        refusedRef.current.delete(key);
        if (requestedRef.current.get(key) === sig) requestedRef.current.delete(key);
      }
      if (key.startsWith('note:')) noteLandedRef.current(key, String((body as { body?: unknown }).body ?? ''));
      return true;
    } catch (e) {
      return failed(e instanceof DOMException && e.name === 'TimeoutError' ? 'slow' : 'offline');
    }
  }, [settle, revertSet, reopenDay, date, quickIndex]);

  /* The one place a write leaves this component.
   *
   * Was: `void postJson(...).catch(() => {})` for every set and `await ... .catch(() => {})` for
   * the finish, which is why a locked phone logged a whole session into nothing and then said
   * "Session saved." Returning a boolean rather than throwing is deliberate: every caller has to
   * decide what to render, and a promise nobody awaited is exactly how this got shipped. */
  const send = useCallback((p: PendingWrite, after?: Promise<unknown>): Promise<boolean> => {
    const { key, body } = p;
    latestRef.current.set(key, p);
    /* KEPT FIRST, SENT SECOND (outbox.ts). A number he corrects replaces the one waiting at once. */
    owe(p);
    reopenDay(key, body, Infinity);
    if (key.startsWith('set:')) {
      const b = body as { exerciseId?: unknown; day?: unknown };
      if (typeof b.exerciseId === 'string' && typeof b.day === 'string') {
        const id = b.exerciseId, d = b.day;
        setTypedDay((cur) => (cur[id] === d ? cur : { ...cur, [id]: d }));
      }
    }
    const prev = inflightRef.current.get(key);
    const link = (async (): Promise<boolean> => {
      const before = prev ? await prev : null;
      if (after) await after;
      const next = latestRef.current.get(key);
      // An earlier link already sent the newest body for this key: report how that went.
      if (!next) return before ?? true;
      latestRef.current.delete(key);
      return sendNow(next);
    })();
    inflightRef.current.set(key, link);
    void link.finally(() => { if (inflightRef.current.get(key) === link) inflightRef.current.delete(key); });
    return link;
  }, [sendNow, reopenDay, owe]);
  /* A tap: stamped here (`tapped`). A retry goes through `send` and keeps the time of its tap. */
  const write = useCallback((key: string, url: string, body: object, after?: Promise<unknown>) => send(tapped(key, url, body), after), [send]);

  /* What to send for a write that waited: his, or the later number another tab of this page keeps for it. One the
     other tab has landed goes out all the same, and the server refuses the older tap. */
  const freshest = useCallback((key: string): PendingWrite | null => {
    const own = pendingRef.current.get(key);
    if (!own) return null;
    const newer = newerElsewhere(own);
    if (!newer) return own;
    pendingRef.current.set(key, newer);
    if (key.startsWith('set:')) {
      const b = newer.body as { weight?: unknown; reps?: unknown; done?: unknown };
      const sig = sigOf(b.weight, b.reps, b.done);
      requestedRef.current.set(key, sig);
      showSet(key, sig);
    }
    return newer;
  }, [showSet]);

  /* Send everything owed. What fails stays owed, so a partial flush leaves the banner up with an honest count
   * rather than silently dropping the rest.
   *
   * ONE FLUSH AT A TIME, AND EACH ENTRY AS IT IS WHEN ITS TURN COMES (adversary, 2026-12-21). It walked a copy
   * of the queue: "Try again" and then Finish ran two copies and every added set went in twice, and a number
   * corrected during the flush was overwritten by the one it replaced. */
  const flushRef = useRef<Promise<unknown> | null>(null);
  const retryPending = useCallback(async (which: (key: string) => boolean = () => true): Promise<boolean> => {
    while (flushRef.current) await flushRef.current;
    let done = () => {};
    flushRef.current = new Promise<void>((r) => { done = r; });
    let allOk = true;
    try {
      const keys = [...pendingRef.current.keys()].filter(which);
      /* A finish last: the sets it closes go before it. */
      keys.sort((a, b) => Number(a.startsWith('finish:')) - Number(b.startsWith('finish:')));
      for (const key of keys) {
        /* On its way already: waited for, never sent beside itself. */
        const flying = inflightRef.current.get(key);
        if (flying) { if (!(await flying)) allOk = false; continue; }
        const p = freshest(key);
        if (!p || await send(p)) continue;
        allOk = false;
        if (!NO_WAY_THROUGH.includes(lastFailRef.current ?? '')) continue;
        /* No signal, no answer or locked: the rest would only fail the same way, fifteen seconds each. They are
           counted as waiting. One that got no answer goes to the back, so it cannot hold up the others forever. */
        for (const k of keys) if (pendingRef.current.has(k) && !inflightRef.current.has(k)) failedRef.current.add(k);
        const slow = pendingRef.current.get(key);
        if (slow && lastFailRef.current === 'slow') { pendingRef.current.delete(key); pendingRef.current.set(key, slow); }
        setPendingSets(countSets());
        break;
      }
    } finally { flushRef.current = null; done(); }
    /* Nothing failed and nothing is waiting: the banner goes. */
    if (allOk && failedRef.current.size === 0) setSaveErr(null);
    return allOk;
  }, [send, freshest]);

  /* WHAT WAITS FOR SIGNAL GOES OUT WHEN THERE IS SIGNAL, since 2026-12-21: when the phone says it is back
     online, when he comes back to the page, and once a minute while something waits. It waited for a tap on
     "Try again" or a reload. Safe to repeat now that every write names itself. Not while the device is locked
     (it needs the password, not another try), and never a Finish: he may have gone on training since. */
  useEffect(() => {
    if (!saveErr || saveErr === 'locked') return;
    let busy = false;
    const again = () => {
      if (busy || finishingRef.current || document.visibilityState !== 'visible' || lastFailRef.current === 'locked') return;
      const waiting = (k: string) => failedRef.current.has(k) && !k.startsWith('finish:');
      if (![...failedRef.current].some(waiting)) return;
      busy = true;
      void retryPending(waiting).finally(() => { busy = false; });
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    const every = setInterval(again, 60_000);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
      clearInterval(every);
    };
  }, [saveErr, retryPending]);

  /* A LIFT PICKED THROUGH "Other lift" IS ONE OF THE SLOT'S ALTERNATIVES while it is on the card
     (2026-12-08). Every rule here that knows a slot's family reads `ex.alts`: "Logged as", the skip
     fold, the catch-all under the quick log, the reload that puts the card back on what he did. Adding
     the picked lift to that list makes all of them true for it without a second path. */
  const day: Day = useMemo(() => {
    const base = program.days[activeDay];
    if (!Object.keys(swaps).length) return base;
    return {
      ...base,
      blocks: base.blocks.map((b) => ({
        ...b,
        exercises: b.exercises.map((e) => {
          const s = swaps[e.id];
          if (!s || s.id === e.id || (e.alts ?? []).some((a) => a.id === s.id)) return e;
          return { ...e, alts: [...(e.alts ?? []), s] };
        }),
      })),
    };
  }, [program, activeDay, swaps]);

  /* REPLAY WHAT A DISCARDED TAB LEFT OWED, once, on mount. Every entry carries its own date, so one left from
     yesterday lands under yesterday. Sent through the same `write`, so a replayed set is chained, confirmed and
     reverted like any other. */
  useEffect(() => {
    const kept = keptAll();
    for (const p of kept) {
      pendingRef.current.set(p.key, p);
      if (p.key.startsWith('set:')) {
        const b = p.body as { weight?: unknown; reps?: unknown; done?: unknown };
        requestedRef.current.set(p.key, sigOf(b.weight, b.reps, b.done));
      }
      const x = p.body as { date?: unknown; exerciseId?: string; exerciseName?: string; weight?: number | null; reps?: number | null; removeKey?: string };
      if (p.key.startsWith('extra:') && x.date === date && x.exerciseId) {
        addedRef.current.set(p.key, { landed: null, entry: {
          id: x.exerciseId, name: x.exerciseName ?? x.exerciseId,
          weight: x.weight != null ? String(x.weight) : '', reps: x.reps != null ? String(x.reps) : '', key: p.key,
        } });
      }
      if (x.removeKey) takenRef.current.add(x.removeKey);
    }
    if (!kept.length) return;
    const ownFinishes = [...pendingRef.current.values()].filter((p) => p.key.startsWith('finish:') && (p.body as { date?: unknown })?.date === date);
    void (async () => {
      await retryPending();
      /* THIS session's finish was owed and has now landed: the page says so rather than offering
         the button again. */
      for (const own of ownFinishes) {
        const b = own.body as { status?: string; day?: unknown };
        /* A queued finish refused on replay (nothing logged under that day) used to vanish without a
           word; it is said under that day's Finish, like a refusal of a press. */
        if (!finishLandedRef.current.has(String(b?.day ?? ''))) {
          if (!pendingRef.current.has(own.key)) setFinishBlocked({ day: String(b?.day ?? ''), reason: lastFailRef.current ?? 'nothing' });
          continue;
        }
        endingRef.current[String(b?.day ?? '')] = b?.status === 'cutshort' ? 'cutshort' : 'finished';
        markFinished(String(b?.day ?? ''));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* The whole day, always. See the note on the deleted budget state above: the list is the plan
     and what he ticks is the session. */
  const blocks = day.blocks;

  const effOf = useCallback((ex: Exercise) => effectiveExercise(ex, swaps[ex.id]), [swaps]);

  // ---- rest timer: wall-clock target, same fix as gym.html (2026-08-10). A throttled/suspended
  // setInterval on a locked phone just means the NEXT tick recomputes correctly from Date.now(),
  // instead of a counter having silently stalled. `remaining` is real state, set only from inside
  // effects/callbacks (never computed from Date.now() during render, which React 19 flags as
  // impure): startTimer and the tick effect are the only writers. ----
  const [remaining, setRemaining] = useState(0);
  const vibratedRef = useRef(false);
  /* The end of the rest rings and the screen stays on until then (clock-kit.ts), since 2026-12-21. */
  useWakeLock(!!timer && remaining > 0);

  /* THE TIMER SURVIVES THE PHONE THROWING THE PAGE AWAY, since 2026-10-11. His question: "make sure
     that the timers still work even if I switch tabs, switch apps or lock my screen". The countdown
     was already wall-clock, so a locked phone showed the right number on return. What it did not
     survive is the browser discarding a background tab, which mobile browsers do to save memory: the
     reload came back with no timer at all. The end time is kept on the device and read back on load. */
  const startTimer = useCallback((label: string, seconds: number) => {
    if (timerRef.current) clearInterval(timerRef.current);
    vibratedRef.current = false;
    const targetEnd = Date.now() + seconds * 1000;
    ringIn(seconds);
    setTimer({ label, targetEnd });
    setRemaining(seconds);
    try { localStorage.setItem(TIMER_KEY, JSON.stringify({ label, targetEnd })); } catch { /* private mode */ }
  }, []);
  const dismissTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    stopRing();
    setTimer(null);
    try { localStorage.removeItem(TIMER_KEY); } catch { /* private mode */ }
  }, []);
  /* Read back once on load. A rest that ended more than a minute ago is not brought back: by then he
     has moved on, and a stale "GO" would only be noise. Through a promise, not set synchronously in
     the effect, for the same reason as the swaps read above. */
  useEffect(() => {
    let saved: { label?: unknown; targetEnd?: unknown } | null = null;
    try { saved = JSON.parse(localStorage.getItem(TIMER_KEY) || 'null'); } catch { saved = null; }
    if (!saved || typeof saved.label !== 'string' || typeof saved.targetEnd !== 'number') return;
    const { label, targetEnd } = saved as { label: string; targetEnd: number };
    if (Date.now() - targetEnd > 60_000) { try { localStorage.removeItem(TIMER_KEY); } catch { /* */ } return; }
    void Promise.resolve().then(() => {
      vibratedRef.current = Date.now() >= targetEnd;
      setTimer({ label, targetEnd });
      setRemaining(Math.max(0, Math.round((targetEnd - Date.now()) / 1000)));
    });
  }, []);

  useEffect(() => {
    if (!timer) return;
    const tick = () => setRemaining(Math.max(0, Math.round((timer.targetEnd - Date.now()) / 1000)));
    tick();
    timerRef.current = setInterval(tick, 1000);
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      /* A sound the phone held back while it slept is over by now: not played late. */
      if (Date.now() > timer.targetEnd + 2000) stopRing();
      tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [timer]);

  useEffect(() => {
    if (timer && remaining === 0 && !vibratedRef.current) {
      vibratedRef.current = true;
      if (timerRef.current) clearInterval(timerRef.current);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    }
  }, [remaining, timer]);

  /* ---- rehydrate today's session ----
   *
   * Two things come back from the log, not one. The SETS, and the SWAPS that were in force when
   * they were logged, which `swapped_from` has been recording all along and nothing ever read.
   *
   * Without the second half the first half is worse than useless. Sets are stored under the id of
   * the exercise actually performed, so after a reload the page would show the ORIGINAL exercise
   * with three empty boxes while the three sets he did sat in the database under a different id.
   * His words, 2026-08-14: "it always came back to the default when I switch pages... I'm not
   * really sure it's working well."
   *
   * Day only. Not `swaps`, not `budget`: this overwrites set values from the server, and re-running
   * it while he is typing would clobber an entry that has not been saved yet. */
  useEffect(() => {
    let cancelled = false;

    /* Anything picked on this device and not yet lifted. Read here rather than in an initial state,
       because this component server-renders and localStorage does not exist there; applied through
       the same promise as the server's answer, because setting state synchronously in an effect
       cascades a render before paint. */
    let local: Record<string, Alt> = {};
    try {
      const raw = localStorage.getItem(swapKey(date));
      if (raw) local = JSON.parse(raw) as Record<string, Alt>;
    } catch { /* private mode, a full disk: a lost swap is not worth breaking the page over */ }

    /* Precedence, weakest first: this device's memory, then the log (what actually happened, and
       the same answer on every device), then anything he has changed since the page opened. */
    let localSkips: string[] = [];
    try {
      const raw = localStorage.getItem(skipKey(date));
      if (raw) localSkips = (JSON.parse(raw) as unknown[]).filter((x): x is string => typeof x === 'string');
    } catch { /* as above */ }
    /* `null` from the log means "the slot's own lift is the newest done here": it clears this device's
       stale swap for that slot (2026-12-04: a second device kept showing the lift he had moved off). */
    const applySwaps = (fromLog: Record<string, Alt | null>, logAt: Record<string, number> = {}) => {
      if (localSkips.length) setSkipped((cur) => [...new Set([...cur, ...localSkips])]);
      const merged: Record<string, Alt | null> = { ...local, ...fromLog };
      if (!Object.keys(merged).length) return;
      setSwaps((prev) => {
        const n: Record<string, Alt> = {};
        for (const [k, v] of Object.entries(merged)) if (v) n[k] = v;
        /* A tap holds unless the log has a set in that slot logged after it. A row with no time is
           treated as newer: the log is the record. */
        const tapHolds = (k: string) => {
          const tapAt = tappedRef.current.get(k);
          if (tapAt == null) return false;
          if (!(k in fromLog)) return true;
          const at = logAt[k] ?? Infinity;
          return at <= tapAt;
        };
        for (const [k, v] of Object.entries(prev)) {
          if (tappedRef.current.has(k)) continue;
          if (k in merged) continue;          // the log (or this device) has an answer for it
          n[k] = v;                           // another day's slot: left as it was
        }
        for (const k of tappedRef.current.keys()) {
          if (!tapHolds(k)) { tappedRef.current.delete(k); continue; }
          if (prev[k]) n[k] = prev[k]!; else delete n[k];
        }
        persistSwaps(n);
        return n;
      });
    };

    /* `performance.now`, here and where a write lands: the phone's clock can step back between the two. */
    const asked = performance.now();
    postJson('/gym/api/session', { date })
      .then((data) => {
        if (cancelled) return;
        if (!Array.isArray(data.sets)) { setSessionRead('failed'); applySwaps({}); return; }
        setSessionRead('ready');
        refusedRef.current.clear();
        /* WHAT LANDED AFTER THIS READ WAS ASKED IS NEWER THAN ITS ANSWER, since 2026-12-21, the rule the added sets
           already had. The box came up empty over a set just saved, and the next number typed replaced it. */
        const landedSince = [...landedAtRef.current].filter(([, at]) => at > asked)
          .map(([k]) => [k, confirmedRef.current.get(k) ?? EMPTY_SIG] as const);
        /* Added to what this page finished, never taken away: a finish still on its way is not in the answer. */
        for (const f of (Array.isArray(data.finished) ? data.finished : []) as { day: string; status: string | null }[]) {
          if ((reopenedRef.current.get(f.day) ?? 0) > asked) continue;
          endingRef.current[f.day] ??= f.status === 'cutshort' ? 'cutshort' : 'finished';
          markFinished(f.day);
        }
        const rows = data.sets as {
          exercise_id: string; exercise_name: string | null; set_idx: number;
          weight: number | null; reps: number | null;
          done: boolean; swapped_from: string | null; off_plan: boolean | null;
          fill_for: string | null; day?: string | null; logged_at?: string | null; client_key?: string | null;
        }[];
        /* Ids logged today only under ANOTHER day's tab (2026-12-04 adversary). Their rows share this
           date's key space, so they load into `sets`, but "Logged as" on this tab must not offer them:
           its "show" would put that day's lift on this card, and typing there moves the rows. */
        const here = new Set<string>(), elsewhere = new Set<string>();
        for (const r of rows) (r.day && r.day !== activeDay ? elsewhere : here).add(r.exercise_id);
        setOtherDayIds(new Set([...elsewhere].filter((id) => !here.has(id))));
        setRowNames(Object.fromEntries(rows.map((r) => [r.exercise_id, r.exercise_name ?? r.exercise_id])));

        /* THE FILLED RESTS COME BACK FIRST, because the two branches below both key off knowing
           which ids they are. A fill row is `off_plan = true` and would otherwise land in the
           off-plan list at the bottom of the page, which is exactly the wrong place: he did that
           work inside the lead lift's rest and it belongs on that card, in numbered set rows he can
           still type into.

           `fill_for` names the lead, and the block is found by looking the lead up in today's
           programme rather than by trusting an index in a URL or in state. A block index is a
           position in a file that a rebuild moves; the lead's id is what he actually did. */
        const filled: Record<string, FillCandidate> = {};
        /* A FILL WHOSE LEAD IS NOT ON THIS TAB. The row was logged under a day whose block this tab
           does not show (he opened a different session's tab, or the week was rebuilt under a logged
           session). It cannot render on a card here, so it goes to the off-plan list at the bottom,
           where a set with no card has always gone. The first version DROPPED these rows: not on a
           card, not in the list, two sets he did simply absent from the screen. Found by a fixture,
           not by the probe, because the probe stubs every write and so never had a row to read back. */
        const orphanFillIds = new Set<string>();
        for (const r of rows) {
          if (!r.fill_for) continue;
          const key = fillKeyForLead(activeDay, day, r.fill_for);
          if (!key) { orphanFillIds.add(r.exercise_id); continue; }
          const known = (fillOptions[key] ?? []).find((c) => c.id === r.exercise_id);
          filled[key] = known ?? {
            /* NOT IN TODAY'S OPTIONS, which happens when the programme changed under a session that
               is already logged. Render what he DID rather than dropping it: the log is the record
               and this page is reading it back to him. */
            id: r.exercise_id,
            name: r.exercise_name ?? r.exercise_id,
            zone: '', station: null, group: '', logged: 0, lastWeight: null, where: '',
          };
        }
        setFills(filled);
        const fillIds = new Set(Object.values(filled).map((c) => c.id));

        /* THE OFF-PLAN LIST COMES BACK TOO, since 2026-08-28. It started empty on every load and
           nothing refilled it, so after a reload the box showed nothing while the rows sat in the
           table. He would have read that as the capture having failed, on the one control that
           exists because of "I'm going to do them and you're not going to see it".
           
           Set rather than merged: this IS the record for that date, and appending to whatever
           survived a soft navigation would double the list. */
        const listed: ExtraEntry[] = rows
          .filter((r) => r.off_plan && (!r.fill_for || orphanFillIds.has(r.exercise_id)) && !(r.client_key && takenRef.current.has(r.client_key)))
          .map((r) => ({
            id: r.exercise_id,
            name: r.exercise_name ?? r.exercise_id,
            weight: r.weight != null ? String(r.weight) : '',
            reps: r.reps != null ? String(r.reps) : '',
            fillFor: r.fill_for ?? null,
            key: r.client_key ?? null,
          }));
        /* PLUS WHAT THIS PAGE ADDED AND THE ANSWER DOES NOT HOLD, since 2026-12-21, the same rule as the card
           sets below. A locked phone can read and not write, so a tab switch replaced the list with the
           server's and an extra set still waiting left the screen while the banner counted it. */
        const have = new Set(listed.map((x) => x.key));
        for (const [k, x] of addedRef.current) if (!have.has(k) && (x.landed ?? Infinity) > asked) listed.push(x.entry);
        /* A waiting take-out of an older row, which has no key, stays out by its numbers. */
        for (const p of pendingRef.current.values()) {
          if (!p.key.startsWith('rmextra:')) continue;
          const b = p.body as { date?: string; exerciseId?: string; weight?: number | null; reps?: number | null; fillFor?: string | null; removeKey?: string | null };
          if (b.date !== date || b.removeKey) continue;
          const at = listed.findLastIndex((x) => !x.key && x.id === b.exerciseId && x.weight === (b.weight != null ? String(b.weight) : '')
            && x.reps === (b.reps != null ? String(b.reps) : '') && (x.fillFor ?? null) === (b.fillFor ?? null));
          if (at >= 0) listed.splice(at, 1);
        }
        setExtraLog(listed);
        /* The list was just replaced: an armed "take it out" would point at another row. */
        setRmArmed(null);
        setSets((prev) => {
          const next = { ...prev };
          /* OFF-PLAN ROWS ARE NOT CARD ROWS. They share the exercise_id key space with prescribed
             sets, so without this filter an off-plan "Dead Bug" would render inside the prescribed
             dead-bug grid at whatever index the server gave it. They have their own list below. */
          /* A FILL ROW IS A CARD ROW even though it carries off_plan. The flag says "not what the day
             prescribed", which is true and is why it is set; it does not say "render at the bottom".
             `fill_for` is what separates the two, and this is the one place the distinction has to be
             made or his filled rest comes back after a reload as a flat list of loose sets. */
          for (const s of rows.filter((r) => !r.off_plan || (r.fill_for && fillIds.has(r.exercise_id)))) {
            const arr = (next[s.exercise_id] = next[s.exercise_id] ? [...next[s.exercise_id]!] : []);
            arr[s.set_idx - 1] = {
              weight: s.weight != null ? String(s.weight) : '',
              reps: s.reps != null ? String(s.reps) : '',
              done: !!s.done,
            };
            next[s.exercise_id] = arr;
          }
          /* WAITING VALUES WIN OVER THE SERVER'S ANSWER, since 2026-09-27. A set typed, refused and
             queued is not in the table yet, so switching tabs and back showed the older number from
             the server and then replayed the newer one under it. Anything asked of the server and not
             yet confirmed is laid over what it returned. */
          for (const [key, sig] of [...landedSince, ...requestedRef.current]) {
            const [, d, effId, idxStr] = key.split(':');
            if (d !== date || !effId || idxStr == null) continue;
            const arr = next[effId] ? [...next[effId]!] : [];
            arr[Number(idxStr)] = entryFromSig(sig);
            next[effId] = arr;
          }
          return next;
        });
        /* What the server holds, per set, for the blur check. Card rows only: an off-plan row has no
           box on a card. */
        for (const s of rows.filter((r) => !r.off_plan || (r.fill_for && fillIds.has(r.exercise_id)))) {
          const k = `set:${date}:${s.exercise_id}:${s.set_idx - 1}`;
          if ((landedAtRef.current.get(k) ?? 0) <= asked) confirmedRef.current.set(k, sigOf(s.weight, s.reps, s.done));
        }
        const fromLog: Record<string, Alt | null> = {};
        /* THE LIFT DONE MOST RECENTLY IN A SLOT IS THE ONE ON ITS CARD (2026-12-04). Rebuilt from rows:
           a row under an alt carries swapped_from = slot. It used to be "any alt row wins", so after
           Back to X and sets in X a reload put the alt back; then "the slot wins if it has a set", so a
           second device showed X to someone who had moved to Y mid-exercise. Now the newest performed
           row decides (logged_at), the slot on a tie. The other lift's sets show as "Logged as". */
        const newest = new Map<string, { id: string; at: number; name: string | null }>();
        for (const r of rows) {
          if (r.off_plan || (r.day && r.day !== activeDay) || !(r.done || (r.reps ?? 0) > 0)) continue;
          const slotId = r.swapped_from ?? r.exercise_id;
          /* No time: counts as newest, the same reading tapHolds gives it (the log is the record). */
          const at = r.logged_at ? Date.parse(r.logged_at) || Infinity : Infinity;
          const cur = newest.get(slotId);
          if (!cur || at > cur.at || (at === cur.at && r.exercise_id === slotId)) newest.set(slotId, { id: r.exercise_id, at, name: r.exercise_name });
        }
        const logAt: Record<string, number> = {};
        for (const [slotId, w] of newest) {
          const slot = findExercise(day, slotId);
          if (!slot) continue;
          logAt[slotId] = w.at;
          /* The slot is newest. That clears this device's swap only when an alt was really done here
             earlier; a chip tapped with nothing logged under it yet is a newer choice than any row. */
          if (w.id === slotId) { if (rows.some((r) => r.swapped_from === slotId)) fromLog[slotId] = null; continue; }
          /* A lift picked through "Other lift" is in no list the programme ships: found in the catalogue
             the search reads, or, for a name typed as is, rebuilt from the row (the slot's kind of set). */
          const alt = slot.alts?.find((a) => a.id === w.id)
            ?? anyLifts.find((a) => a.id === w.id)
            ?? { id: w.id, name: w.name ?? w.id, cue: '', zone: slot.zone, station: slot.station };
          fromLog[slotId] = alt;
        }
        applySwaps(fromLog, logAt);
      })
      .catch(() => {
        if (cancelled) return;
        /* SAID, NOT SWALLOWED. The boxes are enabled again so an offline session can still be
           logged, and an empty box left alone still posts nothing, because nothing is confirmed. */
        setSessionRead('failed');
        applySwaps({});
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDay, readNonce]);

  /* ---- suggestions, for whatever is on screen right now ----
   *
   * Separate from the hydrate above, and keyed on the EFFECTIVE exercise ids rather than the day.
   * Sharing one effect meant a swap fetched nothing, so a swapped exercise rendered with no
   * suggestion, no plate math and no warmup ramp: the three things that make the screen worth
   * opening, missing on exactly the exercise he had just chosen deliberately. */
  const planTargets = useMemo(
    () => blocks.flatMap((b) => b.exercises.filter((e) => e.log).map((e) => {
      const eff = effOf(e);
      return {
        id: eff.id, targetReps: parseTargetReps(eff.reps), repSuffix: repSuffix(eff.reps), type: exType(eff),
        increment: eff.increment, rangeWidth: eff.rangeWidth, assistance: eff.assistance,
      };
    })),
    [blocks, effOf],
  );
  const planKey = planTargets.map((t) => t.id).join(',');

  useEffect(() => {
    if (!planTargets.length) return;
    let cancelled = false;
    postJson('/gym/api/plan', { date, exercises: planTargets })
      .then((data) => {
        if (cancelled) return;
        const byId: typeof plan = {};
        for (const ex of data.exercises || []) {
          byId[ex.id] = { last: ex.last, suggestion: ex.suggestion, recent: ex.recent ?? [], assisted: !!ex.assisted };
        }
        setPlan((prev) => ({ ...prev, ...byId }));
        planRead('day', false);
      })
      .catch(() => { if (!cancelled) planRead('day', true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, planNonce]);

  function getSet(effId: string, idx: number): SetEntry {
    return sets[effId]?.[idx] ?? { weight: '', reps: '', done: false };
  }

  /* ---- THE GHOST, restored 2026-10-04 ----
   *
   * His decision, 2026-06-01 (HealthOS/knowledge/gym-ux-decisions.md, Phase 1): an empty box shows
   * the number it would hold if he did the set as suggested, in muted italic, and ticking the set
   * commits it. Set 1 shows the engine's suggestion; set 2 on shows what he entered or accepted in
   * the nearest set above, because the second set of a lift is almost always the first one again.
   * It shipped in the laptop app and was lost in the 2026-08-10 port, which left him typing every
   * number from blank, and left a tick on an untouched set saving `done` with no weight and no
   * reps: a set progression cannot read (see HISTORY in src/lib/gym/db.ts).
   *
   * The ghost is the input's PLACEHOLDER, never its value. A placeholder cannot be mistaken for a
   * logged number by the code (nothing reads it, nothing posts it on blur) and the first keystroke
   * replaces it with no select-all dance. Only `commitGhosts` turns it into data, and only on a tick.
   * '' means there is nothing to suggest. */
  function ghostFor(id: string, idx: number, field: 'weight' | 'reps', suggested: number | null | undefined): string {
    const arr = sets[id] ?? [];
    for (let i = idx - 1; i >= 0; i--) {
      const v = arr[i]?.[field];
      if (v !== undefined && v !== '') return v;
    }
    return suggested != null ? String(suggested) : '';
  }

  /** The set as it will be saved when ticked: every box he did not type takes its ghost. A box he
   *  typed in is his and is never replaced. A disabled weight box (bodyweight) has no ghost. */
  function commitGhosts(id: string, idx: number, entry: SetEntry, sugg: Suggestion | undefined, weighted: boolean): SetEntry {
    const out = { ...entry };
    if (weighted && out.weight === '') out.weight = ghostFor(id, idx, 'weight', sugg?.weight);
    if (out.reps === '') out.reps = ghostFor(id, idx, 'reps', sugg?.reps);
    return out;
  }

  /** BOTH BOXES EMPTIED ON A TICKED SET UNTICKS IT (2026-12-20 audit): the circle stayed green, the set
   *  counted, and the write said done with no numbers. Emptying both boxes was the only way to take a set
   *  off a card. Called from the boxes' blur only, never from the tick. */
  function clearedUnticks(effId: string, idx: number): SetEntry {
    const e = getSet(effId, idx);
    if (!e.done || e.weight !== '' || e.reps !== '') return e;
    /* Only when he EMPTIED them: a set saved ticked with no numbers (a bodyweight or timed set with no
       ghost) stays ticked when a box is merely tapped and left (2026-12-20 adversary). */
    const k = `set:${date}:${effId}:${idx}`;
    const prior = requestedRef.current.get(k) ?? confirmedRef.current.get(k);
    if (prior === undefined || prior === sigOf('', '', true) || prior === sigOf(null, null, true)) return e;
    updateSet(effId, idx, { done: false });
    return { ...e, done: false };
  }

  function updateSet(effId: string, idx: number, patch: Partial<SetEntry>) {
    setSets((prev) => {
      const arr = prev[effId] ? [...prev[effId]!] : [];
      arr[idx] = { ...getSet(effId, idx), ...patch };
      return { ...prev, [effId]: arr };
    });
  }

  /* These take `eff`, the exercise he is ACTUALLY doing, and `slotId`, the position in the program
   * it is filling. They never see the original Exercise, which is the point: every defect here so
   * far has been `ex.name` written where `eff.name` was meant, and the two are only different after
   * a swap, so it survives any test done without one. Today's log carries the proof:
   * `exercise_id: box-jump` next to `exercise_name: "Broad Jump"`, a row that contradicts itself. */
  function autosave(slotId: string, eff: Exercise, idx: number, entry: SetEntry, fillFor?: string, ifEmpty?: boolean): Promise<boolean> | null {
    const p = plan[eff.id];
    const key = `set:${date}:${eff.id}:${idx}`;
    /* ONLY A CHANGE IS SAVED, since 2026-09-27. Every blur posted, so an empty box tapped and left
       wrote nulls over a set already logged: before the session read returned, after it failed, or
       on a second device. The box is compared with what was last asked of the server for this set,
       or failing that what the server confirmed, or failing that an empty set. */
    const sig = sigOf(entry.weight, entry.reps, entry.done);
    if (sig === (requestedRef.current.get(key) ?? confirmedRef.current.get(key) ?? EMPTY_SIG)) return null;
    /* A BOX THAT DID NOT LOAD IS NOT AN EMPTY SET (adversary, 2026-12-21): after a failed read the boxes are
       open and empty, and a number typed in one replaced the set saved there. Only if nothing is there, until a
       read or a save has said what is; refused, his numbers come back in the quick log box. A refusal shows the
       saved set in the box, maybe under his finger, so it is no permission to change it either. */
    const blind = sessionRead !== 'ready' && (!confirmedRef.current.has(key) || refusedRef.current.has(key));
    /* And a weight alone waits for its reps then: refused halfway, the box would change under his finger and the
       rest of what he types would make a set he never did. */
    if (blind && !performed(entry) && !requestedRef.current.has(key)) return null;
    if (isSkipped(slotId) && performed(entry)) setSkip(slotId, false);
    requestedRef.current.set(key, sig);
    return write(key, '/gym/api/set', {
      date, day: activeDay, dayTitle: day.title,
      exerciseId: eff.id, exerciseName: eff.name, setIdx: idx + 1,
      weight: entry.weight === '' ? null : Number(entry.weight),
      reps: entry.reps === '' ? null : Number(entry.reps),
      done: entry.done,
      /* `eff.id !== slotId` as well, since 2026-12-03: the quick log swaps a slot and writes its sets in
         the same tick, before `swaps` has re-rendered, and the row still has to say what it replaced. */
      swappedFrom: swaps[slotId] || eff.id !== slotId ? slotId : null,
      suggW: p?.suggestion.weight ?? null,
      suggR: p?.suggestion.reps ?? null,
      /* The lead lift, when this set was done in its rest. Undefined everywhere else, and the route
         only accepts a non-empty string, so a prescribed set cannot acquire one by accident. */
      fillFor: fillFor ?? null,
      /* `loggedAt` is added by `write`: the time of the tap, kept by a write that waits (the route clamps it). It
         ranks the taps on one set too: the server keeps the latest, whatever order they arrive in. */
      ...(ifEmpty || blind ? { ifEmpty: true } : {}),
    });
  }

  /* Logs something he did that the plan never asked for. Reuses `write` and therefore the same
   * offline queue and the same 401 handling as every other set on this page: an off-plan set that
   * cannot reach the server is retried, not lost, which matters more here than anywhere because
   * there is no card on screen holding the number for him.
   *
   * The id is slugified from what he typed. If it matches a catalogue exercise the history lines up
   * with every other set of that lift; if it does not, it is still a row with a name on it, which is
   * infinitely better than the nothing that existed before. Never block the capture on recognising
   * the name: a set he did and could not record is the failure this exists to end. */
  function logExtra() {
    const name = extraName.trim();
    if (!extraOk) return;
    const id = extraPick && extraPick.name === name ? extraPick.id : extraIdFor(name);
    setExtraTouched(false);
    /* A LIFT THAT IS ON A CARD TODAY GOES TO ITS CARD, since 2026-12-21, the quick log's own rule. Added here
       it took the card's set 1 as an extra, and the card's next set was refused. Only once the page knows
       what the card holds, and not when this lift already has extra sets today: those hold the card's first
       numbers, so the card would be refused. Then it is one more extra, as it always was. */
    const onCard = sessionRead === 'ready' && !extraLog.some((x) => x.id === id) ? blocks.flatMap((b) => b.exercises).find((e) => e.log && effOf(e).id === id) : undefined;
    if (onCard) {
      const eff = effOf(onCard);
      if (!eff.bodyweight && extraWeight.trim() === '') { setExtraWent('It needs a weight.'); return; }
      const arr = sets[id] ?? [];
      let idx = 0;
      while (performed(arr[idx])) idx++;
      const entry: SetEntry = { weight: extraWeight, reps: extraReps, done: true };
      updateSet(id, idx, entry);
      setExtraReps('');
      setExtraWent(null);
      /* Said once it is in; a set still waiting, or refused, has the notice under the tabs. */
      void autosave(onCard.id, eff, idx, entry, undefined, true)?.then((ok) => {
        if (ok) setExtraWent(`Set ${idx + 1} on the ${eff.name} card.`);
      });
      return;
    }
    setExtraWent(null);
    /* NO SET INDEX. The server derives it, inside the insert, from what is already in the table.
     *
     * This counted `extraLog.filter(...).length + 1`, and `extraLog` is React state the hydrate
     * effect never refills. A reload, or the phone dropping the tab, restarted the count at 1 and the
     * upsert on (date, exercise_id, set_idx) REPLACED the set he had already logged. It could also
     * land on a PRESCRIBED set, because the datalist below offers every catalogue name including
     * exercises prescribed that same day: typing "Dead Bug" on Tuesday overwrote the first prescribed
     * dead-bug set with no reload at all.
     *
     * The dedupe key keeps a timestamp for the same reason: two genuine sets of the same movement in
     * one evening are two writes, and a key of `extra:date:id` would collapse them in the offline
     * queue exactly the way the index used to collapse them in the table. */
    appendSet({ id, name, weight: extraWeight, reps: extraReps }, activeDay, day.title);
    setExtraReps('');
  }

  /** ONE ADDED SET: listed on the page and sent, from the extras box, the quick log, Free, Home and Stations.
   *  One function since 2026-12-21, so no caller can send a set the list does not show or leave out its time. */
  function appendSet(e: { id: string; name: string; weight: string; reps: string }, dayKey: string, dayTitle: string) {
    const key = appendKey(e.id);
    const entry: ExtraEntry = { ...e, key };
    addedRef.current.set(key, { entry, landed: null });
    setExtraLog((prev) => [...prev, entry]);
    void write(key, '/gym/api/set', {
      date, day: dayKey, dayTitle,
      /* `offPlan: true` is what routes this to the append and stamps `off_plan`, which the store's
         overwrite guard compares. Without it a card write could take this row. */
      exerciseId: e.id, exerciseName: e.name, offPlan: true,
      weight: e.weight === '' ? null : Number(e.weight),
      reps: e.reps === '' ? null : Number(e.reps),
    });
  }

  /** TAKES BACK ONE EXTRA SET (his #106, 2026-12-11: "how do i edit one that I added already that 36 24
   *  is duplicated"). To edit one he removes it and adds it again; the box is refilled with its numbers.
   *  The server deletes the newest row with this lift and these numbers (deleteOffPlanSet), so the add of
   *  that same set still on its way is awaited first: a delete that overtook its insert would find
   *  nothing, and the set would come back on the next reload. */
  /* A NAME AND REPS (2026-12-20 audit: a name alone, reps -3, reps 1000 and 0 kg x 5 all went in). Reps, or
     seconds on a timed lift, 1 to 600; the weight nothing or up to 1000 (the route refuses more). A weight
     alone was enough until 2026-12-21: an add leaves the weight in the box, so a second tap logged a set
     with no reps. None of his 81 extras was ever logged without them. */
  const numOk = (v: string, lo: number, hi: number) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi;
  const extraOk = !!extraName.trim()
    && (extraWeight.trim() === '' || numOk(extraWeight, 0, 1000))
    && numOk(extraReps, 1, 600);

  const extraBusy = extraTouched && !!(extraName.trim() || extraWeight.trim() || extraReps.trim());

  async function removeExtra(i: number) {
    const e = extraLog[i];
    if (!e) return;
    setRmArmed(null);
    setExtraLog((prev) => prev.filter((_, j) => j !== i));
    /* Never over something half typed (2026-12-21); the button says which it will do. */
    if (!extraBusy) {
      setExtraName(e.name);
      setExtraPick({ id: e.id, name: e.name });
      setExtraWeight(e.weight);
      setExtraReps(e.reps);
    }
    await takeBack(e);
  }

  /** The server half of taking a set back, shared by the extras list and the Home tab. */
  async function takeBack(e: ExtraEntry) {
    /* BY ITS KEY, since 2026-12-21: this set and no other, however often the request is repeated. An add still
       waiting for signal is not owed any more; its delete goes anyway, in case the add did land and only its
       answer was lost, and never ahead of an add on its way. */
    if (e.key) {
      const key = e.key;
      takenRef.current.add(key);
      addedRef.current.delete(key);
      settle(key);
      void write(`rmextra:${date}:${key}`, '/gym/api/set', { date, exerciseId: e.id, removeOffPlan: true, removeKey: key }, inflightRef.current.get(key));
      return;
    }
    const adds = [...inflightRef.current.entries()].filter(([k]) => k.startsWith(`extra:${date}:${e.id}:`)).map(([, p]) => p);
    await Promise.allSettled(adds);
    /* An add still queued from offline goes first; if it cannot, this remove queues behind it (the
       queue replays in order), so the pair still lands as add-then-remove. */
    if ([...pendingRef.current.keys()].some((k) => k.startsWith(`extra:${date}:${e.id}:`))) await retryPending();
    void write(`rmextra:${date}:${e.id}:${Date.now()}`, '/gym/api/set', {
      date, exerciseId: e.id, removeOffPlan: true, fillFor: e.fillFor ?? null,
      weight: e.weight === '' ? null : Number(e.weight),
      reps: e.reps === '' ? null : Number(e.reps),
    });
  }

  /** The catalogue's id for a name he picked, case aside; a slug of what he typed when the catalogue
   *  does not know it. The catalogue id is what lines a free set up with every other set of that lift,
   *  so his rows before the pool feed the next programmed suggestion for that lift too. */
  function extraIdFor(name: string): string {
    const hit = extraSuggestions.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
    return hit ? hit.id : name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  /* One card per exercise: everything off-plan logged today (in the order he did it), then anything
     picked and not lifted yet. */
  const freeCards = useMemo(() => {
    const out: { id: string; name: string }[] = [];
    const seen = new Set<string>();
    for (const e of [...extraLog, ...freeAdded]) {
      if (seen.has(e.id) || isHomeId(e.id)) continue;
      seen.add(e.id);
      out.push({ id: e.id, name: e.name });
    }
    return out;
  }, [extraLog, freeAdded]);
  const freeKey = freeCards.map((c) => c.id).join(',');

  /* HIS LAST SESSION OF EACH, for the ghost. The plan route's history read, which stops before
     today, so "last" is never the set he just did. Only `last` is used: a free day has no rep target
     to progress toward, so it offers what he did, and he types over it. */
  useEffect(() => {
    if (!free || !freeCards.length) return;
    let cancelled = false;
    postJson('/gym/api/plan', { date, exercises: freeCards.map((c) => ({ id: c.id })) })
      .then((data) => {
        if (cancelled) return;
        const byId: Record<string, LastSession | null> = {};
        for (const ex of data.exercises || []) byId[ex.id] = ex.last ?? null;
        setFreeLast((prev) => ({ ...prev, ...byId }));
        planRead('free', false);
      })
      .catch(() => { if (!cancelled) planRead('free', true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [free, freeKey, planNonce]);

  function addFreeCard() {
    const name = freePick.trim();
    if (!name) return;
    const picked = freePickHit && freePickHit.name === name ? freePickHit : null;
    const hit = picked ?? extraSuggestions.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const id = picked ? picked.id : extraIdFor(name);
    setFreeAdded((prev) => (prev.some((p) => p.id === id) ? prev : [...prev, { id, name: hit ? hit.name : name }]));
    setFreePick('');
    setFreePickHit(null);
  }

  /** TAKES BACK ONE FREE SET (2026-12-20 audit): the extras list could since 12-18 (his #106), the Free
   *  tab could not. The numbers go back into that card's boxes, the same "edit = take out, retype" as there. */
  const freeBusy = (cardId: string) => !!(freeIn[cardId]?.weight || freeIn[cardId]?.reps);
  async function removeFree(cardId: string, nth: number) {
    const idx = extraLog.map((e, i) => ({ e, i })).filter(({ e }) => e.id === cardId)[nth]?.i;
    const e = idx == null ? null : extraLog[idx];
    if (idx == null || !e) return;
    setFreeRmArmed(null);
    setExtraLog((prev) => prev.filter((_, j) => j !== idx));
    if (!freeBusy(cardId)) setFreeIn((prev) => ({ ...prev, [cardId]: { weight: e.weight, reps: e.reps } }));
    await takeBack(e);
  }

  /** What an empty box on a free card shows: the set he just did of it, or failing that the heaviest
   *  set of his last session of it. '' when there is nothing. */
  function freeGhost(id: string, field: 'weight' | 'reps'): string {
    const today = extraLog.filter((e) => e.id === id);
    const prevToday = today[today.length - 1];
    if (prevToday) return prevToday[field];
    const sets = (freeLast[id]?.sets ?? []).filter((s) => (s.reps ?? 0) > 0);
    if (!sets.length) return '';
    const top = sets.reduce((a, b) => ((b.weight ?? 0) > (a.weight ?? 0) ? b : a));
    const v = top[field];
    return v != null ? String(v) : '';
  }

  /** "32 kg × 8", the heaviest set of a past session, for the card's heading line. */
  function freeGhostFromLast(last: LastSession): string | null {
    const sets = last.sets.filter((s) => (s.reps ?? 0) > 0);
    if (!sets.length) return null;
    const top = sets.reduce((a, b) => ((b.weight ?? 0) > (a.weight ?? 0) ? b : a));
    return top.weight != null && top.weight > 0 ? `${top.weight} ${U} × ${top.reps}` : `${top.reps}`;
  }

  /** One set on a free card, appended like any off-plan set and filed under FREE_DAY, so it never
   *  moves the rotation. A box left empty takes its ghost, the same contract as a tick on a card. */
  function logFree(card: { id: string; name: string }) {
    const typed = freeIn[card.id] ?? { weight: '', reps: '' };
    const weight = typed.weight !== '' ? typed.weight : freeGhost(card.id, 'weight');
    const reps = typed.reps !== '' ? typed.reps : freeGhost(card.id, 'reps');
    if (weight === '' && reps === '') return;
    /* The same bounds as the extra box (2026-12-20 audit). */
    /* Said out loud, never a silent return (2026-12-20 adversary): he would believe it was logged. */
    if ((weight !== '' && !numOk(weight, 0, 1000)) || (reps !== '' && !numOk(reps, 1, 600))
      || (!numOk(reps, 1, 600) && !numOk(weight, 0.5, 1000))) { setRefusal('refused'); return; }
    appendSet({ id: card.id, name: card.name, weight, reps }, FREE_DAY, 'Free');
    setFreeIn((prev) => ({ ...prev, [card.id]: { weight: '', reps: '' } }));
  }

  /** One set from a station. Reps only, with the gear in the name: see the top of lib/gym/stations.ts
   *  for why no weight is written. */
  function logStation(ex: StationExercise, station: Station, reps: string) {
    appendSet({ id: logId(ex), name: logName(ex, station), weight: '', reps }, FREE_DAY, 'Stations');
  }

  /** One home set: reps, seconds or trips in the reps column, no weight (src/lib/gym/home.ts). */
  function logHome(m: HomeMove, reps: string) {
    appendSet({ id: m.id, name: m.name, weight: '', reps }, FREE_DAY, 'Home');
  }
  async function undoHome(m: HomeMove) {
    const i = extraLog.findLastIndex((e) => e.id === m.id);
    const e = extraLog[i];
    if (!e) return;
    setExtraLog((prev) => prev.filter((_, j) => j !== i));
    await takeBack(e);
  }
  /* His last session of each home move, read when the tab opens. Stops before today, like the free cards. */
  const [homeLast, setHomeLast] = useState<Record<string, HomeLast | null>>({});
  useEffect(() => {
    if (!home) return;
    let cancelled = false;
    postJson('/gym/api/plan', { date, exercises: ALL_HOME_MOVES.map((m) => ({ id: m.id })) })
      .then((data) => {
        if (cancelled) return;
        const byId: Record<string, HomeLast | null> = {};
        for (const ex of (data.exercises || []) as { id: string; last: LastSession | null }[]) {
          const reps = (ex.last?.sets ?? []).map((s) => s.reps ?? 0).filter((n) => n > 0);
          byId[ex.id] = ex.last && reps.length ? { date: ex.last.date, reps } : null;
        }
        setHomeLast(byId);
        planRead('home', false);
      })
      .catch(() => { if (!cancelled) planRead('home', true); });
    return () => { cancelled = true; };
  }, [home, date, planNonce, planRead]);
  /* What the gym-day tabs list as extra work. A home set is not part of that day's gym session, and
     neither is a Stations set (`st-`, 2026-12-20 audit: one showed under "Extra today" on a gym tab). */
  const gymExtra = extraLog.map((e, i) => ({ ...e, i })).filter((e) => !isHomeId(e.id) && !e.id.startsWith('st-'));

  /* ---- THE QUICK LOG, since 2026-12-03 ----
   *
   * His words that day: "because it's so damn hard for me to, in the UX UI, swap an exercise, then I
   * just find myself taking notes ... I just have to do it fast so I don't lose time." The gym decides
   * what is free; the plan cannot know. So he types what he did the way he already writes notes
   * ("bb row 60x8x3 with goblet db 30x10x3"), the page shows how it read it, and one tap logs it:
   *
   *   a lift on a card today          fills that card's next empty sets, ticked
   *   an alternative on a card        swaps the card to it (only while the card is empty), then fills it
   *   anything else he names          an off-plan set, exactly like the "Did something else" box
   *   a line it cannot read           saved as a note, the thing that happened before this existed
   *
   * Every row goes through `write`, so the offline queue and the 401 handling cover it. */
  const [quick, setQuick] = useState('');
  /* Ranks ids for a tie: on today's card (or its alternatives) first, then the week. Shared by the
     preview and by "Same again", so the box text reads back exactly as it was built. */
  const quickPrefer = useMemo(() => quickPreferFor(program.days, activeDay), [program, activeDay]);
  useEffect(() => { quickPreferRef.current = quickPrefer; }, [quickPrefer]);
  const quickLines = useMemo(() => {
    if (!quick.trim()) return [];
    return parseQuickLog(quick, quickIndex, quickPrefer);
  }, [quick, quickIndex, quickPrefer]);

  /* A LINE THAT GOES PAST THE CARD SAYS SO in the preview (2026-12-03 adversary): with every set on the
     card already logged, "rdl 80x8x3" adds sets 4 to 6. He may have done more, or be logging the same
     sets twice; he is the one who knows, so the preview tells him before he taps. Counts only the card
     the line would fill (the lift itself on the card, today's swaps included). */
  function overCard(id: string, adding: number): string {
    for (const b of blocks) for (const e of b.exercises) {
      if (!e.log || effOf(e).id !== id) continue;
      const have = (sets[id] ?? []).filter(performed).length;
      return have > 0 && have + adding > e.sets ?` (already ${have} logged, makes ${have + adding})` : '';
    }
    return '';
  }

  /** A NOTE LEAVES ITS BOX WHEN IT LANDS, whichever send carried it: a tap, a Finish or a retry. Only the words
   *  that were sent: what he added since stays in the box, on this card or on one he has left (2026-12-21: the
   *  box closed on landing and took them with it), and another card's note is not touched. */
  function noteLanded(key: string, sent: string) {
    const box = Object.keys(drafts.current).find((b) => drafts.current[b]?.key === key);
    const d = box === undefined ? undefined : drafts.current[box];
    if (box === undefined || !d) return; // a quick-log line, or a note from before a reload: no box holds it
    const first = !d.landed;
    d.landed = true;
    /* Its box holds nothing more: that note is closed, and the next one is another note even if it starts with
       the same words. */
    const slotOf = box.split(':')[1] ?? '';
    const now = box === '' ? note : exNoteOpen === slotOf ? exNoteBody : exNoteDrafts.current[slotOf] ?? '';
    if (now.trim() === sent || !now.trim()) delete drafts.current[box];
    if (box === '') {
      setNote((cur) => (cur.trim() === sent ? '' : cur));
      if (first) setNotesSaved((n) => n + 1);
      return;
    }
    const slot = slotOf;
    if (first) setExNoteSent((prev) => ({ ...prev, [slot]: (prev[slot] ?? 0) + 1 }));
    if (exNoteDrafts.current[slot]?.trim() === sent) delete exNoteDrafts.current[slot];
    if (exNoteOpen === slot && exNoteBody.trim() === sent) {
      setExNoteBody('');
      setExNoteKind(null);
      setExNoteOpen(null);
    }
  }

  /** A REFUSED SET, WRITTEN DOWN in the notes of the day it was done (see the 409 branch of `sendNow`). One key per
   *  refused tap, so it is one note however often that set is sent. */
  function noteDown(p: PendingWrite, held: { weight: number | null; reps: number | null } | null) {
    const b = p.body as { date?: string; day?: string | null; dayTitle?: string | null; exerciseId?: string; exerciseName?: string; setIdx?: number; weight?: number | null; reps?: number | null; loggedAt?: string };
    const nums = (x: { weight?: number | null; reps?: number | null }) =>
      [x.weight != null ? `${x.weight} kg` : '', x.reps != null ? String(x.reps) : ''].filter(Boolean).join(' x ') || 'done, no numbers';
    void write(`note:${p.key}:${p.at ?? b.loggedAt ?? ''}`, '/gym/api/note', {
      date: b.date, day: b.day ?? null, dayTitle: b.dayTitle ?? null, exerciseId: b.exerciseId,
      body: `${b.exerciseName ?? b.exerciseId} set ${b.setIdx}: ${nums(b)}. Not saved on its card, which already had ${held ? nums(held) : 'a set'}.`,
    });
  }
  useEffect(() => { noteLandedRef.current = noteLanded; noteDownRef.current = noteDown; });

  /** Sends the note. The box empties only when it lands (`noteLanded`), so one still waiting stays on screen too;
   *  every send of it goes out under the draft's key, so it is one note (`draftKey`). */
  async function saveNote() {
    const body = note.trim();
    if (!body) return;
    await write(draftKey('', body), '/gym/api/note', {
      date, day: activeDay, dayTitle: day.title, body,
    });
  }

  /** A note written FROM an exercise card, carrying that exercise's id and, if he tapped one, a kind.
   *
   *  Same `write` as everything else on this page, so it inherits the offline queue and the 401
   *  handling: a note about a machine that was taken, written in a basement with no signal, is
   *  retried rather than lost.
   *
   *  `openId` is the SLOT id and `exerciseId` is what actually filled it, which differ after a swap.
   *  Both are needed and they are not interchangeable: the panel has to close on the card he opened,
   *  and the note has to name the lift he actually did. Getting this backwards is how four of the
   *  five defects found on 2026-08-14 happened, all of them in swap handling.
   *
   *  The body is NOT cleared on failure, for the same reason the end-of-session box is not: the
   *  input is the only copy. */
  async function saveExerciseNote(openId: string, exerciseId: string) {
    const body = exNoteBody.trim();
    if (!body) return;
    /* Its kind too is what it was at the tap: he may be choosing one on the next card when this lands. */
    const kind = exNoteKind;
    await write(draftKey(`${activeDay}:${openId}:${exerciseId}`, body), '/gym/api/note', {
      date, day: activeDay, dayTitle: day.title, body,
      exerciseId, kind,
    });
    /* "Skipped it" SKIPS IT, since 2026-12-05. On 12-04 he wrote that the pull-up station was
       missing and ticked the card's three sets anyway, so 0 kg pull-ups he never did went into the
       log. A note of kind "skipped" on a card with nothing logged folds the card, as the skip link
       does (undo on the folded card). Whether the note landed or only queued (offline, locked): the
       skip lives on this device and does not wait for the server. */
    if (kind === 'skipped' && !slotHasSets(openId)) setSkip(openId, true);
  }

  /* A DRAFT SURVIVES OPENING ANOTHER CARD'S NOTE (2026-12-20 audit: the text typed on card 1 was gone
     when card 2's box opened). One box open at a time still; each card keeps what was typed in it. */
  const exNoteDrafts = useRef<Record<string, string>>({});
  function toggleExNote(slotId: string) {
    if (exNoteOpen) exNoteDrafts.current[exNoteOpen] = exNoteBody;
    setExNoteOpen((cur) => (cur === slotId ? null : slotId));
    setExNoteKind(null);
    setExNoteBody(exNoteOpen === slotId ? '' : exNoteDrafts.current[slotId] ?? '');
  }

  /** The box a tick still needs, with the cursor put in it, or false when the set can be saved. No weight, no
   *  tick (below); no reps, no tick either since 2026-12-21: with nothing suggested, a tick saved "done" with
   *  no reps, a row neither the log nor progression can read. The rest-fill rows had neither rule. */
  function missingNumber(id: string, idx: number, entry: SetEntry, weighted: boolean): boolean {
    const box = weighted && entry.weight === '' ? 'weight' : entry.reps === '' ? 'reps' : null;
    if (box) document.querySelector<HTMLInputElement>(`[data-${box}-for="${id}:${idx}"]`)?.focus();
    return box !== null;
  }

  /* A TICK ACCEPTS THE GHOST. Un-ticking keeps the numbers: they are his now, and clearing them would
     make an accidental double tap cost him the set. */
  function toggleDone(slotId: string, eff: Exercise, idx: number) {
    const cur = getSet(eff.id, idx);
    const entry = cur.done
      ? { ...cur, done: false }
      : { ...commitGhosts(eff.id, idx, cur, plan[eff.id]?.suggestion, !eff.bodyweight), done: true };
    /* NO WEIGHT, NO TICK. After a swap to a lift with no history there is no ghost, and the tick wrote
       a set with no weight: a row progression can never build on (2026-12-03 phone audit, the Hack
       Squat). The tap puts him in the weight box instead. */
    if (entry.done && missingNumber(eff.id, idx, entry, !eff.bodyweight)) return;
    updateSet(eff.id, idx, entry);
    autosave(slotId, eff, idx, entry);
    if (entry.done) startTimer(eff.name, restSeconds(eff.rest));
  }

  /* ---- FILLING A REST -------------------------------------------------------------------------
   *
   * Three functions and no cleverness. `chooseFill` puts a partner in a block, `clearFill` takes it
   * out, and `fillSets` is how many rows it draws.
   *
   * NOTHING IS WRITTEN UNTIL HE LOGS A SET. Picking a partner changes what is on screen and touches
   * no table, which is the honest model: choosing is not doing, and a rest he picked something for
   * and then skipped should leave no trace claiming otherwise. The first typed number writes the
   * row, `fill_for` and all, through the same queue-and-retry path as every other set here. */
  function chooseFill(key: string, cand: FillCandidate) {
    setFills((prev) => ({ ...prev, [key]: cand }));
    setFillOpen(null);
    setFillQuery('');
  }

  /* CLEARING IS ONLY OFFERED WHILE NOTHING IS LOGGED, and the guard is in the render rather than
   * here, because this also has to be able to remove a partner whose rows exist: it deletes nothing
   * from the database, so the sets stay and would come back on the next reload. A control that
   * looks like it deleted his work and did not is worse than no control. */
  function clearFill(key: string) {
    setFills((prev) => { const n = { ...prev }; delete n[key]; return n; });
    setFillOpen(null);
  }

  /* THREE, or however many rows the log already holds. Three because every block in the week is
     three sets since his note #46 ("Why are there 2 sets of anything that's stupid"), and matching
     the lead lift is what makes it a superset rather than a thing done afterwards. */
  function fillSets(id: string): number {
    return Math.max(3, sets[id]?.length ?? 0);
  }
  /** Every exercise id currently filling a rest today. Read by the swap pickers so an alt that is a
   *  live fill cannot also be swapped in. */
  const fillIdsNow = new Set(Object.values(fills).map((f) => f.id));
  /** Every exercise id EFFECTIVE on this day right now: each slot, or the alt swapped into it. Read by
   *  the swap chips and the fill list. On Session A the front squat, reverse lunge and walking lunge
   *  are alternatives on two blocks, and offering one on the second card while the first was already
   *  doing it put two cards on one (date, exercise, set) key, each writing the other's rows. */
  const effIdsNow = new Set(blocks.flatMap((b) => b.exercises.map((e) => effOf(e).id)));
  /** Every id already logged as an extra lift today. Its rows are off_plan, so a card swapped onto the
   *  same id would write into rows the server refuses to cross (409) and the card set would not save.
   *  Not offered as a chip for that reason (2026-12-04 audit). */
  const extraIdsNow = new Set(extraLog.map((x) => x.id));
  /** Can this id go onto a card right now: not on another card, not filling a rest, not an extra. */
  const freeForCard = (id: string) => !effIdsNow.has(id) && !fillIdsNow.has(id) && !extraIdsNow.has(id);
  /* THE CATCH-ALL, since 2026-12-04. A card names its slot and that slot's alternatives ("Logged as"),
     but a set logged under a lift that is no longer an alternative of any slot on this tab (the week
     was rebuilt under a logged session) was on no card, in no list. Every performed card row of this
     tab that nothing else draws is listed under the quick log. */
  const familyIds = new Set(blocks.flatMap((b) => b.exercises.flatMap((e) => [e.id, ...(e.alts ?? []).map((a) => a.id)])));
  const unshownIds = sessionRead !== 'ready' ? [] : Object.keys(sets).filter((id) => (sets[id] ?? []).some(performed)
    && !otherDayIds.has(id) && !familyIds.has(id) && !fillIdsNow.has(id) && !extraIdsNow.has(id)
    && (typedDay[id] == null || typedDay[id] === activeDay));

  /* WHERE EACH QUICK-LOG LINE WILL GO, worked out once and used twice: the preview prints it and
     `logQuick` executes it, so what he reads before tapping is what gets written. The 2026-12-03 phone
     audit found the preview silent on this: "lat pulldown 50x10x3" swapped the Assisted Pull-Up card on
     Upper 2 and "Same again" swapped Back Squat to the goblet squat, and nothing on screen said so.

     PER-SUBMIT STATE, since the 2026-12-03 adversary review. `sets` and `swaps` are this render's, and
     nothing re-renders between two lines of one submit: "leg press 60x8x3, leg press 80x6x2" started
     both lines at set 1 and the second overwrote the first. Every card swapped by an earlier line is
     tracked here instead. */
  type QuickDest =
    | { kind: 'note' }
    | { kind: 'card'; slot: Exercise; eff: Exercise; alt: Alt | null }
    | { kind: 'extra' };
  const quickPlan: QuickDest[] = (() => {
    const claimed = new Set<string>();
    const swappedNow = new Map<string, { slot: Exercise; eff: Exercise }>();
    return quickLines.map((ln): QuickDest => {
      if (!ln.ok || !ln.match) return { kind: 'note' };
      const id = ln.match.id;
      const done = swappedNow.get(id);
      if (done) return { kind: 'card', ...done, alt: null };
      for (const b of blocks) for (const e of b.exercises) {
        if (e.log && effOf(e).id === id) return { kind: 'card', slot: e, eff: effOf(e), alt: null };
      }
      for (const b of blocks) for (const e of b.exercises) {
        if (!e.log || swaps[e.id] || claimed.has(e.id)) continue;
        const alt = (e.alts ?? []).find((a) => a.id === id);
        if (!alt || (sets[e.id] ?? []).some(performed) || !freeForCard(alt.id)) continue;
        claimed.add(e.id);
        const eff = effectiveExercise(e, alt);
        swappedNow.set(alt.id, { slot: e, eff });
        return { kind: 'card', slot: e, eff, alt };
      }
      return { kind: 'extra' };
    });
  })();

  /** The preview's few words on where a line lands. */
  function quickWhere(i: number, adding: number): string {
    const d = quickPlan[i];
    if (!d || d.kind === 'note') return '';
    if (d.kind === 'extra') return ' · extra lift';
    if (d.alt) return ` · in place of ${d.slot.name}`;
    return overCard(d.eff.id, adding);
  }

  /* "Logged 6 sets" beside the button for a few seconds, because the sets may land a card or five
     screens away and the box clearing is the only other sign anything happened. */
  const [quickDone, setQuickDone] = useState<string | null>(null);
  useEffect(() => {
    if (!quickDone) return;
    const t = setTimeout(() => setQuickDone(null), 4000);
    return () => clearTimeout(t);
  }, [quickDone]);

  function logQuick() {
    const toNote: string[] = [];
    /* REFUSED SETS COME BACK TO THE BOX. Card sets go out with `ifEmpty`, so a row another device (or
       a stale tab) already filled is refused rather than overwritten (409). The 409 branch of `sendNow`
       puts each refused set back into this box, for a quick-log write and a replayed queued one alike.
       A write that only queued (offline, locked) is still owed and retried, so nothing comes back. */
    const nextIdx = new Map<string, number>();
    let logged = 0;
    quickLines.forEach((ln, li) => {
      const dest = quickPlan[li];
      if (!dest || dest.kind === 'note' || !ln.match) { toNote.push(ln.raw); return; }
      const id = ln.match.id;
      logged += ln.sets.length;
      if (dest.kind === 'card') {
        if (dest.alt) swapExercise(dest.slot.id, dest.alt);
        const target = { slot: dest.slot, eff: dest.eff };
        const arr = sets[target.eff.id] ?? [];
        let idx = nextIdx.get(target.eff.id) ?? 0;
        for (const s of ln.sets) {
          while (performed(arr[idx])) idx++;
          const entry: SetEntry = { weight: s.weight == null ? '' : String(s.weight), reps: s.reps == null ? '' : String(s.reps), done: true };
          updateSet(target.eff.id, idx, entry);
          void autosave(target.slot.id, target.eff, idx, entry, undefined, true);
          idx++;
        }
        nextIdx.set(target.eff.id, idx);
        return;
      }
      for (const s of ln.sets) {
        appendSet({ id, name: ln.match.name, weight: s.weight == null ? '' : String(s.weight), reps: s.reps == null ? '' : String(s.reps) }, activeDay, day.title);
      }
    });
    if (toNote.length) {
      /* HIS WORDS, NOT THE PARSER'S (2026-12-04). `raw` is the normalised text (lowercased, "kg" gone,
         "60 x 8" collapsed), and that is what the note used to save. Each line he typed that holds an
         unread piece goes to the note as he typed it; a piece no single line accounts for (merged
         across lines) falls back to its normalised text, so nothing is dropped. */
      const own = quick.split('\n').map((s) => s.trim()).filter(Boolean);
      const body: string[] = [];
      for (const raw of toNote) {
        /* Only a line he typed that goes to the note WHOLE. "bb row 60x8x3 with sl rdl 16x8x3" logs the row;
           saving the typed line would put the logged row in the note too, and notes get filled into
           sets later, so it could be logged twice (12-04 review). Such a piece keeps its own text. */
        const src = own.find((l) => {
          const pieces = parseQuickLog(l, quickIndex, quickPrefer);
          return pieces.some((x) => x.raw === raw) && pieces.every((x) => !x.ok || !x.match);
        });
        const line = src ?? raw;
        if (!body.includes(line)) body.push(line);
      }
      void write(noteKey(), '/gym/api/note', {
        date, day: activeDay, dayTitle: day.title, body: body.join('\n'),
      });
    }
    setQuick('');
    /* The refused set the notice sent him here for is on its way as the next one: the notice is done. */
    setRefusal((cur) => (cur === 'conflict-back' ? null : cur));
    setQuickDone(`Logged ${logged} set${logged === 1 ? '' : 's'}${toNote.length ? `, ${toNote.length} to notes` : ''}`);
  }



  /* THE ONE HINT, on the first lift that has a suggestion and no set done yet. Once per page, not
     per card: it teaches the tick, and ten copies of it would be the wall of text note #12 asked to
     remove. When every suggested lift has a set in it, it is gone. */
  const hintSlot = (() => {
    for (const b of blocks) {
      for (const e of b.exercises) {
        if (!e.log) continue;
        const eff = effOf(e);
        if (!plan[eff.id]?.suggestion) continue;
        if ((sets[eff.id] ?? []).some(performed)) continue;
        return e.id;
      }
    }
    return null;
  })();

  function persistSwaps(next: Record<string, Alt>) {
    try {
      if (Object.keys(next).length) localStorage.setItem(swapKey(date), JSON.stringify(next));
      else localStorage.removeItem(swapKey(date));
    } catch { /* see the restore above */ }
  }

  function swapExercise(originalId: string, alt: Alt) {
    tappedRef.current.set(originalId, Date.now());
    setSwaps((prev) => { const n = { ...prev, [originalId]: alt }; persistSwaps(n); return n; });
  }
  function revertSwap(originalId: string) {
    tappedRef.current.set(originalId, Date.now());
    setSwaps((prev) => { const n = { ...prev }; delete n[originalId]; persistSwaps(n); return n; });
  }
  /* SKIP A CARD (audit proposal 7, 2026-12-04). It folds to one line and leaves the count, the rest
     bar's "Next" and the Finish label, so the page stops asking for a lift he is not doing. Offered only
     on a card with no performed set, so nothing logged is ever folded away; a set written for a
     skipped card (the quick log) unskips it. */
  const skipId = (slotId: string) => `${activeDay}:${slotId}`;
  /** Any performed set under the slot or any of its alternatives. A card with one is never folded:
   *  after a chip the card shows the alt, and the slot's own sets would have folded with it. */
  const slotHasSets = (slotId: string) => {
    const ex = blocks.flatMap((b) => b.exercises).find((e) => e.id === slotId);
    return [slotId, ...(ex?.alts ?? []).map((a) => a.id)].some((id) => (sets[id] ?? []).some(performed));
  };
  /** Folded on screen and out of the count: skipped, and nothing logged under the slot. One rule for
   *  the card, the count and the rest bar. */
  const isSkipped = (slotId: string) => skipped.includes(skipId(slotId)) && !slotHasSets(slotId);
  function setSkip(slotId: string, on: boolean) {
    const id = skipId(slotId);
    setSkipped((cur0) => {
      /* Stored skips for the date first: one tapped before the session read returns must not write
         over the others in storage. */
      let stored: string[] = [];
      try { stored = (JSON.parse(localStorage.getItem(skipKey(date)) || '[]') as unknown[]).filter((x): x is string => typeof x === 'string'); } catch { /* none */ }
      const cur = [...new Set([...stored, ...cur0])];
      const n = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
      try {
        if (n.length) localStorage.setItem(skipKey(date), JSON.stringify(n));
        else localStorage.removeItem(skipKey(date));
      } catch { /* a lost skip costs a scroll, nothing more */ }
      return n;
    });
  }

  /* A JUMP SET IS NOT A LIFTING SET, AND THIS COUNTED THEM TOGETHER UNTIL 2026-09-01.
   *
   * His ruling, in his words: "i dont think primers should count towards whatever the sum es because
   * 5 set of 3 jumps does not wgiht the same or more than 3 sets of sauts or bench press".
   *
   * He is right, and it was distorting the headline the page opens with. Monday read "23 sets" and
   * five of those were box jumps: three reps, no load, a few seconds of work. Reported as one number
   * it made the day look a fifth bigger than the lifting in it, and it made the whole week look like
   * 98 sets when 93 of them were lifting.
   *
   * So `total` is LIFTING sets and primers are counted separately. `role: "primer"` is the flag, which
   * is already on the block and already exempt from the fresh-slot rule in gym-order.mjs for the same
   * underlying reason: a jump is a different kind of thing, done first, for a different purpose. */
  const totals = useMemo(() => {
    let total = 0, done = 0, primer = 0, primerDone = 0;
    for (const b of blocks) {
      const isPrimer = b.role === 'primer';
      for (const ex of b.exercises) {
        if (!ex.log) continue;
        const eff = effOf(ex);
        if (isSkipped(ex.id)) continue;
        let d = 0;
        for (let i = 0; i < eff.sets; i++) if (performed(getSet(eff.id, i))) d++;
        /* SETS NAMED "Logged as X" ON THIS CARD COUNT (2026-12-20 audit): a squat set ticked before a swap
           to the front squat left the count at 0/24 while the card showed it. Same family filter as the
           card's own "Logged as" line, capped at the card's sets. */
        for (const f of [ex.id, ...(ex.alts ?? []).map((a) => a.id)]) {
          if (f === eff.id || effIdsNow.has(f) || fillIdsNow.has(f) || otherDayIds.has(f)) continue;
          d += (sets[f] ?? []).filter(performed).length;
        }
        d = Math.min(d, eff.sets);
        if (isPrimer) { primer += eff.sets; primerDone += d; }
        else { total += eff.sets; done += d; }
      }
    }
    return { total, done, primer, primerDone };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, sets, swaps, skipped, activeDay, otherDayIds, effIdsNow, fillIdsNow]);

  /* A DAY DONE THIS ROUND OPENS FOLDED (2026-12-10). His words: "I could see all the other sessions,
     sets and logs ... it makes me feel like they have not been completed." Not today's session, not
     once anything is logged on this tab today, not after "Open the cards". */
  const doneHere = doneDays[activeDay];
  const folded = !aside && !!doneHere && activeDay !== nextUp.todayDay && !unfolded.has(activeDay)
    && totals.done === 0 && totals.primerDone === 0 && gymExtra.length === 0;

  /* "Session saved." is a claim about the database, so it is only allowed once the database has
   * agreed. Sets owed from earlier in the session go first: finishing a session whose sets never
   * landed would record an empty workout and call it done.
   *
   * Three things this has to get right, all of them found by an adversarial pass on 2026-08-14
   * after the first version shipped:
   *
   *  - A refused finish must CHANGE something on screen. The first version returned silently when
   *    the queue would not flush, so with three sets owed a tap re-sent them, they were refused
   *    again, and the page was byte-identical before and after. A button that does nothing visible
   *    is the same lie as a button that claims success.
   *  - A finish that lands LATER, through the banner's unlock, is still a finish. Otherwise the
   *    session is recorded, the screen says nothing, and he presses Finish again.
   *  - It must not post twice. `finishLanded` is set by `write` itself on the finish key, so a
   *    finish that went out as part of a queue flush is not re-sent here. */
  async function flushAndFinish(status: 'finished' | 'cutshort' = 'finished', forDay: string = activeDay): Promise<boolean> {
    /* ONE FINISH AT A TIME (2026-12-04 adversary): a second tap during the wait below sent a second
       ending on the same key. The buttons are disabled while this runs. */
    if (finishingRef.current) return false;
    finishingRef.current = true;
    setFinishing(true);
    try {
      return await finishNow(status, forDay);
    } finally {
      finishingRef.current = false;
      setFinishing(false);
    }
  }
  async function finishNow(status: 'finished' | 'cutshort', forDay: string): Promise<boolean> {
    finishWantedRef.current = { day: forDay, status };
    /* THE NEWEST PRESS WINS OVER A QUEUED ONE: an offline "Ran out of time" still owed would replay in
       retryPending below and land first, and the server keeps the first ending. Not yet sent, so it is
       simply replaced by this one. */
    const owed = `finish:${date}:${forDay}`;
    settle(owed);
    /* A NOTE TYPED AND NOT SAVED GOES WITH THE FINISH, since 2026-10-11. He wrote his last note of
       the session, tapped Finish a thumb's width below Save note, and the note never left the phone:
       "I thought by finishing it would save since the buttons are so close". Finishing is the end of
       the session, so everything typed into it is sent. It goes like any write and the text stays on
       screen until it lands. Waited for below with the sets, inside the same 8 s (2026-12-21: it was
       waited for on its own, with no limit). */
    if (note.trim()) void saveNote();
    /* SETS STILL ON THE WIRE GO FIRST, since 2026-12-04: a tick and a Finish inside one round trip could
       reach the server in the wrong order (a first set's Finish answered "nothing logged", or the
       session ended before its last set). */
    /* Bounded: a set stuck on a dead connection must not hold Finish forever. After 8 s it goes on,
       and whatever has not landed is still owed, which the next step reports. */
    const settled = await Promise.race([
      Promise.allSettled([...inflightRef.current.values()]).then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 8000)),
    ]);
    /* Still out after 8 s: do not let the finish overtake it. Said at the button; a second tap later
       finishes once it has landed. */
    if (!settled && [...inflightRef.current.keys()].some((k) => !k.startsWith('finish:'))) {
      setFinishBlocked({ day: forDay, reason: 'saving' });
      return false;
    }
    if (pendingRef.current.size > 0 && !(await retryPending())) {
      setFinishBlocked({ day: forDay, reason: lastFailRef.current ?? 'offline' });
      return false;
    }
    if (!finishLandedRef.current.has(forDay)) {
      /* Keyed by day too: two days' finishes owed on one date were one queue entry, and the second
         replaced the first. */
      if (!(await write(`finish:${date}:${forDay}`, '/gym/api/finish', { date, day: forDay, status }))) {
        setFinishBlocked({ day: forDay, reason: lastFailRef.current ?? 'offline' });
        return false;
      }
    }
    setFinishBlocked((cur) => (cur?.day === forDay ? null : cur));
    finishWantedRef.current = null;
    markFinished(forDay);
    return true;
  }

  /* THE LINE UNDER THE FINISH BUTTONS, worded from what actually went wrong. It always blamed the
     lock, including when the phone had no signal and when there was nothing logged to finish. */
  function notFinishedText(reason: string): string {
    if (reason === 'locked') return 'Not finished: this device is locked. Unlock it in the notice at the top and it will finish on its own.';
    if (reason === 'offline') return 'Not finished: no connection. Tap Try again at the top when you have signal.';
    if (reason === 'slow') return 'Not finished: the server did not answer. Tap Try again at the top.';
    if (reason === 'nothing') return 'Not finished: no set is logged for this session yet.';
    if (reason === 'saving') return 'Not finished: something is still saving. Tap Finish again in a moment.';
    if (reason === 'conflict') return 'Not finished: a set was refused. See the notice at the top.';
    return `Not finished: the server refused it (${reason}). Tap Try again at the top.`;
  }

  /* What the banner's retry means depends on how far he had got. If he was only entering sets, send
   * the sets. If he had already asked to finish, finish. */
  async function retryAll(): Promise<boolean> {
    const wanted = finishWantedRef.current;
    /* The refusal is the notice on screen: read now. Under a "not saved" it waits its turn. */
    if (!saveErr) setRefusal(null);
    return wanted ? flushAndFinish(wanted.status, wanted.day) : retryPending();
  }

  /* A LIST OF LISTS since 2026-09-04: the region warm-up, then the posture items, on his ask. */
  const warmupList = ([] as string[]).concat(day.warmup as string | string[])
    .flatMap((k) => (warmups as Record<string, typeof warmups.lower>)[k] ?? []);
  const cooldownList = day.cooldown.map((k) => cooldowns[k]).filter(Boolean) as CooldownItem[];

  /* How to actually run a block, now read from `pairing` rather than the old conflated `type`.
   *
   * The old version had three branches producing two distinct strings: 'superset' and 'pair' both
   * returned the IDENTICAL sentence, and 'main' returned "Do the second between sets of the first",
   * which describes a superset while being the only paired block the UI did not draw a bracket
   * around. He worked that out from the screen on 2026-08-15 without seeing the code: "I also think
   * 2 is a superset. It's just that it doesn't have that line or I have no idea really if it's a
   * superset." He was right, and the fix was the data model, not the CSS. */
  /* ONCE A DAY, since 2026-09-27. Every paired block in the week is 'fill', so the same sentence sat
   * on all eight of them; it is said on the first and the bracket carries it after that.
   *
   * The 'alternate' branch was gone from 2026-09-06 and came back 2026-10-04 with the four-session
   * week, below. */
  const firstFillIdx = blocks.findIndex((b) => b.pairing === 'fill' && b.exercises.length >= 2);
  /* THE 'alternate' BRANCH IS BACK, 2026-10-04: the four-session week pairs two real lifts that take
     turns (bench and row, press and pulldown). Said once a day, on the first such block, like 'fill'. */
  const firstAltIdx = blocks.findIndex((b) => b.pairing === 'alternate' && b.exercises.length >= 2);
  function howToRun(block: { pairing: string; exercises: unknown[] }, bi: number): string | null {
    if (block.exercises.length < 2) return null;
    if (block.pairing === 'alternate') {
      return bi === firstAltIdx ? 'Take turns: a set of the first, rest, a set of the second, rest.' : null;
    }
    /* Added 2026-08-21. Eleven of the thirteen paired blocks were a real lift plus a band, plank,
     * bridge or carry, and this line used to call them supersets. He said they were not, and he was
     * right. This says the true thing, and it is the one instruction on the page that makes the
     * session SHORTER rather than longer: the rest is being spent either way. */
    if (block.pairing === 'fill') {
      return bi === firstFillIdx ? 'Do the second one during the first one’s rest.' : null;
    }
    if (block.pairing === 'sequence') return 'Finish all sets of the first, then start the second.';
    return null;
  }

  return (
    <>
      {/* `data-session` says whether the boxes below show the server's sets yet. The probe waits on
          it before typing, because the inputs are disabled until it is 'ready' or 'failed'. */}
      <div className="tabs" data-session={sessionRead}>
        {DAY_ORDER.map((k) => (
          <button key={k} className={`tab${k === activeDay && !aside ? ' on' : ''}${doneDays[k] && k !== nextUp.todayDay ? ' done' : ''}`} onClick={() => selectDay(k)}>
            {splitName(program.days[k])}
          </button>
        ))}
        <button className={`tab${free && !side ? ' on' : ''}`} onClick={() => { openSide(null); setFree(true); }}>Free</button>
        <button className={`tab${home ? ' on' : ''}`} onClick={() => { setFree(false); openSide('home'); }}>Home</button>
        <button className={`tab${stations ? ' on' : ''}`} onClick={() => { setFree(false); openSide('stations'); }}>Stations</button>
      </div>

      {/* WHAT WENT WRONG, HERE AND FOR EVERY TAB, since 2026-12-21. These sat inside the gym-day block, so on
        * Free, Home, Stations and a folded done day a set the server refused was drawn as logged and nothing
        * on the screen said otherwise. Sticky, because the set he just typed is most of a screen below; not on
        * Stations, where the clock is what sticks. */}
      {(saveErr ?? refusal) && (
        <SaveBlocked
          err={saveErr ?? refusal ?? ''}
          noun="set"
          queued={pendingSets}
          onRetry={retryAll}
          loginHref="/login?to=/gym"
          kept={queueKept ? 'device' : 'screen'}
          sticky={!stations}
        />
      )}
      {sessionRead === 'failed' && (
        <p className="lede read-failed" style={{ marginTop: 6, color: 'var(--destructive)' }}>
          Today&apos;s logged sets did not load.{' '}
          <button type="button" className="swap-revert" onClick={() => { setSessionRead('loading'); setReadNonce((n) => n + 1); }}>
            Load again
          </button>
        </p>
      )}
      {!stations && planErr[home ? 'home' : free ? 'free' : 'day'] && (
        <p className="lede plan-failed" style={{ marginTop: 6, color: 'var(--destructive)' }}>
          Your last numbers did not load.{' '}
          <button type="button" className="swap-revert" onClick={() => setPlanNonce((n) => n + 1)}>
            Load again
          </button>
        </p>
      )}

      {stations && (
        <StationsTab
          date={date}
          nextName={splitName(program.days[nextUp.nextDay])}
          logged={extraLog}
          onLog={logStation}
        />
      )}

      {home && (
        <HomeTab
          nextName={splitName(program.days[nextUp.nextDay])}
          logged={extraLog}
          last={homeLast}
          onLog={logHome}
          onUndo={(m) => void undoHome(m)}
        />
      )}

      {free && !side && (
        <div className="free">
          <div className="count" style={{ marginTop: 22 }}>Free</div>
          {/* THE ONE LINE THAT ANSWERS HIS WORRY, a fact and not a lecture: the programmed session is
              still waiting, by name. Nothing logged on this tab moves it. */}
          <p className="lede" style={{ marginTop: 6 }}>
            Next on the programme: {splitName(program.days[nextUp.nextDay])}.
          </p>
          <div className="extra-row" style={{ marginTop: 16 }}>
            {/* NO <datalist> (2026-12-20 audit): the extra box lost it on 12-18 for his #108 ("I need to
                search fast"), and this box kept it. Same search, same buttons. */}
            <input
              className="extra-name"
              type="search"
              value={freePick}
              onChange={(e) => { setFreePick(e.target.value); setFreePickHit(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') addFreeCard(); }}
              placeholder="Type it: lat pull, curl..."
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <button className="btn" onClick={addFreeCard} disabled={!freePick.trim()}>Add</button>
          </div>
          {(() => {
            const q = freePick.trim();
            if (!q || (freePickHit && freePickHit.name === q)) return null;
            const hits = searchLifts(q, quickIndex, quickPrefer, 6);
            if (!hits.length) return null;
            return (
              <div className="other-pick">
                {hits.map((h) => (
                  <button className="other-opt" key={h.id} onClick={() => { setFreePick(h.name); setFreePickHit({ id: h.id, name: h.name }); }}>
                    {h.name}
                  </button>
                ))}
              </div>
            );
          })()}
          {freeCards.map((card) => {
            const done = extraLog.filter((e) => e.id === card.id);
            const last = freeLast[card.id];
            const lastTop = last ? freeGhostFromLast(last) : null;
            const typed = freeIn[card.id] ?? { weight: '', reps: '' };
            const gw = typed.weight === '' ? freeGhost(card.id, 'weight') : '';
            const gr = typed.reps === '' ? freeGhost(card.id, 'reps') : '';
            return (
              <div className="free-card" key={card.id}>
                <div className="free-head">
                  <span className="fill-name">{card.name}</span>
                  {lastTop && (
                    <span className="quiet tnum">
                      Last {shortDate(last!.date)}: {lastTop}
                    </span>
                  )}
                </div>
                {done.map((s, i) => (
                  <div className="extra-item tnum" key={i}>
                    {i + 1}{'  '}{s.weight ? `${s.weight} ${U}` : ''}{s.weight && s.reps ? ' × ' : ''}{s.reps ? `${s.reps}` : ''}
                    {' · '}
                    {freeRmArmed === `${card.id}:${i}` ? (
                      <>
                        <button className="extra-rm" onClick={() => void removeFree(card.id, i)}>{freeBusy(card.id) ? 'take it out' : 'take it out, numbers back in the box'}</button>
                        {' · '}
                        <button className="extra-rm" onClick={() => setFreeRmArmed(null)}>keep</button>
                      </>
                    ) : (
                      <button className="extra-rm" onClick={() => setFreeRmArmed(`${card.id}:${i}`)}>edit</button>
                    )}
                  </div>
                ))}
                <div className="extra-row">
                  <input
                    className={`extra-num${gw ? ' free-ghost' : ''}`} inputMode="decimal" value={typed.weight}
                    placeholder={gw ? `${gw} ${U}` : U}
                    onChange={(e) => setFreeIn((p) => ({ ...p, [card.id]: { ...typed, weight: e.target.value } }))}
                  />
                  <input
                    className={`extra-num${gr ? ' free-ghost' : ''}`} inputMode="numeric" value={typed.reps}
                    placeholder={gr ? `${gr} reps` : 'reps'}
                    onChange={(e) => setFreeIn((p) => ({ ...p, [card.id]: { ...typed, reps: e.target.value } }))}
                  />
                  <button className="btn" onClick={() => logFree(card)} disabled={!(typed.reps || gr || typed.weight || gw)}>
                    Set {done.length + 1}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!aside && (<>
      <div className="count" style={{ marginTop: 22 }}>{day.title}</div>

      {/* WHAT HE DID LAST TIME, one line, under the title, since 2026-09-06. His words: "I don't
        * understand the point of having session a, session b, session c if I don't even know what I
        * did last session." Until today the only record was a table below the finish button, with a
        * dash in every duration column and three retired session names.
        *
        * The session's CURRENT name, from the key, not the title stamped when it ran; the date, not
        * the weekday, on his ruling; then the heaviest set of each lift in the order he did them.
        * Nothing here is typed and nothing is a claim: it is his own log read back. */}
      {/* Not "Today Lower 2" under the Upper 2 tab (2026-12-03 phone audit): a strip naming today's
          session belongs on that session's tab. "Last time" still shows on every tab, by his ruling. */}
      {lastSession && !(lastSession.date === date && lastSession.day && lastSession.day !== activeDay) && (
        <div className="lasttime">
          {/* "TODAY", NOT "LAST TIME", ON THE DAY HE TRAINED. Found within hours of shipping: he
              finished Session A on 2026-09-06, opened the page, and the strip read "Last time Session A,
              Sep 6" under a tab already showing his sets. He read that as the app not knowing he had
              trained ("theres nothing today, i did a session today"). The most recent session IS
              today's, and the label has to say so. */}
          <span className="lasttime-k">{lastSession.date === date ? 'Today' : 'Last time'}</span>
          {' '}
          {lastSession.day && (lastSession.day in program.days)
            ? splitName(program.days[lastSession.day as DayKey])
            : lastSession.title
              ? splitName({ title: lastSession.title, name: lastSession.title })
              : 'a session'}
          {', '}
          {new Date(`${lastSession.date}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })}
          {lastSession.lifts.length > 0 && (
            <>
              {': '}
              {lastSession.lifts.map((l, i) => (
                <span key={l.id} className="tnum">
                  {i > 0 && ' · '}
                  {l.name}{l.est ? ' ~' : l.weight != null ? ' ' : ''}{l.weight ?? ''}{l.reps != null ? `×${l.reps}` : ''}
                </span>
              ))}
            </>
          )}
        </div>
      )}

      {/* LAST TIME ON THIS DAY, WHAT HE DID INSTEAD, since 2026-12-03. The page adjusts to the gym he
        * actually finds: what he swapped or added the last time he trained this day, and one tap puts it
        * in the quick log to log again or edit. Hidden on the day it happened (it is already logged). */}
      {(() => {
        const ex = dayExtras[activeDay];
        if (folded || !ex || ex.date === date || !ex.lifts.length) return null;
        const text = sameAgainText(ex.lifts.map((l) => ({ id: l.id, name: l.name, sets: l.all })), quickIndex, quickPrefer);
        return (
          <div className="lasttime">
            <span className="lasttime-k">Last {splitName(day)}, instead</span>{' '}
            {ex.lifts.map((l, i) => (
              <span key={l.id} className="tnum">
                {i > 0 && ' · '}
                {l.name}{l.est ? ' ~' : l.weight != null ? ' ' : ''}{l.weight ?? ''}{l.reps != null ? `×${l.reps}` : ''}
              </span>
            ))}
            {' '}
            {text && <button className="swap-toggle" onClick={() => setQuick(text)}>Same again</button>}
          </div>
        );
      })()}

      {folded && doneHere && (
        <div className="done-day">
          <p className="lede">
            Done {shortDate(doneHere.date)}
            {doneHere.status === 'cutshort' ? ', cut short' : ''}
            {' · '}
            <span className="tnum">
              {doneHere.setsPrescribed != null ? `${doneHere.setsLogged}/${doneHere.setsPrescribed}` : doneHere.setsLogged} sets
              {doneHere.extrasLogged > 0 ? ` +${doneHere.extrasLogged}` : ''}
            </span>
            {program.days[nextUp.nextDay] && nextUp.nextDay !== activeDay ? `. Next: ${splitName(program.days[nextUp.nextDay])}.` : '.'}
          </p>
          <button type="button" className="btn done-open" onClick={() => setUnfolded((p) => new Set(p).add(activeDay))}>
            Open the cards
          </button>
        </div>
      )}

      {!folded && (<>
      {/* THE QUICK LOG. Type it like a note; see logQuick for where each line goes. */}
      <div className="extra-box">
        <div className="section-label">Quick log</div>
        <textarea
          className="quick-box"
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          rows={2}
          placeholder="bb row 60x8x3 with goblet 30x10x3"
          autoCapitalize="none"
          spellCheck={false}
        />
        {/* THE BUTTON SITS RIGHT UNDER THE BOX, above the preview (2026-12-04). Below the preview, four
            typed lines pushed it under the phone keyboard and he had to close the keyboard to log. */}
        <div className="note-actions">
          {/* THE BUTTON NAMES THE DAY IT FILES UNDER (2026-12-04). The quick log writes under the tab on
              screen, so a line typed while looking at another day's tab went to that day, silently. */}
          <button className="btn" onClick={logQuick} disabled={!quickLines.length || sessionRead !== 'ready'}>
            {aside ? 'Log it' : `Log it to ${splitName(program.days[activeDay])}`}
          </button>
          {quickDone && <span className="quiet" role="status">{quickDone}</span>}
        </div>
        {!aside && nextUp.todayDay && nextUp.todayDay !== activeDay && program.days[nextUp.todayDay] && quickLines.length > 0 && (
          <div className="quiet quick-otherday">
            Today&apos;s session is {splitName(program.days[nextUp.todayDay])}; this logs to {splitName(program.days[activeDay])}.
          </div>
        )}
        {quickLines.length > 0 && (
          <div className="extra-list">
            {quickLines.map((ln, i) => (
              <div className="extra-item" key={i}>
                {ln.ok && ln.match ? `${ln.match.name}: ${describeSets(ln.sets, U)}${ln.how ? ` (${ln.how})` : ''}${quickWhere(i, ln.sets.length)}` : `Note: ${ln.raw}`}
              </div>
            ))}
          </div>
        )}
        {/* WHAT HE ADDED OFF THE CARD TODAY, here and not only in the list at the foot of the page, about
            5,000px down on a phone (2026-12-03 phone audit). One line: each lift, its sets. */}
        {gymExtra.length > 0 && (
          <div className="lasttime">
            <span className="lasttime-k">Extra today</span>{' '}
            {[...new Set(gymExtra.map((x) => x.id))].map((id, i) => {
              const rows = gymExtra.filter((x) => x.id === id);
              return (
                <span key={id} className="tnum">
                  {i > 0 && ' · '}
                  {rows[0]!.name} {rows.map((r) => (r.weight ? `${r.weight}×${r.reps}` : r.reps)).join(' ')}
                </span>
              );
            })}
          </div>
        )}
        {unshownIds.length > 0 && (
          <div className="lasttime unshown">
            <span className="lasttime-k">Also logged today</span>{' '}
            {unshownIds.map((id, i) => (
              <span key={id} className="tnum">
                {i > 0 && ' · '}
                {rowNames[id] ?? id} {(sets[id] ?? []).filter(performed).map((s) => (s!.weight ? `${s!.weight}×${s!.reps || '?'}` : s!.reps || 'done')).join(' ')}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* THREE PARAGRAPHS WERE HERE AND THEY ARE NOT COMING BACK. Removed 2026-08-27 on his ruling,
        * with the blurb under the h1 in page.tsx. Read this before restoring any of them.
        *
        * His words, holding the page: "the walls of text are all still there, the text after gym
        * titel is useless, the text after pull heavy is useless, etc etc". MEASURED at 390px on the
        * live build before cutting, which is the only reason this was actionable rather than a
        * matter of taste:
        *
        *   93px  193ch  the blurb under "Gym" (page.tsx)
        *   23px   38ch  {day.desc}, which RESTATED the day title printed directly above it
        *  100px  212ch  the computed time breakdown
        *   80px  181ch  "Do it in this order. Short on time, cut from the bottom: ..."
        *  ----------------
        *  296px  624ch  of prose between the title and the first exercise
        *
        * For scale: every per-exercise reason on the whole day comes to 246px. The header alone was
        * bigger than all of them, and two of the four pieces said nothing new.
        *
        * WHAT EACH ONE WAS FOR, so the loss is understood rather than rediscovered:
        *
        * - `day.desc` was a duplicate. "Upper B: pull heavy, press moderate" then "Pull heavy,
        *   press moderate, swim catch". It is still in program.json and still typechecked; it just
        *   has no reader. Delete the field only after checking nothing else wants it.
        *
        * - The time breakdown replaced a TYPED `time: "75-85 min"` on 2026-08-21, because the typed
        *   string was the only one of three numbers nothing could check. That reasoning was sound
        *   and the sentence still went. It said "about 164 min" on Upper B while his watch says his
        *   real sessions run 81 to 120 and his own note #11 said "about 40 min", so the number it
        *   was defending was not obviously right either. `dayTimeBreakdown` is untouched in
        *   program-shared.ts and /health can render it if a page ever wants it.
        *
        * - The drop order answered notes #7 and #11 (he ran out of time twice). It is not lost:
        *   every block already prints its position (1/7 ... 7/7) and every accessory block already
        *   carries an "optional" tag, which says the same thing in the place he is standing when he
        *   needs it, at zero height. That is the trade that made cutting it safe.
        *
        * The rule this is an instance of: a page that explains itself to its only user, who built
        * it, above the fold, on a phone, in a gym. */}

      <div className="progress-row">
        <span>
          {totals.done}/{totals.total} sets
          {totals.primer > 0 && <> {'·'} {totals.primerDone}/{totals.primer} jumps</>}
        </span>
        {/* NO STREAK HERE, AND THAT IS A DECISION. Removed 2026-08-27, hours after being dated.
          * Do not restore it.
          *
          * It read "12-day streak, over the max of 3": a bare number, printed today, about a run that
          * ended 2026-08-25. He said "im not even sure its true", so it was dated and given a tap
          * explaining what it counts. He read that and said: "whats the point ... what does this
          * add?"
          *
          * He was right and the first fix was wrong. Answering a complaint about a misleading number
          * by adding 349 characters of explanation, on the same day he had cut 296px of header prose
          * for being explanatory, made the page worse in the way he had just objected to. The number
          * also counts ANY activity: three of those twelve days were swim-only and one was a run plus
          * a session the watch invented by itself, on a page about lifting.
          *
          * Days in a row lives on /health, which is the page about the shape of the week, and the
          * rest rule it is judged against comes from conditioning.json rather than from here. */}
      </div>

      {/* Says WHY the same day came round again. Re-offering it silently would read as the app
        * having lost its place, which is the bug this feature exists to prevent. */}
      {nextUp.cutShort && !nextUp.todayDay && (
        <p className="lede" style={{ marginTop: 6 }}>
          You cut {program.days[nextUp.nextDay] ? splitName(program.days[nextUp.nextDay]) : 'the last session'} short
          {nextUp.lastDate ? ` on ${shortDate(nextUp.lastDate)}` : ''}.
        </p>
      )}

      {/* THE WATCH COUNTS TOO, since 2026-09-03. Between May and August the watch recorded 72 lifting
        * sessions and this app logged 37, and the rotation read only the app, so a week trained
        * without logging sent him back to Session A. His words that night: "I don't even know if the
        * session that I'm doing is the right one." Since 2026-10-04 (four sessions) an unlogged
        * session the watch saw no longer advances the rotation, because the watch cannot say WHICH
        * session it was and stepping skipped days. This line names the dates so he can pick another
        * tab above if he did one of them.
        *
        * THE FACT, NOT THE ARGUMENT, since 2026-09-27 (the four-kinds rule). It was two sentences
        * explaining the rotation, and it named `day`, the tab ON SCREEN, as the session "offered":
        * after one tap on the other tab it named the wrong session. No session name now, so it cannot. */}
      {nextUp.assumedFromWatch > 0 && !nextUp.todayDay && (
        <p className="lede" style={{ marginTop: 6 }}>
          Watch lift{nextUp.assumedFromWatch === 1 ? '' : 's'} not logged: {nextUp.assumedDates.map(shortDate).join(', ')}.
        </p>
      )}

      {/* Open by default. Collapsed, these read as missing: you are holding a phone in a gym, not
        * browsing, and a closed disclosure is a thing you do not know is there. Reported lost on
        * 2026-08-11 when both were present the whole time. */}
      {warmupList.length > 0 && (
        <details className="fold" style={{ marginTop: 18 }} open>
          {/* NOT "min". This read "Warmup ({warmupList.length} min)" until 2026-08-27, printing the
            * COUNT OF WARMUP EXERCISES with a time unit attached. `WarmupItem` is
            * {name, search?, cue, media?}: there is no duration anywhere in the schema and never was.
            * Both lists happen to hold 4 items, so it read "4 min" by coincidence, on every page
            * load, above the fold. Add a fifth drill and it would have said "5 min".
            *
            * Fixed to the truth rather than by inventing durations, which would mean an agent typing
            * a number per exercise with nothing to derive it from. */}
          <summary>Warmup ({warmupList.length} exercises)</summary>
          {warmupList.map((w) => (
            <div className="warm-item" key={w.name}>
              <div className="name">{w.name}</div>
              <div className="cue">{w.cue}</div>
            </div>
          ))}
        </details>
      )}

      {/* A BLOCK, not a heading over some exercises.
        *
        * Silvio, after training on 2026-08-14: "the layout was confusing because there are like
        * four exercises at the same level and they were sort of inside one." Measured, he was
        * describing an inverted hierarchy: the boundary between two blocks was nothing at all
        * (a 30px margin and an 11px grey label) while the boundary between two exercises INSIDE a
        * block was a visible hairline. So seven exercises read as one flat list, and the left
        * bracket that only some blocks carry was the only structure on screen, which is what read
        * as "inside one".
        *
        * Now the block opens with the full-ink rule the rest of the site opens a section with, and
        * carries its position, so at any point on a long scroll he can see which of how many he is
        * in. The bracket wraps the EXERCISES rather than the whole block, so it groups the two
        * things that are actually tied instead of swallowing the label as well. */}
      {blocks.map((block, bi) => (
        /* `data-role` is for the probe, which asserts no primer offers a fill. */
        <div className={`exgroup${(block.pairing === 'fill' || block.pairing === 'alternate') && block.exercises.length >= 2 ? ' tied' : ''}`} key={bi} data-role={block.role}>
          <div className="exgroup-label">
            <span className="exgroup-n tnum">{bi + 1}/{blocks.length}</span>
            {block.label}
            {/* NO `block.tag` and no "optional" tag, 2026-09-27: no block carries a tag, and no block
              * has had role 'accessory' since 2026-09-06, so both rendered nothing. types.ts and
              * validate.mjs still accept the keys. */}
          </div>
          {howToRun(block, bi) && <div className="exgroup-how">{howToRun(block, bi)}</div>}
          {/* WHY THIS BLOCK IS HERE, behind a tap. He said the programme reads as arbitrary because
            * he had never seen the evidence file, and judged this the highest-value change in the
            * whole audit: a programme he does not believe is one he stops finishing. Collapsed,
            * because eighteen of these open would rebuild the wall of text the tabs removed. */}
          <details className="src">
            <summary>Why this is here</summary>
            <div className="src-body">{block.why}</div>
          </details>
          <div className="exlist">
          {block.exercises.map((ex) => {
            const swap = swaps[ex.id];
            const eff = effOf(ex);
            const p = plan[eff.id];
            const isBarbell = barbell.has(eff.id);
            const showPlate = isBarbell;
            const targetW = p?.suggestion.weight ?? null;
            /* A barbell lift only: "bar x10" on a cable row or a machine press is an instruction he
               cannot follow. */
            const ramp = block.role === 'main' && isBarbell && targetW != null ? warmupRamp(targetW, gear) : null;
            /* THE WAY BACK IS A CHIP, since 2026-12-04 (audit proposal 11). After a swap the original
               was reachable only through "revert" under the cue, a scroll away from the chip he had
               just tapped; now it sits first in the same row. */
            const backChip = swap && freeForCard(ex.id) ? { id: ex.id, name: ex.name } : null;
            const chips = (ex.alts ?? []).filter((a) => freeForCard(a.id));
            /* NOTHING HE LOGGED LEAVES THE SCREEN, since 2026-12-04. Sets live under the id of the lift
               performed, and a card renders one id. Two sets of the slot, then a chip, and the card
               showed the alt's empty boxes while those two sets sat in the table under an id no card
               drew (the same after a revert, or after two alts on one slot). Every other lift of this
               slot with a performed set is named on the card with its sets, one tap from showing it. */
            const hasSets = slotHasSets(ex.id);
            if (isSkipped(ex.id)) {
              return (
                <div className="ex ex-skipped" key={ex.id} data-slot={ex.id} data-eff={eff.id}>
                  Skipped: {eff.name} · <button className="ex-unskip" onClick={() => setSkip(ex.id, false)}>undo</button>
                </div>
              );
            }
            const loggedAs = [{ id: ex.id, name: ex.name, alt: null as Alt | null }, ...(ex.alts ?? []).map((a) => ({ id: a.id, name: a.name, alt: a as Alt | null }))]
              .filter((f) => f.id !== eff.id && !effIdsNow.has(f.id) && !fillIdsNow.has(f.id) && !otherDayIds.has(f.id) && (sets[f.id] ?? []).some(performed));
            return (
              /* The slot in the program and the exercise actually filling it. They differ only
                 after a swap, which is exactly when everything here has gone wrong before, and the
                 interaction harness has no other way to see an id. See scripts/probe-gym.js. */
              <div className="ex" key={ex.id} data-slot={ex.id} data-eff={eff.id}>
                <div className="ex-name">{eff.name}</div>
                <div className="ex-meta">
                  {eff.sets}×{eff.reps} · {eff.rest} rest
                  {ex.log !== false && !hasSets && <> · <button className="ex-skip" onClick={() => setSkip(ex.id, true)}>skip lift</button></>}
                </div>
                {(backChip || chips.length > 0 || ex.log) && (
                  <div className="ex-swap">
                    {/* UNDER THE NAME, ABOVE THE SETS, since 2026-12-03: at the foot of the card the row
                        sat 503 to 540px below the name, two or three scrolls per swap (phone audit).
                        THE ALTERNATIVES ARE VISIBLE, since 2026-09-06, as a row of names under the
                        sets. They sat behind "Not available? Pick alternative" and he read the one
                        variation on the card as a rule: "we are constraining ourselves within one
                        variation of the exercise... I don't know if that's by design." It was not.
                        There is no research reason to fix one variation; the data model has one slot
                        and the rest were one tap out of sight. Names only, on one wrapping line, so
                        the ten cards do not grow a paragraph each (his note #12). Tapping one swaps
                        it in; the cue for the new lift then shows under "How to do it" as before.

                        AN ALT THAT IS CURRENTLY FILLING A REST, OR ALREADY ON ANOTHER CARD, IS NOT
                        OFFERED. Swapping to it would put two cards on one (date, exercise_id, set_idx)
                        key space. `effIdsNow` includes this card's own exercise. The other direction
                        is filtered in the fill list; the server refuses what slips through both. */}
                    <div className="alt-chips">
                      <span className="alt-chips-k">or</span>
                      {backChip && (
                        <button className="alt-chip alt-back" key={backChip.id} onClick={() => revertSwap(ex.id)}>
                          Back to {backChip.name}
                        </button>
                      )}
                      {chips.map((a) => (
                        <button className="alt-chip" key={a.id} onClick={() => swapExercise(ex.id, a)} title={a.cue}>
                          {a.name}
                        </button>
                      ))}
                      {/* ANY LIFT, since 2026-12-08. His notes #90 to #97 on 12-07: six lifts no chip
                          offered, each written in a note ("the ui for did something else is awful how
                          am I supposed to find something"). The box searches every lift the quick log
                          knows; a pick swaps the card exactly like a chip, so its sets, ticks, rest timer
                          and history work as on any card. */}
                      {ex.log && (
                        <button
                          className={`alt-chip alt-other${otherOpen === ex.id ? ' on' : ''}`}
                          onClick={() => { setOtherOpen(otherOpen === ex.id ? null : ex.id); setOtherQuery(''); }}
                        >Other lift</button>
                      )}
                    </div>
                    {otherOpen === ex.id && (() => {
                      const q = otherQuery.trim();
                      /* A HIT THAT CANNOT GO ON THIS CARD IS SHOWN, NOT DROPPED (2026-12-18). On 12-11 he
                         typed what he did on the High Row card and "Lat Pulldown" matched, sat on another
                         card, and was filtered out without a word: his #103, "impossible to switch". It
                         stays in the list, greyed, saying where it is. */
                      const hits = q
                        ? searchLifts(q, quickIndex, quickPrefer, 12)
                          .map((e) => anyLifts.find((a) => a.id === e.id))
                          .filter((a): a is Alt => !!a && a.id !== eff.id)
                          .slice(0, 8)
                        : [];
                      const found = hits.filter((a) => freeForCard(a.id));
                      const blockedWhy = (id: string): string => {
                        const card = blocks.flatMap((b) => b.exercises).find((e) => effOf(e).id === id);
                        if (card) return 'on its own card today';
                        if (fillIdsNow.has(id)) return 'in a rest today';
                        return 'logged as an extra today';
                      };
                      const typedId = q.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                      const exact = hits.some((a) => a.name.toLowerCase() === q.toLowerCase());
                      const pick = (a: Alt) => { swapExercise(ex.id, a); setOtherOpen(null); setOtherQuery(''); };
                      return (
                        <div className="other-pick">
                          <input
                            className="other-search"
                            type="search"
                            autoFocus
                            value={otherQuery}
                            onChange={(e) => setOtherQuery(e.target.value)}
                            placeholder="Type what you did: sumo, lat pull..."
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                          />
                          {hits.map((a) => found.includes(a) ? (
                            <button className="other-opt" key={a.id} onClick={() => pick(a)}>{a.name}</button>
                          ) : (
                            <button className="other-opt" key={a.id} disabled>{a.name} · {blockedWhy(a.id)}</button>
                          ))}
                          {q.length >= 3 && !exact && typedId && freeForCard(typedId) && (
                            <button
                              className="other-opt other-typed"
                              onClick={() => pick({ id: typedId, name: q[0]!.toUpperCase() + q.slice(1), cue: '', zone: ex.zone, station: ex.station, timed: false, bodyweight: false, progression: 'weight' })}
                            >Use &ldquo;{q}&rdquo; as written</button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
                {loggedAs.map((f) => (
                  <div className="logged-as" key={f.id}>
                    Logged as {f.name}: {(sets[f.id] ?? []).filter(performed).map((s) => s!.weight ? `${s!.weight}×${s!.reps || '?'}` : s!.reps ? `${s!.reps} reps` : 'done').join(', ')}
                    {freeForCard(f.id) && !(backChip && f.id === ex.id) ? (
                      <> · <button className="logged-as-show" onClick={() => (f.alt ? swapExercise(ex.id, f.alt) : revertSwap(ex.id))}>show</button></>
                    ) : null}
                  </div>
                ))}

                {/* WHY THIS SECOND EXERCISE IS HERE, on its row, no tap. His ruling, 2026-08-27.
                  *
                  * Five notes ask it (#6 #8 #9 #13 #17) and every exercise they name is a partner
                  * at position 2. The answer has been on this page since 2026-08-16 and names the
                  * questioned partner in 10 of the 11 cases, one tap under "Why this is here" a few
                  * lines above. He asked five more times over nine days. Nothing was broken: the
                  * reasoning was right, the evidence was real, the gate was green, the pixels were
                  * on the screen, and the tap was labelled for a different question.
                  *
                  * `ex.whyHere`, NOT `eff.whyHere`. The reason belongs to the SLOT, not to whatever
                  * is filling it: "side delts go in the rest because a pull-up does not use them"
                  * is equally true of a standing raise, a seated raise or a kettlebell raise, and
                  * an alt carries no whyHere at all. Swaps are where every previous defect on this
                  * surface lived (four of the five found on 2026-08-14), so read the slot on
                  * purpose rather than by accident. */}
                {/* ONE OF THESE TWO ALWAYS RENDERS ON A PARTNER, since 2026-08-28.
                    `content/gym/validate.mjs` accepts EITHER a `whyHere` or an `open` question on a
                    position-2 exercise, and only the first of those was ever rendered. So the
                    2026-08-27 rewrite moved seven of thirteen partners onto the `open` branch and the
                    gate stayed green while the majority of partner cards went back to saying nothing.
                    On Tuesday, four of five showed no reason, and Tuesday is the day he wrote "why is
                    there db standing calf here".

                    That is the exact failure AGENTS.md documents about this feature: the reasoning
                    shipped, validated, rendered, named the questioned partner in 10 of 11 cases, and
                    he asked the same question five more times over nine days. A GATE THAT ACCEPTS AN
                    INVISIBLE ALTERNATIVE CANNOT MEASURE REACH.

                    The open branch gets ONE LINE, not the question text. Note #12 in his words:
                    "Walls of text again why do I need all this, just leave the cue and thats it, it
                    can even be hidden." A parked question is a real state and the honest-states rule
                    says a surface names it rather than showing nothing, but it is not something he
                    should have to read mid-set. Whether the questions themselves belong on the card
                    is his call and is parked.

                    `topic === 'placement'`, NOT `open.length`, since 2026-08-29. The fallback line
                    says "no reason recorded yet", and it was rendering on cards whose reason WAS
                    recorded, one tap above it in the block's `why`, because the exercise happened to
                    carry a question about its cue or its next dumbbell. Three of the thirteen
                    partners were in that state. A line that says nothing is known, on a card where
                    something is known, is the reach failure this whole feature exists to fix, and it
                    was being produced by the branch meant to prevent it. */}
                {/* THE PLACEMENT LINE IS GONE, 2026-09-27: no exercise carries an `open` question, so
                    "Placement question open" could not render. `whyHere` is what renders. */}
                {/* NOT ON A SWAP, since 2026-12-06. The premise above held for "side delts go in the
                    rest", but the Pizarro week's reasons name the slot's own lift: 10 of 11 slots with
                    swaps ("the seated dumbbell overhead press rides in its rest on the bench beside
                    you"), so the standing press he taps because the bench is taken said it rode on the
                    bench. The alt's own cue says how to do it; the slot's reason returns with the slot. */}
                {ex.whyHere && !swap ? <div className="ex-why">{ex.whyHere}</div> : null}
                {/* THE CUE FOLDS. He has said this twice, and the second time in his own words:
                     "Walls of text again why do I need all this, just leave the cue and thats it,
                     it can even be hidden" (gym_note #12, 2026-08-25), after the same complaint on
                     #8 two days earlier.

                     He is describing a real measurement: /gym is about ten phone screens, three
                     times the tallest thing anywhere else on this site, and ten cues of 400 to 700
                     characters each are most of it. The cue is not slop and it is not being cut:
                     it is what a beginner needs the first time and noise the tenth. One tap.

                     `cuefold`, NOT `fold`: `.fold` is the warmup and cooldown block on this same
                     page and carries a top border and 12 px of padding, which multiplied by ten
                     exercises would have made the page taller rather than shorter. Same reasoning
                     as `.tab` versus `.surf-tab`, one level down. */}
                {/* No fold over nothing: a lift picked through "Other lift" from the catalogue has no cue. */}
                {eff.cue ? (
                  <details className="cuefold">
                    <summary>How to do it</summary>
                    <div className="ex-cue">{eff.cue}</div>
                    <ExerciseDiagram id={eff.id} />
                  </details>
                ) : null}
                {/* `swap-revert`, not `swap-toggle`. Both controls sat on a swapped card wearing the same class,
                     and the revert link renders first, so "the swap control" resolved to the wrong one: an
                     interaction test aiming at the alternatives list reverted the swap instead. Two different
                     actions should not answer to the same name. */}
                {swap && <div className="swapped-note">Swapped from {ex.name} · <button className="swap-revert" onClick={() => revertSwap(ex.id)}>revert</button></div>}

                {showPlate && targetW != null && (
                  <div className="ex-sub">{plateMath(targetW, gear)}</div>
                )}
                {ramp && <div className="ex-sub">Ramp: {ramp}</div>}

                {p?.suggestion && (
                  <div className="ex-suggest">
                    {/* THE UNIT COMES BACK HERE. `parseTargetReps` strips it for the engine's
                        arithmetic, and this line printed the bare count under a prescription that
                        reads "3x8/leg", so the card carried 8 and 8-per-leg as two numbers for one
                        quantity. Nine logged slots are affected.

                        `eff.reps`, the same source `targetReps` is parsed from four hundred lines
                        up, because the suffix has to belong to the number it is printed beside. No
                        alt carries its own `reps` today, so `eff.reps` and `ex.reps` are the same
                        string; if one ever does, this follows the count rather than diverging from
                        it, which is the only version that cannot print a unit from one prescription
                        against a number from another. */}
                    {p.suggestion.weight != null
                      ? `${p.suggestion.weight} ${U} × ${p.suggestion.reps}${repSuffix(eff.reps)}`
                      : `× ${p.suggestion.reps}${repSuffix(eff.reps)}`}
                    <span className="ex-suggest-why">{p.suggestion.reason}</span>
                    {p.recent && <Trend recent={p.recent} countUnit={eff.timed ? 's' : 'reps'} assisted={p.assisted} timed={!!eff.timed} unit={U} />}
                  </div>
                )}

                {ex.log && (
                  <div className="sets">
                    {Array.from({ length: Math.max(eff.sets + (extraSets[eff.id] ?? 0), sets[eff.id]?.length ?? 0) }).map((_, i) => {
                      const entry = getSet(eff.id, i);
                      /* No ghost on a done row: what is there is what was saved, and a suggestion
                         beside it would read as a number he logged. */
                      const gw = !eff.bodyweight && !entry.done && entry.weight === '' ? ghostFor(eff.id, i, 'weight', p?.suggestion.weight) : '';
                      const gr = !entry.done && entry.reps === '' ? ghostFor(eff.id, i, 'reps', p?.suggestion.reps) : '';
                      const repUnit = eff.timed ? 's' : 'reps';
                      return (
                        <div className="set-row" key={i}>
                          <span className="n">{i + 1}</span>
                          <input
                            type="number" inputMode="decimal"
                            placeholder={eff.bodyweight ? 'BW' : gw ? `${gw} ${U}` : U}
                            className={gw ? 'ghost' : undefined} data-ghost={gw || undefined}
                            data-weight-for={`${eff.id}:${i}`}
                            value={entry.weight}
                            disabled={!!eff.bodyweight || sessionRead === 'loading'}
                            onChange={(e) => updateSet(eff.id, i, { weight: e.target.value })}
                            onBlur={() => autosave(ex.id, eff, i, clearedUnticks(eff.id, i))}
                          />
                          <input
                            type="number" inputMode="decimal"
                            placeholder={gr ? `${gr} ${repUnit}` : repUnit}
                            className={gr ? 'ghost' : undefined} data-ghost={gr || undefined}
                            data-reps-for={`${eff.id}:${i}`}
                            value={entry.reps}
                            disabled={sessionRead === 'loading'}
                            onChange={(e) => updateSet(eff.id, i, { reps: e.target.value })}
                            onBlur={() => autosave(ex.id, eff, i, clearedUnticks(eff.id, i))}
                          />
                          <button
                            type="button" aria-label="mark set done"
                            className={`done-toggle${entry.done ? ' on' : ''}`}
                            disabled={sessionRead === 'loading'}
                            onClick={() => toggleDone(ex.id, eff, i)}
                          />
                        </div>
                      );
                    })}
                    {hintSlot === ex.id && <div className="set-hint">tap the circle to accept · tap a number to change</div>}
                    {/* ONE MORE ROW THAN IS ON SCREEN NOW, since 2026-09-27. It added one to a counter
                        that the row count took the max of, so on a card whose log already held more
                        sets than the prescription (a fourth set logged, then a reload) the tap changed
                        nothing on screen. */}
                    <button
                      type="button"
                      className="swap-toggle add-set"
                      onClick={() => setExtraSets((p) => {
                        const onScreen = Math.max(eff.sets + (p[eff.id] ?? 0), sets[eff.id]?.length ?? 0);
                        return { ...p, [eff.id]: onScreen + 1 - eff.sets };
                      })}
                    >
                      + one more set
                    </button>
                  </div>
                )}

                {/* ---- what actually happened here, added 2026-08-31 ----
                  *
                  * The collapsed state is ONE button and says nothing until pressed, which is the
                  * only reason this can sit on all ten cards. gym_note's founding comment refused a
                  * per-exercise note because it pictured "nine empty boxes on screen while he is
                  * trying to lift"; that was right about the box and wrong about the column.
                  *
                  * `exnote-*`, not `ex-note-*` or anything already on this page. `.ex` means an
                  * exercise and nothing else may answer to it (scripts/probe-gym.js selects it to
                  * find the day's cards, and a notes block wearing that class on 2026-08-27 let all
                  * 22 tests pass while the harness counted 28 cards where there are 10). A shared
                  * look is a CSS decision; a shared class name is an API.
                  *
                  * `eff.id` GOES TO THE SERVER, `ex.id` OPENS AND CLOSES THE PANEL. After a swap
                  * those differ, and the note has to name the lift he actually did while the panel
                  * has to belong to the card he tapped.
                  *
                  * The confirmation stays on the card rather than replacing the button, so a second
                  * thing about the same exercise can still be written. */}
                <div className="exnote">
                  {exNoteOpen === ex.id ? (
                    <div className="exnote-open">
                      <div className="exnote-kinds">
                        {NOTE_KINDS.map((k) => (
                          <button
                            key={k}
                            className={`exnote-kind${exNoteKind === k ? ' on' : ''}`}
                            onClick={() => setExNoteKind((cur) => (cur === k ? null : k))}
                          >{NOTE_KIND_LABELS[k]}</button>
                        ))}
                      </div>
                      <textarea
                        className="exnote-box"
                        rows={3}
                        maxLength={5000}
                        value={exNoteBody}
                        onChange={(e) => setExNoteBody(e.target.value)}
                        placeholder={`Did cable instead, the ${eff.name.toLowerCase()} was taken`}
                        autoCapitalize="sentences"
                        spellCheck
                      />
                      {/* A NOTE THAT IS A SET, since 2026-12-05. On 12-04 both his card notes carried
                         what he did ("bb row 30 lgx7x3 per side ... hanging knee raises x3x8") and went
                         to the note list, to be logged by hand later, while the ticked sets on those
                         cards were lifts he never did. When the quick log can read a line here, it says
                         so and offers to move the text there, where the preview and the tested
                         logging decide where each line goes. Nothing is written from this box. */}
                      {(() => {
                        const reads = exNoteBody.trim()
                          ? parseQuickLog(exNoteBody, quickIndex, quickPrefer).filter((l) => l.ok && l.match)
                          : [];
                        if (!reads.length) return null;
                        return (
                          <div className="exnote-reads">
                            <span className="quiet">
                              Reads as {reads.map((l) => `${l.match!.name}: ${describeSets(l.sets, U)}${l.how ? ` (${l.how})` : ''}`).join('; ')}
                            </span>
                            <button
                              className="exnote-move"
                              onClick={() => {
                                const text = exNoteBody.trim();
                                setQuick((q) => (q.trim() ? `${q.trim()}\n${text}` : text));
                                setExNoteBody('');
                                toggleExNote(ex.id);
                                requestAnimationFrame(() => {
                                  const box = document.querySelector<HTMLTextAreaElement>('.quick-box');
                                  box?.scrollIntoView({ block: 'center' });
                                  box?.focus({ preventScroll: true });
                                });
                              }}
                            >Log it with the quick log</button>
                          </div>
                        );
                      })()}
                      <div className="exnote-actions">
                        <button className="exnote-cancel" onClick={() => toggleExNote(ex.id)}>Cancel</button>
                        <button
                          className="btn"
                          disabled={!exNoteBody.trim()}
                          onClick={() => void saveExerciseNote(ex.id, eff.id)}
                        >Send</button>
                      </div>
                    </div>
                  ) : (
                    <button className="exnote-toggle" onClick={() => toggleExNote(ex.id)}>
                      Something happened here
                    </button>
                  )}
                  {exNoteSent[ex.id] && (
                    <div className="exnote-sent quiet">
                      {exNoteSent[ex.id]} note{exNoteSent[ex.id] === 1 ? '' : 's'} saved on this exercise
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          </div>

          {/* ---- FILL THIS REST, since 2026-09-05 -------------------------------------------
            *
            * The most-repeated complaint in the whole note log gets a control instead of another
            * redesign. Six notes over twelve days (#10, #28, #50, #52, #54, #55) and one standing
            * ruling on 2026-08-29, "IN GENERAL I DONT WANT SOLO LIFTS OTHER THAN THE MAIN ONE".
            * Every previous answer was an agent choosing the partner, which is what #52 was:
            * "we regressed to having a hanging knee raises with a lat pill down wtf os this".
            *
            * IT RENDERS ONLY WHERE THERE IS A REST TO FILL. `fillOptions[key]` is absent unless the
            * block is one exercise resting 60 seconds or more, so a paired block and a 45-second
            * accessory show nothing at all. One condition, computed on the server, no second flag on
            * the client that could disagree with it.
            *
            * NOT INSIDE `.ex`. `.ex` means an exercise and nothing else may answer to it: probe-gym
            * selects it to find the day's cards, and the last block to borrow that class let all 22
            * tests pass while the harness counted 28 cards on a 10-card day. This sits between the
            * exercise list and the end of the block, wearing `fill-*` and nothing else. */}
          {(() => {
            const key = `${activeDay}:${bi}`;
            const chosen = fills[key];
            const lead = block.exercises[0]!;
            /* THE CHOOSER IS GATED ON OPTIONS. THE FILLED STATE IS NOT, and the order of these two
               checks is a fixed defect. The first version returned null when the block had no
               options, BEFORE looking at `fills`, so a fill logged on a block that later became paired
               (his RDL got knee raises the same day this shipped) hid every set he had typed into it.
               Logged work renders whatever the programme has done since. */
            const options = fillOptions[key];
            /* Anything currently EFFECTIVE on this day (a slot, or an alt swapped into one) and
               anything he has already appended through the off-plan box is hidden from the list, so
               a fill cannot share a key with either. See fill.ts for why alts are offered at all. */
            const takenNow = new Set<string>([
              ...effIdsNow,
              ...extraLog.map((e) => e.id),
              ...Object.values(fills).map((f) => f.id),
            ]);
            const offer = (options ?? []).filter((c) => !takenNow.has(c.id));
            const logged = chosen ? (sets[chosen.id]?.some((s) => s && (s.reps !== '' || s.done)) ?? false) : false;

            if (!chosen) {
              /* No rest to fill under a lift he skipped (2026-12-20 audit). */
              if (!offer.length || isSkipped(lead.id)) return null;
              return (
                <div className="fill">
                  <button className="fill-toggle" onClick={() => setFillOpen(fillOpen === key ? null : key)}>
                    {fillOpen === key ? 'Nothing, leave the rest empty' : `Do something in the ${lead.rest} rest? ▾`}
                  </button>
                  {fillOpen === key && (() => {
                    /* A SEARCH ABOVE THE LIST (2026-12-18). His #108/#109 on 12-12, on the RDL card: he
                       did 16 kg curls between sets and wrote "how do i find something I don't need a
                       lost I need to search fast". The legal list stays as what shows before he types;
                       what he did is data, so typing reaches every lift not already in use today. */
                    const fq = fillQuery.trim();
                    const fhits = fq
                      ? searchLifts(fq, quickIndex, quickPrefer, 10)
                        .map((e) => anyLifts.find((a) => a.id === e.id))
                        .filter((a): a is Alt => !!a && !takenNow.has(a.id) && !otherDayIds.has(a.id))
                        .slice(0, 6)
                      : [];
                    return (
                    <div className="fill-list">
                      <input
                        className="other-search"
                        type="search"
                        value={fillQuery}
                        onChange={(e) => setFillQuery(e.target.value)}
                        placeholder="Type what you did: curl, raise..."
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                      {fq ? (
                        <div className="other-pick">
                          {fhits.map((a) => (
                            <button className="other-opt" key={a.id} onClick={() => {
                              const known = offer.find((c) => c.id === a.id);
                              chooseFill(key, known ?? { id: a.id, name: a.name, zone: a.zone, station: a.station, group: '', logged: 0, lastWeight: null, where: '' });
                            }}>{a.name}</button>
                          ))}
                          {!fhits.length && <div className="quiet">Nothing by that name. Use the quick log at the top.</div>}
                        </div>
                      ) : null}
                      {/* THE LIST IS ALREADY LEGAL. Every option here passed the same station and
                          adjacency test content/gym/validate.mjs enforces, so nothing offered can be
                          refused later. The old tool got this backwards and recommended three
                          pairings the gate rejects; its own header records why that is worse than
                          suggesting nothing. */}
                      {!fq && offer.map((c) => (
                        <button className="fill-opt" key={c.id} onClick={() => chooseFill(key, c)}>
                          <div className="fill-opt-name">{c.name}</div>
                          <div className="fill-opt-meta quiet">
                            {c.group}
                            {/* WHAT HE LAST PUT ON IT, where there is one. The whole reason history
                                orders this list is that the card can then say a number instead of
                                asking him to remember one standing up. */}
                            {c.logged > 0
                              ? ` · you have done ${c.logged} set${c.logged === 1 ? '' : 's'}${c.lastWeight != null ? ` at ${c.lastWeight} ${U}` : ''}`
                              : ' · new to you'}
                            {` · ${c.where}`}
                          </div>
                        </button>
                      ))}
                    </div>
                    );
                  })()}
                </div>
              );
            }

            return (
              <div className="fill filled">
                <div className="fill-head">
                  <span className="fill-name">{chosen.name}</span>
                  <span className="tag">in the {lead.rest} rest</span>
                </div>
                <div className="sets">
                  {Array.from({ length: fillSets(chosen.id) }).map((_, i) => {
                    const entry = getSet(chosen.id, i);
                    /* A SYNTHETIC Exercise, built here rather than looked up, because the catalogue
                       entry has no sets, reps, rest or cue: those belong to a SLOT and this is not
                       one. `autosave` needs a name and an id and reads nothing else off it. */
                    const asEx = { ...chosen, sets: 3, reps: '', rest: lead.rest, cue: '' } as unknown as Exercise;
                    /* CARRY-FORWARD ONLY. A fill is not in the plan read, so set 1 has no
                       suggestion to show; sets 2 and 3 show what he put in the set above. */
                    /* A fill can be a bodyweight lift (knee raises): it asks for reps only. */
                    const weighted = !anyLifts.find((a) => a.id === chosen.id)?.bodyweight;
                    const gw = !entry.done && entry.weight === '' ? ghostFor(chosen.id, i, 'weight', null) : '';
                    const gr = !entry.done && entry.reps === '' ? ghostFor(chosen.id, i, 'reps', null) : '';
                    return (
                      <div className="set-row" key={i}>
                        <span className="n">{i + 1}</span>
                        <input
                          type="number" inputMode="decimal" placeholder={gw ? `${gw} ${U}` : U}
                          className={gw ? 'ghost' : undefined} data-ghost={gw || undefined}
                          data-weight-for={`${chosen.id}:${i}`}
                          value={entry.weight}
                          disabled={sessionRead === 'loading'}
                          onChange={(e) => updateSet(chosen.id, i, { weight: e.target.value })}
                          onBlur={() => autosave(chosen.id, asEx, i, clearedUnticks(chosen.id, i), lead.id)}
                        />
                        <input
                          type="number" inputMode="decimal" placeholder={gr ? `${gr} reps` : 'reps'}
                          className={gr ? 'ghost' : undefined} data-ghost={gr || undefined}
                          data-reps-for={`${chosen.id}:${i}`}
                          value={entry.reps}
                          disabled={sessionRead === 'loading'}
                          onChange={(e) => updateSet(chosen.id, i, { reps: e.target.value })}
                          onBlur={() => autosave(chosen.id, asEx, i, clearedUnticks(chosen.id, i), lead.id)}
                        />
                        <button
                          type="button" aria-label="mark set done"
                          className={`done-toggle${entry.done ? ' on' : ''}`}
                          disabled={sessionRead === 'loading'}
                          onClick={() => {
                            const cur = getSet(chosen.id, i);
                            const next = cur.done
                              ? { ...cur, done: false }
                              : { ...commitGhosts(chosen.id, i, cur, undefined, true), done: true };
                            if (next.done && missingNumber(chosen.id, i, next, weighted)) return;
                            updateSet(chosen.id, i, next);
                            autosave(chosen.id, asEx, i, next, lead.id);
                            /* NO REST TIMER OFF A PARTNER. It rides inside the lead lift's rest,
                               which is the timer already running; starting a second one would put a
                               countdown on screen that contradicts the one he is actually waiting
                               on. That is the whole meaning of `fill` in types.ts. */
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                {/* ONLY BEFORE ANYTHING IS LOGGED. Once a set exists, removing the partner from the
                    screen would leave rows in the table that come back on the next reload, so the
                    control would be claiming a deletion it did not perform. */}
                {!logged && (
                  <button className="swap-toggle" onClick={() => clearFill(key)}>Take it out</button>
                )}
              </div>
            );
          })()}
        </div>
      ))}

      {cooldownList.length > 0 && (
        <details className="fold" style={{ marginTop: 24 }} open>
          <summary>Cooldown</summary>
          {cooldownList.map((c) => (
            <div className="warm-item" key={c.name}>
              <div className="name">{c.name}</div>
              <div className="cue">{c.cue}</div>
            </div>
          ))}
        </details>
      )}

      {/* POSTURE, AFTER, OPTIONAL, since 2026-09-06. His ask on 2026-09-04 was "stuff for posture
        * that maybe doesn't really fit within the workout itself or maybe it's either before or
        * after." What shipped was the old upper-body warm-up renamed and put BEFORE every session,
        * which made the warm-up eight items and made him ask what the reasoning was. There was none.
        * Here it is where he asked for it, closed by default, costing one row when he has no time. */}
      {(warmups.posture?.length ?? 0) > 0 && (
        <details className="fold" style={{ marginTop: 16 }}>
          <summary>Posture, optional ({warmups.posture!.length})</summary>
          {warmups.posture!.map((w) => (
            <div className="warm-item" key={w.name}>
              <div className="name">{w.name}</div>
              <div className="cue">{w.cue}</div>
            </div>
          ))}
        </details>
      )}
      </>)}
      </>)}


      {/* ---- a note from the floor ----
        *
        * Asked for on 2026-08-16: "maybe a note place in the end for when I find something that I
        * wanna write it down or tell you."
        *
        * ON VOICE. He asked whether he could send a voice note. He can, and this is it: the
        * microphone on the phone keyboard dictates straight into this box. Recording and uploading
        * real audio would mean blob storage, a transcription service and a bill, to arrive at text
        * in a database, which is where this already puts it. The hint under the label exists
        * because the capability is invisible: the keyboard has the button, the web page cannot
        * show it.
        *
        * Stays visible after the session is finished. A thought does not arrive on cue, and the
        * most likely moment for one is walking out.
        *
        * The text is NOT cleared unless the write actually landed. Sets are different: the input
        * itself holds the value and a queued set can be re-read off the screen. A note that failed
        * to send and got wiped out of the box is gone from the world. */}
      {!aside && !folded && <div className="extra-box">
        <div className="section-label">Did something else? Log it</div>
        {/* NO <datalist> HERE since 2026-12-18 (his #108): the phone drew it as a native list to scroll.
            Matches show as buttons under the box while he types, the same search as "Other lift". */}
        <input
          className="extra-name"
          type="search"
          value={extraName}
          onChange={(e) => { setExtraName(e.target.value); setExtraPick(null); setExtraTouched(true); setExtraWent(null); }}
          placeholder="Type it: curl, abduction, lat pull..."
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        {(() => {
          const q = extraName.trim();
          if (!q || (extraPick && extraPick.name === q)) return null;
          const hits = searchLifts(q, quickIndex, quickPrefer, 6);
          if (!hits.length) return null;
          return (
            <div className="other-pick">
              {hits.map((h) => (
                <button className="other-opt" key={h.id} onClick={() => { setExtraName(h.name); setExtraPick({ id: h.id, name: h.name }); }}>
                  {h.name}
                </button>
              ))}
            </div>
          );
        })()}
        <div className="extra-row">
          <input className="extra-num" inputMode="decimal" value={extraWeight}
                 onChange={(e) => { setExtraWeight(e.target.value); setExtraTouched(true); }} placeholder={U} />
          <input className="extra-num" inputMode="numeric" value={extraReps}
                 onChange={(e) => { setExtraReps(e.target.value); setExtraTouched(true); }} placeholder="reps" />
          <button className="btn" onClick={logExtra} disabled={!extraOk}>Add set</button>
        </div>
        {extraWent && <div className="quiet" role="status">{extraWent}</div>}
        {gymExtra.length > 0 && (
          <div className="extra-list">
            {gymExtra.map(({ i, ...e }) => (
              <div className="extra-item" key={`${e.id}-${i}`}>
                {e.name}
                {e.weight ? ` ${e.weight} ${U}` : ''}
                {e.reps ? ` x ${e.reps}` : ''}
                {' · '}
                {rmArmed === i ? (
                  <>
                    <button className="extra-rm" onClick={() => void removeExtra(i)}>{extraBusy ? 'take it out' : 'take it out, numbers back in the box'}</button>
                    {' · '}
                    <button className="extra-rm" onClick={() => setRmArmed(null)}>keep</button>
                  </>
                ) : (
                  <button className="extra-rm" onClick={() => setRmArmed(i)}>edit</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>}

      <div className="exgroup">
        <div className="exgroup-label">
          Note
        </div>
        {/* NO INSTRUCTIONS ON THE NOTE BOX. Removed 2026-08-27 on his ruling, and do not restore.
          *
          * It read: "Tap the microphone on your keyboard and talk. It arrives as text. Machines
          * taken, something that hurt, a swap you made, a question: whatever it is, it gets read
          * before the next change to the programme." 201 characters, always visible, explaining a box
          * HE asked for on 2026-08-16 and has since used nineteen times.
          *
          * His words: "also this text is useless ... thats what i mean with walls of useless text".
          * The placeholder in the textarea already says what the box is for. */}
        <textarea
          className="note-box"
          maxLength={5000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          placeholder="The racks were all taken so I..."
          autoCapitalize="sentences"
          spellCheck
        />
        <div className="note-actions">
          <button className="btn" onClick={() => void saveNote()} disabled={!note.trim()}>
            Save note
          </button>
          {notesSaved > 0 && (
            <span className="quiet">
              {notesSaved} note{notesSaved === 1 ? '' : 's'} saved
            </span>
          )}
        </div>
      </div>

      {/* No Finish under a folded done day: "Finish workout (0/21)" under "Done Dec 4" was the owed look again. */}
      {!aside && !folded && <div style={{ marginTop: 30, marginBottom: 30 }}>
        {finishedDays.includes(activeDay) ? (
          <p className="lede">
            Session saved. {totals.done}/{totals.total} sets logged.
            {endingRef.current[activeDay] === 'cutshort' && ' Cut short.'}
          </p>
        ) : (
          <>
            {/* ASKS ONCE WHEN SETS ARE MISSING, since 2026-12-08. On 12-07 the session was finished at
                2/18 sets 20 seconds after he saved a note in the box above, and he trained 45 minutes
                more. A full day still finishes in one tap. */}
            {confirmFinish === activeDay && totals.done < totals.total ? (
              <div className="finish-confirm">
                <p className="lede">Finish with {totals.done} of {totals.total} sets?</p>
                <button className="primary" style={{ width: '100%' }} disabled={finishing}
                        onClick={() => { setConfirmFinish(null); void flushAndFinish('finished'); }}>
                  Yes, finish
                </button>
                <button className="ghost" style={{ width: '100%', marginTop: 8 }} onClick={() => setConfirmFinish(null)}>
                  Keep going
                </button>
              </div>
            ) : (
              <button className="primary" style={{ width: '100%' }} disabled={finishing}
                      onClick={() => (totals.done < totals.total ? setConfirmFinish(activeDay) : void flushAndFinish('finished'))}>
                Finish workout ({totals.done}/{totals.total})
              </button>
            )}
            {/* THE SECOND ENDING, added 2026-08-16. Until now Finish was the only way out, so a day
              * he barely started and a day he completed left exactly the same trace, and the
              * rotation in cycle.ts moved on from both. His note after doing two sets of a
              * five-block Lower A: "Didn't have that much time so can we just restart from here
              * next session whats the best approach". This is the answer, and it is a button rather
              * than something to remember. Secondary styling on purpose: finishing is still the
              * normal ending and this must not read as the easy way out. */}
            <button
              className="ghost"
              style={{ width: '100%', marginTop: 8 }}
              disabled={finishing}
              onClick={() => void flushAndFinish('cutshort')}
            >
              Ran out of time, keep this day for next session
            </button>
            {/* Said at the button, not only in the banner at the top of the page. He pressed a
              * thing down here, so this is where "it did not work" has to appear. */}
            {finishBlocked?.day === activeDay && (
              <p className="lede finish-blocked" style={{ color: 'var(--destructive)' }}>
                {notFinishedText(finishBlocked.reason)}
              </p>
            )}
          </>
        )}
      </div>}

      {/* NO CURIO LINK, 2026-09-27. It was added the same day as a second pointer off the lifting
        * form; the header already links Curio, and a link to another app is not one of the four
        * kinds of text this page keeps. */}

      <div className={`timer-bar${timer ? '' : ' off'}`}>
        <div>
          <div className="timer-label">{timer?.label} rest</div>
          <div className={`timer-time${remaining === 0 ? ' go' : ''}`}>
            {remaining === 0 ? 'GO' : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`}
          </div>
          {/* WHAT TO LOAD NEXT, in the bar he is already looking at while he rests. The next card's
              weight sat 665 to 896px down the page, two scrolls after every set (2026-12-03 phone
              audit). The first card on the day with a set still to do, and its target. */}
          {timer && (() => {
            /* Order: the partner in the same block (a pair alternates; a `sequence` block finishes the
               first lift before the second), then the lift he just did, then the cards after it, then
               any left above. */
            const flat = blocks.flatMap((b, bi) => b.exercises.map((e, ei) => ({ b, bi, e, ei })));
            const at = flat.findIndex((x) => effOf(x.e).name === timer.label);
            const cur = flat[at];
            const order = cur
              ? [
                  ...(cur.b.pairing === 'sequence' ? [cur] : []),
                  ...flat.filter((x) => x.bi === cur.bi && x.ei > cur.ei),
                  ...flat.filter((x) => x.bi === cur.bi && x.ei < cur.ei),
                  cur,
                  ...flat.filter((x) => x.bi > cur.bi),
                  ...flat.filter((x) => x.bi < cur.bi),
                ]
              /* The rest began on another tab: say nothing rather than name this tab's lift (2026-12-20 audit). */
              : [];
            for (const { e } of order) {
              if (e.log === false || isSkipped(e.id)) continue;
              const eff = effOf(e);
              if ((sets[eff.id] ?? []).filter(performed).length >= e.sets) continue;
              const sg = plan[eff.id]?.suggestion;
              /* The weight he just used on this lift when he changed it, like the row's own ghost, and the
                 unit on a timed one (2026-12-20 audit: "62.5 kg" over a row reading 60, "Farmer Carry 40"). */
              const lastW = (sets[eff.id] ?? []).filter(performed).map((x) => x!.weight).filter((x) => x !== '' && x != null).at(-1);
              const wNum = lastW ? Number(lastW) : sg?.weight ?? null;
              const w = wNum != null && !eff.bodyweight ? `${wNum} ${U}` : '';
              const r = sg?.reps != null ? `${w ? ' × ' : ''}${sg.reps}${eff.timed ? ' s' : ''}` : '';
              return <div className="timer-next tnum">Next: {eff.name}{w || r ? ` ${w}${r}` : ''}</div>;
            }
            return null;
          })()}
        </div>
        <button onClick={dismissTimer}>Skip rest</button>
      </div>
    </>
  );
}
