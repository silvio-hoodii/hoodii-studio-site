import { readState } from '@/lib/bar/db';
import BarClient from './BarClient';

export const dynamic = 'force-dynamic';

/* The home bar, built 2026-12-19 from the page made with him at the 12-18 party. Recipes come from
 * content/bar/bar.json (imported by the client); only what he sets lives in Neon (bar_* tables). */
export default async function BarPage() {
  const state = await readState();
  return <BarClient initialLevels={state.levels} initialFacts={state.facts} initialPours={state.pours} />;
}
