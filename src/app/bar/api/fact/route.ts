import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/auth-server';
import { BAR } from '@/lib/bar/content';
import { setFact } from '@/lib/bar/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** His answer to one open question in bar.json `facts`. value null clears it. */
export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ ok: false, error: 'locked' }, { status: 401 });
  try {
    const b = await req.json();
    const fact = BAR.facts.find((f) => f.key === String(b?.key ?? ''));
    if (!fact) return NextResponse.json({ ok: false, error: 'unknown question' }, { status: 400 });
    const value = b?.value === null ? null : String(b?.value ?? '');
    if (value !== null && !fact.options.some((o) => o.value === value))
      return NextResponse.json({ ok: false, error: 'bad answer' }, { status: 400 });
    await setFact(fact.key, value);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
