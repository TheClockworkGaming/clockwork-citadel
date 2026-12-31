create table if not exists printing_scan_codes (
  printing_key text primary key,
  scan_code text not null unique
);

create table if not exists scan_code_aliases (
  alias text primary key,
  printing_key text not null,
  scan_code text not null
);

drop index if exists stock_items_scan_code_uidx;
create index if not exists stock_items_scan_code_idx on stock_items (scan_code);
