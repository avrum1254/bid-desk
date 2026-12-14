import { SignJWT, jwtVerify } from 'jose';
import { env } from './env';
import type { Update } from './ads';

// A review token proves the exact list of changes was previewed on this login.
// Apply refuses anything that doesn't match the reviewed list.
const key = () => new TextEncoder().encode(env('SESSION_SECRET') + ':review');

const canon = (u: Update[]) => JSON.stringify([...u].sort((a, b) => a.id.localeCompare(b.id)).map((x) => [x.type, x.id, x.bid.toFixed(2)]));

export async function signReview(updates: Update[], stamp: string) {
  return new SignJWT({ list: canon(updates), stamp })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(key());
}

export async function checkReview(token: string, updates: Update[]): Promise<{ ok: true; stamp: string } | { ok: false; why: string }> {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ['HS256'] });
    if (payload.list !== canon(updates)) return { ok: false, why: 'The changes differ from the ones you reviewed. Review them again.' };
    return { ok: true, stamp: String(payload.stamp) };
  } catch {
    return { ok: false, why: 'The review has expired. Review the changes again.' };
  }
}
