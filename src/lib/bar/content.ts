/* The home bar's recipes and lists, typed. The words live in content/bar/bar.json, copied from the
 * page built with him on 12-15 and 12-18; nothing here writes a sentence. Shared by the server page
 * and the client screen, so it holds no server-only import. */
import raw from '../../../content/bar/bar.json';

export type Level = 'have' | 'low' | 'out';
export const LEVELS: Level[] = ['have', 'low', 'out'];
export type Verdict = 'liked' | 'ok' | 'no';
export const VERDICTS: Verdict[] = ['liked', 'ok', 'no'];

/** A line shown only when a fact has one of these answers ('unknown' = not answered yet). */
export type When = Record<string, string | string[]>;
export type Step = { text: string; items?: string[]; timer?: number; when?: When };
export type Version = { glasses: number; intro?: string; before?: string; steps: Step[] };
export type Note = { title: string; text: string; glasses?: number; box?: boolean; when?: When };
export type Drink = {
  id: string;
  name: string;
  group: string;
  glass: string;
  tested: boolean;
  summary: string;
  taste?: string;
  needs: string[];
  /** Item -> what to do without it. Out of it is a note, never a strike. */
  optional?: Record<string, string>;
  blockedBy?: Record<string, string>;
  /** Fact -> the condition to show while that question is unanswered. */
  ifUnknown?: Record<string, string>;
  versions: Version[];
  notes: Note[];
};
export type Item = { id: string; group: string; name: string; short?: string; note?: string; keep?: boolean };
/** An item that can stand in for another: on when the fact says so or the item is marked out. */
export type Swap = { need: string; use: string; whenFact: When; title: string; text: string };
export type Fact = { key: string; q: string; options: { value: string; label: string }[] };
export type HowTo = {
  id: string;
  title: string;
  body?: string;
  list?: string[];
  steps?: string[];
  rows?: [string, string][];
  warn?: string;
  after?: string;
};
export type Bar = {
  jigger: string;
  groups: { id: string; name: string }[];
  glasses: Record<string, string>;
  drinks: Drink[];
  swaps: Swap[];
  facts: Fact[];
  itemGroups: { id: string; name: string }[];
  items: Item[];
  tonight: { title: string; items: string[] }[];
  during: string[];
  howto: HowTo[];
  learned: { date: string; items: string[] };
};

export const BAR = raw as unknown as Bar;

export type Facts = Record<string, string>;
export type Levels = Record<string, Level>;

export function shows(when: When | undefined, facts: Facts): boolean {
  if (!when) return true;
  return Object.entries(when).every(([k, want]) => {
    const got = facts[k] ?? 'unknown';
    return Array.isArray(want) ? want.includes(got) : want === got;
  });
}

/** Why a drink cannot be made right now, or null. Only what he marked: an item he never tapped
 *  counts as there, because the list came from photos and "not checked" is not "out". */
export function blocked(d: Drink, levels: Levels, facts: Facts): string | null {
  for (const [k, v] of Object.entries(d.blockedBy ?? {})) {
    if (facts[k] === v) {
      const fact = BAR.facts.find((f) => f.key === k);
      const label = fact?.options.find((o) => o.value === v)?.label ?? v;
      return `Mr Perkins is ${label.replace(/ \(.*\)$/, '').toLowerCase()}`;
    }
  }
  const out = needsNow(d, levels, facts).filter((id) => levels[id] === 'out');
  if (out.length) return `Out of ${out.map(itemName).join(', ')}`;
  return null;
}

function swapFor(need: string, levels: Levels, facts: Facts): Swap | null {
  return BAR.swaps.find((s) => s.need === need && (levels[need] === 'out' || shows(s.whenFact, facts))) ?? null;
}

/** What the drink needs tonight, with a swap in place of an item gone bad or out. */
export function needsNow(d: Drink, levels: Levels, facts: Facts): string[] {
  return d.needs.map((id) => swapFor(id, levels, facts)?.use ?? id);
}

/** Items a drink needs that he marked low. */
export function low(d: Drink, levels: Levels, facts: Facts = {}): string[] {
  return needsNow(d, levels, facts).filter((id) => levels[id] === 'low').map(itemName);
}

/** Lines that change how to make it tonight: a swap in use, an optional item out, an unanswered label. */
export function caveats(d: Drink, levels: Levels, facts: Facts): string[] {
  const out: string[] = [];
  for (const id of d.needs) {
    const s = swapFor(id, levels, facts);
    if (s) out.push(`**${s.title}:** ${s.text}`);
  }
  for (const [id, text] of Object.entries(d.optional ?? {})) if (levels[id] === 'out') out.push(text);
  for (const [k, text] of Object.entries(d.ifUnknown ?? {})) if (!facts[k]) out.push(text);
  return out;
}

function itemName(id: string): string {
  const it = BAR.items.find((i) => i.id === id);
  return it?.short ?? it?.name ?? id;
}

export const DRINK_IDS = new Set(BAR.drinks.map((d) => d.id));
export const ITEM_IDS = new Set(BAR.items.map((i) => i.id));
