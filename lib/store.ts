import { Redis } from '@upstash/redis';
import { cookies } from 'next/headers';
import { optionalEnv } from './env';
import type { Settings } from './logic';
import { cleanLayout, type Layout } from './sheet';

const SETTINGS_KEY = 'biddesk:settings';
const HISTORY_KEY = 'biddesk:history';
const SETTINGS_COOKIE = 'bd_settings';

function redis(): Redis | null {
  const url = optionalEnv('KV_REST_API_URL') || optionalEnv('UPSTASH_REDIS_REST_URL');
  const token = optionalEnv('KV_REST_API_TOKEN') || optionalEnv('UPSTASH_REDIS_REST_TOKEN');
  return url && token ? new Redis({ url, token }) : null;
}

// Supabase, if set, is used first. Its tables are locked; the app reaches them only through
// functions that check Bid desk's own secret (see supabase/schema.sql).
function supa(): { url: string; key: string; secret: string } | null {
  const url = optionalEnv('SUPABASE_URL') || optionalEnv('NEXT_PUBLIC_SUPABASE_URL');
  const key = optionalEnv('SUPABASE_PUBLISHABLE_KEY') || optionalEnv('SUPABASE_ANON_KEY');
  const secret = optionalEnv('BIDDESK_DB_SECRET');
  return url && key && secret ? { url: url.replace(/\/$/, ''), key, secret } : null;
}

async function rpc(fn: string, args: Record<string, unknown>) {
  const c = supa()!;
  const r = await fetch(`${c.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { apikey: c.key, 'content-type': 'application/json' },
    body: JSON.stringify({ p_secret: c.secret, ...args }),
  });
  if (!r.ok) throw new Error(`Saving failed (storage ${r.status}). Try again in a moment.`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

export const hasStore = () => supa() != null || redis() != null;

const empty = (): Settings => ({ products: {}, rules: {} });

function clean(s: any): Settings {
  const out = empty();
  if (s && typeof s === 'object') {
    for (const [a, v] of Object.entries(s.products || {})) {
      if (!/^[A-Z0-9]{10}$/.test(a) || typeof v !== 'object' || !v) continue;
      const p = v as any;
      out.products[a] = {
        margin: numOrNull(p.margin, -100, 100),
        target: numOrNull(p.target, -100, 100),
        cogs: numOrNull(p.cogs, 0, 10000),
        fees: numOrNull(p.fees, 0, 10000),
        price: numOrNull(p.price, 0.01, 10000),
        targetTacos: numOrNull(p.targetTacos, 0, 100),
      };
    }
    const r = s.rules || {};
    out.rules = {
      days: numOrNull(r.days, 1, 60),
      minClicks: numOrNull(r.minClicks, 0, 10000),
      maxUp: numOrNull(r.maxUp, 0, 500),
      maxDown: numOrNull(r.maxDown, 0, 99),
      minBid: numOrNull(r.minBid, 0.02, 100),
      maxBid: numOrNull(r.maxBid, 0.02, 100),
      targetMargin: numOrNull(r.targetMargin, -100, 100),
      targetAcos: numOrNull(r.targetAcos, 0, 1000),
      targetTacos: numOrNull(r.targetTacos, 0, 1000),
      targetCpc: numOrNull(r.targetCpc, 0.02, 100),
    };
  }
  return out;
}

function numOrNull(v: unknown, lo: number, hi: number): number | null {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
}

export async function readSettings(): Promise<Settings> {
  if (supa()) {
    const v = await rpc('biddesk_get', { p_key: 'settings' });
    if (v != null) return clean(v);
    // First read after switching to Supabase: carry over what this phone had saved.
    const raw = (await cookies()).get(SETTINGS_COOKIE)?.value;
    if (!raw) return empty();
    try {
      const c = clean(JSON.parse(raw));
      await rpc('biddesk_put', { p_key: 'settings', p_value: c });
      return c;
    } catch {
      return empty();
    }
  }
  const r = redis();
  if (r) return clean(await r.get(SETTINGS_KEY));
  const raw = (await cookies()).get(SETTINGS_COOKIE)?.value;
  try {
    return clean(raw ? JSON.parse(raw) : null);
  } catch {
    return empty();
  }
}

export async function writeSettings(s: unknown): Promise<Settings> {
  const c = clean(s);
  if (supa()) {
    await rpc('biddesk_put', { p_key: 'settings', p_value: c });
    return c;
  }
  const r = redis();
  if (r) await r.set(SETTINGS_KEY, c);
  else (await cookies()).set(SETTINGS_COOKIE, JSON.stringify(c), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365 });
  return c;
}

export type HistoryEntry = {
  at: string;
  ok: number;
  failed: number;
  changes: { key?: string; id: string; kind?: string; type: string; text: string; from: number | string | null; to: number | string; result: string }[];
};

export async function addHistory(h: HistoryEntry) {
  if (supa()) {
    await rpc('biddesk_hist_add', { p_at: h.at, p_entry: h });
    return;
  }
  const r = redis();
  if (!r) return;
  await r.lpush(HISTORY_KEY, JSON.stringify(h));
  await r.ltrim(HISTORY_KEY, 0, 199);
}

export async function readHistory(): Promise<HistoryEntry[] | null> {
  if (supa()) {
    const rows = await rpc('biddesk_hist_list', { p_limit: 50 });
    return (rows || []).map((x: any) => (x && x.biddesk_hist_list ? x.biddesk_hist_list : x) as HistoryEntry);
  }
  const r = redis();
  if (!r) return null;
  const list = await r.lrange(HISTORY_KEY, 0, 49);
  return list.map((x) => (typeof x === 'string' ? JSON.parse(x) : x) as HistoryEntry);
}

// Setup check: writes a timestamp under its own key and reads it back. Touches no settings.
export async function storeCheck() {
  if (!supa()) return { kind: redis() ? 'redis' : 'cookie' };
  const at = new Date().toISOString();
  await rpc('biddesk_put', { p_key: 'diag', p_value: { at } });
  const v = await rpc('biddesk_get', { p_key: 'diag' });
  const s = await rpc('biddesk_get', { p_key: 'settings' });
  return { kind: 'supabase', roundTrip: v?.at === at, settingsSaved: s != null, productsWithCogs: s ? Object.values(s.products || {}).filter((p: any) => p?.cogs != null).length : 0 };
}

// Table and tab layout (column order, hidden columns, sort, filters). Saved in Supabase so it
// follows you between phone and computer; with no store set up, the browser keeps it.
export async function readLayout(): Promise<Layout | null> {
  if (supa()) return cleanLayout(await rpc('biddesk_get', { p_key: 'layout' }));
  const r = redis();
  if (r) return cleanLayout(await r.get('biddesk:layout'));
  return null;
}

export async function writeLayout(x: unknown): Promise<Layout | null> {
  const raw = JSON.stringify(x ?? null);
  if (raw.length > 200_000) throw new Error('That layout is too big to save.');
  const c = cleanLayout(x);
  if (supa()) { await rpc('biddesk_put', { p_key: 'layout', p_value: c }); return c; }
  const r = redis();
  if (r) { await r.set('biddesk:layout', c); return c; }
  return null;
}
