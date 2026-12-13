import { NextResponse } from 'next/server';
import { addAttempt, setById } from '@/lib/prep/db';
import { signedIn } from '@/lib/prep/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One spoken (or typed) answer. Stats are computed on the phone by src/lib/prep/analyse.ts and
 *  stored as sent; the text is what the assistant reads back later. */
export async function POST(req: Request) {
  if (!(await signedIn())) return NextResponse.json({ ok: false, error: 'locked' }, { status: 401 });
  try {
    const b = await req.json();
    const said = String(b?.said ?? '').trim();
    const qid = String(b?.qid ?? '').trim().slice(0, 40);
    if (!said || !qid) return NextResponse.json({ ok: false, error: 'qid and said required' }, { status: 400 });
    if (said.length > 20000) return NextResponse.json({ ok: false, error: 'too long' }, { status: 400 });
    // Saved against the set the answer was given for, active or not: reloading the questions while
    // he practises must not cost him the answer on screen. Refused only if that set no longer exists.
    const set = await setById(String(b?.setId ?? ''));
    if (!set) return NextResponse.json({ ok: false, error: 'set gone' }, { status: 409 });
    const ticks = Array.isArray(b?.ticks) ? b.ticks.filter((n: unknown) => Number.isInteger(n)).slice(0, 20) : [];
    const seconds = Math.max(0, Math.min(3600, Math.round(Number(b?.seconds) || 0)));
    const clientId = typeof b?.clientId === 'string' && /^[\w-]{8,64}$/.test(b.clientId) ? b.clientId : null;
    const saved = await addAttempt({ setId: set.id, qid, clientId, said, seconds, ticks, stats: b?.stats ?? {} });
    return NextResponse.json({ ok: true, ...saved });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
