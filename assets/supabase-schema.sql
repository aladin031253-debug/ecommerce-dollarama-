-- DOLLARAMA demo backend (Supabase)
-- Run this in Supabase SQL Editor (as-is).

create table if not exists public.kv_store (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now()
);

-- Required for anon/authenticated access via Supabase API
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.kv_store to anon, authenticated;

alter table public.kv_store enable row level security;

-- DEMO POLICIES (public). For production, restrict these.
drop policy if exists "demo read kv_store" on public.kv_store;
drop policy if exists "demo insert kv_store" on public.kv_store;
drop policy if exists "demo update kv_store" on public.kv_store;
drop policy if exists "demo delete kv_store" on public.kv_store;

create policy "demo read kv_store" on public.kv_store
for select to anon, authenticated
using (true);

create policy "demo insert kv_store" on public.kv_store
for insert to anon, authenticated
with check (true);

create policy "demo update kv_store" on public.kv_store
for update to anon, authenticated
using (true)
with check (true);

create policy "demo delete kv_store" on public.kv_store
for delete to anon, authenticated
using (true);

-- Enable realtime (optional but recommended for admin live updates)
do $$
begin
  alter publication supabase_realtime add table public.kv_store;
exception when others then
  null;
end $$;
