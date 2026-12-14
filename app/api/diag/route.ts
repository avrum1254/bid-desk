import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { callTool, callTools } from '@/lib/agentcentral';
import { loadAds } from '@/lib/ads';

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
  await run('loadAds_30', async () => { const d = await loadAds(30); return { rows: d.rows.length, products: Object.keys(d.products).length }; });
  await run('tacos_one_day', async () => { const [r] = await callTools([{ name: 'get_tacos', args: { start_date: '2026-12-05', end_date: '2026-12-05', include_zero_sales: true } }]); return { rows: r?.rows?.length }; });
  return NextResponse.json({ at: new Date().toISOString(), region: process.env.VERCEL_REGION || null, out });
}
