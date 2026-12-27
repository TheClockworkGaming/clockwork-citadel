create table if not exists live_variants (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);
