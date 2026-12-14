'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AdsTab from './AdsTab';
import type { Plan } from '@/lib/plan';
import { marginOf, suggest, type ProductInfo, type ProductStat, type Row, type Settings, type Suggestion } from '@/lib/logic';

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
type Tab = 'ads' | 'changes' | 'products' | 'rules' | 'history';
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
  const [data, setData] = useState<Data | null>(null);
  const [settings, setSettings] = useState<Settings>({ products: {}, rules: {} });
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>({ text: 'Loading your ad data…' });
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [tab, setTab] = useState<Tab>('ads');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planMsg, setPlanMsg] = useState('');
  const [sel, setSel] = useState('B075Y2LG8V');
  const [dark, setDark] = useState<boolean | null>(null);
  const [filter, setFilter] = useState<Filter>('picked');
  const [saved, setSaved] = useState('');
  const [sheet, setSheet] = useState<null | { phase: 'preview' | 'applying' | 'done'; preview?: Record<string, { current: number | null; status: string; message?: string }>; token?: string; error?: string; result?: any }>(null);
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

  function persist(next: Settings) {
    setSettings(next);
    setSaved('Saving…');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        const j = await api('/api/settings', { method: 'PUT', body: JSON.stringify(next) });
        setSettings(j.settings);
        setSaved('Saved');
      } catch (e) {
        setSaved((e as Error).message);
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
      const updates = picked.map((v) => ({ id: v.r.id, type: v.r.type, bid: v.bid }));
      const j = await api('/api/preview', { method: 'POST', body: JSON.stringify({ updates }) });
      setSheet({ phase: 'preview', preview: j.preview, token: j.token });
    } catch (e) {
      setSheet({ phase: 'preview', error: (e as Error).message });
    }
  }

  async function apply() {
    if (!sheet?.token) return;
    const updates = picked.map((v) => ({ id: v.r.id, type: v.r.type, bid: v.bid }));
    const meta = Object.fromEntries(picked.map((v) => [v.r.id, { text: v.r.text, from: v.r.bid }]));
    setSheet({ ...sheet, phase: 'applying' });
    try {
      const j = await api('/api/apply', { method: 'POST', body: JSON.stringify({ updates, token: sheet.token, meta }) });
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
        <div className="wrap tabs" role="tablist">
          {([['ads', 'Ads'], ['changes', 'Bid changes'], ['products', 'Margins'], ['rules', 'Rules'], ['history', 'History']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </nav>
      <main className="wrap">
        {msg && <div className="banner" role={msg.bad ? 'alert' : 'status'}>{msg.text}{msg.bad && <><br /><button type="button" onClick={load}>Try again</button></>}</div>}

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
            <p className="note" style={{ marginTop: 14 }}>Margin here means what you keep from a sale after product cost and Amazon fees, before ad spend. That number is your break-even ACOS.<span className="saved">{saved}</span></p>
            {Object.values(data.products).sort((a, b) => b.spend - a.spend).map((p) => {
              const st = settings.products[p.asin] || {};
              const h = info[p.asin];
              const m = marginOf(p.asin, settings, info);
              const usingDefault = !!h?.isDefault && st.margin == null;
              const avg = p.units ? p.sales / p.units : null;
              const set = (k: 'margin' | 'target', v: string) => persist({ ...settings, products: { ...settings.products, [p.asin]: { ...st, [k]: numOrNull(v) } } });
              return (
                <div className="card prod" key={p.asin}>
                  <h2>{h ? h.name : p.sku || p.asin}</h2>
                  <div className="camp">{p.asin}{p.sku ? ` · ${p.sku}` : ''}</div>
                  <div className="stats">
                    <div><b>{money0(p.spend)}</b>ad spend</div>
                    <div><b>{money0(p.sales)}</b>ad sales</div>
                    <div><b>{p.sales ? pct((p.spend / p.sales) * 100) : '–'}</b>ACOS</div>
                    <div><b>{money(avg)}</b>avg price</div>
                  </div>
                  <div className="fields">
                    <label className="f">Margin before ads, %<span>Required for suggestions</span>
                      <input type="number" inputMode="decimal" step="0.1" defaultValue={m ?? ''} key={'m' + p.asin + (usingDefault ? 'd' : '')} onChange={(e) => set('margin', e.target.value)} />
                    </label>
                    <label className="f">Target ACOS, %<span>Blank means break-even{m != null ? ` (${pct(m)})` : ''}</span>
                      <input type="number" inputMode="decimal" step="0.1" defaultValue={st.target ?? ''} onChange={(e) => set('target', e.target.value)} />
                    </label>
                  </div>
                  {m != null && <p className="note">Break-even ACOS <span className={'be' + (m < 0 ? ' neg' : '')}>{pct(m)}</span>{avg ? ` · ${money((avg * m) / 100)} to spend per sale at break-even` : ''}</p>}
                  {usingDefault && <div className="hint">{h!.source} Type your own number to replace it.</div>}
                  {h && !h.isDefault && st.margin == null && (
                    <div className="hint">{h.source}<br /><button type="button" onClick={() => set('margin', String(h.margin))}>Use {h.margin}%</button></div>
                  )}
                </div>
              );
            })}
            {!data.store && <p className="note">Margins and rules are saved on this phone only. Connect Supabase or Upstash Redis in Vercel to keep them everywhere and to keep a history.</p>}
          </section>
        )}

        {tab === 'rules' && (
          <section>
            <p className="note" style={{ marginTop: 14 }}>These are your rules. Nothing is suggested until the first four are filled in.<span className="saved">{saved}</span></p>
            <div className="card"><div className="fields">
              {RULES.map(([k, l, help, step]) => (
                <label className="f" key={k}>{l}<span>{help}</span>
                  <input type="number" inputMode="decimal" step={step} defaultValue={settings.rules[k] ?? ''} key={k + String(settings.rules[k] ?? '')}
                    onChange={(e) => persist({ ...settings, rules: { ...settings.rules, [k]: numOrNull(e.target.value) } })} />
                </label>
              ))}
            </div></div>
            <p className="note">Changing the days reloads results the next time you tap Refresh.</p>
          </section>
        )}

        {tab === 'history' && <History />}
      </main>

      {tab === 'changes' && picked.length > 0 && (
        <div className="bar"><div className="wrap">
          <div>{picked.length} change{picked.length === 1 ? '' : 's'} picked</div>
          <button type="button" onClick={review}>Review changes</button>
        </div></div>
      )}

      {sheet && (
        <div className="sheet" onClick={(e) => { if (e.target === e.currentTarget && sheet.phase !== 'applying') setSheet(null); }}>
          <div className="box" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">
            {sheet.phase === 'done' ? (
              <>
                <h2 id="sheetTitle">{sheet.result.failed ? `${sheet.result.changes.length - sheet.result.failed} applied, ${sheet.result.failed} failed` : 'Bids applied'}</h2>
                <table className="prev"><thead><tr><th>Keyword</th><th className="n">New</th><th>Result</th></tr></thead><tbody>
                  {sheet.result.changes.map((c: any) => <tr key={c.id}><td>{c.text || c.id}</td><td className="n">{money(c.to)}</td><td>{c.result}</td></tr>)}
                </tbody></table>
                <div className="acts"><button className="pri" type="button" onClick={() => { setSheet(null); load(); }}>Done</button></div>
              </>
            ) : (
              <>
                <h2 id="sheetTitle">Review {picked.length} change{picked.length === 1 ? '' : 's'}</h2>
                <p className="note">Nothing has changed yet. Amazon's current bids are shown as Now.</p>
                {!sheet.token && !sheet.error && <p className="note">Checking with Amazon…</p>}
                {sheet.error && <div className="err" role="alert">{sheet.error}</div>}
                <table className="prev"><thead><tr><th>Keyword</th><th className="n">Now</th><th className="n">New</th></tr></thead><tbody>
                  {picked.map((v) => {
                    const p = sheet.preview?.[v.r.id];
                    const moved = p?.current != null && v.r.bid != null && Math.abs(p.current - v.r.bid) >= 0.01;
                    return (
                      <tr key={v.r.id}>
                        <td>{v.r.text}<div className="camp">{v.r.campaign}{moved ? ' · bid changed since you loaded' : ''}{p?.message ? ' · ' + p.message : ''}</div></td>
                        <td className="n">{money(p?.current ?? v.r.bid)}</td>
                        <td className="n"><b>{money(v.bid)}</b></td>
                      </tr>
                    );
                  })}
                </tbody></table>
                <div className="acts">
                  <button type="button" onClick={() => setSheet(null)} disabled={sheet.phase === 'applying'}>Cancel</button>
                  <button className="pri" type="button" onClick={apply} disabled={!sheet.token || sheet.phase === 'applying'}>
                    {sheet.phase === 'applying' ? 'Applying…' : `Apply ${picked.length} bid${picked.length === 1 ? '' : 's'}`}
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
        <div><b className={tgt != null && r.acos != null && r.acos > tgt ? 'neg' : ''}>{r.acos == null ? 'no sales' : pct(r.acos)}</b>ACOS{tgt != null ? ` vs ${pct(tgt)}` : ''}</div>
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
  if (!h.length) return <p className="note" style={{ marginTop: 14 }}>No bid changes applied yet.</p>;
  return (
    <section style={{ marginTop: 10 }}>
      {h.map((e, i) => (
        <div className="card" key={i}>
          <div className="kw">{new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}<span className="tag">{e.ok} applied{e.failed ? `, ${e.failed} failed` : ''}</span></div>
          {e.changes.map((c: any) => <div className="camp" key={c.id}>{c.text || c.id}: {money(c.from)} → {money(c.to)} ({c.result})</div>)}
        </div>
      ))}
    </section>
  );
}
