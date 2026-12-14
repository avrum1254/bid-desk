import { NextResponse } from 'next/server';
import { isSignedIn } from './session';

// Every API route checks the session itself, not only the proxy.
export async function requireSession(): Promise<NextResponse | null> {
  if (await isSignedIn()) return null;
  return NextResponse.json({ error: { code: 'unauthorized', message: 'Please sign in again.' } }, { status: 401 });
}

// Blocks cross-site form posts against write routes.
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}
