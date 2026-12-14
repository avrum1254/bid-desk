import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { requireSession, sameOrigin } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { parseChanges, sendChanges } from '@/lib/changes';
import { signReview } from '@/lib/review';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Asks Amazon (through agentcentral) what each change would do, without changing anything.
export async function POST(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Wrong origin.' } }, { status: 403 });
  const updates = parseChanges(await req.json().catch(() => null));
  if (typeof updates === 'string') return NextResponse.json({ error: { code: 'invalid_request', message: updates } }, { status: 400 });
  try {
    await checkProfile();
    const preview = await sendChanges(updates, false, 'preview');
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomUUID().slice(0, 8);
    return NextResponse.json({ preview, token: await signReview(updates, stamp) });
  } catch (e) {
    return fail(e);
  }
}
