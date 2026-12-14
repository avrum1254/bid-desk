'use client';
import { useMemo, useState } from 'react';
import type { Manager as Data, Target, Term } from '@/lib/manager';
import { econ, kwGroups } from '@/lib/money';
import type { ProductInfo, Settings } from '@/lib/logic';
import { int, pc, qkey, usd, type QChange, type QItem } from './fmt';
import SheetTable, { type Col } from './SheetTable';

const norm = (s: string) => s.toLowerCase().replace(/["'\s]/g, '');

// Every customer search term that a keyword or target matched, with add-as-exact and block.
export function termsFor(d: Data, t: Target): Term[] {
  return d.terms.filter((x) => x.adGroupId === t.adGroupId && (norm(x.keyword) === norm(t.text) || (!x.keyword && !t.text)));
}

export default function TermsSheet({ target, data, settings, info, queue, setChange, onClose }: {
  target: Target; data: Data; settings: Settings; info: Record<string, ProductInfo>;
  queue: Record<string, QItem>; setChange: (key: string, item: QItem | null) => void; onClose: () => void;
}) {
  const terms = useMemo(() => termsFor(data, target).sort((a, b) => b.spend - a.spend), [data, target]);
  const asin = target.asins.slice().sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const E = econ(asin, data, settings, info);
  const groups = kwGroups(data).filter((g) => !asin || g.asins.includes(asin));
  const exactGroups = groups.filter((g) => data.targets.some((t) => t.adGroupId === g.id && /exact/i.test(t.match)));
  const [dest, setDest] = useState<string>((exactGroups[0] || groups[0])?.id || '');
  const g = groups.find((x) => x.id === dest);
  const exactSet = new Set(data.targets.filter((t) => t.type === 'keyword' && /exact/i.test(t.match)).map((t) => t.text.toLowerCase().trim()));
  const cap = settings.rules?.targetCpc;
  const bidFor = (t: Term) => {
    const spc = t.clicks ? t.sales / t.clicks : 0;
    let b = spc && E.target != null ? (spc * E.target) / 100 : t.cpc ?? 0.5;
    if (cap != null && cap > 0) b = Math.min(b, cap);
    return Math.min(100, Math.max(0.1, Math.round(b * 100) / 100));
  };
  const has = (c: QChange) => !!queue[qkey(c)];
  const toggle = (c: QChange, text: string, what: string, to: string) => setChange(qkey(c), has(c) ? null : { c, text, what, from: 'new', to });
  const tot = terms.reduce((a, t) => ({ s: a.s + t.spend, sa: a.sa + t.sales, o: a.o + t.orders, c: a.c + t.clicks }), { s: 0, sa: 0, o: 0, c: 0 });
  const tgt = E.target;
  const kwOf = (t: Term): QChange | null => (g ? { kind: 'keyword', type: 'adgroup', id: g.id, campaignId: g.campaignId, text: t.term.toLowerCase().trim(), match: 'EXACT', bid: bidFor(t) } : null);
  const negOf = (t: Term): QChange => ({ kind: 'negative', type: 'campaign', id: target.campaignId, text: t.term.toLowerCase().trim(), match: 'NEGATIVE_EXACT' });
  const canNeg = (t: Term) => !(t.match.toUpperCase() === 'EXACT' && t.term.toLowerCase().trim() === target.text.toLowerCase());
  const good = (t: Term) => t.orders > 0 && tgt != null && t.acos != null && t.acos <= tgt;
  const bad = (t: Term) => t.orders === 0 && t.spend > 0;
  const cols: Col<Term>[] = [
    { k: 'term', l: 'Search term', left: true, v: (t) => t.term, f: (t) => <div className="kwc">{t.term}{exactSet.has(t.term.toLowerCase().trim()) && <small>already an exact keyword</small>}</div> },
    { k: 'clicks', l: 'Clicks', v: (t) => t.clicks, f: (t) => int(t.clicks) },
    { k: 'orders', l: 'Orders', v: (t) => t.orders, f: (t) => int(t.orders) },
    { k: 'spend', l: 'Spend', v: (t) => t.spend, f: (t) => usd(t.spend) },
    { k: 'sales', l: 'Sales', v: (t) => t.sales, f: (t) => usd(t.sales) },
    { k: 'acos', l: 'ACOS', v: (t) => t.acos, cls: (t) => (good(t) ? 'pos' : t.acos != null && tgt != null && t.acos > tgt ? 'neg' : bad(t) ? 'neg' : ''), f: (t) => (t.acos == null ? (t.spend ? 'no sales' : '-') : pc(t.acos)) },
    { k: 'cvr', l: 'Conv.', v: (t) => t.cvr, f: (t) => pc(t.cvr) },
    { k: 'cpc', l: 'CPC', v: (t) => t.cpc, f: (t) => usd(t.cpc) },
    {
      k: 'act', l: '', fixed: true, v: () => null, cls: () => 'acts-cell', f: (t) => {
        const kw = kwOf(t), neg = negOf(t), text = t.term.toLowerCase().trim();
        return <>
          {kw && !exactSet.has(text) && <button type="button" className={'sm' + (has(kw) ? ' pri' : good(t) ? ' q' : '')} onClick={() => toggle(kw, t.term, `New exact keyword in ${g!.campaignName}`, usd(bidFor(t)))}>{has(kw) ? `Added ${usd(bidFor(t))}` : `Add exact ${usd(bidFor(t))}`}</button>}
          {canNeg(t) && <button type="button" className={'sm' + (has(neg) ? ' pri' : bad(t) ? ' q' : ' ghost')} onClick={() => toggle(neg, t.term, `Block in ${target.campaignName}`, 'negative exact')}>{has(neg) ? 'Blocked' : 'Block'}</button>}
        </>;
      },
    },
  ];
  const add = (c: QChange, text: string, what: string, to: string) => setChange(qkey(c), { c, text, what, from: 'new', to });
  const bulk = (sel: Term[], clear: () => void) => {
    const adds = g ? sel.filter((t) => !exactSet.has(t.term.toLowerCase().trim())) : [];
    const negs = sel.filter(canNeg);
    return (
      <div className="bulkrow">
        {g && <button type="button" className="sm" disabled={!adds.length} onClick={() => { for (const t of adds) add(kwOf(t)!, t.term, `New exact keyword in ${g.campaignName}`, usd(bidFor(t))); clear(); }}>Add {adds.length} as exact</button>}
        <button type="button" className="sm ghost" disabled={!negs.length} onClick={() => { for (const t of negs) add(negOf(t), t.term, `Block in ${target.campaignName}`, 'negative exact'); clear(); }}>Block {negs.length}</button>
      </div>
    );
  };

  return (
    <div className="sheet" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box wide" role="dialog" aria-modal="true" aria-labelledby="tsTitle">
        <h2 id="tsTitle">Search terms for “{target.text}”</h2>
        <p className="note">{target.match.toLowerCase()} · {target.campaignName} · {target.adGroupName}. {terms.length} search terms, {usd(tot.s)} spend, {usd(tot.sa)} sales, {tot.sa ? pc((tot.s / tot.sa) * 100) : 'no sales'} ACOS, {data.start} to {data.end}.</p>
        {groups.length > 0 ? (
          <label className="f">Add exact keywords into<select value={dest} onChange={(e) => setDest(e.target.value)}>
            {groups.map((x) => <option key={x.id} value={x.id}>{x.campaignName} · {x.name}</option>)}
          </select></label>
        ) : <p className="note">No live manual keyword campaign for this product yet. Build one on the New campaign tab to add winners there.</p>}
        {!terms.length && <p className="note">No search terms in this date range.</p>}
        {terms.length > 0 && <SheetTable<Term> id="terms" cols={cols} rows={terms} rowKey={(t) => t.term} defaultSort={{ k: 'spend', asc: false }} select bulk={bulk} />}
        <p className="note">Green terms sell under your target: add them as exact keywords. Red terms spend without selling: block them. Nothing goes live until you review and apply.</p>
        <div className="acts"><button type="button" className="pri" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
