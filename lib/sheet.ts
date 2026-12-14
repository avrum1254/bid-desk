// Spreadsheet-style filtering, sorting and column order, shared by every table in Bid desk.
// Pure functions, so they can be tested without a browser.

export type Op = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'between' | 'contains' | 'notContains' | 'starts' | 'empty' | 'notEmpty';
export type Cond = { op: Op; a?: string; b?: string };
export type Filter = { vals?: string[]; cond?: Cond };
export type Filters = Record<string, Filter>;
export type Sort = { k: string; asc: boolean } | null;
export type Cell = number | string | null | undefined;

export const OPS: [Op, string, number][] = [
  ['gt', 'Greater than', 1], ['gte', 'Greater than or equal to', 1], ['lt', 'Less than', 1], ['lte', 'Less than or equal to', 1],
  ['eq', 'Is equal to', 1], ['neq', 'Is not equal to', 1], ['between', 'Is between', 2],
  ['contains', 'Text contains', 1], ['notContains', 'Text does not contain', 1], ['starts', 'Text starts with', 1],
  ['empty', 'Is empty', 0], ['notEmpty', 'Is not empty', 0],
];

const isEmpty = (v: Cell) => v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v));

// The text shown in the "filter by values" list. Numbers keep two decimals so 12.3456 and 12.35 group.
export function valueKey(v: Cell): string {
  if (isEmpty(v)) return '(blank)';
  if (typeof v === 'number') return String(Math.round(v * 100) / 100);
  return String(v).trim().toLowerCase();
}

const toNum = (s: string | undefined) => {
  if (s == null || s.trim() === '') return null;
  const n = Number(s.replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function passCond(v: Cell, c: Cond): boolean {
  if (c.op === 'empty') return isEmpty(v);
  if (c.op === 'notEmpty') return !isEmpty(v);
  if (['contains', 'notContains', 'starts'].includes(c.op)) {
    const t = (c.a || '').trim().toLowerCase();
    if (!t) return true;
    const s = isEmpty(v) ? '' : String(v).toLowerCase();
    return c.op === 'contains' ? s.includes(t) : c.op === 'starts' ? s.startsWith(t) : !s.includes(t);
  }
  const a = toNum(c.a);
  const b = toNum(c.b);
  if (a == null) {
    // A text value in "equal to" compares as text.
    if ((c.op === 'eq' || c.op === 'neq') && (c.a || '').trim()) {
      const same = !isEmpty(v) && String(v).trim().toLowerCase() === (c.a || '').trim().toLowerCase();
      return c.op === 'eq' ? same : !same;
    }
    return true;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return c.op === 'neq';
  const x = Math.round(v * 100) / 100;
  switch (c.op) {
    case 'gt': return x > a;
    case 'gte': return x >= a;
    case 'lt': return x < a;
    case 'lte': return x <= a;
    case 'eq': return x === a;
    case 'neq': return x !== a;
    case 'between': return b == null ? x >= a : x >= Math.min(a, b) && x <= Math.max(a, b);
    default: return true;
  }
}

export function passes(v: Cell, f: Filter | undefined): boolean {
  if (!f) return true;
  if (f.vals && !f.vals.includes(valueKey(v))) return false;
  if (f.cond && !passCond(v, f.cond)) return false;
  return true;
}

export const isActive = (f: Filter | undefined) => !!f && (f.vals != null || f.cond != null);

export function applyFilters<T>(rows: T[], get: (k: string) => ((r: T) => Cell) | undefined, filters: Filters, skip?: string): T[] {
  const list = Object.entries(filters).filter(([k, f]) => k !== skip && isActive(f) && get(k));
  if (!list.length) return rows;
  return rows.filter((r) => list.every(([k, f]) => passes(get(k)!(r), f)));
}

export function compare(x: Cell, y: Cell): number {
  const ex = isEmpty(x), ey = isEmpty(y);
  if (ex && ey) return 0;
  if (ex) return 1;
  if (ey) return -1;
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  return String(x).localeCompare(String(y), 'en', { numeric: true, sensitivity: 'base' });
}

// Blanks always go to the bottom, whichever way the column is sorted.
export function sortRows<T>(rows: T[], get: ((r: T) => Cell) | undefined, asc: boolean): T[] {
  if (!get) return rows;
  return [...rows].sort((a, b) => {
    const x = get(a), y = get(b);
    if (isEmpty(x) || isEmpty(y)) return compare(x, y);
    const d = compare(x, y);
    return asc ? d : -d;
  });
}

// Distinct values with counts for the "filter by values" checklist.
export function distinct<T>(rows: T[], get: (r: T) => Cell, cap = 400): { key: string; n: number; sample: Cell }[] {
  const m = new Map<string, { key: string; n: number; sample: Cell }>();
  for (const r of rows) {
    const v = get(r);
    const k = valueKey(v);
    const e = m.get(k);
    if (e) e.n++;
    else m.set(k, { key: k, n: 1, sample: v });
  }
  return [...m.values()].sort((a, b) => compare(a.sample, b.sample)).slice(0, cap);
}

export function move<T>(arr: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return arr;
  const out = arr.slice();
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

// Puts keys in the saved order. Keys not in the saved order keep their place next to their neighbours.
export function ordered<T extends { k: string }>(cols: T[], order: string[] | undefined): T[] {
  if (!order || !order.length) return cols;
  const pos = new Map(order.map((k, i) => [k, i]));
  const known = cols.filter((c) => pos.has(c.k)).sort((a, b) => pos.get(a.k)! - pos.get(b.k)!);
  const out: T[] = [];
  let ki = 0;
  for (const c of cols) out.push(pos.has(c.k) ? known[ki++] : c);
  return out;
}

export function describe(f: Filter, n?: number): string {
  const parts: string[] = [];
  if (f.cond) {
    const o = OPS.find((x) => x[0] === f.cond!.op);
    parts.push(`${(o?.[1] || '').toLowerCase()}${o && o[2] >= 1 ? ' ' + (f.cond.a || '') : ''}${o && o[2] === 2 ? ' and ' + (f.cond.b || '') : ''}`);
  }
  if (f.vals) parts.push(`${f.vals.length}${n ? ' of ' + n : ''} value${f.vals.length === 1 ? '' : 's'}`);
  return parts.join(', ');
}

// Layout saved per table: column order, hidden columns, sort and filters.
export type TableLayout = { order?: string[]; show?: Record<string, boolean>; sort?: Sort; filters?: Filters };
export type Layout = { tabs?: string[]; tables?: Record<string, TableLayout> };

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const keyOk = (k: string) => /^[A-Za-z0-9_:.-]{1,60}$/.test(k);

export function cleanLayout(x: unknown): Layout {
  const out: Layout = {};
  if (!x || typeof x !== 'object') return out;
  const o = x as any;
  if (Array.isArray(o.tabs)) out.tabs = o.tabs.filter((t: unknown) => typeof t === 'string' && keyOk(t)).slice(0, 30);
  if (o.tables && typeof o.tables === 'object') {
    out.tables = {};
    for (const [id, t] of Object.entries(o.tables).slice(0, 40)) {
      if (!keyOk(id) || !t || typeof t !== 'object') continue;
      const tt = t as any;
      const L: TableLayout = {};
      if (Array.isArray(tt.order)) L.order = tt.order.filter((k: unknown) => typeof k === 'string' && keyOk(k)).slice(0, 120);
      if (tt.show && typeof tt.show === 'object') {
        L.show = {};
        for (const [k, v] of Object.entries(tt.show).slice(0, 120)) if (keyOk(k) && typeof v === 'boolean') L.show[k] = v;
      }
      if (tt.sort && typeof tt.sort === 'object' && typeof tt.sort.k === 'string' && keyOk(tt.sort.k)) L.sort = { k: tt.sort.k, asc: !!tt.sort.asc };
      if (tt.filters && typeof tt.filters === 'object') {
        L.filters = {};
        for (const [k, f] of Object.entries(tt.filters).slice(0, 60)) {
          if (!keyOk(k) || !f || typeof f !== 'object') continue;
          const ff = f as any;
          const F: Filter = {};
          if (Array.isArray(ff.vals)) F.vals = ff.vals.filter((v: unknown) => typeof v === 'string').map((v: string) => v.slice(0, 200)).slice(0, 500);
          if (ff.cond && typeof ff.cond === 'object' && OPS.some((p) => p[0] === ff.cond.op)) F.cond = { op: ff.cond.op, a: str(ff.cond.a), b: str(ff.cond.b) };
          if (isActive(F)) L.filters[k] = F;
        }
      }
      out.tables[id] = L;
    }
  }
  return out;
}
