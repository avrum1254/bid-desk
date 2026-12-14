// Bid suggestion rules. Pure functions, shared by the server and the phone screen.

export type Row = {
  id: string;
  type: 'keyword' | 'target';
  text: string;
  match: string;
  campaign: string;
  adGroupId: string;
  clicks: number;
  orders: number;
  spend: number;
  sales: number;
  acos: number | null;
  cpc: number;
  asins: [string, number][]; // advertised ASIN and its weight in the ad group
  bid: number | null;
  state: string | null;
  serving: string;
};

export type ProductStat = {
  asin: string;
  sku?: string;
  spend: number;
  sales: number;
  units: number;
  orders: number;
  clicks: number;
};

// margin: typed margin before ads. cogs/fees/price: per-unit numbers; when all three are set the margin comes from them.
export type ProductSetting = { margin?: number | null; target?: number | null; cogs?: number | null; fees?: number | null; price?: number | null; targetTacos?: number | null };

export type Rules = {
  days?: number | null;
  minClicks?: number | null;
  maxUp?: number | null;
  maxDown?: number | null;
  minBid?: number | null;
  maxBid?: number | null;
  // The user's own targets. All optional and changeable on the Rules tab.
  targetMargin?: number | null; // net margin after ads, % of sales
  targetAcos?: number | null;
  targetTacos?: number | null;
  targetCpc?: number | null;
};

export type Settings = { products: Record<string, ProductSetting>; rules: Rules };

// Per-unit price and Amazon fees found automatically (Sellerboard). cogs is Sellerboard's
// product cost, used only until the user types their own.
export type AutoCost = { units: number; price: number; fba: number; referralPct: number; storage: number; other: number; cogs: number; from: string };

export type ProductInfo = {
  name: string;
  margin: number | null;
  isDefault: boolean; // true: used until the user types their own margin
  source: string;
  auto?: AutoCost;
};

export type Costs = {
  price: number | null; priceAuto: boolean;
  cogs: number | null; cogsAuto: boolean;
  fees: number | null; feesAuto: boolean;
  parts: { fba: number; referral: number; storage: number; other: number } | null;
  profit: number | null; // per unit, before ads
  margin: number | null; // % of price, before ads
};

// Price and fees come in automatically; typed numbers replace them.
export function costsOf(p: ProductSetting | undefined, auto?: AutoCost): Costs {
  const tp = num(p?.price), tc = num(p?.cogs), tf = num(p?.fees);
  const price = tp ?? auto?.price ?? null;
  const parts = auto && price != null
    ? { fba: auto.fba, referral: Math.round(price * auto.referralPct) / 100, storage: auto.storage, other: auto.other }
    : null;
  const fees = tf ?? (parts ? Math.round((parts.fba + parts.referral + parts.storage + parts.other) * 100) / 100 : null);
  const cogs = tc ?? auto?.cogs ?? null;
  const profit = price != null && cogs != null && fees != null ? Math.round((price - cogs - fees) * 100) / 100 : null;
  const margin = profit != null && price! > 0 ? Math.round((profit / price!) * 1000) / 10 : null;
  return { price, priceAuto: tp == null && price != null, cogs, cogsAuto: tc == null && cogs != null, fees, feesAuto: tf == null && fees != null, parts: tf == null ? parts : null, profit, margin };
}

export type Suggestion =
  | { kind: 'off' | 'need'; why: string; bid?: undefined; pr?: Blend }
  | { kind: 'wait'; why: string; bid?: undefined; pr: Blend }
  | { kind: 'raise' | 'lower' | 'hold'; why: string; bid: number; pr: Blend };

type Blend = { margin: number; target: number };

export const MIN_BID = 0.02;
export const MAX_BID = 100;

const num = (v: unknown): number | null =>
  v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v);

export function costMargin(p: ProductSetting | undefined): number | null {
  const price = num(p?.price), cogs = num(p?.cogs), fees = num(p?.fees);
  if (price == null || cogs == null || fees == null || price <= 0) return null;
  return Math.round(((price - cogs - fees) / price) * 1000) / 10;
}

// Where a product's target ACOS comes from, in order: the product's own target,
// the account target ACOS, margin minus the target net margin, or break-even.
export function targetOf(asin: string, margin: number, settings: Settings): number {
  const R = settings.rules || {};
  const own = num(settings.products[asin]?.target);
  if (own != null) return own;
  const ta = num(R.targetAcos);
  if (ta != null) return ta;
  const tm = num(R.targetMargin);
  if (tm != null) return margin - tm;
  return margin;
}

export function tacosTargetOf(asin: string, settings: Settings): number | null {
  return num(settings.products[asin]?.targetTacos) ?? num(settings.rules?.targetTacos);
}

export function marginOf(asin: string, settings: Settings, info: Record<string, ProductInfo>): number | null {
  const fromCost = costsOf(settings.products[asin], info[asin]?.auto).margin;
  if (fromCost != null) return fromCost;
  const own = num(settings.products[asin]?.margin);
  if (own != null) return own;
  const d = info[asin];
  return d && d.isDefault && d.margin != null ? d.margin : null;
}

export function rulesReady(r: Rules) {
  const minClicks = num(r.minClicks), maxUp = num(r.maxUp), maxDown = num(r.maxDown), days = num(r.days);
  return {
    ok: days != null && days >= 1 && minClicks != null && minClicks >= 0 && maxUp != null && maxUp >= 0 && maxDown != null && maxDown >= 0 && maxDown < 100,
    days: days ?? 30,
    minClicks: minClicks ?? 0,
    maxUp: maxUp ?? 0,
    maxDown: maxDown ?? 0,
    minBid: num(r.minBid),
    maxBid: num(r.maxBid),
    targetCpc: num(r.targetCpc),
  };
}

export function blendFor(row: Row, settings: Settings, info: Record<string, ProductInfo>): Blend | { missing: string[] } {
  if (!row.asins.length) return { missing: ['?'] };
  let w = 0, mg = 0, tg = 0;
  const missing: string[] = [];
  for (const [a, wt] of row.asins) {
    const m = marginOf(a, settings, info);
    if (m == null) { missing.push(a); continue; }
    const t = targetOf(a, m, settings);
    w += wt; mg += m * wt; tg += t * wt;
  }
  if (missing.length || w <= 0) return { missing: missing.length ? missing : ['?'] };
  return { margin: mg / w, target: tg / w };
}

const money = (n: number) => (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2);
const pct = (n: number) => n.toFixed(1) + '%';

export function suggest(row: Row, settings: Settings, info: Record<string, ProductInfo>): Suggestion {
  const R = rulesReady(settings.rules || {});
  if (row.state && row.state !== 'ENABLED') return { kind: 'off', why: `This ${row.type} is ${row.state.toLowerCase()}.` };
  if (/PAUSED|ARCHIVED|ENDED/.test(row.serving)) return { kind: 'off', why: 'Not serving right now (campaign or ad group paused).' };
  if (row.bid == null) return { kind: 'off', why: "Couldn't read the current bid." };
  const pr = blendFor(row, settings, info);
  if ('missing' in pr) {
    return {
      kind: 'need',
      why: pr.missing[0] === '?' ? "Couldn't tell which product this ad group advertises." : `Set the margin for ${pr.missing.join(', ')} on the Margins tab.`,
    };
  }
  if (!R.ok) return { kind: 'need', why: 'Fill in your bid rules on the Rules tab.', pr };
  if (row.clicks < R.minClicks) return { kind: 'wait', why: `${row.clicks} clicks so far. Waiting for ${R.minClicks}.`, pr };
  const rpc = row.clicks ? row.sales / row.clicks : 0;
  const ideal = rpc * pr.target / 100;
  let nb = Math.min(Math.max(ideal, row.bid * (1 - R.maxDown / 100)), row.bid * (1 + R.maxUp / 100));
  if (R.minBid != null) nb = Math.max(nb, R.minBid);
  if (R.maxBid != null) nb = Math.min(nb, R.maxBid);
  if (R.targetCpc != null && R.targetCpc > 0) nb = Math.min(nb, R.targetCpc);
  nb = Math.min(MAX_BID, Math.max(MIN_BID, Math.round(nb * 100) / 100));
  const why = pr.target <= 0
    ? `Your target ACOS is ${pct(pr.target)}, so no ad spend pays for itself here. The bid comes down by your biggest cut.`
    : row.orders === 0
      ? `No orders from ${row.clicks} clicks, so the bid comes down by your biggest cut.`
      : `Each click brings ${money(rpc)} in sales. At your ${pct(pr.target)} target that pays for a ${money(ideal)} bid${Math.abs(ideal - nb) > 0.01 ? ', capped by your rules.' : '.'}`;
  if (Math.abs(nb - row.bid) < 0.02) return { kind: 'hold', bid: nb, why: 'On target. ' + why, pr };
  return { kind: nb > row.bid ? 'raise' : 'lower', bid: nb, why, pr };
}

export function validBid(b: unknown): b is number {
  return typeof b === 'number' && Number.isFinite(b) && b >= MIN_BID && b <= MAX_BID && Math.abs(b * 100 - Math.round(b * 100)) < 1e-6;
}
