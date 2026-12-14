'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AdsTab from './AdsTab';
import Manager from './Manager';
import Dashboard from './Dashboard';
import Money, { type Prefill } from './Money';
import NewCampaign from './NewCampaign';
import { LayoutProvider, useDragOrder, useTabOrder } from './layout';
import { move, ordered } from '@/lib/sheet';
import { qkey, type QItem } from './fmt';
import type { Plan } from '@/lib/plan';
import { costsOf, marginOf, suggest, type ProductInfo, type ProductStat, type Row, type Settings, type Suggestion } from '@/lib/logic';

type Data = {
  range: { start: string; end: string; days: number };
  rows: Row[];
  products: Record<string, ProductStat>;
  info: Record<string, ProductInfo>;
  settings: Settings;
  readAt: string;
  store: boolean;
  profile: string;
};
type Edit = { bid?: number | null; on?: boolean };
type Tab = 'dash' | 'money' | 'manager' | 'new' | 'ads' | 'changes' | 'products' | 'rules' | 'history';
const TABS: [Tab, string][] = [['dash', 'Dashboard'], ['money', 'Money finder'], ['manager', 'Campaigns'], ['new', 'New campaign'], ['ads', 'Ads'], ['changes', 'Bid changes'], ['products', 'Costs & margins'], ['rules', 'Rules'], ['history', 'History']];

// Tab bar. Tap ⇄ to arrange: hold ⠿ on a tab and drag it to a new place. The order is saved.
function Tabs({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const [saved, setSaved] = useTabOrder();
  const [arrange, setArrange] = useState(false);
  const list = ordered(TABS.map(([k, l]) => ({ k, l })), saved);
  const keys = list.map((x) => x.k);
  const drop = (from: string, to: string) => setSaved(move(keys, keys.indexOf(from as Tab), keys.indexOf(to as Tab)));
  const D = useDragOrder('tabs', drop);
  return (
    <div className={'wrap tabs' + (arrange ? ' arrange' : '')} role="tablist">
      {list.map(({ k, l }, i) => (
        <button key={k} {...D.attr(k)} role="tab" type="button" aria-selected={tab === k} className={(D.overK === k && D.dragK !== k ? 'over ' : '') + (D.dragK === k ? 'drag' : '')} onClick={() => setTab(k)}>
          {arrange && <span className="grip" aria-hidden="true" {...D.grip(k)}>⠿</span>}
          {l}
          {arrange && <span className="tabmv">
            <span role="button" tabIndex={0} aria-label={`Move ${l} left`} onClick={(e) => { e.stopPropagation(); if (i > 0) drop(k, keys[i - 1]); }}>‹</span>
            <span role="button" tabIndex={0} aria-label={`Move ${l} right`} onClick={(e) => { e.stopPropagation(); if (i < keys.length - 1) drop(k, keys[i + 1]); }}>›</span>
          </span>}
        </button>
      ))}
      <button type="button" className="tabedit" aria-pressed={arrange} aria-label={arrange ? 'Done arranging tabs' : 'Arrange tabs'} onClick={() => setArrange(!arrange)}>{arrange ? 'Done' : '⇄'}</button>
      {arrange && saved && <button type="button" className="tabedit" onClick={() => setSaved(undefined)}>Reset</button>}
    </div>
  );
}
type Filter = 'picked' | 'raise' | 'lower' | 'hold' | 'all';

const money = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '-' : (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2));
const money0 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 }));
const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : n.toFixed(1) + '%');
const PRODUCT_LIST: Record<string, string> = { B075Y2LG8V: 'Window & Glass Cloth', B0GCBJNSPQ: 'Swiffer pads' };
function ago(t: string) {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}
const numOrNull = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));

const GOALS: [keyof Settings['rules'], string, string, number][] = [
  ['targetMargin', 'Target net margin after ads, %', 'Sets target ACOS to your margin minus this, when target ACOS is blank.', 0.1],
  ['targetAcos', 'Target ACOS, %', 'Bids aim for this. Blank uses margin minus target net margin, or break-even.', 0.1],
  ['targetTacos', 'Target TACOS, %', 'Ad spend as a share of all sales. Shown against each product.', 0.1],
  ['targetCpc', 'Highest CPC, $', 'No suggested bid goes above this.', 0.01],
];
const RULES: [keyof Settings['rules'], string, string, number][] = [
  ['days', 'Days of results to judge on', 'How far back each keyword is judged.', 1],
  ['minClicks', 'Clicks before judging', 'A keyword with fewer clicks than this is left alone.', 1],
  ['maxUp', 'Biggest raise per change, %', 'Caps how much one change can raise a bid.', 1],
  ['maxDown', 'Biggest cut per change, %', 'Caps how much one change can cut a bid. Keywords with clicks and no orders are cut by this much.', 1],
  ['minBid', 'Lowest bid, $ (optional)', 'No suggestion goes below this.', 0.01],
  ['maxBid', 'Highest bid, $ (optional)', 'No suggestion goes above this.', 0.01],
];

async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  if (r.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Request failed (${r.status}).`);
  return j;
}

export default function BidDesk() {
  return <LayoutProvider><Desk /></LayoutProvider>;
}

function Desk() {
  const [data, setData] = useState<Data | null>(null);
  const [settings, setSettings] = useState<Settings>({ products: {}, rules: {} });
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>({ text: 'Loading your ad data…' });
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [tab, setTab] = useState<Tab>('dash');
  const [queue, setQueue] = useState<Record<string, QItem>>({});
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planMsg, setPlanMsg] = useState('');
  const [sel, setSel] = useState('B075Y2LG8V');
  const [dark, setDark] = useState<boolean | null>(null);
  const [filter, setFilter] = useState<Filter>('picked');
  const [saved, setSaved] = useState('');
  const [sheet, setSheet] = useState<null | { phase: 'preview' | 'applying' | 'done'; preview?: Record<string, { current: number | string | null; status: string; message?: string }>; token?: string; error?: string; result?: any }>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setMsg({ text: 'Loading ad results and current bids…' });
    try {
      const d: Data = await api('/api/data');
      setData(d);
      setSettings(d.settings);
      setEdits({});
      setMsg(null);
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  }, []);

  const loadPlan = useCallback(async (fresh = false) => {
    setPlanMsg('');
    try {
      setPlan(await api('/api/plan' + (fresh ? '?fresh=1' : '')));
    } catch (e) {
      setPlanMsg((e as Error).message);
    }
  }, []);

  useEffect(() => { load(); loadPlan(); }, [load, loadPlan]);
  useEffect(() => {
    if (dark == null) return;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);

  const info = data?.info || {};
  const rows = data?.rows || [];

  const view = useMemo(() => rows.map((r) => {
    const s = suggest(r, settings, info);
    const e = edits[r.id];
    const bid = e && e.bid != null ? e.bid : (s.bid ?? r.bid);
    const want = e && e.on != null ? e.on : (s.kind === 'raise' || s.kind === 'lower');
    const on = !!want && bid != null && r.bid != null && Math.abs(bid - r.bid) >= 0.01;
    return { r, s, bid, on };
  }), [rows, settings, info, edits]);

  const picked = view.filter((v) => v.on);
  const all: QItem[] = useMemo(() => {
    const m: Record<string, QItem> = {};
    for (const v of picked) {
      const c = { kind: 'bid' as const, type: v.r.type, id: v.r.id, bid: v.bid as number };
      m[qkey(c)] = { c, text: v.r.text, what: 'Bid', from: money(v.r.bid), to: money(v.bid) };
    }
    return Object.values({ ...m, ...queue });
  }, [picked, queue]);
  const setChange = (k: string, item: QItem | null) => setQueue((q) => { const n = { ...q }; if (item) n[k] = item; else delete n[k]; return n; });

  // Every edit builds on the newest settings, and an older save's answer never undoes a newer edit.
  const latest = useRef(settings);
  latest.current = settings;
  const saveSeq = useRef(0);
  function persist(change: (s: Settings) => Settings) {
    const next = change(latest.current);
    latest.current = next;
    setSettings(next);
    setSaved('Saving…');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const seq = ++saveSeq.current;
    saveTimer.current = setTimeout(async () => {
      try {
        const j = await api('/api/settings', { method: 'PUT', body: JSON.stringify(next) });
        if (seq === saveSeq.current) { latest.current = j.settings; setSettings(j.settings); setSaved('Saved'); }
      } catch (e) {
        if (seq === saveSeq.current) setSaved((e as Error).message);
      }
    }, 600);
  }

  const kpis = useMemo(() => {
    let sp = 0, sa = 0, profit = 0, all = true;
    const list = Object.values(data?.products || {});
    for (const p of list) {
      sp += p.spend; sa += p.sales;
      const m = marginOf(p.asin, settings, info);
      if (m == null) all = false; else profit += (p.sales * m) / 100 - p.spend;
    }
    return { sp, sa, acos: sa ? (sp / sa) * 100 : null, profit: all && list.length ? profit : null };
  }, [data, settings, info]);

  async function review() {
    setSheet({ phase: 'preview' });
    try {
      const j = await api('/api/preview', { method: 'POST', body: JSON.stringify({ updates: all.map((x) => x.c) }) });
      setSheet({ phase: 'preview', preview: j.preview, token: j.token });
    } catch (e) {
      setSheet({ phase: 'preview', error: (e as Error).message });
    }
  }

  async function apply() {
    if (!sheet?.token) return;
    const meta = Object.fromEntries(all.map((x) => [qkey(x.c), { text: `${x.what}: ${x.text}`, from: x.from }]));
    setSheet({ ...sheet, phase: 'applying' });
    try {
      const j = await api('/api/apply', { method: 'POST', body: JSON.stringify({ updates: all.map((x) => x.c), token: sheet.token, meta }) });
      setSheet({ phase: 'done', result: j });
    } catch (e) {
      setSheet({ ...sheet, phase: 'preview', error: (e as Error).message });
    }
  }

  const shown = view.filter((v) =>
    filter === 'all' ? true : filter === 'picked' ? v.on : filter === 'hold' ? v.s.kind === 'hold' || v.s.kind === 'wait' : v.s.kind === filter,
  );

  return (
    <>
      <div className="topbar">
        <div className="wrap tb">
          <div className="tb-l">
            <span className="pico" aria-hidden="true">▤</span>
            <b>Bid desk</b>
            <span className="live">Live{data ? ' · ' + new Date(data.readAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</span>
          </div>
          <div className="tb-r">
            <select aria-label="Currency" defaultValue="USD"><option value="USD">$ USD</option></select>
            <button type="button" className="ico" aria-label="Dark mode" aria-pressed={!!dark} onClick={() => setDark(!dark)}>{dark ? '☀' : '☾'}</button>
            <button type="button" className="ask" onClick={() => { load(); loadPlan(true); }} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh data'}</button>
            <form action="/api/logout" method="post"><button type="submit" className="ghost">Log out</button></form>
            <span className="upd">{data ? 'Updated ' + ago(data.readAt) : ''}</span>
          </div>
        </div>
      </div>
      <div className="wrap phead">
        <div>
          <h1>Top Seller Plans</h1>
          <div className="psub">ASIN {sel} · {info[sel]?.name || ''}</div>
        </div>
        <div className="pills" role="group" aria-label="Product">
          {Object.entries(PRODUCT_LIST).map(([a, n]) => (
            <button key={a} type="button" aria-pressed={sel === a} onClick={() => setSel(a)}>{info[a]?.name || n}</button>
          ))}
        </div>
      </div>
      <nav>
        <Tabs tab={tab} setTab={setTab} />
      </nav>
      <main className="wrap">
        {msg && <div className="banner" role={msg.bad ? 'alert' : 'status'}>{msg.text}{msg.bad && <><br /><button type="button" onClick={load}>Try again</button></>}</div>}

        {tab === 'dash' && (
          <Dashboard plan={plan} settings={settings} info={info} msg={planMsg} onOpen={(t) => setTab(t)}
            picks={view.filter((v) => v.s.kind === 'raise' || v.s.kind === 'lower').sort((a, b) => b.r.spend - a.r.spend).map((v) => ({ id: v.r.id, text: v.r.text, campaign: v.r.campaign, kind: v.s.kind, from: v.r.bid, to: v.s.bid ?? null, spend: v.r.spend, why: v.s.why }))} />
        )}

        {tab === 'money' && <Money settings={settings} info={info} queue={queue} setChange={setChange} onBuild={(p) => { setPrefill(p); setTab('new'); }} />}

        {tab === 'manager' && <Manager settings={settings} info={info} queue={queue} setChange={setChange} />}

        {tab === 'new' && <NewCampaign settings={settings} info={info} prefill={prefill} onDone={() => { setPrefill(null); setTab('manager'); }} />}

        {tab === 'ads' && (
          <section>
            <AdsTab plan={plan} asin={sel} margin={marginOf(sel, settings, info)} msg={planMsg} onRetry={() => loadPlan(true)} />
          </section>
        )}

        {tab === 'changes' && data && (
          <section>
            <div className="pcard">
              <h3>Last {data.range.days} days — keywords and targets</h3>
              <div className="tiles four">
                <div className="tile"><div className="tl">Ad spend</div><div className="tv">{money0(kpis.sp)}</div></div>
                <div className="tile"><div className="tl">PPC sales</div><div className="tv">{money0(kpis.sa)}</div></div>
                <div className="tile"><div className="tl">ACOS</div><div className="tv">{pct(kpis.acos)}</div></div>
                <div className="tile"><div className="tl">Profit after ads</div><div className={'tv' + (kpis.profit != null && kpis.profit < 0 ? ' neg' : '')}>{kpis.profit == null ? 'Set margins' : money0(kpis.profit)}</div></div>
              </div>
            </div>
            <div className="chips" role="group" aria-label="Show">
              {([['picked', `Picked (${picked.length})`], ['raise', 'Raise'], ['lower', 'Lower'], ['hold', 'No change'], ['all', `All (${view.length})`]] as [Filter, string][]).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
            {!shown.length && <p className="note">{filter === 'picked' ? 'Nothing picked yet. Fill in margins and rules, or open All.' : 'Nothing here.'}</p>}
            {shown.map(({ r, s, bid, on }) => (
              <Card key={r.id} r={r} s={s} bid={bid} on={on}
                onBid={(b) => setEdits({ ...edits, [r.id]: { ...edits[r.id], bid: b, on: true } })}
                onToggle={(v) => setEdits({ ...edits, [r.id]: { ...edits[r.id], on: v } })} />
            ))}
            <details>
              <summary>How a suggested bid is worked out</summary>
              <p className="note">Your break-even ACOS is your margin before ad spend. Your target ACOS is what you set on the Margins tab, or break-even if you leave it blank. For each keyword, sales per click × target ACOS gives the most you can pay per click and still hit the target. The suggestion moves the bid toward that number, never more than your biggest raise or cut in one step. Keywords with clicks but no orders come down by your biggest cut. Nothing changes until you review and apply.</p>
              <p className="note">Amazon can still add sales to the last 2 to 3 days, so recent results may look worse than they end up.</p>
            </details>
          </section>
        )}

        {tab === 'products' && data && (
          <section>
            <p className="note" style={{ marginTop: 14 }}>Type what one unit costs you. Price and Amazon fees fill in by themselves, and Bid desk works out your profit and margin before ads. That margin is your break-even ACOS.<span className="saved">{saved}</span></p>
            {Object.keys(info).filter((a) => data.products[a] || (info[a].auto?.units ?? 0) >= 10 || settings.products[a]).map((asin) => {
              const p = data.products[asin] || { asin, spend: 0, sales: 0, units: 0, orders: 0, clicks: 0 } as ProductStat;
              const st = settings.products[asin] || {};
              const h = info[asin];
              const m = marginOf(asin, settings, info);
              const C = costsOf(st, h.auto);
              const set = (k: 'margin' | 'target' | 'cogs' | 'fees' | 'price' | 'targetTacos', v: string) => persist((cur) => ({ ...cur, products: { ...cur.products, [asin]: { ...(cur.products[asin] || {}), [k]: numOrNull(v) } } }));
              const F = (k: 'margin' | 'target' | 'cogs' | 'fees' | 'price' | 'targetTacos', label: string, help: string, step = '0.01', ph = '') => (
                <label className="f" key={k}>{label}<span>{help}</span>
                  <input type="number" inputMode="decimal" step={step} placeholder={ph} defaultValue={(st as any)[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
                </label>
              );
              return (
                <div className="pcard prod" key={asin}>
                  <h3>{h.name}</h3>
                  <div className="camp">{asin}{p.sku ? ` · ${p.sku}` : ''}</div>
                  <div className="tiles four" style={{ marginTop: 12 }}>
                    <div className="tile"><div className="tl">Profit per unit before ads</div><div className={'tv' + (C.profit != null && C.profit < 0 ? ' neg' : C.profit != null ? ' pos' : '')}>{money(C.profit)}</div></div>
                    <div className="tile"><div className="tl">Margin before ads</div><div className={'tv' + (m != null && m < 0 ? ' neg' : '')}>{pct(m)}</div></div>
                    <div className="tile"><div className="tl">Break-even ACOS</div><div className="tv">{m != null && m <= 0 ? 'none' : pct(m)}</div></div>
                    <div className="tile"><div className="tl">Price</div><div className="tv">{money(C.price)}</div><div className="ts">{C.priceAuto ? 'average sale, automatic' : 'you typed it'}</div></div>
                  </div>
                  <div className="fields three">
                    {F('cogs', 'Cost of goods, $ per unit', st.cogs == null && C.cogsAuto ? `Using Sellerboard's ${money(C.cogs)} until you type yours` : 'What one unit costs you landed', '0.01', C.cogsAuto && st.cogs == null ? String(C.cogs) : '')}
                    {F('target', 'Target ACOS, %', 'Blank uses your Rules tab', '0.1')}
                    {F('targetTacos', 'Target TACOS, %', 'Blank uses your Rules tab', '0.1')}
                  </div>
                  {C.fees != null && (
                    <table className="feet">
                      <tbody>
                        <tr><td>Price</td><td className="n">{money(C.price)}</td></tr>
                        <tr><td>Cost of goods{C.cogsAuto ? ' (Sellerboard)' : ''}</td><td className="n">−{money(C.cogs)}</td></tr>
                        {C.parts ? <>
                          <tr><td>FBA fee</td><td className="n">−{money(C.parts.fba)}</td></tr>
                          <tr><td>Referral fee ({h.auto?.referralPct.toFixed(1)}%)</td><td className="n">−{money(C.parts.referral)}</td></tr>
                          {C.parts.storage > 0 && <tr><td>Storage</td><td className="n">−{money(C.parts.storage)}</td></tr>}
                          {Math.abs(C.parts.other) >= 0.01 && <tr><td>Other fees</td><td className="n">{C.parts.other > 0 ? '−' : '+'}{money(Math.abs(C.parts.other))}</td></tr>}
                        </> : <tr><td>Amazon fees (you typed)</td><td className="n">−{money(C.fees)}</td></tr>}
                        <tr className="tot"><td>Profit before ads</td><td className={'n ' + (C.profit != null && C.profit < 0 ? 'neg' : 'pos')}>{money(C.profit)}</td></tr>
                      </tbody>
                    </table>
                  )}
                  {h.auto && <div className="hint">Price and fees from {h.auto.from}, per unit over {h.auto.units} units sold.{h.auto.units < 10 ? ' Few sales, so storage is left out.' : ''}</div>}
                  {!h.auto && C.fees == null && <div className="hint">No automatic fees for this product yet. Type them below.</div>}
                  <details className="over">
                    <summary>Change price or fees by hand</summary>
                    <div className="fields three">
                      {F('price', 'Price, $', 'Blank uses the automatic price', '0.01', C.priceAuto ? String(C.price) : '')}
                      {F('fees', 'All Amazon fees, $ per unit', 'Blank uses the automatic fees', '0.01', C.feesAuto ? String(C.fees) : '')}
                      {F('margin', 'Or a margin, %', C.margin != null ? 'Not used while costs are known' : 'Used when costs are blank', '0.1')}
                    </div>
                  </details>
                </div>
              );
            })}
            {!data.store && <p className="note">Settings are saved on this phone only. Storage isn't connected, so they won't show on other devices.</p>}
          </section>
        )}

        {tab === 'rules' && (
          <section>
            <div className="pcard">
              <h3>Your goals</h3>
              <p className="note">Change these any time. Suggestions and the red and green colors follow them. Leave one blank to skip it.<span className="saved">{saved}</span></p>
              <div className="fields">
                {GOALS.map(([k, l, help, step]) => (
                  <label className="f" key={k}>{l}<span>{help}</span>
                    <input type="number" inputMode="decimal" step={step} defaultValue={settings.rules[k] ?? ''} key={k + String(settings.rules[k] ?? '')}
                      onChange={(e) => { const v = numOrNull(e.target.value); persist((cur) => ({ ...cur, rules: { ...cur.rules, [k]: v } })); }} />
                  </label>
                ))}
              </div>
            </div>
            <h3 className="sec">How bids move</h3>
            <p className="note">Nothing is suggested until the first four are filled in.</p>
            <div className="card"><div className="fields">
              {RULES.map(([k, l, help, step]) => (
                <label className="f" key={k}>{l}<span>{help}</span>
                  <input type="number" inputMode="decimal" step={step} defaultValue={settings.rules[k] ?? ''} key={k + String(settings.rules[k] ?? '')}
                    onChange={(e) => { const v = numOrNull(e.target.value); persist((cur) => ({ ...cur, rules: { ...cur.rules, [k]: v } })); }} />
                </label>
              ))}
            </div></div>
            <p className="note">Changing the days reloads results the next time you tap Refresh.</p>
          </section>
        )}

        {tab === 'history' && <History />}
      </main>

      {all.length > 0 && (
        <div className="bar"><div className="wrap">
          <div>{all.length} change{all.length === 1 ? '' : 's'} waiting · nothing is live yet</div>
          <div className="bar-acts">
            {Object.keys(queue).length > 0 && <button type="button" className="ghost" onClick={() => setQueue({})}>Clear</button>}
            <button type="button" onClick={review}>Review changes</button>
          </div>
        </div></div>
      )}

      {sheet && (
        <div className="sheet" onClick={(e) => { if (e.target === e.currentTarget && sheet.phase !== 'applying') setSheet(null); }}>
          <div className="box" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">
            {sheet.phase === 'done' ? (
              <>
                <h2 id="sheetTitle">{sheet.result.failed ? `${sheet.result.changes.length - sheet.result.failed} applied, ${sheet.result.failed} failed` : 'Changes applied'}</h2>
                <table className="prev"><thead><tr><th>Change</th><th className="n">New</th><th>Result</th></tr></thead><tbody>
                  {sheet.result.changes.map((c: any) => <tr key={c.key || c.id}><td>{c.text || c.id}</td><td className="n">{c.to}</td><td>{c.result}</td></tr>)}
                </tbody></table>
                <div className="acts"><button className="pri" type="button" onClick={() => { setSheet(null); setQueue({}); load(); }}>Done</button></div>
              </>
            ) : (
              <>
                <h2 id="sheetTitle">Review {all.length} change{all.length === 1 ? '' : 's'}</h2>
                <p className="note">Nothing has changed yet. Now shows what Amazon has at this moment.</p>
                {!sheet.token && !sheet.error && <p className="note">Checking with Amazon…</p>}
                {sheet.error && <div className="err" role="alert">{sheet.error}</div>}
                <table className="prev"><thead><tr><th>Change</th><th className="n">Now</th><th className="n">New</th></tr></thead><tbody>
                  {all.map((x) => {
                    const p = sheet.preview?.[qkey(x.c)];
                    const cur = p?.current == null ? x.from : typeof p.current === 'number' ? (x.c.kind === 'placement' ? p.current + '%' : money(p.current)) : String(p.current).toLowerCase();
                    return (
                      <tr key={qkey(x.c)}>
                        <td>{x.text}<div className="camp">{x.what}{p?.message ? ' · ' + p.message : ''}</div></td>
                        <td className="n">{cur}</td>
                        <td className="n"><b>{x.to}</b></td>
                      </tr>
                    );
                  })}
                </tbody></table>
                <div className="acts">
                  <button type="button" onClick={() => setSheet(null)} disabled={sheet.phase === 'applying'}>Cancel</button>
                  <button className="pri" type="button" onClick={apply} disabled={!sheet.token || sheet.phase === 'applying'}>
                    {sheet.phase === 'applying' ? 'Applying…' : `Apply ${all.length} change${all.length === 1 ? '' : 's'}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Card({ r, s, bid, on, onBid, onToggle }: { r: Row; s: Suggestion; bid: number | null; on: boolean; onBid: (b: number | null) => void; onToggle: (v: boolean) => void }) {
  const tgt = s.pr ? s.pr.target : null;
  const profit = s.pr ? (r.sales * s.pr.margin) / 100 - r.spend : null;
  const label = r.type === 'target' ? 'target' : (r.match || '').toLowerCase();
  return (
    <div className={'card' + (on ? ' on' : '')}>
      <div className="kw">{r.text}<span className="tag">{label}</span></div>
      <div className="camp">{r.campaign}</div>
      <div className="stats">
        <div><b>{r.clicks}</b>clicks</div>
        <div><b>{r.orders}</b>orders</div>
        <div><b className={tgt != null && r.acos != null ? (r.acos > tgt ? 'neg' : 'pos') : ''}>{r.acos == null ? 'no sales' : pct(r.acos)}</b>ACOS{tgt != null ? ` vs ${pct(tgt)}` : ''}</div>
        <div><b className={profit != null && profit < 0 ? 'neg' : ''}>{money0(profit)}</b>profit</div>
      </div>
      <div className="why">{s.why}</div>
      {s.kind !== 'off' && (
        <div className="bidrow">
          <span className="cur">{money(r.bid)}</span>
          <span className="arrow">→</span>
          <input type="number" inputMode="decimal" step="0.01" min="0.02" max="100" aria-label={`New bid for ${r.text}`}
            value={bid ?? ''} onChange={(e) => onBid(numOrNull(e.target.value))} />
          <label className="tog"><input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />Change</label>
        </div>
      )}
    </div>
  );
}

function History() {
  const [h, setH] = useState<any[] | null | undefined>(undefined);
  const [err, setErr] = useState('');
  useEffect(() => { api('/api/history').then((j) => setH(j.history)).catch((e) => setErr(e.message)); }, []);
  if (err) return <p className="err">{err}</p>;
  if (h === undefined) return <p className="note" style={{ marginTop: 14 }}>Loading…</p>;
  if (h === null) return <p className="note" style={{ marginTop: 14 }}>History needs Supabase or Upstash Redis connected in Vercel.</p>;
  if (!h.length) return <p className="note" style={{ marginTop: 14 }}>No changes applied yet.</p>;
  return (
    <section style={{ marginTop: 10 }}>
      <p className="note">Each change you applied. Tap See results to compare the days before and after it, per day on average.</p>
      {h.map((e, i) => <HistEntry e={e} key={i} />)}
    </section>
  );
}

const show = (v: unknown) => (typeof v === 'number' ? money(v) : v == null ? '-' : /^\d+(\.\d+)?$/.test(String(v)) ? money(Number(v)) : String(v).toLowerCase());
const iso = (d: Date) => d.toISOString().slice(0, 10);

function HistEntry({ e }: { e: any }) {
  const [res, setRes] = useState<null | { busy?: boolean; err?: string; before?: any; after?: any; days?: [number, number] }>(null);
  const at = new Date(e.at);
  const y = new Date(); y.setUTCDate(y.getUTCDate() - 1);
  const daysAfter = Math.floor((y.getTime() - at.getTime()) / 864e5);
  async function load() {
    setRes({ busy: true });
    try {
      const b0 = new Date(at); b0.setUTCDate(b0.getUTCDate() - 7);
      const b1 = new Date(at); b1.setUTCDate(b1.getUTCDate() - 1);
      const a0 = new Date(at); a0.setUTCDate(a0.getUTCDate() + 1);
      const a1 = new Date(Math.min(y.getTime(), a0.getTime() + 6 * 864e5));
      const [before, after] = await Promise.all([api(`/api/manager?start=${iso(b0)}&end=${iso(b1)}`), api(`/api/manager?start=${iso(a0)}&end=${iso(a1)}`)]);
      setRes({ before, after, days: [7, Math.round((a1.getTime() - a0.getTime()) / 864e5) + 1] });
    } catch (x) { setRes({ err: (x as Error).message }); }
  }
  const find = (d: any, c: any) => {
    if (!d) return null;
    const [kind, id] = String(c.key || `${c.kind}:${c.id}`).split(':');
    if (kind === 'bid' || (kind === 'state' && c.type !== 'campaign')) return d.targets.find((t: any) => t.id === id);
    if (kind === 'keyword') return d.targets.find((t: any) => t.adGroupId === id && t.text.toLowerCase() === String(c.text).split(': ').pop()?.toLowerCase());
    if (kind === 'new') return d.campaigns.find((x: any) => x.id === id);
    return d.campaigns.find((x: any) => x.id === id || x.id === c.id);
  };
  const line = (m: any, n: number) => (m ? `${money(m.spend / n)} spend · ${money(m.sales / n)} sales · ${(m.orders / n).toFixed(1)} orders · ${m.acos == null ? 'no sales' : m.acos.toFixed(0) + '% ACOS'}` : 'no data');
  return (
    <div className="card">
      <div className="kw">{at.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}<span className="tag">{e.ok} applied{e.failed ? `, ${e.failed} failed` : ''}</span></div>
      {e.changes.map((c: any, j: number) => {
        const b = find(res?.before, c), a = find(res?.after, c);
        const better = b && a && b.sales && a.sales ? (a.sales / res!.days![1] - a.spend / res!.days![1]) - (b.sales / 7 - b.spend / 7) : null;
        return (
          <div className="hrow" key={c.key || c.id + j}>
            <div className="camp">{c.text || c.id}: {show(c.from)} → {show(c.to)} ({String(c.result).toLowerCase()})</div>
            {res?.before && (
              <div className="ba">
                <div><b>Before</b> {line(b, 7)}</div>
                <div><b>After</b> {line(a, res.days![1])}</div>
                {better != null && <div className={better >= 0 ? 'pos' : 'neg'}>{better >= 0 ? 'Sales minus spend up' : 'Sales minus spend down'} {money(Math.abs(better))} a day</div>}
              </div>
            )}
          </div>
        );
      })}
      {daysAfter < 1 ? <p className="note">Results show from the day after the change.</p> : !res?.before && (
        <button type="button" className="sm" disabled={res?.busy} onClick={load}>{res?.busy ? 'Loading…' : 'See results'}</button>
      )}
      {res?.err && <p className="err">{res.err}</p>}
      {res?.before && daysAfter < 3 && <p className="note">Only {daysAfter} day{daysAfter === 1 ? '' : 's'} since, and Amazon adds late sales for 2 to 3 days, so this will change.</p>}
    </div>
  );
}
