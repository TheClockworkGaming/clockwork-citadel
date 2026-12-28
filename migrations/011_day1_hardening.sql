alter table buys add column if not exists idempotency_key text;
create unique index if not exists buys_idempotency_key_uidx on buys (idempotency_key) where idempotency_key is not null;

alter table stock_items add column if not exists variant_id text;
create index if not exists stock_items_variant_status_idx on stock_items (variant_id, status);
create index if not exists stock_items_source_buy_idx on stock_items (source_buy_id);
