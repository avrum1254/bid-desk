'use client';
import { useEffect, useMemo, useState } from 'react';
import SheetTable, { type Col } from './SheetTable';
import type { Camp, Group, Manager as Data, Place, PlaceKey, Prod, Target, Term } from '@/lib/manager';
import { marginOf, suggest, tacosTargetOf, targetOf, type ProductInfo, type Row, type Settings } from '@/lib/logic';
import TermsSheet, { termsFor } from './TermsSheet';
import { int, num2, numOrNull, pc, qkey, rangeOf, usd, type QChange, type QItem } from './fmt';

type Level = 'campaigns' | 'groups' | 'targets' | 'terms' | 'places' | 'products';
type MM = { impressions: number; clicks: number; ctr: number | null; spend: number; cpc: number | null; orders: number; units: number; sales: number; acos: number | null; roas: number | null; cvr: number | null; sameSales: number | null; sameOrders: number | null; ntbOrders: number | null; ntbSales: number | null };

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


type Mode = 'set' | 'up' | 'down';
const newVal = (cur: number, mode: Mode, v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round((mode === 'set' ? v : cur * (1 + (mode === 'up' ? v : -v) / 100)) * 100) / 100));

// One row of the bulk bar: set to an amount, or raise or lower by a percent.
function BulkAmount({ what, n, money = true, pctOnly = false, onGo }: { what: string; n: number; money?: boolean; pctOnly?: boolean; onGo: (mode: Mode, v: number) => void }) {
  const [mode, setMode] = useState<Mode>('set');
  const [v, setV] = useState('');
  const num = Number(v);
  const ok = v.trim() !== '' && Number.isFinite(num) && num >= 0;
  return (
    <div className="bulkrow">
      <span>{what}</span>
      {!pctOnly && (
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label={`${what}: how`}>
          <option value="set">set to {money ? '$' : '%'}</option>
          <option value="up">raise by %</option>
          <option value="down">lower by %</option>
        </select>
      )}
      <input type="number" inputMode="decimal" min="0" step={money && mode === 'set' ? '0.01' : '1'} value={v} onChange={(e) => setV(e.target.value)} aria-label={`${what} amount`} placeholder={mode === 'set' && money ? '0.75' : '10'} />
      <button type="button" className="sm" disabled={!ok} onClick={() => { onGo(mode, num); setV(''); }}>Add {n} to review</button>
    </div>
  );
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
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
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
  const R = settings.rules || {};
  const setState = (items: { type: 'keyword' | 'target' | 'campaign'; id: string; state: string; text: string }[], to: 'PAUSED' | 'ENABLED') => {
    for (const x of items) if (x.state === 'ENABLED' || x.state === 'PAUSED') queueIt({ kind: 'state', type: x.type, id: x.id, state: to }, x.text, 'Status', x.state.toLowerCase(), to.toLowerCase(), x.state === to);
  };
  const stateBtns = (items: { type: 'keyword' | 'target' | 'campaign'; id: string; state: string; text: string }[], clear: () => void) => (
    <div className="bulkrow">
      <button type="button" className="sm" onClick={() => { setState(items, 'PAUSED'); clear(); }}>Pause {items.length}</button>
      <button type="button" className="sm ghost" onClick={() => { setState(items, 'ENABLED'); clear(); }}>Turn on {items.length}</button>
    </div>
  );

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
      const bulk = (sel: Camp[], clear: () => void) => (
        <>
          {stateBtns(sel.map((r) => ({ type: 'campaign' as const, id: r.id, state: r.state, text: r.name })), clear)}
          <BulkAmount what="Daily budget" n={sel.filter((r) => r.budget != null).length} onGo={(m, v) => { for (const r of sel) { if (r.budget == null) continue; const b = newVal(r.budget, m, v, 1, 1000000); queueIt({ kind: 'budget', type: 'campaign', id: r.id, budget: b }, r.name, 'Daily budget', usd(r.budget), usd(b), Math.abs(b - r.budget) < 0.005); } clear(); }} />
          <BulkAmount what="Top of search +%" n={sel.length} money={false} onGo={(m, v) => { for (const r of sel) { const p = Math.round(newVal(r.tosPct, m, v, 0, 900)); queueIt({ kind: 'placement', type: 'campaign', id: r.id, placement: 'PLACEMENT_TOP', pct: p }, r.name, 'Top of search %', r.tosPct + '%', p + '%', p === r.tosPct); } clear(); }} />
        </>
      );
      return { rows, cols, key: (r: Camp) => r.id, bulk };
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
      return { rows, cols, key: (r: Group) => r.id, bulk: null };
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
      const lo = Math.max(0.02, R.minBid ?? 0.02), hi = Math.min(100, R.maxBid ?? 100);
      const bulk = (sel: Target[], clear: () => void) => {
        const withBid = sel.filter((r) => r.bid != null);
        const sugs = withBid.map((r) => ({ r, s: suggest(asRow(r), settings, info) })).filter(({ r, s }) => s.bid != null && (s.kind === 'raise' || s.kind === 'lower') && Math.abs(s.bid - r.bid!) >= 0.01);
        return (
          <>
            {stateBtns(sel.map((r) => ({ type: r.type, id: r.id, state: r.state, text: r.text })), clear)}
            <BulkAmount what="Bid" n={withBid.length} onGo={(m, v) => { for (const r of withBid) { const b = newVal(r.bid!, m, v, lo, hi); queueIt({ kind: 'bid', type: r.type, id: r.id, bid: b }, r.text, 'Bid', usd(r.bid), usd(b), Math.abs(b - r.bid!) < 0.005); } clear(); }} />
            <div className="bulkrow">
              <button type="button" className="sm ghost" disabled={!sugs.length} onClick={() => { for (const { r, s } of sugs) queueIt({ kind: 'bid', type: r.type, id: r.id, bid: s.bid! }, r.text, 'Bid', usd(r.bid), usd(s.bid), false); clear(); }}>Use suggested bids ({sugs.length})</button>
              {(R.minBid != null || R.maxBid != null) && <small className="mut">Bids stay between {usd(lo)} and {usd(hi)}, from your Rules.</small>}
            </div>
          </>
        );
      };
      return { rows, cols, key: (r: Target) => r.id, bulk };
    }
    if (level === 'terms') {
      const rows = data.terms.filter((r) => match(r.term + ' ' + r.keyword + ' ' + r.campaignName) && (!camp || r.campaignId === camp.id));
      const cols: Col<Term>[] = [
        { k: 'term', l: 'Customer search term', left: true, v: (r) => r.term, f: (r) => <div className="kwc">{r.term}<small>{r.keyword}{r.match ? ' · ' + r.match.toLowerCase() : ''} · {r.campaignName}</small></div> },
        ...metricCols<Term>((r) => { const g = data.groups.find((x) => x.id === r.adGroupId); return g ? target(g.asins) : null; }, cpcGoal),
      ];
      const block = (sel: Term[], match: 'NEGATIVE_EXACT' | 'NEGATIVE_PHRASE') => {
        const seen = new Set<string>();
        for (const r of sel) {
          const text = r.term.toLowerCase().replace(/\s+/g, ' ').trim();
          const c: QChange = { kind: 'negative', type: 'campaign', id: r.campaignId, text, match };
          if (!text || seen.has(qkey(c))) continue;
          seen.add(qkey(c));
          setChange(qkey(c), { c, text: r.term, what: `Block in ${r.campaignName}`, from: 'new', to: match === 'NEGATIVE_EXACT' ? 'negative exact' : 'negative phrase' });
        }
      };
      const bulk = (sel: Term[], clear: () => void) => (
        <div className="bulkrow">
          <button type="button" className="sm" onClick={() => { block(sel, 'NEGATIVE_EXACT'); clear(); }}>Block {sel.length} as negative exact</button>
          <button type="button" className="sm ghost" onClick={() => { block(sel, 'NEGATIVE_PHRASE'); clear(); }}>As negative phrase</button>
          <small className="mut">Each one is blocked in its own campaign.</small>
        </div>
      );
      return { rows, cols, key: (r: Term) => r.campaignId + r.adGroupName + r.keyword + r.term, bulk };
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
      const bulk = (sel: Place[], clear: () => void) => (
        <BulkAmount what="Bid +%" n={sel.length} money={false} onGo={(m, v) => {
          for (const r of sel) {
            const c = data.campaigns.find((x) => x.id === r.campaignId); const code = (r.code || PL_CODE[r.placement]) as 'PLACEMENT_TOP' | 'PLACEMENT_PRODUCT_PAGE' | 'PLACEMENT_REST_OF_SEARCH';
            if (!c || !code) continue;
            const cur = code === 'PLACEMENT_TOP' ? c.tosPct : code === 'PLACEMENT_PRODUCT_PAGE' ? c.ppPct : c.rosPct;
            const name = code === 'PLACEMENT_TOP' ? 'Top of search %' : code === 'PLACEMENT_PRODUCT_PAGE' ? 'Product pages %' : 'Rest of search %';
            const p = Math.round(newVal(cur, m, v, 0, 900));
            queueIt({ kind: 'placement', type: 'campaign', id: c.id, placement: code, pct: p }, c.name, name, cur + '%', p + '%', p === cur);
          }
          clear();
        }} />
      );
      return { rows, cols, key: (r: Place) => r.campaignId + r.placement, bulk };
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
    return { rows, cols, key: (r: Prod) => r.asin, bulk: null };
  }, [data, level, camp, group, q, active, settings, info, queue]); // eslint-disable-line react-hooks/exhaustive-deps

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
      {(camp || group) && (
        <div className="crumbs">
          <button type="button" onClick={() => { setCamp(null); setGroup(null); }}>All campaigns</button>
          {camp && <><span>›</span><button type="button" onClick={() => setGroup(null)}>{camp.name}</button></>}
          {group && <><span>›</span><b>{group.name}</b></>}
        </div>
      )}
      {err && <div className="banner" role="alert">{err}<br /><button type="button" onClick={() => load(true)}>Try again</button></div>}
      {!data && !err && <p className="note">Loading campaigns, ad groups, keywords, search terms and placements…</p>}
      {table && (
        <SheetTable<any>
          id={'mgr:' + level}
          cols={table.cols as Col<any>[]}
          rows={table.rows as any[]}
          rowKey={table.key as (r: any) => string}
          defaultSort={{ k: 'spend', asc: false }}
          select={table.bulk != null}
          bulk={table.bulk ?? undefined}
          tools={<>
            <input type="search" placeholder="Search names, keywords, terms" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
            {level !== 'terms' && level !== 'places' && level !== 'products' && <label className="chk"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Only enabled</label>}
          </>}
          pickerNote={<>
            {level === 'terms' && <p className="note">Amazon doesn't report top of search for single search terms, so there is no top of search column here.</p>}
            {level === 'groups' && <p className="note">Amazon doesn't report top of search or placements for ad groups. See them per campaign, keyword and target.</p>}
          </>}
          footer={<> · {data?.start} to {data?.end}</>}
        />
      )}
      {termsOf && data && <TermsSheet target={termsOf} data={data} settings={settings} info={info} queue={queue} setChange={setChange} onClose={() => setTermsOf(null)} />}
    </section>
  );
}
