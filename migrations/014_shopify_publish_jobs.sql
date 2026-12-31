create table if not exists shopify_publish_jobs (
  id text primary key,
  buy_id text not null,
  line_id text not null,
  sku text,
  shopify_product_id text,
  shopify_variant_id text,
  shopify_inventory_item_id text,
  stage text not null default 'queued',
  status text not null default 'queued',
  attempts integer not null default 0,
  next_retry_at timestamptz,
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (buy_id, line_id)
);

create index if not exists shopify_publish_jobs_claim_idx
  on shopify_publish_jobs (status, next_retry_at, lease_expires_at, created_at);

create index if not exists shopify_publish_jobs_sku_idx
  on shopify_publish_jobs (sku, status);
