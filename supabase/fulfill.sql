-- SwiftData provider fulfillment fields on orders

alter table public.orders
  add column if not exists provider_ref text,
  add column if not exists provider_status text,
  add column if not exists provider_network text,
  add column if not exists provider_error text,
  add column if not exists fail_reason text,
  add column if not exists retryable boolean not null default false,
  add column if not exists retry_count int not null default 0,
  add column if not exists last_retry_at timestamptz,
  add column if not exists size_gb_text text;

create or replace function public.set_order_size_gb_text_from_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  payment_ref text;
begin
  if nullif(btrim(new.size_gb_text), '') is not null then
    return new;
  end if;

  payment_ref := to_jsonb(new)->>'payment_reference';
  if payment_ref is not null then
    select nullif(btrim(metadata->>'size_gb_text'), '')
      into new.size_gb_text
    from public.payments
    where reference = payment_ref;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_size_gb_text_from_payment on public.orders;
create trigger orders_size_gb_text_from_payment
before insert on public.orders
for each row execute function public.set_order_size_gb_text_from_payment();

create index if not exists orders_retryable_idx
  on public.orders (retryable, fail_reason)
  where retryable = true;

create index if not exists orders_provider_ref_idx
  on public.orders (provider_ref)
  where provider_ref is not null;
