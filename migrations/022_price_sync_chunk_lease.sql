alter table price_sync_progress add column if not exists lease_until timestamptz;
alter table price_sync_progress add column if not exists lease_owner text;
