import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { loadPlan } from '@/lib/plan';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  const deny = await requireSession();
  if (deny) return deny;
  try {
    await checkProfile();
    const force = new URL(req.url).searchParams.get('fresh') === '1';
    return NextResponse.json(await loadPlan(force));
  } catch (e) {
    return fail(e);
  }
}
