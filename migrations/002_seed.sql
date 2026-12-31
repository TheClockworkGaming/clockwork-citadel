insert into inventory (variant_id, qty) values
  ('MTG-580212-NORMAL', 3),
  ('MTG-580212-FOIL', 1),
  ('PKMN-520199-HOLO', 2),
  ('PKMN-610238-ALTART', 1),
  ('OP-801003-ALTART', 2),
  ('RB-901102-FOIL', 3),
  ('LOR-701023-FOIL', 2),
  ('MTG-286-NORMAL', 1)
on conflict (variant_id) do nothing;

insert into sealed_inventory (sku, qty) values
  ('PKMN-SSP-ETB', 1),
  ('MTG-FDN-PLAY', 2),
  ('RB-OGN-BB', 1)
on conflict (sku) do nothing;

insert into settings (key, value) values
  ('new_set_pause', 'false'::jsonb),
  ('catalog_mode', '"sample"'::jsonb)
on conflict (key) do nothing;
