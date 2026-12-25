-- ============================================================================
-- DOLLARAMA — full Supabase backend schema (run in Supabase → SQL Editor)
-- ============================================================================
-- Safe to run more than once (idempotent).
--
-- WHAT THIS CREATES
--   * public.kv_store            – legacy single-key store (kept as automatic
--                                  fallback + first-run migration source)
--   * 41 section tables          – one per app section (users, orders, payouts,
--                                  returns, reviews, deposits, loans, tickets,
--                                  live chat, messages, balances, seller
--                                  catalog/coupons/spending, carts, profiles…)
--   * Row level security + grants for the anon/authenticated API roles (open
--     policies for this static-site setup; tighten them before a real production launch)
--   * updated_at triggers
--   * Realtime publication for every table (instant admin updates)
--
-- TABLE SHAPE (all section tables)
--   scope text       '' for shared/global sections, or the account email for
--                    per-account sections (localStorage "<base>@@<email>")
--   id    text       stable id of the item inside the section
--   data  jsonb      the full item JSON used by the UI
--   sort  bigint     position in the list, so ordering survives sync
--   created_at / updated_at timestamptz
--   + generated read-only columns (email, status, order_number…) extracted
--     from data so the tables are easy to browse / query in Supabase
--   PRIMARY KEY (scope, id)
--
-- HOW DEVICES USE IT
--   assets/backend.js keeps localStorage as the synchronous cache and syncs
--   each section as row-level upserts/deletes. Two devices never overwrite
--   each other's registrations or requests. Existing kv_store data is
--   migrated automatically the first time a device opens the updated site.
--   If these tables are missing, the backend falls back to kv_store sync.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 0. Shared helpers
-- ----------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. Legacy key/value store (fallback + migration source — already in use)
-- ----------------------------------------------------------------------------
create table if not exists public.kv_store (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now()
);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.kv_store to anon, authenticated;

alter table public.kv_store enable row level security;

drop policy if exists "demo read kv_store" on public.kv_store;
drop policy if exists "demo insert kv_store" on public.kv_store;
drop policy if exists "demo update kv_store" on public.kv_store;
drop policy if exists "demo delete kv_store" on public.kv_store;
drop policy if exists "public read kv_store" on public.kv_store;
drop policy if exists "public insert kv_store" on public.kv_store;
drop policy if exists "public update kv_store" on public.kv_store;
drop policy if exists "public delete kv_store" on public.kv_store;

create policy "public read kv_store" on public.kv_store
for select to anon, authenticated using (true);
create policy "public insert kv_store" on public.kv_store
for insert to anon, authenticated with check (true);
create policy "public update kv_store" on public.kv_store
for update to anon, authenticated using (true) with check (true);
create policy "public delete kv_store" on public.kv_store
for delete to anon, authenticated using (true);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'kv_store'
  ) then
    alter publication supabase_realtime add table public.kv_store;
  end if;
exception when others then null;
end $$;


-- ============================================================================
-- 2. SHARED / GLOBAL SECTION TABLES
-- ============================================================================

-- Users & customers (localStorage: dollarama-preview-registered-users)
create table if not exists public.app_users (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  full_name text generated always as (data->>'name') stored,
  role text generated always as (data->>'role') stored,
  user_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Role overrides: { "email": "seller|admin|customer" } (dollarama-preview-role-overrides)
create table if not exists public.role_overrides (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Seller application (dollarama-preview-seller-application, one document row)
create table if not exists public.seller_applications (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  store_name text generated always as (data->>'store') stored,
  app_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Orders placed by customers (dollarama-preview-all-orders)
create table if not exists public.orders (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_number text generated always as (data->>'number') stored,
  customer_email text generated always as (lower(coalesce(data->>'customerEmail', data->'customer'->>'email', ''))) stored,
  order_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Seller withdrawal requests (dollarama-preview-all-payouts)
create table if not exists public.payouts (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  store_name text generated always as (data->>'store') stored,
  payout_status text generated always as (data->>'status') stored,
  amount text generated always as (data->>'amount') stored,
  primary key (scope, id)
);

-- Return & refund requests (dollarama-preview-all-returns)
create table if not exists public.returns (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_ref text generated always as (data->>'order') stored,
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  return_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Product reviews (dollarama-preview-all-reviews)
create table if not exists public.reviews (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  product_id text generated always as (data->>'productId') stored,
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  review_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Crypto deposit requests with proof of deposit (dollarama-preview-deposit-requests)
create table if not exists public.deposit_requests (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  deposit_status text generated always as (data->>'status') stored,
  amount text generated always as (data->>'amount') stored,
  primary key (scope, id)
);

-- Seller loan requests with proof of income (dollarama-preview-loans)
create table if not exists public.loans (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  loan_status text generated always as (data->>'status') stored,
  amount text generated always as (data->>'amount') stored,
  term text generated always as (data->>'term') stored,
  primary key (scope, id)
);

-- Support tickets (dollarama-preview-tickets)
create table if not exists public.tickets (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  subject text generated always as (data->>'subject') stored,
  ticket_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Live chat messages, all threads (dollarama-preview-live-chat)
create table if not exists public.live_chat (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  thread text generated always as (data->>'thread') stored,
  sender_role text generated always as (data->>'role') stored,
  body text generated always as (data->>'body') stored,
  primary key (scope, id)
);

-- Manual balance adjustments (dollarama-preview-balance-adjustments)
create table if not exists public.balance_adjustments (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  amount text generated always as (data->>'amount') stored,
  primary key (scope, id)
);

-- Account balances: { "email": number } (dollarama-preview-balances)
create table if not exists public.balances (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Crypto networks & deposit addresses (dollarama-preview-crypto-networks)
create table if not exists public.crypto_networks (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  network_name text generated always as (data->>'name') stored,
  address text generated always as (data->>'address') stored,
  primary key (scope, id)
);

-- Cached live coin prices (dollarama-preview-coin-prices)
create table if not exists public.coin_prices (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Marketplace commission settings (dollarama-preview-commissions, id 'current')
-- and shared company dashboard config: settings, audit log, coupons,
-- categories, reports, product overrides, company password hash
-- (dollarama-preview-company-config, id 'company-config')
create table if not exists public.commissions (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Newsletter sign-ups (dollarama-preview-newsletter)
create table if not exists public.newsletter_subscribers (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Global order status overrides: { "DRM-…": "shipped" } (dollarama-preview-order-status-global)
create table if not exists public.order_status_global (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);


-- ============================================================================
-- 3. CUSTOMER / PER-ACCOUNT SECTION TABLES  (scope = account email)
-- ============================================================================

-- Shopping cart: { "productId|variant": { qty, variant } } (dollarama-preview-cart@@email)
create table if not exists public.carts (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Wishlist product ids (dollarama-preview-wishlist@@email)
create table if not exists public.wishlists (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Applied coupon code (dollarama-preview-coupon@@email)
create table if not exists public.cart_coupons (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Per-account preferences: rows id = currency | country | privacy | settings
-- (dollarama-preview-currency / -country / -privacy / -settings @@email)
create table if not exists public.user_preferences (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Customer profile document (dollarama-preview-profile@@email)
create table if not exists public.profiles (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Saved delivery addresses (dollarama-preview-addresses@@email)
create table if not exists public.addresses (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Saved payment cards (dollarama-preview-cards@@email)
create table if not exists public.cards (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- The customer's own orders (dollarama-preview-orders@@email)
create table if not exists public.customer_orders (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_number text generated always as (data->>'number') stored,
  order_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- The customer's own return requests (dollarama-preview-returns@@email)
create table if not exists public.customer_returns (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  order_ref text generated always as (data->>'order') stored,
  return_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Per-order status overrides for this account (dollarama-preview-order-status@@email)
create table if not exists public.order_status_overrides (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Customer ↔ seller messages (dollarama-preview-messages@@email)
create table if not exists public.messages (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  seller_slug text generated always as (data->>'sellerSlug') stored,
  sender_role text generated always as (data->>'role') stored,
  body text generated always as (data->>'body') stored,
  primary key (scope, id)
);

-- Customer chat section (dollarama-preview-chat@@email)
create table if not exists public.customer_chat (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- The customer's own product reviews (dollarama-preview-reviews@@email)
create table if not exists public.customer_reviews (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  product_id text generated always as (data->>'productId') stored,
  review_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- In-app notifications (dollarama-preview-notifications@@email)
create table if not exists public.notifications (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Recently viewed products (dollarama-preview-viewed@@email)
create table if not exists public.viewed_products (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Recent searches (dollarama-preview-searches@@email)
create table if not exists public.recent_searches (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);


-- ============================================================================
-- 4. SELLER SECTION TABLES  (scope = seller email)
-- ============================================================================

-- Seller product catalog / inventory (dollarama-preview-seller-catalog@@email)
create table if not exists public.seller_catalog (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  seller_email text generated always as (lower(coalesce(data->>'sellerEmail', ''))) stored,
  product_name text generated always as (data->>'name') stored,
  price text generated always as (data->>'price') stored,
  stock text generated always as (data->>'stock') stored,
  primary key (scope, id)
);

-- Seller's own withdrawal requests (dollarama-preview-seller-payouts@@email)
create table if not exists public.seller_payouts (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  payout_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Seller storefront profile (dollarama-preview-store-profile@@email)
create table if not exists public.store_profiles (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  store_name text generated always as (data->>'name') stored,
  primary key (scope, id)
);

-- Seller coupons (dollarama-preview-seller-coupons@@email)
create table if not exists public.seller_coupons (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);

-- Seller ↔ customer message threads (dollarama-preview-seller-messages@@email)
create table if not exists public.seller_messages (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  seller_slug text generated always as (data->>'sellerSlug') stored,
  sender_role text generated always as (data->>'role') stored,
  body text generated always as (data->>'body') stored,
  primary key (scope, id)
);

-- Seller crypto deposits (dollarama-preview-crypto-deposits@@email)
create table if not exists public.crypto_deposits (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text generated always as (lower(coalesce(data->>'email', ''))) stored,
  deposit_status text generated always as (data->>'status') stored,
  primary key (scope, id)
);

-- Seller stock purchases / spending (dollarama-preview-seller-spending@@email)
create table if not exists public.seller_spending (
  scope text not null default '',
  id text not null,
  data jsonb default 'null'::jsonb,
  sort bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, id)
);


-- ============================================================================
-- 5. INDEXES for the columns the admin & dashboards query most
-- ============================================================================
create index if not exists app_users_email_idx on public.app_users (email);
create index if not exists app_users_role_idx on public.app_users (role);
create index if not exists orders_number_idx on public.orders (order_number);
create index if not exists orders_status_idx on public.orders (order_status);
create index if not exists orders_email_idx on public.orders (customer_email);
create index if not exists customer_orders_number_idx on public.customer_orders (order_number);
create index if not exists payouts_status_idx on public.payouts (payout_status);
create index if not exists payouts_email_idx on public.payouts (email);
create index if not exists returns_status_idx on public.returns (return_status);
create index if not exists reviews_product_idx on public.reviews (product_id);
create index if not exists deposit_requests_status_idx on public.deposit_requests (deposit_status);
create index if not exists deposit_requests_email_idx on public.deposit_requests (email);
create index if not exists loans_email_idx on public.loans (email);
create index if not exists loans_status_idx on public.loans (loan_status);
create index if not exists tickets_status_idx on public.tickets (ticket_status);
create index if not exists tickets_email_idx on public.tickets (email);
create index if not exists live_chat_thread_idx on public.live_chat (thread);
create index if not exists balance_adjustments_email_idx on public.balance_adjustments (email);
create index if not exists seller_catalog_email_idx on public.seller_catalog (seller_email);
create index if not exists seller_catalog_scope_idx on public.seller_catalog (scope);
create index if not exists seller_payouts_scope_idx on public.seller_payouts (scope);
create index if not exists messages_scope_idx on public.messages (scope);
create index if not exists seller_messages_scope_idx on public.seller_messages (scope);
create index if not exists crypto_deposits_scope_idx on public.crypto_deposits (scope);


-- ============================================================================
-- 6. GRANTS + RLS + updated_at TRIGGERS + REALTIME for every section table
-- ============================================================================
do $$
declare
  t text;
  section_tables text[] := array[
    -- shared / global
    'app_users', 'role_overrides', 'seller_applications', 'orders', 'payouts',
    'returns', 'reviews', 'deposit_requests', 'loans', 'tickets', 'live_chat',
    'balance_adjustments', 'balances', 'crypto_networks', 'coin_prices',
    'commissions', 'newsletter_subscribers', 'order_status_global',
    -- customer / per-account
    'carts', 'wishlists', 'cart_coupons', 'user_preferences', 'profiles',
    'addresses', 'cards', 'customer_orders', 'customer_returns',
    'order_status_overrides', 'messages', 'customer_chat', 'customer_reviews',
    'notifications', 'viewed_products', 'recent_searches',
    -- seller
    'seller_catalog', 'seller_payouts', 'store_profiles', 'seller_coupons',
    'seller_messages', 'crypto_deposits', 'seller_spending'
  ];
begin
  foreach t in array section_tables loop
    -- API grants for the anon/public key (used by the static site)
    execute format('grant select, insert, update, delete on table public.%I to anon, authenticated', t);

    -- Row level security with open policies.
    -- NOTE: these are intentionally open because this static site uses the
    -- anon key without Supabase Auth. Tighten them before handling sensitive
    -- production data.
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "demo read" on public.%I', t);
    execute format('drop policy if exists "demo insert" on public.%I', t);
    execute format('drop policy if exists "demo update" on public.%I', t);
    execute format('drop policy if exists "demo delete" on public.%I', t);
    execute format('drop policy if exists "public read" on public.%I', t);
    execute format('drop policy if exists "public insert" on public.%I', t);
    execute format('drop policy if exists "public update" on public.%I', t);
    execute format('drop policy if exists "public delete" on public.%I', t);
    execute format('create policy "public read" on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "public insert" on public.%I for insert to anon, authenticated with check (true)', t);
    execute format('create policy "public update" on public.%I for update to anon, authenticated using (true) with check (true)', t);
    execute format('create policy "public delete" on public.%I for delete to anon, authenticated using (true)', t);

    -- Keep updated_at fresh on every update (used by diagnostics).
    execute format('drop trigger if exists trg_touch_updated_at on public.%I', t);
    execute format('create trigger trg_touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t);

    -- Realtime: every change is pushed to open admin/customer/seller pages.
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when others then null;
      end;
    end if;
  end loop;
end $$;

-- Make sure PostgREST sees the new tables/columns immediately.
notify pgrst, 'reload schema';


-- ============================================================================
-- 7. OPTIONAL CHECKS (run manually to verify installation)
-- ============================================================================
-- 1) All tables present (expect 42 rows: 41 section tables + kv_store):
--    select tablename from pg_tables where schemaname = 'public' order by tablename;
-- 2) Realtime publication includes every table:
--    select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by tablename;
-- 3) Policies exist:
--    select tablename, policyname from pg_policies where schemaname = 'public' order by tablename;
--
-- NOTE ON SECURITY: RLS policies allow anyone with the public anon key to
-- read and write every row. That's convenient and matches this static site,
-- but it is not suitable for sensitive production data. For production, enable
-- Supabase Auth and replace the "public *" policies with owner/admin checks
-- (e.g. auth.jwt() ->> 'email').
-- ============================================================================
