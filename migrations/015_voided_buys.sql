alter table buys add column if not exists voided_at timestamptz;

create index if not exists buys_voided_at_idx on buys (voided_at);
