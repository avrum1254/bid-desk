import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';

// Sends anyone without a valid login cookie to the login screen.
export async function proxy(req: NextRequest) {
  const token = req.cookies.get('bd_session')?.value;
  let ok = false;
  if (token && process.env.SESSION_SECRET) {
    try {
      await jwtVerify(token, new TextEncoder().encode(process.env.SESSION_SECRET), { algorithms: ['HS256'] });
      ok = true;
    } catch {}
  }
  if (ok) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ error: { code: 'unauthorized', message: 'Please sign in again.' } }, { status: 401 });
  }
  return NextResponse.redirect(new URL('/login', req.url));
}

export const config = {
  matcher: ['/((?!login|api/login|api/diag|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest).*)'],
};
