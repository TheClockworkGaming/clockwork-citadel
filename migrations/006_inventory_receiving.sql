create table if not exists stock_items (
  id text primary key,
  name text not null,
  prefix text not null default '',
  category text not null,
  status text not null default 'in_stock',
  qty integer not null default 1,
  condition text not null default '',
  finish text not null default '',
  set_name text not null default '',
  collector_number text not null default '',
  barcode text not null default '',
  buy_market numeric(12, 2) not null default 0,
  cost_paid numeric(12, 2) not null default 0,
  current_market numeric(12, 2) not null default 0,
  intake_at timestamptz not null default now(),
  sold_at timestamptz,
  sold_price numeric(12, 2),
  source_buy_id text,
  payload jsonb not null default '{}'::jsonb
);

create index if not exists stock_items_status_idx on stock_items (status, intake_at desc);

create table if not exists purchase_orders (
  id text primary key,
  supplier text not null default '',
  status text not null default 'Draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{"lines":[]}'::jsonb
);

create table if not exists receiving_sessions (
  id text primary key,
  created_at timestamptz not null default now(),
  supplier text not null default '',
  po_id text not null default '',
  item_count integer not null default 0,
  total_cost numeric(12, 2) not null default 0,
  payload jsonb not null default '{"lines":[]}'::jsonb
);

create table if not exists tcg_sales (
  id text primary key,
  stock_id text not null,
  sold_at timestamptz not null default now(),
  sale_price numeric(12, 2) not null default 0,
  cost numeric(12, 2) not null default 0,
  profit numeric(12, 2) not null default 0,
  payload jsonb not null default '{}'::jsonb
);
