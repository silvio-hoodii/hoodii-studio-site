'use client';

/* THE NUMBERS OF ONE SET. A number is changed one way: tap the one beside it, or tap it and type. The buttons beside it
 * say the number they give, never "+": on a machine a plus is a guess (weights.mts, `beside`). The keys are the page's own,
 * so the phone's keyboard never covers the button that saves. */

export interface Typing { what: 'w' | 'r'; text: string }
const show = (n: number) => String(Math.round(n * 100) / 100);

/** `below` and `above`: nearest first, two of each at most. */
export function Pick({ what, value, unit, below, above, typing, onPick, onType }: {
  what: 'w' | 'r'; value: number | null; unit: string; below: number[]; above: number[];
  typing: Typing | null; onPick: (n: number) => void; onType: () => void;
}) {
  const on = typing?.what === what, name = what === 'w' ? 'weight' : unit;
  const side = (n: number | undefined, where: string, k: number) => (n == null
    ? <span key={`${where}${k}`} />
    : <button key={`${where}${k}`} type="button" className="tnum" data-tap={`${where} ${what === 'w' ? 'weight' : 'reps'} ${show(n)}`} aria-label={`${show(n)} ${unit}`} onClick={() => onPick(n)}>{show(n)}</button>);
  return (
    <div className={`gym-num${on ? ' on' : ''}`} data-num={what}>
      {[1, 0].map((k) => side(below[k], 'lower', k))}
      <button type="button" className="gym-num-now tnum" data-tap={`type ${what === 'w' ? 'weight' : 'reps'}`} aria-expanded={on} aria-label={`${value == null ? 'No' : show(value)} ${name}. Tap to type it`} onClick={onType}>
        <b>{on && typing.text ? typing.text : value == null ? '?' : show(value)}</b> <span>{unit}</span>
      </button>
      {[0, 1].map((k) => side(above[k], 'higher', k))}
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
