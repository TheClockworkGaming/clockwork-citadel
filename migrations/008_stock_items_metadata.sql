alter table stock_items add column if not exists source_quote_number text;
alter table stock_items add column if not exists source_type text not null default 'quick_buy';
alter table stock_items add column if not exists payout_type text not null default 'cash';
alter table stock_items add column if not exists bought_at timestamptz;
alter table stock_items add column if not exists logged_by text not null default '';
alter table stock_items add column if not exists image_url text not null default '';
alter table stock_items add column if not exists last_priced_at timestamptz;
alter table stock_items add column if not exists source_line_key text;

create index if not exists stock_items_source_buy_idx on stock_items (source_buy_id, source_line_key);
