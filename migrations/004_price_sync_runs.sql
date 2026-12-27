create table if not exists price_sync_runs (
  id text primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  trigger text not null,
  status text not null,
  checked_count integer not null default 0,
  updated_count integer not null default 0,
  unchanged_count integer not null default 0,
  skipped_out_of_stock_count integer not null default 0,
  error_count integer not null default 0,
  changes jsonb not null default '[]'::jsonb,
  errors jsonb not null default '[]'::jsonb
);

create index if not exists price_sync_runs_started_at_idx on price_sync_runs (started_at desc);
