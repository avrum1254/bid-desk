-- Bid desk storage. Run once in the Supabase SQL editor.
-- Row level security is on with no policies, so only the server-side service role key can read or write.

create table if not exists public.biddesk_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.biddesk_history (
  id bigserial primary key,
  at timestamptz not null default now(),
  entry jsonb not null
);

create index if not exists biddesk_history_at on public.biddesk_history (at desc);

alter table public.biddesk_kv enable row level security;
alter table public.biddesk_history enable row level security;
