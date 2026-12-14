import { callTools } from './agentcentral';

// Day by day numbers for the Ads tab, like the Top Seller Plans page:
// Business Report sales and units (lag about 3 days) plus Sponsored Products spend, sales and units.
export type DayAsin = { units: number | null; sales: number | null; spend: number; ppcSales: number; ppcUnits: number };
export type Day = { date: string; asins: Record<string, DayAsin> };
export type Plan = { start: string; end: string; days: Day[]; readAt: string; brThrough: string | null };

const ymd = (d: Date) => d.toISOString().slice(0, 10);
let cache: { at: number; plan: Plan } | null = null;
const TTL = 20 * 60 * 1000;

export async function loadPlan(force = false): Promise<Plan> {
  if (!force && cache && Date.now() - cache.at < TTL) return cache.plan;
  const la = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const end = new Date(Date.UTC(la.getFullYear(), la.getMonth(), la.getDate() - 1));
  const dates: string[] = [];
  for (let i = 59; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - i);
    dates.push(ymd(d));
  }
  const calls = dates.flatMap((d) => [
    { name: 'get_tacos', args: { start_date: d, end_date: d, include_zero_sales: true, limit: 200 } },
    { name: 'get_product_performance', args: { start_date: d, end_date: d, limit: 500 } },
  ]);
  const res = await callTools(calls, 10);
  let brThrough: string | null = null;
  const days: Day[] = dates.map((date, i) => {
    const asins: Record<string, DayAsin> = {};
    const get = (a: string) => (asins[a] = asins[a] || { units: null, sales: null, spend: 0, ppcSales: 0, ppcUnits: 0 });
    const tacos = res[i * 2]?.rows || [];
    if (tacos.length) brThrough = date;
    for (const t of tacos) {
      const a = String(t.asin || '');
      if (!a) continue;
      const x = get(a);
      x.units = (x.units || 0) + (+t.total_units || 0);
      x.sales = (x.sales || 0) + (+t.total_sales || 0);
    }
    for (const p of res[i * 2 + 1]?.rows || []) {
      const a = String(p.advertised_asin || '');
      if (!a) continue;
      const x = get(a);
      x.spend += +p.spend || 0;
      x.ppcSales += +p.sales || 0;
      x.ppcUnits += +p.units_sold || 0;
    }
    // A day with Business Report rows means products missing from it sold nothing that day.
    if (tacos.length) for (const x of Object.values(asins)) { if (x.units == null) x.units = 0; if (x.sales == null) x.sales = 0; }
    return { date, asins };
  });
  const plan: Plan = { start: dates[0], end: dates[dates.length - 1], days, readAt: new Date().toISOString(), brThrough };
  cache = { at: Date.now(), plan };
  return plan;
}
