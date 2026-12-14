import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { callTool, callTools } from '@/lib/agentcentral';
import { loadAds } from '@/lib/ads';
import { loadManager } from '@/lib/manager';
import { loadPlan } from '@/lib/plan';
import { storeCheck } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Health check for setup problems. Needs DIAG_TOKEN and returns only step names, timings,
// row counts and error messages: no ad data, keys or settings.
export async function GET(req: Request) {
  const want = process.env.DIAG_TOKEN || '';
  const got = new URL(req.url).searchParams.get('t') || '';
  if (!want || want.length !== got.length || !timingSafeEqual(Buffer.from(want), Buffer.from(got))) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const out: any[] = [];
  const env = ['SESSION_SECRET', 'APP_PASSWORD', 'AGENT_CENTRAL_API_KEY', 'ALLOWED_ADS_PROFILE_ID'].map((k) => [k, !!process.env[k], (process.env[k] || '').length]);
  out.push({ step: 'env', env });
  const run = async (step: string, fn: () => Promise<any>) => {
    const t = Date.now();
    try {
      const r = await fn();
      out.push({ step, ok: true, ms: Date.now() - t, ...r });
    } catch (e) {
      out.push({ step, ok: false, ms: Date.now() - t, error: String((e as Error)?.message || e).slice(0, 500), code: (e as any)?.code });
    }
  };
  await run('account_info', async () => { const i = await callTool('get_account_info', {}); return { profiles: i?.amazon_ads?.enabled_profile_ids, def: i?.amazon_ads?.default_profile_id, allowed: process.env.ALLOWED_ADS_PROFILE_ID || null, keys: Object.keys(i || {}).slice(0, 12) }; });
  const q = new URL(req.url).searchParams;
  if (q.get('st')) {
    await run('store', async () => storeCheck());
    return NextResponse.json({ out });
  }
  if (q.get('m')) {
    await run('manager', async () => { const d = await loadManager(q.get('s') || '2026-11-14', q.get('e') || '2026-12-13', true); return { campaigns: d.campaigns.length, groups: d.groups.length, targets: d.targets.length, terms: d.terms.length, places: d.places.length, products: d.products.length, liveCamp: d.campaigns.filter((c) => c.budget != null).length, liveBids: d.targets.filter((t) => t.bid != null).length, tosSet: d.campaigns.filter((c) => c.tosPct > 0).length, withTop: d.campaigns.filter((c) => c.pl.top).length, withPP: d.campaigns.filter((c) => c.pl.pp).length, withRos: d.campaigns.filter((c) => c.pl.ros).length, tosIS: d.targets.filter((t) => t.tos != null).length, same: d.campaigns.filter((c) => c.sameSales != null).length, ntb: d.campaigns.filter((c) => c.ntbOrders != null).length, sample: d.campaigns.slice(0, 2).map((c) => ({ state: c.state, budget: c.budget, tos: c.tosPct, asins: c.asins.length, spend: c.spend })) }; });
    return NextResponse.json({ out });
  }
  if (q.get('p')) {
    await run('plan', async () => { const d = await loadPlan(true); return { days: d.days.length, brThrough: d.brThrough, lastDay: d.days[d.days.length - 1] }; });
    return NextResponse.json({ out });
  }
  await run('loadAds_30', async () => { const d = await loadAds(30); return { rows: d.rows.length, products: Object.keys(d.products).length }; });
  await run('tacos_one_day', async () => { const [r] = await callTools([{ name: 'get_tacos', args: { start_date: '2026-12-05', end_date: '2026-12-05', include_zero_sales: true } }]); return { rows: r?.rows?.length }; });
  return NextResponse.json({ at: new Date().toISOString(), region: process.env.VERCEL_REGION || null, out });
}
