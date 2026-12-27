create table if not exists inventory (
  variant_id text primary key,
  qty integer not null default 0
);

create table if not exists sealed_inventory (
  sku text primary key,
  qty integer not null default 0
);

create table if not exists buys (
  id text primary key,
  created_at timestamptz not null default now(),
  payout_mode text not null,
  payout_total numeric(12, 2) not null,
  cash_total numeric(12, 2) not null,
  credit_total numeric(12, 2) not null,
  customer_name text not null default '',
  customer_phone text not null default '',
  customer_email text not null default '',
  under_18 boolean not null default false,
  owner_approval boolean not null default false,
  agreement_required boolean not null default false,
  payload jsonb not null
);

create table if not exists price_cache (
  id text primary key,
  fetched_at timestamptz not null default now(),
  payload jsonb not null
);

create table if not exists settings (
  key text primary key,
  value jsonb not null
);

create index if not exists buys_created_at_idx on buys (created_at desc);
