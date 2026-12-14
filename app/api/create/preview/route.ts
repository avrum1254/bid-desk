import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { requireSession, sameOrigin } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { canonNew, parseNew, previewNew } from '@/lib/create';
import { signText } from '@/lib/review';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Checks a new campaign with Amazon without creating anything.
export async function POST(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Wrong origin.' } }, { status: 403 });
  const c = parseNew(await req.json().catch(() => null));
  if (typeof c === 'string') return NextResponse.json({ error: { code: 'invalid_request', message: c } }, { status: 400 });
  try {
    await checkProfile();
    const steps = await previewNew(c);
    const ok = !steps.some((s) => s.status === 'failed');
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomUUID().slice(0, 8);
    return NextResponse.json({ steps, campaign: c, token: ok ? await signText(canonNew(c), stamp, 'new-campaign') : null });
  } catch (e) {
    return fail(e);
  }
}
