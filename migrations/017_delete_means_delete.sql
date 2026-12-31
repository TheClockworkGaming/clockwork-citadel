alter table pending_shopify_unlists
  alter column empty_action set default 'delete';

update pending_shopify_unlists
set empty_action = 'delete'
where resolved_at is null
  and empty_action = 'draft';
