'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { cleanLayout, type Layout, type TableLayout } from '@/lib/sheet';

const LS = 'bd_layout_v1';
const OLD_COLS = 'bd_cols_v1';

type Ctx = { layout: Layout; update: (fn: (l: Layout) => Layout) => void };
const LayoutCtx = createContext<Ctx>({ layout: {}, update: () => {} });

const blank = (l: Layout) => !l.tabs?.length && !Object.keys(l.tables || {}).length;

// Keeps column order, hidden columns, sorts, filters and tab order. The browser keeps a copy so
// the layout shows at once; the server copy (Supabase) makes it follow you to other devices.
export function LayoutProvider({ children }: { children: React.ReactNode }) {
  const [layout, setLayout] = useState<Layout>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ready = useRef(false);

  useEffect(() => {
    let local: Layout = {};
    try {
      local = cleanLayout(JSON.parse(localStorage.getItem(LS) || '{}'));
      // Carry over the column choices saved before layouts existed.
      const old = JSON.parse(localStorage.getItem(OLD_COLS) || 'null');
      if (old && typeof old === 'object') {
        local.tables = local.tables || {};
        for (const [lvl, show] of Object.entries(old)) {
          const id = 'mgr:' + lvl;
          if (!local.tables[id]?.show && show && typeof show === 'object') local.tables[id] = { ...(local.tables[id] || {}), show: show as Record<string, boolean> };
        }
        localStorage.removeItem(OLD_COLS);
      }
    } catch { /* ignore */ }
    setLayout(local);
    fetch('/api/layout').then((r) => (r.ok ? r.json() : null)).then((j) => {
      const server = j?.layout ? cleanLayout(j.layout) : null;
      if (server && !blank(server)) {
        setLayout(server);
        try { localStorage.setItem(LS, JSON.stringify(server)); } catch { /* ignore */ }
      } else if (server && !blank(local)) {
        save(local);
      }
    }).catch(() => {}).finally(() => { ready.current = true; });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function save(l: Layout) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      fetch('/api/layout', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(l) }).catch(() => {});
    }, 700);
  }

  const update = useCallback((fn: (l: Layout) => Layout) => {
    setLayout((prev) => {
      const next = fn(prev);
      try { localStorage.setItem(LS, JSON.stringify(next)); } catch { /* ignore */ }
      if (ready.current) save(next);
      return next;
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <LayoutCtx.Provider value={{ layout, update }}>{children}</LayoutCtx.Provider>;
}

export function useTableLayout(id: string): [TableLayout, (fn: (t: TableLayout) => TableLayout) => void] {
  const { layout, update } = useContext(LayoutCtx);
  const t = layout.tables?.[id] || {};
  const set = useCallback((fn: (t: TableLayout) => TableLayout) => update((l) => ({ ...l, tables: { ...(l.tables || {}), [id]: fn(l.tables?.[id] || {}) } })), [id, update]);
  return [t, set];
}

export function useTabOrder(): [string[] | undefined, (tabs: string[] | undefined) => void] {
  const { layout, update } = useContext(LayoutCtx);
  return [layout.tabs, (tabs) => update((l) => ({ ...l, tabs }))];
}

// Drag to reorder with a finger or a mouse. The grip gets touch-action:none so the page doesn't
// scroll while you drag; anything else still scrolls normally.
export function useDragOrder(scope: string, onDrop: (from: string, to: string) => void, scroller?: React.RefObject<HTMLElement | null>) {
  const [dragK, setDragK] = useState<string | null>(null);
  const [overK, setOverK] = useState<string | null>(null);
  const cur = useRef<{ k: string; over: string | null } | null>(null);
  const attr = (k: string) => ({ 'data-dk': scope + '|' + k });
  const find = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest('[data-dk]');
    const v = el?.getAttribute('data-dk') || '';
    return v.startsWith(scope + '|') ? v.slice(scope.length + 1) : null;
  };
  const grip = (k: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* ignore */ }
      cur.current = { k, over: k };
      setDragK(k); setOverK(k);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!cur.current) return;
      const s = scroller?.current;
      if (s) {
        const r = s.getBoundingClientRect();
        if (e.clientX < r.left + 40) s.scrollLeft -= 14;
        else if (e.clientX > r.right - 40) s.scrollLeft += 14;
      }
      const o = find(e.clientX, e.clientY);
      if (o && o !== cur.current.over) { cur.current.over = o; setOverK(o); }
    },
    onPointerUp: () => {
      const c = cur.current;
      cur.current = null;
      setDragK(null); setOverK(null);
      if (c && c.over && c.over !== c.k) onDrop(c.k, c.over);
    },
    onPointerCancel: () => { cur.current = null; setDragK(null); setOverK(null); },
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
  });
  return { attr, grip, dragK, overK };
}
