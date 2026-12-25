/* FINDING A LIFT BY TYPING. His spellings ("tricpe", "ches supported row", "rdl") have to find it, because the
 * list he picks from is the only way to log something the program does not have. Pure (search.test.ts). */

export interface Entry { id: string; name: string; phrases?: string[] }


/* HOW HE WRITES LIFTS THAT NO CATALOGUE NAME SAYS, from his notes #60 to #87. One place, read by the
   matcher as extra names for the id. Add a phrase here when the page reads one of his lines wrong. */
const PHRASES: Record<string, string[]> = {
  'bb-curl': ['ez curl', 'ez bar curl', 'barbell curl', 'bar curl', 'fixed bar curl'],
  'ez-overhead-tricep-extension': ['ez bar overhead', 'ez overhead', 'overhead ez'],
  'bb-overhead-press': ['standing bb press', 'standing press', 'overhead bb shoulder', 'bb shoulder press'],
  'db-seated-ohp': ['seated shoulder press', 'seated db shoulder press', 'seated db press'],
  'heavy-goblet-squat': ['goblet', 'goblet squat', 'goblet db'],
  'sumo-goblet-squat': ['sumo squat', 'sumo squat db', 'sumo goblet'],
  'tricep-pushdown': ['tricep push down', 'push down', 'pushdown', 'tricep push'],
  'lat-pulldown': ['pulldown', 'lat pulldown', 'pull down', 'lat pull'],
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
  /* "seated over head" (his note #97, 2026-12-07): two words, so neither rule below saw it. */
  [/\bover head\b/g, 'overhead'],
  [/\b(overhead|shoulder|military) press\b/g, 'ohp'],
  [/\bromanian deadlifts?\b/g, 'rdl'],
  [/\bpush ?downs?\b/g, 'pushdown'],
  [/\bpull ?downs?\b/g, 'pulldown'],
  [/\bpull[- ]?ups?\b/g, 'pullup'],
  /* "push up 20x3" (audit 2026-12-20): only "pushups" read; the two-word form went to the note. */
  [/\bpush[- ]?ups?\b/g, 'pushup'],
  [/\btriceps?\b/g, 'tricep'],
  [/\bbiceps?\b/g, 'bicep'],
  [/\bext\b/g, 'extension'],
  [/\blat raises?\b/g, 'lateral raise'],
  /* Before FILLER drops "side": as a phrase "side raise" was just "raise", which then read alone as the
     lateral raise ("raise 20x10x3" on Lower 1, adversary 2026-12-06). */
  [/\bside raises?\b/g, 'lateral raise'],
];

function canon(text: string, keepParens = false): string {
  let t = text.toLowerCase().replace(keepParens ? /[()]/g : /\([^)]*\)/g, ' ').replace(/[^a-z0-9.\s-]/g, ' ').replace(/-/g, ' ');
  for (const [re, to] of CANON) t = t.replace(re, to);
  return t;
}

const PLURAL4 = new Set(['dips', 'rdls', 'rows', 'lats', 'legs', 'hips', 'pecs', 'ohps']);

/** Identity tokens of a phrase: canonical, singular, no filler, no numbers. */
function tokens(text: string, keepParens = false): string[] {
  return canon(text, keepParens)
    .split(/\s+/)
    /* A word with no letter ("." after "80x8x3.") names nothing (audit 2026-12-20). */
    .filter((w) => w && /[a-z]/.test(w) && !/\d/.test(w) && !FILLER.has(w))
    /* Four-letter plurals too, since 2026-12-20: "dips 8x3" and "RDLs 80x8x3" went to the note. Only the
       listed words: a blanket rule turned the typo "ches" (one letter off "chest", his #118) into "che". */
    .map((w) => ((w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) || PLURAL4.has(w) ? w.slice(0, -1) : w));
}

/* One edit apart counts as the same word for words of five letters or more: "tricpe", "caryy". The typo
   itself may be four letters, a five-letter word with one dropped: his note #118, "Ches supported row
   plate loaded 40kg per side x 7x3", went to the note for the missing t (2026-12-18). */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.max(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  const m = a.length, n = b.length;
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const sub = prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      /* a swap of two neighbours is one edit: "tricpe" is "tricep" with the last two letters crossed.
         TWO ROWS BACK (prev2), the row before both crossed letters. It read `prev` until 2026-12-03, so
         the swap was never one edit and "tricpe" matched nothing. */
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? prev2[j - 2]! + 1 : Infinity;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, sub, swap);
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[n]! <= 1;
}

/* Identity tokens that say nothing alone: a line reading only "db" is not a lift. */
const WEAK = new Set(['bb', 'db', 'ez', 'bar', 'cable', 'seated', 'standing', 'heavy', 'single', 'arm', 'leg', 'machine']);

/* A WORD THE CATALOGUE ITSELF USES MATCHES ONLY ITSELF. "abduction" and "adduction" are one edit
   apart, and until the 2026-12-03 adversary review a line naming the abduction machine was written as
   the adduction machine. The fuzzy match is for his typos ("tricpe"), never for a real word. */
const vocabCache = new WeakMap<Entry[], Set<string>>();
function vocabOf(index: Entry[]): Set<string> {
  let v = vocabCache.get(index);
  if (!v) {
    v = new Set();
    for (const e of index) for (const n of [e.name, ...(e.phrases ?? []), ...(PHRASES[e.id] ?? [])]) for (const t of tokens(n)) v.add(t);
    vocabCache.set(index, v);
  }
  return v;
}

/** THE SEARCH BEHIND A CARD'S "Other lift" (2026-12-08). On 12-07 he did six lifts no chip offered and
 *  wrote each one in a note: "the ui for did something else is awful how am I supposed to find
 *  something". This is a LIST he picks from, not a guess the page writes, so unlike `matchLift` a tie
 *  is fine: every lift that fits is shown. Each word he types must be in the name (a typo of five
 *  letters or more counts, and the word being typed matches as a prefix: "hip thr"), except words like
 *  "db" or "seated" that only narrow: "db hip thrust" still finds the hip thrust machine. Ranked by
 *  words matched, then the day's card, then the shorter name. */
export function searchLifts(text: string, index: Entry[], prefer: (id: string) => number = () => 0, limit = 8):
  Entry[] {
  const q = tokens(text);
  if (!q.length) return [];
  const vocab = vocabOf(index);
  const fits = (w: string, x: string) => w === x || x.startsWith(w) || (!vocab.has(w) && near(w, x));
  const hits: { entry: Entry; n: number; full: boolean; extra: number }[] = [];
  for (const e of index) {
    /* Every word any of the lift's names uses: "bb standing overhead press" is BB Overhead Press by its
       name plus the "standing press" phrase, and scoring one name at a time ranked the dumbbell press
       first. "ohp" is how `canon` spells "overhead press", so it also answers to either word typed
       alone ("seated over head"). */
    const words = new Set<string>();
    for (const name of [e.name, ...(e.phrases ?? []), ...(PHRASES[e.id] ?? [])]) {
      for (const t of tokens(name)) { words.add(t); if (t === 'ohp') { words.add('overhead'); words.add('press'); } }
    }
    /* THE DISPLAY NAME'S OWN WORDS, search only (2026-12-20 UI audit): `canon` turns "romanian deadlift"
       into "rdl", so "romanian", "rom" and "deadlift" found no Romanian deadlift and "dead" omitted it. A
       typed prefix of any word on the card's name now counts. The parser never reads these (`matchLift`
       does not use `searchLifts`), so what gets logged is unchanged. */
    for (const dw of e.name.toLowerCase().split(/[^a-z]+/)) if (dw) words.add(dw);
    const c = [...words];
    const matched = q.filter((w) => c.some((x) => fits(w, x)));
    if (!matched.length || q.some((w) => !WEAK.has(w) && !matched.includes(w))) continue;
    hits.push({ entry: e, n: matched.length, full: matched.length === q.length, extra: tokens(e.name).length });
  }
  /* A lift that fits EVERY typed word first: "leg press" listed BB Overhead Press and Band Pallof Press (they
     fit "press" alone, "leg" being a narrowing word) beside the real hits. */
  const best = hits.some((h) => h.full) ? hits.filter((h) => h.full) : hits;
  best.sort((a, b) => Number(b.full) - Number(a.full) || b.n - a.n ||prefer(b.entry.id) - prefer(a.entry.id) || a.extra - b.extra || a.entry.name.localeCompare(b.entry.name));
  return best.slice(0, limit).map((h) => h.entry);
}
