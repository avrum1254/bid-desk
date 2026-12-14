import { NextResponse } from 'next/server';
import { requireSession, sameOrigin } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { keyOf, parseChanges, sendChanges, valueOf } from '@/lib/changes';
import { checkReview } from '@/lib/review';
import { addHistory } from '@/lib/store';
import { forgetManager } from '@/lib/manager';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Changes live ads. Only runs for the exact list the user reviewed and tapped Apply on.
export async function POST(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Wrong origin.' } }, { status: 403 });
  const body = await req.json().catch(() => null);
  const updates = parseChanges(body);
  if (typeof updates === 'string') return NextResponse.json({ error: { code: 'invalid_request', message: updates } }, { status: 400 });
  const review = await checkReview(String(body?.token || ''), updates);
  if (!review.ok) return NextResponse.json({ error: { code: 'not_reviewed', message: review.why } }, { status: 409 });
  try {
    await checkProfile();
    const results = await sendChanges(updates, true, review.stamp);
    forgetManager();
    const meta: Record<string, { text: string; from: number | string | null }> = body?.meta || {};
    const changes = updates.map((u) => {
      const k = keyOf(u);
      const r = results[k];
      return { key: k, id: u.id, kind: u.kind, type: u.type, text: String(meta[k]?.text ?? meta[u.id]?.text ?? '').slice(0, 200), from: r?.current ?? meta[k]?.from ?? meta[u.id]?.from ?? null, to: valueOf(u), result: r ? r.status : 'unknown' };
    });
    const failed = changes.filter((c) => /fail|error|reject|invalid|unknown/i.test(c.result)).length;
    await addHistory({ at: new Date().toISOString(), ok: changes.length - failed, failed, changes }).catch(() => {});
    return NextResponse.json({ results, changes, failed });
  } catch (e) {
    return fail(e);
  }
}
