create table if not exists quotes (
  id text primary key,
  seq integer not null,
  status text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  customer_name text not null default '',
  customer_email text not null default '',
  customer_phone text not null default '',
  staff_notes text not null default '',
  payout_mode text not null default 'cash',
  payload jsonb not null
);

create index if not exists quotes_updated_at_idx on quotes (updated_at desc);

create table if not exists buylist_items (
  id text primary key,
  prefix text not null,
  name text not null,
  set_name text not null default '',
  collector_number text not null default '',
  finish text not null default 'Normal',
  market numeric(12, 2) not null default 0,
  cash_offer numeric(12, 2) not null default 0,
  credit_offer numeric(12, 2) not null default 0,
  hotlist boolean not null default false,
  added_at timestamptz not null default now(),
  payload jsonb not null
);

create index if not exists buylist_items_added_at_idx on buylist_items (added_at desc);
