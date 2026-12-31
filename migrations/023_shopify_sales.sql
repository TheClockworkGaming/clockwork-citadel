alter table stock_items add column if not exists sale_order_name text;
alter table stock_items add column if not exists sale_line_id text;

create table if not exists shopify_sale_lines (
  order_id text not null,
  line_id text not null,
  order_name text not null,
  sold_at timestamptz not null,
  sku text,
  barcode text,
  title text not null default '',
  quantity integer not null default 1,
  unit_price numeric(12, 2) not null default 0,
  status text not null,
  stock_ids jsonb not null default '[]'::jsonb,
  note text,
  primary key (order_id, line_id)
);

create table if not exists shopify_sales_sync (
  id text primary key,
  last_order_name text,
  last_order_id text,
  last_synced_at timestamptz,
  unmatched jsonb not null default '[]'::jsonb
);
