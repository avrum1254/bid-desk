import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { loadManager } from '@/lib/manager';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ok = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function GET(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  const q = new URL(req.url).searchParams;
  const start = q.get('start'), end = q.get('end');
  if (!ok(start) || !ok(end) || start! > end!) return NextResponse.json({ error: { code: 'invalid_request', message: 'Pick a start and end date.' } }, { status: 400 });
  const days = (Date.parse(end!) - Date.parse(start!)) / 864e5 + 1;
  if (days > 95) return NextResponse.json({ error: { code: 'invalid_request', message: 'Pick 95 days or fewer.' } }, { status: 400 });
  try {
    await checkProfile();
    return NextResponse.json(await loadManager(start!, end!, q.get('fresh') === '1'));
  } catch (e) {
    return fail(e);
  }
}
