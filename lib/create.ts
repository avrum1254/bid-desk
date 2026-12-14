import { callTools } from './agentcentral';

// A new Sponsored Products campaign, built in the app and sent to Amazon only after
// the user reviews it and taps Apply. Everything is created paused first, then the
// campaign is turned on at the end if the user chose that, so a half-built campaign never spends.
export type NewKeyword = { text: string; match: 'EXACT' | 'PHRASE' | 'BROAD'; bid: number };
export type NewNegative = { text: string; match: 'NEGATIVE_EXACT' | 'NEGATIVE_PHRASE' };
export type NewTarget = { asin: string; bid: number };
export type NewCampaign = {
  name: string;
  targeting: 'AUTO' | 'MANUAL';
  budget: number;
  strategy: 'LEGACY_FOR_SALES' | 'AUTO_FOR_SALES' | 'MANUAL';
  tosPct: number;
  start: 'ENABLED' | 'PAUSED';
  groupName: string;
  defaultBid: number;
  skus: string[];
  keywords: NewKeyword[];
  targets: NewTarget[];
  negatives: NewNegative[];
};

export type Step = { step: string; status: 'ok' | 'failed' | 'skipped' | 'preview'; count: number; message?: string; id?: string };

const cents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const bidOk = (b: number) => b >= 0.02 && b <= 100 && cents(b);
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function parseNew(body: any): NewCampaign | string {
  const c = body?.campaign;
  if (!c || typeof c !== 'object') return 'No campaign was sent.';
  const name = clean(c.name);
  if (!name || name.length > 128) return 'Give the campaign a name of 128 characters or fewer.';
  const targeting = c.targeting === 'AUTO' ? 'AUTO' : c.targeting === 'MANUAL' ? 'MANUAL' : null;
  if (!targeting) return 'Pick automatic or manual targeting.';
  const budget = Number(c.budget);
  if (!(budget >= 1 && budget <= 100000 && cents(budget))) return 'The daily budget must be $1 to $100,000.';
  const strategy = ['LEGACY_FOR_SALES', 'AUTO_FOR_SALES', 'MANUAL'].includes(c.strategy) ? c.strategy : null;
  if (!strategy) return 'Pick a bidding strategy.';
  const tosPct = Number(c.tosPct ?? 0);
  if (!(Number.isInteger(tosPct) && tosPct >= 0 && tosPct <= 900)) return 'Top of search must be a whole percent from 0 to 900.';
  const start = c.start === 'ENABLED' ? 'ENABLED' : 'PAUSED';
  const groupName = clean(c.groupName) || 'Ad group 1';
  if (groupName.length > 128) return 'The ad group name is too long.';
  const defaultBid = Number(c.defaultBid);
  if (!bidOk(defaultBid)) return 'The default bid must be $0.02 to $100.';
  const skus = [...new Set((Array.isArray(c.skus) ? c.skus : []).map(clean).filter(Boolean))] as string[];
  if (!skus.length) return 'Pick at least one product to advertise.';
  if (skus.length > 50 || skus.some((s) => s.length > 100)) return 'Pick 50 products or fewer.';

  const keywords: NewKeyword[] = [];
  const seenK = new Set<string>();
  for (const k of Array.isArray(c.keywords) ? c.keywords : []) {
    const text = clean(k?.text).toLowerCase();
    const match = ['EXACT', 'PHRASE', 'BROAD'].includes(k?.match) ? k.match : null;
    const bid = Number(k?.bid);
    if (!text) continue;
    if (!match) return `Keyword "${text}" needs a match type.`;
    if (text.length > 80) return `Keyword "${text.slice(0, 30)}…" is longer than 80 characters.`;
    if (!bidOk(bid)) return `Keyword "${text}" needs a bid from $0.02 to $100.`;
    const key = text + '|' + match;
    if (seenK.has(key)) continue;
    seenK.add(key);
    keywords.push({ text, match, bid });
  }
  const targets: NewTarget[] = [];
  const seenT = new Set<string>();
  for (const t of Array.isArray(c.targets) ? c.targets : []) {
    const asin = clean(t?.asin).toUpperCase();
    if (!asin) continue;
    if (!/^[A-Z0-9]{10}$/.test(asin)) return `${asin} is not an ASIN.`;
    const bid = Number(t?.bid);
    if (!bidOk(bid)) return `Product target ${asin} needs a bid from $0.02 to $100.`;
    if (seenT.has(asin)) continue;
    seenT.add(asin);
    targets.push({ asin, bid });
  }
  if (targeting === 'AUTO' && (keywords.length || targets.length)) return 'An automatic campaign takes no keywords or product targets.';
  if (targeting === 'MANUAL' && !keywords.length && !targets.length) return 'Add at least one keyword or product target.';
  if (keywords.length > 300 || targets.length > 100) return 'Add 300 keywords and 100 product targets or fewer.';

  const negatives: NewNegative[] = [];
  const seenN = new Set<string>();
  for (const k of Array.isArray(c.negatives) ? c.negatives : []) {
    const text = clean(k?.text).toLowerCase();
    if (!text) continue;
    const match = k?.match === 'NEGATIVE_PHRASE' ? 'NEGATIVE_PHRASE' : 'NEGATIVE_EXACT';
    if (text.length > 80) return `Negative "${text.slice(0, 30)}…" is longer than 80 characters.`;
    const key = text + '|' + match;
    if (seenN.has(key)) continue;
    seenN.add(key);
    negatives.push({ text, match });
  }
  if (negatives.length > 200) return 'Add 200 negatives or fewer.';
  return { name, targeting, budget, strategy, tosPct, start, groupName, defaultBid, skus, keywords, targets, negatives };
}

export const canonNew = (c: NewCampaign) => JSON.stringify(c);

const chunks = <T,>(a: T[], n: number) => {
  const o: T[][] = [];
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n));
  return o;
};
const rowsOf = (p: any): any[] => p?.rows || p?.results || [];
const failedRows = (p: any) => rowsOf(p).filter((r) => /fail|error|reject|invalid|denied/i.test(String(r?.status ?? '')) || r?.success === false || !!r?.error);
const firstMsg = (p: any) => {
  const bad = failedRows(p)[0];
  return String(bad?.message ?? bad?.error?.message ?? bad?.error ?? p?.warnings?.[0] ?? p?.message ?? '').slice(0, 300) || undefined;
};

// Names of every campaign on the account, so a new one can't reuse a name.
export async function campaignNames(): Promise<string[]> {
  const out: string[] = [];
  let token: string | undefined;
  for (let i = 0; i < 10; i++) {
    const [p] = await callTools([{ name: 'get_sp_entities_live', args: { entity_type: 'campaign', max_results: 250, ...(token ? { next_token: token } : {}) } }]);
    for (const x of rowsOf(p)) if (x?.name) out.push(String(x.name));
    token = p?.next_token || p?.nextToken || p?.pagination?.next_token || undefined;
    if (!token) break;
  }
  return out;
}

// Checks the campaign with Amazon without creating anything. Ad groups and product ads
// need a real campaign id, so those are checked here in the app instead.
export async function previewNew(c: NewCampaign): Promise<Step[]> {
  const names = await campaignNames().catch(() => [] as string[]);
  if (names.some((n) => n.toLowerCase() === c.name.toLowerCase())) {
    return [{ step: 'Campaign', status: 'failed', count: 1, message: `A campaign named "${c.name}" already exists. Pick another name.` }];
  }
  const calls: { step: string; count: number; name: string; args: Record<string, unknown> }[] = [
    { step: 'Campaign', count: 1, name: 'create_sp_campaigns', args: { campaigns: [{ name: c.name, targeting_type: c.targeting, daily_budget: c.budget, bidding_strategy: c.strategy, state: 'PAUSED' }], confirm: false } },
  ];
  chunks(c.keywords, 100).forEach((g) => calls.push({ step: 'Keywords', count: g.length, name: 'create_keywords', args: { keywords: g.map((k) => ({ campaign_id: '0', ad_group_id: '0', keyword_text: k.text, match_type: k.match, bid: k.bid, state: 'ENABLED' })), confirm: false } }));
  chunks(c.negatives, 100).forEach((g) => calls.push({ step: 'Negative keywords', count: g.length, name: 'create_negative_keywords', args: { negatives: g.map((k) => ({ campaign_id: '0', keyword_text: k.text, match_type: k.match })), confirm: false } }));
  const res = await Promise.all(calls.map((x) => callTools([{ name: x.name, args: x.args }]).then((r) => r[0]).catch((e) => ({ status: 'failed', message: String((e as Error).message) }))));
  const steps: Step[] = res.map((p, i) => {
    const bad = p?.status === 'failed' || failedRows(p).length > 0;
    return { step: calls[i].step, status: bad ? 'failed' : 'preview', count: calls[i].count, message: bad ? firstMsg(p) : undefined };
  });
  steps.splice(1, 0, { step: 'Ad group', status: 'preview', count: 1 }, { step: 'Products advertised', status: 'preview', count: c.skus.length });
  if (c.targets.length) steps.push({ step: 'Product targets', status: 'preview', count: c.targets.length });
  if (c.tosPct) steps.push({ step: 'Top of search', status: 'preview', count: 1 });
  return steps;
}

const idOf = (p: any, ...keys: string[]) => {
  for (const r of rowsOf(p)) for (const k of keys) if (r?.[k] != null && /^\d+$/.test(String(r[k]))) return String(r[k]);
  for (const k of keys) if (p?.[k] != null && /^\d+$/.test(String(p[k]))) return String(p[k]);
  return null;
};

// Creates the campaign for real, one step at a time. Stops at the first step that fails
// and leaves what was made paused, so nothing spends until it's fixed.
export async function createNew(c: NewCampaign, stamp: string): Promise<{ steps: Step[]; campaignId: string | null }> {
  const reason = 'Bid desk: new campaign reviewed and approved in app';
  const sig = (tag: string) => ({ confirm: true, idempotency_key: `bdnew-${stamp}-${tag}`.slice(0, 128), reason, actor: 'bid-desk-app' });
  const steps: Step[] = [];
  const one = async (name: string, args: Record<string, unknown>) => (await callTools([{ name, args }]))[0];
  const stop = (step: string, count: number, p: any, fallback: string) => {
    steps.push({ step, status: 'failed', count, message: firstMsg(p) || fallback });
  };

  let p = await one('create_sp_campaigns', { campaigns: [{ name: c.name, targeting_type: c.targeting, daily_budget: c.budget, bidding_strategy: c.strategy, state: 'PAUSED' }], ...sig('camp') });
  const campaignId = idOf(p, 'campaign_id', 'campaignId', 'id');
  if (!campaignId || failedRows(p).length) {
    stop('Campaign', 1, p, "Amazon didn't return a campaign id.");
    return { steps, campaignId };
  }
  steps.push({ step: 'Campaign', status: 'ok', count: 1, id: campaignId });

  if (c.tosPct) {
    p = await one('update_campaign_bidding', { campaign_id: campaignId, adjustments: [{ placement: 'PLACEMENT_TOP', percentage: c.tosPct }], ...sig('tos') }).catch((e) => ({ status: 'failed', message: String((e as Error).message) }));
    steps.push(p?.status === 'failed' || failedRows(p).length ? { step: 'Top of search', status: 'failed', count: 1, message: firstMsg(p) } : { step: 'Top of search', status: 'ok', count: 1 });
  }

  p = await one('create_sp_ad_groups', { ad_groups: [{ campaign_id: campaignId, name: c.groupName, default_bid: c.defaultBid, state: 'ENABLED' }], ...sig('ag') });
  const adGroupId = idOf(p, 'ad_group_id', 'adGroupId', 'id');
  if (!adGroupId || failedRows(p).length) {
    stop('Ad group', 1, p, "Amazon didn't return an ad group id.");
    return { steps, campaignId };
  }
  steps.push({ step: 'Ad group', status: 'ok', count: 1, id: adGroupId });

  p = await one('create_sp_product_ads', { product_ads: c.skus.map((sku) => ({ campaign_id: campaignId, ad_group_id: adGroupId, sku, state: 'ENABLED' })), ...sig('pa') });
  if (failedRows(p).length === c.skus.length || p?.status === 'failed') {
    stop('Products advertised', c.skus.length, p, 'Amazon refused the product ads.');
    return { steps, campaignId };
  }
  steps.push({ step: 'Products advertised', status: failedRows(p).length ? 'failed' : 'ok', count: c.skus.length - failedRows(p).length, message: failedRows(p).length ? firstMsg(p) : undefined });

  const batch = async (step: string, name: string, list: any[][], key: string, tag: string) => {
    let ok = 0, bad = 0, msg: string | undefined;
    for (const [i, g] of list.entries()) {
      const r = await one(name, { [key]: g, ...sig(tag + i) }).catch((e) => ({ status: 'failed', message: String((e as Error).message) }));
      const f = r?.status === 'failed' ? g.length : failedRows(r).length;
      bad += f; ok += g.length - f;
      if (f && !msg) msg = firstMsg(r);
    }
    if (ok + bad) steps.push({ step, status: bad ? 'failed' : 'ok', count: ok, message: bad ? `${bad} not added. ${msg || ''}`.trim() : undefined });
  };
  await batch('Keywords', 'create_keywords', chunks(c.keywords.map((k) => ({ campaign_id: campaignId, ad_group_id: adGroupId, keyword_text: k.text, match_type: k.match, bid: k.bid, state: 'ENABLED' })), 100), 'keywords', 'kw');
  await batch('Product targets', 'create_sp_targets', chunks(c.targets.map((t) => ({ campaign_id: campaignId, ad_group_id: adGroupId, target_type: 'asin', asin: t.asin, bid: t.bid, state: 'ENABLED' })), 100), 'targets', 'pt');
  await batch('Negative keywords', 'create_negative_keywords', chunks(c.negatives.map((k) => ({ campaign_id: campaignId, keyword_text: k.text, match_type: k.match })), 100), 'negatives', 'neg');

  if (c.start === 'ENABLED') {
    if (steps.some((s) => s.status === 'failed')) {
      steps.push({ step: 'Turn on', status: 'skipped', count: 0, message: 'Left paused because a step above failed.' });
    } else {
      p = await one('update_campaign_state', { updates: [{ campaign_id: campaignId, state: 'ENABLED' }], ...sig('on') }).catch((e) => ({ status: 'failed', message: String((e as Error).message) }));
      steps.push(p?.status === 'failed' || failedRows(p).length ? { step: 'Turn on', status: 'failed', count: 1, message: firstMsg(p) } : { step: 'Turn on', status: 'ok', count: 1 });
    }
  }
  return { steps, campaignId };
}
