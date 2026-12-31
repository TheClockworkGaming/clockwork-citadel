create table if not exists stock_deletions (
  source_buy_id text not null,
  source_line_key text not null,
  deleted_at timestamptz not null default now(),
  primary key (source_buy_id, source_line_key)
);
