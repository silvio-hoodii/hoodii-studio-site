'use client';

import { useEffect } from 'react';

/* EVERY TAP ON /gym, KEPT AND SENT, so what goes wrong is read from here and not asked of him (2026-12-26, his words: "map
 * every single micro interaction"). Only the button's own name, the lift and set on the screen, the place and the time: never what
 * he types in a note or the search. A tap on nothing is written too: it is a place he expected to work.
 * Read with: node scripts/gym-taps.mjs. It can fail in silence: it never touches a set. */

interface Tap { at: number; what: string; lift: string | null; set: number | null; x: number; y: number; h: number }
const KEY = 'gym:taps';
const MOST = 1500;
let sending = false;

function read(): Tap[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(v) ? (v as Tap[]) : []; } catch { return []; } }
function write(t: Tap[]) { try { if (t.length) localStorage.setItem(KEY, JSON.stringify(t.slice(-MOST))); else localStorage.removeItem(KEY); } catch { /* a private window keeps none */ } }

async function send(date: string) {
  const taps = read().slice(0, 400), last = taps.at(-1);
  if (sending || !last) return;
  sending = true;
  try {
    const r = await fetch('/gym/api/taps', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: `${date}:${taps[0]!.at}:${taps.length}`, date, taps }) });
    /* Refused for good or taken: either way these are not sent again. No sign-in, or no signal: later. */
    if (r.ok || r.status === 400) write(read().slice(taps.length));
  } catch { /* no signal: they wait */ } finally { sending = false; }
}

export function useTaps(date: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const tap = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      const b = t?.closest('button, a, summary, label, input, textarea');
      const bar = document.querySelector<HTMLElement>('.gym-card');
      const what = b ? b.getAttribute('data-tap') ?? (b.matches('input, textarea') ? `box ${b.id}` : b.getAttribute('aria-label') ?? (b as HTMLElement).innerText ?? '') : `nothing: ${t?.closest('[class]')?.getAttribute('class') ?? ''}`;
      write([...read(), { at: Date.now(), what: what.replace(/\s+/g, ' ').slice(0, 80), lift: bar?.dataset.lift ?? null, set: Number(bar?.dataset.n) || null, x: Math.round(e.clientX), y: Math.round(e.clientY), h: window.innerHeight }]);
    };
    const go = () => { void send(date); };
    const away = () => { if (document.visibilityState === 'hidden') go(); };
    document.addEventListener('click', tap, true);
    document.addEventListener('visibilitychange', away);
    const every = setInterval(go, 45_000);
    return () => { document.removeEventListener('click', tap, true); document.removeEventListener('visibilitychange', away); clearInterval(every); };
  }, [date, on]);
}
