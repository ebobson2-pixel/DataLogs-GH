alter table public.packages
  add column if not exists cost_price numeric(10,2) not null default 0
    check (cost_price >= 0);
