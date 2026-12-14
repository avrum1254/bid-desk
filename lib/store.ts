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

export const hasStore = () => redis() != null;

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
  const r = redis();
  if (r) await r.set(SETTINGS_KEY, c);
  else (await cookies()).set(SETTINGS_COOKIE, JSON.stringify(c), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365 });
  return c;
}

export type HistoryEntry = {
  at: string;
  ok: number;
  failed: number;
  changes: { id: string; type: string; text: string; from: number | null; to: number; result: string }[];
};

export async function addHistory(h: HistoryEntry) {
  const r = redis();
  if (!r) return;
  await r.lpush(HISTORY_KEY, JSON.stringify(h));
  await r.ltrim(HISTORY_KEY, 0, 199);
}

export async function readHistory(): Promise<HistoryEntry[] | null> {
  const r = redis();
  if (!r) return null;
  const list = await r.lrange(HISTORY_KEY, 0, 49);
  return list.map((x) => (typeof x === 'string' ? JSON.parse(x) : x) as HistoryEntry);
}
