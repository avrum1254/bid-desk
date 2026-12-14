'use client';
import { useEffect, useMemo, useState } from 'react';
import type { Camp, Group, Manager as Data, Place, PlaceKey, Prod, Target, Term } from '@/lib/manager';
import { marginOf, suggest, tacosTargetOf, targetOf, type ProductInfo, type Row, type Settings } from '@/lib/logic';
import TermsSheet, { termsFor } from './TermsSheet';
import { int, num2, numOrNull, pc, qkey, rangeOf, usd, type QChange, type QItem } from './fmt';

type Level = 'campaigns' | 'groups' | 'targets' | 'terms' | 'places' | 'products';
type Col<T> = { k: string; l: string; v: (r: T) => number | string | null; f?: (r: T) => React.ReactNode; left?: boolean; tint?: boolean; opt?: boolean; g?: string };
type MM = { impressions: number; clicks: number; ctr: number | null; spend: number; cpc: number | null; orders: number; units: number; sales: number; acos: number | null; roas: number | null; cvr: number | null; sameSales: number | null; sameOrders: number | null; ntbOrders: number | null; ntbSales: number | null };
const COLS_KEY = 'bd_cols_v1';

const LEVELS: [Level, string][] = [['campaigns', 'Campaigns'], ['groups', 'Ad groups'], ['targets', 'Keywords & targets'], ['terms', 'Search terms'], ['places', 'Placements'], ['products', 'Products']];
const PRESETS: [number, string][] = [[7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days'], [90, '90 days']];
const PL_CODE: Record<string, 'PLACEMENT_TOP' | 'PLACEMENT_PRODUCT_PAGE' | 'PLACEMENT_REST_OF_SEARCH'> = { 'Top of Search on-Amazon': 'PLACEMENT_TOP', 'Detail Page on-Amazon': 'PLACEMENT_PRODUCT_PAGE', 'Other on-Amazon': 'PLACEMENT_REST_OF_SEARCH' };

async function get(path: string) {
  const r = await fetch(path);
  if (r.status === 401) { window.location.href = '/login'; throw new Error('Please sign in again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Request failed (${r.status}).`);
  return j;
}

// Red when over the goal, green when within it. Lower is better for ACOS, TACOS and CPC.
const vsGoal = (v: number | null, goal: number | null | undefined) => (v == null || goal == null ? '' : v > goal ? 'neg' : 'pos');
const acosCell = (acos: number | null, spend: number, t: number | null | undefined) => {
  const cls = t == null ? '' : acos == null ? (spend > 0 ? 'neg' : '') : vsGoal(acos, t);
  return <span className={cls}>{acos == null ? (spend > 0 ? 'no sales' : '-') : pc(acos)}</span>;
};

// Shared metric columns, in Campaign Manager's order.
function metricCols<T extends MM>(acosTarget?: (r: T) => number | null, cpcGoal?: number | null): Col<T>[] {
  return [
    { k: 'impressions', l: 'Impr.', v: (r) => r.impressions, f: (r) => int(r.impressions) },
    { k: 'clicks', l: 'Clicks', v: (r) => r.clicks, f: (r) => int(r.clicks) },
    { k: 'ctr', l: 'CTR', v: (r) => r.ctr, f: (r) => pc(r.ctr, 2) },
    { k: 'spend', l: 'Spend', v: (r) => r.spend, f: (r) => usd(r.spend) },
    { k: 'cpc', l: 'CPC', v: (r) => r.cpc, f: (r) => <span className={vsGoal(r.cpc, cpcGoal)}>{usd(r.cpc)}</span> },
    { k: 'orders', l: 'Orders', v: (r) => r.orders, f: (r) => int(r.orders) },
    { k: 'units', l: 'Units', v: (r) => r.units, f: (r) => int(r.units) },
    { k: 'sales', l: 'Sales', v: (r) => r.sales, f: (r) => usd(r.sales) },
    { k: 'acos', l: 'ACOS', tint: true, v: (r) => r.acos, f: (r) => acosCell(r.acos, r.spend, acosTarget?.(r)) },
    { k: 'roas', l: 'ROAS', v: (r) => r.roas, f: (r) => num2(r.roas) },
    { k: 'cvr', l: 'Conv. rate', v: (r) => r.cvr, f: (r) => pc(r.cvr) },
    { k: 'sameSales', l: 'Same-SKU sales', opt: true, v: (r) => r.sameSales, f: (r) => usd(r.sameSales) },
    { k: 'otherSales', l: 'Other-SKU sales', opt: true, v: (r) => (r.sameSales == null ? null : r.sales - r.sameSales), f: (r) => usd(r.sameSales == null ? null : r.sales - r.sameSales) },
    { k: 'sameOrders', l: 'Same-SKU orders', opt: true, v: (r) => r.sameOrders, f: (r) => int(r.sameOrders) },
    { k: 'ntbOrders', l: 'New-to-brand orders', opt: true, v: (r) => r.ntbOrders, f: (r) => int(r.ntbOrders) },
    { k: 'ntbSales', l: 'New-to-brand sales', opt: true, v: (r) => r.ntbSales, f: (r) => usd(r.ntbSales) },
  ];
}

const PLN: Record<PlaceKey, string> = { top: 'TOS', ros: 'ROS', pp: 'PP' };
const PLG: Record<PlaceKey, string> = { top: 'Top of search', ros: 'Rest of search', pp: 'Product pages' };
// Per-placement columns for a campaign: ACOS shows by default, the rest from the column picker.
function placeCols(k: PlaceKey, acosTarget: (r: Camp) => number | null): Col<Camp>[] {
  const P = (r: Camp) => r.pl[k];
  const n = PLN[k], g = PLG[k];
  return [
    { k: `${k}Acos`, l: `${n} ACOS`, g, tint: true, v: (r) => P(r)?.acos ?? null, f: (r) => (P(r) ? acosCell(P(r)!.acos, P(r)!.spend, acosTarget(r)) : '-') },
    { k: `${k}Spend`, l: `${n} spend`, g, opt: k !== 'top', v: (r) => P(r)?.spend ?? null, f: (r) => usd(P(r)?.spend) },
    { k: `${k}Share`, l: `${n} % of spend`, g, opt: k !== 'top', v: (r) => (P(r) && r.spend ? (P(r)!.spend / r.spend) * 100 : null), f: (r) => pc(P(r) && r.spend ? (P(r)!.spend / r.spend) * 100 : null) },
    { k: `${k}Sales`, l: `${n} sales`, g, opt: true, v: (r) => P(r)?.sales ?? null, f: (r) => usd(P(r)?.sales) },
    { k: `${k}Orders`, l: `${n} orders`, g, opt: true, v: (r) => P(r)?.orders ?? null, f: (r) => int(P(r)?.orders) },
    { k: `${k}Impr`, l: `${n} impr.`, g, opt: true, v: (r) => P(r)?.impressions ?? null, f: (r) => int(P(r)?.impressions) },
    { k: `${k}Clicks`, l: `${n} clicks`, g, opt: true, v: (r) => P(r)?.clicks ?? null, f: (r) => int(P(r)?.clicks) },
    { k: `${k}Cpc`, l: `${n} CPC`, g, opt: true, v: (r) => P(r)?.cpc ?? null, f: (r) => usd(P(r)?.cpc) },
    { k: `${k}Cvr`, l: `${n} conv. rate`, g, opt: true, v: (r) => P(r)?.cvr ?? null, f: (r) => pc(P(r)?.cvr) },
  ];
}

export default function Manager({ settings, info, queue, setChange }: { settings: Settings; info: Record<string, ProductInfo>; queue: Record<string, QItem>; setChange: (key: string, item: QItem | null) => void }) {
  const [days, setDays] = useState(30);
  const [range, setRange] = useState(rangeOf(30));
  const [level, setLevel] = useState<Level>('campaigns');
  const [camp, setCamp] = useState<Camp | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [q, setQ] = useState('');
  const [termsOf, setTermsOf] = useState<Target | null>(null);
  const [active, setActive] = useState(true);
  const [sort, setSort] = useState<{ k: string; asc: boolean }>({ k: 'spend', asc: false });
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [colPref, setColPref] = useState<Record<string, Record<string, boolean>>>({});
  useEffect(() => { try { setColPref(JSON.parse(localStorage.getItem(COLS_KEY) || '{}')); } catch { /* ignore */ } }, []);
  const setCol = (k: string, on: boolean) => setColPref((p) => { const n = { ...p, [level]: { ...(p[level] || {}), [k]: on } }; try { localStorage.setItem(COLS_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const resetCols = () => setColPref((p) => { const n = { ...p }; delete n[level]; try { localStorage.setItem(COLS_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const cpcGoal = settings.rules?.targetCpc ?? null;

  async function load(fresh = false) {
    setBusy(true); setErr('');
    try { setData(await get(`/api/manager?start=${range.start}&end=${range.end}${fresh ? '&fresh=1' : ''}`)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, [range.start, range.end]); // eslint-disable-line react-hooks/exhaustive-deps

  const margin = (asins: string[]) => {
    const ms = asins.map((a) => marginOf(a, settings, info)).filter((x): x is number => x != null);
    return ms.length === asins.length && ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null;
  };
  const target = (asins: string[]) => {
    const ms = asins.map((a) => { const mg = marginOf(a, settings, info); return mg == null ? null : targetOf(a, mg, settings); }).filter((x): x is number => x != null);
    return ms.length === asins.length && ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null;
  };

  const queueIt = (c: QChange, text: string, what: string, from: string, to: string, same: boolean) => setChange(qkey(c), same ? null : { c, text, what, from, to });
  const queued = (c: { kind: string; id: string; placement?: string }) => queue[c.kind === 'placement' ? `placement:${c.id}:${c.placement}` : `${c.kind}:${c.id}`];

  function StateBtn({ type, id, state, text }: { type: 'keyword' | 'target' | 'campaign'; id: string; state: string; text: string }) {
    const qd = queued({ kind: 'state', id }) as QItem | undefined;
    const now = qd ? (qd.c as any).state : state;
    if (state !== 'ENABLED' && state !== 'PAUSED') return <span className="pill">{state ? state.toLowerCase() : '-'}</span>;
    const next = now === 'ENABLED' ? 'PAUSED' : 'ENABLED';
    return (
      <button type="button" className={'st ' + (now === 'ENABLED' ? 'on' : 'off') + (qd ? ' q' : '')} aria-label={`${text}: ${now === 'ENABLED' ? 'on, tap to pause' : 'paused, tap to turn on'}`}
        onClick={() => queueIt({ kind: 'state', type, id, state: next as 'ENABLED' | 'PAUSED' }, text, 'Status', state.toLowerCase(), next.toLowerCase(), next === state)}>
        {now === 'ENABLED' ? 'On' : 'Paused'}
      </button>
    );
  }

  function Money({ c, cur, text, what, min }: { c: (v: number) => QChange; cur: number | null; text: string; what: string; min: number }) {
    const probe = c(0);
    const qd = queued(probe as any);
    const val = qd ? (qd.c as any).bid ?? (qd.c as any).budget : cur;
    return (
      <input className={'cell' + (qd ? ' q' : '')} type="number" inputMode="decimal" step="0.01" min={min} aria-label={`${what} for ${text}`} defaultValue={val ?? ''} key={qkey(probe) + String(val)}
        onBlur={(e) => { const v = numOrNull(e.target.value); if (v == null || cur == null) return; const r = Math.round(v * 100) / 100; queueIt(c(r), text, what, usd(cur), usd(r), Math.abs(r - cur) < 0.005); }} />
    );
  }

  function Pct({ id, placement, cur, text }: { id: string; placement: 'PLACEMENT_TOP' | 'PLACEMENT_PRODUCT_PAGE' | 'PLACEMENT_REST_OF_SEARCH'; cur: number; text: string }) {
    const qd = queued({ kind: 'placement', id, placement });
    const val = qd ? (qd.c as any).pct : cur;
    const name = placement === 'PLACEMENT_TOP' ? 'Top of search %' : placement === 'PLACEMENT_PRODUCT_PAGE' ? 'Product pages %' : 'Rest of search %';
    return (
      <input className={'cell pct' + (qd ? ' q' : '')} type="number" inputMode="numeric" step="1" min="0" max="900" aria-label={`${name} for ${text}`} defaultValue={val} key={id + placement + val}
        onBlur={(e) => { const v = numOrNull(e.target.value); if (v == null) return; const r = Math.max(0, Math.min(900, Math.round(v))); queueIt({ kind: 'placement', type: 'campaign', id, placement, pct: r }, text, name, cur + '%', r + '%', r === cur); }} />
    );
  }

  const prodName = (a: string) => info[a]?.name || a;

  // Build rows and columns for the chosen level.
  const table = useMemo(() => {
    if (!data) return null;
    const match = (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());
    const live = (s: string) => !active || s === 'ENABLED' || s === '';
    if (level === 'campaigns') {
      const rows = data.campaigns.filter((r) => match(r.name) && live(r.state));
      const cols: Col<Camp>[] = [
        { k: 'name', l: 'Campaign', left: true, v: (r) => r.name, f: (r) => <button type="button" className="lnk" onClick={() => { setCamp(r); setGroup(null); setLevel('targets'); }}>{r.name}<small>{r.targeting ? r.targeting.toLowerCase() + ' · ' : ''}{r.asins.map(prodName).join(', ') || 'no product ads in range'}</small></button> },
        { k: 'state', l: 'Status', v: (r) => r.state, f: (r) => <StateBtn type="campaign" id={r.id} state={r.state} text={r.name} /> },
        { k: 'budget', l: 'Budget / day', v: (r) => r.budget, f: (r) => (r.budget == null ? '-' : <Money c={(v) => ({ kind: 'budget', type: 'campaign', id: r.id, budget: v })} cur={r.budget} text={r.name} what="Daily budget" min={1} />) },
        { k: 'tosPct', l: 'Top of search +%', v: (r) => r.tosPct, f: (r) => <Pct id={r.id} placement="PLACEMENT_TOP" cur={r.tosPct} text={r.name} /> },
        { k: 'tos', l: 'Top of search IS', v: (r) => r.tos, f: (r) => pc(r.tos, 2) },
        ...metricCols<Camp>((r) => target(r.asins), cpcGoal),
        ...placeCols('top', (r) => target(r.asins)), ...placeCols('ros', (r) => target(r.asins)), ...placeCols('pp', (r) => target(r.asins)),
        { k: 'ppPct', l: 'Product pages +%', opt: true, v: (r) => r.ppPct, f: (r) => <Pct id={r.id} placement="PLACEMENT_PRODUCT_PAGE" cur={r.ppPct} text={r.name} /> },
        { k: 'rosPct', l: 'Rest of search +%', opt: true, v: (r) => r.rosPct, f: (r) => <Pct id={r.id} placement="PLACEMENT_REST_OF_SEARCH" cur={r.rosPct} text={r.name} /> },
        { k: 'strategy', l: 'Bidding', opt: true, v: (r) => r.strategy, f: (r) => r.strategy.replace(/_/g, ' ').toLowerCase() },
        { k: 'targeting', l: 'Targeting', opt: true, v: (r) => r.targeting, f: (r) => r.targeting.toLowerCase() || '-' },
        { k: 'serving', l: 'Delivery', opt: true, v: (r) => r.serving, f: (r) => r.serving.replace(/^CAMPAIGN_/, '').replace(/_/g, ' ').toLowerCase() || '-' },
        { k: 'usage', l: 'Budget used by midday', opt: true, v: (r) => r.usageAvg, f: (r) => (r.usageAvg == null ? '-' : <span className={r.outDays >= 3 ? 'neg' : ''}>{pc(r.usageAvg, 0)}{r.outDays ? <small> out {r.outDays}d</small> : null}</span>) },
      ];
      return { rows, cols, key: (r: Camp) => r.id };
    }
    if (level === 'groups') {
      const rows = data.groups.filter((r) => match(r.name + ' ' + r.campaignName) && (!camp || r.campaignId === camp.id) && live(r.state));
      const cols: Col<Group>[] = [
        { k: 'name', l: 'Ad group', left: true, v: (r) => r.name, f: (r) => <button type="button" className="lnk" onClick={() => { setGroup(r); setCamp(data.campaigns.find((c) => c.id === r.campaignId) || null); setLevel('targets'); }}>{r.name}<small>{r.campaignName}</small></button> },
        { k: 'state', l: 'Status', v: (r) => r.state, f: (r) => <span className="pill">{r.state ? r.state.toLowerCase() : '-'}</span> },
        { k: 'defaultBid', l: 'Default bid', v: (r) => r.defaultBid, f: (r) => usd(r.defaultBid) },
        { k: 'prod', l: 'Products', v: (r) => r.asins.join(','), f: (r) => r.asins.map(prodName).join(', ') || '-' },
        ...metricCols<Group>((r) => target(r.asins), cpcGoal),
      ];
      return { rows, cols, key: (r: Group) => r.id };
    }
    if (level === 'targets') {
      const rows = data.targets.filter((r) => match(r.text + ' ' + r.campaignName + ' ' + r.adGroupName) && (!camp || r.campaignId === camp.id) && (!group || r.adGroupId === group.id) && live(r.state));
      const asRow = (r: Target): Row => ({ id: r.id, type: r.type, text: r.text, match: r.match, campaign: r.campaignName, adGroupId: r.adGroupId, clicks: r.clicks, orders: r.orders, spend: r.spend, sales: r.sales, acos: r.acos, cpc: r.cpc ?? 0, asins: r.asins, bid: r.bid, state: r.state, serving: r.serving });
      const cols: Col<Target>[] = [
        {
          k: 'text', l: 'Keyword or target', left: true, v: (r) => r.text, f: (r) => {
            const n = termsFor(data, r).length;
            return <button type="button" className="lnk" onClick={() => setTermsOf(r)}>{r.text}<small>{r.match.toLowerCase()} · {r.campaignName}{n ? ` · ${n} search term${n === 1 ? '' : 's'} ›` : ''}</small></button>;
          },
        },
        { k: 'state', l: 'Status', v: (r) => r.state, f: (r) => <StateBtn type={r.type} id={r.id} state={r.state} text={r.text} /> },
        { k: 'bid', l: 'Bid', v: (r) => r.bid, f: (r) => (r.bid == null ? '-' : <Money c={(v) => ({ kind: 'bid', type: r.type, id: r.id, bid: v })} cur={r.bid} text={r.text} what="Bid" min={0.02} />) },
        {
          k: 'sug', l: 'Suggested', v: (r) => suggest(asRow(r), settings, info).bid ?? null, f: (r) => {
            const s = suggest(asRow(r), settings, info);
            if (s.bid == null || r.bid == null || s.kind === 'hold') return <span className="mut" title={s.why}>{s.kind === 'hold' ? 'on target' : s.kind === 'wait' ? 'too few clicks' : s.kind === 'need' ? 'set margin' : '-'}</span>;
            return <button type="button" className={'sug ' + s.kind} title={s.why} onClick={() => queueIt({ kind: 'bid', type: r.type, id: r.id, bid: s.bid! }, r.text, 'Bid', usd(r.bid), usd(s.bid), false)}>{s.kind === 'raise' ? '↑' : '↓'} {usd(s.bid)}</button>;
          },
        },
        { k: 'tgt', l: 'Target ACOS', v: (r) => target(r.asins.map((a) => a[0])), f: (r) => pc(target(r.asins.map((a) => a[0]))) },
        { k: 'tos', l: 'Top of search IS', v: (r) => r.tos, f: (r) => pc(r.tos, 2) },
        ...metricCols<Target>((r) => target(r.asins.map((a) => a[0])), cpcGoal),
        { k: 'serving', l: 'Delivery', opt: true, v: (r) => r.serving, f: (r) => r.serving.replace(/_/g, ' ').toLowerCase() || '-' },
      ];
      return { rows, cols, key: (r: Target) => r.id };
    }
    if (level === 'terms') {
      const rows = data.terms.filter((r) => match(r.term + ' ' + r.keyword + ' ' + r.campaignName) && (!camp || r.campaignId === camp.id));
      const cols: Col<Term>[] = [
        { k: 'term', l: 'Customer search term', left: true, v: (r) => r.term, f: (r) => <div className="kwc">{r.term}<small>{r.keyword}{r.match ? ' · ' + r.match.toLowerCase() : ''} · {r.campaignName}</small></div> },
        ...metricCols<Term>((r) => { const g = data.groups.find((x) => x.id === r.adGroupId); return g ? target(g.asins) : null; }, cpcGoal),
      ];
      return { rows, cols, key: (r: Term) => r.campaignId + r.adGroupName + r.keyword + r.term };
    }
    if (level === 'places') {
      const rows = data.places.filter((r) => match(r.campaignName + ' ' + r.placement) && (!camp || r.campaignId === camp.id));
      const cols: Col<Place>[] = [
        { k: 'campaignName', l: 'Campaign', left: true, v: (r) => r.campaignName, f: (r) => <div className="kwc">{r.campaignName}<small>{r.placement.replace(' on-Amazon', '')}</small></div> },
        {
          k: 'adj', l: 'Bid +%', v: (r) => { const c = data.campaigns.find((x) => x.id === r.campaignId); const code = r.code || PL_CODE[r.placement]; return c && code ? (code === 'PLACEMENT_TOP' ? c.tosPct : code === 'PLACEMENT_PRODUCT_PAGE' ? c.ppPct : c.rosPct) : null; },
          f: (r) => { const c = data.campaigns.find((x) => x.id === r.campaignId); const code = (r.code || PL_CODE[r.placement]) as any; if (!c || !code) return '-'; const cur = code === 'PLACEMENT_TOP' ? c.tosPct : code === 'PLACEMENT_PRODUCT_PAGE' ? c.ppPct : c.rosPct; return <Pct id={c.id} placement={code} cur={cur} text={c.name} />; },
        },
        ...metricCols<Place>((r) => { const c = data.campaigns.find((x) => x.id === r.campaignId); return c ? target(c.asins) : null; }, cpcGoal),
      ];
      return { rows, cols, key: (r: Place) => r.campaignId + r.placement };
    }
    const rows = data.products.filter((r) => match(r.asin + ' ' + r.sku + ' ' + prodName(r.asin)));
    const cols: Col<Prod>[] = [
      { k: 'asin', l: 'Product', left: true, v: (r) => prodName(r.asin), f: (r) => <div className="kwc">{prodName(r.asin)}<small>{r.asin}{r.sku ? ' · ' + r.sku : ''}</small></div> },
      { k: 'totalSales', l: 'Total sales', v: (r) => r.totalSales, f: (r) => usd(r.totalSales) },
      { k: 'totalUnits', l: 'Total units', v: (r) => r.totalUnits, f: (r) => int(r.totalUnits) },
      { k: 'sessions', l: 'Sessions', v: (r) => r.sessions, f: (r) => int(r.sessions) },
      { k: 'margin', l: 'Margin', v: (r) => marginOf(r.asin, settings, info), f: (r) => pc(marginOf(r.asin, settings, info)) },
      {
        k: 'tacos', l: 'TACOS', tint: true, v: (r) => r.tacos, f: (r) => {
          const t = tacosTargetOf(r.asin, settings);
          return <span className={t != null && r.tacos != null ? (r.tacos > t ? 'neg' : 'pos') : ''}>{pc(r.tacos)}{t != null ? <small> goal ≤{pc(t, 0)}</small> : null}</span>;
        },
      },
      {
        k: 'profit', l: 'Profit after ads', v: (r) => { const mg = marginOf(r.asin, settings, info); return mg == null || r.totalSales == null ? null : (r.totalSales * mg) / 100 - (r.adSpendAll ?? r.spend); },
        f: (r) => { const mg = marginOf(r.asin, settings, info); const v = mg == null || r.totalSales == null ? null : (r.totalSales * mg) / 100 - (r.adSpendAll ?? r.spend); return <span className={v != null && v < 0 ? 'neg' : ''}>{usd(v)}</span>; },
      },
      ...metricCols<Prod>((r) => { const mg = marginOf(r.asin, settings, info); return mg == null ? null : targetOf(r.asin, mg, settings); }, cpcGoal),
    ];
    return { rows, cols, key: (r: Prod) => r.asin };
  }, [data, level, camp, group, q, active, settings, info, queue]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (table ? (table.cols as Col<any>[]).filter((c, i) => i === 0 || (colPref[level]?.[c.k] ?? !c.opt)) : []), [table, colPref, level]);

  const sorted = useMemo(() => {
    if (!table) return [];
    const col = (table.cols as Col<any>[]).find((c) => c.k === sort.k) || (table.cols as Col<any>[]).find((c) => c.k === 'spend')!;
    return [...(table.rows as any[])].sort((a, b) => {
      const x = col.v(a), y = col.v(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.asc ? d : -d;
    });
  }, [table, sort]);

  const tot = useMemo(() => {
    if (!data) return null;
    const list = data.campaigns.filter((c) => !camp || c.id === camp.id);
    const t = list.reduce((a, x) => ({ s: a.s + x.spend, sa: a.sa + x.sales, c: a.c + x.clicks, i: a.i + x.impressions, o: a.o + x.orders }), { s: 0, sa: 0, c: 0, i: 0, o: 0 });
    const total = camp ? null : data.products.reduce((a, p) => a + (p.totalSales || 0), 0);
    return { ...t, acos: t.sa ? (t.s / t.sa) * 100 : null, cpc: t.c ? t.s / t.c : null, cvr: t.c ? (t.o / t.c) * 100 : null, ctr: t.i ? (t.c / t.i) * 100 : null, total, tacos: total ? (data.products.reduce((a, p) => a + (p.adSpendAll ?? p.spend), 0) / total) * 100 : null };
  }, [data, camp]);

  return (
    <section>
      <div className="pcard">
        <div className="mhead">
          <h3>Campaign manager · Sponsored Products</h3>
          <div className="seg" role="group" aria-label="Date range">
            {PRESETS.map(([d, l]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => { setDays(d); setRange(rangeOf(d)); }}>{l}</button>)}
            <label className="dt">From<input type="date" value={range.start} max={range.end} onChange={(e) => { setDays(0); setRange({ ...range, start: e.target.value }); }} /></label>
            <label className="dt">To<input type="date" value={range.end} min={range.start} onChange={(e) => { setDays(0); setRange({ ...range, end: e.target.value }); }} /></label>
            <button type="button" onClick={() => load(true)} disabled={busy}>{busy ? 'Loading…' : 'Reload'}</button>
          </div>
        </div>
        <div className="tiles six">
          {[
            ['Spend', usd(tot?.s, 0)], ['PPC sales', usd(tot?.sa, 0)], ['ACOS', pc(tot?.acos)], ['TACOS', camp ? '-' : pc(tot?.tacos)],
            ['Orders', int(tot?.o)], ['CPC', usd(tot?.cpc)], ['Conv. rate', pc(tot?.cvr)], ['CTR', pc(tot?.ctr, 2)],
          ].map(([l, v]) => <div className="tile" key={l}><div className="tl">{l}</div><div className="tv">{data ? v : '-'}</div></div>)}
        </div>
        <p className="note">Amazon can still add sales to the last 2 to 3 days. Spend, sales, ACOS and orders use Amazon's 14-day attribution, the same as Campaign Manager.</p>
      </div>

      <div className="levels" role="tablist" aria-label="Level">
        {LEVELS.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={level === k} onClick={() => setLevel(k)}>{l}</button>)}
      </div>
      <div className="filters">
        {(camp || group) && (
          <div className="crumbs">
            <button type="button" onClick={() => { setCamp(null); setGroup(null); }}>All campaigns</button>
            {camp && <><span>›</span><button type="button" onClick={() => setGroup(null)}>{camp.name}</button></>}
            {group && <><span>›</span><b>{group.name}</b></>}
          </div>
        )}
        <input type="search" placeholder="Search names, keywords, terms" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        {level !== 'terms' && level !== 'places' && level !== 'products' && <label className="chk"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Only enabled</label>}
        <button type="button" className="sm ghost" aria-expanded={picking} onClick={() => setPicking(!picking)}>Columns ({Math.max(0, shown.length - 1)})</button>
      </div>
      {picking && table && (
        <div className="pcard tight">
          <div className="colpick">
            {(table.cols as Col<any>[]).slice(1).map((c, i, a) => (
              <span key={c.k} style={{ display: 'contents' }}>
                {c.g && c.g !== a[i - 1]?.g && <span className="colgrp">{c.g}</span>}
                {!c.g && a[i - 1]?.g && <span className="colgrp">More</span>}
                <label><input type="checkbox" checked={colPref[level]?.[c.k] ?? !c.opt} onChange={(e) => setCol(c.k, e.target.checked)} />{c.l}</label>
              </span>
            ))}
          </div>
          <button type="button" className="sm ghost" onClick={resetCols}>Back to the usual columns</button> <button type="button" className="sm" onClick={() => setPicking(false)}>Done</button>
          {level === 'terms' && <p className="note">Amazon doesn't report top of search for single search terms, so there is no top of search column here.</p>}
          {level === 'groups' && <p className="note">Amazon doesn't report top of search or placements for ad groups. See them per campaign, keyword and target.</p>}
        </div>
      )}

      {err && <div className="banner" role="alert">{err}<br /><button type="button" onClick={() => load(true)}>Try again</button></div>}
      {!data && !err && <p className="note">Loading campaigns, ad groups, keywords, search terms and placements…</p>}
      {table && (
        <div className="pcard tight">
          <div className="tscroll">
            <table className="ptable mgr">
              <thead><tr>{shown.map((c) => (
                <th key={c.k} className={(c.left ? 'l ' : '') + (c.tint ? 'tac' : '') + (sort.k === c.k ? ' sorted' : '')} aria-sort={sort.k === c.k ? (sort.asc ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => setSort({ k: c.k, asc: sort.k === c.k ? !sort.asc : false })}>{c.l}{sort.k === c.k ? (sort.asc ? ' ▲' : ' ▼') : ''}</button>
                </th>
              ))}</tr></thead>
              <tbody>
                {sorted.slice(0, 500).map((r: any) => (
                  <tr key={(table.key as any)(r)}>
                    {shown.map((c) => <td key={c.k} className={(c.left ? 'l ' : 'n ') + (c.tint ? 'tac ' : '') + (sort.k === c.k ? 'sorted' : '')}>{c.f ? c.f(r) : String(c.v(r) ?? '-')}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">{sorted.length ? `1–${Math.min(500, sorted.length)} of ${sorted.length.toLocaleString('en-US')}` : 'Nothing matches.'} · {data?.start} to {data?.end}</div>
        </div>
      )}
      {termsOf && data && <TermsSheet target={termsOf} data={data} settings={settings} info={info} queue={queue} setChange={setChange} onClose={() => setTermsOf(null)} />}
    </section>
  );
}
