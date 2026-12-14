import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { env, optionalEnv } from './env';

// Talks to agentcentral's MCP server from the backend only. The key never reaches the phone.
const MCP_URL = 'https://mcp.agentcentral.to/mcp';

export class AgentCentralError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${env('AGENT_CENTRAL_API_KEY')}` } },
  });
  const client = new Client({ name: 'bid-desk', version: '0.1.0' });
  try {
    await client.connect(transport);
  } catch (e) {
    throw new AgentCentralError('connect_failed', "Couldn't reach agentcentral. Check AGENT_CENTRAL_API_KEY in Vercel. " + String((e as Error).message || ''));
  }
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

function parse(result: unknown): any {
  const r = result as { isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[] };
  const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('');
  if (r.isError) throw new AgentCentralError('tool_error', text || 'agentcentral reported an error.');
  if (r.structuredContent) return r.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

export async function callTools(calls: { name: string; args: Record<string, unknown> }[], at = 4): Promise<any[]> {
  return withClient(async (c) => {
    const out: any[] = [];
    // Run a few at a time to stay inside agentcentral's rate limits.
    for (let i = 0; i < calls.length; i += at) {
      const batch = calls.slice(i, i + at);
      const res = await Promise.all(batch.map((x) => c.callTool({ name: x.name, arguments: x.args }).then(parse)));
      out.push(...res);
    }
    return out;
  });
}

export async function callTool(name: string, args: Record<string, unknown>): Promise<any> {
  return (await callTools([{ name, args }]))[0];
}

// Refuses to work if the key points at an ad account other than the allowed one.
export async function checkProfile(): Promise<string> {
  const allowed = optionalEnv('ALLOWED_ADS_PROFILE_ID');
  const info = await callTool('get_account_info', {});
  const ids: string[] = (info?.amazon_ads?.enabled_profile_ids || []).map(String);
  const def = String(info?.amazon_ads?.default_profile_id || ids[0] || '');
  if (allowed && (ids.length !== 1 || def !== allowed)) {
    throw new AgentCentralError('wrong_profile', `This agentcentral key points at Ads profile ${ids.join(', ') || 'unknown'}, not the allowed ${allowed}. Nothing was read or changed.`);
  }
  return def;
}
