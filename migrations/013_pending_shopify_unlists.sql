create table if not exists pending_shopify_unlists (
  id text primary key,
  buy_id text,
  sku text,
  barcode text,
  shopify_product_id text,
  shopify_inventory_item_id text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  resolved_at timestamptz,
  last_error text
);

create index if not exists pending_shopify_unlists_unresolved_idx
  on pending_shopify_unlists (resolved_at, created_at);

create index if not exists pending_shopify_unlists_match_idx
  on pending_shopify_unlists (sku, barcode, buy_id);
