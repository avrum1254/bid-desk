import { callTools } from './agentcentral';

// Campaign Manager data for one date range: campaigns, ad groups, keywords and targets,
// search terms, placements and products, with live state, bids, budgets and placement percents.
export type M = {
  impressions: number; clicks: number; spend: number; sales: number; orders: number; units: number;
  ctr: number | null; cpc: number | null; acos: number | null; roas: number | null; cvr: number | null; tos: number | null;
  // Sales of the advertised product itself, and new-to-brand numbers, when Amazon reports them at this level.
  sameSales: number | null; sameOrders: number | null; sameUnits: number | null; ntbOrders: number | null; ntbSales: number | null;
};
export type PlaceKey = 'top' | 'ros' | 'pp';
export type Camp = M & { id: string; name: string; state: string; serving: string; budget: number | null; strategy: string; targeting: string; tosPct: number; ppPct: number; rosPct: number; asins: string[]; pacingDays: number; outDays: number; usageAvg: number | null; pl: Partial<Record<PlaceKey, M>> };
export type Group = M & { id: string; name: string; campaignId: string; campaignName: string; state: string; defaultBid: number | null; asins: string[] };
export type Target = M & { id: string; type: 'keyword' | 'target'; text: string; match: string; campaignId: string; campaignName: string; adGroupId: string; adGroupName: string; state: string; serving: string; bid: number | null; asins: [string, number][] };
export type Term = M & { term: string; keyword: string; match: string; campaignId: string; campaignName: string; adGroupId: string; adGroupName: string };
export type Place = M & { campaignId: string; campaignName: string; placement: string; code: string | null };
export type Prod = M & { asin: string; sku: string; totalSales: number | null; totalUnits: number | null; sessions: number | null; tacos: number | null; adSpendAll: number | null };
export type Manager = { start: string; end: string; readAt: string; campaigns: Camp[]; groups: Group[]; targets: Target[]; terms: Term[]; places: Place[]; products: Prod[] };

const chunks = <T,>(a: T[], n: number) => {
  const o: T[][] = [];
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n));
  return o;
};
const n = (v: unknown) => (v == null || v === '' || Number.isNaN(+v!) ? null : +v!);
const m = (r: any): M => ({
  impressions: +r.impressions || 0, clicks: +r.clicks || 0, spend: +r.spend || 0, sales: +r.sales || 0, orders: +r.orders || 0, units: +r.units_sold || 0,
  ctr: n(r.ctr), cpc: n(r.cpc), acos: n(r.acos), roas: n(r.roas), cvr: n(r.cvr), tos: n(r.top_of_search_impression_share),
  sameSales: n(r.same_sku_sales), sameOrders: n(r.same_sku_orders), sameUnits: n(r.same_sku_units_sold), ntbOrders: n(r.ntb_orders), ntbSales: n(r.ntb_sales),
});
const addN = (list: M[], k: 'sameSales' | 'sameOrders' | 'sameUnits' | 'ntbOrders' | 'ntbSales') => (list.some((x) => x[k] != null) ? list.reduce((a, x) => a + (x[k] ?? 0), 0) : null);
export const placeKey = (classification: string, code?: string | null): PlaceKey | null => {
  const c = (code || '') + ' ' + classification;
  if (/TOP|Top of Search/i.test(c)) return 'top';
  if (/PRODUCT_PAGE|Detail Page|Product Page/i.test(c)) return 'pp';
  if (/REST_OF_SEARCH|Other on-Amazon|Rest of Search/i.test(c)) return 'ros';
  return null;
};
export const sumM = (list: M[]): M => {
  const t = list.reduce((a, x) => ({ impressions: a.impressions + x.impressions, clicks: a.clicks + x.clicks, spend: a.spend + x.spend, sales: a.sales + x.sales, orders: a.orders + x.orders, units: a.units + x.units }), { impressions: 0, clicks: 0, spend: 0, sales: 0, orders: 0, units: 0 });
  return { ...t, ctr: t.impressions ? (t.clicks / t.impressions) * 100 : null, cpc: t.clicks ? t.spend / t.clicks : null, acos: t.sales ? (t.spend / t.sales) * 100 : null, roas: t.spend ? t.sales / t.spend : null, cvr: t.clicks ? (t.orders / t.clicks) * 100 : null, tos: null,
    sameSales: addN(list, 'sameSales'), sameOrders: addN(list, 'sameOrders'), sameUnits: addN(list, 'sameUnits'), ntbOrders: addN(list, 'ntbOrders'), ntbSales: addN(list, 'ntbSales') };
};

const cache = new Map<string, { at: number; v: Manager }>();
export const forgetManager = () => cache.clear();

export async function loadManager(start: string, end: string, force = false): Promise<Manager> {
  const ck = start + ':' + end;
  const hit = cache.get(ck);
  if (!force && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.v;
  const d = { start_date: start, end_date: end };
  const pStart = new Date(end + 'T00:00:00Z');
  pStart.setUTCDate(pStart.getUTCDate() - 13);
  const [cp, ap, kp0, st0, pl, pp0, tc] = await callTools([
    { name: 'get_campaign_performance', args: { ...d, limit: 1000 } },
    { name: 'get_adgroup_performance', args: { ...d, limit: 1000 } },
    { name: 'get_keyword_performance', args: { ...d, limit: 1000 } },
    { name: 'get_search_terms', args: { ...d, limit: 1000, ad_product: 'SP' } },
    { name: 'get_placement_breakdown', args: { ...d, limit: 1000 } },
    { name: 'get_product_performance', args: { ...d, limit: 1000 } },
    { name: 'get_tacos', args: { ...d, limit: 200, include_zero_sales: true } },
  ], 7);

  // Long lists come back 200 rows at a time; read up to 1,000 rows of each.
  const more = async (first: any, name: string, args: Record<string, unknown>) => {
    const rows = [...(first?.rows || [])];
    let next = first?.pagination?.has_more ? first.pagination.next_offset : null;
    while (next != null && rows.length < 1000) {
      const [p] = await callTools([{ name, args: { ...args, offset: next } }]);
      rows.push(...(p?.rows || []));
      next = p?.pagination?.has_more ? p.pagination.next_offset : null;
    }
    return { rows };
  };
  const [kp, st, pp, bp] = await Promise.all([
    more(kp0, 'get_keyword_performance', { ...d, limit: 1000 }),
    more(st0, 'get_search_terms', { ...d, limit: 1000, ad_product: 'SP' }),
    more(pp0, 'get_product_performance', { ...d, limit: 1000 }),
    callTools([{ name: 'get_budget_pacing', args: { start_date: pStart.toISOString().slice(0, 10), end_date: end, latest_only: true, limit: 1000 } }]).then((r) => r[0]).catch(() => null),
  ]);

  // Which products each ad group and campaign advertises, weighted by spend and sales.
  const agAsin: Record<string, Record<string, number>> = {};
  const campAsin: Record<string, Set<string>> = {};
  const prod: Record<string, { sku: string; rows: M[] }> = {};
  for (const r of pp?.rows || []) {
    const a = String(r.advertised_asin || '');
    if (!a) continue;
    const g = String(r.ad_group_id ?? '');
    agAsin[g] = agAsin[g] || {};
    agAsin[g][a] = (agAsin[g][a] || 0) + (+r.spend || 0) + (+r.sales || 0) + 0.01;
    (campAsin[String(r.campaign_id)] = campAsin[String(r.campaign_id)] || new Set()).add(a);
    (prod[a] = prod[a] || { sku: String(r.advertised_sku || ''), rows: [] }).rows.push(m(r));
  }

  const isT = (r: any) => String(r.keyword_type || '').startsWith('TARGETING');
  const targets: Target[] = (kp?.rows || []).filter((r: any) => r.keyword_id).map((r: any) => ({
    ...m(r), id: String(r.keyword_id), type: isT(r) ? 'target' : 'keyword', text: String(r.keyword ?? ''),
    match: String(r.match_type || (isT(r) ? 'Target' : r.keyword_type || '')), campaignId: String(r.campaign_id), campaignName: String(r.campaign_name ?? ''),
    adGroupId: String(r.ad_group_id), adGroupName: String(r.ad_group_name ?? ''), state: '', serving: '', bid: null, asins: Object.entries(agAsin[String(r.ad_group_id)] || {}),
  }));
  const campaigns: Camp[] = (cp?.rows || []).map((r: any) => ({
    ...m(r), id: String(r.campaign_id), name: String(r.campaign_name ?? ''), state: String(r.campaign_status || ''), serving: '', budget: null,
    strategy: String(r.bidding_strategy || ''), targeting: '', tosPct: 0, ppPct: 0, rosPct: 0, asins: [...(campAsin[String(r.campaign_id)] || [])],
    pacingDays: 0, outDays: 0, usageAvg: null, pl: {},
  }));
  // Budget used by midday on each of the last 14 days. 90% or more by then means it runs out early.
  const pace: Record<string, number[]> = {};
  for (const r of bp?.rows || []) if (r?.campaign_status === 'ENABLED' && r.budget_usage_percent != null) (pace[String(r.campaign_id)] = pace[String(r.campaign_id)] || []).push(+r.budget_usage_percent);
  for (const c of campaigns) {
    const u = pace[c.id] || [];
    c.pacingDays = u.length; c.outDays = u.filter((x) => x >= 90).length; c.usageAvg = u.length ? u.reduce((a, b) => a + b, 0) / u.length : null;
  }
  const groups: Group[] = (ap?.rows || []).map((r: any) => ({
    ...m(r), id: String(r.ad_group_id), name: String(r.ad_group_name ?? ''), campaignId: String(r.campaign_id), campaignName: String(r.campaign_name ?? ''),
    state: '', defaultBid: null, asins: Object.keys(agAsin[String(r.ad_group_id)] || {}),
  }));
  const terms: Term[] = (st?.rows || []).map((r: any) => ({
    ...m(r), term: String(r.search_term ?? ''), keyword: String(r.keyword ?? ''), match: String(r.match_type ?? ''), campaignId: String(r.campaign_id ?? ''),
    campaignName: String(r.campaign_name ?? ''), adGroupId: String(r.ad_group_id ?? ''), adGroupName: String(r.ad_group_name ?? ''),
  }));
  const places: Place[] = (pl?.rows || []).map((r: any) => ({
    ...m(r), campaignId: String(r.campaign_id), campaignName: String(r.campaign_name ?? ''), placement: String(r.placement_classification ?? ''), code: r.placement_code ?? null,
  }));
  // Top of search, rest of search and product pages, per campaign.
  const byCamp: Record<string, Partial<Record<PlaceKey, M[]>>> = {};
  for (const p of places) {
    const k = placeKey(p.placement, p.code);
    if (!k) continue;
    const b = (byCamp[p.campaignId] = byCamp[p.campaignId] || {});
    (b[k] = b[k] || []).push(p);
  }
  for (const c of campaigns) for (const [k, list] of Object.entries(byCamp[c.id] || {})) c.pl[k as PlaceKey] = sumM(list!);
  const tac: Record<string, any> = {};
  for (const r of tc?.rows || []) tac[String(r.asin)] = r;
  const products: Prod[] = [...new Set([...Object.keys(prod), ...Object.keys(tac)])].map((a) => {
    const t = tac[a];
    return {
      ...sumM(prod[a]?.rows || []), asin: a, sku: prod[a]?.sku || String(t?.sku || ''),
      totalSales: t ? +t.total_sales || 0 : null, totalUnits: t ? +t.total_units || 0 : null, sessions: t ? +t.sessions || 0 : null,
      tacos: t?.tacos == null ? null : +t.tacos, adSpendAll: t ? +t.ad_spend || 0 : null,
    };
  });

  // Live state, bids, budgets and placement percents straight from Amazon.
  const live: { name: string; args: Record<string, unknown> }[] = [];
  const tag: string[] = [];
  const add = (kind: string, args: Record<string, unknown>) => { live.push({ name: 'get_sp_entities_live', args }); tag.push(kind); };
  for (const g of chunks(campaigns.map((c) => c.id), 100)) add('campaign', { entity_type: 'campaign', campaign_ids: g, max_results: 100 });
  for (const g of chunks(groups.map((c) => c.id), 100)) add('ad_group', { entity_type: 'ad_group', ad_group_ids: g, max_results: 100 });
  for (const g of chunks(targets.filter((t) => t.type === 'keyword').map((t) => t.id), 100)) add('keyword', { entity_type: 'keyword', ids: g, max_results: 100 });
  for (const g of chunks(targets.filter((t) => t.type === 'target').map((t) => t.id), 100)) add('target', { entity_type: 'target', ids: g, max_results: 100 });
  const lres = live.length ? await callTools(live, 8) : [];
  const L: Record<string, Record<string, any>> = { campaign: {}, ad_group: {}, keyword: {}, target: {} };
  lres.forEach((p, i) => { for (const x of p?.rows || []) L[tag[i]][String(x.campaignId ?? x.adGroupId ?? x.keywordId ?? x.targetId)] = x; });
  // Ad group and keyword rows carry campaignId too, so read them by their own id field.
  for (const k of ['ad_group', 'keyword', 'target']) {
    const f = k === 'ad_group' ? 'adGroupId' : k === 'keyword' ? 'keywordId' : 'targetId';
    L[k] = {};
    lres.forEach((p, i) => { if (tag[i] === k) for (const x of p?.rows || []) L[k][String(x[f])] = x; });
  }
  for (const c of campaigns) {
    const x = L.campaign[c.id];
    if (!x) continue;
    c.state = x.state || c.state; c.serving = x.extendedData?.servingStatus || ''; c.budget = n(x.budget?.budget);
    c.strategy = x.dynamicBidding?.strategy || c.strategy; c.targeting = x.targetingType || '';
    for (const b of x.dynamicBidding?.placementBidding || []) {
      if (b.placement === 'PLACEMENT_TOP') c.tosPct = +b.percentage || 0;
      if (b.placement === 'PLACEMENT_PRODUCT_PAGE') c.ppPct = +b.percentage || 0;
      if (b.placement === 'PLACEMENT_REST_OF_SEARCH') c.rosPct = +b.percentage || 0;
    }
  }
  for (const g of groups) { const x = L.ad_group[g.id]; if (x) { g.state = x.state || ''; g.defaultBid = n(x.defaultBid); } }
  for (const t of targets) {
    const x = L[t.type][t.id];
    if (!x) continue;
    t.state = x.state || ''; t.serving = x.extendedData?.servingStatus || '';
    t.bid = x.bid != null ? +x.bid : (groups.find((g) => g.id === t.adGroupId)?.defaultBid ?? null);
  }

  const v: Manager = { start, end, readAt: new Date().toISOString(), campaigns, groups, targets, terms, places, products };
  cache.set(ck, { at: Date.now(), v });
  return v;
}
