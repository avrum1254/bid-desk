'use client';
import { useEffect, useMemo, useState } from 'react';
import type { Manager as Data } from '@/lib/manager';
import { findMoney, kwGroups, type SmartBid } from '@/lib/money';
import SheetTable, { type Col } from './SheetTable';
import type { ProductInfo, Settings } from '@/lib/logic';
import { int, pc, qkey, rangeOf, usd, type QChange, type QItem } from './fmt';

export type Prefill = { asin: string; targeting: 'AUTO' | 'MANUAL'; mode: 'keywords' | 'products'; keywords: { text: string; bid: number }[]; targets: { asin: string; bid: number }[]; name: string };

async function get(path: string) {
  const r = await fetch(path);
  if (r.status === 401) { window.location.href = '/login'; throw new Error('Please sign in again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Request failed (${r.status}).`);
  return j;
}

export default function Money({ settings, info, queue, setChange, onBuild }: {
  settings: Settings; info: Record<string, ProductInfo>; queue: Record<string, QItem>;
  setChange: (key: string, item: QItem | null) => void; onBuild: (p: Prefill) => void;
}) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [dest, setDest] = useState<Record<string, string>>({});
  const [bids, setBids] = useState<Record<string, number>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});

  async function load(fresh = false) {
    const r = rangeOf(days);
    setBusy(true); setErr('');
    try { setData(await get(`/api/manager?start=${r.start}&end=${r.end}${fresh ? '&fresh=1' : ''}`)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const F = useMemo(() => (data ? findMoney(data, settings, info) : null), [data, settings, info]);
  const groups = useMemo(() => (data ? kwGroups(data) : []), [data]);
  const name = (a: string) => info[a]?.name || a || 'unknown product';

  const has = (c: QChange) => !!queue[qkey(c)];
  const toggle = (c: QChange, text: string, what: string, from: string, to: string) => setChange(qkey(c), has(c) ? null : { c, text, what, from, to });
  const add = (c: QChange, text: string, what: string, from: string, to: string) => { if (!has(c)) setChange(qkey(c), { c, text, what, from, to }); };
  const more = (k: string, n: number) => (showAll[k] ? n : Math.min(n, 8));
  const More = ({ k, n }: { k: string; n: number }) => (n > 8 ? <button type="button" className="ghost sm" onClick={() => setShowAll({ ...showAll, [k]: !showAll[k] })}>{showAll[k] ? 'Show fewer' : `Show all ${n}`}</button> : null);

  if (err) return <div className="banner" role="alert">{err}<br /><button type="button" onClick={() => load()}>Try again</button></div>;
  if (!data || !F) return <p className="note" style={{ marginTop: 14 }}>{busy ? 'Looking through your search terms, keywords and budgets…' : ''}</p>;

  const noGoals = data.products.every((p) => F.econ(p.asin).target == null);
  const harvestNew = F.harvest.filter((h) => !h.already);
  const kwOf = (h: (typeof F.harvest)[number]) => {
    const g = groups.find((x) => x.id === (dest[h.term.term] ?? h.dest?.id));
    const bid = bids['h:' + h.term.term] ?? h.bid;
    return g ? ({ kind: 'keyword', type: 'adgroup', id: g.id, campaignId: g.campaignId, text: h.term.term.toLowerCase().trim(), match: 'EXACT', bid } as QChange) : null;
  };
  const negOf = (campaignId: string, text: string): QChange => ({ kind: 'negative', type: 'campaign', id: campaignId, text: text.toLowerCase().trim(), match: 'NEGATIVE_EXACT' });

  return (
    <section className="money">
      <div className="mhead">
        <div>
          <h2>Money finder</h2>
          <p className="note">What to add, block and fix, from the last {days} days. Tap to add a change. Nothing goes live until you review and apply.</p>
        </div>
        <div className="seg" role="group" aria-label="Days">
          {[30, 60, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>

      {F.losses.map((l) => (
        <div className="alarm" role="alert" key={l.asin}>
          <b>{name(l.asin)} loses money on every sale before ads.</b> Margin is {pc(l.margin)}{l.perUnit != null ? `, about ${usd(l.perUnit)} per unit` : ''}. Every ad sale adds to that loss. Check its price, cost of goods and fees on the Costs &amp; margins tab before spending more on its ads.
        </div>
      ))}
      {noGoals && <div className="banner">Fill in your costs on Costs &amp; margins and your goals on Rules, so Bid desk knows what a profitable sale is.</div>}

      <div className="tiles four">
        <div className="tile"><div className="tl">Wasted on keywords</div><div className="tv neg">{usd(F.wasteTotal, 0)}</div><div className="ts">{F.waste.length} with no orders</div></div>
        <div className="tile"><div className="tl">Wasted on search terms</div><div className="tv neg">{usd(F.negTotal, 0)}</div><div className="ts">{F.negs.length} to block</div></div>
        <div className="tile"><div className="tl">Search terms that sell</div><div className="tv pos">{harvestNew.length}</div><div className="ts">{usd(harvestNew.reduce((a, h) => a + h.term.sales, 0), 0)} in sales</div></div>
        <div className="tile"><div className="tl">Budget calls</div><div className="tv">{F.budgets.length}</div><div className="ts">{F.budgets.filter((b) => b.kind === 'raise').length} out of budget</div></div>
      </div>

      {/* 1. Harvest */}
      <div className="pcard">
        <h3>Search terms that sell under your target</h3>
        <p className="note">Add each as an exact keyword so you control its bid. The bid is its sales per click times your target ACOS.</p>
        {!harvestNew.length && <p className="note">None right now.</p>}
        {harvestNew.slice(0, more('h', harvestNew.length)).map((h) => {
          const c = kwOf(h);
          const opts = groups.filter((g) => !h.asin || g.asins.includes(h.asin));
          return (
            <div className={'find' + (c && has(c) ? ' on' : '')} key={h.term.term}>
              <div className="fx">
                <div className="kw">{h.term.term}</div>
                <div className="camp">{h.term.orders} orders · {usd(h.term.sales)} sales · {pc(h.term.acos)} ACOS · from {h.term.campaignName}</div>
                <div className="frow">
                  <label>Bid <input className="cell" type="number" inputMode="decimal" step="0.01" min="0.02" defaultValue={h.bid} onBlur={(e) => { const v = Math.round(Number(e.target.value) * 100) / 100; if (v >= 0.02) { setBids({ ...bids, ['h:' + h.term.term]: v }); if (c && has(c)) setChange(qkey(c), null); } }} /></label>
                  <label>Into <select value={dest[h.term.term] ?? h.dest?.id ?? ''} onChange={(e) => { if (c && has(c)) setChange(qkey(c), null); setDest({ ...dest, [h.term.term]: e.target.value }); }}>
                    {!opts.length && <option value="">No manual ad group yet</option>}
                    {opts.map((g) => <option key={g.id} value={g.id}>{g.campaignName} · {g.name}</option>)}
                  </select></label>
                </div>
              </div>
              <div className="fa">
                {c ? <button type="button" className={has(c) ? 'pri' : ''} onClick={() => toggle(c, h.term.term, 'New exact keyword', 'new', usd((c as any).bid))}>{has(c) ? 'Added' : 'Add'}</button> : <span className="note">Build a campaign below</span>}
                {h.term.campaignId && c && h.term.campaignId !== (c as any).campaignId && (
                  <button type="button" className={'ghost sm' + (has(negOf(h.term.campaignId, h.term.term)) ? ' q' : '')} onClick={() => toggle(negOf(h.term.campaignId, h.term.term), h.term.term, `Block in ${h.term.campaignName}`, 'new', 'negative exact')}>
                    {has(negOf(h.term.campaignId, h.term.term)) ? 'Blocked in source' : 'Also block in source'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        <div className="acts">
          <More k="h" n={harvestNew.length} />
          {harvestNew.some((h) => kwOf(h)) && <button type="button" onClick={() => harvestNew.forEach((h) => { const c = kwOf(h); if (c) add(c, h.term.term, 'New exact keyword', 'new', usd((c as any).bid)); })}>Add all</button>}
          {[...new Set(harvestNew.map((h) => h.asin))].filter(Boolean).map((a) => (
            <button key={a} type="button" onClick={() => onBuild({ asin: a, targeting: 'MANUAL', mode: 'keywords', name: `BD-${a}-SP-Exact-Winners`, targets: [], keywords: harvestNew.filter((h) => h.asin === a).map((h) => ({ text: h.term.term, bid: bids['h:' + h.term.term] ?? h.bid })) })}>
              New exact campaign for {name(a)}
            </button>
          ))}
        </div>
      </div>

      {F.asinTerms.length > 0 && (
        <div className="pcard">
          <h3>Product pages that sell</h3>
          <p className="note">Shoppers bought after seeing your ad on these product pages. Target them directly in a product targeting campaign.</p>
          {F.asinTerms.slice(0, more('a', F.asinTerms.length)).map((h) => (
            <div className="find" key={h.term.term}><div className="fx"><div className="kw">{h.term.term.toUpperCase()}</div><div className="camp">{h.term.orders} orders · {usd(h.term.sales)} · {pc(h.term.acos)} ACOS · bid {usd(h.bid)}</div></div></div>
          ))}
          <div className="acts">
            <More k="a" n={F.asinTerms.length} />
            {[...new Set(F.asinTerms.map((h) => h.asin))].filter(Boolean).map((a) => (
              <button key={a} type="button" onClick={() => onBuild({ asin: a, targeting: 'MANUAL', mode: 'products', name: `BD-${a}-SP-PAT-Winners`, keywords: [], targets: F.asinTerms.filter((h) => h.asin === a).map((h) => ({ asin: h.term.term.toUpperCase(), bid: h.bid })) })}>
                New product targeting campaign for {name(a)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2. Negatives */}
      <div className="pcard">
        <h3>Search terms to block</h3>
        <p className="note">These spent more than one sale earns, or got many clicks, with no orders. Blocking adds a negative exact keyword to that campaign.</p>
        {!F.negs.length && <p className="note">None right now.</p>}
        {F.negs.slice(0, more('n', F.negs.length)).map((n) => {
          const c = negOf(n.term.campaignId, n.term.term);
          return (
            <div className={'find' + (has(c) ? ' on' : '')} key={n.term.campaignId + n.term.term}>
              <div className="fx"><div className="kw">{n.term.term}</div><div className="camp">{n.why} {int(n.term.clicks)} clicks · {n.term.campaignName}</div></div>
              <div className="fa"><button type="button" className={has(c) ? 'pri' : ''} onClick={() => toggle(c, n.term.term, `Block in ${n.term.campaignName}`, 'new', 'negative exact')}>{has(c) ? 'Blocked' : 'Block'}</button></div>
            </div>
          );
        })}
        <div className="acts">
          <More k="n" n={F.negs.length} />
          {F.negs.length > 1 && <button type="button" onClick={() => F.negs.forEach((n) => add(negOf(n.term.campaignId, n.term.term), n.term.term, `Block in ${n.term.campaignName}`, 'new', 'negative exact'))}>Block all {F.negs.length}</button>}
        </div>
      </div>

      {/* 3. Waste */}
      <div className="pcard">
        <h3>Keywords and targets with spend and no orders</h3>
        <p className="note">Pause them, or cut the bid by half to keep some traffic while you watch.</p>
        {!F.waste.length && <p className="note">None right now.</p>}
        {F.waste.slice(0, more('w', F.waste.length)).map(({ t, why }) => {
          const pause: QChange = { kind: 'state', type: t.type, id: t.id, state: 'PAUSED' };
          const half = t.bid != null ? Math.max(0.02, Math.round(t.bid * 50) / 100) : null;
          const cut: QChange | null = half != null ? { kind: 'bid', type: t.type, id: t.id, bid: half } : null;
          return (
            <div className={'find' + (has(pause) || (cut && has(cut)) ? ' on' : '')} key={t.id}>
              <div className="fx"><div className="kw">{t.text}<span className="tag">{t.type === 'target' ? 'target' : t.match.toLowerCase()}</span></div><div className="camp">{why} {int(t.clicks)} clicks · bid {usd(t.bid)} · {t.campaignName}</div></div>
              <div className="fa">
                <button type="button" className={has(pause) ? 'pri' : ''} onClick={() => { if (cut) setChange(qkey(cut), null); toggle(pause, t.text, 'Status', 'enabled', 'paused'); }}>{has(pause) ? 'Pausing' : 'Pause'}</button>
                {cut && <button type="button" className={'ghost sm' + (has(cut) ? ' q' : '')} onClick={() => { setChange(qkey(pause), null); toggle(cut, t.text, 'Bid', usd(t.bid), usd(half)); }}>{has(cut) ? `Bid ${usd(half)}` : 'Cut bid in half'}</button>}
              </div>
            </div>
          );
        })}
        <More k="w" n={F.waste.length} />
      </div>

      {/* 4. Budgets */}
      <div className="pcard">
        <h3>Budgets</h3>
        <p className="note">Profitable campaigns that run out of budget early lose sales you'd make money on. Losing ones get a lower cap while you fix bids.</p>
        {!F.budgets.length && <p className="note">Every budget looks right for now.</p>}
        {F.budgets.map((b) => {
          const c: QChange = { kind: 'budget', type: 'campaign', id: b.c.id, budget: b.to };
          return (
            <div className={'find' + (has(c) ? ' on' : '')} key={b.c.id}>
              <div className="fx"><div className="kw">{b.c.name}<span className={'tag ' + (b.kind === 'raise' ? 'up' : 'down')}>{b.kind === 'raise' ? 'raise' : 'lower'}</span></div><div className="camp">{b.why}</div></div>
              <div className="fa"><button type="button" className={has(c) ? 'pri' : ''} onClick={() => toggle(c, b.c.name, 'Daily budget', usd(b.c.budget), usd(b.to))}>{usd(b.c.budget, 0)} → {usd(b.to, 0)}</button></div>
            </div>
          );
        })}
      </div>

      {/* 5. Smart bids */}
      <div className="pcard">
        <h3>Break-even and target bids</h3>
        <p className="note">Break-even is the most a click can cost before you lose money: sales per click times your margin. Target bid aims for your target ACOS. Keywords with few clicks use the product's average.</p>
        {!F.bids.length && <p className="note">Fill in costs and goals to see these.</p>}
        {F.bids.length > 0 && (() => {
          const cOf = (b: SmartBid): QChange => ({ kind: 'bid', type: b.t.type, id: b.t.id, bid: b.target });
          const differs = (b: SmartBid) => b.t.bid != null && Math.abs(b.t.bid - b.target) >= 0.02;
          const cols: Col<SmartBid>[] = [
            { k: 'text', l: 'Keyword or target', left: true, v: (b) => b.t.text, f: (b) => <div className="kwc">{b.t.text}<small>{b.t.campaignName}</small></div> },
            { k: 'bid', l: 'Now', v: (b) => b.t.bid, cls: (b) => (b.t.bid != null && b.t.bid > b.breakeven ? 'neg' : ''), f: (b) => usd(b.t.bid) },
            { k: 'breakeven', l: 'Break-even', v: (b) => b.breakeven, f: (b) => usd(b.breakeven) },
            { k: 'target', l: 'Target', v: (b) => b.target, f: (b) => <b>{usd(b.target)}</b> },
            { k: 'spc', l: 'Sales / click', v: (b) => b.spc, f: (b) => <>{usd(b.spc)}{b.own ? '' : '*'}</> },
            { k: 'spend', l: 'Spend', v: (b) => b.t.spend, f: (b) => usd(b.t.spend) },
            { k: 'act', l: '', fixed: true, v: () => null, f: (b) => (differs(b) ? <button type="button" className={'sm' + (has(cOf(b)) ? ' pri' : '')} onClick={() => toggle(cOf(b), b.t.text, 'Bid', usd(b.t.bid), usd(b.target))}>{has(cOf(b)) ? 'Set' : 'Use target'}</button> : null) },
          ];
          return <SheetTable<SmartBid> id="money:bids" cols={cols} rows={F.bids} rowKey={(b) => b.t.id} defaultSort={{ k: 'spend', asc: false }} page={50} select
            bulk={(sel, clear) => { const d = sel.filter(differs); return <div className="bulkrow"><button type="button" className="sm" disabled={!d.length} onClick={() => { for (const b of d) add(cOf(b), b.t.text, 'Bid', usd(b.t.bid), usd(b.target)); clear(); }}>Use target bid for {d.length}</button></div>; }} />;
        })()}
        <p className="note">* Not enough clicks yet, so this uses the product's price times its conversion rate. Red means the bid is above break-even.</p>
      </div>

      <details>
        <summary>Bid schedules by time of day</summary>
        <p className="note">Amazon only lets a schedule raise bids, never lower them, and the ad data here has no hour-by-hour sales to show which hours pay. Bid desk leaves schedules off until hourly results are available, so it doesn't guess with your money.</p>
      </details>
    </section>
  );
}
