-- STRATOS Clothing — GCASH PAYMENT setup (run AFTER schema.sql and admin.sql)
-- Supabase dashboard > SQL Editor > New query > paste all > Run. Safe to run more than once.

-- 1) Payment columns -----------------------------------------------------------
alter table orders add column if not exists checkout_session_id text;          -- PayMongo checkout session
alter table orders add column if not exists payment_ref         text;          -- PayMongo payment id (pay_...)
alter table orders add column if not exists paid_at             timestamptz;
alter table orders add column if not exists payment_note        text;          -- flags problems (late payment, wrong amount)

-- 2) Release stock of GCash orders that were never paid (default: 30 minutes) --
create or replace function expire_unpaid_gcash_orders() returns int
language plpgsql security definer set search_path = public as $$
declare v_ids bigint[]; v_n int;
begin
  select coalesce(array_agg(id), '{}') into v_ids
    from orders
   where payment_method = 'gcash' and status = 'pending'
     and created_at < now() - interval '30 minutes';
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then return 0; end if;

  update product_variants v
     set stock = v.stock + t.qty
    from (select variant_id, sum(quantity)::int as qty
            from order_items where order_id = any(v_ids) group by variant_id) t
   where v.id = t.variant_id;

  update orders set status = 'cancelled', payment_note = 'GCash payment not completed in time'
   where id = any(v_ids);
  return v_n;
end;
$$;
revoke all on function expire_unpaid_gcash_orders() from public, anon, authenticated;
grant execute on function expire_unpaid_gcash_orders() to service_role;

-- 3) Checkout: same as before, plus the payment method ('cod' or 'gcash') ------
drop function if exists place_order(jsonb, text, text, text, text);

create or replace function place_order(
  p_items          jsonb,
  p_name           text,
  p_phone          text,
  p_address        text,
  p_city           text,
  p_payment_method text default 'cod'
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_order_id  bigint;
  v_subtotal  numeric(10,2) := 0;
  v_discount  numeric(10,2) := 0;
  v_method    text := lower(coalesce(trim(p_payment_method), 'cod'));
  r           record;
  v_var       record;
begin
  if v_uid is null then
    raise exception 'Please sign in to place an order.';
  end if;
  if v_method not in ('cod', 'gcash') then
    raise exception 'Please choose a payment method.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty.';
  end if;
  if jsonb_array_length(p_items) > 30 then
    raise exception 'Too many items in one order.';
  end if;
  if coalesce(char_length(trim(p_name)),0)    not between 2 and 100
  or coalesce(char_length(trim(p_phone)),0)   not between 7 and 20
  or coalesce(char_length(trim(p_address)),0) not between 5 and 250
  or coalesce(char_length(trim(p_city)),0)    not between 2 and 80 then
    raise exception 'Please complete your shipping details.';
  end if;

  -- give back stock held by abandoned GCash orders before checking availability
  perform expire_unpaid_gcash_orders();

  insert into orders (user_id, total, payment_method, ship_name, ship_phone, ship_address, ship_city)
  values (v_uid, 0, v_method, trim(p_name), trim(p_phone), trim(p_address), trim(p_city))
  returning id into v_order_id;

  for r in
    select (e->>'variant_id')::int as variant_id, (e->>'quantity')::int as qty
    from jsonb_array_elements(p_items) e
  loop
    if r.variant_id is null or r.qty is null or r.qty < 1 or r.qty > 10 then
      raise exception 'Invalid item in your cart.';
    end if;

    select v.id, v.stock, v.color, v.size, p.name, p.price
      into v_var
      from product_variants v
      join products p on p.id = v.product_id
     where v.id = r.variant_id and p.active
       for update of v;

    if not found then
      raise exception 'An item in your cart is no longer available.';
    end if;
    if v_var.stock < r.qty then
      raise exception 'Sorry, only % left of % (% / %).', v_var.stock, v_var.name, v_var.color, v_var.size;
    end if;

    update product_variants set stock = stock - r.qty where id = v_var.id;
    insert into order_items (order_id, variant_id, quantity, unit_price)
      values (v_order_id, v_var.id, r.qty, v_var.price);
    v_subtotal := v_subtotal + v_var.price * r.qty;
  end loop;

  -- New-member offer: 20% off the customer's first order
  if not exists (select 1 from orders where user_id = v_uid and id <> v_order_id and status <> 'cancelled') then
    v_discount := round(v_subtotal * 0.20, 2);
  end if;

  if v_method = 'gcash' and (v_subtotal - v_discount) < 20 then
    raise exception 'GCash payments must be at least PHP 20.';
  end if;

  update orders set subtotal = v_subtotal, discount = v_discount, total = v_subtotal - v_discount
   where id = v_order_id;

  return jsonb_build_object('order_id', v_order_id, 'subtotal', v_subtotal, 'discount', v_discount,
                            'total', v_subtotal - v_discount, 'payment_method', v_method);
end;
$$;

revoke all on function place_order(jsonb, text, text, text, text, text) from public, anon;
grant execute on function place_order(jsonb, text, text, text, text, text) to authenticated;

-- 4) Called ONLY by the payment server (service role) once PayMongo confirms payment
create or replace function mark_order_paid(p_order_id bigint, p_ref text, p_amount_centavos int) returns text
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  select id, status, total, payment_method into o from orders where id = p_order_id for update;
  if not found then return 'not_found'; end if;
  if o.payment_method <> 'gcash' then return 'not_gcash'; end if;
  if o.status = 'paid' then return 'already_paid'; end if;

  if p_amount_centavos is distinct from round(o.total * 100)::int then
    update orders set payment_ref = p_ref,
           payment_note = 'AMOUNT MISMATCH: PayMongo received ' || (p_amount_centavos / 100.0) || ' but order total is ' || o.total
     where id = p_order_id;
    return 'amount_mismatch';
  end if;

  if o.status = 'pending' then
    update orders set status = 'paid', paid_at = now(), payment_ref = p_ref, payment_note = null
     where id = p_order_id;
    return 'paid';
  end if;

  -- order was cancelled (or already shipped) before the money arrived: flag it for the admin
  update orders set payment_ref = p_ref, paid_at = now(),
         payment_note = 'PAID WHILE ' || upper(o.status) || ' - refund the customer or re-create the order'
   where id = p_order_id;
  return 'late';
end;
$$;
revoke all on function mark_order_paid(bigint, text, int) from public, anon, authenticated;
grant execute on function mark_order_paid(bigint, text, int) to service_role;

-- 5) Customer cancel: same 10-minute rule, but a PAID GCash order needs a refund by the shop
drop function if exists cancel_order(text);
drop function if exists cancel_order(bigint);
create or replace function cancel_order(p_order_id text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); o record;
begin
  if v_uid is null then raise exception 'Please sign in.'; end if;
  select id, status, created_at, payment_method into o
    from orders where id = p_order_id::bigint and user_id = v_uid for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('pending', 'paid') then raise exception 'This order can no longer be cancelled.'; end if;
  if o.created_at < now() - interval '10 minutes' then
    raise exception 'The 10-minute cancellation window has passed.';
  end if;
  if o.payment_method = 'gcash' and o.status = 'paid' then
    raise exception 'This order is already paid by GCash. Please message us so we can refund it.';
  end if;

  update product_variants v
     set stock = v.stock + t.qty
    from (select variant_id, sum(quantity)::int as qty
            from order_items where order_id = o.id group by variant_id) t
   where v.id = t.variant_id;
  update orders set status = 'cancelled' where id = o.id;
end;
$$;
revoke all on function cancel_order(text) from public, anon;
grant execute on function cancel_order(text) to authenticated;

-- 6) Admin order list: add the payment details --------------------------------
create or replace function admin_orders(p_limit int default 300) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select o.id, o.status, o.subtotal, o.discount, o.total, o.created_at, o.payment_method,
             o.payment_ref, o.paid_at, o.payment_note,
             o.ship_name, o.ship_phone, o.ship_address, o.ship_city,
             u.email as customer_email,
             (select coalesce(jsonb_agg(jsonb_build_object(
                        'quantity', i.quantity, 'unit_price', i.unit_price,
                        'name', p.name, 'color', v.color, 'size', v.size)), '[]'::jsonb)
                from order_items i
                join product_variants v on v.id = i.variant_id
                join products p on p.id = v.product_id
               where i.order_id = o.id) as items
        from orders o
        left join auth.users u on u.id = o.user_id
       order by o.created_at desc
       limit p_limit
    ) x
  ), '[]'::jsonb);
end;
$$;
revoke all on function admin_orders(int) from public, anon;
grant execute on function admin_orders(int) to authenticated;
