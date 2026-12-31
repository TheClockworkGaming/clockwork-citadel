alter table shopify_sales_sync add column if not exists last_error text;
alter table shopify_sales_sync add column if not exists cursor_line integer not null default 0;
alter table shopify_sales_sync add column if not exists lease_until timestamptz;
