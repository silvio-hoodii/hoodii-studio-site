'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { keep, keptAll, keptNow, letGo, newerElsewhere, tapped, type PendingWrite } from './outbox';

/* THE ONE WAY OUT FOR EVERY WRITE ON /gym. Rebuilt 2026-12-24 from the hardened half of the old page: each rule
 * here is a set that was once lost.
 *
 *   Kept on the phone first, sent second (outbox.ts), so closing the page mid-send loses nothing.
 *   One write per set at a time, and always the newest numbers: 80 then 85 in a row lands as 85.
 *   No signal: it waits, and goes out by itself when the signal is back, when he returns to the page, or within a minute.
 *   The server said no for good (409: that set already holds other numbers; 400: a number no set can have): dropped, and
 *   the page is told, so it never shows a number that is not saved.
 *   A Finish goes last, after the sets it closes. Pressed without signal it goes out by itself too, unless he went back to
 *   training first (drop).
 *   What another page of this phone left owed goes out from whichever page is in front (adopt), since 2027-01-01: it waited
 *   there until the app was opened again.
 *   A Finish carries when he pressed it, so one that lands after a set he did next does not end the workout over it.
 *   "Saved" is said only of a write that is not owed any more (`owed`). */

export type SaveError = null | 'offline' | 'slow' | 'locked' | string;
export interface Refused { key: string; body: Record<string, unknown>; held: { weight: number | null; reps: number | null; done?: boolean } | null; status: 400 | 409 }

const SEND_MS = 15_000;
/** No use trying the rest of the line after one of these. */
const STOPPED = ['offline', 'slow', 'locked'];

/** `on`: false on the first frame, which the server drew; it hands over to the phone's own at once. `date`: the page's day;
 *  `onOld` runs once when the last write from an earlier day is off this phone, because the page was drawn without it. */
export function useSaves({ onRefused, onOld, date, on }: { onRefused: (r: Refused) => void; onOld: () => void; date: string; on: boolean }) {
  const pending = useRef(new Map<string, PendingWrite>());
  const flying = useRef(new Map<string, Promise<boolean>>());
  const failed = useRef(new Set<string>());
  /** Writes another page kept and this one is sending for it. */
  const guests = useRef(new Set<string>());
  const lastFail = useRef<SaveError>(null);
  const refused = useRef(onRefused);
  const old = useRef(new Set<string>());
  const oldGone = useRef(onOld);
  useEffect(() => { refused.current = onRefused; oldGone.current = onOld; }, [onRefused, onOld]);

  const [error, setError] = useState<SaveError>(null);
  const [waiting, setWaiting] = useState(0);
  const [onPhone, setOnPhone] = useState(true);
  const [owed, setOwed] = useState<ReadonlySet<string>>(() => new Set(on ? keptAll().map((p) => p.key) : []));
  const owe = useCallback((key: string, yes: boolean) => setOwed((s) => {
    if (s.has(key) === yes) return s;
    const n = new Set(s);
    if (yes) n.add(key); else n.delete(key);
    return n;
  }), []);

  const recount = useCallback(() => setWaiting([...failed.current].filter((k) => /^(set|extra):/.test(k)).length), []);

  const settle = useCallback((sent: PendingWrite) => {
    const cur = pending.current.get(sent.key);
    /* He changed it while it was on its way: the newer one is still owed. */
    if (cur && cur.body !== sent.body) return;
    pending.current.delete(sent.key);
    guests.current.delete(sent.key);
    failed.current.delete(sent.key);
    letGo(sent.key, sent);
    owe(sent.key, false);
    recount();
    if (failed.current.size === 0) setError(null);
    if (old.current.delete(sent.key) && old.current.size === 0) oldGone.current();
  }, [owe, recount]);

  const sendNow = useCallback(async (p: PendingWrite): Promise<boolean> => {
    const fail = (why: string) => {
      if (pending.current.has(p.key)) { failed.current.add(p.key); lastFail.current = why; recount(); setError(why); }
      return false;
    };
    try {
      const r = await fetch(p.url, {
        method: 'POST',
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(SEND_MS) : undefined,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(/^(extra|note):/.test(p.key) ? { ...(p.body as object), clientKey: p.key } : p.key.startsWith('set:') ? { ...(p.body as object), sentAt: new Date().toISOString() }
          : p.key.startsWith('finish:') && p.at ? { ...(p.body as object), pressedAt: new Date(p.at).toISOString() } : p.body),
      });
      if (r.status === 409 || r.status === 400) {
        const newer = (pending.current.get(p.key)?.body ?? p.body) !== p.body;
        lastFail.current = 'refused';
        if (newer) return false;
        const held = r.status === 409 ? ((await r.json().catch(() => null)) as { held?: Refused['held'] } | null)?.held ?? null : null;
        settle(p);
        refused.current({ key: p.key, body: p.body as Record<string, unknown>, held, status: r.status });
        return false;
      }
      if (!r.ok) return fail(r.status === 401 ? 'locked' : `failed ${r.status}`);
      settle(p);
      return true;
    } catch (e) {
      return fail(e instanceof DOMException && e.name === 'TimeoutError' ? 'slow' : 'offline');
    }
  }, [recount, settle]);

  /* One at a time per key; a write that waited its turn sends whatever is newest by then. */
  const send = useCallback((p: PendingWrite): Promise<boolean> => {
    pending.current.set(p.key, p);
    owe(p.key, true);
    setOnPhone(keep(p));
    const before = flying.current.get(p.key);
    const link = (async () => {
      const was = before ? await before : true;
      const cur = pending.current.get(p.key);
      if (!cur) return was;
      const other = newerElsewhere(cur);
      if (other) pending.current.set(p.key, other);
      return sendNow(other ?? cur);
    })();
    flying.current.set(p.key, link);
    void link.finally(() => { if (flying.current.get(p.key) === link) flying.current.delete(p.key); });
    return link;
  }, [owe, sendNow]);

  /** A tap. Resolves true once the server has it. */
  const save = useCallback((key: string, url: string, body: object) => { guests.current.delete(key); return send(tapped(key, url, body)); }, [send]);

  /** Takes in what another page of this phone kept and has not sent. Sent by both, it is one set: the server ranks the taps. */
  const adopt = useCallback(() => {
    for (const p of keptAll()) {
      if (pending.current.has(p.key)) continue;
      pending.current.set(p.key, p);
      guests.current.add(p.key);
      owe(p.key, true);
      if (/^(set|extra):/.test(p.key) && String((p.body as { date?: unknown } | null)?.date ?? date) < date) old.current.add(p.key);
    }
  }, [date, owe]);
  /** A guest no longer on the phone was sent by its own page. Sending it again could only be refused. */
  const gone = useCallback((key: string): boolean => {
    if (!guests.current.has(key) || keptNow(key)) return false;
    guests.current.delete(key);
    pending.current.delete(key);
    failed.current.delete(key);
    owe(key, false);
    recount();
    if (failed.current.size === 0) setError(null);
    if (old.current.delete(key) && old.current.size === 0) oldGone.current();
    return true;
  }, [owe, recount]);

  const line = useRef<Promise<boolean> | null>(null);
  /** Everything owed, a Finish last. */
  const retry = useCallback((withFinish = true): Promise<boolean> => {
    if (line.current) return line.current;
    adopt();
    const run = (async () => {
      const keys = [...pending.current.keys()].filter((k) => withFinish || !k.startsWith('finish:'))
        .sort((a, b) => Number(a.startsWith('finish:')) - Number(b.startsWith('finish:')));
      let all = true;
      for (const k of keys) {
        const now = flying.current.get(k);
        if (now) { if (!(await now)) all = false; continue; }
        const p = pending.current.get(k);
        if (!p || gone(k)) continue;
        /* A Finish never overtakes a set. */
        if (k.startsWith('finish:') && [...pending.current.keys()].some((x) => /^(set|extra):/.test(x))) { all = false; continue; }
        if (await send(p)) continue;
        all = false;
        if (STOPPED.includes(lastFail.current ?? '')) {
          for (const x of keys) if (pending.current.has(x)) failed.current.add(x);
          recount();
          break;
        }
      }
      return all;
    })();
    line.current = run;
    void run.finally(() => { line.current = null; });
    return run;
  }, [adopt, gone, recount, send]);

  /** He does not mean it any more: a Finish that never left, when he goes back to training. */
  const drop = useCallback((key: string) => {
    if (!pending.current.delete(key)) return;
    guests.current.delete(key);
    failed.current.delete(key);
    letGo(key);
    owe(key, false);
    recount();
    if (failed.current.size === 0) setError(null);
  }, [owe, recount]);

  /** Waits for whatever is on its way or owed, before a Finish. */
  const drain = useCallback(async () => { await Promise.all([...flying.current.values()]); return pending.current.size === 0 || retry(false); }, [retry]);

  /** A Finish: on the phone at once, sent after every set. With sets still owed it waits for them (retry). */
  const finish = useCallback(async (key: string, url: string, body: object) => {
    const p = tapped(key, url, body);
    pending.current.set(key, p);
    guests.current.delete(key);
    owe(key, true);
    setOnPhone(keep(p));
    await drain();
    /* Gone out already, or he went back to training meanwhile. */
    if (!pending.current.has(key)) return;
    if (![...pending.current.keys()].some((x) => /^(set|extra):/.test(x))) { await send(p); return; }
    failed.current.add(key);
    recount();
    setError((e) => e ?? 'offline');
  }, [drain, owe, recount, send]);

  /* What a closed page left owed, once. Any day's: each write carries its own date. */
  useEffect(() => {
    if (!on) return;
    const left = keptAll();
    for (const p of left) if (!pending.current.has(p.key)) pending.current.set(p.key, p);
    for (const p of left) if (/^(set|extra):/.test(p.key) && String((p.body as { date?: unknown } | null)?.date ?? date) < date) old.current.add(p.key);
    if (left.length) void retry();
  }, [on, retry, date]);

  useEffect(() => {
    if (!on || error === 'locked') return;
    const again = () => { if (document.visibilityState === 'visible') void retry(); };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    const every = error ? setInterval(again, 60_000) : undefined;
    return () => { window.removeEventListener('online', again); document.removeEventListener('visibilitychange', again); clearInterval(every); };
  }, [on, error, retry]);

  return { save, retry, finish, drop, error, waiting, owed, onPhone };
}
