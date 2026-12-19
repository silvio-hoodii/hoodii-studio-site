'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SaveBlocked from '@/components/SaveBlocked';
import {
  BAR, LEVELS, blocked, caveats, low, shows,
  type Drink, type Facts, type Level, type Levels, type Verdict,
} from '@/lib/bar/content';
import type { Pour } from '@/lib/bar/db';

/* The home bar, used on his phone while serving (his words, 12-18: "I'll just be using that from
 * now on"; "put the recipes on top ... I don't remember how much whiskey, so I have to scroll up").
 * Chosen 2026-12-19 from three mockups after a blind task test: a menu, then the whole recipe on
 * one screen (amounts stay in view mid-shake), timers that keep running when he scrolls, and bottle
 * answers that change what the menu offers. Every recipe word comes from content/bar/bar.json. */

type Tab = 'drinks' | 'tonight' | 'bottles' | 'howto';
const TABS: { id: Tab; label: string }[] = [
  { id: 'drinks', label: 'Drinks' },
  { id: 'tonight', label: 'Tonight' },
  { id: 'bottles', label: 'Bottles' },
  { id: 'howto', label: 'How to' },
];
const VERDICT_LABEL: Record<Verdict, string> = { liked: 'Liked', ok: 'OK', no: 'Not again' };
const EGG_WARN = BAR.howto.find((h) => h.id === 'egg')?.warn ?? '';

/** **bold** markup from bar.json. */
function Rich({ text }: { text: string }) {
  const parts = text.split('**');
  return <>{parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>))}</>;
}

/* A party runs past midnight: the night is the date six hours ago, on the phone's own clock. */
function nightKey() {
  const d = new Date(Date.now() - 6 * 3600e3);
  return `bar:tonight:${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

type Op = { url: string; body: object; after?: (j: unknown) => void };
type PourFn = (drink: string, v: Verdict | null, note: string, clientId: string) => Promise<boolean>;
/** What he chose on a drink, kept while he moves between tabs. */
type View = { vi: number; done: number[] };

export default function BarClient({
  initialLevels, initialFacts, initialPours,
}: { initialLevels: Levels; initialFacts: Facts; initialPours: Pour[] }) {
  const [tab, setTab] = useState<Tab>('drinks');
  const [open, setOpen] = useState<string | null>(null);
  const [levels, setLevels] = useState<Levels>(initialLevels);
  const [facts, setFacts] = useState<Facts>(initialFacts);
  const [pours, setPours] = useState<Pour[]>(initialPours);
  const [failErr, setFailErr] = useState<string | null>(null);
  const [queued, setQueued] = useState(0);
  const [views, setViews] = useState<Record<string, View>>({});

  /* The hash keeps the open drink, so the phone's back gesture closes it instead of leaving. A drink
     opened from outside (a shortcut, a link) has no menu behind it, so its back button goes to the
     menu rather than off the site. */
  const viaApp = useRef(false);
  const openedInApp = useRef(false);
  useEffect(() => {
    const read = () => {
      const h = decodeURIComponent(location.hash.slice(1));
      openedInApp.current = viaApp.current;
      viaApp.current = false;
      if (BAR.drinks.some((d) => d.id === h)) { setOpen(h); setTab('drinks'); }
      else { setOpen(null); if (TABS.some((t) => t.id === h)) setTab(h as Tab); }
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const go = (h: string) => {
    if (location.hash !== `#${h}`) { viaApp.current = true; location.hash = h; } else window.scrollTo(0, 0);
  };
  useEffect(() => { window.scrollTo(0, 0); }, [open, tab]);

  /* WRITES: one queue, one at a time, newest per key. Sent in order so two quick taps cannot land
     reversed; a refused write stays queued (and on screen) until a retry gets it through, and a later
     success does not clear the warning while anything is still waiting. */
  const pending = useRef(new Map<string, Op>());
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const flush = useCallback((): Promise<boolean> => {
    const run = async () => {
      let err: string | null = null;
      for (const [k, op] of [...pending.current]) {
        try {
          const res = await fetch(op.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op.body) });
          if (res.ok) {
            op.after?.(await res.json());
            if (pending.current.get(k) === op) pending.current.delete(k);
            continue;
          }
          err = res.status === 401 ? 'locked' : `failed ${res.status}`;
        } catch { err = 'offline'; }
        break;
      }
      setFailErr(pending.current.size ? err ?? 'offline' : null);
      setQueued(pending.current.size);
      return pending.current.size === 0;
    };
    const p = chain.current.then(run);
    chain.current = p.catch(() => false);
    return p;
  }, []);
  const enqueue = useCallback(async (key: string, op: Op): Promise<boolean> => {
    pending.current.delete(key);
    pending.current.set(key, op);
    await flush();
    return !pending.current.has(key);
  }, [flush]);

  const setLevel = (id: string, level: Level | null) => {
    setLevels((l) => { const n = { ...l }; if (level) n[id] = level; else delete n[id]; return n; });
    void enqueue(`item:${id}`, { url: '/bar/api/item', body: { id, level } });
  };
  const setFact = (key: string, value: string | null) => {
    setFacts((f) => { const n = { ...f }; if (value) n[key] = value; else delete n[key]; return n; });
    void enqueue(`fact:${key}`, { url: '/bar/api/fact', body: { key, value } });
  };
  const addPour: PourFn = (drink, verdict, note, clientId) =>
    enqueue(`pour:${clientId}`, {
      url: '/bar/api/pour',
      body: { drink, verdict, note, clientId },
      after: (j) => {
        const p = (j as { pour?: Pour }).pour;
        if (p) setPours((ps) => [p, ...ps.filter((x) => x.id !== p.id)]);
      },
    });

  const drink = open ? BAR.drinks.find((d) => d.id === open) ?? null : null;

  return (
    <div className="bar-app">
      {failErr && <SaveBlocked err={failErr} noun="change" queued={queued} onRetry={flush} loginHref="/login?to=/bar" sticky />}
      <main className="bar-main">
        {drink ? (
          <DrinkScreen drink={drink} levels={levels} facts={facts} pours={pours.filter((p) => p.drink === drink.id)}
            view={views[drink.id] ?? { vi: 0, done: [] }}
            setView={(v) => setViews((all) => ({ ...all, [drink.id]: v }))}
            onBack={() => openedInApp.current ? history.back() : go('drinks')} onPour={addPour} />
        ) : tab === 'drinks' ? (
          <Menu levels={levels} facts={facts} onOpen={(id) => go(id)} />
        ) : tab === 'tonight' ? (
          <Tonight pours={pours} onPour={addPour} />
        ) : tab === 'bottles' ? (
          <Bottles levels={levels} facts={facts} onLevel={setLevel} onFact={setFact} />
        ) : (
          <HowTo />
        )}
      </main>
      <nav className="bar-tabs" aria-label="Bar">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={!drink && tab === t.id ? 'on' : ''}
            aria-current={!drink && tab === t.id ? 'page' : undefined} onClick={() => go(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/* ---------------------------------------------------------------------------------- Drinks menu */

function Menu({ levels, facts, onOpen }: { levels: Levels; facts: Facts; onOpen: (id: string) => void }) {
  return (
    <>
      <header className="bar-head">
        <h1>Drinks</h1>
        <a className="bar-other" href="/gym">Gym</a>
      </header>
      {BAR.groups.map((g) => {
        const ds = BAR.drinks.filter((d) => d.group === g.id);
        if (!ds.length) return null;
        return (
          <section key={g.id} className="bar-group">
            <h2>{g.name}</h2>
            <ul>
              {ds.map((d) => {
                const why = blocked(d, levels, facts);
                const lows = low(d, levels, facts);
                const notes = why ? [] : caveats(d, levels, facts);
                return (
                  <li key={d.id}>
                    <button type="button" className={`bar-row${why ? ' off' : ''}`} onClick={() => onOpen(d.id)}>
                      <span className="name">{d.name}</span>
                      <span className="meta">{BAR.glasses[d.glass]}{d.taste ? `. ${d.taste}` : ''}</span>
                      <span className="what">{d.summary}</span>
                      {why && <span className="why">{why}</span>}
                      {!why && lows.length > 0 && <span className="lowline">Low: {lows.join(', ')}</span>}
                      {notes.map((n) => <span key={n} className="lowline"><Rich text={n} /></span>)}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------------------------ One drink */

function DrinkScreen({
  drink, levels, facts, pours, view, setView, onBack, onPour,
}: {
  drink: Drink; levels: Levels; facts: Facts; pours: Pour[]; view: View; setView: (v: View) => void;
  onBack: () => void; onPour: PourFn;
}) {
  const vi = view.vi;
  const done = new Set(view.done);
  const v = drink.versions[vi] ?? drink.versions[0]!;
  const steps = v.steps.filter((s) => shows(s.when, facts));
  const notes = drink.notes.filter((n) => shows(n.when, facts) && (!n.glasses || n.glasses === v.glasses));
  const why = blocked(drink, levels, facts);
  const lows = low(drink, levels, facts);
  const extra = why ? [] : caveats(drink, levels, facts);
  const egg = drink.needs.includes('egg') || 'egg' in (drink.optional ?? {});
  const pickVersion = (i: number) => setView({ vi: i, done: [] });
  const toggle = (i: number) => {
    const n = new Set(done); if (n.has(i)) n.delete(i); else n.add(i);
    setView({ vi, done: [...n] });
  };

  return (
    <article className="bar-drink">
      <button type="button" className="bar-back" onClick={onBack}>Drinks</button>
      <h1>{drink.name}</h1>
      {v.intro && <p className="bar-intro">{v.intro}</p>}
      {!drink.tested && drink.group === 'next' && <p className="bar-intro">Not tested yet.</p>}
      {why && <p className="bar-warn">{why}</p>}
      {!why && lows.length > 0 && <p className="bar-lowline">Low: {lows.join(', ')}</p>}

      {drink.versions.length > 1 && (
        <div className="bar-seg" role="group" aria-label="How many glasses">
          {drink.versions.map((x, i) => (
            <button key={x.glasses} type="button" className={i === vi ? 'on' : ''} aria-pressed={i === vi} onClick={() => pickVersion(i)}>
              {x.glasses === 1 ? '1 glass' : `${x.glasses} glasses`}
            </button>
          ))}
        </div>
      )}

      {extra.map((x) => <p key={x} className="bar-box"><Rich text={x} /></p>)}
      {egg && <p className="bar-box warn"><Rich text={EGG_WARN} /></p>}
      {v.before && <p className="bar-box"><Rich text={v.before} /></p>}

      <ol className="bar-steps">
        {steps.map((s, i) => (
          <li key={`${vi}-${i}`} className={done.has(i) ? 'done' : ''}>
            <button type="button" className="tick" aria-pressed={done.has(i)} aria-label={`Step ${i + 1} done`} onClick={() => toggle(i)}>
              {done.has(i) ? '✓' : i + 1}
            </button>
            <div className="body">
              <p><Rich text={s.text} /></p>
              {s.items && <ul>{s.items.map((it) => <li key={it}><Rich text={it} /></li>)}</ul>}
              {s.timer && <Timer seconds={s.timer} verb={/stir/i.test(s.text) ? 'Stir' : /blend/i.test(s.text) ? 'Blend' : 'Shake'} />}
            </div>
          </li>
        ))}
      </ol>

      {notes.map((n) => (
        n.box
          ? <div key={n.title} className="bar-box"><p className="t">{n.title}</p><p><Rich text={n.text} /></p></div>
          : <p key={n.title} className="bar-note"><b>{n.title}{n.text ? ':' : ''}</b> {n.text && <Rich text={n.text} />}</p>
      ))}

      <p className="bar-jigger"><Rich text={BAR.jigger} /></p>

      <section className="bar-how">
        <h2>How was it?</h2>
        <Rate drink={drink.id} onPour={onPour} />
        {pours.length > 0 && (
          <ul className="bar-past">
            {pours.slice(0, 6).map((p) => (
              <li key={p.id}><span className="d">{shortDate(p.at)}</span> {p.verdict ? VERDICT_LABEL[p.verdict] : ''}{p.verdict && p.note ? '. ' : ''}{p.note}</li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}

/* A countdown that keeps running while he scrolls, and buzzes at zero (where the phone allows). */
function Timer({ seconds, verb }: { seconds: number; verb: string }) {
  const [left, setLeft] = useState<number | null>(null);
  const [run, setRun] = useState(0);
  const end = useRef(0);
  /* An interval, not a timeout chained on left: a tick that reads the same second sets the same
     value, React skips the render, and a chain hung on that render stops at the first number. */
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => {
      const l = Math.max(0, Math.ceil((end.current - Date.now()) / 1000));
      setLeft(l);
      if (l === 0) { clearInterval(t); navigator.vibrate?.([200, 100, 200]); }
    }, 200);
    return () => clearInterval(t);
  }, [run]);
  const start = () => { end.current = Date.now() + seconds * 1000; setLeft(seconds); setRun((r) => r + 1); };
  const state = left === null ? '' : left > 0 ? ' run' : ' end';
  return (
    <button type="button" className={`bar-timer${state}`} onClick={start}>
      {left === null ? `${verb} ${seconds} s` : left > 0 ? `${left}` : 'Done. Again?'}
    </button>
  );
}

function Rate({ drink, onPour }: { drink: string; onPour: PourFn }) {
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /* One id per entry until it saves: a second tap after a refusal replaces the queued one, and the
     server keeps one row per id, so a retried rating is never saved twice. */
  const cid = useRef<string | null>(null);
  const save = async (v: Verdict | null) => {
    if (!v && !note.trim()) return;
    setBusy(true);
    cid.current ??= newId();
    const ok = await onPour(drink, v, note, cid.current);
    setBusy(false);
    if (ok) { cid.current = null; setSaved(v ? VERDICT_LABEL[v] : 'Note'); setNote(''); }
  };
  return (
    <div className="bar-rate">
      <div className="bar-seg three" role="group" aria-label="How was it">
        {(['liked', 'ok', 'no'] as Verdict[]).map((v) => (
          <button key={v} type="button" disabled={busy} onClick={() => void save(v)}>{VERDICT_LABEL[v]}</button>
        ))}
      </div>
      <textarea value={note} onChange={(e) => { setNote(e.target.value); setSaved(null); }} placeholder="Note" rows={2} />
      <div className="bar-rate-row">
        {note.trim() && <button type="button" className="bar-save" disabled={busy} onClick={() => void save(null)}>Save note only</button>}
        {saved && <span className="bar-saved" role="status">Saved: {saved}</span>}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------------------- Tonight */

function Tonight({ pours, onPour }: { pours: Pour[]; onPour: PourFn }) {
  /* Mounted only after a tap or a hash read on the client (the server renders the menu), so the
     phone's storage can be read in the initialiser. */
  const [ticks, setTicks] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(nightKey()) ?? '[]') as string[]); } catch { return new Set(); }
  });
  const [rateOpen, setRateOpen] = useState<string | null>(null);
  const [since] = useState(() => Date.now() - 18 * 3600e3);
  const tick = (k: string) => setTicks((s) => {
    const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k);
    try { localStorage.setItem(nightKey(), JSON.stringify([...n])); } catch { /* private mode: ticks last the tab */ }
    return n;
  });
  const total = BAR.tonight.reduce((a, g) => a + g.items.length, 0);
  const tonightPours = useMemo(() => pours.filter((p) => new Date(p.at).getTime() > since), [pours, since]);

  return (
    <>
      <header className="bar-head"><h1>Tonight</h1><span className="bar-count">{ticks.size}/{total}</span></header>
      {BAR.tonight.map((g) => (
        <section key={g.title} className="bar-group">
          <h2>{g.title}</h2>
          <ul className="bar-checks">
            {g.items.map((it) => {
              const k = `${g.title}:${it}`;
              return (
                <li key={k}>
                  <button type="button" className={ticks.has(k) ? 'on' : ''} aria-pressed={ticks.has(k)} onClick={() => tick(k)}>
                    <span className="box" aria-hidden>{ticks.has(k) ? '✓' : ''}</span>
                    <span className="txt"><Rich text={it} /></span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <section className="bar-group">
        <h2>During the party</h2>
        <ul className="bar-plain">{BAR.during.map((d) => <li key={d}><Rich text={d} /></li>)}</ul>
      </section>
      <section className="bar-group">
        <h2>After: what did people like?</h2>
        <ul className="bar-after">
          {BAR.drinks.filter((d) => d.group !== 'next').map((d) => {
            const mine = tonightPours.filter((p) => p.drink === d.id);
            return (
              <li key={d.id}>
                <button type="button" className="bar-after-name" aria-expanded={rateOpen === d.id} onClick={() => setRateOpen(rateOpen === d.id ? null : d.id)}>
                  <span>{d.name}</span>
                  {mine.length > 0 && <span className="got">{mine.map((p) => p.verdict ? VERDICT_LABEL[p.verdict] : 'Note').join(', ')}</span>}
                </button>
                {rateOpen === d.id && <Rate drink={d.id} onPour={onPour} />}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

/* --------------------------------------------------------------------------------------- Bottles */

function Bottles({
  levels, facts, onLevel, onFact,
}: { levels: Levels; facts: Facts; onLevel: (id: string, l: Level | null) => void; onFact: (k: string, v: string | null) => void }) {
  const unchecked = BAR.items.filter((i) => !i.keep && !levels[i.id]).length;
  return (
    <>
      <header className="bar-head"><h1>Bottles</h1>{unchecked > 0 && <span className="bar-count">{unchecked} not checked</span>}</header>
      {BAR.facts.map((f) => (
        <section key={f.key} className="bar-fact">
          <h2>{f.q}</h2>
          <div className="bar-seg" role="group" aria-label={f.q}>
            {f.options.map((o) => (
              <button key={o.value} type="button" className={facts[f.key] === o.value ? 'on' : ''} aria-pressed={facts[f.key] === o.value}
                onClick={() => onFact(f.key, facts[f.key] === o.value ? null : o.value)}>{o.label}</button>
            ))}
          </div>
        </section>
      ))}
      {BAR.itemGroups.map((g) => (
        <section key={g.id} className="bar-group">
          <h2>{g.name}</h2>
          <ul className="bar-items">
            {BAR.items.filter((i) => i.group === g.id).map((i) => (
              <li key={i.id}>
                <div className="txt">
                  <span className="name">{i.name}</span>
                  {i.note && <span className="note"><Rich text={i.note} /></span>}
                </div>
                {!i.keep && (
                  <div className="lv" role="group" aria-label={i.name}>
                    {LEVELS.map((l) => (
                      <button key={l} type="button" className={levels[i.id] === l ? `on ${l}` : ''} aria-pressed={levels[i.id] === l}
                        onClick={() => onLevel(i.id, levels[i.id] === l ? null : l)}>
                        {l === 'have' ? 'Have' : l === 'low' ? 'Low' : 'Out'}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/* ---------------------------------------------------------------------------------------- How to */

function HowTo() {
  return (
    <>
      <header className="bar-head"><h1>How to</h1></header>
      <p className="bar-jigger"><Rich text={BAR.jigger} /></p>
      {BAR.howto.map((h) => (
        <details key={h.id} className="bar-fold">
          <summary>{h.title}</summary>
          {h.body && <p><Rich text={h.body} /></p>}
          {h.list && <ul>{h.list.map((x) => <li key={x}><Rich text={x} /></li>)}</ul>}
          {h.steps && <ol>{h.steps.map((x) => <li key={x}><Rich text={x} /></li>)}</ol>}
          {h.rows && (
            <table><tbody>{h.rows.map(([a, b]) => <tr key={a}><td><Rich text={a} /></td><td>{b}</td></tr>)}</tbody></table>
          )}
          {h.warn && <p className="bar-box warn"><Rich text={h.warn} /></p>}
          {h.after && <p><Rich text={h.after} /></p>}
        </details>
      ))}
      <section className="bar-group">
        <h2>What we learned on {BAR.learned.date}</h2>
        <ul className="bar-plain">{BAR.learned.items.map((x) => <li key={x}><Rich text={x} /></li>)}</ul>
      </section>
    </>
  );
}
