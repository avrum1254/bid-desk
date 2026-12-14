export const usd = (n: number | null | undefined, d = 2) => (n == null || !Number.isFinite(n) ? '-' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pc = (n: number | null | undefined, d = 1) => (n == null || !Number.isFinite(n) ? '-' : n.toFixed(d) + '%');
export const int = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '-' : Math.round(n).toLocaleString('en-US'));
export const num2 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '-' : n.toFixed(2));
export const numOrNull = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export function laYesterday() {
  const la = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  return new Date(Date.UTC(la.getFullYear(), la.getMonth(), la.getDate() - 1));
}
export function rangeOf(days: number) {
  const end = laYesterday();
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { start: ymd(start), end: ymd(end) };
}

export type QChange =
  | { kind: 'bid'; type: 'keyword' | 'target'; id: string; bid: number }
  | { kind: 'state'; type: 'keyword' | 'target' | 'campaign'; id: string; state: 'ENABLED' | 'PAUSED' }
  | { kind: 'budget'; type: 'campaign'; id: string; budget: number }
  | { kind: 'placement'; type: 'campaign'; id: string; placement: 'PLACEMENT_TOP' | 'PLACEMENT_PRODUCT_PAGE' | 'PLACEMENT_REST_OF_SEARCH'; pct: number }
  | { kind: 'keyword'; type: 'adgroup'; id: string; campaignId: string; text: string; match: 'EXACT' | 'PHRASE' | 'BROAD'; bid: number }
  | { kind: 'negative'; type: 'campaign'; id: string; text: string; match: 'NEGATIVE_EXACT' | 'NEGATIVE_PHRASE' };
export type QItem = { c: QChange; text: string; what: string; from: string; to: string };
export const qkey = (c: QChange) =>
  c.kind === 'placement' ? `placement:${c.id}:${c.placement}` : c.kind === 'keyword' || c.kind === 'negative' ? `${c.kind}:${c.id}:${c.match}:${c.text.replace(/\s+/g, ' ').trim().toLowerCase()}` : `${c.kind}:${c.id}`;
