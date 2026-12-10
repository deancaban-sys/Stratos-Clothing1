-- STRATOS Clothing — PostgreSQL schema for Supabase  (v2: cart, checkout, order history)
-- Safe to run more than once. Supabase dashboard > SQL Editor > New query > paste all > Run.

-- ============ TABLES ============
create table if not exists products (
  id      serial primary key,
  slug    text unique not null,                         -- 'hoodie', 'tshirt', 'shorts'
  name    text not null,
  price   numeric(10,2) not null check (price >= 0),    -- PHP
  active  boolean not null default true
);

create table if not exists product_variants (
  id          serial primary key,
  product_id  int not null references products(id) on delete cascade,
  color       text not null,
  size        text not null,
  stock       int  not null default 0 check (stock >= 0),
  unique (product_id, color, size)
);

create table if not exists orders (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending','paid','shipped','delivered','cancelled')),
  total       numeric(10,2) not null check (total >= 0),
  created_at  timestamptz not null default now()
);
alter table orders add column if not exists subtotal       numeric(10,2) not null default 0;
alter table orders add column if not exists discount       numeric(10,2) not null default 0;
alter table orders add column if not exists payment_method text not null default 'cod';   -- cash on delivery
alter table orders add column if not exists ship_name      text;
alter table orders add column if not exists ship_phone     text;
alter table orders add column if not exists ship_address   text;
alter table orders add column if not exists ship_city      text;

create table if not exists order_items (
  id          bigserial primary key,
  order_id    bigint not null references orders(id) on delete cascade,
  variant_id  int    not null references product_variants(id),
  quantity    int    not null check (quantity > 0),
  unit_price  numeric(10,2) not null check (unit_price >= 0)
);

create table if not exists contact_messages (
  id          bigserial primary key,
  first_name  text not null check (char_length(first_name) between 1 and 80),
  last_name   text not null check (char_length(last_name)  between 1 and 80),
  email       text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  message     text not null check (char_length(message) between 1 and 2000),
  created_at  timestamptz not null default now()
);

create index if not exists orders_user_idx      on orders(user_id, created_at desc);
create index if not exists order_items_order_idx on order_items(order_id);

-- ============ ACCESS RULES (Row Level Security) ============
alter table products          enable row level security;
alter table product_variants  enable row level security;
alter table orders            enable row level security;
alter table order_items       enable row level security;
alter table contact_messages  enable row level security;

drop policy if exists "catalog is public"        on products;
drop policy if exists "variants are public"      on product_variants;
drop policy if exists "own orders: read"         on orders;
drop policy if exists "own orders: create"       on orders;
drop policy if exists "own order items: read"    on order_items;
drop policy if exists "own order items: create"  on order_items;
drop policy if exists "anyone can contact us"    on contact_messages;

-- Anyone can browse the catalog and see stock
create policy "catalog is public"   on products         for select using (active);
create policy "variants are public" on product_variants for select using (true);

-- Customers can READ only their own orders. They cannot insert/update orders directly:
-- orders are created only by place_order() below, which sets prices and stock on the server.
create policy "own orders: read" on orders for select to authenticated using (user_id = auth.uid());
create policy "own order items: read" on order_items for select to authenticated
  using (exists (select 1 from orders o where o.id = order_id and o.user_id = auth.uid()));

-- Anyone may send a contact message; nobody can read them from the website
-- (read them in the Supabase Table Editor).
create policy "anyone can contact us" on contact_messages for insert to anon, authenticated with check (true);

-- ============ CHECKOUT FUNCTION ============
-- The browser sends only variant ids + quantities. Prices, stock and the
-- 20% first-order discount are all decided here, so they can't be faked.
create or replace function place_order(
  p_items   jsonb,
  p_name    text,
  p_phone   text,
  p_address text,
  p_city    text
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
  r           record;
  v_var       record;
begin
  if v_uid is null then
    raise exception 'Please sign in to place an order.';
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

  insert into orders (user_id, total, ship_name, ship_phone, ship_address, ship_city)
  values (v_uid, 0, trim(p_name), trim(p_phone), trim(p_address), trim(p_city))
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

  update orders set subtotal = v_subtotal, discount = v_discount, total = v_subtotal - v_discount
   where id = v_order_id;

  return jsonb_build_object('order_id', v_order_id, 'subtotal', v_subtotal,
                            'discount', v_discount, 'total', v_subtotal - v_discount);
end;
$$;

revoke all on function place_order(jsonb, text, text, text, text) from public, anon;
grant execute on function place_order(jsonb, text, text, text, text) to authenticated;

-- ============ STARTER DATA (from your catalog) ============
insert into products (slug, name, price) values
  ('hoodie','Stratos Premium Hoodie',1899),
  ('tshirt','Stratos Premium T-Shirt',799),
  ('shorts','Stratos Premium Shorts',899)
on conflict (slug) do nothing;

insert into product_variants (product_id, color, size, stock)
select p.id, c, s, 20
from products p
cross join lateral (
  select unnest(case p.slug
    when 'shorts' then array['Midnight Black','Heather Gray','Navy Blue','Forest Green']
    else array['Midnight Black','Cloud White','Heather Gray','Crimson Red','Forest Green','Navy Blue'] end) as c
) colors
cross join lateral (
  select unnest(case p.slug
    when 'shorts' then array['S','M','L','XL','2XL']
    else array['S','M','L','XL','2XL','3XL'] end) as s
) sizes
on conflict (product_id, color, size) do nothing;
