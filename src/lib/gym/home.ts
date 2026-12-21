/** HOME, since 2026-12-20: short bonus sessions at the house in Trujillo with no equipment, only the
 *  floor, the long concrete garden bench and the stairs. His words: "let's do a home thing, or I don't
 *  know if home then will have different routines". It complements the gym week and never replaces it.
 *
 *  WHY THESE THREE. He asked for "stuff that is weak compared to the rest": against lifters of his size
 *  his squat is the furthest behind, then chest; and at the gym the hip thrust and the two thigh
 *  machines are always taken, so glutes and inner thigh are what the week misses. Core he says he does
 *  not really do there. The stairs were his idea.
 *
 *  STRUCTURE, NOT ADVICE:
 *  - Every id carries `hm-` and every set goes under FREE_DAY with no weight, so nothing here can move
 *    the rotation or a gym suggestion. The readers that answer "which gym session is today's / was the
 *    last" skip `hm-` ids (db.ts), because a home set is often the newest set of a gym day.
 *  - The clock is a pure function of elapsed time (`phaseNow`), like the Stations one: a throttled
 *    phone repaints late and is never wrong.
 *
 *  THE PLACE (he measured it, 2026-12-20, with a photo). A solid stone and concrete seat, 33 cm deep,
 *  plants behind it. The floor beside it has a step, so the seat is 38 cm high from the upper floor and
 *  53 cm from the lower one. About 180 x 300 cm of floor. 19 stair steps. NOTHING GOES UNDER THE SEAT:
 *  no move may need a leg or foot below it (that is why the inner-thigh side plank became a side lunge).
 *
 *  STAIRS. 3 bouts of 20 s raised peak oxygen uptake about 12% in 6 weeks in untrained women (Allison
 *  2017, https://read.qxmd.com/read/28009784). One house flight is over in seconds, so here a bout is one
 *  minute of fast up and walked down, counted in trips. That adaptation is ours, not the trial's. */

export const HOME_PREFIX = 'hm-';
export const isHomeId = (id: string) => id.startsWith(HOME_PREFIX);

export interface HomeMove {
  id: string;
  name: string;
  /** What the number counts. Seconds and trips are timed: the card gets a Start button. */
  unit: 'reps' | 'seconds' | 'trips';
  sided?: boolean;
  /** Start at the first, move on at the second. For trips there is no target: he beats his last. */
  range?: [number, number];
  /** Trips only: how long one bout lasts. */
  bout?: number;
  how: string[];
  easier?: string;
  /** Shown once every set of his last session reached the top of the range. */
  harder?: string;
}

export interface HomeRoutine {
  id: string;
  name: string;
  minutes: number;
  rounds: number;
  firstWeekRounds: number;
  /** Seconds after the last move of a group. */
  rest: number;
  when: string;
  warmup: string[];
  groups: HomeMove[][];
  after?: string;
}

export const READY_SEC = 5;

export const HOME_ROUTINES: HomeRoutine[] = [
  {
    id: 'glutes',
    name: 'Glutes and chest',
    minutes: 30,
    rounds: 3,
    firstWeekRounds: 2,
    rest: 60,
    when: 'Best on Friday evening or Saturday, so your legs are fresh for Monday.',
    warmup: ['Clear the bench (pot, hose, metal), keep away from the crack, and check the floor is dry', '10 slow squats, no weight', '10 glute bridges on the floor', '10 push-ups with your hands on the bench, from the lower floor (53 cm side)'],
    groups: [
      [
        {
          id: 'hm-split-squat', name: 'Split squat, back foot on the bench', unit: 'reps', sided: true, range: [8, 15],
          how: [
            'Stand on the upper floor, where the bench is 38 cm high. Back to the bench, about 60 cm in front of it.',
            'Put the top of one foot on the bench behind you.',
            'Lean your chest a little forward and go down until the back knee almost touches the floor.',
            'Push up through the heel of the front foot. All reps on one leg, then the other.',
          ],
          easier: 'No balance: keep the back foot on the floor and hold a wall.',
          harder: 'Take 3 seconds to go down and stop 1 second at the bottom.',
        },
        {
          id: 'hm-push-up', name: 'Push-up', unit: 'reps', range: [6, 15],
          how: [
            'Hands on the floor, a little wider than your shoulders. Body in one straight line.',
            'Take 2 seconds to go down until your chest is about 5 cm from the floor, elbows pointing back at an angle.',
            'Push back up. Stop when you could do only 1 or 2 more.',
          ],
          easier: 'Fewer than 6, or your shoulder hurts: hands on the bench from the lower floor (53 cm). Once 15 is easy there, hands on the bench from the upper floor (38 cm), then back to the floor.',
          harder: 'Put your feet on the bench and your hands on the upper floor (38 cm side).',
        },
      ],
      [
        {
          id: 'hm-sl-hip-thrust', name: 'One-leg hip thrust on the bench', unit: 'reps', sided: true, range: [8, 15],
          how: [
            'Fold a towel over the edge of the bench. Sit on the upper floor (38 cm side) with your upper back against it.',
            'One foot flat on the floor, the other leg in the air.',
            'Push through the heel and lift your hips until your body is flat from shoulders to knee.',
            'Squeeze your glute for 1 second at the top, then go down slowly. All reps, then the other leg.',
          ],
          easier: 'Use both feet on the floor.',
          harder: 'Hold the top for 3 seconds on every rep.',
        },
        {
          id: 'hm-side-plank-leg', name: 'Side plank, top leg lifted', unit: 'seconds', sided: true, range: [15, 30],
          how: [
            'Lie on your side with your elbow under your shoulder.',
            'Lift your hips until your body is straight.',
            'Lift the top leg about 30 cm and hold it there.',
          ],
          easier: 'Keep the bottom knee bent on the floor.',
          harder: 'Lift and lower the top leg slowly for the whole time.',
        },
      ],
      [
        {
          id: 'hm-side-step-up', name: 'Sideways step-up', unit: 'reps', sided: true, range: [8, 15],
          how: [
            'Stand on the upper floor (38 cm side), side-on to the bench, with the near foot flat on top of it.',
            'Stand up using only that leg. Do not jump off the floor foot.',
            'Take 3 seconds to lower yourself back down. All reps, then the other leg.',
          ],
          easier: 'Use the first step of the stairs.',
          harder: 'Touch the floor with your heel only and go straight back up.',
        },
        {
          id: 'hm-side-lunge', name: 'Side lunge', unit: 'reps', sided: true, range: [8, 15],
          how: [
            'Stand with your feet together. Take one big step to the side, about 90 cm.',
            'Bend that knee and push your hips back. The other leg stays straight, both feet flat on the floor.',
            'Take 2 seconds to go down until you feel the inside of the straight leg stretch.',
            'Push the floor away and step back to the start. All reps, then the other side.',
          ],
          easier: 'Go down only halfway.',
          harder: 'Stay low for 3 seconds on every rep.',
        },
      ],
    ],
  },
  {
    id: 'core',
    name: 'Core',
    minutes: 15,
    rounds: 3,
    firstWeekRounds: 2,
    rest: 45,
    when: 'Any evening. It does not tire you for the gym.',
    warmup: ['10 slow breaths on your back, knees bent, lower back pressed to the floor'],
    groups: [
      [
        {
          id: 'hm-dead-bug', name: 'Dead bug', unit: 'reps', range: [6, 12],
          how: [
            'On your back, arms straight up, knees bent above your hips.',
            'Press your lower back into the floor and keep it there.',
            'Lower the right arm and the left leg almost to the floor while you breathe out, then come back.',
            'Then the left arm and the right leg. Right and left together count as 1.',
          ],
          easier: 'Move only the legs.',
          harder: 'Take 4 seconds to lower each time.',
        },
        {
          id: 'hm-side-plank', name: 'Side plank', unit: 'seconds', sided: true, range: [20, 45],
          how: [
            'On your side, elbow under your shoulder, feet one on top of the other.',
            'Lift your hips until your body is straight and hold.',
          ],
          easier: 'Keep both knees bent on the floor.',
          harder: 'Lift the top leg.',
        },
      ],
      [
        {
          id: 'hm-reverse-crunch', name: 'Reverse crunch', unit: 'reps', range: [8, 15],
          how: [
            'On your back, hands flat beside you, knees bent above your hips.',
            'Curl your hips up off the floor and bring your knees toward your chest. No swinging.',
            'Take 3 seconds to lower your hips.',
          ],
          easier: 'Lift your hips only 2 or 3 cm.',
          harder: 'Keep your legs almost straight.',
        },
        {
          id: 'hm-plank', name: 'Front plank', unit: 'seconds', range: [20, 60],
          how: [
            'On your elbows and toes, elbows under your shoulders.',
            'Squeeze your glutes and pull your belly in. Stop the set when your lower back starts to sag.',
          ],
          easier: 'Put your knees on the floor.',
          harder: 'Lift one foot 10 cm and change foot halfway.',
        },
      ],
    ],
  },
  {
    id: 'stairs',
    name: 'Stairs',
    minutes: 15,
    rounds: 5,
    firstWeekRounds: 3,
    rest: 60,
    when: 'Finish at least 1 hour before bed.',
    warmup: ['3 minutes up and down the stairs at an easy walk'],
    groups: [
      [
        {
          id: 'hm-stairs', name: 'One minute on the stairs', unit: 'trips', bout: 60,
          how: [
            'Go up all 19 steps as fast as you can, your whole foot on every step.',
            'Walk down with a hand on the rail. Do not run or jump down.',
            'Turn around and go up again until the minute ends. Up and down is 1 trip.',
          ],
          easier: 'Walk up fast instead of running.',
        },
      ],
    ],
    after: 'Walk for 2 minutes to finish. Stop at once if your chest hurts or you feel dizzy.',
  },
];

export const ALL_HOME_MOVES: HomeMove[] = HOME_ROUTINES.flatMap((r) => r.groups.flat());
/** Ids whose logged number is seconds, for the log page. */
export const HOME_SECONDS_IDS: string[] = ALL_HOME_MOVES.filter((m) => m.unit === 'seconds').map((m) => m.id);

/** What to aim for: his weakest set of last time plus a little, inside the range. Null for trips. */
export function homeTarget(m: HomeMove, last: number[]): number | null {
  if (!m.range) return null;
  const [lo, hi] = m.range;
  if (!last.length) return lo;
  return Math.min(hi, Math.max(lo, Math.min(...last) + (m.unit === 'seconds' ? 5 : 1)));
}

/** Every set of the last session at the top of the range (two sets at least): time for the harder one. */
export function toppedOut(m: HomeMove, last: number[]): boolean {
  return !!m.range && last.length >= 2 && Math.min(...last) >= m.range[1];
}

export interface HomePhase { label: string; sec: number; work: boolean }

/** The clock for one timed set. A sided hold does both sides in one press. */
export function workPhases(m: HomeMove, seconds: number): HomePhase[] {
  const ready = { label: 'Get ready', sec: READY_SEC, work: false };
  if (!m.sided) return [ready, { label: m.name, sec: seconds, work: true }];
  return [
    ready,
    { label: 'First side', sec: seconds, work: true },
    { label: 'Change sides', sec: READY_SEC, work: false },
    { label: 'Second side', sec: seconds, work: true },
  ];
}

/** Where the clock is. Null once every phase has run. */
export function phaseNow(phases: HomePhase[], elapsed: number): { index: number; phase: HomePhase; remaining: number } | null {
  let t = Math.max(0, elapsed);
  for (const [index, phase] of phases.entries()) {
    if (t < phase.sec) return { index, phase, remaining: Math.ceil(phase.sec - t) };
    t -= phase.sec;
  }
  return null;
}
