'use client';

import { useState } from 'react';
import Link from 'next/link';

/* A write failed, and the screen has to say so.
 *
 * The kitchen learned this on 2026-08-11: he typed three notes at the stove, was told they were
 * saved, and none of them existed. `fetch` rejects on a network error and NEVER on an HTTP status,
 * so the 401 from proxy.ts resolved happily and every call site that did `await fetch(...)` then
 * `setSent(true)` reported success on a refusal.
 *
 * The same defect was still live in two other apps three days later. Gym swallowed every autosave
 * with `.catch(() => {})` and printed "Session saved." whatever the server said; French fired the
 * review POST without awaiting it and advanced the queue regardless, so a rated card was gone from
 * the screen and unchanged in the database. Nothing had been lost yet only because he had not
 * trained that week.
 *
 * So this is one component rather than a pattern to copy a third time. A pattern gets applied to
 * the surface someone is looking at; a component gets applied everywhere it is mounted, and the
 * next app to need it imports it instead of reinventing the half of it that matters.
 *
 * Two things it must do, in order:
 *  - never let a failure look like a success,
 *  - and let him fix it from where he is standing. The gate is real (these are append-only logs
 *    everything else is derived from, on a public repo and an open internet) but every page on
 *    this site is public, so nothing ever routes him to a login and the lock had no keyhole.
 *
 * `onRetry` returns whether everything queued actually went through. It must re-send the work, not
 * merely clear the warning: unlocking and saving are one action here.
 */
export default function SaveBlocked({
  err,
  noun,
  queued = 1,
  onRetry,
  loginHref,
  sticky = false,
  kept = 'screen',
}: {
  /** 'locked' (401), 'offline' (never reached the server), 'slow' (no answer in time), or `failed ${status}`. */
  err: string;
  /** What is waiting, singular: "set", "review", "section". */
  noun: string;
  queued?: number;
  onRetry: () => Promise<boolean>;
  loginHref: string;
  /** Pins the banner to the top of the viewport, for a page long enough to scroll away from it. */
  sticky?: boolean;
  /** Where what he entered is held until it saves, which decides the sentence the banner may say.
   *  'device' only when the caller mirrors its queue to storage that outlives the tab (the gym
   *  does, since 2026-09-27). 'screen' otherwise: the input still holds it, and a closed tab loses
   *  it. The banner said "Nothing you entered was lost" on every page, including the gym's, whose
   *  queue was a ref that a phone discarding the tab took with it. */
  kept?: 'device' | 'screen';
}) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);

  /* No count when there is nothing countable. A refused finish queues no sets, and the first
   * version still printed "1 set waiting to be saved" over a queue that held no set at all. */
  const waiting = queued > 0 ? ` ${queued} ${noun}${queued === 1 ? '' : 's'} waiting to be saved.` : '';
  const held = kept === 'device'
    ? 'It is kept on this device until it saves.'
    : 'It stays on this screen until it saves.';
  const cls = `save-blocked${sticky ? ' stick' : ''}`;
  /* 'conflict-back' is a refusal whose numbers the page put back in the quick log box (GymClient
     sendNow, since 2026-12-04), 'conflict-note' one it wrote in his notes; plain 'conflict' put nothing back, so
     it promises nothing. */
  /* 'refused' is a 400: a number no set can have (under 0 or over 1000). Dropped, not retried
     (2026-12-20 adversary: a 400 sat in the queue and replayed forever). */
  const conflict = err === 'conflict' || err === 'conflict-back' || err === 'conflict-note' || err === 'refused';

  async function retry() {
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  }

  async function unlock() {
    setBusy(true);
    setWrong(false);
    try {
      const res = await fetch('/api/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pw }),
      });
      if (!res.ok) {
        setWrong(true);
        return;
      }
      // The cookie is set. Send the thing he already did, so unlocking and saving are one action.
      await onRetry();
    } catch {
      setWrong(true);
    } finally {
      setBusy(false);
    }
  }

  if (err !== 'locked') {
    return (
      <div className={cls} role="alert">
        <span className="k">Not saved</span>
        <p>
          {err === 'offline'
            ? 'The request never reached the server.'
            : err === 'slow'
            ? 'The server did not answer.'
            : err === 'refused'
              ? 'A weight or rep number was under 0 or over 1000, so the set was not saved.'
              : conflict
              /* A set already sits on that row under another card: a fill and a swap of the same
                 exercise, or two devices on one date. Not retried, because retrying rewrites his
                 numbers with the other card's. Say which so he knows where to look. */
              ? 'That set already holds numbers saved from another device or card, so this one was not written over them.'
              : `The server refused it (${err}).`}{' '}
          {err === 'conflict-back'
            ? 'Your numbers are back in the quick log box: tap Log to add them as the next set.'
            : err === 'conflict-note' ? 'Your numbers are in your notes for that day.'
            : err === 'conflict' || err === 'refused' ? 'This one was not kept: log it again if you still want it.' : held}{waiting}
        </p>
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={() => void retry()}>
            {/* A refusal has nothing to try: the tap says he has read it. */}
            {busy ? 'Trying…' : conflict ? 'OK' : 'Try again'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={cls} role="alert">
      <span className="k">This device cannot save</span>
      <p>
        {held}{waiting}
      </p>
      <div className="row">
        <input
          type="password"
          value={pw}
          autoComplete="current-password"
          placeholder="Password"
          onChange={(e) => setPw(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && pw && !busy) void unlock();
          }}
        />
        <button type="button" className="primary" disabled={busy || !pw} onClick={() => void unlock()}>
          {busy ? 'Unlocking…' : 'Unlock and save'}
        </button>
      </div>
      {wrong && <p className="wrong">Not that one. Try again.</p>}
      <p className="alt">
        Or do it on <Link href={loginHref} target="_blank">the login page</Link> and come back.
      </p>
    </div>
  );
}
