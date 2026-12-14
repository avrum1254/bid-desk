import { validBid } from './logic';
import type { Update } from './ads';

export function parseUpdates(body: any): Update[] | string {
  const list = Array.isArray(body?.updates) ? body.updates : null;
  if (!list || !list.length) return 'No changes were sent.';
  if (list.length > 300) return 'Send 300 changes or fewer at a time.';
  const seen = new Set<string>();
  const out: Update[] = [];
  for (const u of list) {
    const id = String(u?.id ?? '');
    const type = u?.type === 'target' ? 'target' : u?.type === 'keyword' ? 'keyword' : null;
    const bid = Number(u?.bid);
    if (!/^\d{1,30}$/.test(id) || !type) return 'One of the changes has a bad id.';
    if (!validBid(bid)) return `Bid ${u?.bid} is outside $0.02 to $100 or has more than 2 decimals.`;
    if (seen.has(id)) return 'The same keyword appears twice.';
    seen.add(id);
    out.push({ id, type, bid });
  }
  return out;
}
