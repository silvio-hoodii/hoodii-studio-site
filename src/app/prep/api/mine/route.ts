import { NextResponse } from 'next/server';
import { saveMine, setById } from '@/lib/prep/db';
import { signedIn } from '@/lib/prep/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** His own answer to one prompt (a story detail only he knows). Overwrites the previous version. */
export async function POST(req: Request) {
  if (!(await signedIn())) return NextResponse.json({ ok: false, error: 'locked' }, { status: 401 });
  try {
    const b = await req.json();
    const key = String(b?.key ?? '').trim();
    const body = String(b?.body ?? '');
    if (!key) return NextResponse.json({ ok: false, error: 'key required' }, { status: 400 });
    if (body.length > 20000) return NextResponse.json({ ok: false, error: 'too long' }, { status: 400 });
    // The set the page was opened on, active or not (see the attempt route).
    const set = await setById(String(b?.setId ?? ''));
    if (!set) return NextResponse.json({ ok: false, error: 'set gone' }, { status: 409 });
    if (!set.data.mine.some((m) => m.key === key)) return NextResponse.json({ ok: false, error: 'unknown key' }, { status: 400 });
    await saveMine(set.id, key, body.trim());
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
