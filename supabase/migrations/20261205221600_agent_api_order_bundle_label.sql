create or replace function public.api_place_agent_order(
  p_agent_id uuid,
  p_package_id uuid,
  p_recipient_number text
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  pkg public.packages%rowtype;
  agent public.profiles%rowtype;
  amount numeric(10,2);
  custom_price numeric(12,2);
  new_order public.orders%rowtype;
  code text;
begin
  select * into agent from public.profiles where id = p_agent_id;
  if not found then
    raise exception 'Agent not found';
  end if;
  if coalesce(agent.blocked, false) then
    raise exception 'This account has been blocked';
  end if;
  if agent.role not in ('agent', 'admin') then
    raise exception 'Only agents can place API orders';
  end if;

  perform public.assert_packages_available();

  select * into pkg from public.packages where id = p_package_id and active = true;
  if not found then
    raise exception 'Package not found';
  end if;

  select ucp.agent_price into custom_price
  from public.user_custom_prices ucp
  where ucp.user_id = p_agent_id and ucp.package_id = pkg.id;

  amount := coalesce(custom_price, pkg.agent_price);
  code := 'DL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.orders (
    order_code, buyer_id, agent_store_id, package_id, network, gb, size_gb_text,
    recipient_number, amount_paid, retail_price, pricing_tier,
    payment_method, payment_status, delivery_status
  ) values (
    code,
    p_agent_id,
    null,
    pkg.id,
    pkg.network,
    pkg.gb,
    pkg.size_gb_text,
    p_recipient_number,
    amount,
    pkg.retail_price,
    'agent',
    'api',
    'paid',
    'processing'
  )
  returning * into new_order;

  return new_order;
end;
$$;

grant execute on function public.api_place_agent_order(uuid, uuid, text) to service_role;
