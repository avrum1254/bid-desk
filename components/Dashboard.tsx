'use client';
import type { Plan } from '@/lib/plan';
import { marginOf, tacosTargetOf, targetOf, type ProductInfo, type Settings } from '@/lib/logic';
import { int, pc, usd } from './fmt';

type Pick = { id: string; text: string; campaign: string; kind: string; from: number | null; to: number | null; spend: number; why: string };

// Home screen: the headline numbers for the last 30 days against the user's targets,
// a daily chart, and the bid changes waiting for review.
export default function Dashboard({ plan, settings, info, picks, onOpen, msg }: { plan: Plan | null; settings: Settings; info: Record<string, ProductInfo>; picks: Pick[]; onOpen: (tab: 'changes' | 'manager' | 'rules' | 'money' | 'products') => void; msg: string }) {
  const R = settings.rules || {};
  const asins = Object.keys(info);
  const days = plan ? plan.days.slice(-30) : [];
  let spend = 0, ppc = 0, units = 0, sales = 0, brSpend = 0, profit = 0, haveProfit = true;
  const series = days.map((d) => {
    let s = 0, p = 0, ts: number | null = null;
    for (const a of asins) {
      const x = d.asins[a];
      if (!x) continue;
      s += x.spend; p += x.ppcSales;
      if (x.sales != null) {
        ts = (ts ?? 0) + x.sales;
        units += x.units || 0;
        brSpend += x.spend;
        const mg = marginOf(a, settings, info);
        if (mg == null) haveProfit = false; else profit += (x.sales * mg) / 100 - x.spend;
      }
    }
    spend += s; ppc += p; if (ts != null) sales += ts;
    return { date: d.date, spend: s, ppc: p, sales: ts };
  });
  const acos = ppc ? (spend / ppc) * 100 : null;
  const tacos = sales ? (brSpend / sales) * 100 : null;
  // The account's target ACOS: the user's own number, or the average of each product's target.
  const tAcos = R.targetAcos ?? (() => { const t = asins.map((a) => { const m = marginOf(a, settings, info); return m == null ? null : targetOf(a, m, settings); }).filter((x): x is number => x != null); return t.length ? t.reduce((a, b) => a + b, 0) / t.length : null; })();
  const tTacos = R.targetTacos ?? null;
  const net = sales && haveProfit ? (profit / sales) * 100 : null;

  const tiles: { l: string; v: string; sub?: string; bad?: boolean }[] = [
    { l: 'Ad spend', v: usd(spend, 0) },
    { l: 'Total sales', v: usd(sales, 0), sub: `${int(units)} units` },
    { l: 'PPC sales', v: usd(ppc, 0) },
    { l: 'ACOS', v: pc(acos), sub: tAcos != null ? `goal ≤${pc(tAcos, 0)}` : 'no goal set', bad: tAcos != null && acos != null && acos > tAcos },
    { l: 'TACOS', v: pc(tacos), sub: tTacos != null ? `goal ≤${pc(tTacos, 0)}` : 'no goal set', bad: tTacos != null && tacos != null && tacos > tTacos },
    { l: 'Net profit after ads', v: haveProfit ? usd(profit, 0) : 'Set margins', sub: net != null ? `${pc(net)} margin${R.targetMargin != null ? ` · goal ${pc(R.targetMargin, 0)}` : ''}` : undefined, bad: haveProfit && (profit < 0 || (R.targetMargin != null && net != null && net < R.targetMargin)) },
  ];

  const max = Math.max(1, ...series.map((s) => Math.max(s.spend, s.ppc)));
  const W = 720, H = 180, bw = series.length ? W / series.length : W;
  const y = (v: number) => H - (v / max) * (H - 10);
  const acosPts = series.map((s, i) => (s.ppc ? `${i * bw + bw / 2},${H - Math.min(1, s.spend / s.ppc / 1.5) * (H - 10)}` : null)).filter(Boolean).join(' ');
  const tLine = tAcos != null ? H - Math.min(1, tAcos / 100 / 1.5) * (H - 10) : null;

  const losing = asins.map((a) => ({ a, m: marginOf(a, settings, info) })).filter((x): x is { a: string; m: number } => x.m != null && x.m < 0);
  return (
    <section>
      {losing.map(({ a, m }) => {
        const price = settings.products[a]?.price;
        return (
          <div className="alarm" role="alert" key={a}>
            <b>{info[a]?.name || a} loses money before ads.</b> Margin is {pc(m)}{price ? `, about ${usd((price * m) / 100)} per unit` : ''}, so every ad sale adds to the loss.{' '}
            <button type="button" className="sm" onClick={() => onOpen('products')}>Check its costs</button>
          </div>
        );
      })}
      <div className="money-cta">
        <div><b>Money finder</b><span>Search terms to add, spend to cut, budgets to fix and break-even bids, ready to apply.</span></div>
        <button type="button" className="pri" onClick={() => onOpen('money')}>Open</button>
      </div>
      <div className="tiles six dash">
        {tiles.map((t) => (
          <div className="tile big" key={t.l}><div className="tl">{t.l}</div><div className={'tv' + (t.bad ? ' neg' : '')}>{plan ? t.v : '-'}</div>{t.sub && plan && <div className={'ts' + (t.bad ? ' neg' : '')}>{t.sub}</div>}</div>
        ))}
      </div>
      {!plan && <p className="note">{msg || 'Loading the last 30 days…'}</p>}

      <div className="pcard">
        <h3>Ad spend vs PPC sales — last 30 days</h3>
        {plan && (
          <>
            <svg viewBox={`0 0 ${W} ${H + 18}`} className="chart" role="img" aria-label="Daily ad spend and PPC sales, with ACOS line">
              {series.map((s, i) => (
                <g key={s.date}>
                  <rect x={i * bw + bw * 0.12} y={y(s.ppc)} width={bw * 0.38} height={H - y(s.ppc)} rx="2" className="bar-sales"><title>{`${s.date}: PPC sales ${usd(s.ppc)}`}</title></rect>
                  <rect x={i * bw + bw * 0.5} y={y(s.spend)} width={bw * 0.38} height={H - y(s.spend)} rx="2" className="bar-spend"><title>{`${s.date}: spend ${usd(s.spend)}`}</title></rect>
                </g>
              ))}
              {acosPts && <polyline points={acosPts} className="acos-line" fill="none" />}
              {tLine != null && <line x1="0" x2={W} y1={tLine} y2={tLine} className="goal-line" />}
              <text x="0" y={H + 14} className="axis">{series[0]?.date.slice(5)}</text>
              <text x={W} y={H + 14} className="axis" textAnchor="end">{series[series.length - 1]?.date.slice(5)}</text>
            </svg>
            <div className="legend"><span className="k sales" />PPC sales<span className="k spend" />Ad spend<span className="k acos" />ACOS{tLine != null && <><span className="k goal" />ACOS goal</>}</div>
          </>
        )}
      </div>

      <div className="pcard">
        <div className="mhead"><h3>Waiting for your review</h3><button type="button" onClick={() => onOpen('changes')}>Open bid changes</button></div>
        {!picks.length ? (
          <p className="note">No bid changes suggested right now. Suggestions come from the targets on your Rules tab, which you can change any time.</p>
        ) : (
          <div className="tscroll">
            <table className="ptable">
              <thead><tr><th className="l">Keyword or target</th><th>Now</th><th>Suggested</th><th>Spend</th><th className="l">Why</th></tr></thead>
              <tbody>{picks.slice(0, 6).map((p) => (
                <tr key={p.id}><td className="l"><div className="kwc">{p.text}<small>{p.campaign}</small></div></td><td className="n">{usd(p.from)}</td><td className={'n ' + (p.kind === 'raise' ? 'pos' : 'neg')}>{p.kind === 'raise' ? '↑' : '↓'} {usd(p.to)}</td><td className="n">{usd(p.spend)}</td><td className="l why-cell">{p.why}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="pcard">
        <div className="mhead"><h3>Products against your goals</h3><button type="button" onClick={() => onOpen('rules')}>Change goals</button></div>
        <div className="tscroll">
          <table className="ptable">
            <thead><tr><th className="l">Product</th><th>Sales (30d)</th><th>Ad spend</th><th>ACOS</th><th className="tac">TACOS</th><th>Margin</th><th>Profit after ads</th></tr></thead>
            <tbody>{asins.map((a) => {
              let s = 0, sp = 0, pp = 0, bs = 0;
              for (const d of days) { const x = d.asins[a]; if (!x) continue; sp += x.spend; pp += x.ppcSales; if (x.sales != null) { s += x.sales; bs += x.spend; } }
              const mg = marginOf(a, settings, info);
              const t = mg == null ? null : targetOf(a, mg, settings);
              const tt = tacosTargetOf(a, settings);
              const ac = pp ? (sp / pp) * 100 : null, ta = s ? (bs / s) * 100 : null;
              const pr = mg == null ? null : (s * mg) / 100 - bs;
              return (
                <tr key={a}>
                  <td className="l"><div className="kwc">{info[a].name}<small>{a}</small></div></td>
                  <td className="n">{usd(s)}</td><td className="n">{usd(sp)}</td>
                  <td className={'n ' + (t != null && ac != null ? (ac > t ? 'neg' : 'pos') : '')}>{pc(ac)}{t != null && <small> ≤{pc(t, 0)}</small>}</td>
                  <td className={'n tac ' + (tt != null && ta != null ? (ta > tt ? 'neg' : 'pos') : '')}>{pc(ta)}{tt != null && <small> ≤{pc(tt, 0)}</small>}</td>
                  <td className="n">{pc(mg)}</td>
                  <td className={'n ' + (pr != null && pr < 0 ? 'neg' : '')}>{usd(pr)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
