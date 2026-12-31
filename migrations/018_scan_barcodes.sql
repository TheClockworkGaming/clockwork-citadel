create sequence if not exists stock_scan_code_seq as bigint start with 10000001 increment by 1;

alter table stock_items add column if not exists scan_code text;
alter table stock_items add column if not exists scan_code_synced_at timestamptz;

update stock_items
set scan_code = lpad(nextval('stock_scan_code_seq')::text, 8, '0')
where scan_code is null or scan_code = '';

create unique index if not exists stock_items_scan_code_uidx on stock_items (scan_code);
