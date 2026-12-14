import { callTool, callTools } from './agentcentral';
import type { ProductStat, Row } from './logic';

const chunks = <T,>(a: T[], n: number) => {
  const o: T[][] = [];
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n));
  return o;
};
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const isTarget = (r: any) => String(r.keyword_type || '').startsWith('TARGETING');

export async function loadAds(days: number) {
  // Amazon's reports run on Los Angeles time; end on yesterday there.
  const la = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const end = new Date(Date.UTC(la.getFullYear(), la.getMonth(), la.getDate() - 1));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const range = { start: ymd(start), end: ymd(end), days };

  const [kp, pp] = await callTools([
    { name: 'get_keyword_performance', args: { start_date: range.start, end_date: range.end, limit: 500, sort_by: 'spend', sort_order: 'desc' } },
    { name: 'get_product_performance', args: { start_date: range.start, end_date: range.end, limit: 500, sort_by: 'spend', sort_order: 'desc' } },
  ]);

  const ag: Record<string, Record<string, number>> = {};
  const products: Record<string, ProductStat> = {};
  for (const p of pp?.rows || []) {
    const a = String(p.advertised_asin || '');
    if (!a) continue;
    const g = String(p.ad_group_id);
    ag[g] = ag[g] || {};
    ag[g][a] = (ag[g][a] || 0) + (+p.sales || 0) + (+p.spend || 0) + 0.01;
    const P = (products[a] = products[a] || { asin: a, sku: p.advertised_sku, spend: 0, sales: 0, units: 0, orders: 0, clicks: 0 });
    P.spend += +p.spend || 0;
    P.sales += +p.sales || 0;
    P.units += +p.units_sold || 0;
    P.orders += +p.orders || 0;
    P.clicks += +p.clicks || 0;
  }

  const rows: Row[] = (kp?.rows || [])
    .filter((r: any) => r.keyword_id && (+r.clicks || 0) > 0)
    .map((r: any) => ({
      id: String(r.keyword_id),
      type: isTarget(r) ? 'target' : 'keyword',
      text: String(r.keyword ?? ''),
      match: String(r.match_type || (isTarget(r) ? 'target' : r.keyword_type || '')),
      campaign: String(r.campaign_name ?? ''),
      adGroupId: String(r.ad_group_id),
      clicks: +r.clicks || 0,
      orders: +r.orders || 0,
      spend: +r.spend || 0,
      sales: +r.sales || 0,
      acos: r.acos == null ? null : +r.acos,
      cpc: +r.cpc || 0,
      asins: Object.entries(ag[String(r.ad_group_id)] || {}),
      bid: null,
      state: null,
      serving: '',
    }));

  await attachLiveBids(rows);
  return { range, rows, products, readAt: new Date().toISOString() };
}

// Reads today's bid and state for each keyword and target straight from Amazon.
export async function attachLiveBids(rows: Row[]) {
  const live: Record<string, any> = {};
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  for (const c of chunks(rows.filter((r) => r.type === 'keyword').map((r) => r.id), 100)) calls.push({ name: 'get_sp_entities_live', args: { entity_type: 'keyword', ids: c, max_results: 100 } });
  for (const c of chunks(rows.filter((r) => r.type === 'target').map((r) => r.id), 100)) calls.push({ name: 'get_sp_entities_live', args: { entity_type: 'target', ids: c, max_results: 100 } });
  const res = calls.length ? await callTools(calls) : [];
  for (const p of res) for (const x of p?.rows || []) live[String(x.keywordId ?? x.targetId)] = x;

  const needGroups = new Set<string>();
  const useDefault = new Set<string>();
  for (const r of rows) {
    const x = live[r.id];
    if (!x) continue;
    r.state = x.state ?? null;
    r.serving = x.extendedData?.servingStatus || '';
    if (x.bid != null) r.bid = +x.bid;
    else {
      useDefault.add(r.id);
      needGroups.add(String(x.adGroupId || r.adGroupId));
    }
  }
  if (needGroups.size) {
    const gb: Record<string, number> = {};
    const gres = await callTools(chunks([...needGroups], 100).map((c) => ({ name: 'get_sp_entities_live', args: { entity_type: 'ad_group', ids: c, max_results: 100 } })));
    for (const p of gres) for (const x of p?.rows || []) gb[String(x.adGroupId)] = +x.defaultBid;
    for (const r of rows) if (useDefault.has(r.id) && gb[r.adGroupId] != null) r.bid = gb[r.adGroupId];
  }
}

export type Update = { id: string; type: 'keyword' | 'target'; bid: number };

export async function sendBids(updates: Update[], confirm: boolean, stamp: string) {
  const kw = updates.filter((u) => u.type === 'keyword');
  const tg = updates.filter((u) => u.type === 'target');
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const reason = 'Bid desk: ACOS and margin rules, approved in app';
  chunks(kw, 100).forEach((c, i) =>
    calls.push({ name: 'update_keyword_bids', args: { updates: c.map((u) => ({ keyword_id: u.id, bid: u.bid })), confirm, ...(confirm ? { idempotency_key: `biddesk-${stamp}-k${i}`, reason, actor: 'bid-desk-app' } : {}) } }),
  );
  chunks(tg, 100).forEach((c, i) =>
    calls.push({ name: 'update_target_bids', args: { updates: c.map((u) => ({ target_id: u.id, bid: u.bid })), confirm, ...(confirm ? { idempotency_key: `biddesk-${stamp}-t${i}`, reason, actor: 'bid-desk-app' } : {}) } }),
  );
  const res = await callTools(calls);
  const out: Record<string, { current: number | null; status: string; message?: string }> = {};
  for (const p of res) {
    for (const x of p?.rows || p?.results || p?.updates || []) {
      const id = String(x.keyword_id ?? x.target_id ?? x.keywordId ?? x.targetId ?? '');
      if (!id) continue;
      out[id] = { current: x.current_bid == null ? null : +x.current_bid, status: String(x.status ?? (x.success === false ? 'failed' : 'ok')), message: x.message ?? x.error ?? undefined };
    }
  }
  return { byId: out, raw: res };
}

export { callTool };
