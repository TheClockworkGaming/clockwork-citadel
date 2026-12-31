create table if not exists audit_log (
  id text primary key,
  created_at timestamptz not null default now(),
  actor text not null default '',
  action text not null,
  detail text not null default ''
);

create index if not exists audit_log_created_at_idx on audit_log (created_at desc);

create table if not exists backups (
  id text primary key,
  created_at timestamptz not null default now(),
  kind text not null default 'manual',
  payload jsonb not null
);
