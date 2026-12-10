-- STRATOS Clothing — ADMIN PANEL setup (run AFTER schema.sql)
-- Supabase dashboard > SQL Editor > New query > paste all > Run. Safe to run more than once.

-- 1) Who is an admin ----------------------------------------------------------
create table if not exists admins (email text primary key);
alter table admins enable row level security;      -- no policies: the website can never read or edit this list

-- >>> Put your admin email(s) here (lowercase). Add more later with the same line. <<<
insert into admins (email) values ('isujinhaha@gmail.com') on conflict do nothing;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function is_admin() from public, anon;
grant execute on function is_admin() to authenticated;

-- 2) Contact messages: add "read" flag ---------------------------------------
alter table contact_messages add column if not exists is_read boolean not null default false;

-- 3) Access rules for admins only ---------------------------------------------
drop policy if exists "admin: read all products"   on products;
drop policy if exists "admin: edit products"       on products;
drop policy if exists "admin: edit variants"       on product_variants;
drop policy if exists "admin: read messages"       on contact_messages;
drop policy if exists "admin: update messages"     on contact_messages;
drop policy if exists "admin: delete messages"     on contact_messages;

create policy "admin: read all products" on products for select to authenticated using (is_admin());
create policy "admin: edit products"     on products for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin: edit variants"     on product_variants for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin: read messages"     on contact_messages for select to authenticated using (is_admin());
create policy "admin: update messages"   on contact_messages for update to authenticated using (is_admin()) with check (is_admin());
create policy "admin: delete messages"   on contact_messages for delete to authenticated using (is_admin());

-- 4) All orders with customer email and items (admins only) ------------------
create or replace function admin_orders(p_limit int default 300) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed.'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select o.id, o.status, o.subtotal, o.discount, o.total, o.created_at, o.payment_method,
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

-- 5) Change an order's status. Cancelling returns the items to stock. ---------
create or replace function admin_set_order_status(p_order_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  if not is_admin() then raise exception 'Not allowed.'; end if;
  if p_status not in ('pending','paid','shipped','delivered','cancelled') then
    raise exception 'Invalid status.';
  end if;
  select status into v_old from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_old = p_status then return; end if;
  if v_old = 'cancelled' then
    raise exception 'A cancelled order cannot be reopened. Ask the customer to place a new order.';
  end if;

  if p_status = 'cancelled' then
    update product_variants v
       set stock = v.stock + t.qty
      from (select variant_id, sum(quantity)::int as qty
              from order_items where order_id = p_order_id group by variant_id) t
     where v.id = t.variant_id;
  end if;

  update orders set status = p_status where id = p_order_id;
end;
$$;
revoke all on function admin_set_order_status(bigint, text) from public, anon;
grant execute on function admin_set_order_status(bigint, text) to authenticated;
