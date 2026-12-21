import { loadProgram, loadWarmups, loadCooldowns, loadExtraSuggestions, loadMovements } from '@/lib/gym/program';
import { computeFillOptions } from '@/lib/gym/fill';
import { computeNextUp } from '@/lib/gym/cycle';
import { getNotes, countNotes, getLoggedHistory, getLastSessionSummary, getCarriedSession, getLastDayExtras } from '@/lib/gym/db';
import { buildQuickIndex, type QuickEntry } from '@/lib/gym/quick-log.mts';
import { splitName, ROTATION } from '@/lib/gym/program-shared';
import { doneThisRound } from '@/lib/gym/round.mts';
import { barbellIds, variantType, gear, historyTravels, GYM_SINCE } from '@/lib/gym/ladder';
import type { Alt, DayKey, Program } from '@/lib/gym/types';
import { getGymLog, countGymLog } from '@/lib/gym/log';
import SessionLog from '@/components/training/SessionLog';
import { today } from '@/lib/day';
import { shortDate } from '@/lib/format';
import GymClient from './GymClient';

export const dynamic = 'force-dynamic';

export default async function GymHome() {
  /* `streak` comes from week.ts rather than from computeNextUp, as of 2026-08-26. It used to be a
     field on nextUp counted off this app's own log, while a second, watch-based count of the same
     name sat one click away on the conditioning page. There is one now, and it sees both. */
  /* ONE WAVE, since 2026-09-27. None of these reads depends on another, and the page used to wait
     on about seven round trips in a row: three inside computeNextUp, then the log and the counts,
     then the lifting history, then two for the last session. Each now costs one query and they all
     go at once.

     THE LAST FIVE SESSIONS (getGymLog), added 2026-08-27 on his ruling: `gym_session` had been
     written on every session since 2026-05-25 and displayed by nothing. FIVE, and the count of the
     rest is on screen beside them, because a cap that does not say it is a cap is finding 37.

     The last-session summary is for the strip under the day title. His words, 2026-09-06: "I don't
     even know what I did last session." */
  const now = today();
  const [
    program, warmups, cooldowns, extraSuggestions, movements,
    nextUp, notes, logRows, logTotal, noteCount, loggedHistory, lastSession, carried, dayExtras,
  ] = await Promise.all([
    loadProgram(),
    loadWarmups(),
    loadCooldowns(),
    loadExtraSuggestions(),
    loadMovements().catch(() => null),
    computeNextUp(now),
    getNotes({ limit: 20 }),
    /* Twelve, not five: the table shows five, `doneThisRound` reads back far enough for a whole round
       with free days and repeats in it. Same query, a bigger limit. */
    getGymLog(12),
    countGymLog(),
    countNotes(),
    getLoggedHistory((id) => !historyTravels(id), GYM_SINCE),
    getLastSessionSummary(),
    getCarriedSession(now),
    getLastDayExtras().catch(() => ({})),
  ]);

  /* THE DATE THIS LOAD'S SESSION IS WRITTEN UNDER, decided once, here, since 2026-09-27. Today, unless
     yesterday's session is still open and was written to in the last three hours: a reload at 00:30
     in the middle of a session begun at 23:40 stays on the 23:40 date. The boundary and why it is
     three hours are on `getCarriedSession` in db.ts. GymClient holds this for the life of the page,
     so a tab left open across midnight keeps its date too. */
  const carriedDay = carried?.day && carried.day in program.days ? (carried.day as DayKey) : null;
  const sessionDate = carried && carriedDay ? carried.date : now;
  const nextUpForPage = carried && carriedDay ? { ...nextUp, todayDay: carriedDay } : nextUp;
  /* DAYS ALREADY DONE THIS ROUND (2026-12-10): their tabs carry a tick and fold their cards. See round.mts. */
  const doneDays = doneThisRound(logRows, ROTATION, nextUpForPage.nextDay, sessionDate);

  /* EVERY ALTERNATIVE GETS ITS OWN KIND OF SET, from the catalogue and its own prescription, before
     the programme reaches the phone. An alt carried no `timed` or `bodyweight`, so the swap inherited
     the slot's: a Hollow Hold in place of the hanging knee raise got a reps box. See `variantType` in
     ladder.ts. A copy, never the cached programme object. */
  const programForPage: Program = {
    ...program,
    days: Object.fromEntries(Object.entries(program.days).map(([k, d]) => [k, {
      ...d,
      blocks: d.blocks.map((b) => ({
        ...b,
        exercises: b.exercises.map((e) => (e.alts ? {
          ...e,
          alts: e.alts.map((a) => { const t = variantType(a); return t ? { ...a, ...t } : a; }),
        } : e)),
      })),
    }])) as Program['days'],
  };

  /* WHAT COULD RIDE IN EACH EMPTY REST, computed on the server so the 103-variant catalogue and the
     whole of equipment.json stay out of the phone's bundle. See src/lib/gym/fill.ts for why this
     is a control he operates rather than another partner an agent picked. No database read. */
  const fillOptions = await computeFillOptions(loggedHistory);

  /* THE EXERCISE NAME FOR A NOTE, not its id. The programme first (slots and their alternatives),
     then the catalogue for an id the programme no longer carries. The id is the last resort. */
  const exerciseName = new Map<string, string>();
  for (const mv of Object.values(movements?.movements ?? {})) {
    for (const v of mv.variants) {
      exerciseName.set(v.id, v.name);
      for (const al of v.aliases ?? []) if (!exerciseName.has(al)) exerciseName.set(al, v.name);
    }
  }
  for (const d of Object.values(program.days)) {
    for (const block of d.blocks) {
      for (const ex of block.exercises) {
        exerciseName.set(ex.id, ex.name);
        for (const al of ex.alts ?? []) exerciseName.set(al.id, al.name);
      }
    }
  }
  /* WHAT THE QUICK-LOG BOX CAN READ HIS TEXT AS: every catalogue variant, its aliases as extra
     names, and every slot or alternative the programme names. Built here so the catalogue reaches
     the phone as a list of names and nothing more. */
  const quickIndex: QuickEntry[] = buildQuickIndex(movements, program.days, gear().bar);
  /* ANY LIFT CAN GO ON A CARD, since 2026-12-08: the card's "Other lift" search lists these. On 12-07
     six of his lifts were on no chip and went into notes. The programme's own alternative first (it
     carries a cue), then the catalogue, each with its own kind of set (`variantType`) so a timed slot
     swapped to a press does not keep a seconds box. A catalogue-only lift shows its `cue` when one was
     drafted for it, never its `note` (the reason it exists, not how to do it). */
  const anyLifts: Alt[] = [];
  {
    const seen = new Set<string>();
    for (const d of Object.values(programForPage.days)) for (const b of d.blocks) for (const e of b.exercises) {
      if (e.log === false) continue;
      for (const a of [e, ...(e.alts ?? [])]) {
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        anyLifts.push({ id: a.id, name: a.name, cue: a.cue, zone: a.zone, station: a.station,
          timed: !!a.timed, bodyweight: !!a.bodyweight,
          progression: a.progression ?? (a.timed ? 'time' : a.bodyweight ? 'reps' : 'weight') });
      }
    }
    for (const mv of Object.values(movements?.movements ?? {})) for (const v of mv.variants) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      const t = variantType({ id: v.id }) ?? { timed: false, bodyweight: false };
      /* A catalogue `cue` when one was drafted for a lift he asked about (his #107, the adductor). */
      anyLifts.push({ id: v.id, name: v.name, cue: (v as { cue?: string }).cue ?? '', zone: v.zone as Alt['zone'], station: v.station ?? null,
        ...t, progression: t.timed ? 'time' : t.bodyweight ? 'reps' : 'weight' });
    }
  }
  /* COUNTED IN THE DATABASE, NOT IN THE ARRAY. `getNotes` caps at 20 and `notes.filter(...)` could
     only ever see what survived the cap, so an unhandled note older than the twentieth would vanish
     from the count with nothing on screen admitting it. Finding 37. */
  const unacted = noteCount.unhandled;

  return (
    <div className="wrap">
      <h1>Gym</h1>
      {/* NO BLURB UNDER THE TITLE, AND THAT IS A DECISION. Removed 2026-08-27 on his ruling, along
        * with three more paragraphs in GymClient. Do not restore it.
        *
        * It read: "Upper/lower split, logged between sets. Every main pattern twice a week since
        * 2026-08-16, heavy on one day and light on the other. Swim, run and bike have their own
        * pages now, in the row above." 93px and 193 characters at 390px, explaining a programme he
        * designed, to him, above the fold, on the page he opens between sets in a gym.
        *
        * His words: "the walls of text are all still there, the text after gym titel is useless".
        * Measured before cutting: 296px and 624 characters of prose sat between the title and the
        * first exercise. That is more than every per-exercise reason on the whole day put together.
        *
        * The hub row at src/app/page.tsx still carries the one-line version, which is where a
        * description of the app belongs: on the page that indexes it, for someone deciding whether
        * to open it. Not inside it. */}
      <GymClient
        program={programForPage} warmups={warmups} cooldowns={cooldowns} extraSuggestions={extraSuggestions}
        nextUp={nextUpForPage} fillOptions={fillOptions} lastSession={lastSession}
        sessionDate={sessionDate} barbellIds={barbellIds()} gear={gear()}
        quickIndex={quickIndex} dayExtras={dayExtras} anyLifts={anyLifts} doneDays={doneDays}
      />

      {/* THE LAST FIVE SESSIONS. Below the workout and above the note box, which is the order he
        * reads the page in: do the session, glance at what the last few looked like, then write a
        * note about today.
        *
        * A SERVER COMPONENT AND NOT PART OF GymClient, on purpose. GymClient is the client bundle
        * that runs the whole logging interaction, and history is read-only: putting it there would
        * ship five sessions of data into the bundle for no interactivity, and would put new markup
        * inside the component `scripts/probe-gym.js` drives.
        *
        * `SETS LOGGED OVER SETS PRESCRIBED` is the column that matters and the reason this exists.
        * On 2026-08-16 the watch recorded 68 minutes of lifting and this app logged ONE set. Nothing
        * displayed those two facts together, so for three months the only available reading was that
        * he had done one set. He had not. */}
      <SessionLog
        rows={logRows.slice(0, 5)}
        total={logTotal}
        variant="log-gym"
        moreHref="/gym/log"
        moreLabel="the whole record"
        columns={[
          /* THE LIVE SESSION NAME FOR THE KEY, since 2026-09-06, not the title stamped at the time.
             `day_title` is stamped when a session starts and never rewritten, so after the 09-03
             relabelling three of five rows here read "Session D", "Lower B" and "Upper A": sessions
             that no longer exist, on the one table meant to tell him what he did. A key that is still
             in the programme prints its current name; anything else falls back to the stamped head. */
          { head: 'Day', cell: (r) => {
            const d = r.day && (r.day in program.days) ? program.days[r.day as DayKey] : null;
            return d ? splitName(d) : (r.dayTitle ? (r.dayTitle.split(':')[0] ?? null) : (r.day ?? null));
          } },
          {
            head: 'Time',
            num: true,
            /* The watch, not the page timer. `finished_at - started_at` is how long the tab was
               open: one session reads 330 minutes and another 130 against the watch's 65. */
            cell: (r) => { const m = r.watchMinutes ?? r.setMinutes; return m != null ? `${m}m` : null; },
          },
          {
            head: 'Sets',
            num: true,
            cell: (r) =>
              (r.setsPrescribed != null ? `${r.setsLogged}/${r.setsPrescribed}` : `${r.setsLogged}`)
              + (r.extrasLogged > 0 ? ` +${r.extrasLogged}` : ''),
          },
        ]}
      />

      {/* THE NOTE BOX HAD NO OTHER END. Notes have been written from the bottom of this page since
          2026-08-16, at his request, and `gym_note` was write-only from the web: the only thing
          that ever read one back was a CLI on the laptop. He could type into it and never see what
          he had typed, which is the shape of a box that stops being believed.

          COLLAPSED. This page is the tallest thing on the site at about ten phone screens, and it
          is the one he opens between sets. A closed summary costs one row.

          THE COUNT OF UNACTED NOTES IS IN THE SUMMARY, not hidden inside. Nine of them were sitting
          unanswered on 2026-08-27, two of which are direct questions about the programme, and
          nothing anywhere showed that. `handled` is set by an agent through scripts/gym-notes.mjs,
          so the number going down is a promise this system either keeps or visibly does not. */}
      {notes.length > 0 && (
        <details className="exgroup ladder-all">
          <summary className="exgroup-label">
            What you have written{' '}
            <span className="tag">
              ({noteCount.total}
              {unacted > 0 ? `, ${unacted} not acted on` : ', all acted on'}
              {noteCount.total > notes.length ? `, newest ${notes.length} shown` : ''})
            </span>
          </summary>
          {/* `note-row`, NOT `ex`. See training.css: `.ex` is what the probe harness selects to find
              today's exercises, and reusing it here made its cardNames() return 28 things on a
              10-exercise day. Every test still passed, which is what makes it worth a comment. */}
          <div className="notelist">
            {notes.map((n) => (
              <div className="note-row" key={n.id}>
                <div className="note-body">{n.body}</div>
                {/* THE EXERCISE, WHERE THERE IS ONE, added 2026-08-31 with gym_note.exercise_id.
                    Reads back what the card sent, so he can see the attachment landed rather than
                    taking the app's word for it. Null on every note written in the box at the end of
                    the page, which is all 37 rows today, and null RENDERS NOTHING: a line saying the
                    app does not know something, on 37 rows, is the wall of text he has objected to
                    three times. The kind is not printed: he chose it, he does not need it read back
                    at him, and the exercise is the half that answers "which one was this about". */}
                <div className="note-meta">
                  {shortDate(n.date)}
                  {n.day_title ? ` · ${n.day_title}` : ''}
                  {n.exercise_id ? ` · ${exerciseName.get(n.exercise_id) ?? n.exercise_id}` : ''}
                  {n.handled ? ' · acted on' : ''}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
