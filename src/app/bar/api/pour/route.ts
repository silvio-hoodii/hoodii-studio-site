import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/auth-server';
import { DRINK_IDS, VERDICTS, type Verdict } from '@/lib/bar/content';
import { addPour } from '@/lib/bar/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** "How was it?" after a drink: a verdict, a note, or both. */
export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ ok: false, error: 'locked' }, { status: 401 });
  try {
    const b = await req.json();
    const drink = String(b?.drink ?? '');
    if (!DRINK_IDS.has(drink)) return NextResponse.json({ ok: false, error: 'unknown drink' }, { status: 400 });
    const verdict = VERDICTS.includes(b?.verdict) ? (b.verdict as Verdict) : null;
    const note = typeof b?.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 4000) : null;
    if (!verdict && !note) return NextResponse.json({ ok: false, error: 'nothing to save' }, { status: 400 });
    const clientId = typeof b?.clientId === 'string' && /^[\w-]{8,64}$/.test(b.clientId) ? b.clientId : null;
    const pour = await addPour({ drink, verdict, note, clientId });
    return NextResponse.json({ ok: true, pour });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
