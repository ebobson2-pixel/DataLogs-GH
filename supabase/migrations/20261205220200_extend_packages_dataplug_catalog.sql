alter table public.packages
  drop constraint if exists packages_network_check,
  add constraint packages_network_check
    check (network in ('mtn', 'airteltigo', 'telecel', 'mtn_express', 'mashup', 'mtn_special', 'telecel_special', 'atbigtime')),
  add column if not exists size_gb_text text;
