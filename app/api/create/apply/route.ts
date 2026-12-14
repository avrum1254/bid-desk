import { NextResponse } from 'next/server';
import { requireSession, sameOrigin } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { canonNew, createNew, parseNew } from '@/lib/create';
import { checkText } from '@/lib/review';
import { addHistory } from '@/lib/store';
import { forgetManager } from '@/lib/manager';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Creates the reviewed campaign on Amazon. Only runs for the exact campaign the user previewed.
export async function POST(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Wrong origin.' } }, { status: 403 });
  const body = await req.json().catch(() => null);
  const c = parseNew(body);
  if (typeof c === 'string') return NextResponse.json({ error: { code: 'invalid_request', message: c } }, { status: 400 });
  const review = await checkText(String(body?.token || ''), canonNew(c), 'new-campaign');
  if (!review.ok) return NextResponse.json({ error: { code: 'not_reviewed', message: review.why } }, { status: 409 });
  try {
    await checkProfile();
    const { steps, campaignId } = await createNew(c, review.stamp);
    forgetManager();
    const failed = steps.filter((s) => s.status === 'failed').length;
    await addHistory({
      at: new Date().toISOString(), ok: steps.length - failed, failed,
      changes: steps.map((s) => ({ key: `new:${campaignId || 'none'}:${s.step}`, id: s.id || campaignId || '', kind: 'create', type: 'campaign', text: `${c.name}: ${s.step}${s.count > 1 ? ` (${s.count})` : ''}`, from: null, to: s.status === 'ok' ? 'created' : s.status, result: s.status + (s.message ? ': ' + s.message : '') })),
    }).catch(() => {});
    return NextResponse.json({ steps, campaignId, failed });
  } catch (e) {
    return fail(e);
  }
}
