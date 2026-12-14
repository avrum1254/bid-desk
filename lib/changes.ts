import { callTools } from './agentcentral';

// Every live change Bid desk can make. Each one is previewed first and goes live only
// after the user reviews the exact list and taps Apply.
export type Placement = 'PLACEMENT_TOP' | 'PLACEMENT_PRODUCT_PAGE' | 'PLACEMENT_REST_OF_SEARCH';
export type Change =
  | { kind: 'bid'; type: 'keyword' | 'target'; id: string; bid: number }
  | { kind: 'state'; type: 'keyword' | 'target' | 'campaign'; id: string; state: 'ENABLED' | 'PAUSED' }
  | { kind: 'budget'; type: 'campaign'; id: string; budget: number }
  | { kind: 'placement'; type: 'campaign'; id: string; placement: Placement; pct: number }
  | { kind: 'keyword'; type: 'adgroup'; id: string; campaignId: string; text: string; match: 'EXACT' | 'PHRASE' | 'BROAD'; bid: number }
  | { kind: 'negative'; type: 'campaign'; id: string; text: string; match: 'NEGATIVE_EXACT' | 'NEGATIVE_PHRASE' };

export type Outcome = { current: number | string | null; status: string; message?: string };
export const keyOf = (c: Change) =>
  c.kind === 'placement' ? `placement:${c.id}:${c.placement}` : c.kind === 'keyword' || c.kind === 'negative' ? `${c.kind}:${c.id}:${c.match}:${c.text}` : `${c.kind}:${c.id}`;
export const valueOf = (c: Change) =>
  c.kind === 'bid' || c.kind === 'keyword' ? c.bid.toFixed(2) : c.kind === 'state' ? c.state : c.kind === 'budget' ? c.budget.toFixed(2) : c.kind === 'negative' ? c.match : String(c.pct);
export const PLACEMENTS: Placement[] = ['PLACEMENT_TOP', 'PLACEMENT_PRODUCT_PAGE', 'PLACEMENT_REST_OF_SEARCH'];

const chunks = <T,>(a: T[], n: number) => {
  const o: T[][] = [];
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n));
  return o;
};

const cents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export function parseChanges(body: any): Change[] | string {
  const list = Array.isArray(body?.updates) ? body.updates : null;
  if (!list || !list.length) return 'No changes were sent.';
  if (list.length > 300) return 'Send 300 changes or fewer at a time.';
  const seen = new Set<string>();
  const out: Change[] = [];
  for (const u of list) {
    const id = String(u?.id ?? '');
    if (!/^\d{1,30}$/.test(id)) return 'One of the changes has a bad id.';
    const text = String(u?.text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const kind = u?.kind ?? (u?.bid != null ? 'bid' : null);
    const type = String(u?.type ?? '');
    let c: Change | null = null;
    if (kind === 'bid' && (type === 'keyword' || type === 'target')) {
      const bid = Number(u.bid);
      if (!(bid >= 0.02 && bid <= 100 && cents(bid))) return `Bid ${u.bid} is outside $0.02 to $100 or has more than 2 decimals.`;
      c = { kind, type, id, bid };
    } else if (kind === 'state' && (type === 'keyword' || type === 'target' || type === 'campaign')) {
      if (u.state !== 'ENABLED' && u.state !== 'PAUSED') return 'A status change must be ENABLED or PAUSED.';
      c = { kind, type, id, state: u.state };
    } else if (kind === 'budget' && type === 'campaign') {
      const budget = Number(u.budget);
      if (!(budget >= 1 && budget <= 100000 && cents(budget))) return `Budget ${u.budget} is outside $1 to $100,000 or has more than 2 decimals.`;
      c = { kind, type, id, budget };
    } else if (kind === 'placement' && type === 'campaign' && PLACEMENTS.includes(u.placement)) {
      const pct = Number(u.pct);
      if (!(Number.isInteger(pct) && pct >= 0 && pct <= 900)) return 'A placement percent must be a whole number from 0 to 900.';
      c = { kind, type, id, placement: u.placement, pct };
    } else if (kind === 'keyword' && type === 'adgroup') {
      const bid = Number(u.bid);
      const campaignId = String(u?.campaignId ?? '');
      if (!/^\d{1,30}$/.test(campaignId)) return 'A new keyword needs its campaign.';
      if (!text || text.length > 80) return 'A new keyword needs text of 80 characters or fewer.';
      if (!['EXACT', 'PHRASE', 'BROAD'].includes(u.match)) return `Keyword "${text}" needs a match type.`;
      if (!(bid >= 0.02 && bid <= 100 && cents(bid))) return `Keyword "${text}" needs a bid from $0.02 to $100.`;
      c = { kind, type, id, campaignId, text, match: u.match, bid };
    } else if (kind === 'negative' && type === 'campaign') {
      if (!text || text.length > 80) return 'A negative keyword needs text of 80 characters or fewer.';
      if (u.match !== 'NEGATIVE_EXACT' && u.match !== 'NEGATIVE_PHRASE') return `Negative "${text}" needs exact or phrase.`;
      c = { kind, type, id, text, match: u.match };
    }
    if (!c) return 'One of the changes is not a kind Bid desk can make.';
    const k = keyOf(c);
    if (seen.has(k)) return 'The same change appears twice.';
    seen.add(k);
    out.push(c);
  }
  return out;
}

export const canon = (u: Change[]) => JSON.stringify(u.map((c) => [keyOf(c), JSON.stringify(c, Object.keys(c).sort())]).sort((a, b) => a[0].localeCompare(b[0])));

export async function sendChanges(list: Change[], confirm: boolean, stamp: string): Promise<Record<string, Outcome>> {
  const reason = 'Bid desk: reviewed and approved in app';
  const sig = (tag: string) => (confirm ? { idempotency_key: `biddesk-${stamp}-${tag}`.slice(0, 128), reason, actor: 'bid-desk-app' } : {});
  const calls: { name: string; args: Record<string, unknown>; keys: string[] }[] = [];
  const of = <K extends Change['kind']>(k: K) => list.filter((c) => c.kind === k) as Extract<Change, { kind: K }>[];

  const bids = of('bid');
  chunks(bids.filter((c) => c.type === 'keyword'), 100).forEach((g, i) => calls.push({ name: 'update_keyword_bids', args: { updates: g.map((c) => ({ keyword_id: c.id, bid: c.bid })), confirm, ...sig('kb' + i) }, keys: g.map(keyOf) }));
  chunks(bids.filter((c) => c.type === 'target'), 100).forEach((g, i) => calls.push({ name: 'update_target_bids', args: { updates: g.map((c) => ({ target_id: c.id, bid: c.bid })), confirm, ...sig('tb' + i) }, keys: g.map(keyOf) }));
  const st = of('state');
  chunks(st.filter((c) => c.type === 'keyword'), 100).forEach((g, i) => calls.push({ name: 'update_keyword_state', args: { updates: g.map((c) => ({ keyword_id: c.id, state: c.state })), confirm, ...sig('ks' + i) }, keys: g.map(keyOf) }));
  chunks(st.filter((c) => c.type === 'target'), 100).forEach((g, i) => calls.push({ name: 'update_sp_target_state', args: { updates: g.map((c) => ({ target_id: c.id, state: c.state })), confirm, ...sig('ts' + i) }, keys: g.map(keyOf) }));
  chunks(st.filter((c) => c.type === 'campaign'), 100).forEach((g, i) => calls.push({ name: 'update_campaign_state', args: { updates: g.map((c) => ({ campaign_id: c.id, state: c.state })), confirm, ...sig('cs' + i) }, keys: g.map(keyOf) }));
  for (const c of of('budget')) calls.push({ name: 'update_campaign_budget', args: { campaign_id: c.id, budget: c.budget, confirm, ...sig('bu' + c.id) }, keys: [keyOf(c)] });

  // Placement changes: Amazon replaces a campaign's whole list of placement adjustments,
  // so read the current ones and send them back unchanged next to the new value.
  const pl = of('placement');
  if (pl.length) {
    const ids = [...new Set(pl.map((c) => c.id))];
    const live = await callTools(chunks(ids, 100).map((g) => ({ name: 'get_sp_entities_live', args: { entity_type: 'campaign', campaign_ids: g, max_results: 100 } })));
    const cur: Record<string, Record<string, number>> = {};
    for (const p of live) for (const x of p?.rows || []) {
      const m: Record<string, number> = {};
      for (const b of x?.dynamicBidding?.placementBidding || []) if (b?.placement) m[b.placement] = +b.percentage || 0;
      cur[String(x.campaignId)] = m;
    }
    for (const id of ids) {
      const mine = pl.filter((c) => c.id === id);
      const m = { ...(cur[id] || {}) };
      for (const c of mine) m[c.placement] = c.pct;
      const adjustments = Object.entries(m).filter(([k]) => PLACEMENTS.includes(k as Placement)).map(([placement, percentage]) => ({ placement, percentage }));
      calls.push({ name: 'update_campaign_bidding', args: { campaign_id: id, adjustments, confirm, ...sig('pl' + id) }, keys: mine.map(keyOf) });
    }
  }

  // New keywords in existing ad groups, and negatives on existing campaigns.
  const made: { name: string; args: Record<string, unknown>; list: Change[] }[] = [];
  chunks(of('keyword'), 100).forEach((g, i) => made.push({ name: 'create_keywords', args: { keywords: g.map((c) => ({ campaign_id: c.campaignId, ad_group_id: c.id, keyword_text: c.text, match_type: c.match, bid: c.bid, state: 'ENABLED' })), confirm, ...sig('nk' + i) }, list: g }));
  chunks(of('negative'), 100).forEach((g, i) => made.push({ name: 'create_negative_keywords', args: { negatives: g.map((c) => ({ campaign_id: c.id, keyword_text: c.text, match_type: c.match })), confirm, ...sig('ng' + i) }, list: g }));

  const res = await callTools([...calls, ...made].map(({ name, args }) => ({ name, args })));
  const out: Record<string, Outcome> = {};
  made.forEach((mk, j) => {
    const p = res[calls.length + j];
    const rows: any[] = p?.rows || p?.results || [];
    for (const c of mk.list as (Extract<Change, { kind: 'keyword' }> | Extract<Change, { kind: 'negative' }>)[]) {
      const x = rows.find((r) => String(r.keyword_text ?? r.keywordText ?? '').toLowerCase() === c.text && String(r.match_type ?? r.matchType ?? '') === c.match);
      const status = String(x?.status ?? (x?.success === false ? 'failed' : p?.status ?? 'unknown'));
      out[keyOf(c)] = { current: null, status, message: x?.message ?? x?.error ?? p?.warnings?.[0] ?? undefined };
    }
  });
  res.slice(0, calls.length).forEach((p, i) => {
    const call = calls[i];
    const rows: any[] = p?.rows || p?.results || p?.updates || [];
    for (const k of call.keys) {
      const [kind, id, placement] = k.split(':');
      const x = rows.find((r) => String(r.keyword_id ?? r.target_id ?? r.campaign_id ?? r.keywordId ?? r.targetId ?? r.campaignId ?? '') === id && (!placement || r.placement === placement));
      if (!x) {
        out[k] = { current: null, status: String(p?.status ?? 'unknown'), message: p?.warnings?.[0] ?? p?.message ?? undefined };
        continue;
      }
      const current = kind === 'bid' ? x.current_bid : kind === 'state' ? x.current_state : kind === 'budget' ? x.current_budget : x.current_percentage;
      out[k] = { current: current == null ? null : typeof current === 'string' ? current : +current, status: String(x.status ?? (x.success === false ? 'failed' : 'ok')), message: x.message ?? x.error ?? undefined };
    }
  });
  return out;
}
