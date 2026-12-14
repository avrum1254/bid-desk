import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/guard';
import { readHistory } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const deny = await requireSession();
  if (deny) return deny;
  return NextResponse.json({ history: await readHistory() });
}
