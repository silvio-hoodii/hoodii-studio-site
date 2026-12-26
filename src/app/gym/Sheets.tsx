'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { searchLifts } from '@/lib/gym/search.mts';
import { low, num, setsText } from '@/lib/gym/session.mts';
import { PARTS } from '@/lib/gym/plan.mts';
import type { Lift, PlanLift } from '@/lib/gym/types';
import { platesText, type Gear } from '@/lib/gym/weights.mts';

/* THE THREE THINGS THAT OPEN OVER THE WORKOUT: how a lift goes, doing another one, adding one. The browser's own
 * dialog, so Back, Escape and a tap outside all close it. */
function Sheet({ title, tall, onClose, children }: { title: string; tall?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className={`gym-sheet${tall ? ' tall' : ''}`} aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="gym-sheet-in">
        <div className="gym-sheet-top">
          <h2>{title}</h2>
          <button type="button" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const ask = (l: Lift) => (l.target.w != null ? `${num(l.target.w)} ${l.unit} × ${l.target.r}${l.seconds ? ' seconds' : ''}` : `${l.target.r} ${l.seconds ? 'seconds' : 'reps'}`);
const day = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

export function HowSheet({ lift, why, onClose }: { lift: Lift; why: string | null; onClose: () => void }) {
  const last = lift.turns[0];
  return (
    <Sheet title={lift.name} onClose={onClose}>
      {lift.how && <p>{lift.how}</p>}
      <p><a href={`https://www.youtube.com/results?search_query=${encodeURIComponent(`how to ${lift.name} form`)}`} target="_blank" rel="noreferrer">Watch it done</a></p>
      {why && <><h3>Why it is here</h3><p>{why}</p></>}
      <h3>Today</h3>
      <p>{ask(lift)}. {lift.target.why}{last ? ` Last time, ${day(last.date)}: ${setsText(last.sets, lift.seconds)}.` : ''}</p>
    </Sheet>
  );
}

/** Tap a part of the body or type a word, then tap the lift. What he typed is always an answer too, so there is no dead end. */
interface Where { others: Lift[]; placeOf: (id: string) => number | null; onGo: (id: string) => void; onPick: (id: string, name?: string) => void }
function Find({ others, label, placeOf, onGo, onPick }: Where & { label: string }) {
  const [q, setQ] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const by = useMemo(() => new Map(others.map((l) => [l.id, l])), [others]);
  /* The ones he has done here come first. */
  const typed = q.trim(), part = PARTS.find((x) => x === q), done = (id: string) => (by.get(id)?.turns.length ? 1 : 0);
  const hits = part ? others.filter((l) => l.parts?.includes(part)).sort((a, b) => done(b.id) - done(a.id) || a.name.localeCompare(b.name)) : typed ? searchLifts(q, others, done) : [];
  /* The keyboard takes half the phone: the box goes to the top, so what it finds is above the keys. */
  const up = () => top.current?.scrollIntoView({ block: 'start' });
  return (
    <div className="gym-find" ref={top}>
      <label htmlFor="gym-find">{label}</label>
      <input id="gym-find" type="text" autoComplete="off" autoCorrect="off" enterKeyHint="search" value={part ? '' : q} placeholder="shoulder press, row, curl" onFocus={up} onChange={(e) => { setQ(e.target.value); up(); }} />
      {(!typed || part) && <div className="gym-parts">{PARTS.map((x) => <button type="button" key={x} aria-pressed={part === x} onClick={() => { setQ(part === x ? '' : x); up(); }}>{x}</button>)}</div>}
      {typed && <p className="gym-found" role="status">{hits.length ? `${hits.length} ${hits.length === 1 ? 'exercise' : 'exercises'}` : 'No exercise with that name.'}</p>}
      <div className="gym-hits">
        {hits.map((h) => { const l = by.get(h.id)!, at = placeOf(h.id); return (
          <button type="button" key={h.id} data-hit={h.id} onClick={() => (at == null ? onPick(h.id) : onGo(h.id))}>
            <b>{l.name}</b>
            <span className="tnum">{at == null ? (l.target.w != null || l.turns.length || l.kind === 'body' ? ask(l) : 'you set the weight') : at ? 'in the list today' : 'added today'}</span>
          </button>
        ); })}
        {typed.length > 2 && !part && <button type="button" data-hit="own" onClick={() => onPick(`own-${typed.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'lift'}`, typed.slice(0, 80))}><b>{hits.length ? 'None of these: ' : ''}{typed}</b><span>use this name</span></button>}
      </div>
    </div>
  );
}

export function SwapSheet({ plan, current, gear, backupFree, onPick, onSkip, onClose, ...where }: Where & {
  plan: PlanLift; current: Lift; gear: Gear; backupFree: boolean; onSkip: () => void; onClose: () => void;
}) {
  const b = plan.backup;
  const plates = platesText(b.target.w, b.kind, gear);
  return (
    <Sheet tall title={`Today, instead of ${low(current.name)}`} onClose={onClose}>
      {current.id !== plan.id && <button type="button" className="gym-pick" data-pick="plan" onClick={() => onPick(plan.id)}><b>{plan.name}</b><span>back to the plan, {ask(plan)}</span></button>}
      {current.id !== b.id && backupFree && (
        <button type="button" className="gym-pick" data-pick="backup" onClick={() => onPick(b.id)}>
          <b>{b.name}</b>
          <span className="tnum">{ask(b)}{plates ? `, ${plates}` : b.target.w == null && b.kind !== 'body' ? ', you set the weight' : ''}</span>
        </button>
      )}
      <button type="button" className="gym-skip" onClick={onSkip}>Skip {low(current.name)} today</button>
      <Find {...where} label="Or find another one" onPick={onPick} />
    </Sheet>
  );
}

export function AddSheet({ onClose, ...where }: Where & { onClose: () => void }) {
  return (
    <Sheet tall title="Add an exercise" onClose={onClose}>
      <Find {...where} label="Type any word, or tap a part of the body" />
    </Sheet>
  );
}
