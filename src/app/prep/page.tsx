import { redirect } from 'next/navigation';
import { activeSet, attempts, mine } from '@/lib/prep/db';
import { signedIn } from '@/lib/prep/guard';
import PrepClient from './PrepClient';

export const dynamic = 'force-dynamic';

/* An interview practice tool, built 2026-12-13 for one interview and meant to be thrown away or
 * reloaded with the next set. Everything on screen comes from prep_* rows (content/prep/schema.sql);
 * this repo is public and holds no interview content. */
export default async function PrepPage() {
  if (!(await signedIn())) redirect('/login?to=/prep');
  const set = await activeSet();
  if (!set) return <main className="prep-main"><p className="prep-muted">Nothing loaded.</p></main>;
  const [tries, answers] = await Promise.all([attempts(set.id), mine(set.id)]);
  return <PrepClient set={set} initialAttempts={tries} initialMine={answers} />;
}
