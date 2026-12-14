'use client';
import { useMemo, useState } from 'react';
import type { Manager as Data, Target, Term } from '@/lib/manager';
import { econ, kwGroups } from '@/lib/money';
import type { ProductInfo, Settings } from '@/lib/logic';
import { int, pc, qkey, usd, type QChange, type QItem } from './fmt';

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
        {terms.length > 0 && (
          <div className="tscroll"><table className="ptable mgr">
            <thead><tr><th className="l">Search term</th><th>Clicks</th><th>Orders</th><th>Spend</th><th>Sales</th><th>ACOS</th><th>Conv.</th><th>CPC</th><th></th></tr></thead>
            <tbody>
              {terms.map((t) => {
                const text = t.term.toLowerCase().trim();
                const bid = bidFor(t);
                const kw: QChange | null = g ? { kind: 'keyword', type: 'adgroup', id: g.id, campaignId: g.campaignId, text, match: 'EXACT', bid } : null;
                const neg: QChange = { kind: 'negative', type: 'campaign', id: target.campaignId, text, match: 'NEGATIVE_EXACT' };
                const good = t.orders > 0 && tgt != null && t.acos != null && t.acos <= tgt;
                const bad = t.orders === 0 && t.spend > 0;
                return (
                  <tr key={t.term}>
                    <td className="l"><div className="kwc">{t.term}{exactSet.has(text) && <small>already an exact keyword</small>}</div></td>
                    <td className="n">{int(t.clicks)}</td><td className="n">{int(t.orders)}</td><td className="n">{usd(t.spend)}</td><td className="n">{usd(t.sales)}</td>
                    <td className={'n ' + (good ? 'pos' : t.acos != null && tgt != null && t.acos > tgt ? 'neg' : bad ? 'neg' : '')}>{t.acos == null ? (t.spend ? 'no sales' : '-') : pc(t.acos)}</td>
                    <td className="n">{pc(t.cvr)}</td><td className="n">{usd(t.cpc)}</td>
                    <td className="n acts-cell">
                      {kw && !exactSet.has(text) && <button type="button" className={'sm' + (has(kw) ? ' pri' : good ? ' q' : '')} onClick={() => toggle(kw, t.term, `New exact keyword in ${g!.campaignName}`, usd(bid))}>{has(kw) ? `Added ${usd(bid)}` : `Add exact ${usd(bid)}`}</button>}
                      {!(t.match.toUpperCase() === 'EXACT' && text === target.text.toLowerCase()) && <button type="button" className={'sm' + (has(neg) ? ' pri' : bad ? ' q' : ' ghost')} onClick={() => toggle(neg, t.term, `Block in ${target.campaignName}`, 'negative exact')}>{has(neg) ? 'Blocked' : 'Block'}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
        <p className="note">Green terms sell under your target: add them as exact keywords. Red terms spend without selling: block them. Nothing goes live until you review and apply.</p>
        <div className="acts"><button type="button" className="pri" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
