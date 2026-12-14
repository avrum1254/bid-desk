import { NextResponse } from 'next/server';
import { requireSession, sameOrigin } from '@/lib/guard';
import { readSettings, writeSettings } from '@/lib/store';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  const deny = await requireSession();
  if (deny) return deny;
  return NextResponse.json({ settings: await readSettings() });
}

export async function PUT(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Wrong origin.' } }, { status: 403 });
  try {
    return NextResponse.json({ settings: await writeSettings(await req.json()) });
  } catch (e) {
    return fail(e);
  }
}
