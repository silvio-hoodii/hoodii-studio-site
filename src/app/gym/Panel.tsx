'use client';

/* THE NUMBERS OF ONE SET. Three shapes, and each always means the same (2026-12-26: "am i supposed to guessed by size and being
 * center that the log number is the one in center?"):
 *
 *   a grey key      changes something. Minus and plus say the number they give: on a machine a bare plus is a guess (weights.mts)
 *   a dark box      is the value that gets saved, with its name above it and a pencil in it: tap it and type
 *   the yellow bar  saves it (GymApp.tsx), and nothing else on the page is yellow
 *
 * The number keys are the page's own, so the phone's keyboard never covers the button that saves. */

export interface Typing { what: 'w' | 'r'; text: string }
const show = (n: number) => String(Math.round(n * 100) / 100);

export function Pick({ what, label, hint, value, unit, below, above, typing, onPick, onType }: {
  what: 'w' | 'r'; label: string; hint?: string | null; value: number | null; unit: string; below: number | null; above: number | null;
  typing: Typing | null; onPick: (n: number) => void; onType: () => void;
}) {
  const on = typing?.what === what, kind = what === 'w' ? 'weight' : 'reps', shown = on && typing.text ? typing.text : value == null ? null : show(value);
  const side = (n: number | null, sign: string, where: string) => (
    <button type="button" className="gym-key" disabled={n == null} data-to={n == null ? undefined : show(n)} data-tap={n == null ? undefined : `${where} ${kind} ${show(n)}`}
      aria-label={n == null ? `No ${where} ${kind} known` : `Change to ${show(n)}`} onClick={() => { if (n != null) onPick(n); }}>
      <b aria-hidden="true">{sign}</b>{n != null && <span className="tnum" aria-hidden="true">to {show(n)}</span>}
    </button>
  );
  return (
    <div className="gym-num" data-num={what}>
      <p className="gym-num-label"><b>{label}</b>{hint && <span className="tnum">{hint}</span>}</p>
      <div className="gym-step">
        {side(below, '−', 'lower')}
        <button type="button" className={`gym-val${on ? ' on' : ''}`} data-tap={`type ${kind}`} aria-expanded={on} aria-label={`${label}: ${shown ?? 'not set'} ${shown ? unit : ''}. Tap to type`} onClick={onType}>
          {shown == null ? <em>{on ? 'Type it' : 'Tap to type'}</em> : <><strong className="tnum">{shown}</strong>{unit && <span>{unit}</span>}</>}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-5L16.5 3.5l4 4L9 19z" /></svg>
        </button>
        {side(above, '+', 'higher')}
      </div>
    </div>
  );
}

export function Pad({ typing, onChange }: { typing: Typing; onChange: (text: string) => void }) {
  const press = (k: string) => {
    if (k === 'back') return onChange(typing.text.slice(0, -1));
    if (k === '.' && (typing.what === 'r' || typing.text.includes('.'))) return;
    if (typing.text.length < 6) onChange(typing.text + k);
  };
  return (
    <div className="gym-pad" role="group" aria-label="Numbers">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'].map((k) => (
        <button type="button" key={k} data-key={k} data-tap={`key ${k}`} disabled={k === '.' && typing.what === 'r'} aria-label={k === 'back' ? 'Delete' : k} onClick={() => press(k)}>{k === 'back' ? '⌫' : k}</button>
      ))}
    </div>
  );
}

/** The number typed, or null while it is not one a set can have. */
export function typed(t: Typing | null): number | null {
  const v = t && t.text !== '' ? Number(t.text) : NaN;
  if (!Number.isFinite(v) || v <= 0 || v > 1000) return null;
  return t!.what === 'r' ? Math.round(v) : Math.round(v * 100) / 100;
}
