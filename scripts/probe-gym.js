/* An interaction harness for /gym, run in a real browser against a real page.
 *
 * WHY THIS EXISTS. On 2026-08-14 Silvio trained, and afterwards: "I felt that the app was behaving
 * a little bit weird... when I switch exercises because I wanted to swap it, it always came back to
 * the default when I switch pages. I'm not really sure it's working well. You said it is but I
 * don't know what other test you need to do to make sure that it's working fine."
 *
 * He was right and I had no answer, because nothing here had ever tested an INTERACTION. The gates
 * are typecheck, lint, build, a recipe validator and a classname linter. Every one of them passes
 * on an app whose swap control silently resets and whose logged sets then become invisible. A
 * screenshot does not catch it either: the page looks correct in both states.
 *
 * WHAT IT MUST NEVER DO. There is no development database. GYM_DATABASE_URL points at the real
 * Neon store, so a write from a browser holding the unlock cookie lands in his actual training log.
 * `install()` therefore replaces window.fetch before any test runs: every POST to a gym write route
 * is recorded and answered locally, and NOTHING leaves the browser. If the patch is not in place a
 * test refuses to run rather than falling back to the network. Reads (plan, session) are allowed
 * through, because reading is free and the point is to test against real data.
 *
 * HOW TO RUN IT.
 *   pnpm dev            # or point at https://hoodii.studio
 *   agent-browser --session gymtest set viewport 390 844
 *   agent-browser --session gymtest open http://localhost:3001/gym
 *   agent-browser --session gymtest eval "$(cat scripts/probe-gym.js)"
 *   agent-browser --session gymtest eval "__probe.run()"
 *
 * IF THAT `eval "$(cat ...)"` FAILS with "Argument list too long", this file has outgrown the
 * shell's argument limit, which happened on 2026-08-16. Serve it and eval it by URL instead:
 *   cp scripts/probe-gym.js public/__probe-tmp.js && pnpm build && pnpm start
 *   agent-browser --session gymtest eval "fetch('/__probe-tmp.js').then(r=>r.text()).then(t=>{(0,eval)(t); return typeof __probe})"
 *   rm public/__probe-tmp.js          # BEFORE committing. It must never ship.
 *
 * START FROM A CLEAN BROWSER. `localStorage.clear()` then reload before a full run. Swaps and the
 * finished state persist, so poking at the page by hand first makes three of these fail with
 * "session already saved" and look like app defects. They are not.
 *
 * THE PAGE MUST HAVE FOCUS, and `run()` now refuses to start if it does not. Chrome fires no focus
 * or blur events for an unfocused document, so in a background tab `el.focus()` moves
 * `document.activeElement` while emitting no `focusout`, React's delegated `onBlur` never runs, and
 * five write-path tests report zero writes. That reads exactly like an app that has stopped saving.
 * It happened: those five were carried into a handoff on 2026-08-21 as a real defect and queued for
 * their own session, and the app had been correct all along. Driving over CDP, send
 * `Emulation.setFocusEmulationEnabled {enabled:true}` before navigating.
 *
 * Some tests reload the page. After a reload the harness is gone, so re-eval the file and call the
 * named test: `__probe.run('swapSurvivesReload:after')`. `run()` with no argument runs everything
 * that does not need a reload and tells you which ones it skipped.
 *
 * THE PAGE REPLAYS ITS RETRY QUEUE ON MOUNT since 2026-09-27, out of localStorage, BEFORE anything
 * evaluated after load can patch fetch. So a queued probe write left in localStorage would be posted
 * to the real store by the next load of /gym in that browser. scripts/run-probe-gym.mjs therefore
 * installs this file with Page.addScriptToEvaluateOnNewDocument, so every load is stubbed from its
 * first byte, refuses to run if the origin already holds a queue it did not write, and clears the
 * queue keys when it ends. `run()` clears them too. Driving this file by hand, clear `gym:queue:*`
 * from localStorage before you close the tab.
 */
(() => {
  /* EVERY write route under /gym/api must be listed here. A route missing from this
     list is not stubbed, so the probe posts it to the real Neon store for real.
     /gym/api/note was added to the app on 2026-08-16 and not to this list, and the first probe of
     the note box went out over the network. It was refused, but only because the browser had no
     unlock cookie: with one, a test would have written a fake note into his actual log. Adding a
     write route means adding it here in the same change.
     (The swim and bike write routes left with those pages on 2026-11-02.) */
  const WRITE_ROUTES = [
    '/gym/api/set',
    '/gym/api/finish',
    '/gym/api/note',
  ];
  /* Stubbed too, so the unlock-and-flush path can be exercised without a password and without
     setting a real cookie. What is under test here is what the CLIENT does once the server has
     said yes, not whether the server says yes; that is the unlock route's own business. */
  const UNLOCK_ROUTE = '/api/unlock';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* Wait for a condition instead of guessing at a render. A fixed sleep passed on my laptop and
     failed on the dev server under load, which makes a test that reports an app defect when the
     app is fine: the harness has to be the most trustworthy thing in the room. Returns whatever the
     predicate returned, or null on timeout. */
  async function waitFor(fn, ms = 3000) {
    const until = Date.now() + ms;
    for (;;) {
      let v = null;
      try { v = fn(); } catch { v = null; }
      if (v) return v;
      if (Date.now() > until) return null;
      await sleep(50);
    }
  }

  /* React tracks input values on the DOM node, so assigning .value and firing 'input' is ignored.
     The native setter plus a bubbling event is the only thing it believes. */
  function type(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  /* A real focus/blur, not a dispatched 'blur'. React delegates at the root and listens for
     'focusout'; a synthetic 'blur' does not bubble, so the first version of this harness reported
     "0 writes" on four tests and I nearly filed it as an app bug. The corollary in
     HOODII/.agents/ENGINEERING.md applies: a surprising failure is first evidence about the test. */
  const blur = (el) => { el.focus(); el.blur(); };
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  /* A set row whose weight box actually accepts input. Bodyweight exercises disable it, and the
     first version of this harness typed into the disabled one and reported "0 writes" as an app
     failure. Returns [row, weightInput, repsInput]. */
  function liveRow(root = document) {
    for (const row of $$('.set-row', root)) {
      const [w, r] = $$('input', row);
      if (w && !w.disabled) return [row, w, r];
    }
    return [null, null, null];
  }

  /* An exercise card, addressed by the name shown on it, which is what he sees. */
  function card(name) {
    return $$('.ex').find((e) => text($('.ex-name', e)) === name) || null;
  }
  /* `.ex[data-slot]`, not `.ex`. Every real exercise card carries data-slot (its programme slot id)
     and data-eff (the exercise actually showing after a swap); nothing else on the page does.
     On 2026-08-27 a notes block reused `.ex` and this helper silently went from 10 exercises to 28,
     with every test still green. See exSelectorMeansExercise below, which is the gate. */
  const cardNames = () => $$('.ex[data-slot]').map((e) => text($('.ex-name', e)));

  /* ON window, since 2026-09-27, so a second evaluation of this file (the driver installs it at
     document start AND evaluates it after load) shares one record of calls and one fetch patch. */
  const state = window.__probeState || (window.__probeState = {
    calls: [],
    mode: 'ok', // 'ok' | 'locked' | 'offline' | 'conflict' (409) | 'error' (500)
    unlockOk: true,
    patched: false,
    /* True when this file ran before the page's own scripts, which is the only state in which a
       replay on mount is caught by the stub. The reload test refuses to run without it. */
    startedAtDocumentStart: document.readyState === 'loading',
    /* When set, the session READ is answered from here instead of the network. The only way to
       exercise "resume a swap somebody logged on another device" without writing to his real log. */
    sessionRows: null,
    /* The session read can be slowed (ms) or failed (500), to watch the page before it has the
       server's sets and after it could not get them. */
    sessionDelay: 0,
    sessionFail: false,
    /* Which days of the date the server says are already finished (answered with the fixture rows). */
    sessionFinished: null,
    /* The plan read (last numbers and suggestions) fails with a 500 while this is true. */
    planFail: false,
    /* ONE-SHOT ANSWERS for the fake server, consumed in order by the first write whose URL contains
       `route`: { route, status?, delay?, net?, hang? }. A delay lets one response land after a later one;
       `net` fails it like a lost connection once the delay is over; `hang` never answers, until the page
       gives up on it (its abort signal). */
    plan: [],
  });

  function install() {
    if (state.patched) return 'already installed';
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : input.url);
      const post = (init?.method || 'GET').toUpperCase() === 'POST';
      if (post && url.includes(UNLOCK_ROUTE)) {
        state.calls.push({ url, body: '(password withheld)', at: state.calls.length, mode: state.mode });
        return new Response('{"ok":true}', { status: state.unlockOk ? 200 : 401, headers: { 'content-type': 'application/json' } });
      }
      if (post && url.includes('/gym/api/session') && (state.sessionRows || state.sessionDelay || state.sessionFail)) {
        if (state.sessionDelay) await sleep(state.sessionDelay);
        if (state.sessionFail) {
          state.calls.push({ url, body: '(session read, failed on purpose)', at: state.calls.length, mode: state.mode, status: 500 });
          return new Response('{"ok":false}', { status: 500, headers: { 'content-type': 'application/json' } });
        }
        if (state.sessionRows) {
          state.calls.push({ url, body: '(session read, answered from fixture)', at: state.calls.length, mode: state.mode });
          return new Response(JSON.stringify({ ok: true, sets: state.sessionRows, finished: state.sessionFinished ?? [] }), {
            status: 200, headers: { 'content-type': 'application/json' },
          });
        }
        return real(input, init);
      }
      if (post && state.planFail && url.includes('/gym/api/plan')) {
        return new Response('{"ok":false}', { status: 500, headers: { 'content-type': 'application/json' } });
      }
      const isWrite = post && WRITE_ROUTES.some((r) => url.includes(r));
      if (!isWrite) return real(input, init);
      let body = null;
      try { body = JSON.parse(init.body); } catch { body = init?.body ?? null; }
      const call = { url, body, at: state.calls.length, mode: state.mode, sentAt: performance.now() };
      state.calls.push(call);
      /* { date, held }: every set of that date is refused, across a reload, so a replay on mount can be. */
      const refuse = JSON.parse(sessionStorage.getItem('__probeRefuse') || 'null');
      if (refuse && url.includes('/gym/api/set') && body?.date === refuse.date) {
        call.status = 409; call.respondedAt = performance.now();
        return new Response(JSON.stringify({ ok: false, held: refuse.held }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
      const i = state.plan.findIndex((p) => url.includes(p.route));
      const once = i >= 0 ? state.plan.splice(i, 1)[0] : null;
      if (once?.delay) await sleep(once.delay);
      if (once?.hang) {
        call.status = 'hang';
        await new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(init.signal.reason)));
      }
      if (once?.net) {
        call.status = 'network';
        call.respondedAt = performance.now();
        throw new TypeError('probe: simulated network failure');
      }
      if (state.mode === 'offline' && !once?.status) {
        call.status = 'network';
        call.respondedAt = performance.now();
        throw new TypeError('probe: simulated network failure');
      }
      const status = once?.status
        ?? (state.mode === 'locked' ? 401 : state.mode === 'conflict' ? 409 : state.mode === 'error' ? 500 : 200);
      call.status = status;
      call.respondedAt = performance.now();
      return new Response(JSON.stringify(once?.json ?? { ok: status === 200 }), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    };
    /* A DAY DONE THIS ROUND OPENS FOLDED (2026-12-10). The tests below switch to other tabs and expect
       cards, so the probe presses "Open the cards" whenever it appears: one place, and the button is
       exercised on every tab switch. */
    /* It opens ONLY a fold under a ticked day tab, and records any fold anywhere else (Free, Stations,
       an unticked tab) as a violation that `doneDayFoldsOnlyItself` fails on, so the auto-open cannot
       hide a wrong fold (adversary, 2026-12-10). `state.holdFold` pauses it for that test. */
    state.foldViolations = [];
    new MutationObserver(() => {
      const b = document.querySelector('.done-open');
      if (!b || state.holdFold) return;
      const on = document.querySelector('.tab.on');
      if (!on || !on.classList.contains('done')) {
        state.foldViolations.push({ onTab: on ? on.textContent : null });
        return;
      }
      b.click();
    }).observe(document.body, { childList: true, subtree: true });
    state.patched = true;
    return 'installed';
  }

  const writes = () => state.calls.filter((c) => c.url.includes('/gym/api/set'));
  const finishes = () => state.calls.filter((c) => c.url.includes('/gym/api/finish'));
  function since() {
    const mark = state.calls.length;
    return () => state.calls.slice(mark);
  }

  /* THE BOXES ARE DISABLED UNTIL THE SESSION READ ANSWERS, since 2026-09-27, and `.tabs` says which
     state the page is in. Every test waits for it, or a test that types first finds no enabled box
     and reports an app defect that is really a slow read. */
  const settled = () => waitFor(() => ($('.tabs')?.dataset.session ?? 'ready') !== 'loading', 10000);

  /* Leave no owed write behind for the next test: with the server answering ok, press the banner's
     own retry. A queue left from an earlier test is laid over the server's answer on every hydrate,
     which would make a fixture read back the wrong number. */
  async function drain() {
    const prevMode = state.mode;
    const prevUnlock = state.unlockOk;
    state.mode = 'ok';
    for (let i = 0; i < 3 && $('.save-blocked'); i++) {
      /* A locked banner has a password box and no "Try again" (2026-12-21): two cases left their notes behind
         one, and every later case inherited that queue. */
      const pw = $('.save-blocked input[type=password]');
      if (pw) { state.unlockOk = true; type(pw, 'probe'); await sleep(60); }
      const b = $$('button', $('.save-blocked')).find((x) => /try again|unlock|^ok$/i.test(text(x)));
      if (!b) break;
      const said = text($('.save-blocked'));
      b.click();
      /* Gone, or another one behind it: a refusal waits under a "not saved" until he has read it. */
      await waitFor(() => !$('.save-blocked') || text($('.save-blocked')) !== said, 2000);
      await sleep(60);
    }
    state.mode = prevMode;
    state.unlockOk = prevUnlock;
  }

  /* Leave the tab and come back, which re-runs the session read. */
  async function rehydrate() {
    const tabs = $$('.tab');
    const here = tabs.find((t) => t.classList.contains('on'));
    const away = tabs.find((t) => !t.classList.contains('on'));
    if (!here || !away) return false;
    away.click();
    await settled();
    here.click();
    await settled();
    await sleep(100);
    return true;
  }

  /* A card that logs a weight, addressed by slot so it can be found again after a re-render. */
  function weightedCard() {
    for (const c of $$('.ex[data-slot]')) {
      if ($('.swapped-note', c)) continue;
      const row = $('.set-row', c);
      const w = row && $$('input', row)[0];
      if (w && !w.disabled && !/BW/.test(w.placeholder)) return c;
    }
    return null;
  }
  const cardBySlot = (slot) => $$('.ex[data-slot]').find((e) => e.dataset.slot === slot) || null;
  const firstInputs = (c) => $$('input', $('.set-row', c));

  /* THE GHOST TESTS NEED THREE PRE-FILLED CARDS, and at a new gym machines start fresh (see
     historyTravels in src/lib/gym/ladder.ts). Since the five-session week (2026-11-18) Upper 1 has the
     most free-weight cards with history (incline press, lateral raise, triceps extension, curl), so
     they run there, whatever an earlier test left on. */
  async function toSessionA() {
    const a = $$('.tab').find((t) => /^upper 1$/i.test(text(t)));
    if (a && !a.classList.contains('on')) { a.click(); await settled(); await waitFor(() => untouchedGhostCard(), 5000); }
  }

  /* A weighted card no test has touched: every row empty and not done, and a ghost in both boxes of
     set 1, which means the plan read gave it a suggestion. Searched from the bottom of the day. */
  function untouchedGhostCard() {
    const cards = $$('.ex[data-slot]').filter((c) => !$('.swapped-note', c)).reverse();
    for (const c of cards) {
      const rows = $$('.set-row', c);
      if (rows.length < 2) continue;
      const clean = rows.every((row) => {
        const [w, r] = $$('input', row);
        const d = $('.done-toggle', row);
        return w && r && d && !w.disabled && !r.disabled && w.value === '' && r.value === '' && !d.classList.contains('on');
      });
      const [w0, r0] = $$('input', rows[0]);
      if (clean && w0.dataset.ghost && r0.dataset.ghost) return c;
    }
    return null;
  }
  async function dismissTimer() {
    const bar = $('.timer-bar');
    if (bar && !bar.classList.contains('off')) { $('button', bar)?.click(); await sleep(150); }
  }

  /* A tab by its name, opened and settled. */
  async function openTab(re) {
    const t = $$('.tab').find((x) => re.test(text(x)));
    if (!t) return null;
    /* A beat before `settled`: read in the same breath as the tap, it still answers for the tab he left. */
    if (!t.classList.contains('on')) { t.click(); await sleep(60); await settled(); }
    /* A day's cards, a folded one opened by the observer included: the first case of a fresh page came too early. */
    if (/^(upper|lower)/i.test(text(t))) await waitFor(() => $('.ex[data-slot]'), 4000);
    await sleep(150);
    return t;
  }
  /* What this device keeps until the server confirms it: one storage entry per write since 2026-12-21
     (src/app/gym/outbox.ts), one list per date before that. */
  const OURS = /^gym:(out|queue):/;
  function queuedWrites(prefix) {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !OURS.test(k)) continue;
      for (const p of [JSON.parse(localStorage.getItem(k) || '[]')].flat()) if (p.key.startsWith(prefix)) out.push(p);
    }
    return out;
  }
  const queuedKeys = (prefix) => queuedWrites(prefix).map((p) => p.key);

  function clearQueueKeys() {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && OURS.test(k)) localStorage.removeItem(k);
      }
    } catch { /* nothing to clear */ }
  }

  /* Every test returns {pass, detail}. `detail` carries what was OBSERVED, not a restatement of the
     assertion: a failing test has to say what it saw or the next reader has to re-run it to find out. */
  const tests = {
    /* ---- structure ---- */

    async hierarchyIsVisible() {
      const groups = $$('.exgroup');
      if (!groups.length) return { pass: false, detail: 'no .exgroup on the page' };
      const g = groups.find((x) => $$('.ex', x).length >= 2) || groups[0];
      const label = $('.exgroup-label', g);
      const exName = $('.ex-name', g);
      const gs = getComputedStyle(g);
      const ls = getComputedStyle(label);
      const es = getComputedStyle(exName);
      /* The defect he reported, stated as something measurable: a group must be a stronger visual
         boundary than the exercises inside it. If the only thing separating two groups is weaker
         than the hairline separating two exercises, the exercises read as one flat list. */
      const second = $$('.ex', g)[1] || exName;
      const groupRule = { w: parseFloat(gs.borderTopWidth) || 0, c: gs.borderTopColor };
      const exRule = { w: parseFloat(getComputedStyle(second).borderTopWidth) || 0, c: getComputedStyle(second).borderTopColor };
      /* "Stronger" on this site does not mean thicker. Both rules are 1px; a section opens on the
         full-ink --foreground and rows are divided by the --border hairline. So the check is that a
         block HAS a boundary and that it is not the same one used between the rows inside it. */
      return {
        pass: groupRule.w > 0 && (groupRule.w > exRule.w || groupRule.c !== exRule.c),
        detail: {
          groupRule, exerciseRule: exRule,
          groupLabelPx: parseFloat(ls.fontSize), exerciseNamePx: parseFloat(es.fontSize),
          groupLabel: text(label), groupsOnPage: groups.length, exercisesOnPage: $$('.ex').length,
        },
      };
    },

    async warmupAndCooldownAreVisible() {
      const folds = $$('details.fold');
      const seen = folds.map((f) => ({
        summary: text($('summary', f)),
        open: f.open,
        renderedHeight: Math.round(f.getBoundingClientRect().height),
        visibility: getComputedStyle(f).visibility,
      }));
      const bad = seen.filter((s) => s.visibility === 'collapse' || s.visibility === 'hidden');
      const warm = seen.find((s) => /warmup/i.test(s.summary || ''));
      const cool = seen.find((s) => /cooldown/i.test(s.summary || ''));
      return {
        /* NO WARM-UP LIST since 2026-11-18, his ruling: the ramp-up sets on the first lift are the
           warm-up. So a missing warm-up fold is the programme, and one that IS there still has to be
           visible and open; the cooldown (the 90/90s) is still required. */
        pass: bad.length === 0 && (warm ? warm.open : true) && !!cool?.open,
        detail: { seen, invisible: bad },
      };
    },

    /* A FOLDED DAY HAS NO SET BOXES, only the note box, and its refused note is said too (2026-12-21). Runs
       before the next case: the harness opens every folded day it meets after that. */
    async aRefusedNoteOnAFoldedDayIsSaid() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const done = $$('.tab.done').find((x) => !x.classList.contains('on'));
      if (!done) return { pass: true, detail: 'no other done day in this round; nothing is folded' };
      const home = text($('.tab.on'));
      state.holdFold = true;
      let folded = false; let banners = 0;
      try {
        done.click();
        folded = !!(await waitFor(() => $('.done-open'), 5000));
        type($('.note-box'), 'probe: folded note'); await sleep(50);
        state.mode = 'offline';
        $$('.note-actions .btn').find((b) => /save note/i.test(text(b)))?.click();
        await waitFor(() => $('.save-blocked'), 1500);
        banners = $$('.save-blocked').length;
      } finally {
        state.mode = 'ok';
        await drain();
        type($('.note-box'), '');
        $$('.tab').find((x) => text(x) === home)?.click(); await sleep(60); await settled();
        state.holdFold = false;
      }
      return { pass: folded && banners === 1, detail: { tab: text(done), folded, banners } };
    },

    /* A DAY DONE THIS ROUND FOLDS, AND NOTHING ELSE DOES (2026-12-10). A ticked tab shows "Done" and no
       cards until "Open the cards"; Free and an unticked tab never show the fold. Needs a done day in the round (true whenever he trained in the last 14 days). */
    async doneDayFoldsOnlyItself() {
      const done = $$('.tab.done');
      if (!done.length) return { pass: true, detail: 'no done day in this round; nothing to fold' };
      state.holdFold = true;
      try {
        done[0].click(); await settled(); await sleep(200);
        const foldShown = !!$('.done-day'), cardsHidden = $$('.ex').length === 0;
        const free = $$('.tab').find((t) => /^free$/i.test(text(t)));
        free?.click(); await sleep(300);
        /* The Free tab has its own picker, not the quick log, so only the fold is checked here. */
        const freeClean = !$('.done-day') && !!$('.free');
        const plain = $$('.tab').find((t) => !t.classList.contains('done') && !/^(free|home|stations)$/i.test(text(t)));
        plain?.click(); await settled(); await sleep(200);
        const plainClean = !$('.done-day') && $$('.ex').length > 0;
        done[0].click(); await settled(); await sleep(200);
        $('.done-open')?.click(); await sleep(300);
        const opens = !$('.done-day') && $$('.ex').length > 0;
        return {
          pass: foldShown && cardsHidden && freeClean && plainClean && opens && state.foldViolations.length === 0,
          detail: { doneTab: text(done[0]), foldShown, cardsHidden, freeClean, plainClean, opens, violations: state.foldViolations },
        };
      } finally { state.holdFold = false; }
    },

    async dayTabsSwitch() {
      const tabs = $$('.tab');
      const before = text($('.count'));
      const other = tabs.find((t) => !t.classList.contains('on'));
      if (!other) return { pass: false, detail: 'only one tab' };
      const wanted = text(other);
      other.click();
      await sleep(400);
      const after = text($('.count'));
      const onNow = text($('.tab.on'));
      return { pass: before !== after && onNow === wanted, detail: { before, after, tabClicked: wanted, tabOnNow: onNow } };
    },

    /* THE WHOLE DAY IS ALWAYS SHOWN. Replaced budgetFilters on 2026-08-22.
     *
     * The old test drove the 25/45/60 chips and asserted that a short budget HID exercises. That
     * behaviour is gone: he pointed out the cap only ever removed everything after the main lift,
     * and that it made him predict a session length before starting it, which he gets wrong both
     * ways. The day is one ordered list now and he ticks what he did.
     *
     * So this asserts the opposite of what it used to: nothing on this page hides an exercise, and
     * the sentence naming what to cut first names exercises that are actually rendered. A drop
     * order that names a block the page does not show would be the same class of lie the cap was. */
    async wholeDayIsShown() {
      if ($('.budgets')) return { pass: false, detail: 'the time-budget chips are back' };
      const before = $$('.ex').length;
      if (!before) return { pass: false, detail: 'no exercises rendered at all' };

      /* THE DROP-ORDER SENTENCE IS GONE, 2026-08-27, and this test changed WITH it rather than being
       * deleted. Silvio, holding the page: "the walls of text are all still there ... the text after
       * pull heavy is useless, etc etc". Measured at 390px, 296px and 624 characters of prose sat
       * between the day title and the first exercise, and that sentence was 80px of it.
       *
       * Its JOB has to survive the cut or the cut was a regression: he ran out of time twice (notes
       * #7, #11) and something has to tell him which end to drop. Two things already did, at zero
       * height, which is what made removing the sentence safe rather than lossy:
       *
       *   - every block prints its position, "1/7" ... "7/7"  (.exgroup-n)
       *   - every accessory block carries an "optional" tag    (.tag.opt)
       *
       * So this now asserts the replacement is really there. If a future session deletes the tags,
       * this fails instead of the page quietly losing the answer.
       *
       * AND IT ASSERTS THE SENTENCE HAS NOT COME BACK. Restoring it would reverse a ruling he made
       * after being shown the measurement; per ENGINEERING.md, absence here is a decision, and the
       * only kind of decision that holds is one something checks. */
      if ($('.drop-order')) {
        return { pass: false, detail: 'the .drop-order sentence is back. He cut it on 2026-08-27 after seeing it measured at 80px; the block counters and the "optional" tags carry its job now.' };
      }
      /* A DAY BLOCK IS AN `.exgroup` THAT CARRIES A POSITION COUNTER, and the first version of this
       * check got that wrong: it counted `.exgroup` and found 9 against 7 blocks. Unlike `.ex`,
       * `.exgroup` is a DECLARED shared idiom (training.css says so) and the note box and the notes
       * list both use it legitimately. So the discriminator is `.exgroup-n`, the same way `.ex`
       * needs `data-slot`.
       *
       * The counter also states the total, "1/7", so the page says how many blocks it believes it
       * has. Reading the denominator and counting the blocks is a real check: a dropped block makes
       * the two disagree, which is the failure this test exists for now that the drop-order sentence
       * is not here to name the tail. */
      const positionEls = $$('.exgroup-n');
      const groups = positionEls.map((el) => el.closest('.exgroup')).filter(Boolean);
      const claimedTotal = Number((text(positionEls[0]) || '').split('/')[1] || 0);
      const optionalTags = $$('.tag.opt').length;

      /* Nothing may collapse the list. Waiting a beat and recounting catches a late effect that
         filters blocks after hydration, which is exactly how the budget used to arrive. */
      await sleep(400);
      const after = $$('.ex').length;
      return {
        pass:
          after === before &&
          groups.length > 0 &&
          claimedTotal === groups.length,
          /* `optionalTags > 0` was the fourth operand until 2026-09-06. The week has no accessory blocks now (every block is a
             main pair, on his ruling that optional means skipped), so the tag's ABSENCE is the correct
             state and asserting its presence would fail the right programme. It stays in `detail`. */
        detail: {
          rendered: before,
          afterSettle: after,
          blocksRendered: groups.length,
          blocksTheCounterClaims: claimedTotal,
          optionalTags,
          dropOrderSentence: 'absent, as ruled 2026-08-27',
        },
      };
    },

    /* EVERY PARTNER CARD SAYS WHY IT IS THERE, checked ON THE SCREEN.
       Added 2026-08-28. content/gym/validate.mjs accepts EITHER a whyHere or an open question on a
       position-2 exercise, and until today only the first of those rendered. So the 2026-08-27
       rewrite moved seven of thirteen partners onto the open branch, the gate stayed green, and the
       majority of partner cards silently went back to saying nothing. On Tuesday four of five showed
       no reason, and Tuesday is the day he wrote "why is there db standing calf here".

       A GATE THAT ACCEPTS AN INVISIBLE ALTERNATIVE CANNOT MEASURE REACH, and that is why this check
       is here rather than in the validator: the validator reads the FILE and the failure was on the
       SCREEN. AGENTS.md's account of this feature is that it shipped, validated, rendered, named the
       questioned partner in 10 of 11 cases, and he asked the same question five more times over nine
       days. Nothing was broken then either.

       A PARTNER is any card after the first inside one block. Read from the DOM rather than from
       program.json, because what is being asserted is what he can see. Navigates nothing, writes
       nothing. */
    async everyPartnerShowsAReason() {
      /* EVERY SESSION, NOT THE ONE THAT HAPPENS TO BE ON SCREEN, since 2026-09-03. The two-session
         week has one session whose blocks are all solo lifts, and dayTabsSwitch runs before this and
         leaves whichever tab it clicked active. On that session this test counted zero partners and
         failed on `partners > 0`, which is a fact about test order and not about the page. So it
         walks every tab and puts the original one back. */
      const tabs = $$('.tab');
      const original = tabs.find((t) => t.classList.contains('on'));
      const missing = [];
      let partners = 0;
      const countHere = () => {
        for (const b of $$('.exgroup')) {
          const cards = $$('.ex[data-slot]', b);
          for (let i = 1; i < cards.length; i++) {
            partners++;
            const card = cards[i];
            /* A swapped card shows no slot reason by design since 2026-12-06 (the reasons name the
               slot's lift); it is not a missing one. */
            if ($('.swapped-note', card)) { partners--; continue; }
            if (!$('.ex-why', card)) {
              missing.push(text($('.ex-name', card)) || card.getAttribute('data-slot') || '?');
            }
          }
        }
      };
      if (!tabs.length) countHere();
      for (const t of tabs) { t.click(); await sleep(300); countHere(); }
      if (original) { original.click(); await sleep(300); }
      return {
        pass: partners > 0 && missing.length === 0,
        detail: {
          partnersOnScreen: partners,
          showingNoReason: missing,
          note: missing.length
            ? 'a partner card renders no reason: the file may satisfy the gate while the screen says nothing'
            : 'every partner names why it is there',
        },
      };
    },

    /* `.ex` MEANS AN EXERCISE, and nothing else on this page may answer to it.
       Added 2026-08-27, the day a "what you have written" notes block shipped using `.ex` for its
       rows. Every test passed. cardNames() went from 10 entries to 28, wholeDayIsShown compared a
       count against itself and saw no change, and the harness was counting his notes as exercises.

       The discriminator is data-slot, which GymClient puts on every real card and nothing else has.
       On this surface a class name is an API, and
       this is the third time it has been borrowed (`.tab` cost 17 failing tests, then swap-revert).
       Does not navigate and writes nothing. */
    async exSelectorMeansExercise() {
      const all = $$('.ex');
      const real = $$('.ex[data-slot]');
      const strays = all
        .filter((e) => !e.hasAttribute('data-slot'))
        .map((e) => (text($('.ex-name', e)) || e.className || '?').slice(0, 60));
      return {
        pass: all.length > 0 && strays.length === 0,
        detail: {
          totalDotEx: all.length,
          realExercises: real.length,
          strays,
          note: strays.length ? 'something that is not an exercise is answering to .ex' : 'clean',
        },
      };
    },

    /* ---- writing a set ---- */

    async typingASetPostsOnce() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched, refusing to write' };
      const [row, w] = liveRow();
      if (!row) return { pass: false, detail: 'no set row with an enabled weight box' };
      const owner = text($('.ex-name', row.closest('.ex')));
      const grab = since();
      type(w, '42'); blur(w);
      await sleep(150);
      const calls = grab();
      const body = calls[0]?.body;
      return {
        pass: calls.length === 1 && body?.weight === 42 && body?.setIdx === 1,
        detail: { calls: calls.length, exerciseOnCard: owner, body },
      };
    },

    async retypingReplacesTheQueuedWrite() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'locked';
      const [row, w] = liveRow();
      if (!row) return { pass: false, detail: 'no set row with an enabled weight box' };
      const grab = since();
      type(w, '40'); blur(w); await sleep(120);
      type(w, '45'); blur(w); await sleep(120);
      type(w, '47'); blur(w); await sleep(200);
      const sent = grab();
      const queued = text($('.save-blocked'));
      state.mode = 'ok';
      /* Three refused attempts, but they must collapse to ONE owed write holding the last value,
         which is what the banner's count is asserting. */
      const countMatch = /(\d+)\s+set/.exec(queued || '');
      return {
        pass: sent.length === 3 && countMatch?.[1] === '1',
        detail: { attempts: sent.length, values: sent.map((c) => c.body.weight), bannerSays: queued },
      };
    },

    async markingDoneStartsTheRestTimer() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const ex = $('.ex');
      const name = text($('.ex-name', ex));
      const btn = $('.done-toggle', ex);
      const wasOn = btn.classList.contains('on');
      if (wasOn) { btn.click(); await sleep(200); }
      const grab = since();
      btn.click();
      await sleep(300);
      const calls = grab();
      const bar = $('.timer-bar');
      const label = text($('.timer-label', bar));
      return {
        pass: calls.length === 1 && calls[0].body.done === true
          && !bar.classList.contains('off') && (label || '').startsWith(name),
        detail: {
          posted: calls[0]?.body, timerVisible: !bar.classList.contains('off'),
          timerLabel: label, exerciseOnCard: name, toggleOn: btn.classList.contains('on'),
        },
      };
    },

    async skipDismissesTheTimer() {
      const bar = $('.timer-bar');
      const before = !bar.classList.contains('off');
      $('button', bar).click();
      await sleep(200);
      return { pass: before && bar.classList.contains('off'), detail: { visibleBefore: before, visibleAfter: !bar.classList.contains('off') } };
    },

    /* ---- the ghost: a suggestion in an empty box, committed by the tick (restored 2026-10-04) ----
     *
     * His decision of 2026-06-01, lost in the 2026-08-10 port: an untouched set shows the suggestion
     * in muted italic and a tick saves it. Without it a tick on an untouched set saved `done` with no
     * weight and no reps, which progression cannot read. These three drive the tick and read the
     * POST body, because the failure is in what reaches the server, not in what the box looks like.
     *
     * Each takes a card nobody has touched yet, searched from the BOTTOM of the day, because the
     * tests above all work on the first cards. Each puts the rest timer away when it is done. */
    async ghostTickCommitsTheSuggestion() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await toSessionA();
      const c = untouchedGhostCard();
      if (!c) return { pass: false, detail: 'no untouched weighted card with a ghost on set 1 (no suggestion came back from the plan read?)' };
      const name = text($('.ex-name', c));
      const row = $('.set-row', c);
      const [w, r] = $$('input', row);
      const gw = w.dataset.ghost;
      const gr = r.dataset.ghost;
      /* Set 1's ghost IS the suggestion printed on the card, "60 kg × 8" (lb before 2026-11-18). */
      const m = /^([\d.]+) (?:kg|lb) × (\d+)/.exec(text($('.ex-suggest', c)) || '');
      const looksLikeASuggestion =
        getComputedStyle(w, '::placeholder').fontStyle === 'italic' && w.value === '' && w.placeholder.startsWith(gw);
      const hints = $$('.set-hint').length;
      const grab = since();
      $('.done-toggle', row).click();
      await sleep(300);
      const sent = grab().filter((x) => x.url.includes('/gym/api/set'));
      const body = sent[sent.length - 1]?.body;
      const after = $$('input', $('.set-row', cardBySlot(c.dataset.slot)));
      await dismissTimer();
      return {
        pass: !!m && gw === m[1] && gr === m[2] && looksLikeASuggestion && hints === 1
          && sent.length === 1 && body?.done === true && body?.setIdx === 1
          && body?.weight === Number(gw) && body?.reps === Number(gr)
          && after[0]?.value === gw && !after[0]?.classList.contains('ghost'),
        detail: {
          exercise: name, suggestionOnCard: m ? `${m[1]} x ${m[2]}` : null, ghost: { weight: gw, reps: gr },
          ghostIsItalic: looksLikeASuggestion, hintsOnPage: hints, posts: sent.length, body,
          boxAfterTick: after[0]?.value ?? null,
        },
      };
    },

    async typedWeightOverridesOnlyTheWeight() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await toSessionA();
      const c = untouchedGhostCard();
      if (!c) return { pass: false, detail: 'no second untouched weighted card with a ghost' };
      const slot = c.dataset.slot;
      const row = () => $('.set-row', cardBySlot(slot));
      const [w, r] = $$('input', row());
      const gr = r.dataset.ghost;
      const typed = Number(w.dataset.ghost) + 5;
      type(w, String(typed)); blur(w);
      await sleep(200);
      const repsStillGhost = $$('input', row())[1].classList.contains('ghost');
      const grab = since();
      $('.done-toggle', row()).click();
      await sleep(300);
      const sent = grab().filter((x) => x.url.includes('/gym/api/set'));
      const body = sent[sent.length - 1]?.body;
      await dismissTimer();
      return {
        pass: repsStillGhost && sent.length === 1 && body?.done === true
          && body?.weight === typed && body?.reps === Number(gr),
        detail: { exercise: text($('.ex-name', c)), typedWeight: typed, repsGhost: gr, repsStillGhost, posts: sent.length, body },
      };
    },

    /* Set 2's ghost is what set 1 was SAVED with: one value he typed (reps) and one he accepted
       (weight), so both halves of carry-forward are on the line. */
    async setTwoGhostIsSetOnesCommit() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await toSessionA();
      const c = untouchedGhostCard();
      if (!c) return { pass: false, detail: 'no third untouched weighted card with a ghost' };
      const slot = c.dataset.slot;
      const rows = () => $$('.set-row', cardBySlot(slot));
      const [w0, r0] = $$('input', rows()[0]);
      const acceptedW = w0.dataset.ghost;
      const typedR = Number(r0.dataset.ghost) + 2;
      type(r0, String(typedR)); blur(r0);
      await sleep(200);
      $('.done-toggle', rows()[0]).click();
      await sleep(300);
      const [w1, r1] = $$('input', rows()[1]);
      const ghost2 = { weight: w1.dataset.ghost ?? null, reps: r1.dataset.ghost ?? null };
      const grab = since();
      $('.done-toggle', rows()[1]).click();
      await sleep(300);
      const sent = grab().filter((x) => x.url.includes('/gym/api/set'));
      const body = sent[sent.length - 1]?.body;
      await dismissTimer();
      return {
        pass: ghost2.weight === acceptedW && ghost2.reps === String(typedR)
          && sent.length === 1 && body?.setIdx === 2 && body?.done === true
          && body?.weight === Number(acceptedW) && body?.reps === typedR,
        detail: { exercise: text($('.ex-name', c)), set1Saved: { weight: acceptedW, reps: typedR }, set2Ghost: ghost2, set2Body: body },
      };
    },

    /* ---- swapping ---- */

    /* THE ALTERNATIVES ARE VISIBLE CHIPS since 2026-09-06, not a picker behind a tap. The three cases
       below drive `.alt-chip` directly; there is no toggle to open. Renamed from altPickerOpens. */
    async altChipsAreVisible() {
      const ex = $$('.ex').find((e) => $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e));
      if (!ex) return { pass: false, detail: 'no exercise offers alternatives' };
      const opts = $$('.alt-chip:not(.alt-back):not(.alt-other)', ex).map(text);
      return { pass: opts.length > 0, detail: { on: text($('.ex-name', ex)), alternatives: opts } };
    },

    async swapChangesTheCard() {
      const ex = $$('.ex').find((e) => $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e));
      if (!ex) return { pass: false, detail: 'no swappable exercise' };
      const slot = ex.dataset.slot;
      const before = text($('.ex-name', ex));
      const beforeEff = ex.dataset.eff;
      const beforeMeta = text($('.ex-meta', ex));
      const wanted = text($('.alt-chip:not(.alt-back):not(.alt-other)', ex));
      $('.alt-chip:not(.alt-back):not(.alt-other)', ex).click();
      await waitFor(() => {
        const c = $$('.ex').find((e) => e.dataset.slot === slot);
        return c && c.dataset.eff !== beforeEff ? c : null;
      });
      const card2 = $$('.ex').find((e) => e.dataset.slot === slot);
      /* Addressed by SLOT and asserted on the effective id, not on what the note says about the
         previous name. Swapping a card that is already swapped is a legitimate move and the note
         keeps naming the ORIGINAL slot, correctly: an earlier version of this test read that as a
         failure and it was the test that was wrong, twice, on live. */
      return {
        pass: !!card2 && card2.dataset.eff !== beforeEff && text($('.ex-name', card2)) === wanted && !!$('.swapped-note', card2),
        detail: {
          slot, from: before, to: wanted, effBefore: beforeEff, effAfter: card2?.dataset.eff,
          metaBefore: beforeMeta, metaAfter: card2 ? text($('.ex-meta', card2)) : null,
          note: card2 ? text($('.swapped-note', card2)) : null,
        },
      };
    },

    /* The one he reported. A swapped exercise must record what he ACTUALLY did, not the slot it
       replaced: the id and the name in one row have to agree, or every history view lies. */
    async swappedSetRecordsTheRightExercise() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const swapped = $$('.ex').find((e) => $('.swapped-note', e));
      if (!swapped) return { pass: false, detail: 'nothing is swapped, run swapChangesTheCard first' };
      const shown = text($('.ex-name', swapped));
      const row = $('.set-row', swapped);
      if (!row) return { pass: false, detail: 'swapped exercise has no set rows' };
      const [, reps] = $$('input', row);
      const grab = since();
      type(reps, '9'); blur(reps);
      await sleep(200);
      const body = grab()[0]?.body;
      return {
        pass: !!body && body.exerciseName === shown && body.swappedFrom != null && body.exerciseId !== body.swappedFrom,
        detail: { nameOnScreen: shown, posted: body },
      };
    },

    async swappedExerciseGetsItsOwnSuggestion() {
      const swapped = $$('.ex').find((e) => $('.swapped-note', e));
      if (!swapped) return { pass: false, detail: 'nothing is swapped' };
      /* Waited for, not slept through. The suggestion arrives from a round trip to /gym/api/plan,
         and a fixed 600ms passed against a local build and failed against the deployed one, which
         is a test reporting an app defect that is really a slow network. */
      const sugg = await waitFor(() => $('.ex-suggest', swapped), 6000);
      return {
        pass: !!sugg,
        detail: { exercise: text($('.ex-name', swapped)), suggestion: text(sugg), note: sugg ? null : 'no suggestion after 6s' },
      };
    },

    async revertRestoresTheOriginal() {
      const swapped = $$('.ex').find((e) => $('.swapped-note', e));
      if (!swapped) return { pass: false, detail: 'nothing is swapped' };
      const original = (text($('.swapped-note', swapped)) || '').replace(/^Swapped from /, '').replace(/ ·.*$/, '');
      $('.swap-revert', swapped).click();
      await sleep(300);
      return { pass: cardNames().includes(original), detail: { original, namesNow: cardNames() } };
    },

    /* Needs a reload, so it is two halves. Call `:before`, then reload the page, re-eval this file,
       then call `:after` with the value `:before` returned. */
    /* The other half of persistence, and the half localStorage cannot cover: a set logged under an
       alternative carries `swapped_from`, so opening the same session anywhere has to bring the
       swap back with it. Driven from a fixture, because proving it against the real store would
       mean writing to his training log. */
    async logDerivedSwapHydrates() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const ex = $$('.ex').find((e) => $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e) && $('.set-row', e));
      if (!ex) return { pass: false, detail: 'no swappable exercise that logs sets' };
      const slot = ex.dataset.slot;
      const opt = $('.alt-chip:not(.alt-back):not(.alt-other)', ex);
      if (!opt) return { pass: false, detail: { step: 'find an alternative chip', slot } };
      opt.click();
      const revert = await waitFor(() => {
        const c = $$('.ex').find((e) => e.dataset.slot === slot);
        return c && $('.swap-revert', c);
      });
      const swappedCard = $$('.ex').find((e) => e.dataset.slot === slot);
      if (!revert) return { pass: false, detail: { step: 'swap did not take', slot, effNow: swappedCard?.dataset.eff } };
      const altId = swappedCard.dataset.eff;
      const altName = text($('.ex-name', swappedCard));
      // Put it back, and clear this device's memory of it, so only the log can bring it back.
      revert.click();
      await sleep(350);
      /* Every swap key, not one built from the UTC date: the page keys swaps by its Calgary session
         date, which differs from the UTC one every evening. */
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k.startsWith('gym:swaps:')) localStorage.removeItem(k);
        }
      } catch {}
      const namesWhenReverted = cardNames();

      state.sessionRows = [
        { exercise_id: altId, set_idx: 1, weight: 100, reps: 5, done: true, swapped_from: slot },
      ];
      // Leaving and returning re-runs the hydrate, which is what a fresh page load would do.
      const tabs = $$('.tab');
      const here = tabs.find((t) => t.classList.contains('on'));
      const away = tabs.find((t) => !t.classList.contains('on'));
      if (!here || !away) return { pass: false, detail: { step: 'need two day tabs to force a re-hydrate', tabs: tabs.length } };
      away.click();
      await waitFor(() => !$$('.ex').some((e) => e.dataset.slot === slot));
      here.click();
      const back = await waitFor(() => {
        const c = $$('.ex').find((e) => e.dataset.slot === slot);
        return c && c.dataset.eff === altId ? c : null;
      }) || $$('.ex').find((e) => e.dataset.slot === slot);
      state.sessionRows = null;
      const reps = back ? $$('input', $('.set-row', back))[1]?.value : null;
      return {
        pass: back?.dataset.eff === altId && reps === '5',
        detail: {
          slot, altId, altName,
          namesWhenReverted: namesWhenReverted.slice(0, 4),
          showingAfterRehydrate: back ? text($('.ex-name', back)) : null,
          effAfterRehydrate: back?.dataset.eff,
          repsRestored: reps,
        },
      };
    },

    /* 2026-12-04 audit: two sets of the slot, then a chip, and the card showed the alt's empty boxes
       while the sets sat under an id no card drew. The card must name them, and the way back is a
       chip in the same row that brings the slot and its sets back. Fixture rows, writes stubbed. */
    async aSwapAfterLoggingKeepsTheSetsOnScreen() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const ex = $$('.ex').find((e) => !$('.swapped-note', e) && $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e) && $('.set-row', e));
      if (!ex) return { pass: false, detail: 'no unswapped card with alternatives and set rows' };
      const slot = ex.dataset.slot;
      const slotName = text($('.ex-name', ex));
      state.sessionRows = [
        { exercise_id: slot, exercise_name: slotName, set_idx: 1, weight: 100, reps: 5, done: true, swapped_from: null, off_plan: false, fill_for: null },
      ];
      const tabs = $$('.tab');
      const here = tabs.find((t) => t.classList.contains('on'));
      const away = tabs.find((t) => !t.classList.contains('on'));
      if (!here || !away) { state.sessionRows = null; return { pass: false, detail: 'need two tabs' }; }
      away.click();
      await waitFor(() => !$$('.ex').some((e) => e.dataset.slot === slot));
      here.click();
      const loaded = await waitFor(() => {
        const c = $$('.ex').find((e) => e.dataset.slot === slot);
        return c && $$('input', $('.set-row', c))[1]?.value === '5' ? c : null;
      });
      if (!loaded) { state.sessionRows = null; return { pass: false, detail: { step: 'fixture set did not load', slot } }; }
      /* Re-found after a beat: the 5 can already be on screen from an earlier case's sets before
         the hydrate lands, and the hydrate re-renders the card, so a node held from before is stale. */
      await sleep(400);
      const chip = $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', $$('.ex').find((e) => e.dataset.slot === slot));
      const chipName = chip ? text(chip) : null;
      chip?.click();
      const swapped = await waitFor(() => {
        const c = $$('.ex').find((e) => e.dataset.slot === slot);
        return c && c.dataset.eff !== slot ? c : null;
      });
      const line = swapped ? text($('.logged-as', swapped)) : null;
      const backChip = swapped ? $('.alt-back', swapped) : null;
      const backLabel = backChip ? text(backChip) : null;
      if (backChip) backChip.click();
      const restored = await waitFor(() => {
        const c = $$('.ex').find((e) => e.dataset.slot === slot);
        return c && c.dataset.eff === slot ? c : null;
      });
      const repsBack = restored ? $$('input', $('.set-row', restored))[1]?.value : null;
      state.sessionRows = null;
      return {
        pass: !!swapped && !!line && line.includes(slotName) && /100×5/.test(line)
          && backLabel === `Back to ${slotName}` && repsBack === '5' && !$('.logged-as', restored),
        detail: { slot, slotName, chipName, effNow: $$('.ex').find((e) => e.dataset.slot === slot)?.dataset.eff, stored: Object.keys(localStorage).filter((k) => k.startsWith('gym:swaps:')).map((k) => localStorage.getItem(k)), slotsWithThisId: $$('.ex').filter((e) => e.dataset.slot === slot).length, line, backLabel, repsBack },
      };
    },

    /* Back to X, then sets typed into X: a reload rebuilt the swap from the alt's rows and put the
       alt back on the card. The slot's own performed sets now keep the card on the slot. */
    async backToTheSlotSurvivesARehydrate() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const ex = $$('.ex').find((e) => !$('.swapped-note', e) && $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e) && $('.set-row', e));
      if (!ex) return { pass: false, detail: 'no unswapped card with alternatives' };
      const slot = ex.dataset.slot;
      const chip = $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', ex);
      chip.click();
      const swapped = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && c.dataset.eff !== slot ? c : null; });
      if (!swapped) return { pass: false, detail: { step: 'swap did not take', slot } };
      const altId = swapped.dataset.eff;
      $('.alt-back', swapped).click();
      await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && c.dataset.eff === slot ? c : null; });
      state.sessionRows = [
        { exercise_id: altId, exercise_name: 'Probe Alt', set_idx: 1, weight: 30, reps: 8, done: true, swapped_from: slot, off_plan: false, fill_for: null },
        { exercise_id: slot, exercise_name: 'Probe Slot', set_idx: 1, weight: 40, reps: 6, done: true, swapped_from: null, off_plan: false, fill_for: null },
      ];
      const tabs = $$('.tab');
      const here = tabs.find((t) => t.classList.contains('on'));
      const away = tabs.find((t) => !t.classList.contains('on'));
      away.click();
      await waitFor(() => !$$('.ex').some((e) => e.dataset.slot === slot));
      here.click();
      const card = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && $('.logged-as', c) ? c : null; });
      state.sessionRows = null;
      const eff = card?.dataset.eff;
      const line = card ? text($('.logged-as', card)) : null;
      return { pass: eff === slot && /30×8/.test(line || ''), detail: { slot, altId, eff, line } };
    },

    /* A card row under a lift no slot on this tab names (week rebuilt under a logged session) was on
       no card and in no list. It must show under the quick log. */
    async aSetUnderAnUnknownLiftIsStillListed() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.sessionRows = [
        { exercise_id: 'probe-retired-lift', exercise_name: 'Probe Retired Lift', set_idx: 1, weight: 42, reps: 7, done: true, swapped_from: 'not-a-slot', off_plan: false, fill_for: null },
      ];
      const tabs = $$('.tab');
      const here = tabs.find((t) => t.classList.contains('on'));
      const away = tabs.find((t) => !t.classList.contains('on'));
      if (!here || !away) { state.sessionRows = null; return { pass: false, detail: 'need two tabs' }; }
      away.click();
      await sleep(400);
      here.click();
      const line = await waitFor(() => { const l = $('.unshown'); return l && /Probe Retired Lift 42×7/.test(text(l)) ? l : null; });
      state.sessionRows = null;
      return { pass: !!line, detail: { line: line ? text(line) : null, any: $('.unshown') ? text($('.unshown')) : null } };
    },

    /* Skip (2026-12-04): the card folds to one line, leaves the Finish count, and undo brings it back.
       Offered only on a card with nothing logged. */
    async aSkippedCardFoldsAndLeavesTheCount() {
      const total = () => { const m = /\((\d+)\/(\d+)\)/.exec(text($$('button.primary').find((b) => /finish workout/i.test(text(b)))) || ''); return m ? +m[2] : null; };
      const ex = $$('.ex[data-slot]').find((e) => $('.ex-skip', e));
      if (!ex) return { pass: false, detail: 'no card offers skip' };
      const slot = ex.dataset.slot;
      const sets = $$('.set-row', ex).length;
      const before = total();
      $('.ex-skip', ex).click();
      const folded = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && c.classList.contains('ex-skipped') ? c : null; });
      const after = total();
      const line = folded ? text(folded) : null;
      if (folded) $('.ex-unskip', folded).click();
      const back = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && !c.classList.contains('ex-skipped') && $('.set-row', c) ? c : null; });
      const restored = total();
      return {
        pass: !!folded && /^Skipped: /.test(line || '') && before != null && after === before - sets && !!back && restored === before,
        detail: { slot, sets, before, after, restored, line },
      };
    },

    /* A "Skipped it" note folds the card, 2026-12-05: on 12-04 he wrote the station was missing and
       ticked the sets anyway. The note is sent (stubbed) and the card folds; undo puts it back. */
    async aSkippedItNoteFoldsTheCard() {
      const prevMode = state.mode;
      const runs = [];
      /* Twice: the server answering, and offline (the note only queues). The skip is on this device,
         so it must fold either way. */
      for (const mode of ['ok', 'offline']) {
        await drain();
        state.mode = mode;
        const ex = $$('.ex[data-slot]').find((x) => $('.ex-skip', x) && $('.exnote-toggle', x));
        if (!ex) { runs.push({ mode, err: 'no card with skip and a note toggle' }); continue; }
        const slot = ex.dataset.slot;
        const card = () => $$('.ex').find((x) => x.dataset.slot === slot);
        $('.exnote-toggle', ex).click();
        await sleep(150);
        const kind = $$('.exnote-kind', card()).find((b) => /skipped it/i.test(text(b)));
        kind?.click();
        await sleep(50);
        type($('.exnote-box', card()), 'No station for this one today');
        await sleep(50);
        const mark = since();
        $$('.exnote-actions button', card()).find((b) => /send/i.test(text(b)))?.click();
        const folded = await waitFor(() => (card()?.classList.contains('ex-skipped') ? card() : null), 3000);
        const notes = mark().filter((c) => c.url.includes('/gym/api/note'));
        if (folded) $('.ex-unskip', folded).click();
        const back = await waitFor(() => (card() && !card().classList.contains('ex-skipped') ? card() : null), 3000);
        /* Offline leaves the note open with its text (queued); close it so the next case starts clean. */
        const open = $('.exnote-cancel', card());
        if (open) open.click();
        state.mode = 'ok';
        await drain();
        runs.push({ mode, slot, kind: !!kind, noteKind: notes[0]?.body?.kind ?? null, folded: !!folded, back: !!back });
      }
      state.mode = prevMode;
      return {
        pass: runs.length === 2 && runs.every((r) => !r.err && r.kind && r.noteKind === 'skipped' && r.folded && r.back),
        detail: runs,
      };
    },

    /* Sets under the slot, then a chip: the card shows the alt with no sets of its own, and offered
       Skip, which folded the slot's sets away (2026-12-04 adversary). No skip on such a card. */
    async noSkipOnACardWithSetsUnderAnotherLift() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const ex = $$('.ex').find((e) => !$('.swapped-note', e) && !e.classList.contains('ex-skipped') && $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e) && $('.set-row', e));
      if (!ex) return { pass: false, detail: 'no unswapped card with alternatives' };
      const slot = ex.dataset.slot;
      state.sessionRows = [
        { exercise_id: slot, exercise_name: 'S', set_idx: 1, weight: 40, reps: 6, done: true, swapped_from: null, off_plan: false, fill_for: null, logged_at: '2026-12-04T15:00:00Z' },
      ];
      const g1 = since();
      const tabs = $$('.tab');
      const here = tabs.find((t) => t.classList.contains('on'));
      const away = tabs.find((t) => !t.classList.contains('on') && !/free|home|stations/i.test(text(t)));
      away.click();
      await waitFor(() => g1().some((c) => c.url.includes('/gym/api/session')));
      await sleep(300);
      const g2 = since();
      here.click();
      await waitFor(() => g2().some((c) => c.url.includes('/gym/api/session')));
      await sleep(500);
      state.sessionRows = null;
      const card = $$('.ex').find((e) => e.dataset.slot === slot);
      $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', card)?.click();
      const sw = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && c.dataset.eff !== slot ? c : null; });
      const offersSkip = sw ? !!$('.ex-skip', sw) : null;
      if (sw && $('.alt-back', sw)) $('.alt-back', sw).click();
      return { pass: !!sw && offersSkip === false, detail: { slot, swapped: !!sw, offersSkip } };
    },

    async quickLogButtonNamesTheDay() {
      const btn = $$('.extra-box button').find((b) => /log it/i.test(text(b)));
      const on = $$('.tab').find((t) => t.classList.contains('on'));
      return { pass: !!btn && !!on && text(btn) === `Log it to ${text(on)}`, detail: { button: btn ? text(btn) : null, tab: on ? text(on) : null } };
    },

    /* A second device reads the swap from the log: the lift done most recently in a slot is on its
       card (2026-12-04). Slot then alt (alt newer) shows the alt; alt then slot shows the slot. */
    async theNewestLiftInASlotIsOnItsCard() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const ex = $$('.ex').find((e) => !$('.swapped-note', e) && !e.classList.contains('ex-skipped') && $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e) && $('.set-row', e));
      if (!ex) return { pass: false, detail: 'no unswapped card with alternatives' };
      const slot = ex.dataset.slot;
      const chip = $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', ex);
      chip.click();
      const sw = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && c.dataset.eff !== slot ? c : null; });
      if (!sw) return { pass: false, detail: 'swap did not take' };
      const altId = sw.dataset.eff;
      $('.alt-back', sw).click();
      await waitFor(() => $$('.ex').find((e) => e.dataset.slot === slot && e.dataset.eff === slot));
      try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('gym:swaps:')) localStorage.removeItem(k); } } catch {}
      const rehydrateWith = async (rows) => {
        state.sessionRows = rows;
        const tabs = $$('.tab');
        const here = tabs.find((t) => t.classList.contains('on'));
        const away = tabs.find((t) => !t.classList.contains('on') && !/free|home|stations/i.test(text(t)));
        /* Wait on the session READ itself: this lift is on more than one day, so its card being
           gone or back says nothing about whether the hydrate has run. */
        const g1 = since();
        away.click();
        await waitFor(() => g1().some((c) => c.url.includes('/gym/api/session')));
        await sleep(300);
        const g2 = since();
        here.click();
        await waitFor(() => g2().some((c) => c.url.includes('/gym/api/session')));
        await sleep(500);
        state.sessionRows = null;
        return $$('.ex').find((e) => e.dataset.slot === slot)?.dataset.eff;
      };
      const altNewer = await rehydrateWith([
        { exercise_id: slot, exercise_name: 'S', set_idx: 1, weight: 40, reps: 6, done: true, swapped_from: null, off_plan: false, fill_for: null, logged_at: new Date(Date.now() + 60000).toISOString() },
        { exercise_id: altId, exercise_name: 'A', set_idx: 1, weight: 30, reps: 8, done: true, swapped_from: slot, off_plan: false, fill_for: null, logged_at: new Date(Date.now() + 120000).toISOString() },
      ]);
      /* A fresh device has no swap in memory; put this one back to that state before the second read. */
      const swapped2 = $$('.ex').find((e) => e.dataset.slot === slot);
      if (swapped2 && $('.alt-back', swapped2)) { $('.alt-back', swapped2).click(); await sleep(300); }
      try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('gym:swaps:')) localStorage.removeItem(k); } } catch {}
      const slotNewer = await rehydrateWith([
        { exercise_id: altId, exercise_name: 'A', set_idx: 1, weight: 30, reps: 8, done: true, swapped_from: slot, off_plan: false, fill_for: null, logged_at: new Date(Date.now() + 60000).toISOString() },
        { exercise_id: slot, exercise_name: 'S', set_idx: 1, weight: 40, reps: 6, done: true, swapped_from: null, off_plan: false, fill_for: null, logged_at: new Date(Date.now() + 120000).toISOString() },
      ]);
      return { pass: altNewer === altId && slotNewer === slot, detail: { slot, altId, altNewer, slotNewer } };
    },

    /* "OTHER LIFT" FINDS A LIFT NO CHIP OFFERS AND THE CARD LOGS IT, since 2026-12-08. On 12-07 he did
       six lifts no chip had and wrote each in a note. Search, pick, type a set: the write carries the
       picked lift's id and the slot it replaced. Then back to the slot, so later tests see the day. */
    async otherLiftSearchSwapsTheCardAndLogs() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'ok';
      const card = $$('.ex').find((e) => !$('.swapped-note', e) && !e.classList.contains('ex-skipped') && $('.alt-other', e) && $('.set-row', e));
      if (!card) return { pass: false, detail: 'no card with Other lift and set rows' };
      const slot = card.dataset.slot;
      $('.alt-other', card).click();
      const box = await waitFor(() => $('.other-search', card));
      if (!box) return { pass: false, detail: 'search box did not open' };
      /* Several words: a lift already on a card or logged as an extra by an earlier test is rightly not
         offered (one lift, one card), so any single word could come back empty for a good reason. */
      let opt = null;
      for (const q of ['sumo', 'hammer curl', 'smith hip', 'lat pull']) {
        type(box, q);
        opt = await waitFor(() => $$('.other-opt', card).find((b) => !b.classList.contains('other-typed')));
        if (opt) break;
      }
      if (!opt) return { pass: false, detail: { slot, note: 'no option listed for any query', listed: $$('.other-opt', card).map(text) } };
      const want = text(opt);
      opt.click();
      const now = await waitFor(() => { const c = $$('.ex').find((e) => e.dataset.slot === slot); return c && text($('.ex-name', c)) === want ? c : null; });
      if (!now) return { pass: false, detail: { slot, want, note: 'card did not become the picked lift' } };
      const eff = now.dataset.eff;
      const w = $('.set-row input', now);
      const grab = since();
      type(w, '40'); blur(w); await sleep(400);
      const r = $('.set-row input:nth-of-type(2)', now);
      if (r) { type(r, '8'); blur(r); await sleep(400); }
      const writes = grab().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
      const right = writes.some((b) => b?.exerciseId === eff && b?.swappedFrom === slot);
      $('.alt-back', now)?.click();
      await sleep(200);
      return { pass: eff !== slot && right, detail: { slot, picked: want, eff, writes } };
    },

    async 'swapSurvivesReload:before'() {
      const ex = $$('.ex').find((e) => $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e));
      if (!ex) return { pass: false, detail: 'no swappable exercise' };
      const wanted = text($('.alt-chip:not(.alt-back):not(.alt-other)', ex));
      const from = text($('.ex-name', ex));
      $('.alt-chip:not(.alt-back):not(.alt-other)', ex).click();
      await waitFor(() => $$('.ex').some((e) => text($('.ex-name', e)) === wanted));
      sessionStorage.setItem('__probeSwap', JSON.stringify({ from, to: wanted }));
      return { pass: cardNames().includes(wanted), detail: { from, to: wanted, namesNow: cardNames(), next: 'reload, re-eval, run swapSurvivesReload:after' } };
    },

    async 'swapSurvivesReload:after'() {
      const raw = sessionStorage.getItem('__probeSwap');
      if (!raw) return { pass: false, detail: 'no :before was recorded in this tab' };
      const { from, to } = JSON.parse(raw);
      await sleep(800);
      const names = cardNames();
      return {
        pass: names.includes(to) && !names.includes(from),
        detail: { swappedTo: to, replacing: from, namesAfterReload: names, showing: names.includes(to) ? to : from },
      };
    },

    /* THE RETRY QUEUE SURVIVES A RELOAD (LD2), in two halves like swapSurvivesReload.
     *
     * :before writes a set with the server offline, so it is queued and mirrored to localStorage.
     * The driver then reloads. The page replays the queue ON MOUNT, before anything evaluated after
     * load could patch fetch, so this refuses to run unless this file was installed at document start
     * (scripts/run-probe-gym.mjs does it with Page.addScriptToEvaluateOnNewDocument): otherwise the
     * replay would reach the real store. :after asserts the replay posted the same set, and clears
     * the queue keys whatever happened. */
    async 'queueSurvivesReload:before'() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      if (!state.startedAtDocumentStart) {
        return { pass: false, detail: 'REFUSED: this file was not installed at document start, so the replay after the reload would go to the real store. Run it through scripts/run-probe-gym.mjs.' };
      }
      await drain();
      clearQueueKeys();
      const c = weightedCard();
      if (!c) return { pass: false, detail: 'no weighted card' };
      const [w] = firstInputs(c);
      state.mode = 'offline';
      type(w, '77'); blur(w);
      await sleep(300);
      let stored = null;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && OURS.test(k)) stored = { key: k, value: localStorage.getItem(k) };
        }
      } catch {}
      const ok = !!stored && /"weight":77/.test(stored.value || '');
      const setOf = (date, reps) => ({ key: `set:${date}:probe-press:0`, url: '/gym/api/set', n: 1, body: { date, day: 'up2', dayTitle: 'Upper 2',
        exerciseId: 'probe-press', exerciseName: 'Probe Press', setIdx: 1, weight: 70, reps, done: reps != null, fillFor: null, loggedAt: '2031-01-03T12:00:00.000Z' } });
      localStorage.setItem('gym:out:set:2031-01-03:probe-press:0', JSON.stringify(setOf('2031-01-03', 5)));
      localStorage.setItem('gym:queue:2031-01-02', JSON.stringify([setOf('2031-01-02', null)]));
      sessionStorage.setItem('__probeRefuse', JSON.stringify({ date: '2031-01-03', held: { weight: 60, reps: 8 } }));
      sessionStorage.setItem('__probeQueue', JSON.stringify({ eff: c.dataset.eff, weight: 77 }));
      return {
        pass: ok,
        detail: { storedKey: stored?.key ?? null, holdsTheSet: ok, next: 'reload, re-eval, run queueSurvivesReload:after' },
      };
    },

    async 'queueSurvivesReload:after'() {
      const raw = sessionStorage.getItem('__probeQueue');
      if (!raw) { clearQueueKeys(); sessionStorage.removeItem('__probeRefuse'); return { pass: false, detail: 'no :before was recorded in this tab' }; }
      const { eff, weight } = JSON.parse(raw);
      const replayed = await waitFor(() => state.calls.find((c) => c.url.includes('/gym/api/set')
        && c.body?.exerciseId === eff && c.body?.weight === weight), 6000);
      await sleep(400);
      /* REFUSED UNDER ANOTHER DATE, his numbers have no box to go back to: they go to that day's notes, and the
         notice about them is still there after the next set landed (adversary, 2026-12-21: it was in no box, no
         storage and no row, and nothing said so). */
      const noted = state.calls.find((c) => c.url.includes('/gym/api/note') && c.body?.date === '2031-01-03');
      const said = text($('.save-blocked')) ?? '';
      const otherDay = !!noted && /Probe Press/.test(noted.body.body) && /70 kg x 5/.test(noted.body.body) && /in your notes/i.test(said);
      /* A LIST FROM THE VERSION BEFORE may hold an old half of a set that landed since: only onto an empty row. */
      const old = state.calls.find((c) => c.url.includes('/gym/api/set') && c.body?.date === '2031-01-02');
      const careful = old?.body?.ifEmpty === true;
      sessionStorage.removeItem('__probeRefuse');
      let left = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) if (OURS.test(localStorage.key(i) || '')) left++;
      } catch {}
      clearQueueKeys();
      sessionStorage.removeItem('__probeQueue');
      return {
        pass: !!replayed && replayed.status === 200 && left === 0 && otherDay && careful,
        detail: { replayedOnMount: !!replayed, status: replayed?.status ?? null, queueKeysLeftAfterReplay: left, otherDay, note: noted?.body?.body ?? null, said, careful },
      };
    },

    /* ---- filling an empty rest, 2026-09-05 ------------------------------------------------------
     *
     * The control answering the most-repeated complaint in the note log: six notes over twelve days
     * asking why a main lift sits alone on a two or three minute rest, ending in #54, "Why no
     * superset again?", written after he had supersetted three blocks himself that evening.
     *
     * FOUR CASES, AND TWO OF THEM WATCH IT REFUSE. A gate seen only permitting has not been seen to
     * work. The two that matter most are `fillOnlyWhereThereIsARest` (a paired block and a short
     * accessory must offer nothing) and `fillSetCarriesTheLeadLift` (the write must name the lift
     * whose rest it was done in, or the row is indistinguishable from an off-plan set and the whole
     * point of the column is lost). */

    async fillOffersOnlyLegalPartners() {
      const t = $('.fill-toggle');
      /* NO FILLABLE BLOCK IS THE DESIGNED STATE since 2026-09-06: every lifting block is a pair, and
         the one solo block of each session, the jump primer, is never filled (fill.ts skips role
         primer since 2026-09-27; before that this comment said "every block is a pair" while the
         control was showing on both primers). No control is a pass, not a missing feature. The cases
         below still exercise it whenever a solo lifting block exists. */
      if (!t) return { pass: true, detail: 'every block is paired, nothing to fill; control correctly absent' };
      t.click();
      const list = await waitFor(() => $('.fill-list'));
      if (!list) return { pass: false, detail: 'the chooser did not open' };
      const names = $$('.fill-opt-name', list).map(text);
      /* The list is computed on the server against validate.mjs's own station and adjacency rules,
         so this cannot check legality from here. What it CAN check is that the list is real: an
         empty one renders no control at all, so a control with nothing under it is a bug. */
      return {
        pass: names.length > 0,
        detail: { offered: names.length, first: names.slice(0, 5) },
      };
    },

    async fillOnlyWhereThereIsARest() {
      /* THE REFUSING HALF. Every block that already has two exercises is a rest with somebody in
         it, and must not offer to fill it again; the same goes for a 45-second accessory. The test
         is structural: a `.fill` may not appear inside a block whose exercise count is 2. */
      const groups = $$('.exgroup');
      if (!groups.length) return { pass: false, detail: 'no blocks rendered' };
      const wrong = [];
      const onPrimer = [];
      for (const g of groups) {
        const n = $$('.ex[data-slot]', g).length;
        if (n >= 2 && $('.fill-toggle', g)) wrong.push(text($('.exgroup-label', g)));
        /* A primer's rest is recovery for the next jump. `data-role` is on every day block. */
        if (g.dataset.role === 'primer' && $('.fill-toggle', g)) onPrimer.push(text($('.exgroup-label', g)));
      }
      return {
        pass: wrong.length === 0 && onPrimer.length === 0,
        detail: wrong.length || onPrimer.length
          ? { offeredOnAPairedBlock: wrong, offeredOnAPrimer: onPrimer }
          : { blocks: groups.length, primers: groups.filter((g) => g.dataset.role === 'primer').length, ok: 'no paired block and no primer offers to be filled' },
      };
    },

    async fillDrawsSetRows() {
      let opt = $('.fill-opt');
      if (!opt) {
        const t = $('.fill-toggle');
        if (!t) return { pass: true, detail: 'every block is paired, nothing to fill; control correctly absent' };
        t.click();
        opt = await waitFor(() => $('.fill-opt'));
      }
      if (!opt) return { pass: false, detail: 'the chooser did not open' };
      const picked = text($('.fill-opt-name', opt));
      opt.click();
      const filled = await waitFor(() => $('.fill.filled'));
      if (!filled) return { pass: false, detail: { picked, problem: 'nothing rendered after picking' } };
      const rows = $$('.set-row', filled).length;
      /* THREE, matching the lead lift, because every block in the week is three sets since his note
         #46 and a partner doing fewer is not sharing the rest, it is a thing done afterwards. */
      return { pass: rows === 3, detail: { picked, rows, shownAs: text($('.fill-name', filled)) } };
    },

    /* ---- WHAT COMES BACK AFTER A RELOAD, which the four cases above never asked. -------------------
     *
     * They all stub every write, so there was never a fill row to read back, and the first shipped
     * version was audited by fixture on 2026-09-05 and found to DROP logged fill sets in two cases:
     * a fill whose lead was on a block that later became paired (the render returned null before it
     * looked at the fill), and a fill whose lead is not on the tab being shown (neither on a card nor
     * in the off-plan list, just gone). Same fixture trick as swapSurvivesReload: answer the session
     * read from `state.sessionRows`, leave the tab and come back to force the hydrate. */

    async fillSurvivesHydrateOnASoloBlock() {
      const solo = $$('.exgroup').find((g) => $$('.ex[data-slot]', g).length === 1 && $('.fill-toggle', g));
      if (!solo) return { pass: true, detail: 'every block is paired, nothing to fill; control correctly absent' };
      const lead = $('.ex[data-slot]', solo).dataset.slot;
      state.sessionRows = [
        { exercise_id: lead, set_idx: 1, weight: 100, reps: 5, done: true, swapped_from: null, off_plan: false, fill_for: null },
        { exercise_id: 'probe-fill-x', exercise_name: 'Probe Fill', set_idx: 1, weight: null, reps: 12, done: true, swapped_from: null, off_plan: true, fill_for: lead },
        { exercise_id: 'probe-fill-x', exercise_name: 'Probe Fill', set_idx: 2, weight: null, reps: 11, done: false, swapped_from: null, off_plan: true, fill_for: lead },
      ];
      const tabs = $$('.tab'); const here = tabs.find((t) => t.classList.contains('on')); const away = tabs.find((t) => !t.classList.contains('on'));
      if (!here || !away) return { pass: false, detail: 'need two tabs' };
      away.click(); await sleep(300); here.click();
      const filled = await waitFor(() => $$('.fill.filled').find((f) => text($('.fill-name', f)) === 'Probe Fill'));
      state.sessionRows = null;
      if (!filled) return { pass: false, detail: { lead, problem: 'fill did not render after re-hydrate' } };
      const reps = $$('.set-row', filled).map((r) => $$('input', r)[1]?.value);
      const onLeadBlock = filled.closest('.exgroup') === solo;
      return { pass: onLeadBlock && reps[0] === '12' && reps[1] === '11', detail: { lead, reps, onLeadBlock } };
    },

    async fillOnABlockThatBecamePairedStillShows() {
      /* The lead is the FIRST exercise of a two-exercise block: the RDL after knee raises joined it.
         A fill logged there before the pairing must still render its sets, not vanish. */
      /* Since the five-session week (2026-11-18) only Lower 1 and Upper 2 hold a pair, so the case
         walks the tabs to one instead of failing on whichever tab an earlier test left open. */
      const pairedHere = () => $$('.exgroup').find((g) => $$('.ex[data-slot]', g).length === 2);
      for (const t of $$('.tab')) {
        if (pairedHere()) break;
        t.click(); await settled();
      }
      const paired = pairedHere();
      if (!paired) return { pass: false, detail: 'no paired block on any tab to test against' };
      const lead = $('.ex[data-slot]', paired).dataset.slot;
      state.sessionRows = [
        { exercise_id: 'probe-fill-y', exercise_name: 'Probe Fill Y', set_idx: 1, weight: 20, reps: 9, done: true, swapped_from: null, off_plan: true, fill_for: lead },
      ];
      const tabs = $$('.tab'); const here = tabs.find((t) => t.classList.contains('on')); const away = tabs.find((t) => !t.classList.contains('on'));
      away.click(); await sleep(300); here.click();
      const filled = await waitFor(() => $$('.fill.filled').find((f) => text($('.fill-name', f)) === 'Probe Fill Y'));
      state.sessionRows = null;
      return {
        pass: !!filled && filled.closest('.exgroup') === paired,
        detail: filled ? { lead, rendered: 'on its block' } : { lead, problem: 'a fill on a now-paired block was dropped from the screen' },
      };
    },

    async fillWhoseLeadIsNotOnThisTabGoesToTheList() {
      state.sessionRows = [
        { exercise_id: 'probe-fill-z', exercise_name: 'Probe Fill Z', set_idx: 1, weight: 30, reps: 8, done: true, swapped_from: null, off_plan: true, fill_for: 'not-a-lead-on-any-day' },
      ];
      const tabs = $$('.tab'); const here = tabs.find((t) => t.classList.contains('on')); const away = tabs.find((t) => !t.classList.contains('on'));
      away.click(); await sleep(300); here.click();
      const inList = await waitFor(() => $$('.extra-item').find((e) => /Probe Fill Z/.test(text(e))));
      state.sessionRows = null;
      /* Not on a card (its lead is nowhere), so the honest place is the off-plan list. Absent from
         both is the defect: two sets he did, invisible. */
      return { pass: !!inList && !$$('.fill.filled').some((f) => /Probe Fill Z/.test(text(f))), detail: { inList: !!inList, text: inList ? text(inList) : null } };
    },

    async fillSetCarriesTheLeadLift() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const filled = $('.fill.filled') || await (async () => {
        const t = $('.fill-toggle');
        if (!t) return null;
        t.click();
        const opt = await waitFor(() => $('.fill-opt'));
        if (opt) opt.click();
        return waitFor(() => $('.fill.filled'));
      })();
      if (!filled) {
        if (!$('.fill-toggle')) return { pass: true, detail: 'every block is paired, nothing to fill; control correctly absent' };
        return { pass: false, detail: 'could not get a filled rest on screen' };
      }
      const before = state.calls.length;
      const [w] = $$('input', $('.set-row', filled));
      if (!w) return { pass: false, detail: 'no weight box in the filled rest' };
      type(w, '35'); blur(w);
      await sleep(400);
      const posted = state.calls.slice(before).filter((c) => c.url.includes('/gym/api/set'));
      if (!posted.length) return { pass: false, detail: 'nothing was written' };
      /* `install` ALREADY PARSED IT. Line 155 does `JSON.parse(init.body)` and stores the object, so
         parsing again turns it into the string "[object Object]" and throws. Cost one run. */
      const body = posted[posted.length - 1].body;
      /* `fillFor` NAMES THE LEAD, and it is what separates this row from an off-plan set. Without it
         the set rehydrates into the loose list at the bottom of the page instead of onto the card,
         which is the exact failure the column was added to prevent. */
      return {
        pass: typeof body.fillFor === 'string' && body.fillFor.length > 0 && body.setIdx === 1,
        detail: { fillFor: body.fillFor ?? null, exerciseId: body.exerciseId, setIdx: body.setIdx },
      };
    },

    /* ---- the 2026-09-27 audit: saves that lost data, and the fake server's other answers ---------
     *
     * LD1: a blur is not a save. An empty box tapped and left posted nulls over a set already logged.
     * LD6: two quick saves of one set could land out of order. L16/L17: a refused or waiting value
     * must not sit on screen as if it were the server's. Each drains the queue first, because a value
     * owed from an earlier test is laid over every hydrate and would make a fixture read back wrong. */

    async emptyBlurDoesNotPost() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const row = $$('.set-row').find((r) => {
        const [w, rp] = $$('input', r);
        return w && rp && !w.disabled && !rp.disabled && w.value === '' && rp.value === '';
      });
      if (!row) return { pass: false, detail: 'no empty set row with both boxes enabled' };
      const [w, rp] = $$('input', row);
      const grab = since();
      blur(w); blur(rp); blur(w);
      await sleep(300);
      const posted = grab().filter((c) => c.url.includes('/gym/api/set'));
      return {
        pass: posted.length === 0,
        detail: { posts: posted.length, bodies: posted.map((c) => c.body), exercise: text($('.ex-name', row.closest('.ex'))) },
      };
    },

    async unchangedBlurDoesNotPostAndAChangeDoes() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      /* THE CARD'S LAST SET ROW, not its first. Earlier tests type into the first row of the first
         weighted card, and a value the app asked for and has not seen confirmed is laid over every
         hydrate (L17), which is correct app behaviour and made this read back an earlier test's
         number instead of the fixture's. The last row is touched by nothing before this. The queue is
         drained and its storage cleared too, so nothing owed can ride in. */
      await drain();
      clearQueueKeys();
      const c0 = weightedCard();
      if (!c0) return { pass: false, detail: 'no weighted card' };
      const slot = c0.dataset.slot;
      const eff = c0.dataset.eff;
      const idx = $$('.set-row', c0).length;
      const FIX = 137;
      state.sessionRows = [
        { exercise_id: eff, exercise_name: 'x', set_idx: idx, weight: FIX, reps: 5, done: false, swapped_from: null, off_plan: false, fill_for: null },
      ];
      if (!(await rehydrate())) { state.sessionRows = null; return { pass: false, detail: 'need two tabs' }; }
      const lastW = () => { const rows = $$('.set-row', cardBySlot(slot)); return rows[idx - 1] ? $$('input', rows[idx - 1])[0] : null; };
      const shown = await waitFor(() => (lastW()?.value === String(FIX) ? String(FIX) : null), 5000);
      state.sessionRows = null;
      const w = lastW();
      const valueAfterRehydrate = w?.value ?? null;
      if (!w) return { pass: false, detail: { problem: 'the row vanished after rehydrate', slot, idx } };
      const grab = since();
      blur(w);
      await sleep(300);
      const afterBlur = grab().filter((x) => x.url.includes('/gym/api/set')).length;
      type(w, String(FIX + 5)); blur(w);
      await sleep(300);
      const sets = grab().filter((x) => x.url.includes('/gym/api/set'));
      return {
        pass: shown === String(FIX) && afterBlur === 0 && sets.length === 1
          && sets[0].body.weight === FIX + 5 && sets[0].body.setIdx === idx,
        detail: {
          fixture: FIX, setIdx: idx, valueAfterRehydrate, postsOnUnchangedBlur: afterBlur,
          postsAfterChange: sets.length, sent: sets[0]?.body?.weight ?? null, sentSetIdx: sets[0]?.body?.setIdx ?? null,
        },
      };
    },

    async inputsWaitForTheSessionRead() {
      state.sessionDelay = 900;
      const tabs = $$('.tab');
      const away = tabs.find((t) => !t.classList.contains('on'));
      if (!away) { state.sessionDelay = 0; return { pass: false, detail: 'need two tabs' }; }
      away.click();
      await sleep(120);
      const flag = $('.tabs')?.dataset.session;
      const inputs = $$('.set-row input');
      const enabledWhileLoading = inputs.filter((i) => !i.disabled).length;
      await settled();
      state.sessionDelay = 0;
      const enabledAfter = $$('.set-row input').filter((i) => !i.disabled).length;
      return {
        pass: flag === 'loading' && inputs.length > 0 && enabledWhileLoading === 0 && enabledAfter > 0,
        detail: { flagWhileLoading: flag, inputs: inputs.length, enabledWhileLoading, enabledAfter },
      };
    },

    async aFailedSessionReadIsSaid() {
      state.sessionFail = true;
      const tabs = $$('.tab');
      const away = tabs.find((t) => !t.classList.contains('on'));
      if (!away) { state.sessionFail = false; return { pass: false, detail: 'need two tabs' }; }
      away.click();
      const said = await waitFor(() => $('.read-failed'), 4000);
      const flag = $('.tabs')?.dataset.session;
      const enabled = $$('.set-row input').filter((i) => !i.disabled).length;
      state.sessionFail = false;
      const again = said && $$('button', said).find((b) => /load again/i.test(text(b)));
      if (again) again.click();
      const cleared = await waitFor(() => !$('.read-failed') && $('.tabs')?.dataset.session === 'ready', 6000);
      return {
        pass: !!said && flag === 'failed' && enabled > 0 && !!cleared,
        detail: { said: text(said), flag, enabledAfterFailure: enabled, clearedByLoadAgain: !!cleared },
      };
    },

    async twoQuickSavesLandInOrder() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const c = weightedCard();
      if (!c) return { pass: false, detail: 'no weighted card' };
      const [w] = firstInputs(c);
      state.plan.push({ route: '/gym/api/set', delay: 600 });
      const grab = since();
      type(w, '61'); blur(w);
      await sleep(80);
      type(w, '62'); blur(w);
      await sleep(200);
      const whileFirstOut = grab().filter((x) => x.url.includes('/gym/api/set')).length;
      await waitFor(() => grab().filter((x) => x.url.includes('/gym/api/set')).length >= 2 && grab().every((x) => x.respondedAt), 3000);
      const sets = grab().filter((x) => x.url.includes('/gym/api/set'));
      const [a, b] = sets;
      return {
        pass: whileFirstOut === 1 && sets.length === 2 && a.body.weight === 61 && b.body.weight === 62
          && b.sentAt >= a.respondedAt && w.value === '62',
        detail: {
          inFlightWhileTheFirstWasOut: whileFirstOut, posts: sets.length,
          order: sets.map((x) => x.body.weight), secondSentAfterFirstAnswered: b ? b.sentAt >= a.respondedAt : null,
          onScreen: w.value,
        },
      };
    },

    async aRefusedSetGoesBackToTheServerValue() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const c0 = weightedCard();
      if (!c0) return { pass: false, detail: 'no weighted card' };
      const slot = c0.dataset.slot;
      state.sessionRows = [
        { exercise_id: c0.dataset.eff, exercise_name: 'x', set_idx: 1, weight: 100, reps: 5, done: false, swapped_from: null, off_plan: false, fill_for: null },
      ];
      await rehydrate();
      state.sessionRows = null;
      const [w] = firstInputs(cardBySlot(slot));
      await waitFor(() => w.value === '100', 3000);
      state.plan.push({ route: '/gym/api/set', status: 409 });
      type(w, '120'); blur(w);
      const back = await waitFor(() => (w.value === '100' ? w.value : null), 3000);
      const banner = text($('.save-blocked'));
      const retry = $('.save-blocked') && $$('button', $('.save-blocked')).find((b) => /try again|^ok$/i.test(text(b)));
      if (retry) retry.click();
      const cleared = await waitFor(() => !$('.save-blocked'), 3000);
      /* The refused 120 is never silently gone (2026-12-04): either exactly one line holding it is back in
         the quick log box and the notice says so, or nothing came back and the notice says it was not kept. */
      const qb = $('.quick-box');
      const kept = qb ? qb.value : null;
      const backLines = (kept || '').split('\n').filter((l) => /\b120x/.test(l)).length;
      const honest = /back in the quick log/i.test(banner || '') ? backLines === 1 : (backLines === 0 && /not kept/i.test(banner || ''));
      if (qb) type(qb, '');
      return {
        pass: back === '100' && /another device or card/i.test(banner || '') && honest && !!cleared,
        detail: { valueAfter409: w.value, banner, quickBox: kept, bannerClearedByTryAgain: !!cleared },
      };
    },

    /* A QUICK-LOG SET REFUSED BY THE SERVER COMES BACK TO THE BOX, ONCE (2026-12-04). The 409 carries the
       row's numbers: the card shows them, the refused set returns as exactly one line that reads back as
       that set, and the notice says so. */
    async aRefusedQuickLogSetComesBackOnce() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const qb = $('.quick-box');
      if (!qb) return { pass: false, detail: 'no quick box' };
      const clean = (n) => n.replace(/\([^)]*\)/g, ' ').replace(/[^a-zA-Z\s-]/g, ' ').replace(/\s+/g, ' ').trim();
      let card = null;
      for (const c of $$('.ex[data-eff]')) {
        if (!$('.set-row', c)) continue;
        const nm = text($('.ex-name', c)) || '';
        const [w0] = firstInputs(c);
        if (!w0 || w0.value) continue;
        type(qb, `${clean(nm)} 61x7`);
        await sleep(150);
        const pv = $$('.extra-box .extra-item').map(text);
        if (pv.length === 1 && !/^Note:/.test(pv[0]) && !/extra lift|in place of/.test(pv[0])) { card = c; break; }
      }
      if (!card) { type(qb, ''); return { pass: false, detail: 'no card whose name the quick log reads' }; }
      state.plan.push({ route: '/gym/api/set', status: 409, json: { ok: false, held: { weight: 100, reps: 5 } } });
      const btn = $$('.extra-box button').find((b) => /log it/i.test(text(b)));
      btn.click();
      /* The box clears on Log, then the refused set comes back: wait for both, or the typed text reads as "back". */
      const cleared0 = await waitFor(() => (qb.value === '' || /\n|x1\b/.test(qb.value) ? true : null), 2000);
      const box = await waitFor(() => (/61x7x1/.test(qb.value) ? qb.value : null), 3000);
      await sleep(300);
      const lines = (qb.value || '').split('\n').filter((l) => /61x7/.test(l));
      const [w] = firstInputs(card);
      const banner = text($('.save-blocked'));
      const pv = $$('.extra-box .extra-item').map(text);
      $$('.extra-box button').find((b) => /log it/i.test(text(b)))?.click(); await sleep(300);
      const goneOnceLogged = !$('.save-blocked') && qb.value === '';
      type(qb, '');
      const retry = $('.save-blocked') && $$('button', $('.save-blocked')).find((b) => /try again|^ok$/i.test(text(b)));
      if (retry) retry.click();
      await waitFor(() => !$('.save-blocked'), 3000);
      return {
        pass: !!cleared0 && !!box && lines.length === 1 && w.value === '100' && /back in the quick log/i.test(banner || '')
          && pv.length === 1 && !/^Note:/.test(pv[0]) && goneOnceLogged,
        detail: { goneOnceLogged, box, lines, cardWeight: w.value, banner, preview: pv },
      };
    },

    async aServerErrorIsQueuedNotDropped() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const c = weightedCard();
      if (!c) return { pass: false, detail: 'no weighted card' };
      const [w] = firstInputs(c);
      state.mode = 'error';
      type(w, '71'); blur(w);
      await sleep(300);
      const banner = text($('.save-blocked'));
      state.mode = 'ok';
      const grab = since();
      await drain();
      const resent = grab().filter((x) => x.url.includes('/gym/api/set') && x.body.weight === 71 && x.status === 200).length;
      return {
        pass: /500/.test(banner || '') && /1 set/.test(banner || '') && resent === 1 && w.value === '71',
        detail: { banner, resentAndLanded: resent, onScreen: w.value },
      };
    },

    async waitingValuesSurviveATabSwitch() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const c0 = weightedCard();
      if (!c0) return { pass: false, detail: 'no weighted card' };
      const slot = c0.dataset.slot;
      const [w0] = firstInputs(c0);
      state.mode = 'locked';
      type(w0, '130'); blur(w0);
      await sleep(250);
      /* The server still says 40: the 130 never landed. */
      state.sessionRows = [
        { exercise_id: c0.dataset.eff, exercise_name: 'x', set_idx: 1, weight: 40, reps: 5, done: false, swapped_from: null, off_plan: false, fill_for: null },
      ];
      await rehydrate();
      state.sessionRows = null;
      const [w] = firstInputs(cardBySlot(slot));
      const shown = w.value;
      state.mode = 'ok';
      await drain();
      return {
        pass: shown === '130',
        detail: { serverSaid: 40, waiting: 130, onScreenAfterTabSwitch: shown },
      };
    },

    /* ---- the three controls nothing drove, 2026-09-27 (U2) ---- */

    async offPlanBoxSendsOffPlan() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const name = $('.extra-name');
      const [wt, rp] = $$('.extra-num');
      const add = $$('.extra-row button').find((b) => /add set/i.test(text(b)));
      if (!name || !rp || !add) return { pass: false, detail: 'no off-plan box' };
      type(name, 'Probe Knee Raise'); type(wt, ''); type(rp, '10');
      await sleep(100);
      const grab = since();
      add.click();
      await sleep(400);
      const posted = grab().filter((c) => c.url.includes('/gym/api/set'));
      const b = posted[0]?.body;
      const listed = $$('.extra-item').some((e) => /Probe Knee Raise/.test(text(e)));
      /* `offPlan: true` is what routes the write to the append and stamps `off_plan`, which the
         store's overwrite guard compares (LD3). No `setIdx`: the server picks it. */
      return {
        pass: posted.length === 1 && b?.offPlan === true && b?.exerciseId === 'probe-knee-raise' && b?.reps === 10
          && !('setIdx' in (b || {})) && listed,
        detail: { posts: posted.length, body: b, listedOnScreen: listed },
      };
    },

    async oneMoreSetAddsARowThatSaves() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const c = $$('.ex[data-slot]').find((e) => $('.add-set', e));
      if (!c) return { pass: false, detail: 'no "+ one more set" control' };
      const slot = c.dataset.slot;
      const before = $$('.set-row', c).length;
      $('.add-set', c).click();
      await sleep(200);
      const card2 = cardBySlot(slot);
      const rows = $$('.set-row', card2);
      const after = rows.length;
      const last = rows[rows.length - 1];
      const [, reps] = $$('input', last);
      const grab = since();
      type(reps, '7'); blur(reps);
      await sleep(300);
      const posted = grab().filter((x) => x.url.includes('/gym/api/set'));
      return {
        pass: after === before + 1 && posted.length === 1 && posted[0].body.setIdx === after && posted[0].body.reps === 7,
        detail: { rowsBefore: before, rowsAfter: after, sentSetIdx: posted[0]?.body?.setIdx ?? null },
      };
    },

    /* ---- refusal and recovery ---- */

    async refusedWriteRaisesTheBanner() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'locked';
      const [row, w] = liveRow();
      if (!row) return { pass: false, detail: 'no set row with an enabled weight box' };
      type(w, '33'); blur(w);
      await sleep(300);
      const banner = $('.save-blocked');
      const claimsSaved = /session saved/i.test(document.body.innerText);
      state.mode = 'ok';
      return {
        pass: !!banner && !claimsSaved,
        detail: { bannerText: text(banner), alsoClaimsSaved: claimsSaved },
      };
    },

    async finishIsRefusedWhileAWriteIsOwed() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'locked';
      const [row, w] = liveRow();
      if (!row) return { pass: false, detail: 'no set row with an enabled weight box' };
      type(w, '34'); blur(w); await sleep(300);
      const owed = !!$('.save-blocked');
      const finish = $$('button.primary').find((b) => /finish workout/i.test(text(b)));
      if (!finish) return { pass: false, detail: 'no finish button' };
      const grab = since();
      finish.click(); await sleep(50); $$('button.primary').find((b) => /yes, finish/i.test(text(b)))?.click(); /* the ask on a partial day (2026-12-08) */
      await sleep(600);
      const said = /not finished/i.test(document.body.innerText);
      const claimsSaved = /session saved/i.test(document.body.innerText);
      const sentFinish = grab().filter((c) => c.url.includes('/finish')).length;
      state.mode = 'ok';
      /* The set is owed, so the finish must not even be attempted: finishing a session whose sets
         never landed would record an empty workout and call it done. */
      return {
        pass: owed && said && !claimsSaved && sentFinish === 0,
        detail: { aWriteWasOwed: owed, saysNotFinished: said, claimsSaved, finishPostsAttempted: sentFinish },
      };
    },

    /* The rest timer names the exercise it is resting from. After a swap that has to be the
       exercise he actually did, not the slot it replaced. */
    async swappedExerciseRestTimerNamesIt() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      let swapped = $$('.ex').find((e) => $('.swapped-note', e));
      if (!swapped) {
        // Makes its own, because revertRestoresTheOriginal runs before this one.
        const ex = $$('.ex').find((e) => $('.ex-swap .alt-chip:not(.alt-back):not(.alt-other)', e) && $('.done-toggle', e));
        if (!ex) return { pass: false, detail: 'no swappable exercise that logs sets' };
        $('.alt-chip:not(.alt-back):not(.alt-other)', ex).click();
        await waitFor(() => $$('.ex').some((e) => $('.swapped-note', e)));
        swapped = $$('.ex').find((e) => $('.swapped-note', e));
        if (!swapped) return { pass: false, detail: 'swap did not take' };
      }
      const shown = text($('.ex-name', swapped));
      const btn = $('.done-toggle', swapped);
      if (!btn) return { pass: false, detail: 'swapped exercise has no set rows' };
      if (btn.classList.contains('on')) { btn.click(); await sleep(250); }
      btn.click();
      await sleep(350);
      const label = text($('.timer-label'));
      return { pass: (label || '').startsWith(shown), detail: { nameOnScreen: shown, timerSays: label } };
    },

    /* "RAN OUT OF TIME" SENDS THE OTHER ENDING, and a finish the server has no session for is SAID.
       The fake server answers the finish 409, which is what /gym/api/finish now returns when no
       session row exists for that date and day (L1). The page used to print "Session saved." over an
       update that touched nothing; it must say nothing is logged, and must not land a finish, so
       finishPostsExactlyOnce still counts one. */
    async ranOutOfTimeSendsCutShortAndA409IsSaid() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'ok';
      const btn = $$('button.ghost').find((b) => /ran out of time/i.test(text(b)));
      if (!btn) return { pass: false, detail: 'no "Ran out of time" button (session already saved?)' };
      state.plan.push({ route: '/gym/api/finish', status: 409 });
      const grab = since();
      btn.click();
      await sleep(700);
      const fin = grab().filter((c) => c.url.includes('/gym/api/finish'));
      const line = text($('.finish-blocked'));
      const claimsSaved = /session saved/i.test(document.body.innerText);
      return {
        pass: fin.length === 1 && fin[0].body?.status === 'cutshort' && /no set is logged/i.test(line || '') && !claimsSaved,
        detail: { finishPosts: fin.length, sentStatus: fin[0]?.body?.status ?? null, lineUnderButton: line, claimsSaved },
      };
    },

    /* Builds its own precondition rather than inheriting one, the same way
       swappedExerciseRestTimerNamesIt does above.

       It used to require that finishIsRefusedWhileAWriteIsOwed had just run. That test ends with
       `state.mode = 'ok'`, and swappedExerciseRestTimerNamesIt runs between the two and clicks a
       done-toggle, whose write then SUCCEEDS and clears the banner. So a full `run()` reported this
       as failed every single time while it passed whenever it was run by hand, which is the worst
       thing a gate can do: a permanent false red teaches you to read the failure list and shrug. */
    async unlockingFlushesEverythingAndFinishes() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      let banner = $('.save-blocked');
      if (!banner) {
        state.mode = 'locked';
        const [row, w] = liveRow();
        if (!row) return { pass: false, detail: 'no set row with an enabled weight box' };
        type(w, '36'); blur(w); await sleep(300);
        const finish = $$('button.primary').find((b) => /finish workout/i.test(text(b)));
        if (!finish) return { pass: false, detail: 'no finish button' };
        finish.click(); await sleep(50); $$('button.primary').find((b) => /yes, finish/i.test(text(b)))?.click(); /* the ask on a partial day (2026-12-08) */
        await sleep(600);
        banner = $('.save-blocked');
        if (!banner) return { pass: false, detail: 'could not raise the save-blocked banner' };
      }
      state.mode = 'ok';
      state.unlockOk = true;
      const grab = since();
      const retry = $$('button', banner).find((b) => /try again|unlock/i.test(text(b)));
      if (!retry) return { pass: false, detail: { bannerText: text(banner), note: 'no retry or unlock button in the banner' } };
      const pw = $('input[type=password]', banner);
      if (pw) { type(pw, 'probe'); await sleep(80); }
      retry.click();
      await sleep(900);
      const after = grab();
      const saved = /session saved/i.test(document.body.innerText);
      return {
        pass: saved && after.filter((c) => c.url.includes('/finish')).length === 1,
        detail: {
          setsResent: after.filter((c) => c.url.includes('/set')).length,
          finishPosts: after.filter((c) => c.url.includes('/finish')).length,
          saysSaved: saved,
          bannerStillUp: !!$('.save-blocked'),
        },
      };
    },

    /* The note box sends what he typed, then empties. Added with the box on 2026-08-16. */
    async noteBoxPostsWhatWasTyped() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'ok';
      const box = $('.note-box');
      if (!box) return { pass: false, detail: 'no note box on the page' };
      const body = 'probe note: racks taken, used the smith instead';
      type(box, body);
      await sleep(120);
      const btn = $$('.note-actions button').find((b) => /save note/i.test(text(b)));
      if (!btn) return { pass: false, detail: 'no save button' };
      const grab = since();
      btn.click();
      await sleep(600);
      const posted = grab().filter((c) => c.url.includes('/gym/api/note'));
      return {
        pass: posted.length === 1 && posted[0].body?.body === body && $('.note-box').value === '',
        detail: { posts: posted.length, sentBody: posted[0]?.body ?? null, boxCleared: $('.note-box').value === '' },
      };
    },

    /* A REFUSED note stays in the box.
     *
     * This is the one behaviour here that differs from a set on purpose, so it gets its own test.
     * A queued set can be re-read off the screen, because the input holds the value. A note is a
     * sentence he said once; clearing the box on a write that never landed loses it from the world.
     * So `saveNote` clears only when the write returns true, and this proves it stays otherwise. */
    async aRefusedNoteStaysInTheBox() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const box = $('.note-box');
      if (!box) return { pass: false, detail: 'no note box on the page' };
      const body = 'probe note: this one must survive a refusal';
      state.mode = 'locked';
      type(box, body);
      await sleep(120);
      const btn = $$('.note-actions button').find((b) => /save note/i.test(text(b)));
      btn.click();
      await sleep(600);
      const stillThere = $('.note-box').value === body;
      const banner = !!$('.save-blocked');
      state.mode = 'ok';
      return {
        pass: stillThere && banner,
        detail: { textSurvived: stillThere, bannerRaised: banner, valueNow: $('.note-box').value.slice(0, 40) },
      };
    },

    /* THE PER-EXERCISE CAPTURE SENDS THE EXERCISE, AND THE EXERCISE IS THE WHOLE POINT. Added
     * 2026-08-31 with gym_note.exercise_id and gym_note.kind.
     *
     * The column exists because eleven of his 37 notes record work gym_set cannot express, and the
     * join back to which exercise he meant was a guess every time (#6 "Why is there db standing calf
     * here" needed the day, the block and a guess). If this control posts without `exerciseId` the
     * column stays null forever and the whole change is decoration, which nothing else here can see:
     * the note lands, the panel closes, the confirmation appears, and the row is as useless as before.
     *
     * ALSO ASSERTS THAT THE CARD'S OWN ID IS THE ONE SENT. `saveExerciseNote` takes the slot id to
     * close the panel and the EFFECTIVE id to send, which differ after a swap, and getting that pair
     * backwards is where four of the five defects found on 2026-08-14 lived. `data-eff` on the card is
     * what the app believes it is doing; this compares the payload against it. */
    async exerciseNotePostsTheExerciseAndKind() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched, refusing to write' };
      state.mode = 'ok';
      const toggle = $('.exnote-toggle');
      if (!toggle) return { pass: false, detail: 'no per-exercise capture control on the page' };
      const cardEl = toggle.closest('.ex');
      const expectId = cardEl?.getAttribute('data-eff');
      toggle.click();
      await sleep(200);
      const panel = $('.exnote-open');
      if (!panel) return { pass: false, detail: 'the panel did not open' };
      const kindBtn = $$('.exnote-kind', panel).find((b) => /skipped/i.test(text(b)));
      if (!kindBtn) return { pass: false, detail: 'no Skipped kind button' };
      kindBtn.click();
      await sleep(80);
      const box = $('.exnote-box', panel);
      const body = 'probe note: skipped it, someone was on the machine';
      type(box, body);
      await sleep(120);
      const send = $$('.exnote-actions button', panel).find((b) => /^send$/i.test(text(b)));
      if (!send) return { pass: false, detail: 'no send button' };
      const grab = since();
      send.click();
      await sleep(600);
      const posted = grab().filter((c) => c.url.includes('/gym/api/note'));
      const sent = posted[0]?.body ?? null;
      /* The panel must close on a landed write, so a second thought about the same exercise starts
         from an empty box rather than from the last one. */
      const closed = !$('.exnote-open');
      return {
        pass: posted.length === 1
          && sent?.body === body
          && sent?.kind === 'skipped'
          && !!sent?.exerciseId
          && sent.exerciseId === expectId
          && closed,
        detail: {
          posts: posted.length,
          sentExerciseId: sent?.exerciseId ?? null,
          cardDataEff: expectId,
          sentKind: sent?.kind ?? null,
          bodyMatched: sent?.body === body,
          panelClosed: closed,
        },
      };
    },

    /* A REFUSED per-exercise note keeps its text AND its panel, for the reason the end-of-session box
     * has its own refusal test: the input is the only copy of a sentence he said once. If the panel
     * closed on a refusal the text would be gone from the screen and from the world at the same time,
     * and the retry queue would be holding the only remaining copy. */
    async aRefusedExerciseNoteKeepsItsPanel() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      const toggle = $('.exnote-toggle');
      if (!toggle) return { pass: false, detail: 'no per-exercise capture control on the page' };
      toggle.click();
      await sleep(200);
      const panel = $('.exnote-open');
      if (!panel) return { pass: false, detail: 'the panel did not open' };
      const body = 'probe note: this one must survive a refusal';
      type($('.exnote-box', panel), body);
      await sleep(120);
      state.mode = 'locked';
      $$('.exnote-actions button', panel).find((b) => /^send$/i.test(text(b))).click();
      await sleep(600);
      const stillOpen = !!$('.exnote-open');
      const survived = stillOpen && $('.exnote-box').value === body;
      const banner = !!$('.save-blocked');
      state.mode = 'ok';
      /* Leave the surface as it was found, so ordering between tests cannot matter. */
      const cancel = $$('.exnote-actions button').find((b) => /cancel/i.test(text(b)));
      if (cancel) cancel.click();
      await sleep(120);
      return {
        pass: survived && banner,
        detail: { panelStillOpen: stillOpen, textSurvived: survived, bannerRaised: banner },
      };
    },

    /* THE QUICK LOG, 2026-12-03. One line of his shorthand naming a lift on the card, one naming a
       lift off it, and one that is not a lift. The first must fill the card's own set rows (card writes,
       numbered 1 to 3, not off-plan), the second must append off-plan sets, the third must go to the
       note route, and the card must show the numbers. Runs on Upper 2, where the barbell row is a slot. */
    /* "PER SIDE" ON A BARBELL, 2026-12-05: his note #89, "bb row 30 lgx7x3 per side", typed into the quick
       log. The preview must say the number it will write and how it was made, and the writes carry 80. */
    async quickLogPerSideShowsTheConversion() {
      await drain();
      const prevMode = state.mode;
      state.mode = 'ok';
      state.sessionFail = false; state.sessionRows = null; state.sessionDelay = 0;
      const tab = $$('.tab').find((t) => /^upper 2$/i.test(text(t)));
      if (tab && !tab.classList.contains('on')) { tab.click(); await settled(); } else { await rehydrate(); }
      await settled();
      const box = $$('.extra-box textarea')[0];
      if (!box) { state.mode = prevMode; return { pass: false, detail: 'no quick-log textarea' }; }
      const mark = since();
      type(box, 'bb row 30 lgx7x3 per side');
      await sleep(100);
      const preview = $$('.extra-item', box.closest('.extra-box')).map(text);
      const btn = $$('button', box.closest('.extra-box')).find((b) => /log it/i.test(text(b)));
      btn?.click();
      await waitFor(() => mark().filter((c) => c.url.includes('/gym/api/set')).length >= 3, 3000);
      const writes = mark().filter((c) => c.url.includes('/gym/api/set'));
      state.mode = prevMode;
      const pass = preview.length === 1 && /BB Row: 80 kg x 7, 3 sets \(30 a side \+ 20 bar\)/.test(preview[0])
        && writes.length === 3 && writes.every((c) => c.body?.exerciseId === 'bb-row' && c.body?.weight === 80 && c.body?.reps === 7);
      return { pass, detail: { preview, writes: writes.map((c) => c.body && [c.body.exerciseId, c.body.weight, c.body.reps]) } };
    },

    /* A CARD NOTE THAT IS A SET, 2026-12-05. Typed on a card, a line the quick log reads says "Reads as"
       and offers to move it; moving puts the text in the quick-log box and writes NOTHING. */
    async cardNoteThatReadsAsASetMovesToTheQuickLog() {
      await drain();
      const prevMode = state.mode;
      state.mode = 'ok';
      /* Self-contained: Upper 2 is the day with the row card, whichever day the page opened on. */
      const up2 = $$('.tab').find((t) => /^upper 2$/i.test(text(t)));
      if (up2 && !up2.classList.contains('on')) { up2.click(); await settled(); }
      const card = cardBySlot('bb-row');
      if (!card) { state.mode = prevMode; return { pass: false, detail: 'no bb-row card' }; }
      const toggle = $$('.exnote-toggle', card)[0];
      if (!toggle) { state.mode = prevMode; return { pass: false, detail: 'no note toggle on the card' }; }
      toggle.click();
      await sleep(150);
      const area = $('.exnote-box', cardBySlot('bb-row'));
      if (!area) { state.mode = prevMode; return { pass: false, detail: 'note box did not open' }; }
      const mark = since();
      type(area, 'No vert pull available did bb row 30 lgx7x3 per side\nhanging knee raises 8x3');
      await sleep(150);
      const reads = text($('.exnote-reads', cardBySlot('bb-row')) || document.createElement('i'));
      const move = $('.exnote-move', cardBySlot('bb-row'));
      move?.click();
      await sleep(300);
      const quick = $$('.extra-box textarea')[0];
      const writes = mark().filter((c) => c.url.includes('/gym/api/'));
      const stillOpen = !!$('.exnote-box', cardBySlot('bb-row'));
      const quickText = quick?.value ?? '';
      if (quick) { type(quick, ''); await sleep(50); }
      state.mode = prevMode;
      /* Since 2026-12-06 "No vert pull available did" is the station he could not get, not a negation:
         the row reads as 80 (30 a side + 20 bar), then the knee raise. */
      const pass = /Reads as BB Row: 80 kg x 7, 3 sets \(30 a side \+ 20 bar\); Hanging Leg Raise: 8 reps, 3 sets/.test(reads)
        && writes.length === 0 && !stillOpen && /hanging knee raises 8x3/.test(quickText) && /30 lgx7x3/.test(quickText);
      return { pass, detail: { reads, writes: writes.length, stillOpen, quickText } };
    },

    /* The row card offers the chest-supported row, the lift he did in its place on 12-04. */
    async rowCardOffersTheChestSupportedRow() {
      /* Self-contained: Upper 2 is the day with the row card, whichever day the page opened on. */
      const up2 = $$('.tab').find((t) => /^upper 2$/i.test(text(t)));
      if (up2 && !up2.classList.contains('on')) { up2.click(); await settled(); }
      const card = cardBySlot('bb-row');
      const chips = card ? $$('.alt-chip:not(.alt-back):not(.alt-other)', card).map(text) : [];
      return { pass: chips.some((c) => /Chest-Supported DB Row/.test(c)), detail: { chips } };
    },

    async quickLogRoutesEachLine() {
      await drain();
      const prevMode = state.mode;
      state.mode = 'ok';
      /* Earlier tests leave the session read failing or answered from a fixture; this one needs a real ready page.
         TODAY'S REAL LOG IS ON THE PAGE (the server renders it), so the row card may already hold sets:
         on 2026-12-04 he logged 3 and the case, which assumed an empty card, failed on a right answer
         ("already 3 logged, makes 6"). It now holds on any day: the new sets follow the logged ones,
         and the logged ones are left as they were. */
      state.sessionFail = false; state.sessionRows = null; state.sessionDelay = 0;
      const tab = $$('.tab').find((t) => /^upper 2$/i.test(text(t)));
      if (tab && !tab.classList.contains('on')) { tab.click(); await settled(); } else { await rehydrate(); }
      await settled();
      const box = $$('.extra-box textarea')[0];
      if (!box) { state.mode = prevMode; return { pass: false, detail: 'no quick-log textarea in an .extra-box' }; }
      const rowCard = $$('.ex[data-slot]').find((c) => c.dataset.slot === 'bb-row');
      if (!rowCard) { state.mode = prevMode; return { pass: false, detail: 'no bb-row card on Upper 2' }; }
      const before = firstInputs(rowCard).map((i) => i.value);
      const mark = since();
      type(box, 'bb row 61x8x3 with ez curls 38x8x3\nthe pec fly machines are shit');
      await sleep(100);
      const preview = $$('.extra-item', box.closest('.extra-box')).map(text);
      const btn = $$('button', box.closest('.extra-box')).find((b) => /log it/i.test(text(b)));
      btn?.click();
      await waitFor(() => mark().filter((c) => c.url.includes('/gym/api/')).length >= 7, 3000);
      const calls = mark();
      const card = calls.filter((c) => c.url.includes('/gym/api/set') && c.body?.exerciseId === 'bb-row');
      const off = calls.filter((c) => c.url.includes('/gym/api/set') && c.body?.offPlan === true);
      const notes = calls.filter((c) => c.url.includes('/gym/api/note'));
      const after = firstInputs(cardBySlot('bb-row')).map((i) => i.value);
      state.mode = prevMode;
      const already = Number((/already (\d+) logged/.exec(preview[0] ?? '') ?? [])[1] ?? 0);
      const pass = preview.length === 3
        && card.length === 3 && card.every((c) => !c.body.offPlan && c.body.weight === 61 && c.body.reps === 8)
        && JSON.stringify(card.map((c) => c.body.setIdx).sort()) === JSON.stringify([already + 1, already + 2, already + 3])
        && off.length === 3 && off.every((c) => c.body.exerciseId === 'bb-curl' && c.body.weight === 38)
        && notes.length === 1 && /pec fly/.test(notes[0].body?.body ?? '')
        && (already ? JSON.stringify(after) === JSON.stringify(before) : after[0] === '61') && box.value === '';
      return {
        pass,
        detail: { already, preview, cardWrites: card.map((c) => c.body), offPlan: off.length, notes: notes.map((n) => n.body?.body), before, after },
      };
    },

    /* ---- 2026-12-21 audit ---- */

    /* A SAVE THAT FAILS SAYS SO ON EVERY TAB. The banner was drawn inside the gym-day block, so on Free,
       Home, Stations and a folded done day a refused set showed as logged and nothing was said. One
       banner, and it counts the waiting set. The folded day has its own case, early in the run. */
    async aFailedSaveIsSaidOnEveryTab() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      const seen = {};
      const look = async (name) => {
        await waitFor(() => (/waiting to be saved/.test(text($('.save-blocked')) ?? '') ? true : null), 1500);
        seen[name] = { banners: $$('.save-blocked').length, counts: /1 set waiting/.test(text($('.save-blocked')) ?? ''), queued: queuedKeys('') };
        await drain();
        seen[name].goneAfterRetry = !$('.save-blocked');
      };
      try {
        await openTab(/^free$/i);
        type($('.free .extra-name'), 'db fly'); await sleep(150);
        $('.free .other-opt')?.click(); await sleep(100);
        $$('.free .btn').find((b) => text(b) === 'Add')?.click();
        const free = await waitFor(() => $('.free-card'), 3000);
        const [fw, fr] = $$('.extra-num', free);
        type(fw, '10'); type(fr, '11'); await sleep(50);
        state.mode = 'offline';
        $$('.btn', free).find((b) => /^set \d/i.test(text(b)))?.click();
        await look('free');

        await openTab(/^home$/i);
        const move = await waitFor(() => $('.home-tab [data-move="hm-push-up"]'), 3000);
        type($('input', move), '8'); await sleep(50);
        state.mode = 'offline';
        $('.extra-row .btn', move)?.click();
        await look('home');

        await openTab(/^stations$/i);
        const go = await waitFor(() => $('.st-go'), 3000);
        go?.click(); await sleep(200);
        for (let i = 0; i < 8 && !$('.st-log'); i++) { $$('.st-actions .ghost').find((b) => /^skip$/i.test(text(b)))?.click(); await sleep(150); }
        const log = $('.st-log');
        if (log) {
          type($('input', log), '12'); await sleep(50);
          state.mode = 'offline';
          $('.btn', log)?.click();
        }
        await look('stations');
        $$('.st-actions .ghost').find((b) => /end session|close/i.test(text(b)))?.click();

      } finally {
        state.mode = 'ok';
        await openTab(/^upper 2$/i); await drain();
      }
      const ok3 = ['free', 'home', 'stations'].every((k) => seen[k]?.banners === 1 && seen[k].counts && seen[k].goneAfterRetry);
      return { pass: ok3, detail: seen };
    },

    /* TWO LINES OF ONE LIFT IN ONE SUBMIT ARE FOUR SETS, offline too. Their queue keys were made of the
       millisecond and the position in the line, so with no signal line two replaced line one. */
    async twoLinesOfOneLiftAllWaitOffline() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const box = $('.quick-box');
      if (!box) return { pass: false, detail: 'no quick log' };
      type(box, 'ez curls 38x8x2\nez curls 40x6x2'); await sleep(150);
      const btn = $$('button', box.closest('.extra-box')).find((b) => /log it/i.test(text(b)));
      const realNow = Date.now;
      const fixed = realNow();
      state.mode = 'offline';
      let waiting = [];
      try {
        Date.now = () => fixed;
        btn?.click();
        await sleep(20);
        Date.now = realNow;
        await sleep(400);
        waiting = queuedKeys('extra:');
      } finally { Date.now = realNow; state.mode = 'ok'; }
      const mark = since();
      await drain();
      const sent = mark().filter((c) => c.url.includes('/gym/api/set') && c.body?.offPlan).map((c) => [c.body.weight, c.body.reps]);
      return { pass: waiting.length === 4 && new Set(waiting).size === 4 && sent.length === 4, detail: { waiting: waiting.length, sent } };
    },

    /* A RETRY SENDS WHAT HE HAS NOW, ONCE (adversary, 2026-12-21). It walked a copy of the queue: a number
       corrected while it ran was overwritten by the old one, and a second tap sent every added set again. */
    async aRetrySendsTheNewestNumberOnce() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const box = $('.quick-box');
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      state.mode = 'offline';
      type(box, 'ez curls 38x8x2'); await sleep(150);
      $$('button', box.closest('.extra-box')).find((b) => /log it/i.test(text(b)))?.click(); await sleep(250);
      type(w, '61'); blur(w); await sleep(250);
      state.mode = 'ok';
      const mark = since();
      state.plan.push({ route: '/gym/api/set', delay: 700 });
      const again = () => $$('.save-blocked button').find((b) => /try again/i.test(text(b)))?.click();
      again(); await sleep(60); again();
      type(w, '62'); blur(w);
      await waitFor(() => (!$('.save-blocked') ? true : null), 5000); await sleep(500);
      const sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
      const extras = sent.filter((b) => b.offPlan).length;
      const card = sent.filter((b) => !b.offPlan).map((b) => b.weight);
      type(w, was); blur(w); await sleep(300);
      return { pass: extras === 2 && card.at(-1) === 62 && !card.slice(card.indexOf(62)).includes(61), detail: { extras, card } };
    },

    /* THE ASK BEFORE A SHORT FINISH BELONGS TO ITS DAY. It was one flag for the page. */
    async finishAskStaysOnItsDay() {
      await openTab(/^upper 2$/i);
      const press = () => $$('button.primary').find((b) => /finish workout/i.test(text(b)));
      const other = /^lower 3$/i;
      if (!press()) return { pass: false, detail: 'no Finish on Upper 2' };
      press().click(); await sleep(150);
      const asked = !!$('.finish-confirm');
      await openTab(other);
      const leaked = !!$('.finish-confirm');
      await openTab(/^upper 2$/i);
      $$('.finish-confirm button').find((b) => /keep going/i.test(text(b)))?.click(); await sleep(100);
      return { pass: asked && !leaked, detail: { asked, leaked } };
    },

    /* A TICK IN THE REST FILL WITH NOTHING TYPED WRITES NOTHING, the card's own rule (no weight, no tick).
       It saved a done set with no weight and no reps. */
    async anEmptyFillTickWritesNothing() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^lower 1$/i);
      const block = $$('.exgroup').find((g) => $('.fill-toggle', g));
      if (!block) return { pass: true, detail: 'no solo block with a rest to fill on Lower 1' };
      $('.fill-toggle', block).click();
      const opt = await waitFor(() => $$('.fill-opt', block).find((o) => /deadlift|press|row|curl/i.test(text($('.fill-opt-name', o)))), 2000);
      if (!opt) return { pass: false, detail: 'no weighted option to pick' };
      const picked = text($('.fill-opt-name', opt));
      opt.click();
      const fill = await waitFor(() => $('.fill.filled', block), 2000);
      const mark = since();
      $('.done-toggle', fill).click(); await sleep(300);
      const writes = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
      const ticked = $('.done-toggle', fill).classList.contains('on');
      const inWeight = document.activeElement === $$('input', fill)[0];
      document.activeElement?.blur?.();
      $$('.swap-toggle', fill).find((b) => /take it out/i.test(text(b)))?.click(); await sleep(100);
      return { pass: writes.length === 0 && !ticked && inWeight, detail: { picked, writes, ticked, inWeight } };
    },

    /* A LIFT THAT IS ON A CARD TODAY GOES TO ITS CARD from the extra box too, like the quick log. It was
       appended off-plan under the same id, and the card's own next set was then refused (409). */
    async anExtraThatIsOnACardFillsTheCard() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const slotName = 'BB Overhead Press';
      const box = $$('.extra-box').find((b) => /did something else/i.test(text($('.section-label', b)) ?? ''));
      if (!box) return { pass: false, detail: 'no extra box' };
      const [wt, rp] = $$('.extra-num', box);
      type($('.extra-name', box), slotName); type(wt, '51'); type(rp, '6'); await sleep(150);
      const mark = since();
      $$('button', box).find((b) => /add set/i.test(text(b)))?.click(); await sleep(400);
      const sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
      const onCard = $$('input', cardBySlot('bb-ohp') ?? cardBySlot(sent[0]?.exerciseId)).some((i) => i.value === '51');
      /* A second tap: the weight is still in the box and the reps are not, so there is no set to add. */
      const mark2 = since();
      $$('button', box).find((b) => /add set/i.test(text(b)))?.click(); await sleep(300);
      const second = mark2().filter((c) => c.url.includes('/gym/api/set')).length;
      return { pass: sent.length === 1 && !sent[0].offPlan && sent[0].setIdx >= 1 && onCard && second === 0, detail: { sent, onCard, second } };
    },

    /* ... BUT A LIFT ALREADY LOGGED AS AN EXTRA TODAY STAYS ONE (adversary, 2026-12-21): its rows hold the
       card's first numbers, so the card would be refused while the box said "Set 1 on the card". */
    async anExtraAlreadyLoggedAsOneStaysAnExtra() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^lower 3$/i);
      state.sessionRows = [{ exercise_id: 'bb-overhead-press', exercise_name: 'BB Overhead Press', set_idx: 1, weight: 50, reps: 6, done: true, swapped_from: null, off_plan: true, fill_for: null, day: 'free', logged_at: new Date().toISOString() }];
      try {
        await openTab(/^upper 2$/i);
        const box = await waitFor(() => $$('.extra-box').find((b) => /did something else/i.test(text($('.section-label', b)) ?? '') && $('.extra-item', b)), 3000);
        if (!box) return { pass: false, detail: 'the extra did not list' };
        const [wt, rp] = $$('.extra-num', box);
        type($('.extra-name', box), 'BB Overhead Press'); type(wt, '52'); type(rp, '6'); await sleep(150);
        const mark = since();
        $$('button', box).find((b) => /add set/i.test(text(b)))?.click(); await sleep(400);
        const sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
        type($('.extra-name', box), ''); type(wt, ''); type(rp, '');
        return { pass: sent.length === 1 && sent[0].offPlan === true, detail: { sent } };
      } finally { state.sessionRows = null; await rehydrate(); }
    },

    /* AN EXTRA SET STILL WAITING STAYS ON THE SCREEN across a tab switch on a locked phone, which can read. */
    async aWaitingExtraStaysListed() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const boxNow = () => $$('.extra-box').find((b) => /did something else/i.test(text($('.section-label', b)) ?? ''));
      const [wt, rp] = $$('.extra-num', boxNow());
      type($('.extra-name', boxNow()), 'Probe Waiting'); type(wt, '17'); type(rp, '11'); await sleep(100);
      state.mode = 'locked';
      let listed = false;
      try {
        $$('button', boxNow()).find((b) => /add set/i.test(text(b)))?.click(); await sleep(300);
        await openTab(/^lower 3$/i); await openTab(/^upper 2$/i); await sleep(200);
        listed = $$('.extra-item', boxNow()).some((e) => /Probe Waiting 17 kg x 11/.test(text(e)));
      } finally { state.mode = 'ok'; }
      await drain();
      const box = boxNow();
      type($('.extra-name', box), ''); $$('.extra-num', box).forEach((i) => type(i, ''));
      return { pass: listed, detail: { listed, items: $$('.extra-item', box).map(text) } };
    },

    /* TAKING AN EXTRA SET OUT NEVER WIPES A HALF-TYPED ONE. */
    async takingOutAnExtraKeepsWhatHeIsTyping() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const box = $$('.extra-box').find((b) => /did something else/i.test(text($('.section-label', b)) ?? ''));
      const [wt, rp] = $$('.extra-num', box);
      const name = $('.extra-name', box);
      type(name, 'Probe Take Out'); type(wt, '21'); type(rp, '9'); await sleep(100);
      $$('button', box).find((b) => /add set/i.test(text(b)))?.click(); await sleep(300);
      type(name, 'Probe Half Typed'); type(wt, '33'); await sleep(100);
      const row = $$('.extra-item', box).find((e) => /Probe Take Out/.test(text(e)));
      $$('.extra-rm', row).find((b) => /edit/i.test(text(b)))?.click(); await sleep(100);
      const row2 = $$('.extra-item', box).find((e) => /Probe Take Out/.test(text(e)));
      $$('.extra-rm', row2).find((b) => /take it out/i.test(text(b)))?.click(); await sleep(400);
      const kept = name.value === 'Probe Half Typed' && wt.value === '33';
      const gone = !$$('.extra-item', box).some((e) => /Probe Take Out/.test(text(e)));
      const found = { name: name.value, weight: wt.value, gone };
      type(name, ''); type(wt, ''); type(rp, '');
      return { pass: kept && gone, detail: found };
    },

    /* ONE TAP IS ONE ROW, HOWEVER OFTEN IT IS SENT (2026-12-21). A lost answer (here a 500 after the server may
       have saved it) sends the same set again: both carry the tap's key, and the server keeps one row per key.
       When the read then holds that key, the list shows the set once. "Take it out" names the key too. */
    async oneTapIsOneRow() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const boxNow = () => $$('.extra-box').find((b) => /did something else/i.test(text($('.section-label', b)) ?? ''));
      const [wt, rp] = $$('.extra-num', boxNow());
      type($('.extra-name', boxNow()), 'Probe One Tap'); type(wt, '22'); type(rp, '12'); await sleep(100);
      const mark = since();
      state.plan.push({ route: '/gym/api/set', status: 500 });
      $$('button', boxNow()).find((b) => /add set/i.test(text(b)))?.click();
      await waitFor(() => $('.save-blocked'), 2000);
      await drain();
      const sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
      const key = sent[0]?.clientKey;
      const sameKey = sent.length === 2 && !!key && sent[1].clientKey === key;
      const timed = sent.every((b) => Math.abs(Date.parse(b.loggedAt) - Date.now()) < 60000);
      const saved = [{ exercise_id: sent[0]?.exerciseId, exercise_name: 'Probe One Tap', set_idx: 1, weight: 22, reps: 12, done: true, swapped_from: null, off_plan: true, fill_for: null, day: 'up2', logged_at: new Date().toISOString(), client_key: key }];
      let listed = 0; let removed = []; let elsewhere = false;
      try {
        const rowsNow = () => $$('.extra-item', boxNow()).filter((e) => /Probe One Tap/.test(text(e)));
        state.sessionRows = saved;
        await rehydrate(); await sleep(150);
        listed = rowsNow().length;
        /* Taken out on another device: it is in, and a read made after that does not hold it, so it goes. */
        state.sessionRows = [];
        await rehydrate(); await sleep(150);
        elsewhere = rowsNow().length === 0;
        state.sessionRows = saved;
        await rehydrate(); await sleep(150);
        const mark2 = since();
        $$('.extra-rm', rowsNow()[0]).find((b) => /edit/i.test(text(b)))?.click(); await sleep(100);
        $$('.extra-rm', rowsNow()[0]).find((b) => /take it out/i.test(text(b)))?.click(); await sleep(300);
        removed = mark2().filter((c) => c.body?.removeOffPlan).map((c) => c.body.removeKey);
        /* The read still holds it (its delete may be on the way): it does not come back. */
        await rehydrate(); await sleep(150);
        listed = listed === 1 && rowsNow().length === 0 ? 1 : -1;
      } finally { state.sessionRows = null; }
      const box = boxNow();
      type($('.extra-name', box), ''); $$('.extra-num', box).forEach((i) => type(i, ''));
      return { pass: sameKey && timed && listed === 1 && elsewhere && removed.length === 1 && removed[0] === key, detail: { sameKey, timed, listed, elsewhere, removed: removed.length, posts: sent.length } };
    },

    /* ONE DRAFT IS ONE NOTE (2026-12-21). Refused, it stays in the box and in the queue; saving it again used to
       put it in twice. The same words, or more after them, keep the key; other words are another note. */
    async oneDraftIsOneNote() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const save = async () => { $$('.note-actions .btn').find((b) => /save note/i.test(text(b)))?.click(); await sleep(250); };
      const mark = since();
      const notes = () => mark().filter((c) => c.url.includes('/gym/api/note'));
      state.mode = 'offline';
      type($('.note-box'), 'probe draft'); await sleep(50); await save(); await save();
      type($('.note-box'), 'probe draft and more'); await sleep(50); await save();
      type($('.note-box'), 'something else'); await sleep(50); await save();
      state.mode = 'ok';
      const keys = notes().map((c) => c.body.clientKey);
      const waiting = queuedKeys('note:').length;
      const mark2 = since();
      await drain();
      const landed = mark2().filter((c) => c.url.includes('/gym/api/note')).map((c) => c.body.body);
      const emptied = $('.note-box').value === '';
      type($('.note-box'), '');
      return {
        pass: keys.length === 4 && !!keys[0] && keys[0] === keys[1] && keys[1] === keys[2] && keys[3] !== keys[0]
          && waiting === 2 && landed.length === 2 && landed.includes('probe draft and more') && landed.includes('something else') && emptied,
        detail: { keys, waiting, landed, emptied },
      };
    },

    /* WHAT WAITS GOES OUT WHEN THE SIGNAL IS BACK, with no tap (2026-12-21). Never a Finish: he may have gone on. */
    async whatWaitsGoesOutWhenTheSignalIsBack() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      state.mode = 'offline';
      type(w, '71'); blur(w);
      const said = !!(await waitFor(() => $('.save-blocked'), 2000));
      state.mode = 'ok';
      const mark = since();
      window.dispatchEvent(new Event('online'));
      const gone = !!(await waitFor(() => (!$('.save-blocked') ? true : null), 3000));
      const sent = mark().map((c) => [c.url.replace(/^.*api/, ''), c.body?.weight]);
      type(w, was); blur(w); await sleep(300);
      return { pass: said && gone && sent.length === 1 && sent[0][1] === 71, detail: { said, gone, sent } };
    },

    /* ---- the outbox, 2026-12-21: each of these lost something he wrote, reproduced by an adversary ---- */

    /* A LATE FAILURE NEVER PUTS OLD WORDS BACK. The first send hung, he added words and saved again, the first
       failed and was queued, the second landed, and the retry sent the OLD text over the new note. The same with
       a set: weight, reps, tick are three sends on one key, and "60, no reps" went over "60 x 8". */
    async aLateFailureNeverPutsOldWordsBack() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const save = () => $$('.note-actions .btn').find((b) => /save note/i.test(text(b)))?.click();
      const mark = since();
      state.plan.push({ route: '/gym/api/note', delay: 500, net: true });
      type($('.note-box'), 'probe old'); await sleep(50); save(); await sleep(80);
      type($('.note-box'), 'probe old and new'); await sleep(50); save(); await sleep(900);
      window.dispatchEvent(new Event('online')); await sleep(500);
      const notes = mark().filter((c) => c.url.includes('/gym/api/note')).map((c) => c.body.body);
      const c = weightedCard();
      const [w, r] = firstInputs(c);
      const was = [w.value, r.value];
      const mark2 = since();
      state.plan.push({ route: '/gym/api/set', delay: 500, net: true });
      type(w, '64'); blur(w); await sleep(60); type(r, '7'); blur(r); await sleep(900);
      window.dispatchEvent(new Event('online')); await sleep(500);
      const sets = mark2().filter((x) => x.url.includes('/gym/api/set')).map((x) => [x.body.weight, x.body.reps]);
      type(w, was[0]); blur(w); type(r, was[1]); blur(r); await sleep(300);
      type($('.note-box'), '');
      const last = sets.at(-1) ?? [];
      return { pass: notes.at(-1) === 'probe old and new' && last[0] === 64 && last[1] === 7 && !$('.save-blocked'), detail: { notes, sets } };
    },

    /* KEPT FROM THE TAP, not from the failure: a send that hangs on a dead connection was nowhere, so closing
       the page lost it. Gone from the device once it lands. */
    async everyWriteIsKeptFromTheTap() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const box = $$('.extra-box').find((b) => /did something else/i.test(text($('.section-label', b)) ?? ''));
      const [wt, rp] = $$('.extra-num', box);
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      state.plan.push({ route: '/gym/api/set', delay: 700 }, { route: '/gym/api/set', delay: 700 }, { route: '/gym/api/note', delay: 700 });
      type(w, '66'); blur(w);
      type($('.extra-name', box), 'Probe Kept'); type(wt, '15'); type(rp, '5'); await sleep(60);
      $$('button', box).find((b) => /add set/i.test(text(b)))?.click();
      type($('.note-box'), 'probe kept'); await sleep(50);
      $$('.note-actions .btn').find((b) => /save note/i.test(text(b)))?.click(); await sleep(100);
      const during = ['set:', 'extra:', 'note:'].map((p) => queuedKeys(p).length);
      const quiet = !$('.save-blocked');
      await sleep(1100);
      const after = queuedKeys('').length;
      type(w, was); blur(w); type($('.extra-name', box), ''); type(wt, ''); type(rp, ''); await sleep(250);
      return { pass: during.every((n) => n === 1) && quiet && after === 0, detail: { during, quiet, after } };
    },

    /* NO ANSWER IS SAID TOO. A request on a dead connection hung for minutes with the set drawn as logged. */
    async anAnswerThatNeverComesIsSaid() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      const real = AbortSignal.timeout; let asked = null;
      AbortSignal.timeout = (ms) => { asked = ms; return real.call(AbortSignal, 400); };
      let said = '';
      try {
        state.plan.push({ route: '/gym/api/set', hang: true });
        type(w, '67'); blur(w);
        await waitFor(() => $('.save-blocked'), 1500);
        said = text($('.save-blocked')) ?? '';
      } finally { AbortSignal.timeout = real; }
      const mark = since();
      await drain();
      const again = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body.weight);
      type(w, was); blur(w); await sleep(250);
      return { pass: /did not answer/i.test(said) && /1 set waiting/.test(said) && asked >= 8000 && asked <= 30000 && again.includes(67), detail: { said, asked, again } };
    },

    /* TWO TABS OF THE PAGE SHARE THE DEVICE. One rewrote the whole stored queue and erased what the other had
       waiting. A number tapped later in the other tab is the one sent. One tapped EARLIER is not, though it is what
       the device holds. And a set whose copy is gone from the device is still sent: the page took that for "the
       other tab landed it" and dropped it, and a wiped storage looks the same. The server knows which tap is newer. */
    async anotherTabsWaitingSetsAreLeftAlone() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const theirs = { key: 'set:2031-01-01:probe:0', url: '/gym/api/set', body: { date: '2031-01-01', weight: 1 } };
      localStorage.setItem('gym:queue:2031-01-01', JSON.stringify([theirs]));
      localStorage.setItem('gym:out:' + theirs.key, JSON.stringify(theirs));
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      const fail = async (v) => { state.mode = 'offline'; type(w, v); blur(w); await waitFor(() => $('.save-blocked'), 1500); await sleep(100); state.mode = 'ok'; };
      const mine = () => Object.keys(localStorage).find((k) => k.startsWith('gym:out:set:') && k !== 'gym:out:' + theirs.key);
      let kept = false; let newer = []; let older = []; let gone = [];
      try {
        await fail('68');
        const k = mine();
        if (k) {
          const online = async () => { const m = since(); window.dispatchEvent(new Event('online')); await waitFor(() => !$('.save-blocked'), 2000); await sleep(100); return m().map((c) => c.body?.weight); };
          const other = (weight, ms) => {
            const p = JSON.parse(localStorage.getItem(mine())); const at = Date.now() + ms;
            localStorage.setItem(mine(), JSON.stringify({ ...p, at, body: { ...p.body, weight, loggedAt: new Date(at).toISOString() } }));
          };
          other(69, 0);
          newer = await online();
          await fail('70'); other(50, -60_000);
          older = await online();
          for (const x of Object.keys(localStorage).filter((x) => x.startsWith('gym:out:set:') && x !== 'gym:out:' + theirs.key)) localStorage.removeItem(x);
          await fail('71'); localStorage.removeItem(mine());
          gone = await online();
        } else await drain();
        kept = !!localStorage.getItem('gym:queue:2031-01-01') && !!localStorage.getItem('gym:out:' + theirs.key);
      } finally {
        localStorage.removeItem('gym:queue:2031-01-01'); localStorage.removeItem('gym:out:' + theirs.key);
      }
      type(w, was); blur(w); await sleep(300); await drain();
      const is = (a, v) => a.length === 1 && a[0] === v;
      return { pass: kept && is(newer, 69) && is(older, 70) && is(gone, 71), detail: { kept, newer, older, gone } };
    },

    /* A DEVICE THAT STOPS TAKING WRITES (a full disk) KEPT THE OLDER NUMBER, and what is kept counts as the newest:
       the retry sent it, and it would have replayed after a reload too. */
    async aFullDeviceNeverSendsTheOlderNumber() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      const real = Storage.prototype.setItem;
      state.mode = 'offline';
      let sent = []; let said = '';
      try {
        type(w, '72'); blur(w); await waitFor(() => $('.save-blocked'), 1500);
        Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('gym:out:')) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
        type(w, '73'); blur(w); await sleep(300);
        said = text($('.save-blocked')) ?? '';
        state.mode = 'ok';
        const mark = since();
        window.dispatchEvent(new Event('online')); await waitFor(() => !$('.save-blocked'), 2000); await sleep(150);
        sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body.weight);
      } finally { Storage.prototype.setItem = real; state.mode = 'ok'; }
      const left = queuedKeys('set:').length;
      type(w, was); blur(w); await sleep(250); await drain();
      return { pass: sent.length === 1 && sent[0] === 73 && left === 0 && /stays on this screen/i.test(said), detail: { sent, left, said } };
    },

    /* THE PHONE'S CLOCK STEPS BACK (it sets itself from the network) between the weight and the reps. The reps read
       as the older tap: not kept, and the kept half went over the set (adversary, third round, 2026-12-21). */
    async aClockThatStepsBackLosesNothing() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const [w, r] = firstInputs(weightedCard());
      const was = [w.value, r.value];
      const real = Date.now;
      let kept = null; let sent = []; let shown = '';
      state.mode = 'offline';
      try {
        type(w, '60'); blur(w); await sleep(200);
        Date.now = () => real.call(Date) - 30_000;
        type(r, '8'); blur(r); await sleep(200);
        const b = queuedWrites('set:')[0]?.body; kept = b && [b.weight, b.reps];
        state.mode = 'ok';
        const mark = since();
        window.dispatchEvent(new Event('online')); await waitFor(() => !$('.save-blocked'), 2000); await sleep(150);
        type(w, '61'); blur(w); await sleep(250);
        sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
        shown = [w.value, r.value].join('x');
      } finally { Date.now = real; state.mode = 'ok'; }
      type(w, was[0]); blur(w); type(r, was[1]); blur(r); await sleep(300); await drain();
      const times = sent.map((b) => Date.parse(b.loggedAt));
      return {
        pass: String(kept) === '60,8' && sent.length === 2 && String([sent[0].weight, sent[0].reps]) === '60,8' && sent[1].weight === 61 && times[1] > times[0] && shown === '61x8',
        detail: { kept, sent: sent.map((b) => [b.weight, b.reps, b.loggedAt]), shown },
      };
    },

    /* A NOTE THAT LANDED IS CLOSED. The next one starting with the same words was sent as more of it, and the two
       were one row. */
    async theNextNoteIsAnotherNote() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i);
      const mark = since();
      for (const v of ['probe knee', 'probe knee again']) {
        type($('.note-box'), v); await sleep(50);
        $$('.note-actions .btn').find((b) => /save note/i.test(text(b)))?.click(); await sleep(300);
      }
      const keys = mark().filter((c) => c.url.includes('/gym/api/note')).map((c) => c.body.clientKey);
      return { pass: keys.length === 2 && keys[0] !== keys[1], detail: { keys } };
    },

    /* A BOX THAT DID NOT LOAD IS NOT AN EMPTY SET. After a failed read the boxes are empty and open, and a number
       typed in one replaced the set saved there. It goes out as "only if nothing is there" now. */
    async aBoxThatDidNotLoadNeverOverwrites() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      state.sessionFail = true;
      let sent = []; let failed = false; let under = null;
      try {
        await openTab(/^lower 3$/i); await openTab(/^upper 2$/i);
        failed = !!$('.read-failed');
        const row = $$('.ex[data-slot]').flatMap((c) => $$('.set-row', c)).reverse()
          .find((x) => { const [a, b] = $$('input', x); return a && b && !a.disabled && a.value === '' && b.value === ''; });
        const [, r] = $$('input', row);
        const mark = since();
        type(r, '9'); blur(r); await sleep(300);
        sent = mark().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
        type(r, ''); blur(r); await sleep(200);
        /* A WEIGHT ALONE WAITS FOR ITS REPS. Sent on its own it was refused, the box turned into the saved 60 x 8
           under his finger, he typed his 5, and "60 x 5" was handed back as his numbers: a set he never did. */
        /* From the bottom too: a set an earlier case saved and emptied is one the page does know. */
        const row2 = $$('.ex[data-slot]').flatMap((c) => $$('.set-row', c)).reverse()
          .find((x) => { const [a, b] = $$('input', x); return a && b && x !== row && !a.disabled && a.value === '' && b.value === ''; });
        const [w2, r2] = $$('input', row2);
        state.plan.push({ route: '/gym/api/set', status: 409, json: { ok: false, held: { weight: 60, reps: 8 } } });
        type($('.quick-box'), '');
        const mark2 = since();
        type(w2, '70'); blur(w2); await sleep(300);
        const early = mark2().filter((c) => c.url.includes('/gym/api/set')).length;
        const waits = [w2.value, r2.value].join('x');
        type(r2, '5'); blur(r2); await sleep(300);
        const b = mark2().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body);
        /* The quick log cannot add anything until the sets have loaded, and a reload empties it: written down. */
        const notes = () => mark2().filter((c) => c.url.includes('/gym/api/note')).map((c) => c.body.body);
        const his = notes().length === 1 && /70 kg x 5/.test(notes()[0]) && $('.quick-box').value === '' && /in your notes/i.test(text($('.save-blocked')) ?? '');
        const shows = [w2.value, r2.value].join('x');
        /* The box holds the saved set now. Typing in it is still no permission to change it, and the mix of the
           two is nobody's set: refused again, it is not handed back. */
        state.plan.push({ route: '/gym/api/set', status: 409, json: { ok: false, held: { weight: 60, reps: 8 } } });
        type(r2, '6'); blur(r2); await sleep(300);
        const c3 = mark2().filter((c) => c.url.includes('/gym/api/set')).map((c) => c.body).at(-1);
        const mixed = [c3?.reps, c3?.ifEmpty, notes().length === 1];
        /* REPS ALONE, the same as the saved ones: another set of 8 he did. The box turned into the saved 60 x 8 and
           nothing was said. */
        await drain();
        const row3 = $$('.ex[data-slot]').flatMap((c) => $$('.set-row', c)).reverse()
          .find((x) => { const [a, c] = $$('input', x); return a && c && x !== row && x !== row2 && !a.disabled && a.value === '' && c.value === ''; });
        const [, r3] = $$('input', row3);
        const mark3 = since();
        state.plan.push({ route: '/gym/api/set', status: 409, json: { ok: false, held: { weight: 60, reps: 8, done: true } } });
        type(r3, '8'); blur(r3); await sleep(300);
        const repsAlone = !!$('.save-blocked') && mark3().some((c) => c.url.includes('/gym/api/note'));
        under = { early, waits, sent: b.map((x) => [x.weight, x.reps, x.ifEmpty]), his, shows, mixed, repsAlone };
      } finally { state.sessionFail = false; type($('.quick-box'), ''); await drain(); await rehydrate(); }
      return { pass: failed && sent.length === 1 && sent[0].ifEmpty === true && under?.early === 0 && under.waits === '70x'
        && JSON.stringify(under.sent) === '[[70,5,true]]' && under.his && under.shows === '60x8' && JSON.stringify(under.mixed) === '[6,true,true]' && under.repsAlone, detail: { failed, sent: sent.map((x) => [x.reps, x.ifEmpty]), under } };
    },

    /* A REFUSAL STAYS UNTIL HE HAS READ IT. The next set that landed took the notice away, and nothing on the
       screen said that one was not saved (adversary, 2026-12-21). It waits under a "no signal" notice too. */
    async aRefusalStaysUntilHeTapsIt() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const [w] = firstInputs(weightedCard());
      const was = w.value;
      const said = () => text($('.save-blocked')) ?? '';
      state.plan.push({ route: '/gym/api/set', status: 409, json: { ok: false, held: { weight: 61, reps: 9, done: false } } });
      type(w, '120'); blur(w); await sleep(250);
      /* The tick shown is the saved one too. */
      const first = /already holds/i.test(said()) && !$('.done-toggle', $('.set-row', weightedCard())).classList.contains('on');
      type(w, '62'); blur(w); await sleep(250);
      const afterAnother = /already holds/i.test(said());
      state.mode = 'offline'; type(w, '63'); blur(w); await sleep(250);
      const waiting = /never reached/i.test(said());
      state.mode = 'ok'; window.dispatchEvent(new Event('online')); await sleep(400);
      const again = /already holds/i.test(said());
      const ok = $$('.save-blocked button').find((b) => /^ok$/i.test(text(b)));
      ok?.click(); await sleep(250);
      const gone = !$('.save-blocked');
      type($('.quick-box'), ''); type(w, was); blur(w); await sleep(250); await drain();
      return { pass: first && afterAnother && waiting && again && !!ok && gone, detail: { first, afterAnother, waiting, again, ok: !!ok, gone } };
    },

    /* WHAT LANDED WHILE THE SETS WERE BEING READ WINS OVER THE ANSWER. The read takes its picture, the set lands,
       the read answers without it: the box was empty over a saved set, and the next number typed replaced it. */
    async aSetThatLandsDuringTheReadStays() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const card = weightedCard();
      const slot = card.dataset.slot;
      const [w, r] = firstInputs(card);
      const was = [w.value, r.value];
      type(w, '60'); blur(w); await sleep(250);
      const row = { exercise_id: card.dataset.eff, exercise_name: 'x', set_idx: 1, weight: 60, reps: null, done: false, swapped_from: null, off_plan: false, fill_for: null };
      state.sessionRows = [row]; state.sessionDelay = 700;
      let shown = null; let sentAgain = null;
      try {
        state.plan.push({ route: '/gym/api/set', delay: 350 });
        type(r, '13'); blur(r);
        $$('.tab').find((x) => /^lower 3$/i.test(text(x))).click(); await sleep(20);
        $$('.tab').find((x) => /^upper 2$/i.test(text(x))).click();
        await sleep(60); await settled(); await sleep(150);
        const [w2, r2] = firstInputs(cardBySlot(slot));
        shown = [w2.value, r2.value].join('x');
        /* And the page knows it is saved: leaving the box as it is sends nothing. */
        const mark = since();
        r2.focus(); blur(r2); await sleep(200);
        sentAgain = mark().filter((c) => c.url.includes('/gym/api/set')).length;
      } finally { state.sessionRows = null; state.sessionDelay = 0; }
      const [w3, r3] = firstInputs(cardBySlot(slot));
      type(w3, was[0]); blur(w3); type(r3, was[1]); blur(r3); await sleep(300); await drain();
      return { pass: shown === '60x13' && sentAgain === 0, detail: { shown, sentAgain } };
    },

    /* WORDS ADDED WHILE A CARD'S NOTE IS BEING SENT STAY. The box closed on landing and took them with it, and
       a kind he had chosen on the next card was cleared. */
    async wordsAddedWhileACardNoteIsSentStay() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const toggles = $$('.exnote-toggle');
      const cardA = toggles[0].closest('.ex').dataset.slot; const cardB = toggles[1].closest('.ex').dataset.slot;
      const toggle = (slot) => $('.exnote-toggle', cardBySlot(slot)).click();
      const send = () => $$('.exnote-actions button').find((b) => /^send$/i.test(text(b))).click();
      if ($('.exnote-open')) { $$('.exnote-actions button').find((b) => /cancel/i.test(text(b)))?.click(); await sleep(100); }
      toggle(cardA); await sleep(150);
      state.plan.push({ route: '/gym/api/note', delay: 400 });
      type($('.exnote-box'), 'probe sent'); await sleep(50); send(); await sleep(80);
      type($('.exnote-box'), 'probe sent plus more'); await sleep(700);
      const stayed = $('.exnote-box')?.value === 'probe sent plus more';
      /* Sent again and he moves to another card while it is on its way: that card keeps its kind and words. */
      state.plan.push({ route: '/gym/api/note', delay: 400 });
      if (!$('.exnote-box')) { toggle(cardA); await sleep(150); type($('.exnote-box'), 'probe sent plus more'); await sleep(50); }
      send(); await sleep(60);
      toggle(cardB); await sleep(150);
      const kind = () => $$('.exnote-kinds button, .exnote-open [aria-pressed]', cardBySlot(cardB));
      const chip = kind()[0]; chip?.click(); await sleep(50);
      type($('.exnote-box'), 'probe other card'); await sleep(700);
      const other = $('.exnote-box')?.value === 'probe other card' && kind().some((b) => b.getAttribute('aria-pressed') === 'true' || b.classList.contains('on'));
      type($('.exnote-box'), ''); $$('.exnote-actions button').find((b) => /cancel/i.test(text(b)))?.click(); await sleep(150);
      toggle(cardA); await sleep(150);
      const cleared = $('.exnote-box')?.value === '';
      $$('.exnote-actions button').find((b) => /cancel/i.test(text(b)))?.click(); await sleep(100);
      return { pass: stayed && other && cleared, detail: { stayed, other, cleared, kinds: kind().length } };
    },

    /* A FAILED PLAN READ IS SAID, with a way to try again. It was swallowed: no weight on any card, no reason. */
    async aFailedPlanReadIsSaidAndRetried() {
      await openTab(/^upper 2$/i);
      state.planFail = true;
      let said = false; let back = false;
      try {
        await openTab(/^lower 3$/i);
        said = !!(await waitFor(() => $('.plan-failed'), 2000));
        state.planFail = false;
        $$('.plan-failed button')[0]?.click();
        back = !!(await waitFor(() => (!$('.plan-failed') && $('.ex-suggest') ? true : null), 5000));
      } finally { state.planFail = false; }
      return { pass: said && back, detail: { said, back } };
    },

    /* THE REST TIMER RINGS AND KEEPS THE SCREEN ON, like the Home and Stations clocks. The sound is handed
       to the browser when the rest starts, so it plays with the page behind another app. */
    async theRestTimerRingsAndKeepsTheScreenOn() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      await drain();
      await openTab(/^upper 2$/i); await dismissTimer();
      const realAC = window.AudioContext;
      const lockDesc = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
      const heard = { starts: [], closed: 0, asked: 0, released: 0 };
      window.AudioContext = class {
        currentTime = 0; destination = {};
        createOscillator() { return { frequency: { value: 0 }, connect: (x) => x, start: (t) => heard.starts.push(t), stop: () => {}, onended: null }; }
        createGain() { return { gain: { value: 0 }, connect: (x) => x }; }
        resume() { return Promise.resolve(); }
        close() { heard.closed++; return Promise.resolve(); }
      };
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { heard.asked++; return { release: async () => { heard.released++; } }; } } });
      let shown = null;
      try {
        const c = weightedCard();
        const [w, r] = firstInputs(c);
        type(w, '20'); type(r, '8'); await sleep(50);
        const tick = $$('.done-toggle', c).find((d) => !d.classList.contains('on'));
        tick?.click(); await sleep(300);
        shown = text($('.timer-time'));
        await dismissTimer(); await sleep(200);
      } finally {
        window.AudioContext = realAC;
        if (lockDesc) Object.defineProperty(navigator, 'wakeLock', lockDesc); else delete navigator.wakeLock;
      }
      return { pass: heard.starts.length >= 1 && heard.starts.every((t) => t >= 30) && heard.closed === 1 && heard.asked >= 1 && heard.released === heard.asked, detail: { ...heard, shown } };
    },

    /* EXACTLY ONE LANDED FINISH across a full run, since 2026-09-27. It passed on any number of posts
       as long as their bodies matched, so a finish sent three times read green. Refused attempts
       (401, 409, no network) are counted separately: they are the tests above doing their job.
       Meaningful only after unlockingFlushesEverythingAndFinishes, which is the one test that lands
       a finish; run by name alone it reports 0 and fails. */
    async finishPostsExactlyOnce() {
      const all = finishes();
      const landed = all.filter((c) => c.status === 200);
      return {
        pass: landed.length === 1,
        detail: { landedFinishes: landed.length, attempts: all.length, bodies: landed.map((c) => c.body) },
      };
    },

    /* HOME (2026-12-20). Every routine shows its moves; a set goes out under the free day with an hm- id
       and no weight; taking it back asks for that same set; and none of it reaches a gym-day tab. */
    async homeLogsApartFromTheGymWeek() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'ok';
      const was = $('.tab.on');
      $$('.tab').find((t) => /^home$/i.test(text(t)))?.click();
      const root = await waitFor(() => $('.home-tab'));
      if (!root) return { pass: false, detail: 'no Home tab' };
      const noCards = $$('.ex').length === 0;
      const routines = $$('.home-tab .st-choice .st-opt');
      const movesPer = [];
      for (const r of routines) { r.click(); await sleep(150); movesPer.push($$('.home-tab [data-move]').length); }
      routines[0].click(); await sleep(150);
      const card = $('.home-tab [data-move="hm-push-up"]');
      const box = card.querySelector('input');
      const from = state.calls.length;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, '9');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(100);
      card.querySelector('.extra-row .btn').click();
      await sleep(300);
      const sent = state.calls.slice(from).filter((c) => /api\/set/.test(c.url)).map((c) => c.body);
      const saved = /Saved: 9/.test(text(card));
      const rests = /^Rest/.test(text($('.home-tab .st-phase') ?? document.createElement('i')));
      card.querySelector('.extra-rm')?.click();
      await sleep(400);
      const undo = state.calls.slice(from).filter((c) => /api\/set/.test(c.url)).map((c) => c.body).find((b) => b?.removeOffPlan);
      const gone = !/Saved:/.test(text(card));
      /* A gym day whose date holds a home set and a real extra lift: the extra shows, the home set does not. */
      const row = { set_idx: 1, done: true, swapped_from: null, off_plan: true, fill_for: null, day: 'free', logged_at: new Date().toISOString() };
      state.sessionRows = [
        { ...row, exercise_id: 'hm-push-up', exercise_name: 'Home fixture', weight: null, reps: 9 },
        { ...row, exercise_id: 'probe-extra', exercise_name: 'Extra fixture', weight: 20, reps: 10 },
      ];
      let clean = false;
      try {
        $$('.tab').find((t) => t !== was && !/free|home|stations/i.test(text(t)))?.click();
        await waitFor(() => (/Extra fixture/.test(document.body.innerText) ? true : null));
        clean = /Extra fixture/.test(document.body.innerText) && !/Home fixture/.test(document.body.innerText) && !$('.home-tab');
      } finally { state.sessionRows = null; }
      was?.click(); await settled(); await sleep(200);
      const b = sent[0] ?? {};
      return {
        pass: noCards && routines.length === 3 && movesPer.every((n) => n > 0) && sent.length === 1
          && b.day === 'free' && b.exerciseId === 'hm-push-up' && b.reps === 9 && b.weight === null && b.offPlan === true
          && saved && rests && !!undo && undo.exerciseId === 'hm-push-up' && !!b.clientKey && undo.removeKey === b.clientKey && gone && clean,
        detail: { noCards, movesPer, sent, saved, rests, undo, gone, clean },
      };
    },

    /* LAST ON PURPOSE: it finishes a second day. Two 2026-12-04 fixes. "Session saved" belonged to the
       page, so another day of the same date showed it with no Finish button; it is per day now. And the
       ending shown is the one the server KEPT (a repeat finish keeps the first): the fake server answers
       "finished" to a press of "Ran out of time", and the page must not say "Cut short". */
    async anotherDayHasItsOwnFinishAndShowsTheKeptEnding() {
      if (!state.patched) return { pass: false, detail: 'fetch not patched' };
      state.mode = 'ok';
      const savedHere = /session saved/i.test(document.body.innerText);
      const tab = $$('.tab').find((t) => !t.classList.contains('on') && !/free|home|stations/i.test(text(t)));
      if (!tab) return { pass: false, detail: 'no other day tab' };
      tab.click();
      const btn = await waitFor(() => $$('button.ghost').find((b) => /ran out of time/i.test(text(b))));
      const offeredFinish = !!btn && !/session saved/i.test(document.body.innerText);
      if (!btn) return { pass: false, detail: { savedHere, offeredFinish } };
      state.plan.push({ route: '/gym/api/finish', status: 200, json: { ok: true, updated: 1, status: 'finished' } });
      btn.click();
      const saved = await waitFor(() => (/session saved/i.test(document.body.innerText) ? true : null));
      const cutShortShown = /cut short\./i.test(document.body.innerText);
      /* Every day tab, read once: only the two finished in this run (this one and the one
         finishPostsExactlyOnce finished) may say saved; the rest still offer their own Finish. */
      const states = {};
      for (const t of $$('.tab').filter((x) => !/free|home|stations/i.test(text(x)))) {
        t.click();
        await sleep(500);
        states[text(t)] = /session saved/i.test(document.body.innerText) ? 'saved' : $$('button.ghost').some((b) => /ran out of time/i.test(text(b))) ? 'finish' : 'neither';
      }
      const savedCount = Object.values(states).filter((s) => s === 'saved').length;
      const thirdOffers = savedCount <= 2 && Object.values(states).includes('finish') && !Object.values(states).includes('neither');
      return {
        pass: offeredFinish && !!saved && !cutShortShown && thirdOffers !== false,
        detail: { savedHere, offeredFinish, saved: !!saved, cutShortShown, thirdOffers, states, tab: text(tab) },
      };
    },

    /* AFTER A RELOAD A FINISHED DAY STILL READS FINISHED (2026-12-21). The page kept that in memory only, so
       it offered Finish again over a saved session. Last of all: it marks a day saved for the page's life. */
    async aFinishedDayStaysFinishedAfterAReload() {
      const KEY = { 'lower 1': 'lo1', 'upper 1': 'up1', 'lower 2': 'lo2', 'upper 2': 'up2', 'lower 3': 'lo3' };
      const nameOf = (x) => (text(x) ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      let day = null;
      for (const x of $$('.tab').filter((y) => KEY[nameOf(y)])) {
        x.click(); await sleep(60); await settled();
        if (await waitFor(() => $$('button.ghost').some((b) => /ran out of time/i.test(text(b))), 1500)) { day = x; break; }
      }
      const lift = $('.ex')?.dataset.eff;
      if (!day || !lift) return { pass: false, detail: 'no day left that this run has not finished' };
      const other = $$('.tab').find((x) => x !== day && KEY[nameOf(x)]);
      other.click(); await sleep(60); await settled();
      state.sessionRows = [{ exercise_id: lift, exercise_name: 'x', set_idx: 1, weight: 60, reps: 8, done: true, swapped_from: null, off_plan: false, fill_for: null, day: KEY[nameOf(day)], logged_at: new Date().toISOString() }];
      state.sessionFinished = [{ day: KEY[nameOf(day)], status: 'cutshort' }];
      let saved = false; let short = false;
      try {
        day.click(); await sleep(60); await settled();
        saved = !!(await waitFor(() => (/session saved/i.test(document.body.innerText) ? true : null), 2000));
        short = /cut short\./i.test(document.body.innerText);
      } catch { /* judged below */ }
      /* AND A SET DONE AFTER IT OPENS IT AGAIN (adversary, 2026-12-21), or he could never finish what he went
         back to: on 11-22 he finished at 10:10 and logged three pulldown sets at 10:25. With no signal, so the
         set waits and the server still says finished: a look at another tab must not close the day again. */
      state.mode = 'offline';
      const tick = $$('.done-toggle', weightedCard()).find((d) => !d.classList.contains('on'));
      const [w2, r2] = $$('input', tick.closest('.set-row'));
      type(w2, '20'); type(r2, '8'); await sleep(50); tick.click(); await sleep(400);
      other.click(); await sleep(60); await settled(); day.click(); await sleep(60); await settled(); await sleep(200);
      const stays = !/session saved/i.test(document.body.innerText);
      state.mode = 'ok'; state.sessionRows = null; state.sessionFinished = null;
      await drain();
      const mark = since();
      const cut = $$('button.ghost').find((b) => /ran out of time/i.test(text(b)));
      const reopened = !!cut && !/session saved/i.test(document.body.innerText);
      cut?.click(); await sleep(500);
      const posted = mark().filter((c) => c.url.includes('/gym/api/finish')).length;
      await dismissTimer();
      return { pass: saved && short && stays && reopened && posted === 1, detail: { day: text(day), saved, short, stays, reopened, posted } };
    },
  };

  const NEEDS_RELOAD = new Set([
    'swapSurvivesReload:before', 'swapSurvivesReload:after',
    'queueSurvivesReload:before', 'queueSurvivesReload:after',
  ]);

  /* CAN THIS PAGE EVEN PRODUCE A BLUR? Asked before any test runs, and the answer is measured, not
   * assumed.
   *
   * Chrome does not dispatch focus or blur for a document that lacks system focus. A driver that
   * opens a background tab therefore gets a page where `el.focus()` still moves
   * `document.activeElement`, so everything LOOKS focused, but no `focusout` is ever emitted,
   * React's delegated `onBlur` never runs, and every test that types into a set records zero
   * writes. That is indistinguishable from an app that has stopped saving.
   *
   * It cost this project a week. Five tests were reported as failing on a clean HEAD on 2026-08-21,
   * were written into a handoff as "the repo's only interaction test is dark on the write path",
   * and were queued as their own session. The app was correct the whole time. With focus emulation
   * on, all 22 pass.
   *
   * So the class is eliminated rather than documented: a harness that cannot blur REFUSES TO RUN.
   * The alternative, a note in the header telling the next driver to remember, is exactly the kind
   * of rule HOODII/.agents/ENGINEERING.md records as never having held.
   *
   * The check is empirical and not `document.hasFocus()`, because hasFocus reports the document and
   * this needs to know about the EVENT, which is the thing the tests actually depend on. */
  async function canBlur() {
    const probeInput = document.createElement('input');
    probeInput.setAttribute('aria-hidden', 'true');
    probeInput.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
    document.body.appendChild(probeInput);
    let sawFocusOut = false;
    const onFocusOut = () => { sawFocusOut = true; };
    probeInput.addEventListener('focusout', onFocusOut);
    try {
      probeInput.focus();
      probeInput.blur();
      await sleep(60);
    } finally {
      probeInput.removeEventListener('focusout', onFocusOut);
      probeInput.remove();
    }
    return { ok: sawFocusOut, hasFocus: document.hasFocus() };
  }

  async function run(only) {
    install();
    const focus = await canBlur();
    if (!focus.ok) {
      /* Returned in the same shape as a result set so a driver that only prints the JSON still
         shows it, and `ran: 0` so nothing can read this as a pass. */
      return JSON.stringify({
        ran: 0,
        failed: ['HARNESS: this page cannot fire blur'],
        refusedToRun:
          'focus()+blur() on a scratch input produced no focusout event, so React onBlur will never fire and every ' +
          'write-path test would report zero writes and look like an app bug. The page does not have system focus. ' +
          'Fix the DRIVER, not the app: over CDP send Emulation.setFocusEmulationEnabled {enabled:true} (or ' +
          'Page.bringToFront) before navigating. With agent-browser, use a visible session and keep its window ' +
          'frontmost. Verified 2026-08-21: 5 failed without it, 0 failed with it, same build.',
        documentHasFocus: focus.hasFocus,
        totalWritesIntercepted: state.calls.length,
      });
    }
    const names = only ? [only] : Object.keys(tests).filter((n) => !NEEDS_RELOAD.has(n));
    const out = {};
    for (const n of names) {
      try {
        await settled();
        out[n] = await tests[n]();
      } catch (e) {
        out[n] = { pass: false, detail: { threw: String(e && e.stack ? e.stack.split('\n')[0] : e) } };
      }
    }
    /* Nothing this run queued may outlive it: the next load of /gym in this browser would replay it,
       and a load the driver did not stub would send it to the real store. The :before half of the
       reload pair is the one exception, because its whole point is a queue that survives. */
    if (only !== 'queueSurvivesReload:before') clearQueueKeys();
    const failed = Object.entries(out).filter(([, v]) => !v.pass).map(([k]) => k);
    return JSON.stringify({
      ran: names.length,
      failed,
      skippedNeedsReload: only ? [] : [...NEEDS_RELOAD],
      results: out,
      totalWritesIntercepted: state.calls.length,
    });
  }

  window.__probe = { install, run, canBlur, tests, state, clearQueueKeys, helpers: { type, blur, text, card, cardNames, waitFor, sleep, settled, drain, $, $$ } };
  return install();
})();
