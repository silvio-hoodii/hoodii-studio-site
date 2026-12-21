/* EVERY WRITE IS KEPT ON THIS DEVICE FROM THE TAP UNTIL THE SERVER CONFIRMS IT, since 2026-12-21.
 *
 * It was kept only once it had FAILED, and the version kept was the one that failed. Three ways that lost what he
 * wrote, each reproduced by an adversary: a send that hung on a dead connection was nowhere, so closing the page
 * lost it; a late failure put old numbers back in the queue and the next retry sent them over the newer ones the
 * server already had; and a phone that dropped the tab mid-send lost whatever was on the wire.
 *
 * ONE STORAGE ENTRY PER WRITE. It was one list per date, written whole by whichever tab saved last, so one tab's
 * retry erased what another tab had waiting. A tab touches only the entries it means to now, and what is stored
 * is the newest for every tab: read it again before a retry.
 *
 * The old lists are read once and turned into entries, so a queue left by the page before this one still goes. */

/** One write owed to the server. Keyed, so typing 40, then 45, then 47 in one box is ONE entry holding 47. */
export interface PendingWrite {
  key: string;
  url: string;
  body: unknown;
  /** Its place in line, kept when the body changes. A replay after a reload goes in this order. */
  n?: number;
}

const OUT = 'gym:out:';
const OLD_LISTS = 'gym:queue:';
/** There while anything was ever kept: tells "another tab took it out" from "the storage was wiped". */
const MARK = 'gym:outbox';
let seq = 0;
const mine = new Set<string>();

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the device holds for this key now, whichever tab wrote it. */
export function keptNow(key: string): PendingWrite | null {
  try {
    const raw = localStorage.getItem(OUT + key);
    const p = raw ? (JSON.parse(raw) as PendingWrite) : null;
    return p && typeof p.key === 'string' && typeof p.url === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** False when the device would not take it (private mode, a full disk); the page says so in the notice. */
export function keep(p: PendingWrite): boolean {
  try {
    const n = keptNow(p.key)?.n ?? p.n ?? Date.now() * 1000 + (seq++ % 1000);
    localStorage.setItem(OUT + p.key, JSON.stringify({ ...p, n }));
    localStorage.setItem(MARK, '1');
    mine.add(p.key);
    return true;
  } catch {
    return false;
  }
}

/** Off the device. With `landed`, only when what is kept is exactly that: another tab may hold a newer number. */
export function letGo(key: string, landed?: unknown) {
  try {
    const there = landed === undefined ? null : keptNow(key);
    if (there && !same(there.body, landed)) return;
    localStorage.removeItem(OUT + key);
    mine.delete(key);
  } catch { /* nothing kept */ }
}

/** Kept by this tab and gone since: it landed, or was taken out, in another tab. */
export function goneElsewhere(key: string): boolean {
  try {
    return mine.has(key) && localStorage.getItem(OUT + key) === null && localStorage.getItem(MARK) !== null;
  } catch {
    return false;
  }
}

/** The newer body another tab kept for this write, or null when it is the one this tab holds. */
export function newerElsewhere(p: PendingWrite): PendingWrite | null {
  const there = keptNow(p.key);
  return there && !same(there.body, p.body) ? there : null;
}

/** Everything owed from this device, in the order it was tapped. */
export function keptAll(): PendingWrite[] {
  const out: PendingWrite[] = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
    for (const k of keys.filter((x) => x.startsWith(OLD_LISTS))) {
      const list = JSON.parse(localStorage.getItem(k) || '[]') as PendingWrite[];
      const good = (Array.isArray(list) ? list : []).filter((p) => p && typeof p.key === 'string' && typeof p.url === 'string');
      /* The list goes only once every entry in it is kept on its own. */
      if (good.every((p) => keptNow(p.key) !== null || keep(p))) localStorage.removeItem(k);
      else out.push(...good);
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(OUT)) continue;
      const p = keptNow(k.slice(OUT.length));
      if (!p) continue;
      mine.add(p.key);
      if (!out.some((x) => x.key === p.key)) out.push(p);
    }
  } catch { /* private mode: nothing to replay */ }
  return out.sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
}
