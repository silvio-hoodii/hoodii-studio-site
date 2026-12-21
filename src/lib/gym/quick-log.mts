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
  /** What "X per side" means on this lift. A loaded barbell: X on each end plus the bar. A plate-loaded
   *  machine whose card says "kg a side": X as typed. Absent: the line goes to the note. */
  perSide?: { bar: number } | 'asTyped';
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
  /** How a typed number became the logged one, shown on the preview ("30 a side + 20 bar"). */
  how?: string;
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
export function tokens(text: string, keepParens = false): string[] {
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

/* Words that name a STYLE of many lifts, never one lift alone: "sumo" may be a sumo deadlift, "front"
   a front raise. Unique in this catalogue today, so the one-word rule would have read them (adversary,
   2026-12-06: "sumo 100x5x3" logged a 100 kg goblet squat). */
const MODIFIER = new Set(['sumo', 'front', 'high', 'walking', 'incline', 'decline', 'reverse', 'close', 'wide', 'narrow', 'single', 'split', 'lying', 'kneeling', 'stiff']);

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

/* A PLATE-LOADED TWIN OF A LIFT HE ALREADY LOGS BY NAME (2026-12-18). "plate" and "loaded" are filler and
   the name's brackets are dropped, so the plate machines read exactly like the lift they share a name
   with: on adding them, "lat pulldown 93x6x3" went to the note (a tie) on every day and "chest supported
   row 28x10x3" logged the machine instead of the dumbbell row. A twin is read only when his words say
   plate or machine, and then the plain lift steps aside; otherwise the plain lift is read, as before. */
/* "machine" names the row's twin (the dumbbell row is no machine) but not the pulldown's: the cable
   pulldown is a pin machine too. */
const PLATE_TWIN: Record<string, { base: string; says: RegExp }> = {
  'plate-lat-pulldown': { base: 'lat-pulldown', says: /\bplates?\b|\bplate[- ]?loaded\b/i },
  'plate-chest-row': { base: 'chest-supported-row', says: /\bplates?\b|\bplate[- ]?loaded\b|\bmachine\b/i },
  /* 2026-12-20 audit: "pec fly 40x10x3" logged the plate-loaded fly (kg a side) instead of the card's
     Pec Fly Machine, the same class as the pulldown. "machine" is not said here: the card's own name is
     "Pec Fly Machine", so it names the plain one. */
  'plate-pec-fly': { base: 'pec-deck-fly', says: /\bplates?\b|\bplate[- ]?loaded\b/i },
};

/* LIFTS THAT NEED A WORD HE MUST HAVE TYPED (2026-12-20 audit). The catalogue has only the stricter lift
   under a looser name, so the looser text is not that lift: "glute bridge" is not the single-leg bridge,
   "db bench" is not the incline press (an alias of it), "pec deck" is not the rear-delt machine. */
const NEEDS_WORD: Record<string, RegExp> = {
  'single-leg-glute-bridge': /\bsingle\b/i,
  /* only "bench" is refused: "db press" on a day with the incline press on the card is that lift */
  'db-incline-press': /^(?![\s\S]*\bbench\b)|\bincline\b/i,
  'pec-deck-reverse': /\b(?:reverse|rear)\b/i,
};

/* Words that say WHICH implement or side, so a lift whose names lack the word is another lift
   (2026-12-20 audit: "standing db press" logged the barbell press, "single arm pulldown" the
   straight-arm one, "db front squat" the barbell). Not seated, standing, machine, heavy, bar, leg: those
   only narrow ("lat pulldown machine", "seated leg curl"). */
const MUST_MATCH = new Set(['db', 'bb', 'ez', 'cable', 'single', 'arm', 'one']);
/** Ids the reader leaves out for this text: a twin his words do not name, or the plain lift when they do. */
function twinSkips(text: string): Set<string> {
  const out = new Set<string>();
  for (const [twin, { base, says }] of Object.entries(PLATE_TWIN)) out.add(says.test(text) ? base : twin);
  return out;
}

/** The best lift for a phrase. `prefer` ranks ids on today's card first on a tie, then the week's. */
export function matchLift(text: string, index: QuickEntry[], prefer: (id: string) => number = () => 0):
  { entry: QuickEntry; s: number } | null {
  const q = tokens(text);
  if (!q.length) return null;
  const vocab = vocabOf(index);
  const skip = twinSkips(text);
  /* Each lift's best score over its names. */
  const byId = new Map<string, { entry: QuickEntry; s: number }>();
  for (const e of index) {
    if (skip.has(e.id)) continue;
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
  /* ONE WORD MUST BE A WHOLE NAME. "press" read as the leg press on Lower 1 and the overhead press on
     Upper 2, "curl" as the barbell curl, "row" as whichever row the day had (2026-12-03 parser replay).
     "rdl", "goblet" and "pushdown" are whole names (PHRASES), so his one-word lifts still read. */
  if (q.length === 1) {
    const names = [top.entry.name, ...(top.entry.phrases ?? []), ...(PHRASES[top.entry.id] ?? [])].map((n) => tokens(n));
    /* ...or a word only that one lift uses anywhere in the index, when that lift is on the day's card or
       its swaps: "cossack" on Lower 3 is not generic the way "press" is (2026-12-06 replay: "cossack
       16x7x3" went to the note). Exact spelling, four letters or more: "lat" may be a lateral raise. */
    const w = q[0]!;
    const owners = WEAK.has(w) || MODIFIER.has(w) || w.length < 4 ? 2 : index.filter((e) => [e.name, ...(e.phrases ?? []), ...(PHRASES[e.id] ?? [])].some((n) => tokens(n).includes(w))).length;
    const ownWord = owners === 1 && prefer(top.entry.id) >= 2;
    if (!ownWord && !names.some((c) => c.length === 1 && (c[0] === w || (!vocab.has(w) && near(w, c[0]!))))) return null;
  }
  /* A TIE IS NOT A GUESS TO MAKE. "curl", "squat", "press" each fit several lifts equally, and picking
     the one on today's card wrote "curl 16x10" onto the leg curl. Two lifts level on score go to the
     note instead; the card he is standing at only breaks a tie between names of the SAME lift. */
  const level = ranked.filter((r) => Math.abs(r.s - top.s) < 0.01);
  if (level.length > 1) {
    /* A name that IS what he typed, brackets kept, breaks the tie before any card does: three pull-ups
       share one token set once the brackets go, and "pull up 8x3" is the plain Pull-Up (2026-12-20). */
    const exact = level.filter((r) => tokens(r.entry.name, true).join(' ') === q.join(' '));
    if (exact.length === 1) return { entry: exact[0]!.entry, s: exact[0]!.s };
    const bestRank = Math.max(...level.map((r) => prefer(r.entry.id)));
    const atRank = level.filter((r) => prefer(r.entry.id) === bestRank);
    /* ONLY A LIFT ON TODAY'S CARD (or its swaps) breaks a tie, rank 2. Rank 1, "programmed some other day",
       was breaking ties for lifts he may never have meant ("tricep extension" read as the dumbbell
       overhead one on every day, "chest press" the plate incline press, audit 2026-12-20). */
    if (atRank.length > 1 || bestRank < 2) return null;
    /* On the card beats off it only when exactly one of the tied lifts is on the card AND every word he
       wrote is in its name: "leg curl" on Lower 1, never "curl". */
    const only = atRank[0]!;
    const names = [only.entry.name, ...(only.entry.phrases ?? []), ...(PHRASES[only.entry.id] ?? [])].map((n) => tokens(n));
    if (!names.some((c) => q.every((w) => c.includes(w)))) return null;
    return { entry: only.entry, s: only.s };
  }
  return { entry: top.entry, s: top.s };
}

/** THE SEARCH BEHIND A CARD'S "Other lift" (2026-12-08). On 12-07 he did six lifts no chip offered and
 *  wrote each one in a note: "the ui for did something else is awful how am I supposed to find
 *  something". This is a LIST he picks from, not a guess the page writes, so unlike `matchLift` a tie
 *  is fine: every lift that fits is shown. Each word he types must be in the name (a typo of five
 *  letters or more counts, and the word being typed matches as a prefix: "hip thr"), except words like
 *  "db" or "seated" that only narrow: "db hip thrust" still finds the hip thrust machine. Ranked by
 *  words matched, then the day's card, then the shorter name. */
export function searchLifts(text: string, index: QuickEntry[], prefer: (id: string) => number = () => 0, limit = 8):
  QuickEntry[] {
  const q = tokens(text);
  if (!q.length) return [];
  const vocab = vocabOf(index);
  const fits = (w: string, x: string) => w === x || x.startsWith(w) || (!vocab.has(w) && near(w, x));
  const hits: { entry: QuickEntry; n: number; full: boolean; extra: number }[] = [];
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
  hits.sort((a, b) => Number(b.full) - Number(a.full) || b.n - a.n ||prefer(b.entry.id) - prefer(a.entry.id) || a.extra - b.extra || a.entry.name.localeCompare(b.entry.name));
  return hits.slice(0, limit).map((h) => h.entry);
}

/* NUMBERS. Every way he has written them:
 *   "60x8x3"          60 kg, 8 reps, 3 sets
 *   "70kgx10x3"       the same with a unit in it
 *   "36kgx 10 x 3"    spaces anywhere
 *   "140x8 160x6 180x5"  three sets, one each
 *   "32.9 x 9 ... x3" one weight-by-reps, three sets
 *   bodyweight "10x3" ten reps, three sets; "3x10" three sets of ten; "10" one set of ten
 *
 * AMBIGUOUS MEANS THE NOTE, never a pick. The parser replay of 2026-12-03 ran his 82 notes and 330
 * variants through the first version and found it writing sets he never did: "rdl 80x3" as one set of
 * 3 reps (his note #80 meant three sets), "hanging knee raises 3x10" as 3 reps ten times, "57x10.5x3"
 * as a phantom 5 kg set, a range "8-10" as a set at 10 kg, a count of 12 quietly cut to 10. Each of
 * those now sends the line to the note, where it reads exactly as he typed it. */

/* "70kgx10x3" -> "70x10x3", "36kgx 10 x 3" -> "36x10x3", "x 3" -> "x3", "3and" -> "3 and". */
function norm(text: string): string {
  return text.toLowerCase()
    /* "lg" is "kg" one key over: his note #89, "bb row 30 lgx7x3", went to the note for it. */
    .replace(/(\d)\s*(?:kgs?|lg)(?=[x×*\s,;]|$)/g, '$1')
    /* not after a finished group: in "85x6 x3" the x3 is a count, not a third number of 85x6 */
    .replace(/(?<!x\d*)(\d)\s*[x×*]\s*(?=\d)/g, '$1x')
    .replace(/(^|\s)[x×*]\s*(?=\d)/g, '$1x')
    .replace(/(\d)(?=[a-z]{2,})/g, '$1 ');
}

/* One weight-by-reps group, with an optional count. Bounded on both sides, so "10.5" or "8-10" can never
   lend a digit to a group. */
/* A full stop after the last digit ("80x8x3.") is a full stop, not a decimal: it may end the group when no
   digit or x follows it (2026-12-20). */
const GROUP = /(?<![\d.\-/])(\d+(?:\.\d+)?)x(\d+)(?:x(\d+))?(?!\d|\.\d|\.?x)/g;
const LONE_X = /(?:^|\s)x(\d+)(?!\d|\.\d)/g;

/* Words that make the numbers mean something else, or say it did not happen. */
const UNSURE = /\b(lbs?|pounds?|per side|a side|each side|per hand|each hand|per arm|each arm|each leg|total|sec|secs|seconds|mins?|minutes?)\b|\d\s*(?:s|m)\b|\d\s*-\s*\d|[()\[\]\/<>=?]/;
/* Count words the number reader does not read: "rdl 80x8 three sets" logged ONE set and called the
   line read, so the other two were lost without a note (2026-12-03 adversary). */
const COUNT_WORDS = /\b(one|two|three|four|five|six|seven|eight|nine|ten|twice|again|same|all)\b/;
const NEGATE = /\b(skip\w*|didn'?t|did not|don'?t|dont|not|no|fail\w*|miss\w*|couldn'?t|couldnt|could not|can'?t|cant|swap\w*|replac\w*|tried|try|plan\w*|target\w*|goal|tomorrow|next|maybe|should|was|stop\w*|bail\w*|hurt\w*|pain|partials?)\b/;

/* Loaded lifts whose second number is seconds or metres, not reps ("farmer carry 40x30"). */
const TIMED = /\b(?:carry|carries|walk|hold|plank|hang)\b/i;

function readSets(t: string, loadable: boolean, timed = false): { sets: QuickSet[]; sure: boolean } {
  const groups = [...t.matchAll(GROUP)].map((m) => ({ a: Number(m[1]), b: Number(m[2]), c: m[3] != null ? Number(m[3]) : null }));
  const rest = t.replace(GROUP, ' ');
  const lone = [...rest.matchAll(LONE_X)].map((m) => Number(m[1]));
  const no = { sets: [] as QuickSet[], sure: false };
  if (lone.length > 1) return no;
  const out: QuickSet[] = [];
  if (loadable) {
    if (!groups.length) return no;
    if (lone.length && (groups.length !== 1 || groups[0]!.c != null)) return no;
    /* Two groups and a count on either: "rdl 80x8x3 (was 75x8x3)", "85x8x3 planned, did 80x8x3". One of
       them is not what he did today. */
    if (groups.length > 1 && groups.some((g) => g.c != null)) return no;
    for (const g of groups) {
      const n = g.c ?? lone[0] ?? 1;
      /* A set count over 6 is a typo, not a session (was 10). */
      if (g.a <= 0 || g.b <= 0 || n < 1 || n > 6) return no;
      /* "2x20" is how a pair of 20s is written; followed by more numbers it is not 2 kg for 20 reps
         (audit 2026-12-20: "bb row 2x20 x8x3" logged two sets, "farmer carry 2x20 x3" 2 kg x 20). */
      if (g.a === 2 && g.b >= 10 && (groups.length > 1 || lone.length || g.c != null)) return no;
      if (!timed) {
        /* PLAUSIBILITY (2026-12-20): weight and reps typed the wrong way round ("8x80", "12x140"), reps
           of 40 or more, or a count and reps crossed ("80x3x8" is 3 sets of 8, not 8 sets of 3). The
           note is where a number that is not credible waits for him. */
        if (g.b >= 40 || (g.a < g.b && g.b >= 30)) return no;
        if (g.b <= 3 && n >= 4) return no;
      }
    }
    for (const g of groups) {
      const n = g.c ?? lone[0] ?? 1;
      for (let i = 0; i < n; i++) out.push({ weight: g.a, reps: g.b });
    }
    /* "rdl 80x3": three reps, or three sets of something? "rdl 3x8": 3 kg, or three sets of eight? One
       group with no count, and either number small enough to be a set count, is not his to guess. */
    const g0 = groups[0]!;
    if (groups.length === 1 && g0.c == null && !lone.length && (g0.a <= 5 || g0.b <= 3)) return no;
    if (/\d/.test(rest.replace(LONE_X, ' '))) return no;
    return { sets: out, sure: true };
  }
  /* Bodyweight: no weight, so the two numbers are reps and sets, in whichever order he wrote them. */
  if (groups.some((g) => g.c != null) || groups.length > 1) return no;
  if (groups.length === 1) {
    const { a, b } = groups[0]!;
    if (lone.length) return no;
    let reps: number, n: number;
    if (a > 5 && b <= 6) { reps = a; n = b; }
    else if (a <= 6 && b > 6) { n = a; reps = b; }
    else return no;
    if (/\d/.test(rest) || n < 1 || reps < 1) return no;
    for (let i = 0; i < n; i++) out.push({ weight: null, reps });
    return { sets: out, sure: true };
  }
  /* "hanging knee raise 10", "dead bug 10 each x3". */
  const nums = [...rest.replace(LONE_X, ' ').matchAll(/(?<![\d.])(\d+)(?![\d.])/g)].map((m) => Number(m[1]));
  if (nums.length !== 1 || nums[0]! < 1 || /\d/.test(rest.replace(LONE_X, ' ').replace(/(?<![\d.])\d+(?![\d.])/, ' '))) return no;
  const n = lone[0] ?? 1;
  if (n < 1 || n > 10) return no;
  for (let i = 0; i < n; i++) out.push({ weight: null, reps: nums[0]! });
  return { sets: out, sure: true };
}

/* "per side", "a side", "each side": the load on each end (see parseQuickLog). Not "per hand" or "per arm". */
const PER_SIDE = /\b(?:per|a|each) side\b/;

/* "hip thrust taken did", "No vert pull available did" (#89), "rack was busy so i did". */
const TAKEN = /^\s*(?:no\s+[a-z .'-]+?\s+(?:available|free)|[a-z .'-]+?\s+(?:was\s+|is\s+|were\s+|all\s+)?(?:taken|busy|occupied|in use|not available|unavailable|full))\b[\s,.:;]*(?:so\s+)?(?:i\s+)?did\b/;

const BUSY = /\b(?:taken|busy|occupied|in use|not available|unavailable|available)\b/;

/* Where one lift ends and the next begins in a line he typed. */
const SPLIT = /\n|;|,|\+|\b(?:super ?set|siperset)?\s*(?:with|woth|wiht|paired with|then|and)\b/i;
/* Two lifts in one run with no joining word: "rdl 80x8x3 leg curl 40x10x3". A cut before words that are
   themselves followed by a weight-by-reps. */
const TWO_LIFTS = /(?<=\d)\s+(?=[a-z][a-z.' -]*\s\d+(?:\.\d+)?x\d)/;

/** His text, read into lines. Every segment comes back, matched or not, so nothing he typed is lost. */
export function parseQuickLog(text: string, index: QuickEntry[], prefer?: (id: string) => number): QuickLine[] {
  const pieces = norm(text).split(new RegExp(SPLIT.source, 'gi'))
    .map((s) => (s ?? '').trim()).filter(Boolean)
    .flatMap((s) => s.split(TWO_LIFTS).map((x) => x.trim()).filter(Boolean));
  /* A piece with no letters belongs to the lift before it: "rdl 80x8, 90x5, 90x6" and "60x8, 3 sets".
     Only sets or a count are carried over; anything else ("rdl 80x8, 85, 6") makes the whole line a
     note, because which number is which is a guess. */
  const segs: { text: string; bad: boolean }[] = [];
  for (const s of pieces) {
    const prev = segs[segs.length - 1];
    if (/[a-wyz]/.test(s.replace(/\bsets?\b/g, ''))) { segs.push({ text: s, bad: false }); continue; }
    const count = s.match(/^(?:x(\d+)|(\d+)\s*sets?)$/);
    if (prev && count) {
      const gs = [...prev.text.matchAll(GROUP)];
      if (gs.length === 1 && !gs[0]![3]) prev.text = `${prev.text} x${count[1] ?? count[2]}`;
      else { prev.text = `${prev.text}, ${s}`; prev.bad = true; }
    } else if (prev && /^(\s*(?<![\d.])\d+(?:\.\d+)?x\d+(?:x\d+)?)+\s*$/.test(s)) prev.text = `${prev.text} ${s}`;
    else if (prev) { prev.text = `${prev.text}, ${s}`; prev.bad = true; }
    else segs.push({ text: s, bad: true });
  }
  const lines: QuickLine[] = [];
  for (const { text: raw, bad } of segs) {
    /* "X TAKEN, DID Y" (2026-12-06): the clause before "did" is the station he could not get, so it is
       dropped like "instead of", and its "no" or "not" is not a negation. Only with "did": without it,
       which lift the numbers belong to is a guess. */
    const tk = raw.match(TAKEN);
    const body = tk ? raw.slice(tk[0].length) : raw;
    /* Any other "taken": the numbers may be on the lift he could NOT get ("bb row 60x8x3 taken did
       goblet", adversary 2026-12-06). The whole line goes to the note. */
    const otherTaken = BUSY.test(body);
    /* "goblet 30x10x3 instead of lateral lunges": what follows "instead of" is the lift he did NOT do. */
    const said = body.split(/\b(?:instead of|in place of|rather than)\b/)[0]!.trim();
    const name = said.replace(GROUP, ' ').replace(LONE_X, ' ').replace(/\d+(?:\.\d+)?/g, ' ');
    const hit = /[a-z]/.test(name) ? matchLift(name, index, prefer) : null;
    /* "PER SIDE", since 2026-12-05. Five of his notes say it, and each went to the note and was logged by
       hand. On a loaded barbell it is the plates on each end: "standing bb press 15kg per side" was
       logged as 50 (his #76), "bb row 30 per side" as 80 (#89). On a plate-loaded machine whose card
       says "kg a side" it is the number as typed (#66, #75). Anywhere else (a dumbbell, a fixed bar, a
       Smith bar of unknown weight) it may mean per hand or per leg, so the line still goes to the note.
       The preview says how the number was made, so nothing is written on a conversion he has not seen. */
    const ps = hit && PER_SIDE.test(said) ? hit.entry.perSide : undefined;
    const did = ps ? said.replace(PER_SIDE, ' ').replace(/(\d)\s+x(?=\d)/g, '$1x').replace(/\s+/g, ' ').trim() : said;
    const read0 = hit ? readSets(did, hit.entry.loadable, TIMED.test(hit.entry.name)) : { sets: [], sure: false };
    /* "30x7x3 side" (a bare "side" after a number, where no per-side rule applied) and a bare "plates":
       the number may be the total or a side, and "side" and "plates" are filler to the matcher, so the
       total was logged without a word (audit 2026-12-20). "plate loaded" and a plate-loaded twin the
       words already chose are lifts, not units. */
    const unitWord = /\d\s*side\b/.test(did)
      || (/\bplates?\b(?![- ]?loaded)/.test(did) && !(hit && hit.entry.id in PLATE_TWIN));
    const read = ps && typeof ps === 'object'
      ? { ...read0, sets: read0.sets.map((s) => ({ ...s, weight: s.weight != null ? s.weight * 2 + ps.bar : null })) }
      : read0;
    const sides = ps ? [...new Set(read0.sets.map((s) => s.weight))] : [];
    const how = ps && sides.length === 1 && sides[0] != null
      ? (typeof ps === 'object' ? `${sides[0]} a side + ${ps.bar} bar` : `${sides[0]} a side`)
      : undefined;
    /* A WORD FROM ANOTHER LIFT'S NAME means the line may be about two lifts: "hanging knee raises between
       overhead db 3x10" has numbers that could be either (his note #33). Words that name no lift
       ("between", "felt") are fine. */
    const foreign = !!hit && (() => {
      const vocab = vocabOf(index);
      const own = [hit.entry.name, ...(hit.entry.phrases ?? []), ...(PHRASES[hit.entry.id] ?? [])].flatMap((n) => tokens(n));
      /* ...and a word that names nothing at all: "sl rdl 16x8x3" logged the barbell RDL at 16 kg, because
         "sl" was ignored. A word the matcher cannot place is a word it may have misread. */
      if (tokens(name).some((w) => !WEAK.has(w) && !own.some((x) => x === w || (!vocab.has(w) && near(w, x))))) return true;
      /* ...and an implement or side word the lift's names do not have (2026-12-20, see MUST_MATCH). */
      if (tokens(name).some((w) => MUST_MATCH.has(w) && !own.includes(w))) return true;
      const need = NEEDS_WORD[hit.entry.id];
      return !!need && !need.test(name);
    })();
    const ok = !!hit && !bad && !foreign && !otherTaken && read.sure && read.sets.length > 0 && !UNSURE.test(did) && !unitWord && !NEGATE.test(body) && !COUNT_WORDS.test(did)
      && (!ps || !!how);
    lines.push({
      raw,
      match: hit ? { id: hit.entry.id, name: hit.entry.name } : null,
      sets: ok ? read.sets : [],
      ok,
      ...(ok && how ? { how } : {}),
    });
  }
  /* A per-side piece nothing could read, after a lift read WITHOUT one: "bb row 30x7x3, 35 per side x5".
     Was the 30 a total or a side as well? Not ours to guess, so that lift goes to the note with it
     (it logged 30 and sent the rest to the note, 2026-12-05 adversary). */
  for (let i = 1; i < lines.length; i++) {
    const cur = lines[i]!, prev = lines[i - 1]!;
    if (!cur.ok && PER_SIDE.test(cur.raw) && prev.ok && !prev.how) lines[i - 1] = { ...prev, sets: [], ok: false };
    /* "bb row 60x8x3 | taken did goblet 30x10x3": the piece after names the lift before as the one he
       could not get. Both go to the note. */
    if (new RegExp(`^\\s*(?:was\\s+|is\\s+)?${BUSY.source}`).test(cur.raw)) {
      lines[i - 1] = { ...prev, sets: [], ok: false };
      lines[i] = { ...cur, sets: [], ok: false };
    }
    /* A piece with digits and no lift ("to 10x3" after "bb row 80x8", "3 sets each") may hold the
       range or the count of the lift before it, which logged ONE set (audit 2026-12-20). A piece that
       is an "instead of" clause carries numbers of the lift he did NOT do and says nothing of the one
       before. */
    /* The same for a lift piece he could not be read that says "3 sets each" / "both": the count
       is about the lift before it too ("bb row 60x8 goblet 30x10 3 sets each"). */
    const spillsBack = !cur.ok && /\d/.test(cur.raw) && (!cur.match || /\b(?:sets?|each|both|all|same)\b/.test(cur.raw));
    if (spillsBack && !/^\s*(?:instead of|in place of|rather than)\b/.test(cur.raw) && lines[i - 1]!.ok) {
      lines[i - 1] = { ...lines[i - 1]!, sets: [], ok: false };
    }
  }
  return lines;
}


/** THE INDEX THE PAGE READS HIS TEXT AGAINST, built once here so the page and quick-log.test.ts read the
 *  same names. Until 2026-12-03 the test built its own (no aliases, no programme-only lifts), so a green
 *  test said nothing about the page: "curl" and "press" passed there and logged a lift on the phone. */
type Named = { id: string; name: string; bodyweight?: boolean; alts?: { id: string; name: string; bodyweight?: boolean }[] };
type Days = Record<string, { blocks: { exercises: Named[] }[] }>;
export function buildQuickIndex(
  movements: { movements?: Record<string, { variants?: { id: string; name: string; loadable?: boolean; aliases?: string[]; implement?: string }[] }> } | null | undefined,
  days: Days,
  /** The gym's bar in its unit (equipment.json). Without it, "per side" on a barbell stays a note. */
  bar?: number,
): QuickEntry[] {
  const perSideOf = (implement: string | undefined, name: string): QuickEntry['perSide'] =>
    /kg a side/i.test(name) ? 'asTyped'
      : implement === 'barbell' && !/fixed bar/i.test(name) && bar != null && bar > 0 ? { bar }
        : undefined;
  const out: QuickEntry[] = [];
  const seen = new Set<string>();
  for (const mv of Object.values(movements?.movements ?? {})) {
    for (const v of mv.variants ?? []) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      const perSide = perSideOf(v.implement, v.name);
      out.push({ id: v.id, name: v.name, loadable: v.loadable !== false, phrases: (v.aliases ?? []).map((a) => a.replace(/-/g, ' ')), ...(perSide ? { perSide } : {}) });
    }
  }
  for (const d of Object.values(days)) for (const b of d.blocks) for (const ex of b.exercises) {
    for (const e of [ex, ...(ex.alts ?? [])]) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const perSide = perSideOf(undefined, e.name);
      out.push({ id: e.id, name: e.name, loadable: !e.bodyweight, ...(perSide ? { perSide } : {}) });
    }
  }
  return out;
}

/** How a tie between two lifts is broken: on the day's card (its alternatives included) first, then
 *  anywhere in the week (alternatives included: the machine abduction is only an alt, and counting
 *  primaries alone let "hip abduction" read as the cable lift off Lower 2). */
export function quickPreferFor(days: Days, dayKey: string): (id: string) => number {
  const ids = (d: { blocks: { exercises: Named[] }[] }) => d.blocks.flatMap((b) => b.exercises.flatMap((e) => [e.id, ...(e.alts ?? []).map((a) => a.id)]));
  const onCard = new Set(days[dayKey] ? ids(days[dayKey]!) : []);
  const inWeek = new Set(Object.values(days).flatMap(ids));
  return (id: string) => (onCard.has(id) ? 2 : inWeek.has(id) ? 1 : 0);
}

/** WHAT "SAME AGAIN" PUTS IN THE BOX: every set he did, one `WxR` per set (or `WxRxN` when all match),
 *  and only lines that READ BACK as exactly those sets on that lift. Until the 2026-12-03 adversary review
 *  it wrote `name top x reps x count`, so "leg press 140x8 160x6 180x5" came back as three sets of 180x5
 *  and one tap on Log would have put 540 kg of sets he never lifted into the history. A lift whose text
 *  does not survive the round trip (a name with digits, a set with no weight) is left out of the box
 *  rather than written as a guess; it still shows on the "instead" line above. */
export function sameAgainText(
  lifts: { id: string; name: string; sets: QuickSet[] }[],
  index: QuickEntry[],
  prefer?: (id: string) => number,
): string {
  const out: string[] = [];
  for (const l of lifts) {
    const entry = index.find((e) => e.id === l.id);
    if (!entry || !l.sets.length) continue;
    const loadable = entry.loadable;
    if (l.sets.some((s) => s.reps == null || (loadable ? s.weight == null : s.weight != null))) continue;
    const same = l.sets.every((s) => s.weight === l.sets[0]!.weight && s.reps === l.sets[0]!.reps);
    const nums = loadable
      ? (same ? `${l.sets[0]!.weight}x${l.sets[0]!.reps}x${l.sets.length}` : l.sets.map((s) => `${s.weight}x${s.reps}`).join(' '))
      : (same ? `${l.sets[0]!.reps}x${l.sets.length}` : l.sets.map((s) => `${s.reps}x1`).join(' '));
    /* Names as stored, then as catalogued: whichever reads back as this lift with these sets. */
    const clean = (n: string) => n.replace(/\([^)]*\)/g, ' ').replace(/[^a-zA-Z\s-]/g, ' ').replace(/\b(with|woth|wiht|then|and|paired)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    for (const name of [clean(l.name), clean(entry.name)]) {
      if (!name) continue;
      const line = `${name} ${nums}`;
      const back = parseQuickLog(line, index, prefer);
      const b = back[0];
      if (back.length === 1 && b && b.ok && b.match?.id === l.id
        && JSON.stringify(b.sets.map((s) => [s.weight, s.reps])) === JSON.stringify(l.sets.map((s) => [s.weight, s.reps]))) {
        out.push(line);
        break;
      }
    }
  }
  return out.join('\n');
}

/** "60 kg x 8, 3 sets" / "140 x 8, 160 x 6, 180 x 5" / "10 reps, 3 sets", for the preview line. */
export function describeSets(sets: QuickSet[], unit: string): string {
  if (!sets.length) return 'no numbers';
  const one = (s: QuickSet) => (s.weight != null ? `${s.weight} ${unit} x ${s.reps ?? '?'}` : `${s.reps ?? '?'} reps`);
  const same = sets.every((s) => s.weight === sets[0]!.weight && s.reps === sets[0]!.reps);
  if (same) return `${one(sets[0]!)}, ${sets.length} set${sets.length === 1 ? '' : 's'}`;
  return sets.map(one).join(', ');
}
