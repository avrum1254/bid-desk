// Server-only settings, read from environment variables set in Vercel.
export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. Add it in Vercel > Project > Settings > Environment Variables.`);
  return v;
}

export function optionalEnv(name: string): string | null {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : null;
}
