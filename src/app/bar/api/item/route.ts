import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/auth-server';
import { ITEM_IDS, LEVELS, type Level } from '@/lib/bar/content';
import { setLevel } from '@/lib/bar/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Have / low / out for one bottle or fresh item. level null clears it back to "not checked". */
export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ ok: false, error: 'locked' }, { status: 401 });
  try {
    const b = await req.json();
    const id = String(b?.id ?? '');
    const level = b?.level === null ? null : String(b?.level ?? '');
    if (!ITEM_IDS.has(id)) return NextResponse.json({ ok: false, error: 'unknown item' }, { status: 400 });
    if (level !== null && !LEVELS.includes(level as Level))
      return NextResponse.json({ ok: false, error: 'bad level' }, { status: 400 });
    await setLevel(id, level as Level | null);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
