/* What a spoken answer can be measured on without a language model in the page.
 *
 * The site has no model API (retired 2026-11-20, see the workspace rules), so every check here is
 * deterministic: how long he spoke, how fast, the filler words, which of the question's keywords
 * the answer reached, and whether it touched a phrase he must never say in an interview. The
 * judgement calls (did the story land, was the number explained) stay with him, as ticks, and with
 * the assistant that reads the saved attempts afterwards.
 *
 * Pure, so it runs the same on the phone and in the test (analyse.test.ts). */

export const FILLERS = ['um', 'uh', 'erm', 'like', 'you know', 'basically', 'actually', 'i mean', 'kind of', 'sort of', 'o sea', 'este', 'entonces'];

/* Words too common to be worth flagging when repeated. Short words (under 4 letters) are skipped
 * before this list is consulted. */
const STOP = new Set(['that', 'this', 'with', 'they', 'them', 'then', 'there', 'their', 'what', 'when', 'where', 'which', 'were', 'have', 'from', 'would', 'could', 'about', 'because', 'into', 'also', 'just', 'like', 'very', 'some', 'more', 'than', 'been', 'will', 'your', 'those', 'these', 'here', 'each', 'only', 'other', 'make', 'made', 'know', 'really', 'actually', 'basically', 'think', 'mean']);

export type Analysis = {
  words: number;
  seconds: number;
  wpm: number | null;
  fillers: { word: string; count: number }[];
  fillerTotal: number;
  /** Fillers per 100 words; null under 20 words, where one "um" would read as 5%. */
  fillerRate: number | null;
  /** Content words said three or more times (Interview Warmup's "most-used words"). */
  repeated: { word: string; count: number }[];
  hit: string[];
  missed: string[];
  traps: string[];
};

/** Lowercase, strip accents and punctuation, collapse spaces, pad with spaces so a phrase can be
 *  matched on word boundaries by plain `includes(' x ')`. */
export function norm(text: string): string {
  const flat = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'") // phone keyboards and dictation type a curly apostrophe
    .replace(/[^a-z0-9%$.,' ]+/g, ' ')
    .replace(/[.,]+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map(canon)
    .join(' ');
  return ` ${flat} `;
}

/* One spelling per word, applied to what he said and to every keyword alike. Speech recognition
 * writes numbers as words or digits unpredictably and uses US spelling, so "four hours" must equal
 * "4 hours" and "standardize" must equal "standardise". */
const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18',
  nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90',
};
function canon(w: string): string {
  const n = NUMBER_WORDS[w];
  if (n) return n;
  // -ize forms to -ise, kept only where the stem is long enough not to touch "size" or "prize".
  return w.length > 6 ? w.replace(/iz(e|es|ed|ing|ation|ations)$/, 'is$1') : w;
}

/* Trap words match any ending on the last word ("price" catches "prices", "priced"): missing a
 * warning word he really said is the costly mistake, an extra warning costs a glance. Keywords and
 * fillers stay whole-word. */
function saysForm(hay: string, phrase: string): boolean {
  // "A unless B": a warning only when B was not said with it (a phrase that is fine inside the
  // sentence the prep teaches, wrong on its own).
  const [main = '', unless] = phrase.split(/\s+unless\s+/);
  if (unless && saysForm(hay, unless)) return false;
  // A trailing "$" means whole word, with a plural ending at most: "rag$" must not fire on "ragged".
  const whole = main.trim().endsWith('$');
  const needle = norm(main.replace(/\$\s*$/, '')).trim();
  if (needle === '') return false;
  return whole ? saysKeyword(hay, needle) : hay.includes(` ${needle}`);
}

/* A keyword is whole-word, but its last word may carry a plural or possessive ending: "payment
 * plan" is said as "payment plans", "Garden Co" as "Garden Co's". Without this, reading the
 * prepared answer word for word scored as low as 40% (adversary pass, 2026-12-13). Still no match
 * inside a longer word: "plan" never counts in "planning".
 * A one-word keyword of 8+ letters also matches when speech splits it  ("GreenHouse" written as
 * "green house"): checked against the text with the spaces between words removed, at a word
 * start and a word end. */
function saysKeyword(hay: string, phrase: string): boolean {
  const needle = norm(phrase).trim();
  if (needle === '') return false;
  if ([' ', 's ', 'es ', "'s ", "s' "].some((end) => hay.includes(` ${needle}${end}`))) return true;
  if (needle.includes(' ') || needle.length < 8) return false;
  const words = hay.trim().split(' ');
  for (let i = 0; i < words.length; i++) {
    let joined = words[i] ?? '';
    for (let j = i + 1; j < Math.min(words.length, i + 4) && joined.length < needle.length + 3; j++) {
      joined += words[j];
      if ([needle, needle + 's', needle + "'s"].includes(joined)) return true;
    }
  }
  return false;
}

function countPhrase(hay: string, phrase: string): number {
  const needle = ` ${norm(phrase).trim()} `;
  if (needle.trim() === '') return 0;
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    n += 1;
    i = hay.indexOf(needle, i + needle.length - 1);
  }
  return n;
}

export function analyse(text: string, seconds: number, keywords: string[], trapPhrases: string[]): Analysis {
  const hay = norm(text);
  const words = hay.trim() === '' ? 0 : hay.trim().split(' ').length;
  const fillers = FILLERS.map((word) => ({ word, count: countPhrase(hay, word) })).filter((f) => f.count > 0);
  const hit: string[] = [];
  const missed: string[] = [];
  for (const k of keywords) (saysKeyword(hay, k) ? hit : missed).push(k);
  const caught = trapPhrases.filter((t) => saysForm(hay, t));
  // "price" inside "fixed price" is one slip, not two: drop a hit contained in a longer hit.
  // Shown as the plain words: the "$" and "unless ..." markers are for the matcher only.
  const label = (p: string) => (p.split(/\s+unless\s+/)[0] ?? p).replace(/\$\s*$/, '').trim();
  const traps = caught
    .filter((t) => !caught.some((o) => o !== t && norm(label(o)).includes(norm(label(t)))))
    .map(label);
  const secs = Math.max(0, Math.round(seconds));
  const fillerTotal = fillers.reduce((s, f) => s + f.count, 0);
  const counts = new Map<string, number>();
  for (const w of hay.trim().split(' ')) {
    if (w.length < 4 || STOP.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const repeated = [...counts.entries()]
    .filter(([, c]) => c >= 3)
    .sort((x, y) => y[1] - x[1])
    .map(([word, count]) => ({ word, count }));
  return {
    words,
    seconds: secs,
    wpm: secs >= 10 && words > 0 ? Math.round((words * 60) / secs) : null,
    fillers,
    fillerTotal,
    fillerRate: words >= 20 ? Math.round((fillerTotal * 1000) / words) / 10 : null,
    repeated,
    hit,
    missed,
    traps,
  };
}

/** "1:32" from seconds. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
