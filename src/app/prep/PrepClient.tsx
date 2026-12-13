'use client';

import { useEffect, useRef, useState } from 'react';
import SaveBlocked from '@/components/SaveBlocked';
import { analyse, clock, type Analysis } from '@/lib/prep/analyse';
import type { Attempt, PrepSet, Question } from '@/lib/prep/types';

/* The practice loop, after Google's Interview Warmup and the retrieval-practice research
 * (scratch notes of 2026-12-13): the question alone, answer from memory out loud, THEN the checks
 * and the prepared notes. Showing the notes first turns practice into reading.
 *
 * Weakest first: a question never answered, then the lowest keyword coverage, then the longest
 * since practised. Three days out, that is the whole of spacing that fits.
 *
 * Speech: Chrome's recognition where it exists, restarted on `end` because a phone stops it after
 * a pause; the text box is always editable, so the keyboard microphone works when it does not. */

type Tab = 'drill' | 'mine' | 'sheet' | 'log';
type Filter = string; // 'next', 'all', or an interviewer key from the set
type Mine = Record<string, { body: string; updatedAt: string }>;

type SR = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

function speechCtor(): (new () => SR) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/* Drafts on this device until the server has them. Storage can be full or blocked (private mode);
 * then the box still works, it just does not survive a reload. */
function readDraft(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
function writeDraft(key: string, value: string) {
  try {
    if (value.trim()) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable: the on-screen text is still there */
  }
}

const pct = (hit: number, all: number) => (all === 0 ? null : Math.round((hit * 100) / all));

function coverage(a: Attempt): number | null {
  const h = a.stats.hit?.length ?? 0;
  const m = a.stats.missed?.length ?? 0;
  return pct(h, h + m);
}

/* The interview time is read off the stored string's own offset, never a zone name. */
function whenLabel(local: string | undefined): string | null {
  if (!local) return null;
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const day = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day.getUTCDay()];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][day.getUTCMonth()];
  return `${wd} ${Number(d)} ${mon}, ${Number(h)}:${mi}`;
}

function untilLabel(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return 'now';
  const h = Math.floor(ms / 3_600_000);
  return h >= 48 ? `in ${Math.floor(h / 24)} days ${h % 24} h` : `in ${h} h ${Math.floor((ms % 3_600_000) / 60_000)} min`;
}

export default function PrepClient({
  set,
  initialAttempts,
  initialMine,
}: {
  set: PrepSet;
  initialAttempts: Attempt[];
  initialMine: Mine;
}) {
  const data = set.data;
  const [tab, setTab] = useState<Tab>('drill');
  const [tries, setTries] = useState<Attempt[]>(initialAttempts);
  const [mineState, setMineState] = useState<Mine>(initialMine);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const practised = new Set(tries.filter((a) => !a.qid.includes('.')).map((a) => a.qid));
  const filled = data.mine.filter((m) => (mineState[m.key]?.body ?? '').trim() !== '').length;
  const local = data.startsAtLocal;

  return (
    <main className="prep-main">
      <header className="prep-head">
        <h1>{set.title}</h1>
        <p className="prep-when">
          {whenLabel(local)}
          {untilLabel(set.startsAt, now) ? <span className="prep-muted"> · {untilLabel(set.startsAt, now)}</span> : null}
        </p>
        <p className="prep-muted">
          Practised {practised.size}/{data.questions.length} · Your answers {filled}/{data.mine.length}
        </p>
        <nav className="prep-tabs" aria-label="Sections">
          {(
            [
              ['drill', 'Drill'],
              ['mine', 'Your answers'],
              ['sheet', 'Sheet'],
              ['log', 'Log'],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      {/* All four stay mounted and the inactive ones are hidden: unmounting a tab threw away an
          answer in progress, its timer and the speech session (adversary pass, 2026-12-13). */}
      <div hidden={tab !== 'drill'}>
        <Drill set={set} tries={tries} onSaved={(a) => setTries((t) => [a, ...t])} />
      </div>
      <div hidden={tab !== 'mine'}>
        <MineTab set={set} mine={mineState} onSaved={(k, body) => setMineState((m) => ({ ...m, [k]: { body, updatedAt: new Date().toISOString() } }))} />
      </div>
      <div hidden={tab !== 'sheet'}>
        <Sheet set={set} />
      </div>
      <div hidden={tab !== 'log'}>
        <Log set={set} tries={tries} />
      </div>
    </main>
  );
}

/* Weakest first: never answered, then lowest keyword coverage, then longest since practised. */
function order(qs: Question[], tries: Attempt[], filter: Filter): Question[] {
  const last = new Map<string, Attempt>();
  for (const a of tries) if (!a.qid.includes('.') && !last.has(a.qid)) last.set(a.qid, a);
  const pool = qs.filter((q) => filter === 'next' || filter === 'all' || q.interviewer === filter || q.interviewer === 'both');
  if (filter === 'all') return pool;
  return [...pool].sort((x, y) => {
    const ax = last.get(x.id);
    const ay = last.get(y.id);
    if (!ax !== !ay) return ax ? 1 : -1;
    if (!ax || !ay) return 0;
    const cx = coverage(ax) ?? 0;
    const cy = coverage(ay) ?? 0;
    if (cx !== cy) return cx - cy;
    return Date.parse(ax.createdAt) - Date.parse(ay.createdAt);
  });
}

function Drill({ set, tries, onSaved }: { set: PrepSet; tries: Attempt[]; onSaved: (a: Attempt) => void }) {
  const qs = set.data.questions;
  const [filter, setFilter] = useState<Filter>('next');

  /* The question on screen is held by id and chosen only when he asks for the next one. Saving an
   * answer re-sorts the order, and reading it live would swap the question out from under its own
   * result screen (seen in the first local run, 2026-12-13). */
  const [currentId, setCurrentId] = useState<string | null>(() => order(qs, tries, 'next')[0]?.id ?? null);
  const [round, setRound] = useState(0);
  const [follow, setFollow] = useState<{ parent: Question; n: number } | null>(null);
  const base = qs.find((q) => q.id === currentId) ?? qs[0];
  if (!base) return <p className="prep-muted">No questions.</p>;

  const current: Question = follow
    ? {
        ...follow.parent,
        id: `${follow.parent.id}.f${follow.n + 1}`,
        question: follow.parent.followups[follow.n] ?? '',
        covers: [],
        prepared: follow.n === follow.parent.followups.length - 1 && follow.parent.followupPrepared ? follow.parent.followupPrepared : null,
        followups: [],
      }
    : base;

  const next = () => {
    const queue = order(qs, tries, filter);
    setFollow(null);
    setRound((r) => r + 1);
    // The one after the current one in today's order. Picking "the first that is not this one"
    // bounced between two unanswered questions forever.
    const i = queue.findIndex((q) => q.id === base.id);
    setCurrentId(queue[(i + 1) % Math.max(1, queue.length)]?.id ?? null);
  };

  const pick = (k: Filter) => {
    setFilter(k);
    setFollow(null);
    setRound((r) => r + 1);
    setCurrentId(order(qs, tries, k)[0]?.id ?? null);
  };

  return (
    <section>
      <div className="prep-filters" role="group" aria-label="Which questions">
        {(
          [
            ['next', 'Weakest first'],
            ...(set.data.interviewers ?? []).map((i) => [i.key, i.name.split(' ')[0] ?? i.name] as [Filter, string]),
            ['all', 'In order'],
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => pick(k)}>
            {label}
          </button>
        ))}
      </div>
      <Answer
        key={current.id + ':' + round}
        set={set}
        q={current}
        parent={follow?.parent ?? null}
        history={tries.filter((a) => a.qid === current.id)}
        onSaved={onSaved}
        onFollow={(n) => setFollow({ parent: follow?.parent ?? base, n })}
        onNext={next}
      />
    </section>
  );
}

function who(set: PrepSet, key: string): string {
  if (key === 'both') return 'Either of them';
  return set.data.interviewers?.find((i) => i.key === key)?.name ?? key;
}

function Answer({
  set,
  q,
  parent,
  history,
  onSaved,
  onFollow,
  onNext,
}: {
  set: PrepSet;
  q: Question;
  parent: Question | null;
  history: Attempt[];
  onSaved: (a: Attempt) => void;
  onFollow: (n: number) => void;
  onNext: () => void;
}) {
  /* What he has said so far survives a reload or a closed tab: it is mirrored to this device until
   * the server has it. (The page renders on the client only, see PrepShell, so reading storage in
   * the initial state is safe.) */
  const draftKey = `prep:${set.id}:${q.id}`;
  const [text, setTextState] = useState(() => readDraft(draftKey));
  // The latest text for speech handlers, which outlive the render that created them.
  const textRef = useRef(text);
  const setText = (v: string | ((t: string) => string)) =>
    setTextState((t) => {
      const nextText = typeof v === 'function' ? v(t) : v;
      writeDraft(draftKey, nextText);
      textRef.current = nextText;
      return nextText;
    });
  const [interim, setInterim] = useState('');
  const [listening, setListening] = useState(false);
  const [speechErr, setSpeechErr] = useState<string | null>(null);
  const [activeMs, setActiveMs] = useState(0);
  const [done, setDone] = useState<Analysis | null>(null);
  const [ticks, setTicks] = useState<number[]>([]);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`));
  const recRef = useRef<SR | null>(null);
  const listeningRef = useRef(false);
  const lastKeyRef = useRef(0);
  const inflightRef = useRef(false);
  const finishedRef = useRef(false);
  const canSpeak = speechCtor() !== null;

  /* The clock counts only while he is answering: listening, or typed within the last 8 seconds.
   * A pause to think does not push the time into the red or drag the pace down. */
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => {
      if (listeningRef.current || Date.now() - lastKeyRef.current < 8000) setActiveMs((m) => m + 250);
    }, 250);
    return () => clearInterval(t);
  }, [done]);

  useEffect(
    () => () => {
      listeningRef.current = false;
      recRef.current?.stop();
      recRef.current = null;
    },
    [],
  );

  const startSpeech = () => {
    const C = speechCtor();
    if (!C) return;
    setSpeechErr(null);
    const r = new C();
    r.lang = 'en-US';
    r.continuous = true;
    r.interimResults = true;
    // Every handler checks it is still the current recogniser: a paused one must not restart
    // beside a new one, and must not add text after Done.
    /* Rebuilt from the whole result list on every event, never appended: Android Chrome is reported
     * to resend earlier results, and some builds send each final as the whole transcript so far
     * ("hello", then "hello world"). Appending doubled those words. A final that starts with the one
     * before it replaces it. `base` is the text from before this recognition session. */
    let base = textRef.current;
    r.onstart = () => {
      base = textRef.current;
    };
    r.onresult = (e) => {
      if (recRef.current !== r || finishedRef.current) return;
      const finals: string[] = [];
      let mid = '';
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (!res) continue;
        const said = res[0].transcript.trim();
        if (!said) continue;
        if (!res.isFinal) {
          mid += (mid ? ' ' : '') + said;
          continue;
        }
        const prev = finals[finals.length - 1];
        if (prev !== undefined && said.toLowerCase().startsWith(prev.toLowerCase())) finals[finals.length - 1] = said;
        else if (prev === undefined || !prev.toLowerCase().endsWith(said.toLowerCase())) finals.push(said);
      }
      if (finals.length) setText((base ? base.replace(/\s*$/, ' ') : '') + finals.join(' '));
      setInterim(mid);
    };
    r.onerror = (e) => {
      if (recRef.current !== r) return;
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      listeningRef.current = false;
      setListening(false);
      setSpeechErr(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'The microphone is blocked for this page. Allow it in the browser, or use the keyboard microphone.'
          : e.error === 'network'
            ? 'Speech needs a connection. Type or use the keyboard microphone.'
            : `Speech stopped (${e.error}). Type or use the keyboard microphone.`,
      );
    };
    r.onend = () => {
      if (recRef.current !== r) return;
      setInterim('');
      if (listeningRef.current && !finishedRef.current) {
        try {
          r.start();
        } catch {
          listeningRef.current = false;
          setListening(false);
        }
      } else setListening(false);
    };
    recRef.current = r;
    try {
      r.start();
      listeningRef.current = true;
      setListening(true);
    } catch {
      recRef.current = null;
      setSpeechErr('Speech could not start. Type or use the keyboard microphone.');
    }
  };

  const stopSpeech = () => {
    listeningRef.current = false;
    const r = recRef.current;
    recRef.current = null;
    r?.stop();
    if (interim) setText((t) => (t ? t.replace(/\s*$/, ' ') : '') + interim.trim());
    setInterim('');
    setListening(false);
  };

  const finish = () => {
    finishedRef.current = true;
    const full = (text + (interim ? ' ' + interim : '')).trim();
    stopSpeech();
    setText(full);
    // Follow-ups have no keyword list of their own; scoring them against the parent's understated
    // them in the log.
    const kw = parent ? [] : q.keywords;
    setDone(analyse(full, activeMs / 1000, kw, set.data.trapPhrases ?? []));
  };

  const save = async (): Promise<boolean> => {
    if (!done || inflightRef.current) return false;
    inflightRef.current = true;
    setBusy(true);
    try {
      const body = { setId: set.id, qid: q.id, clientId, said: text, seconds: done.seconds, ticks, stats: done };
      const res = await fetch('/prep/api/attempt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (res.status === 409) {
        setSaveErr(null);
        setConflict(true);
        return false;
      }
      if (!res.ok) {
        setSaveErr(res.status === 401 ? 'locked' : `failed ${res.status}`);
        return false;
      }
      const j = (await res.json()) as { id: number; createdAt: string };
      onSaved({ id: j.id, qid: q.id, said: text, seconds: done.seconds, ticks, stats: done, feedback: null, createdAt: j.createdAt });
      writeDraft(draftKey, '');
      setSaveErr(null);
      setSaved(true);
      return true;
    } catch {
      setSaveErr('offline');
      return false;
    } finally {
      inflightRef.current = false;
      setBusy(false);
    }
  };

  const leave = () => {
    if ((text + interim).trim() && !saved && !window.confirm('This answer is not saved. Leave it?')) return;
    // He chose to drop it: stop listening without folding half-heard words back in, and clear the
    // draft, or the question comes back pre-filled next time.
    finishedRef.current = true;
    listeningRef.current = false;
    const r = recRef.current;
    recRef.current = null;
    r?.stop();
    writeDraft(draftKey, '');
    onNext();
  };

  const secs = done ? done.seconds : activeMs / 1000;
  const zone = secs < 60 ? 'short' : secs <= 120 ? 'good' : 'long';
  const followIndex = parent ? Number(q.id.split('.f')[1] ?? '1') : 0;

  return (
    <article className="prep-card">
      <p className="prep-who">
        {who(set, q.interviewer)}
        {parent ? <span className="prep-muted"> · follow-up</span> : null}
        {q.mode === 'his' ? <span className="prep-flag"> · your facts only</span> : q.partlyHis ? <span className="prep-flag"> · part of it is yours</span> : null}
      </p>
      <h2 className="prep-q">{q.question}</h2>

      {!done ? (
        <>
          <div className="prep-controls">
            {canSpeak ? (
              listening ? (
                <button type="button" className="prep-big on" onClick={stopSpeech}>
                  Pause
                </button>
              ) : (
                <button type="button" className="prep-big" onClick={startSpeech}>
                  {text ? 'Keep talking' : 'Speak'}
                </button>
              )
            ) : null}
            <span className={`prep-clock ${activeMs === 0 ? '' : zone}`}>{clock(secs)}</span>
          </div>
          {speechErr ? <p className="prep-trap">{speechErr}</p> : null}
          {/* Read-only while listening: typing into a box that also shows half-heard words saved
              those words twice once the final result arrived. Pause, then edit. */}
          <textarea
            className="prep-said"
            rows={7}
            readOnly={listening}
            value={text + (interim ? (text ? ' ' : '') + interim : '')}
            placeholder={canSpeak ? 'Speak, or type or dictate here' : 'Type or dictate here'}
            onChange={(e) => {
              lastKeyRef.current = Date.now();
              setText(e.target.value);
            }}
          />
          <div className="prep-controls">
            <button type="button" className="prep-big" disabled={!(text + interim).trim()} onClick={finish}>
              Done
            </button>
            <button type="button" className="prep-link" onClick={leave}>
              Skip
            </button>
          </div>
        </>
      ) : (
        <>
          <dl className="prep-stats">
            <div><dt>Time</dt><dd className={zone}>{clock(done.seconds)}</dd></div>
            <div><dt>Words</dt><dd>{done.words}</dd></div>
            <div><dt>Per minute</dt><dd>{done.wpm ?? '-'}</dd></div>
            <div><dt>Fillers</dt><dd>{done.fillerRate === null ? done.fillerTotal : `${done.fillerRate}%`}</dd></div>
          </dl>
          {done.traps.length ? <p className="prep-trap">You said: {done.traps.join(', ')}</p> : null}
          {done.repeated.length ? (
            <p className="prep-muted">Said a lot: {done.repeated.map((r) => `${r.word} ×${r.count}`).join(', ')}</p>
          ) : null}
          {done.fillers.length ? <p className="prep-muted">Fillers: {done.fillers.map((f) => `${f.word} ×${f.count}`).join(', ')}</p> : null}
          {done.hit.length + done.missed.length > 0 ? (
            <p className="prep-kw">
              {done.hit.map((k) => <span key={k} className="hit">{k}</span>)}
              {done.missed.map((k) => <span key={k} className="miss">{k}</span>)}
            </p>
          ) : null}

          {q.covers.length ? (
            <ul className="prep-covers">
              {q.covers.map((c, i) => (
                <li key={c}>
                  <label>
                    <input type="checkbox" checked={ticks.includes(i)} disabled={saved} onChange={(e) => setTicks((t) => (e.target.checked ? [...t, i] : t.filter((x) => x !== i)))} />
                    {c}
                  </label>
                </li>
              ))}
            </ul>
          ) : null}

          {q.traps.length ? <p className="prep-muted">Avoid: {q.traps.join('; ')}</p> : null}

          {q.prepared ? (
            <details className="prep-prepared">
              <summary>Prepared answer</summary>
              <p>{q.prepared}</p>
            </details>
          ) : null}

          <details className="prep-prepared">
            <summary>What you said</summary>
            <p>{text}</p>
          </details>

          {saveErr ? <SaveBlocked err={saveErr} noun="answer" onRetry={save} loginHref="/login?to=/prep" /> : null}
          {conflict ? (
            <p className="prep-trap">The questions were reloaded since this page opened. Your answer is kept on this phone: reload the page and it will be in the box.</p>
          ) : null}

          <div className="prep-controls">
            {saved ? (
              <span className="prep-saved">Saved</span>
            ) : (
              <button type="button" className="prep-big" disabled={busy || saveErr !== null || conflict} onClick={() => void save()}>
                Save
              </button>
            )}
            {(parent ?? q).followups.length > followIndex ? (
              <button type="button" className="prep-link" disabled={!saved} onClick={() => onFollow(followIndex)}>
                Follow-up
              </button>
            ) : null}
            <button type="button" className="prep-link" onClick={leave}>
              Next
            </button>
          </div>
        </>
      )}

      {history.length ? (
        <details className="prep-history">
          <summary>Before ({history.length})</summary>
          <ul>
            {history.slice(0, 5).map((a) => (
              <li key={a.id}>
                <span className="prep-muted">
                  {clock(a.seconds)} · {a.stats.words ?? 0} words{coverage(a) === null ? '' : ` · ${coverage(a)}% keywords`}
                </span>
                {a.feedback ? <p className="prep-feedback">{a.feedback}</p> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </article>
  );
}

function MineTab({ set, mine, onSaved }: { set: PrepSet; mine: Mine; onSaved: (key: string, body: string) => void }) {
  const groups = [...new Set(set.data.mine.map((m) => m.group))];
  return (
    <section>
      {groups.map((g) => (
        <div key={g} className="prep-group">
          <h2>{g}</h2>
          {set.data.mine
            .filter((m) => m.group === g)
            .map((m) => (
              <MineBox key={m.key} setId={set.id} k={m.key} prompt={m.prompt} initial={mine[m.key]?.body ?? ''} onSaved={onSaved} />
            ))}
        </div>
      ))}
    </section>
  );
}

function MineBox({ setId, k, prompt, initial, onSaved }: { setId: string; k: string; prompt: string; initial: string; onSaved: (key: string, body: string) => void }) {
  const draftKey = `prep:${setId}:mine:${k}`;
  const [body, setBodyState] = useState(() => readDraft(draftKey) || initial);
  const setBody = (v: string) => {
    setBodyState(v);
    writeDraft(draftKey, v.trim() === initial.trim() ? '' : v);
  };
  const [last, setLast] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);
  const dirty = body.trim() !== last.trim();

  const save = async (): Promise<boolean> => {
    if (inflight.current) return false;
    inflight.current = true;
    setBusy(true);
    try {
      const res = await fetch('/prep/api/mine', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ setId, key: k, body }) });
      if (!res.ok) {
        setErr(res.status === 401 ? 'locked' : `failed ${res.status}`);
        return false;
      }
      setErr(null);
      setLast(body);
      writeDraft(draftKey, '');
      onSaved(k, body);
      return true;
    } catch {
      setErr('offline');
      return false;
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="prep-mine">
      <label>
        <span>{prompt}</span>
        <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      {err ? <SaveBlocked err={err} noun="answer" onRetry={save} loginHref="/login?to=/prep" /> : null}
      <div className="prep-controls">
        <button type="button" className="prep-link" disabled={!dirty || busy} onClick={() => void save()}>
          {dirty ? 'Save' : last.trim() ? 'Saved' : 'Empty'}
        </button>
      </div>
    </div>
  );
}

function Sheet({ set }: { set: PrepSet }) {
  const d = set.data;
  return (
    <section className="prep-sheet">
      {d.interviewers?.length ? (
        <>
          <h2>Them</h2>
          <ul>
            {d.interviewers.map((i) => (
              <li key={i.key}>
                <b>{i.name}</b>
                {i.role ? <span className="prep-muted"> · {i.role}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2>Your numbers</h2>
      <table>
        <tbody>
          {d.numbers.map((n) => (
            <tr key={n.value + n.meaning}>
              <th>{n.value}</th>
              <td>{n.meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Their values</h2>
      <p>{d.values.join(' · ')}</p>
      <h2>Ask them</h2>
      <ul>
        {d.askThem.map((a) => (
          <li key={a.text}>
            {a.to ? <span className="prep-muted">{a.to}: </span> : null}
            {a.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Log({ set, tries }: { set: PrepSet; tries: Attempt[] }) {
  const byId = new Map(set.data.questions.map((q) => [q.id, q]));
  if (!tries.length) return <p className="prep-muted">No answers yet.</p>;
  return (
    <section>
      <ul className="prep-log">
        {tries.map((a) => {
          const q = byId.get(a.qid.split('.')[0] ?? '');
          return (
            <li key={a.id}>
              <details>
                <summary>
                  <span>{q ? q.question : a.qid}</span>
                  <span className="prep-muted">
                    {' '}
                    {clock(a.seconds)} · {a.stats.words ?? 0} words{coverage(a) === null ? '' : ` · ${coverage(a)}%`}
                    {a.stats.traps?.length ? ' · trap' : ''}
                  </span>
                </summary>
                <p>{a.said}</p>
                {a.feedback ? <p className="prep-feedback">{a.feedback}</p> : null}
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
