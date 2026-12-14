'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { applyFilters, describe, distinct, isActive, move, OPS, ordered, sortRows, type Cell, type Cond, type Filter, type Op, type Sort } from '@/lib/sheet';
import { useDragOrder, useTableLayout } from './layout';

export type Col<T> = {
  k: string; l: string; v: (r: T) => Cell; f?: (r: T) => React.ReactNode;
  left?: boolean; tint?: boolean; opt?: boolean; g?: string;
  fixed?: boolean; // no menu: action buttons and the like
  cls?: (r: T) => string;
};

type Props<T> = {
  id: string;
  cols: Col<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  defaultSort?: Sort;
  page?: number;
  select?: boolean;
  bulk?: (sel: T[], clear: () => void) => React.ReactNode;
  tools?: React.ReactNode;
  pickerNote?: React.ReactNode;
  footer?: React.ReactNode;
  empty?: string;
  mgr?: boolean;
};

const fmtVal = (key: string, sample: Cell) => (key === '(blank)' ? '(blank)' : typeof sample === 'number' ? sample.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(sample));

// A table that filters, sorts and selects like Google Sheets: tap a column name for its menu,
// hold the ⠿ grip to drag a column, tick rows for bulk changes. Layout is saved.
export default function SheetTable<T>({ id, cols, rows, rowKey, defaultSort = null, page = 300, select, bulk, tools, pickerNote, footer, empty, mgr = true }: Props<T>) {
  const [L, setL] = useTableLayout(id);
  const [menu, setMenu] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [last, setLast] = useState<number | null>(null);
  const [limit, setLimit] = useState(page);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { setSel(new Set()); setLast(null); setLimit(page); setMenu(null); }, [id, page]);

  const byK = useMemo(() => new Map(cols.map((c) => [c.k, c])), [cols]);
  const first = cols[0];
  const rest = useMemo(() => ordered(cols.slice(1), L.order), [cols, L.order]);
  const isShown = (c: Col<T>) => L.show?.[c.k] ?? !c.opt;
  const shown = useMemo(() => [first, ...rest.filter(isShown)], [first, rest, L.show]); // eslint-disable-line react-hooks/exhaustive-deps
  const filters = L.filters || {};
  const sort = L.sort === undefined ? defaultSort : L.sort;
  const getter = (k: string) => byK.get(k)?.v;

  const filtered = useMemo(() => applyFilters(rows, getter, filters), [rows, filters, byK]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => (sort && byK.get(sort.k) ? sortRows(filtered, byK.get(sort.k)!.v, sort.asc) : filtered), [filtered, sort, byK]);
  const selRows = useMemo(() => sorted.filter((r) => sel.has(rowKey(r))), [sorted, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const allOn = sorted.length > 0 && selRows.length === sorted.length;

  const setSort = (s: Sort) => setL((t) => ({ ...t, sort: s }));
  const setFilter = (k: string, f: Filter | null) => setL((t) => { const n = { ...(t.filters || {}) }; if (f && isActive(f)) n[k] = f; else delete n[k]; return { ...t, filters: n }; });
  const fullOrder = rest.map((c) => c.k);
  const moveCol = (from: string, to: string) => {
    const i = fullOrder.indexOf(from), j = fullOrder.indexOf(to);
    if (i < 0 || j < 0) return;
    setL((t) => ({ ...t, order: move(fullOrder, i, j) }));
  };
  const step = (k: string, d: number) => { const i = fullOrder.indexOf(k); if (i + d >= 0 && i + d < fullOrder.length) moveCol(k, fullOrder[i + d]); };
  const showCol = (k: string, on: boolean) => setL((t) => ({ ...t, show: { ...(t.show || {}), [k]: on } }));
  const dragH = useDragOrder('h:' + id, moveCol, scroller);
  const dragP = useDragOrder('p:' + id, moveCol);

  function tick(r: T, i: number, e: React.MouseEvent<HTMLInputElement>) {
    const k = rowKey(r);
    const on = !sel.has(k);
    const n = new Set(sel);
    if (e.shiftKey && last != null) {
      const [a, b] = [Math.min(last, i), Math.max(last, i)];
      for (const x of sorted.slice(a, b + 1)) { const kk = rowKey(x); if (on) n.add(kk); else n.delete(kk); }
    } else if (on) n.add(k); else n.delete(k);
    setSel(n); setLast(i);
  }
  const tickAll = () => setSel(allOn ? new Set() : new Set(sorted.map(rowKey)));
  const clearSel = () => { setSel(new Set()); setLast(null); };
  const activeF = Object.entries(filters).filter(([k, f]) => isActive(f) && byK.has(k));

  return (
    <>
      <div className="filters">
        {tools}
        <button type="button" className="sm ghost" aria-expanded={picking} onClick={() => setPicking(!picking)}>Columns ({shown.length - 1})</button>
      </div>
      {picking && (
        <div className="pcard tight">
          <p className="note">Tick a column to show it. Hold ⠿ and drag to move it, or use the arrows.</p>
          <ul className="colorder">
            {rest.map((c, i) => (
              <li key={c.k} {...dragP.attr(c.k)} className={(dragP.dragK === c.k ? 'drag ' : '') + (dragP.overK === c.k && dragP.dragK !== c.k ? 'over' : '')}>
                <span className="grip" aria-hidden="true" {...dragP.grip(c.k)}>⠿</span>
                <label><input type="checkbox" checked={isShown(c)} onChange={(e) => showCol(c.k, e.target.checked)} />{c.l}{c.g && <small> · {c.g}</small>}</label>
                <button type="button" className="sm ghost" aria-label={`Move ${c.l} up`} disabled={i === 0} onClick={() => step(c.k, -1)}>↑</button>
                <button type="button" className="sm ghost" aria-label={`Move ${c.l} down`} disabled={i === rest.length - 1} onClick={() => step(c.k, 1)}>↓</button>
              </li>
            ))}
          </ul>
          <button type="button" className="sm ghost" onClick={() => setL((t) => ({ ...t, order: undefined, show: undefined }))}>Back to the usual columns</button> <button type="button" className="sm" onClick={() => setPicking(false)}>Done</button>
          {pickerNote}
        </div>
      )}
      {activeF.length > 0 && (
        <div className="fchips">
          {activeF.map(([k, f]) => (
            <span className="fchip" key={k}>
              <button type="button" onClick={() => setMenu(k)}><b>{byK.get(k)!.l}</b>: {describe(f)}</button>
              <button type="button" aria-label={`Remove the ${byK.get(k)!.l} filter`} onClick={() => setFilter(k, null)}>×</button>
            </span>
          ))}
          <button type="button" className="sm ghost" onClick={() => setL((t) => ({ ...t, filters: {} }))}>Clear all filters</button>
        </div>
      )}
      {select && selRows.length > 0 && bulk && (
        <div className="bulkbar" role="region" aria-label="Selected rows">
          <div className="bulkhead"><b>{selRows.length} selected</b><button type="button" className="sm ghost" onClick={clearSel}>Unselect</button></div>
          {bulk(selRows, clearSel)}
        </div>
      )}
      <div className="pcard tight">
        <div className="tscroll" ref={scroller}>
          <table className={'ptable' + (mgr ? ' mgr' : '')}>
            <thead><tr>{shown.map((c, ci) => {
              const f = filters[c.k];
              const on = sort?.k === c.k;
              return (
                <th key={c.k} {...(ci > 0 ? dragH.attr(c.k) : {})} className={(c.left ? 'l ' : '') + (c.tint ? 'tac ' : '') + (on ? 'sorted ' : '') + (isActive(f) ? 'filt ' : '') + (dragH.overK === c.k && dragH.dragK !== c.k ? 'over ' : '') + (dragH.dragK === c.k ? 'drag' : '')}
                  aria-sort={on ? (sort!.asc ? 'ascending' : 'descending') : 'none'}>
                  <div className="thc">
                    {ci === 0 && select && <input type="checkbox" className="rowchk" aria-label="Select all rows" checked={allOn} ref={(el) => { if (el) el.indeterminate = selRows.length > 0 && !allOn; }} onChange={tickAll} />}
                    {ci > 0 && <span className="grip" title="Hold and drag to move" aria-hidden="true" {...dragH.grip(c.k)}>⠿</span>}
                    {c.fixed ? <span>{c.l}</span> : (
                      <button type="button" aria-haspopup="dialog" onClick={() => setMenu(c.k)}>{c.l}{on ? (sort!.asc ? ' ▲' : ' ▼') : ''}<span className="fico" aria-hidden="true">{isActive(f) ? ' ▾●' : ' ▾'}</span></button>
                    )}
                  </div>
                </th>
              );
            })}</tr></thead>
            <tbody>
              {sorted.slice(0, limit).map((r, i) => {
                const k = rowKey(r);
                return (
                  <tr key={k} className={sel.has(k) ? 'picked' : ''}>
                    {shown.map((c, ci) => (
                      <td key={c.k} className={(c.left ? 'l ' : 'n ') + (c.tint ? 'tac ' : '') + (sort?.k === c.k ? 'sorted ' : '') + (c.cls ? c.cls(r) : '')}>
                        {ci === 0 && select ? (
                          <div className="rowsel"><input type="checkbox" className="rowchk" aria-label="Select row" checked={sel.has(k)} onClick={(e) => tick(r, i, e)} onChange={() => {}} /><div className="grow">{c.f ? c.f(r) : String(c.v(r) ?? '-')}</div></div>
                        ) : c.f ? c.f(r) : String(c.v(r) ?? '-')}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="pager">
          {sorted.length ? `${Math.min(limit, sorted.length).toLocaleString('en-US')} of ${sorted.length.toLocaleString('en-US')}${sorted.length < rows.length ? ` (filtered from ${rows.length.toLocaleString('en-US')})` : ''}` : empty || 'Nothing matches.'}
          {sorted.length > limit && <> · <button type="button" className="sm ghost" onClick={() => setLimit(limit + page)}>Show more</button></>}
          {footer}
        </div>
      </div>
      {menu && byK.get(menu) && (
        <ColMenu col={byK.get(menu)!} rows={applyFilters(rows, getter, filters, menu)} filter={filters[menu]} sort={sort}
          canLeft={fullOrder.indexOf(menu) > 0} canRight={fullOrder.indexOf(menu) >= 0 && fullOrder.indexOf(menu) < fullOrder.length - 1} first={menu === first.k}
          onSort={(asc) => { setSort({ k: menu, asc }); setMenu(null); }}
          onFilter={(f) => { setFilter(menu, f); setMenu(null); }}
          onMove={(d) => step(menu, d)}
          onHide={() => { showCol(menu, false); setMenu(null); }}
          onClose={() => setMenu(null)} />
      )}
    </>
  );
}

function ColMenu<T>({ col, rows, filter, sort, canLeft, canRight, first, onSort, onFilter, onMove, onHide, onClose }: {
  col: Col<T>; rows: T[]; filter?: Filter; sort: Sort; canLeft: boolean; canRight: boolean; first: boolean;
  onSort: (asc: boolean) => void; onFilter: (f: Filter | null) => void; onMove: (d: number) => void; onHide: () => void; onClose: () => void;
}) {
  const vals = useMemo(() => distinct(rows, col.v), [rows, col]);
  const numeric = vals.some((v) => typeof v.sample === 'number');
  const [op, setOp] = useState<Op | ''>(filter?.cond?.op || '');
  const [a, setA] = useState(filter?.cond?.a || '');
  const [b, setB] = useState(filter?.cond?.b || '');
  const [picked, setPicked] = useState<Set<string>>(new Set(filter?.vals ?? vals.map((v) => v.key)));
  const [q, setQ] = useState('');
  const list = q ? vals.filter((v) => fmtVal(v.key, v.sample).toLowerCase().includes(q.toLowerCase())) : vals;
  const arity = OPS.find((o) => o[0] === op)?.[2] ?? 0;

  function ok() {
    const cond: Cond | undefined = op ? { op, a: arity >= 1 ? a : undefined, b: arity === 2 ? b : undefined } : undefined;
    const all = vals.every((v) => picked.has(v.key));
    // Values hidden by other filters stay allowed, so only the unticked ones are dropped.
    const keep = all ? undefined : vals.filter((v) => picked.has(v.key)).map((v) => v.key).concat((filter?.vals || []).filter((k) => !vals.some((v) => v.key === k)));
    onFilter({ cond, vals: keep });
  }

  return (
    <div className="sheet top" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box colmenu" role="dialog" aria-modal="true" aria-label={`${col.l} column`}>
        <h2>{col.l}</h2>
        <div className="seg wide">
          <button type="button" aria-pressed={sort?.k === col.k && sort.asc} onClick={() => onSort(true)}>{numeric ? 'Sort low → high' : 'Sort A → Z'}</button>
          <button type="button" aria-pressed={sort?.k === col.k && !sort.asc} onClick={() => onSort(false)}>{numeric ? 'Sort high → low' : 'Sort Z → A'}</button>
        </div>

        <h3>Filter by condition</h3>
        <label className="f">
          <select value={op} onChange={(e) => setOp(e.target.value as Op | '')}>
            <option value="">None</option>
            {OPS.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
          </select>
        </label>
        {arity >= 1 && (
          <div className="condrow">
            <input type="text" inputMode={['contains', 'notContains', 'starts', 'eq', 'neq'].includes(op) && !numeric ? 'text' : 'decimal'} placeholder="Value" value={a} onChange={(e) => setA(e.target.value)} aria-label="Value" />
            {arity === 2 && <><span>and</span><input type="text" inputMode="decimal" placeholder="Value" value={b} onChange={(e) => setB(e.target.value)} aria-label="Second value" /></>}
          </div>
        )}
        {numeric && arity >= 1 && <p className="note">Numbers only: 30 means 30% for ACOS, $30 for spend.</p>}

        <h3>Filter by values</h3>
        <div className="condrow">
          <button type="button" className="sm ghost" onClick={() => setPicked(new Set([...picked, ...list.map((v) => v.key)]))}>Select all{q ? ' shown' : ''} {list.length}</button>
          <button type="button" className="sm ghost" onClick={() => { const n = new Set(picked); list.forEach((v) => n.delete(v.key)); setPicked(n); }}>Clear</button>
        </div>
        <input type="search" className="vsearch" placeholder="Search values" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search values" />
        <div className="vlist">
          {list.map((v) => (
            <label key={v.key}><input type="checkbox" checked={picked.has(v.key)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(v.key); else n.delete(v.key); setPicked(n); }} /><span>{fmtVal(v.key, v.sample)}</span><small>{v.n}</small></label>
          ))}
          {!list.length && <p className="note">No values match.</p>}
        </div>

        {!first && (
          <div className="condrow">
            <button type="button" className="sm ghost" disabled={!canLeft} onClick={() => onMove(-1)}>← Move left</button>
            <button type="button" className="sm ghost" disabled={!canRight} onClick={() => onMove(1)}>Move right →</button>
            <button type="button" className="sm ghost" onClick={onHide}>Hide column</button>
          </div>
        )}
        <div className="acts">
          {isActive(filter) && <button type="button" className="ghost" onClick={() => onFilter(null)}>Remove filter</button>}
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="pri" onClick={ok}>OK</button>
        </div>
      </div>
    </div>
  );
}

