// Finds where ad money is made and lost: search terms to add as keywords, search terms
// and keywords that spend with no orders, break-even and target bids, budgets that run
// out while profitable, and products that lose money before ads. Pure functions.
import type { Camp, Group, Manager, Prod, Target, Term } from './manager';
import { marginOf, rulesReady, targetOf, type ProductInfo, type Settings } from './logic';

const r2 = (n: number) => Math.round(n * 100) / 100;
const clampBid = (n: number) => Math.min(100, Math.max(0.02, r2(n)));
const isAsin = (s: string) => /^b0[a-z0-9]{8}$/i.test(s.trim());

export type Econ = { asin: string; price: number | null; margin: number | null; target: number | null; profitPerUnit: number | null; cvr: number | null };

export function econ(asin: string, d: Manager, settings: Settings, info: Record<string, ProductInfo>): Econ {
  const p = d.products.find((x) => x.asin === asin);
  const typed = settings.products[asin]?.price;
  const price = typed != null && typed > 0 ? typed : info[asin]?.auto?.price ?? (p && p.units ? p.sales / p.units : null);
  const margin = marginOf(asin, settings, info);
  const target = margin == null ? null : targetOf(asin, margin, settings);
  return { asin, price, margin, target, profitPerUnit: price != null && margin != null ? (price * margin) / 100 : null, cvr: p && p.clicks ? (p.orders / p.clicks) * 100 : null };
}

const campAsin = (c: { asins: string[] } | undefined) => c?.asins?.[0] || '';

export type Harvest = { term: Term; asin: string; bid: number; dest: Group | null; already: boolean };
export type NegTerm = { term: Term; asin: string; limit: number; why: string };
export type Waste = { t: Target; limit: number; why: string };
export type SmartBid = { t: Target; asin: string; spc: number; own: boolean; breakeven: number; target: number };
export type BudgetCall = { c: Camp; kind: 'raise' | 'lower'; to: number; why: string };
export type Loss = { asin: string; name: string; margin: number; perUnit: number | null; units: number; adSpend: number };

export function findMoney(d: Manager, settings: Settings, info: Record<string, ProductInfo>) {
  const R = rulesReady(settings.rules || {});
  const days = Math.max(1, Math.round((Date.parse(d.end) - Date.parse(d.start)) / 864e5) + 1);
  const camps = new Map(d.campaigns.map((c) => [c.id, c]));
  const E: Record<string, Econ> = {};
  const ec = (a: string) => (E[a] = E[a] || econ(a, d, settings, info));
  const cap = (n: number) => (R.targetCpc != null && R.targetCpc > 0 ? Math.min(n, R.targetCpc) : n);
  // A term or keyword that spent more than one sale's profit with no sale is losing money.
  const limitFor = (asin: string) => {
    const e = ec(asin);
    return e.profitPerUnit != null && e.profitPerUnit > 0 ? Math.max(3, r2(e.profitPerUnit)) : 10;
  };
  const minClicks = Math.max(10, R.minClicks || 0);

  const exact = new Set(d.targets.filter((t) => t.type === 'keyword' && /exact/i.test(t.match)).map((t) => t.text.toLowerCase().trim()));
  const manualKwGroups = kwGroups(d);
  const destFor = (asin: string, match: 'EXACT' | 'PHRASE' | 'BROAD') => {
    const fit = manualKwGroups.filter((g) => !asin || g.asins.includes(asin));
    const wantExact = (g: Group) => d.targets.some((t) => t.adGroupId === g.id && t.type === 'keyword' && t.match.toUpperCase().includes(match));
    return fit.find(wantExact) || fit[0] || null;
  };

  // 1. Search terms that sell under target and aren't exact keywords yet.
  const harvest: Harvest[] = [];
  const asinTerms: Harvest[] = [];
  const seen = new Set<string>();
  for (const t of d.terms) {
    const text = t.term.toLowerCase().trim();
    if (!text || t.orders < 1 || seen.has(text)) continue;
    const asin = campAsin(camps.get(t.campaignId));
    const e = ec(asin);
    const tgt = e.target;
    if (tgt == null || t.acos == null || t.acos > tgt) continue;
    if (t.orders < 2 && t.clicks > 0 && t.acos > tgt * 0.8) continue; // one lucky sale near the line isn't proof
    seen.add(text);
    const spc = t.clicks ? t.sales / t.clicks : 0;
    const bid = clampBid(cap(spc * (tgt / 100)));
    if (isAsin(text)) asinTerms.push({ term: t, asin, bid, dest: null, already: false });
    else harvest.push({ term: t, asin, bid, dest: destFor(asin, 'EXACT'), already: exact.has(text) });
  }
  harvest.sort((a, b) => b.term.sales - a.term.sales);
  asinTerms.sort((a, b) => b.term.sales - a.term.sales);

  // 2. Search terms that spent with no orders, to block. An exact keyword's own term is
  //    left to the keyword list, since blocking it is the same as pausing the keyword.
  const negs: NegTerm[] = [];
  const nseen = new Set<string>();
  for (const t of d.terms) {
    const text = t.term.toLowerCase().trim();
    if (!text || t.orders > 0) continue;
    if (/exact/i.test(t.match) && text === t.keyword.toLowerCase().trim()) continue;
    const asin = campAsin(camps.get(t.campaignId));
    const limit = limitFor(asin);
    if (t.spend < limit && t.clicks < minClicks) continue;
    const k = t.campaignId + '|' + text;
    if (nseen.has(k)) continue;
    nseen.add(k);
    negs.push({ term: t, asin, limit, why: t.spend >= limit ? `Spent ${usd(t.spend)} with no orders, more than one sale earns (${usd(limit)}).` : `${t.clicks} clicks with no orders.` });
  }
  negs.sort((a, b) => b.term.spend - a.term.spend);

  // 3. Keywords and targets that spend with no orders.
  const waste: Waste[] = d.targets
    .filter((t) => t.orders === 0 && t.state === 'ENABLED')
    .map((t) => {
      const asin = t.asins.slice().sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      const limit = limitFor(asin);
      return { t, limit, why: t.spend >= limit ? `Spent ${usd(t.spend)} with no orders.` : `${t.clicks} clicks with no orders.` };
    })
    .filter((w) => w.t.spend >= w.limit || w.t.clicks >= minClicks)
    .sort((a, b) => b.t.spend - a.t.spend);

  // 4. Break-even and target bid for every keyword and target. Uses the keyword's own
  //    sales per click once it has enough clicks and orders, else the product's average.
  const bids: SmartBid[] = [];
  for (const t of d.targets) {
    if (t.state !== 'ENABLED') continue;
    const asin = t.asins.slice().sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const e = ec(asin);
    if (e.margin == null || e.target == null) continue;
    const own = t.clicks >= Math.max(R.minClicks || 0, 5) && t.orders > 0;
    const spc = own ? t.sales / t.clicks : e.price != null && e.cvr != null ? (e.price * e.cvr) / 100 : 0;
    if (!spc) continue;
    bids.push({ t, asin, spc, own, breakeven: clampBid(Math.max(0, (spc * e.margin) / 100)), target: clampBid(cap(Math.max(0, (spc * e.target) / 100))) });
  }
  bids.sort((a, b) => b.t.spend - a.t.spend);

  // 5. Budgets: profitable campaigns that run out early, and losing ones with room to cut.
  const budgets: BudgetCall[] = [];
  for (const c of d.campaigns) {
    if (c.state !== 'ENABLED' || c.budget == null) continue;
    const asin = campAsin(c);
    const tgt = ec(asin).target;
    const daily = c.spend / days;
    const usage = c.budget ? daily / c.budget : 0;
    const runsOut = c.outDays >= 3 || usage >= 0.85;
    if (runsOut && tgt != null && c.acos != null && c.acos <= tgt && c.orders >= 3) {
      const to = Math.min(100000, Math.ceil(c.budget * 1.3));
      budgets.push({ c, kind: 'raise', to, why: c.outDays >= 3 ? `Used 90% of its budget by midday on ${c.outDays} of the last ${c.pacingDays} days, at ${pc(c.acos)} ACOS vs your ${pc(tgt)} target.` : `Spends ${usd(daily)} a day of its ${usd(c.budget)} budget, at ${pc(c.acos)} ACOS vs your ${pc(tgt)} target.` });
    } else if (tgt != null && c.spend >= limitFor(asin) * 2 && (c.acos == null || c.acos > tgt * 1.3) && usage >= 0.5) {
      const to = Math.max(1, Math.floor(Math.min(c.budget * 0.7, daily * 0.8)));
      if (to < c.budget) budgets.push({ c, kind: 'lower', to, why: `${c.acos == null ? 'No sales' : pc(c.acos) + ' ACOS'} on ${usd(c.spend)} spend vs your ${pc(tgt)} target. A lower budget limits the loss while you fix bids.` });
    }
  }

  // 6. Products that lose money on every sale before any ad spend.
  const losses: Loss[] = [];
  for (const p of d.products) {
    const e = ec(p.asin);
    if (e.margin == null || e.margin >= 0) continue;
    losses.push({ asin: p.asin, name: info[p.asin]?.name || p.asin, margin: e.margin, perUnit: e.profitPerUnit, units: p.totalUnits ?? p.units, adSpend: p.adSpendAll ?? p.spend });
  }

  const wasteTotal = waste.reduce((a, w) => a + w.t.spend, 0);
  const negTotal = negs.reduce((a, n) => a + n.term.spend, 0);
  return { days, harvest, asinTerms, negs, waste, bids, budgets, losses, wasteTotal, negTotal, econ: ec };
}

// Live manual ad groups that hold keywords: where a harvested search term can go.
export function kwGroups(d: Manager): Group[] {
  const camps = new Map(d.campaigns.map((c) => [c.id, c]));
  return d.groups.filter((g) => {
    const c = camps.get(g.campaignId);
    return c && c.state === 'ENABLED' && g.state === 'ENABLED' && c.targeting === 'MANUAL' && d.targets.some((t) => t.adGroupId === g.id && t.type === 'keyword');
  });
}

export type MoneyFinds = ReturnType<typeof findMoney>;

function usd(n: number | null | undefined) {
  return n == null || !Number.isFinite(n) ? '-' : (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2);
}
function pc(n: number | null | undefined) {
  return n == null || !Number.isFinite(n) ? '-' : n.toFixed(1) + '%';
}
export type { Prod };
