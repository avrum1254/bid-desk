import { Redis } from '@upstash/redis';
import { cookies } from 'next/headers';
import { optionalEnv } from './env';
import type { Settings } from './logic';

const SETTINGS_KEY = 'biddesk:settings';
const HISTORY_KEY = 'biddesk:history';
const SETTINGS_COOKIE = 'bd_settings';

function redis(): Redis | null {
  const url = optionalEnv('KV_REST_API_URL') || optionalEnv('UPSTASH_REDIS_REST_URL');
  const token = optionalEnv('KV_REST_API_TOKEN') || optionalEnv('UPSTASH_REDIS_REST_TOKEN');
  return url && token ? new Redis({ url, token }) : null;
}

// Supabase, if set, is used first. It talks to Supabase's REST API with a server-only key.
function supa(): { url: string; key: string } | null {
  const url = optionalEnv('SUPABASE_URL') || optionalEnv('NEXT_PUBLIC_SUPABASE_URL');
  const key = optionalEnv('SUPABASE_SERVICE_ROLE_KEY');
  return url && key ? { url: url.replace(/\/$/, ''), key } : null;
}

async function sb(path: string, init: RequestInit = {}) {
  const c = supa()!;
  const r = await fetch(`${c.url}/rest/v1/${path}`, {
    ...init,
    cache: 'no-store',
    headers: { apikey: c.key, Authorization: `Bearer ${c.key}`, 'content-type': 'application/json', ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 200)}. Check that the tables in the README exist.`);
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
    const rows = await sb(`biddesk_kv?key=eq.settings&select=value`);
    return clean(rows?.[0]?.value ?? null);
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
    await sb('biddesk_kv?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'settings', value: c }) });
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
    await sb('biddesk_history', { method: 'POST', body: JSON.stringify({ at: h.at, entry: h }) });
    return;
  }
  const r = redis();
  if (!r) return;
  await r.lpush(HISTORY_KEY, JSON.stringify(h));
  await r.ltrim(HISTORY_KEY, 0, 199);
}

export async function readHistory(): Promise<HistoryEntry[] | null> {
  if (supa()) {
    const rows = await sb('biddesk_history?select=entry&order=at.desc&limit=50');
    return (rows || []).map((x: any) => x.entry as HistoryEntry);
  }
  const r = redis();
  if (!r) return null;
  const list = await r.lrange(HISTORY_KEY, 0, 49);
  return list.map((x) => (typeof x === 'string' ? JSON.parse(x) : x) as HistoryEntry);
}
