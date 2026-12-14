-- Bid desk storage. Row level security is on with no policies, so tables can't be read or written directly.
-- The app reaches them only through the functions below, which check the app's own secret
-- (BIDDESK_DB_SECRET in Vercel). Only its SHA-256 hash is kept here.

create extension if not exists pgcrypto with schema extensions;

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

create table if not exists public.biddesk_secret (id int primary key check (id = 1), hash text not null);

alter table public.biddesk_kv enable row level security;
alter table public.biddesk_history enable row level security;
alter table public.biddesk_secret enable row level security;
revoke all on public.biddesk_kv, public.biddesk_history, public.biddesk_secret from anon, authenticated;

create or replace function public.biddesk_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biddesk_secret s where s.hash = encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex'));
$$;

create or replace function public.biddesk_get(p_secret text, p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.biddesk_ok(p_secret) then raise exception 'not allowed'; end if;
  return (select value from public.biddesk_kv where key = p_key);
end $$;

create or replace function public.biddesk_put(p_secret text, p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.biddesk_ok(p_secret) then raise exception 'not allowed'; end if;
  insert into public.biddesk_kv (key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

create or replace function public.biddesk_hist_add(p_secret text, p_at timestamptz, p_entry jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.biddesk_ok(p_secret) then raise exception 'not allowed'; end if;
  insert into public.biddesk_history (at, entry) values (coalesce(p_at, now()), p_entry);
end $$;

create or replace function public.biddesk_hist_list(p_secret text, p_limit int) returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.biddesk_ok(p_secret) then raise exception 'not allowed'; end if;
  return query select entry from public.biddesk_history order by at desc limit least(greatest(coalesce(p_limit, 50), 1), 200);
end $$;

revoke all on function public.biddesk_ok(text) from public, anon, authenticated;
revoke all on function public.biddesk_get(text, text), public.biddesk_put(text, text, jsonb), public.biddesk_hist_add(text, timestamptz, jsonb), public.biddesk_hist_list(text, int) from public;
grant execute on function public.biddesk_get(text, text), public.biddesk_put(text, text, jsonb), public.biddesk_hist_add(text, timestamptz, jsonb), public.biddesk_hist_list(text, int) to anon;

-- Set once (the hash of BIDDESK_DB_SECRET):
-- insert into public.biddesk_secret (id, hash) values (1, '<sha256 hex>') on conflict (id) do update set hash = excluded.hash;
