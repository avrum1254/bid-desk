import { NextResponse } from 'next/server';
import { AgentCentralError } from './agentcentral';

export function fail(e: unknown) {
  console.error('bid-desk error:', (e as any)?.code || '', String((e as Error)?.message || e).slice(0, 500));
  if (e instanceof AgentCentralError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.code === 'wrong_profile' ? 409 : 502 });
  const msg = (e as Error)?.message || 'Something went wrong.';
  return NextResponse.json({ error: { code: 'server_error', message: msg } }, { status: 500 });
}
