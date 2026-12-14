'use client';
import { useEffect, useMemo, useState } from 'react';
import type { Manager as Data } from '@/lib/manager';
import { econ } from '@/lib/money';
import type { ProductInfo, Settings } from '@/lib/logic';
import { pc, rangeOf, usd } from './fmt';
import type { Prefill } from './Money';

type Mode = 'auto' | 'keywords' | 'products';
type Kw = { text: string; match: 'EXACT' | 'PHRASE' | 'BROAD'; bid: number };
type Step = { step: string; status: string; count: number; message?: string; id?: string };

const STRATEGIES: [string, string, string][] = [
  ['LEGACY_FOR_SALES', 'Down only', 'Amazon may lower your bid when a sale is unlikely. Safest for profit.'],
  ['AUTO_FOR_SALES', 'Up and down', 'Amazon may raise bids up to 100% when a sale is likely.'],
  ['MANUAL', 'Fixed bids', 'Amazon uses your exact bid.'],
];

async function call(path: string, body?: unknown) {
  const r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) { window.location.href = '/login'; throw new Error('Please sign in again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Request failed (${r.status}).`);
  return j;
}
const today = () => new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit' }).replace(' ', '');
const r2 = (n: number) => Math.round(n * 100) / 100;
const lines = (s: string) => s.split(/[\n,]+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);

export default function NewCampaign({ settings, info, prefill, onDone }: { settings: Settings; info: Record<string, ProductInfo>; prefill: Prefill | null; onDone: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [asins, setAsins] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('keywords');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [budget, setBudget] = useState(10);
  const [strategy, setStrategy] = useState('LEGACY_FOR_SALES');
  const [tos, setTos] = useState(0);
  const [defaultBid, setDefaultBid] = useState<number | null>(null);
  const [matches, setMatches] = useState<Record<Kw['match'], boolean>>({ EXACT: true, PHRASE: false, BROAD: false });
  const [kwText, setKwText] = useState('');
  const [kws, setKws] = useState<Kw[]>([]);
  const [asinText, setAsinText] = useState('');
  const [negText, setNegText] = useState('');
  const [negPhrase, setNegPhrase] = useState(false);
  const [start, setStart] = useState<'ENABLED' | 'PAUSED'>('ENABLED');
  const [sheet, setSheet] = useState<null | { phase: 'checking' | 'ready' | 'applying' | 'done'; steps?: Step[]; token?: string | null; error?: string; campaign?: any }>(null);

  useEffect(() => {
    const r = rangeOf(60);
    call(`/api/manager?start=${r.start}&end=${r.end}`).then(setData).catch((e) => setErr(e.message));
  }, []);

  const products = useMemo(() => (data?.products || []).filter((p) => p.sku || p.asin).sort((a, b) => (b.totalSales ?? b.sales) - (a.totalSales ?? a.sales)), [data]);
  const lead = asins[0] || '';
  const E = useMemo(() => (data && lead ? econ(lead, data, settings, info) : null), [data, lead, settings, info]);
  // Starting bid: what a click is worth at your target ACOS, from price and conversion rate.
  const suggested = useMemo(() => {
    if (!E || E.price == null || E.target == null || E.target <= 0) return null;
    const cvr = E.cvr ?? 10;
    let b = (E.price * cvr / 100) * (E.target / 100);
    const cap = settings.rules?.targetCpc;
    if (cap != null && cap > 0) b = Math.min(b, cap);
    return Math.max(0.1, r2(b));
  }, [E, settings]);
  const bid = defaultBid ?? suggested ?? 0.75;

  useEffect(() => {
    if (!prefill) return;
    setAsins([prefill.asin]);
    setMode(prefill.mode === 'products' ? 'products' : 'keywords');
    setName(prefill.name + '-' + today()); setNamed(true);
    setMatches({ EXACT: true, PHRASE: false, BROAD: false });
    setKws(prefill.keywords.map((k) => ({ text: k.text, match: 'EXACT', bid: k.bid })));
    setAsinText(prefill.targets.map((t) => t.asin).join('\n'));
    setStrategy('LEGACY_FOR_SALES');
  }, [prefill]);
  useEffect(() => {
    if (named || !lead) return;
    setName(`BD-${lead}-SP-${mode === 'auto' ? 'Auto' : mode === 'products' ? 'PAT' : matches.EXACT && !matches.BROAD && !matches.PHRASE ? 'Exact' : 'Keywords'}-${today()}`);
  }, [lead, mode, matches, named]);

  const pTargets = mode === 'products' ? [...new Set(lines(asinText).map((a) => a.toUpperCase()))] : [];
  const prefillBid = (a: string) => prefill?.targets.find((t) => t.asin === a)?.bid;

  function addKeywords() {
    const ms = (Object.keys(matches) as Kw['match'][]).filter((m) => matches[m]);
    const next = [...kws];
    for (const t of lines(kwText)) for (const m of ms) if (!next.some((k) => k.text.toLowerCase() === t.toLowerCase() && k.match === m)) next.push({ text: t.toLowerCase(), match: m, bid });
    setKws(next); setKwText('');
  }
  function fillTerms() {
    if (!data) return;
    const tgt = E?.target;
    const terms = data.terms.filter((t) => t.orders > 0 && !/^b0[a-z0-9]{8}$/i.test(t.term) && (tgt == null || (t.acos != null && t.acos <= tgt)) && data.campaigns.find((c) => c.id === t.campaignId)?.asins.some((a) => asins.includes(a)));
    setKwText([...new Set(terms.map((t) => t.term))].join('\n'));
  }
  function fillNegatives() {
    if (!data) return;
    const terms = data.terms.filter((t) => t.orders === 0 && (t.clicks >= 10 || t.spend >= 5) && data.campaigns.find((c) => c.id === t.campaignId)?.asins.some((a) => asins.includes(a)));
    setNegText([...new Set(terms.map((t) => t.term))].join('\n'));
  }

  const skus = asins.map((a) => products.find((p) => p.asin === a)?.sku || '').filter(Boolean);
  const missingSku = asins.filter((a) => !products.find((p) => p.asin === a)?.sku);
  const campaign = {
    name, targeting: mode === 'auto' ? 'AUTO' : 'MANUAL', budget, strategy, tosPct: tos, start, groupName: mode === 'auto' ? 'Auto' : mode === 'products' ? 'Product targets' : 'Keywords',
    defaultBid: bid, skus,
    keywords: mode === 'keywords' ? kws : [],
    targets: pTargets.map((a) => ({ asin: a, bid: prefillBid(a) ?? bid })),
    negatives: lines(negText).map((t) => ({ text: t, match: negPhrase ? 'NEGATIVE_PHRASE' : 'NEGATIVE_EXACT' })),
  };
  const estAcos = E?.price && E.cvr ? (bid / (E.price * E.cvr / 100)) * 100 : null;
  const ready = name.trim() && skus.length && budget >= 1 && (mode === 'auto' || (mode === 'keywords' ? kws.length : pTargets.length));

  async function review() {
    setSheet({ phase: 'checking' });
    try {
      const j = await call('/api/create/preview', { campaign });
      setSheet({ phase: 'ready', steps: j.steps, token: j.token, campaign: j.campaign });
    } catch (e) { setSheet({ phase: 'ready', error: (e as Error).message }); }
  }
  async function apply() {
    if (!sheet?.token) return;
    setSheet({ ...sheet, phase: 'applying' });
    try {
      const j = await call('/api/create/apply', { campaign: sheet.campaign, token: sheet.token });
      setSheet({ phase: 'done', steps: j.steps, campaign: sheet.campaign });
    } catch (e) { setSheet({ ...sheet, phase: 'ready', error: (e as Error).message }); }
  }

  if (err) return <div className="banner" role="alert">{err}</div>;
  if (!data) return <p className="note" style={{ marginTop: 14 }}>Loading your products…</p>;

  return (
    <section className="newc">
      <div className="mhead"><div><h2>New campaign</h2><p className="note">Built here, checked with Amazon, and created only when you tap Apply. Everything is made paused first, then turned on at the end if you pick that.</p></div></div>

      <div className="pcard">
        <h3>1. Product</h3>
        <div className="picks">
          {products.map((p) => (
            <label key={p.asin} className={'pick' + (asins.includes(p.asin) ? ' on' : '')}>
              <input type="checkbox" checked={asins.includes(p.asin)} onChange={(e) => setAsins(e.target.checked ? [...asins, p.asin] : asins.filter((a) => a !== p.asin))} />
              <span><b>{info[p.asin]?.name || p.asin}</b><small>{p.asin}{p.sku ? ` · ${p.sku}` : ' · no SKU seen in ads yet'}</small></span>
            </label>
          ))}
        </div>
        {missingSku.length > 0 && <p className="err">Amazon needs a SKU to advertise {missingSku.join(', ')}. Only products that already ran ads show their SKU here.</p>}
        {E && (
          <div className="tiles four" style={{ marginTop: 10 }}>
            <div className="tile"><div className="tl">Price</div><div className="tv">{usd(E.price)}</div></div>
            <div className="tile"><div className="tl">Margin before ads</div><div className={'tv' + (E.margin != null && E.margin < 0 ? ' neg' : '')}>{pc(E.margin)}</div></div>
            <div className="tile"><div className="tl">Target ACOS</div><div className="tv">{pc(E.target)}</div></div>
            <div className="tile"><div className="tl">Conv. rate</div><div className="tv">{pc(E.cvr)}</div></div>
          </div>
        )}
        {E?.margin != null && E.margin < 0 && <div className="alarm">This product loses money before ads, so every ad sale adds to the loss. Check its costs first.</div>}
      </div>

      <div className="pcard">
        <h3>2. How it finds shoppers</h3>
        <div className="seg wide" role="group" aria-label="Targeting">
          {([['keywords', 'Keywords'], ['products', 'Product pages'], ['auto', 'Automatic']] as [Mode, string][]).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}
        </div>
        <p className="note">{mode === 'auto' ? 'Amazon picks search terms and products for you. Good for finding new terms, which then show in Money finder.' : mode === 'products' ? 'Show your ad on specific product pages, by ASIN.' : 'You pick the search terms. Exact gives the most control over profit.'}</p>

        {mode === 'keywords' && (
          <>
            <label className="f">Keywords<span>One per line or separated by commas.</span>
              <textarea rows={4} value={kwText} onChange={(e) => setKwText(e.target.value)} />
            </label>
            <div className="chips">
              {(['EXACT', 'PHRASE', 'BROAD'] as Kw['match'][]).map((m) => <button key={m} type="button" aria-pressed={matches[m]} onClick={() => setMatches({ ...matches, [m]: !matches[m] })}>{m.toLowerCase()}</button>)}
            </div>
            <div className="acts">
              <button type="button" className="pri" disabled={!lines(kwText).length || !Object.values(matches).some(Boolean)} onClick={addKeywords}>Add {lines(kwText).length || ''} keyword{lines(kwText).length === 1 ? '' : 's'} at {usd(bid)}</button>
              <button type="button" disabled={!asins.length} onClick={fillTerms}>Use my search terms that sell</button>
            </div>
            {kws.length > 0 && (
              <div className="tscroll"><table className="ptable mgr">
                <thead><tr><th className="l">Keyword</th><th>Match</th><th>Bid</th><th></th></tr></thead>
                <tbody>{kws.map((k, i) => (
                  <tr key={k.text + k.match}>
                    <td className="l">{k.text}</td><td>{k.match.toLowerCase()}</td>
                    <td><input className="cell" type="number" inputMode="decimal" step="0.01" min="0.02" defaultValue={k.bid} onBlur={(e) => { const v = r2(Number(e.target.value)); if (v >= 0.02) setKws(kws.map((x, j) => (j === i ? { ...x, bid: v } : x))); }} /></td>
                    <td><button type="button" className="sm ghost" onClick={() => setKws(kws.filter((_, j) => j !== i))}>Remove</button></td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </>
        )}
        {mode === 'products' && (
          <label className="f">ASINs to target<span>One per line. {pTargets.length} so far.</span>
            <textarea rows={4} value={asinText} onChange={(e) => setAsinText(e.target.value)} />
          </label>
        )}
        {mode !== 'products' && (
          <>
            <label className="f">Negative keywords (optional)<span>Search terms this campaign should never show for.</span>
              <textarea rows={3} value={negText} onChange={(e) => setNegText(e.target.value)} />
            </label>
            <div className="acts">
              <button type="button" className={negPhrase ? '' : 'pri'} onClick={() => setNegPhrase(!negPhrase)}>{negPhrase ? 'Phrase negatives' : 'Exact negatives'}</button>
              <button type="button" disabled={!asins.length} onClick={fillNegatives}>Use terms that spent with no orders</button>
            </div>
          </>
        )}
      </div>

      <div className="pcard">
        <h3>3. Budget and bids</h3>
        <div className="fields three">
          <label className="f">Daily budget, $<span>Amazon can spend up to this a day.</span><input type="number" inputMode="decimal" step="1" min="1" value={budget} onChange={(e) => setBudget(Math.max(0, Number(e.target.value)))} /></label>
          <label className="f">Default bid, $<span>{suggested != null ? `Suggested ${usd(suggested)} from your price, conversion rate and target.` : 'Fill in costs and goals for a suggestion.'}</span><input type="number" inputMode="decimal" step="0.01" min="0.02" value={bid} onChange={(e) => setDefaultBid(r2(Number(e.target.value)))} /></label>
          <label className="f">Top of search, +%<span>Bid more for the first row of results. 0 to 900.</span><input type="number" inputMode="numeric" step="5" min="0" max="900" value={tos} onChange={(e) => setTos(Math.max(0, Math.min(900, Math.round(Number(e.target.value)))))} /></label>
        </div>
        {estAcos != null && <p className={'note' + (E?.target != null && estAcos > E.target ? ' neg' : '')}>At {usd(bid)} a click and a {pc(E?.cvr ?? null)} conversion rate, expect about {pc(estAcos)} ACOS{E?.target != null ? ` against your ${pc(E.target)} target` : ''}.</p>}
        <div className="opts">
          {STRATEGIES.map(([k, l, h]) => (
            <label key={k} className={'pick' + (strategy === k ? ' on' : '')}><input type="radio" name="strat" checked={strategy === k} onChange={() => setStrategy(k)} /><span><b>{l}</b><small>{h}</small></span></label>
          ))}
        </div>
      </div>

      <div className="pcard">
        <h3>4. Name and start</h3>
        <label className="f">Campaign name<input type="text" value={name} maxLength={128} onChange={(e) => { setName(e.target.value); setNamed(true); }} /></label>
        <div className="seg wide" role="group" aria-label="Start">
          <button type="button" aria-pressed={start === 'ENABLED'} onClick={() => setStart('ENABLED')}>Turn on after Apply</button>
          <button type="button" aria-pressed={start === 'PAUSED'} onClick={() => setStart('PAUSED')}>Keep paused</button>
        </div>
        <div className="acts"><button type="button" className="pri" disabled={!ready} onClick={review}>Review campaign</button></div>
      </div>

      {sheet && (
        <div className="sheet" onClick={(e) => { if (e.target === e.currentTarget && sheet.phase !== 'applying') setSheet(null); }}>
          <div className="box" role="dialog" aria-modal="true" aria-labelledby="ncTitle">
            <h2 id="ncTitle">{sheet.phase === 'done' ? (sheet.steps?.some((s) => s.status === 'failed') ? 'Campaign partly made' : 'Campaign created') : `Review ${name}`}</h2>
            {sheet.phase === 'checking' && <p className="note">Checking with Amazon…</p>}
            {sheet.phase !== 'done' && sheet.phase !== 'checking' && !sheet.error && (
              <p className="note">Nothing is created yet. {usd(budget)} a day, {STRATEGIES.find((s) => s[0] === strategy)?.[1].toLowerCase()} bidding, default bid {usd(bid)}{tos ? `, top of search +${tos}%` : ''}. {start === 'ENABLED' ? 'It starts spending once created.' : 'It stays paused.'}</p>
            )}
            {sheet.error && <div className="err" role="alert">{sheet.error}</div>}
            {sheet.steps && (
              <table className="prev"><thead><tr><th>Step</th><th className="n">Count</th><th>{sheet.phase === 'done' ? 'Result' : 'Check'}</th></tr></thead><tbody>
                {sheet.steps.map((s, i) => <tr key={i}><td>{s.step}</td><td className="n">{s.count}</td><td className={s.status === 'failed' ? 'neg' : ''}>{s.status === 'preview' ? 'ok' : s.status}{s.message ? ' · ' + s.message : ''}</td></tr>)}
              </tbody></table>
            )}
            {sheet.phase === 'done' && sheet.steps?.some((s) => s.status === 'failed') && <p className="note">Whatever was made is paused, so it won't spend. You can fix or remove it in the Campaigns tab.</p>}
            <div className="acts">
              {sheet.phase === 'done' ? (
                <button className="pri" type="button" onClick={() => { setSheet(null); onDone(); }}>Done</button>
              ) : (
                <>
                  <button type="button" onClick={() => setSheet(null)} disabled={sheet.phase === 'applying'}>Cancel</button>
                  <button className="pri" type="button" onClick={apply} disabled={!sheet.token || sheet.phase !== 'ready'}>{sheet.phase === 'applying' ? 'Creating…' : 'Apply: create campaign'}</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
