'use client';
import type { Plan } from '@/lib/plan';
import SheetTable, { type Col } from './SheetTable';

const usd0 = (n: number | null) => (n == null || !Number.isFinite(n) ? '-' : (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('en-US'));
const usd2 = (n: number | null) => (n == null || !Number.isFinite(n) ? '-' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pc = (n: number | null) => (n == null || !Number.isFinite(n) ? '-' : n.toFixed(1) + '%');
const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// The Ads tab, laid out like the Top Seller Plans page: a 60-day PPC summary, then a daily table.
export default function AdsTab({ plan, asin, margin, msg, onRetry }: { plan: Plan | null; asin: string; margin: number | null; msg: string; onRetry: () => void }) {
  if (!plan) {
    return (
      <>
        <div className="pcard"><h3>Last 60 days — PPC summary</h3><div className="tiles">{['Ad spend', 'PPC sales', 'ACOS', 'TACOS', 'PPC units'].map((l) => <div className="tile" key={l}><div className="tl">{l}</div><div className="tv">-</div></div>)}</div></div>
        <div className="pcard"><h3>Daily ad spend — last 60 days</h3><p className="note">{msg || 'Loading 60 days of results…'}</p>{msg && <button type="button" onClick={onRetry}>Try again</button>}</div>
      </>
    );
  }
  let spend = 0, ppcSales = 0, ppcUnits = 0, brSpend = 0, brSales = 0;
  const rows = plan.days.map((d) => {
    const x = d.asins[asin] || { units: plan.brThrough && d.date <= plan.brThrough ? 0 : null, sales: plan.brThrough && d.date <= plan.brThrough ? 0 : null, spend: 0, ppcSales: 0, ppcUnits: 0 };
    spend += x.spend; ppcSales += x.ppcSales; ppcUnits += x.ppcUnits;
    if (x.sales != null) { brSpend += x.spend; brSales += x.sales; }
    const tacos = x.sales ? (x.spend / x.sales) * 100 : null;
    const net = x.sales != null && margin != null ? (x.sales * margin) / 100 - x.spend : null;
    return { date: d.date, ...x, tacos, net };
  }).reverse();
  type Day = (typeof rows)[number];
  const dayCols: Col<Day>[] = [
    { k: 'date', l: 'Date', v: (r) => r.date, f: (r) => day(r.date) },
    { k: 'units', l: 'Units', v: (r) => r.units, f: (r) => (r.units == null ? '-' : String(r.units)) },
    { k: 'ppcUnits', l: 'PPC units', v: (r) => r.ppcUnits },
    { k: 'sales', l: 'Sales', v: (r) => r.sales, f: (r) => usd2(r.sales) },
    { k: 'spend', l: 'Ad spend', v: (r) => r.spend, f: (r) => usd2(r.spend) },
    { k: 'tacos', l: 'TACOS', tint: true, v: (r) => r.tacos, f: (r) => pc(r.tacos) },
    { k: 'net', l: 'Net profit', v: (r) => r.net, cls: (r) => (r.net != null && r.net < 0 ? 'neg' : ''), f: (r) => usd2(r.net) },
  ];
  const tiles: [string, string][] = [
    ['Ad spend', usd0(spend)],
    ['PPC sales', usd0(ppcSales)],
    ['ACOS', ppcSales ? pc((spend / ppcSales) * 100) : '-'],
    ['TACOS', brSales ? pc((brSpend / brSales) * 100) : '-'],
    ['PPC units', ppcUnits.toLocaleString('en-US')],
  ];
  return (
    <>
      <div className="pcard">
        <h3>Last 60 days — PPC summary</h3>
        <div className="tiles">{tiles.map(([l, v]) => <div className="tile" key={l}><div className="tl">{l}</div><div className="tv">{v}</div></div>)}</div>
      </div>
      <div className="pcard">
        <h3>Daily ad spend — last 60 days</h3>
        <SheetTable<Day> id="ads:daily" mgr={false} cols={dayCols} rows={rows} rowKey={(r) => r.date} defaultSort={{ k: 'date', asc: false }} page={60} />
        <p className="note">{plan.brThrough ? `Units and sales come from Amazon's Business Report, which runs about 3 days behind (through ${day(plan.brThrough)}). ` : ''}Net profit is sales × your margin on the Margins tab, minus ad spend{margin == null ? ', so it shows once a margin is set' : ''}.</p>
      </div>
    </>
  );
}
