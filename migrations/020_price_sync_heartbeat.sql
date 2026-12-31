alter table price_sync_daily_locks add column if not exists heartbeat_at timestamptz;
