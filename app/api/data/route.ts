import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/guard';
import { checkProfile } from '@/lib/agentcentral';
import { loadAds } from '@/lib/ads';
import { readSettings, hasStore } from '@/lib/store';
import { rulesReady } from '@/lib/logic';
import { productInfo } from '@/lib/products';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const deny = await requireSession();
  if (deny) return deny;
  try {
    const settings = await readSettings();
    const profile = await checkProfile();
    const R = rulesReady(settings.rules);
    const data = await loadAds(Math.max(1, Math.min(60, Math.round(R.days))));
    return NextResponse.json({ ...data, profile, settings, products: data.products, info: productInfo(), store: hasStore() });
  } catch (e) {
    return fail(e);
  }
}
