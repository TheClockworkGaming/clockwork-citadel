alter table stock_items add column if not exists shopify_product_id text;
alter table stock_items add column if not exists shopify_variant_id text;
alter table stock_items add column if not exists shopify_inventory_item_id text;
alter table stock_items add column if not exists listed_at timestamptz;
alter table stock_items add column if not exists pulled_at timestamptz;
alter table stock_items add column if not exists pull_batch_id text;

create table if not exists pull_batches (
  id text primary key,
  created_at timestamptz not null default now(),
  item_count integer not null default 0,
  total_value numeric(12, 2) not null default 0,
  dry_run boolean not null default false,
  payload jsonb not null default '{"items":[]}'::jsonb
);

create index if not exists pull_batches_created_idx on pull_batches (created_at desc);
