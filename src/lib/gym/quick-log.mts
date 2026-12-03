/* QUICK LOG: what he types between sets, read into sets.
 *
 * His words, 2026-12-03: "because it's so damn hard for me to, in the UX UI, swap an exercise, then I
 * just find myself taking notes ... I just have to do it fast so I don't lose time keeping track of
 * everything." From 2026-11-22 to 12-03 most of every session reached the log through the note box,
 * and his notes were already nearly a format: "Leg extension 70kgx10x3", "Did bb row 60x8x3 with
 * goblet db 30x10x3", "Leg press 140x8 160x6 180x5". So the box he already uses becomes the input,
 * and this file turns its text into rows.
 *
 * IT NEVER WRITES ON A GUESS IT HAS NOT SHOWN HIM. The page renders every parsed line ("BB Row, 60 kg
 * x 8, 3 sets") before anything is saved, and a line this file is not sure of is saved as a NOTE, the
 * exact thing that happened before it existed. A wrong guess caught at the rack costs a tap; a wrong
 * guess written silently is the "80x3" problem of note #80 (three sets or three reps?) repeated in
 * the table where nobody reads it.
 *
 * Pure: no React, no database. `quick-log.test.ts` runs his real notes through it.
 */

export interface QuickEntry {
  id: string;
  name: string;
  /** false for bodyweight lifts: "10x3" then means reps x sets, not weight x reps. */
  loadable: boolean;
  /** Ids in a curated phrase list, for the ways he writes a lift that no catalogue name says. */
  phrases?: string[];
}

export interface QuickSet {
  weight: number | null;
  reps: number | null;
}

export interface QuickLine {
  /** The text of this segment, as he typed it. */
  raw: string;
  /** The lift it was read as, or null when nothing matched well enough to write. */
  match: { id: string; name: string } | null;
  sets: QuickSet[];
  /** True only when the lift AND at least one set were read. Anything else goes to the note. */
  ok: boolean;
}

/* HOW HE WRITES LIFTS THAT NO CATALOGUE NAME SAYS, from his notes #60 to #87. One place, read by the
   matcher as extra names for the id. Add a phrase here when the page reads one of his lines wrong. */
export const PHRASES: Record<string, string[]> = {
  'bb-curl': ['ez curl', 'ez bar curl', 'barbell curl', 'bar curl', 'fixed bar curl'],
  'ez-overhead-tricep-extension': ['ez bar overhead', 'ez overhead', 'overhead ez'],
  'bb-overhead-press': ['standing bb press', 'standing press', 'overhead bb shoulder', 'bb shoulder press'],
  'db-seated-ohp': ['seated shoulder press', 'seated db shoulder press', 'seated db press'],
  'heavy-goblet-squat': ['goblet', 'goblet squat', 'goblet db'],
  'sumo-goblet-squat': ['sumo squat', 'sumo squat db', 'sumo goblet'],
  'tricep-pushdown': ['tricep push down', 'push down', 'pushdown'],
  'hanging-leg-raise': ['hanging knee raise', 'knee raise', 'leg raise'],
  'farmer-carry': ['farmer carry', 'farmers carry', 'farmer walk'],
  'leg-curl': ['seated leg curl', 'leg curl'],
  'machine-hip-thrust': ['hip thrust', 'hip thrust machine'],
  'db-lateral-raise': ['lat raise', 'lateral raise', 'side raise'],
  'romanian-deadlift': ['rdl', 'bb rdl', 'romanian deadlift'],
};

/* Words that carry no identity: what he says around a lift rather than the lift. */
const FILLER = new Set([
  'did', 'i', 'im', 'the', 'a', 'of', 'per', 'side', 'kg', 'kgs', 'then', 'also', 'instead', 'and',
  'superset', 'super', 'set', 'sets', 'with', 'paired', 'it', 'on', 'my', 'some', 'x', 'woth', 'wiht', 'siperset',
  'each', 'total', 'weight', 'fixed', 'plates', 'plate', 'loaded',
]);

/* Spellings collapsed to one token, on both his text and the catalogue names. */
const CANON: [RegExp, string][] = [
  [/\b(barbell|bar bell)\b/g, 'bb'],
  [/\b(dumbbells?|dumbells?|dbs)\b/g, 'db'],
  [/\b(overhead|shoulder|military) press\b/g, 'ohp'],
  [/\bromanian deadlifts?\b/g, 'rdl'],
  [/\bpush ?downs?\b/g, 'pushdown'],
  [/\bpull ?downs?\b/g, 'pulldown'],
  [/\bpull[- ]?ups?\b/g, 'pullup'],
  [/\btriceps?\b/g, 'tricep'],
  [/\bbiceps?\b/g, 'bicep'],
  [/\bext\b/g, 'extension'],
  [/\blat raises?\b/g, 'lateral raise'],
];

function canon(text: string): string {
  let t = text.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9.\s-]/g, ' ').replace(/-/g, ' ');
  for (const [re, to] of CANON) t = t.replace(re, to);
  return t;
}

/** Identity tokens of a phrase: canonical, singular, no filler, no numbers. */
export function tokens(text: string): string[] {
  return canon(text)
    .split(/\s+/)
    .filter((w) => w && !/\d/.test(w) && !FILLER.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/* One edit apart counts as the same word for words of five letters or more: "tricpe", "caryy". */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const sub = prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      /* a swap of two neighbours is one edit: "tricpe" is "tricep" with the last two letters crossed. */
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? prev[j - 2]! + 1 : Infinity;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, sub, swap);
    }
    prev = cur;
  }
  return prev[n]! <= 1;
}

/* Identity tokens that say nothing alone: a line reading only "db" is not a lift. */
const WEAK = new Set(['bb', 'db', 'ez', 'bar', 'cable', 'seated', 'standing', 'heavy', 'single', 'arm', 'leg']);

/* A WORD THE CATALOGUE ITSELF USES MATCHES ONLY ITSELF. "abduction" and "adduction" are one edit
   apart, and until the 2026-12-03 adversary review a line naming the abduction machine was written as
   the adduction machine. The fuzzy match is for his typos ("tricpe"), never for a real word. */
const vocabCache = new WeakMap<QuickEntry[], Set<string>>();
function vocabOf(index: QuickEntry[]): Set<string> {
  let v = vocabCache.get(index);
  if (!v) {
    v = new Set();
    for (const e of index) for (const n of [e.name, ...(e.phrases ?? []), ...(PHRASES[e.id] ?? [])]) for (const t of tokens(n)) v.add(t);
    vocabCache.set(index, v);
  }
  return v;
}

function score(q: string[], c: string[], vocab: Set<string>): { s: number; strong: number } {
  const eq = (w: string, x: string) => w === x || (!vocab.has(w) && near(w, x));
  let hit = 0, strong = 0;
  for (const w of q) {
    if (c.some((x) => eq(w, x))) { hit++; if (!WEAK.has(w)) strong++; }
  }
  const missC = c.filter((x) => !q.some((w) => eq(w, x))).length;
  const missQ = q.length - hit;
  return { s: hit * 2 - missC * 0.5 - missQ * 0.3, strong };
}

/** The best lift for a phrase. `prefer` ranks ids on today's card first on a tie, then the week's. */
export function matchLift(text: string, index: QuickEntry[], prefer: (id: string) => number = () => 0):
  { entry: QuickEntry; s: number } | null {
  const q = tokens(text);
  if (!q.length) return null;
  const vocab = vocabOf(index);
  /* Each lift's best score over its names. */
  const byId = new Map<string, { entry: QuickEntry; s: number }>();
  for (const e of index) {
    const names = [e.name, ...(e.phrases ?? []), ...(PHRASES[e.id] ?? [])];
    for (const n of names) {
      const c = tokens(n);
      if (!c.length) continue;
      const { s, strong } = score(q, c, vocab);
      if (strong === 0) continue;
      const cur = byId.get(e.id);
      if (!cur || s > cur.s) byId.set(e.id, { entry: e, s });
    }
  }
  const ranked = [...byId.values()].sort((a, b) => b.s - a.s);
  const top = ranked[0];
  /* Half the words he wrote have to be the lift's own, or it is a guess. */
  if (!top || top.s < Math.max(1.5, q.length * 0.6)) return null;
  /* A TIE IS NOT A GUESS TO MAKE. "curl", "squat", "press" each fit several lifts equally, and picking
     the one on today's card wrote "curl 16x10" onto the leg curl. Two lifts level on score go to the
     note instead; the card he is standing at only breaks a tie between names of the SAME lift. */
  const level = ranked.filter((r) => Math.abs(r.s - top.s) < 0.01);
  if (level.length > 1) {
    const bestRank = Math.max(...level.map((r) => prefer(r.entry.id)));
    const atRank = level.filter((r) => prefer(r.entry.id) === bestRank);
    if (atRank.length > 1 || bestRank === 0) return null;
    /* On the card beats off it only when exactly one of the tied lifts is on the card AND every word he
       wrote is in its name: "leg curl" on Lower 1, never "curl". */
    const only = atRank[0]!;
    const names = [only.entry.name, ...(only.entry.phrases ?? []), ...(PHRASES[only.entry.id] ?? [])].map((n) => tokens(n));
    if (!names.some((c) => q.every((w) => c.includes(w)))) return null;
    return { entry: only.entry, s: only.s };
  }
  return { entry: top.entry, s: top.s };
}

/* NUMBERS. Every way he has written them:
 *   "60x8x3"          60 kg, 8 reps, 3 sets
 *   "70kgx10x3"       the same with a unit in it
 *   "36kgx 10 x 3"    spaces anywhere
 *   "140x8 160x6 180x5"  three sets, one each
 *   "32.9 x 9"        one set
 *   "x3" alone        three sets, numbers unknown (not written: nothing to progress from)
 *   bodyweight "10x3" reps x sets */
function readSets(text: string, loadable: boolean): QuickSet[] {
  const t = text.toLowerCase().replace(/kgs?/g, ' ').replace(/\s*[x×*]\s*/g, 'x');
  const out: QuickSet[] = [];
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)x(\d+)s?(?:x(\d+))?/g)) {
    const a = Number(m[1]), b = Number(m[2]), c = m[3] != null ? Number(m[3]) : null;
    if (!loadable) {
      /* Bodyweight: "10x3" is ten reps three times; "10" alone after it is not reached here. */
      const reps = a, n = c ?? b;
      for (let i = 0; i < Math.min(n, 10); i++) out.push({ weight: null, reps });
      continue;
    }
    const n = c ?? 1;
    for (let i = 0; i < Math.min(n, 10); i++) out.push({ weight: a, reps: b });
  }
  /* "32.9 x 9 tricep push down x3": one weight-by-reps and a lone "x3" elsewhere means three sets of it. */
  if (out.length === 1 && loadable) {
    const rest = t.replace(/(\d+(?:\.\d+)?)x(\d+)s?(?:x(\d+))?/g, ' ');
    const lone = rest.match(/(?:^|[a-z\s])x(\d+)\b/);
    const n = lone ? Number(lone[1]) : 1;
    for (let i = 1; i < Math.min(n, 10); i++) out.push({ ...out[0]! });
  }
  if (!out.length && !loadable) {
    /* "hanging knee raise 10" : one set of ten. */
    const lone = t.match(/(?:^|\s)(\d+)(?:\s|$|s\b)/);
    if (lone) out.push({ weight: null, reps: Number(lone[1]) });
  }
  return out;
}

/* Where one lift ends and the next begins in a line he typed. */
const SPLIT = /\n|;|,|\+|\b(?:super ?set|siperset)?\s*(?:with|woth|wiht|paired with|then|and)\b/i;

/** His text, read into lines. Every segment comes back, matched or not, so nothing he typed is lost. */
export function parseQuickLog(text: string, index: QuickEntry[], prefer?: (id: string) => number): QuickLine[] {
  const segs = text.split(new RegExp(SPLIT.source, 'gi')).map((s) => (s ?? '').trim()).filter((s) => /[a-z]/i.test(s));
  const lines: QuickLine[] = [];
  for (const raw of segs) {
    const name = raw.replace(/\d+(?:\.\d+)?\s*(?:kgs?)?\s*(?:[x×*]\s*\d+\s*)*s?\b/gi, ' ').replace(/\bx\s*\d+\b/gi, ' ');
    const hit = matchLift(name, index, prefer);
    const sets = hit ? readSets(raw, hit.entry.loadable) : [];
    /* A NUMBER IT DID NOT READ MEANS IT MAY HAVE READ THE OTHERS WRONG. "leg press 3x10 60kg" parsed as
       3 kg x 10; "60kg 3x10" the same. Any digit left once the sets are taken out sends the line to the
       note, where a person reads it, rather than writing a guess into the log. */
    const leftover = raw.toLowerCase().replace(/kgs?/g, ' ').replace(/\s*[x×*]\s*/g, 'x')
      .replace(/(\d+(?:\.\d+)?)x(\d+)s?(?:x(\d+))?/g, ' ').replace(/(?:^|[a-z\s])x\d+\b/g, ' ');
    const stray = hit && hit.entry.loadable && /\d/.test(leftover);
    lines.push({
      raw,
      match: hit ? { id: hit.entry.id, name: hit.entry.name } : null,
      sets,
      ok: !!hit && sets.length > 0 && !stray,
    });
  }
  return lines;
}

/** "60 kg x 8, 3 sets" / "140 x 8, 160 x 6, 180 x 5" / "10 reps, 3 sets", for the preview line. */
export function describeSets(sets: QuickSet[], unit: string): string {
  if (!sets.length) return 'no numbers';
  const one = (s: QuickSet) => (s.weight != null ? `${s.weight} ${unit} x ${s.reps ?? '?'}` : `${s.reps ?? '?'} reps`);
  const same = sets.every((s) => s.weight === sets[0]!.weight && s.reps === sets[0]!.reps);
  if (same) return `${one(sets[0]!)}, ${sets.length} set${sets.length === 1 ? '' : 's'}`;
  return sets.map(one).join(', ');
}
