import { NextResponse } from 'next/server';
import { addTaps } from '@/lib/gym/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A batch of taps from /gym (src/app/gym/use-taps.ts). Gated by src/proxy.ts like every POST here. The same batch twice is one row. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { key?: unknown; date?: unknown; taps?: unknown } | null;
  if (typeof b?.key !== 'string' || b.key.length > 80 || !/^\d{4}-\d\d-\d\d$/.test(String(b?.date)) || !Array.isArray(b?.taps) || !b.taps.length || b.taps.length > 400) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const taps = (b.taps as Record<string, unknown>[]).map((t) => ({
    at: Number(t?.at) || 0, what: String(t?.what ?? '').slice(0, 80), lift: t?.lift == null ? null : String(t.lift).slice(0, 80),
    set: Number(t?.set) || null, x: Number(t?.x) || 0, y: Number(t?.y) || 0, h: Number(t?.h) || 0,
  }));
  try {
    await addTaps(b.key, String(b.date), taps);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
