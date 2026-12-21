'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HOME_ROUTINES, homeTarget, phaseNow, toppedOut, workPhases,
  type HomeMove, type HomePhase, type HomeRoutine,
} from '@/lib/gym/home';
import { shortDate } from '@/lib/format';

/* THE HOME TAB. What is in it and why: the top of src/lib/gym/home.ts.
 *
 * Every step of every move is on the screen, nothing behind a tap: he reads it on the floor, between
 * sets. Like StationsTab it is rendered only after a tap (or GymClient's restore effect), so it never
 * runs on the server, and it writes only through GymClient (`onLog`, `onUndo`), which owns the offline
 * queue and the 401. Classes are the Stations ones; `.ex` stays reserved for gym cards. */

const ROUTINE_KEY = 'gym:home:routine';

/* The running clock survives a tab switch or a reload (2026-12-20 audit: it was lost, Stations kept its). */
const RUN_KEY = 'gym:home:run';
/* Above these a number is a typo, not a set (99999 seconds of plank was accepted). */
const MAX_BY_UNIT = { reps: 100, seconds: 600, trips: 60 } as const;

interface Run { phases: HomePhase[]; startedAt: number; endLabel: string; moveId: string | null }
export interface HomeLast { date: string; reps: number[] }

interface Props {
  nextName: string;
  logged: { id: string; reps: string }[];
  last: Record<string, HomeLast | null>;
  onLog: (m: HomeMove, reps: string) => void;
  onUndo: (m: HomeMove) => void;
}

/* Read only from taps. Named, because the lint cannot see that `start` never runs during a render. */
const wallClock = () => Date.now();
const saveable = (m: HomeMove, value: string) => value !== '' && Number(value) > 0 && Number(value) <= MAX_BY_UNIT[m.unit];
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export default function HomeTab({ nextName, logged, last, onLog, onUndo }: Props) {
  const [routineId, setRoutineId] = useState(() => {
    try { return localStorage.getItem(ROUTINE_KEY) ?? HOME_ROUTINES[0]!.id; } catch { return HOME_ROUTINES[0]!.id; }
  });
  const routine = HOME_ROUTINES.find((r) => r.id === routineId) ?? HOME_ROUTINES[0]!;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [run, setRunState] = useState<Run | null>(() => {
    try {
      const r = JSON.parse(sessionStorage.getItem(RUN_KEY) ?? 'null') as Run | null;
      if (!r || !Array.isArray(r.phases)) return null;
      const total = r.phases.reduce((s, p) => s + p.sec, 0);
      /* A clock that ended more than two minutes ago is history, not a screen to come back to. */
      return Date.now() - r.startedAt < (total + 120) * 1000 ? r : null;
    } catch { return null; }
  });
  const setRun = (r: Run | null) => {
    setRunState(r);
    try { if (r) sessionStorage.setItem(RUN_KEY, JSON.stringify(r)); else sessionStorage.removeItem(RUN_KEY); } catch { /* private window */ }
  };
  const [now, setNow] = useState(() => Date.now());
  const at = run ? phaseNow(run.phases, (now - run.startedAt) / 1000) : null;
  const running = !!at;

  function pick(id: string) {
    setRoutineId(id);
    setRun(null);
    try { localStorage.setItem(ROUTINE_KEY, id); } catch { /* a private window */ }
  }

  /* The tick only redraws: the clock is read off the wall, so a throttled phone is late, never wrong. */
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(iv);
  }, [running]);

  /* The screen stays on while the clock runs: the phone is on the floor and nobody touches it. */
  useEffect(() => {
    if (!running || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = () => {
      navigator.wakeLock.request('screen')
        .then((l) => { if (gone) void l.release(); else lock = l; })
        .catch(() => {});
    };
    take();
    const onVisible = () => { if (document.visibilityState === 'visible') take(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [running]);

  /* Made inside a tap, because a browser refuses sound without one. High means work, low means stop. */
  const audio = useRef<AudioContext | null>(null);
  function beep(ms: number, hz: number) {
    const ctx = audio.current;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.value = 0.25;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
  }
  const heard = useRef('');
  const index = at ? at.index : run ? -1 : null;
  const remaining = at?.remaining ?? 0;
  useEffect(() => {
    if (index == null) { heard.current = ''; return; }
    const key = `${index}:${remaining}`;
    if (key === heard.current) return;
    const changed = heard.current !== '' && !heard.current.startsWith(`${index}:`);
    heard.current = key;
    if (changed) {
      beep(500, at?.phase.work ? 880 : 440);
      if (navigator.vibrate) navigator.vibrate(300);
    } else if (index >= 0 && remaining <= 3) {
      beep(120, 660);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, remaining]);

  function start(phases: HomePhase[], endLabel: string, moveId: string | null) {
    if (!audio.current && window.AudioContext) audio.current = new AudioContext();
    void audio.current?.resume();
    heard.current = '';
    const t = wallClock();
    setNow(t);
    setRun({ phases, startedAt: t, endLabel, moveId });
  }

  function save(r: HomeRoutine, group: HomeMove[], m: HomeMove, value: string) {
    if (!saveable(m, value)) return;
    onLog(m, value);
    setTyped((p) => ({ ...p, [m.id]: '' }));
    /* Rest comes after the whole group, and not after the last set of it. */
    const setsNow = logged.filter((l) => l.id === m.id).length + 1;
    if (m === group[group.length - 1] && setsNow < r.rounds) {
      start([{ label: 'Rest', sec: r.rest, work: false }], 'Rest is over. Next round', null);
    } else {
      setRun(null);
    }
  }

  return (
    <div className="home-tab">
      <div className="count" style={{ marginTop: 22 }}>Home</div>
      <p className="lede" style={{ marginTop: 6 }}>Next at the gym: {nextName}.</p>
      <div className="st-choice">
        {HOME_ROUTINES.map((r) => (
          <button key={r.id} className={`st-opt${r.id === routine.id ? ' on' : ''}`} aria-pressed={r.id === routine.id} onClick={() => pick(r.id)}>
            {r.name}, {r.minutes} min
          </button>
        ))}
      </div>

      {run && (
        <div className={`st-clock${at?.phase.work ? ' work' : ''}`}>
          <div className="st-phase" role="status">{at ? at.phase.label : run.endLabel}</div>
          {at && <div className="st-clock-time tnum">{mmss(at.remaining)}</div>}
          <button className="ghost st-sound" onClick={() => setRun(null)}>{at ? 'Stop the clock' : 'Close'}</button>
        </div>
      )}

      <p className="lede" style={{ marginTop: 14 }}>
        {routine.rounds} rounds. The first week, {routine.firstWeekRounds}. {routine.when}
      </p>
      <h2 className="st-step">Warm up</h2>
      <ul className="st-warm">{routine.warmup.map((w) => <li key={w}>{w}</li>)}</ul>

      {routine.groups.map((group, gi) => (
        <div key={`${routine.id}-${gi}`}>
          <h2 className="st-step">
            {group.length > 1
              ? `${gi + 1}. One set of each, rest ${routine.rest} seconds, repeat`
              : `Rest ${routine.rest} seconds between minutes`}
          </h2>
          {group.map((m) => {
            const done = logged.filter((l) => l.id === m.id).map((l) => l.reps);
            const before = last[m.id] ?? null;
            const target = homeTarget(m, before?.reps ?? []);
            const seconds = m.bout ?? target ?? 0;
            const unit = `${m.unit}${m.sided ? ' each side' : ''}`;
            /* An empty box saves only a number he did: today's set, or the hold the clock just ran for
               THIS move. Before any clock ran it offered the target, and one tap saved a hold never done
               (2026-12-20 audit). */
            const clockDone = !!run && !at && run.moveId === m.id;
            const ghost = done[done.length - 1] ?? (m.unit === 'seconds' && clockDone ? String(seconds) : '');
            const value = typed[m.id] || ghost;
            return (
              <div className="st-card" key={m.id} data-move={m.id}>
                <div className="st-person-head">
                  <span className="st-card-title">{m.name}</span>
                  <span className="quiet tnum">{done.length > routine.rounds ? `${done.length} sets` : `${done.length} of ${routine.rounds}`}</span>
                </div>
                <div className="st-hold tnum">
                  {target != null ? `Do ${target} ${unit}` : 'Count your trips'}
                  {before && `. Last ${shortDate(before.date)}: ${before.reps.join(', ')}`}
                </div>
                <ol className="st-how">{m.how.map((h) => <li key={h}>{h}</li>)}</ol>
                {m.easier && <div className="st-cue">Too hard? {m.easier}</div>}
                {m.harder && toppedOut(m, before?.reps ?? []) && <div className="st-hold">Now harder: {m.harder}</div>}
                {m.unit !== 'reps' && (
                  <button
                    className="ghost st-sound"
                    onClick={() => start(workPhases(m, seconds), m.unit === 'trips' ? 'Stop. Write your trips' : 'Stop. Save it below', m.id)}
                  >
                    Start {seconds} seconds{m.sided ? ' each side' : ''}
                  </button>
                )}
                <div className="extra-row">
                  <input
                    className={`extra-num${ghost ? ' free-ghost' : ''}`}
                    inputMode="numeric"
                    value={typed[m.id] ?? ''}
                    placeholder={ghost ? `${ghost} ${unit}` : unit}
                    aria-label={`${m.name}, ${unit}`}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '');
                      setTyped((p) => ({ ...p, [m.id]: digits }));
                    }}
                  />
                  <button className="btn" onClick={() => save(routine, group, m, value)} disabled={!saveable(m, value)}>
                    {saveable(m, value) ? `Save ${value}` : 'Save'}
                  </button>
                </div>
                {done.length > 0 && (
                  <div className="extra-item tnum">
                    Saved: {done.join(' · ')}{' · '}
                    <button className="extra-rm" onClick={() => onUndo(m)}>take back the last one</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      {routine.after && <p className="lede" style={{ marginTop: 18 }}>{routine.after}</p>}
    </div>
  );
}
