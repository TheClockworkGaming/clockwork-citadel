create table if not exists price_sync_daily_locks (
  sync_date_et text primary key,
  status text not null,
  trigger text not null default 'auto',
  reason text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
