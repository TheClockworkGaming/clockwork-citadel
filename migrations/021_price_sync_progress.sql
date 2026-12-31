create table if not exists price_sync_progress (
  sync_date_et text primary key,
  run_id text not null,
  cursor integer not null default 0,
  attempts integer not null default 0,
  tracked jsonb not null default '[]'::jsonb,
  run jsonb not null default '{}'::jsonb,
  last_error text,
  updated_at timestamptz not null default now()
);
