/* EVERY WRITE IS KEPT ON THIS DEVICE FROM THE TAP UNTIL THE SERVER CONFIRMS IT, since 2026-12-21.
 *
 * It was kept only once it had FAILED, and the version kept was the one that failed. Three ways that lost what he
 * wrote, each reproduced by an adversary: a send that hung on a dead connection was nowhere, so closing the page
 * lost it; a late failure put old numbers back in the queue and the next retry sent them over the newer ones the
 * server already had; and a phone that dropped the tab mid-send lost whatever was on the wire.
 *
 * ONE STORAGE ENTRY PER WRITE. It was one list per date, written whole by whichever tab saved last, so one tab's
 * retry erased what another tab had waiting. A tab touches only the entries it means to now.
 *
 * THE LATER TAP IS THE NEWER ONE, here and in the database (`tapped_at`, content/gym/schema.sql). It was "what is
 * stored", then "what is stored and different", and an entry that had gone was read as landed in another tab: a full
 * disk, a wiped storage and a second tab each broke one of those guesses, and a set was lost each time (adversary,
 * second round). Nothing is guessed now: a write goes out until the server answers, and the server ranks the taps.
 *
 * The old lists are read once and turned into entries, so a queue left by the page before this one still goes. */

/** One write owed to the server. Keyed, so typing 40, then 45, then 47 in one box is ONE entry holding 47. */
export interface PendingWrite {
  key: string;
  url: string;
  body: unknown;
  /** When he tapped it, in this phone's ms. A retry keeps it. */
  at?: number;
  /** Its place in line, kept when the body changes. A replay after a reload goes in this order. */
  n?: number;
}

const OUT = 'gym:out:';
const OLD_LISTS = 'gym:queue:';
let seq = 0;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** An entry from an old list has no `at`; its set says when it was logged. */
const tapOf = (p: PendingWrite): number => p.at ?? (Date.parse(String((p.body as { loggedAt?: unknown } | null)?.loggedAt)) || 0);

const LAST = 'gym:last-tap';
let last = 0;
/** WHEN HE TAPPED IT, LATER THAN EVERY TAP BEFORE IT ON THIS PHONE, whatever its clock does. A phone sets its clock
 *  from the network, and one step back between the weight and the reps made the reps the older tap: the kept half
 *  went over the set (adversary, third round). A last tap hours ahead was a wrong clock since put right: ignored,
 *  but never earlier than what this very set already has kept. */
function tapTime(key: string): number {
  const now = Date.now();
  try { last = Math.max(last, Number(localStorage.getItem(LAST)) || 0); } catch { /* this page's own */ }
  if (last > now + 6 * 3600e3) last = 0;
  last = Math.max(now, last + 1);
  try { localStorage.setItem(LAST, String(last)); } catch { /* this page's own */ }
  const there = keptNow(key);
  return Math.max(last, there ? tapOf(there) + 1 : 0);
}
/** One tap, stamped. The only place a write gets its time, so the time the server ranks by and the one kept on the
 *  phone cannot differ. */
export function tapped(key: string, url: string, body: object): PendingWrite {
  const at = tapTime(key);
  return { key, url, at, body: /^(set|extra):/.test(key) ? { ...body, loggedAt: new Date(at).toISOString() } : body };
}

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

/** False when the device would not take it (private mode, a full disk); the page says so in the notice.
 *  The older body never stays behind: a reload would bring back the number he corrected. A later tap kept by
 *  another tab does stay. */
export function keep(p: PendingWrite): boolean {
  const there = keptNow(p.key);
  if (there && tapOf(there) > tapOf(p)) return true;
  const n = there?.n ?? p.n ?? Date.now() * 1000 + (seq++ % 1000);
  const put = () => {
    localStorage.setItem(OUT + p.key, JSON.stringify({ ...p, n }));
    return true;
  };
  try { return put(); } catch { letGo(p.key); }
  /* Once more, with the older body's room. */
  try { return put(); } catch { return false; }
}

/** Off the device. With `answered`, unless what is kept was tapped after it: that one is still owed. */
export function letGo(key: string, answered?: PendingWrite) {
  try {
    const there = answered ? keptNow(key) : null;
    if (there && answered && !same(there.body, answered.body) && tapOf(there) >= tapOf(answered)) return;
    localStorage.removeItem(OUT + key);
  } catch { /* nothing kept */ }
}

/** What another tab kept for this write and he tapped later, or null. */
export function newerElsewhere(p: PendingWrite): PendingWrite | null {
  const there = keptNow(p.key);
  return there && tapOf(there) > tapOf(p) ? there : null;
}

/** AN OLD LIST CAN HOLD HALF A SET THAT LANDED SINCE ("60, no reps" under a saved 60 x 8: a fault of the version
 *  live for a few hours on 2026-12-21). Its card sets go only where nothing is saved; refused, he is told. */
const fromOldList = (p: PendingWrite): PendingWrite =>
  (p.key.startsWith('set:') ? { ...p, body: { ...(p.body as object), ifEmpty: true } } : p);

/** Everything owed from this device, in the order it was tapped. */
export function keptAll(): PendingWrite[] {
  const out: PendingWrite[] = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
    for (const k of keys.filter((x) => x.startsWith(OLD_LISTS))) {
      const list = JSON.parse(localStorage.getItem(k) || '[]') as PendingWrite[];
      const good = (Array.isArray(list) ? list : []).filter((p) => p && typeof p.key === 'string' && typeof p.url === 'string').map(fromOldList);
      /* The list goes only once every entry in it is kept on its own. */
      if (good.every((p) => keptNow(p.key) !== null || keep(p))) localStorage.removeItem(k);
      else out.push(...good);
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(OUT)) continue;
      const p = keptNow(k.slice(OUT.length));
      if (!p) continue;
      if (!out.some((x) => x.key === p.key)) out.push(p);
    }
  } catch { /* private mode: nothing to replay */ }
  return out.sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
}
