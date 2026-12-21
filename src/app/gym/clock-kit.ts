'use client';

import { useEffect } from 'react';

/* WHAT EVERY CLOCK ON /gym NEEDS, in one place since 2026-12-21: the rest timer, the Home clock and the
 * Stations clock. The last two each carried a copy of the screen lock and the rest timer had none, so on
 * a gym day the phone went dark in the middle of a rest. */

/** Keeps the screen on while `on`. A browser drops the lock when the page is hidden, so it is asked for
 *  again each time the page comes back. */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = () => {
      navigator.wakeLock.request('screen')
        .then((l) => { if (gone) void l.release(); else lock = l; })
        .catch(() => {});
    };
    take();
    const onVisible = () => { if (document.visibilityState === 'visible') take(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [on]);
}

/* The one sound waiting to play. Kept here and not in the page: he ticks a set, opens the log and comes back,
 * and the page that started the rest is gone while its sound is still scheduled. */
let waiting: (() => void) | null = null;

/** Stops the sound that has not played yet, if there is one. */
export function stopRing() {
  waiting?.();
  waiting = null;
}

/** Two tones, `seconds` from now, instead of any still waiting.
 *
 *  HANDED TO THE BROWSER NOW, not played by a timer when the rest ends: a hidden page's timers are slowed
 *  and it may not vibrate, which is when the phone is showing his music. His ask, 2026-10-11: "make sure
 *  that the timers still work even if I switch tabs, switch apps or lock my screen".
 *
 *  Call it inside a tap: a browser refuses sound without one. Its own context, closed after the last
 *  tone, so nothing holds the phone's audio between rests. It never throws: a tick must save its set
 *  whatever the sound does. */
export function ringIn(seconds: number) {
  stopRing();
  try {
    if (!window.AudioContext) return;
    const ctx = new AudioContext();
    let open = true;
    const stop = () => {
      if (!open) return;
      open = false;
      void ctx.close().catch(() => {});
    };
    const tone = (at: number, length: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.25;
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + length);
      return osc;
    };
    const at = ctx.currentTime + seconds;
    tone(at, 0.2);
    tone(at + 0.35, 0.5).onended = stop;
    void ctx.resume().catch(() => {});
    waiting = stop;
  } catch { /* no sound: the bar still counts and the phone still vibrates */ }
}
