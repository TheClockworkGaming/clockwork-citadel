alter table pending_shopify_unlists
  add column if not exists empty_action text not null default 'draft';
