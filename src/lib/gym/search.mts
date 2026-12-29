/* FINDING A LIFT BY TYPING, rewritten 2026-12-26. He typed "every single word" of the seated shoulder press and it did not show: the
 * search knew only the words of OUR name for a lift, "shoulder" alone did not count for a press, the list stopped at six
 * without saying so, and one space in the wrong place found nothing. Now a lift answers to its name, the catalogue's name, what
 * people call it, its muscles and its equipment; everything that fits is listed; and a near miss is still an answer.
 * Pure. session.test.ts types every word of every lift, with typos, and each one has to come up. */

export interface Entry { id: string; name: string; words?: string[] }

/* What people call a lift, when neither its name nor its muscles say it. */
const CALLED: Record<string, string[]> = {
  'machine-shoulder-press': ['seated shoulder press machine'],
  'db-seated-ohp': ['seated dumbbell shoulder press'],
  'arnold-press': ['seated'],
  'smith-overhead-press': ['seated'],
  'bb-overhead-press': ['standing barbell overhead press'],
  'bb-curl': ['ez curl', 'barbell curl'],
  'db-hammer-curl': ['neutral grip'],
  'heavy-goblet-squat': ['dumbbell squat'],
  'sumo-goblet-squat': ['sumo goblet squat'],
  'tricep-pushdown': ['push down', 'rope', 'cable tricep extension'],
  'lat-pulldown': ['pull down', 'cable'],
  'hanging-leg-raise': ['hanging leg raise'],
  'farmer-carry': ['farmers walk'],
  'machine-hip-thrust': ['glute bridge'],
  'pec-deck': ['butterfly', 'pec deck'],
  'pec-deck-fly': ['butterfly', 'pec deck'],
  'cable-fly': ['crossover'],
  'chest-supported-row': ['chest supported row'],
  'ez-skullcrusher': ['skull crusher', 'lying tricep extension'],
  'db-skullcrusher': ['skull crusher', 'lying tricep extension'],
  'machine-ab-crunch': ['crunch'],
  'lumbar-extension': ['hyperextension'],
  'back-extension': ['hyperextension'],
  'leg-extension': ['quad extension'],
  'machine-hip-abduction': ['abductor'],
  'machine-hip-adduction': ['adductor'],
  'conventional-deadlift': ['conventional'],
};

/** Long forms, on what he types and on the names alike. */
const SAME: [RegExp, string][] = [
  [/\b(bb|bar bell)\b/g, 'barbell'], [/\b(db|dbs|dumbells?|dumbel)\b/g, 'dumbbell'], [/\bkb\b/g, 'kettlebell'],
  [/\bohp\b/g, 'overhead press'], [/\brdls?\b/g, 'romanian deadlift'], [/\bover head\b/g, 'overhead'], [/\bmilitary\b/g, 'overhead'],
  [/\bpush ?downs?\b/g, 'pushdown'], [/\bpull ?downs?\b/g, 'pulldown'], [/\bpull ?ups?\b/g, 'pullup'], [/\bchin ?ups?\b/g, 'pullup'], [/\bpush ?ups?\b/g, 'pushup'],
  [/\bstep ?ups?\b/g, 'stepup'], [/\bskull ?crushers?\b/g, 'skullcrusher'], [/\bext\b/g, 'extension'], [/\bside raises?\b/g, 'lateral raise'], [/\bcalves\b/g, 'calf'],
];
const one = (w: string) => (w.length > 2 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
function tokens(text: string): string[] {
  let t = text.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ');
  for (const [re, to] of SAME) t = t.replace(re, to);
  return t.split(' ').filter(Boolean).map(one);
}

/* Said around a lift rather than the lift: they help the order and never rule one out. */
const SOFT = new Set(['the', 'a', 'of', 'on', 'my', 'with', 'and', 'to', 'at', 'in', 'for', 'kg', 'per', 'each', 'side', 'plate', 'loaded', 'weight', 'exercise', 'fixed', 'w', 'x', 'machine']);

/** Edits between two words; two neighbours swapped are one. */
function edits(a: string, b: string): number {
  let two: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? two[j - 2]! + 1 : Infinity;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), swap);
    }
    two = prev; prev = cur;
  }
  return prev[b.length]!;
}
const near = (a: string, b: string) => {
  const n = Math.max(a.length, b.length);
  return Math.min(a.length, b.length) >= 4 && n >= 5 && Math.abs(a.length - b.length) <= 2 && edits(a, b) <= (n >= 8 ? 2 : 1);
};

interface Card { entry: Entry; own: Set<string>; tags: Set<string>; joined: string[] }
interface Book { cards: Card[]; vocab: Set<string> }
const books = new WeakMap<Entry[], Book>();
function bookOf(index: Entry[]): Book {
  let b = books.get(index);
  if (!b) {
    const cards = index.map((entry): Card => {
      const called = CALLED[entry.id] ?? [];
      return { entry, own: new Set([...tokens(entry.name), ...entry.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(one)]), tags: new Set([...called, ...(entry.words ?? [])].flatMap(tokens)), joined: [entry.name, ...called].map((n) => tokens(n).join('')) };
    });
    b = { cards, vocab: new Set(cards.flatMap((c) => [...c.own, ...c.tags])) };
    books.set(index, b);
  }
  return b;
}

/** Every lift that fits, best first, all of them. A lift with every word he typed comes first; when few have them all, the ones
 *  that have most follow; and when the words themselves are broken, the closest spelling. `prefer`: he has done it before. */
export function searchLifts(text: string, index: Entry[], prefer: (id: string) => number = () => 0): Entry[] {
  const q = tokens(text);
  if (!q.length) return [];
  const { cards, vocab } = bookOf(index);
  const hard = q.filter((w) => !SOFT.has(w)), need = hard.length ? hard : q;
  /* A real word is never read as a typo of another one: abduction is not adduction. */
  const worth = (w: string, set: Set<string>) => {
    if (set.has(w)) return 3;
    for (const x of set) if (x.startsWith(w)) return 2.5;
    if (!vocab.has(w)) for (const x of set) if (near(w, x) || (w.length >= 5 && x.length > w.length && near(w, x.slice(0, w.length)))) return 2;
    return 0;
  };
  /* Spelling is only in doubt when a word is not one of ours. */
  const joined = q.every((w) => vocab.has(w)) ? '' : q.join('');
  const rows = cards.map((c) => {
    let score = 0, met = 0;
    for (const w of q) {
      const s = Math.max(worth(w, c.own), worth(w, c.tags) * 0.7);
      score += s;
      if (s && need.includes(w)) met++;
    }
    const spelled = joined.length >= 6 ? Math.max(...c.joined.map((n) => 1 - edits(joined, n) / Math.max(joined.length, n.length))) : 0;
    /* The shorter name wins a tie: "plank" is the plank. */
    return { entry: c.entry, all: met === need.length, met, spelled, rank: score + spelled + prefer(c.entry.id) * 0.5 - c.own.size * 0.05 };
  });
  const order = (a: { rank: number; entry: Entry }, b: { rank: number; entry: Entry }) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name);
  const all = rows.filter((r) => r.all).sort(order);
  if (all.length >= 5) return all.map((r) => r.entry);
  const rest = rows.filter((r) => !r.all);
  const typo = rest.filter((r) => r.spelled >= 0.65).sort((a, b) => b.spelled - a.spelled);
  const most = Math.max(0, ...rest.map((r) => r.met));
  const some = need.length > 1 && most ? rest.filter((r) => r.met === most && r.spelled < 0.65).sort(order).slice(0, 8) : [];
  return [...all, ...typo, ...some].map((r) => r.entry);
}
