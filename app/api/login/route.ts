import { NextResponse } from 'next/server';
import { timingSafeEqual, createHash } from 'node:crypto';
import { createSession, sessionCookie } from '@/lib/session';
import { env } from '@/lib/env';
import { sameOrigin } from '@/lib/guard';

const hash = (s: string) => createHash('sha256').update(s).digest();

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Wrong origin.' } }, { status: 403 });
  let password = '';
  try {
    password = String((await req.json())?.password ?? '');
  } catch {}
  // Slow every attempt down a little to make guessing expensive.
  await new Promise((r) => setTimeout(r, 600));
  const ok = password.length > 0 && timingSafeEqual(hash(password), hash(env('APP_PASSWORD')));
  if (!ok) return NextResponse.json({ error: { code: 'bad_password', message: "That password didn't work." } }, { status: 401 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie(await createSession()));
  return res;
}
