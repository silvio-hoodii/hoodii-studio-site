import { isAuthed } from '@/lib/auth-server';
import { readState } from '@/lib/bar/db';
import BarClient from './BarClient';

export const dynamic = 'force-dynamic';

/* The home bar, built 2026-12-19 from the page made with him at the 12-18 party. Recipes come from
 * content/bar/bar.json (imported by the client); only what he sets lives in Neon (bar_* tables).
 *
 * The page is public like the gym, but a note can name a guest ("too bitter for Ana"), so note text
 * reaches only a signed-in device. Verdicts, bottle levels and label answers stay public. */
export default async function BarPage() {
  const [state, authed] = await Promise.all([readState(), isAuthed()]);
  const pours = authed ? state.pours : state.pours.map((p) => ({ ...p, note: null }));
  return <BarClient initialLevels={state.levels} initialFacts={state.facts} initialPours={pours} />;
}
