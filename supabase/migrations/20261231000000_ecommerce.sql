-- =====================================================================
-- NexGain E-commerce (System 8), prompt 1: the business, its sales channels,
-- orders, and the dashboard. Rules: docs/ecommerce/RULES.md.
--
--   * businesses.system_type can now be 'ecommerce'.
--   * ec_settings: the answers from sign-up (business type, where they sell,
--     how they fulfil orders, staff / contractors / selling in person). "No
--     staff" hides payroll, rostering, employees, super, STP and invites until
--     they switch staff on in Settings.
--   * ec_channels: each place they sell (Shopify store, Etsy shop, markets...).
--     One outside account (e.g. one Shopify store) can only ever be connected
--     to one NexGain business (unique kind + external_account_id).
--   * ec_orders / ec_order_items: every order from every channel, saved ONCE
--     per channel order (unique channel + external_id), with totals, refunds,
--     fees and the cost of goods, so real profit can be worked out.
--   * ec_daily_totals: each day's totals per channel, kept up to date by the
--     database (the dashboard reads these instead of adding up every order).
--   * ec_staff_permissions: what each worker may see or do (orders, packing,
--     products, customers, money...). The owner always sees everything.
--
-- Reused from NexGain Retail (same tables, scoped to the business):
--   products, product_variants, product_categories, store_locations (stock
--   locations: own stock, 3PL warehouse...), stock_levels, stock_movements,
--   suppliers, purchase_orders (+ lines), and pos_customers (customers).
-- New columns on those are optional, so Retail works exactly as before.
--
-- Run once, after the earlier files:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

alter table public.businesses drop constraint if exists businesses_system_type_check;
alter table public.businesses add constraint businesses_system_type_check
  check (system_type in ('service', 'bookings', 'retail', 'hospitality', 'leisure', 'realestate', 'delivery', 'ecommerce'));

-- ---------------------------------------------------------------------
-- Settings from sign-up
-- ---------------------------------------------------------------------
create table if not exists public.ec_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  business_type text not null default 'other' check (length(business_type) <= 40),
  channels text[] not null default '{}',
  fulfilment text[] not null default '{}',
  has_staff boolean not null default false,
  uses_contractors boolean not null default false,
  sells_in_person boolean not null default false,
  -- Orders not shipped this many days after they're placed count as late.
  ship_within_days int not null default 2 check (ship_within_days between 0 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Reused Retail tables: optional extra details for online selling
-- ---------------------------------------------------------------------
alter table public.products add column if not exists product_type text not null default 'physical';
alter table public.products drop constraint if exists products_product_type_check;
alter table public.products add constraint products_product_type_check
  check (product_type in ('physical', 'digital', 'made_to_order', 'print_on_demand', 'dropship', 'subscription', 'bundle'));
alter table public.products add column if not exists weight_grams int check (weight_grams is null or weight_grams between 0 and 1000000);
-- Variants can have their own price / cost (empty = the product's).
alter table public.product_variants add column if not exists price numeric(10, 2) check (price is null or price >= 0);
alter table public.product_variants add column if not exists cost numeric(10, 2) check (cost is null or cost >= 0);
alter table public.product_variants add column if not exists weight_grams int check (weight_grams is null or weight_grams between 0 and 1000000);
-- Stock locations: what kind of place it is.
alter table public.store_locations add column if not exists kind text not null default 'own';
alter table public.store_locations drop constraint if exists store_locations_kind_check;
alter table public.store_locations add constraint store_locations_kind_check
  check (kind in ('own', '3pl', 'supplier', 'market', 'other'));
-- Purchase orders: when the delivery is expected.
alter table public.purchase_orders add column if not exists expected_date date;
create index if not exists purchase_orders_due on public.purchase_orders (business_id, status, expected_date);

-- ---------------------------------------------------------------------
-- Sales channels
-- ---------------------------------------------------------------------
create table if not exists public.ec_channels (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('shopify', 'woocommerce', 'wix', 'squarespace', 'bigcommerce', 'etsy', 'ebay', 'amazon_au',
    'meta_shop', 'tiktok_shop', 'own_website', 'markets', 'other', 'manual')),
  name text not null check (length(btrim(name)) between 1 and 100),
  -- not_connected: added at sign-up; connected / error once a connection exists.
  status text not null default 'not_connected' check (status in ('not_connected', 'connected', 'error', 'disconnected')),
  -- The outside account's own id (e.g. the Shopify store's domain). One business only.
  external_account_id text check (external_account_id is null or length(external_account_id) <= 300),
  connected_at timestamptz,
  last_synced_at timestamptz,
  last_error text not null default '' check (length(last_error) <= 500),
  settings jsonb not null default '{}',
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ec_channels_one_business on public.ec_channels (kind, external_account_id) where external_account_id is not null;
create unique index if not exists ec_channels_name on public.ec_channels (business_id, lower(btrim(name)));
create index if not exists ec_channels_business on public.ec_channels (business_id, sort);

-- ---------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------
create table if not exists public.ec_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  channel_id uuid references public.ec_channels (id) on delete set null,
  -- The order's id on its channel (empty for orders typed into NexGain).
  external_id text check (external_id is null or length(external_id) <= 200),
  -- #1001 on Shopify, or NexGain's own (EC-0001) for manual orders.
  order_number text not null default '' check (length(order_number) <= 60),
  status text not null default 'unfulfilled' check (status in ('unfulfilled', 'packing', 'packed', 'shipped', 'delivered', 'on_hold', 'cancelled')),
  payment_status text not null default 'paid' check (payment_status in ('pending', 'paid', 'partially_refunded', 'refunded', 'failed')),
  customer_id uuid references public.pos_customers (id) on delete set null,
  customer_name text not null default '' check (length(customer_name) <= 200),
  customer_email text not null default '' check (length(customer_email) <= 200),
  shipping_address jsonb,
  currency text not null default 'AUD' check (length(currency) = 3),
  -- Money (incl. GST): what the customer paid = subtotal - discounts + shipping.
  subtotal numeric(12, 2) not null default 0,
  discount_total numeric(12, 2) not null default 0,
  shipping_total numeric(12, 2) not null default 0,
  tax_total numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  refunded_total numeric(12, 2) not null default 0 check (refunded_total >= 0),
  -- Payment / marketplace fees and what the goods cost (for real profit).
  fees_total numeric(12, 2) not null default 0,
  cost_total numeric(12, 2) not null default 0,
  shipping_cost numeric(12, 2) not null default 0,
  placed_at timestamptz not null default now(),
  paid_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  -- Ship by this date, or it's late (set from Settings › ship within N days).
  ship_by date,
  notes text not null default '' check (length(notes) <= 2000),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The same channel order is only ever saved once.
create unique index if not exists ec_orders_once on public.ec_orders (channel_id, external_id) where external_id is not null;
create index if not exists ec_orders_business_time on public.ec_orders (business_id, placed_at desc);
create index if not exists ec_orders_business_status on public.ec_orders (business_id, status, placed_at desc);
create index if not exists ec_orders_business_channel on public.ec_orders (business_id, channel_id, placed_at desc);
create index if not exists ec_orders_customer on public.ec_orders (customer_id) where customer_id is not null;

create table if not exists public.ec_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ec_orders (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  variant_id uuid references public.product_variants (id) on delete set null,
  external_line_id text check (external_line_id is null or length(external_line_id) <= 200),
  name text not null default '' check (length(name) <= 300),
  variant_name text not null default '' check (length(variant_name) <= 200),
  sku text not null default '' check (length(sku) <= 100),
  quantity int not null default 1 check (quantity >= 0),
  unit_price numeric(12, 2) not null default 0,
  discount numeric(12, 2) not null default 0,
  tax numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  unit_cost numeric(12, 2),
  fulfilled_quantity int not null default 0 check (fulfilled_quantity >= 0),
  sort int not null default 0
);
create index if not exists ec_order_items_order on public.ec_order_items (order_id, sort);
create index if not exists ec_order_items_product on public.ec_order_items (business_id, product_id);
create index if not exists ec_order_items_variant on public.ec_order_items (business_id, variant_id);

-- Manual order numbers: EC-0001 and up, per business.
create or replace function private.ec_order_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.order_number = '' then
    perform pg_advisory_xact_lock(hashtext('ec_orders:' || new.business_id::text));
    select 'EC-' || lpad((coalesce(max(nullif(regexp_replace(order_number, '\D', '', 'g'), '')::bigint)
      filter (where order_number like 'EC-%'), 0) + 1)::text, 4, '0')
    into new.order_number from public.ec_orders where business_id = new.business_id;
  end if;
  -- Ship-by date from the business's setting, when not given.
  if new.ship_by is null then
    select (new.placed_at at time zone coalesce(nullif(b.timezone, ''), 'Australia/Brisbane'))::date + coalesce(s.ship_within_days, 2)
    into new.ship_by
    from public.businesses b left join public.ec_settings s on s.business_id = b.id
    where b.id = new.business_id;
  end if;
  return new;
end;
$$;
drop trigger if exists ec_orders_number on public.ec_orders;
create trigger ec_orders_number before insert on public.ec_orders for each row execute function private.ec_order_number();

-- Items always belong to their order's business.
create or replace function private.ec_item_business()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.ec_orders o where o.id = new.order_id and o.business_id = new.business_id) then
    raise exception 'That order isn''t in this business.';
  end if;
  return new;
end;
$$;
drop trigger if exists ec_order_items_business on public.ec_order_items;
create trigger ec_order_items_business before insert or update on public.ec_order_items for each row execute function private.ec_item_business();

-- ---------------------------------------------------------------------
-- Dashboard totals, kept up to date as orders change
-- ---------------------------------------------------------------------
create table if not exists public.ec_daily_totals (
  business_id uuid not null references public.businesses (id) on delete cascade,
  day date not null,
  -- (Orders with no channel are grouped under the zero id.)
  channel_id uuid not null default '00000000-0000-0000-0000-000000000000',
  orders int not null default 0,
  revenue numeric(14, 2) not null default 0,
  refunds numeric(14, 2) not null default 0,
  fees numeric(14, 2) not null default 0,
  cost_of_goods numeric(14, 2) not null default 0,
  shipping_cost numeric(14, 2) not null default 0,
  units int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (business_id, day, channel_id)
);

/** Works out one day's totals for a business again (in its own time zone). */
create or replace function private.ec_refresh_day(p_business uuid, p_day date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  tz text := coalesce((select nullif(timezone, '') from public.businesses where id = p_business), 'Australia/Brisbane');
begin
  delete from public.ec_daily_totals where business_id = p_business and day = p_day;
  insert into public.ec_daily_totals (business_id, day, channel_id, orders, revenue, refunds, fees, cost_of_goods, shipping_cost, units)
  select p_business, p_day, coalesce(o.channel_id, '00000000-0000-0000-0000-000000000000'),
    count(*)::int, sum(o.total), sum(o.refunded_total), sum(o.fees_total), sum(o.cost_total), sum(o.shipping_cost),
    coalesce(sum((select sum(i.quantity) from public.ec_order_items i where i.order_id = o.id)), 0)::int
  from public.ec_orders o
  where o.business_id = p_business and o.status <> 'cancelled' and o.payment_status <> 'failed'
    and (o.placed_at at time zone tz)::date = p_day
  group by coalesce(o.channel_id, '00000000-0000-0000-0000-000000000000');
end;
$$;

create or replace function private.ec_order_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  tz text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    tz := coalesce((select nullif(timezone, '') from public.businesses where id = old.business_id), 'Australia/Brisbane');
    perform private.ec_refresh_day(old.business_id, (old.placed_at at time zone tz)::date);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    tz := coalesce((select nullif(timezone, '') from public.businesses where id = new.business_id), 'Australia/Brisbane');
    perform private.ec_refresh_day(new.business_id, (new.placed_at at time zone tz)::date);
  end if;
  return null;
end;
$$;
drop trigger if exists ec_orders_totals on public.ec_orders;
create trigger ec_orders_totals after insert or update or delete on public.ec_orders for each row execute function private.ec_order_changed();

create or replace function private.ec_item_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
begin
  select * into o from public.ec_orders where id = coalesce(new.order_id, old.order_id);
  if o.id is not null then
    perform private.ec_refresh_day(o.business_id,
      (o.placed_at at time zone coalesce((select nullif(timezone, '') from public.businesses where id = o.business_id), 'Australia/Brisbane'))::date);
  end if;
  return null;
end;
$$;
drop trigger if exists ec_order_items_totals on public.ec_order_items;
create trigger ec_order_items_totals after insert or update or delete on public.ec_order_items for each row execute function private.ec_item_changed();

-- ---------------------------------------------------------------------
-- Staff permissions
-- ---------------------------------------------------------------------
create table if not exists public.ec_staff_permissions (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  view_orders boolean not null default true,
  pack_orders boolean not null default true,
  edit_products boolean not null default false,
  view_stock boolean not null default true,
  view_customers boolean not null default false,
  reply_customers boolean not null default false,
  view_money boolean not null default false,
  updated_at timestamptz not null default now()
);

/** May the signed-in worker do this in their business? ('view_orders', 'pack_orders'...) */
create or replace function public.ec_staff_can(p_business uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case p_permission
      when 'view_orders' then coalesce(p.view_orders, true)
      when 'pack_orders' then coalesce(p.pack_orders, true)
      when 'edit_products' then coalesce(p.edit_products, false)
      when 'view_stock' then coalesce(p.view_stock, true)
      when 'view_customers' then coalesce(p.view_customers, false)
      when 'reply_customers' then coalesce(p.reply_customers, false)
      when 'view_money' then coalesce(p.view_money, false)
      else false end
    from public.employees e
    left join public.ec_staff_permissions p on p.employee_id = e.id
    where e.user_id = auth.uid() and e.business_id = p_business and e.deleted_at is null and e.status <> 'inactive'
    limit 1), false);
$$;

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
alter table public.ec_settings enable row level security;
alter table public.ec_channels enable row level security;
alter table public.ec_orders enable row level security;
alter table public.ec_order_items enable row level security;
alter table public.ec_daily_totals enable row level security;
alter table public.ec_staff_permissions enable row level security;

drop policy if exists "owner manages ec settings" on public.ec_settings;
create policy "owner manages ec settings" on public.ec_settings for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "staff see ec settings" on public.ec_settings;
create policy "staff see ec settings" on public.ec_settings for select to authenticated
  using (business_id = public.my_employee_business_id());

-- Channels: the owner adds and renames them; connecting is done by the server.
drop policy if exists "owner sees ec channels" on public.ec_channels;
create policy "owner sees ec channels" on public.ec_channels for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owner adds ec channels" on public.ec_channels;
create policy "owner adds ec channels" on public.ec_channels for insert to authenticated
  with check (public.is_business_owner(business_id) and external_account_id is null and status = 'not_connected');
drop policy if exists "owner removes ec channels" on public.ec_channels;
create policy "owner removes ec channels" on public.ec_channels for delete to authenticated using (public.is_business_owner(business_id));
drop policy if exists "staff see ec channels" on public.ec_channels;
create policy "staff see ec channels" on public.ec_channels for select to authenticated using (public.ec_staff_can(business_id, 'view_orders'));

drop policy if exists "owner manages ec orders" on public.ec_orders;
create policy "owner manages ec orders" on public.ec_orders for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "staff see ec orders" on public.ec_orders;
create policy "staff see ec orders" on public.ec_orders for select to authenticated using (public.ec_staff_can(business_id, 'view_orders'));

drop policy if exists "owner manages ec order items" on public.ec_order_items;
create policy "owner manages ec order items" on public.ec_order_items for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "staff see ec order items" on public.ec_order_items;
create policy "staff see ec order items" on public.ec_order_items for select to authenticated using (public.ec_staff_can(business_id, 'view_orders'));

drop policy if exists "owner sees ec daily totals" on public.ec_daily_totals;
create policy "owner sees ec daily totals" on public.ec_daily_totals for select to authenticated
  using (public.is_business_owner(business_id) or public.ec_staff_can(business_id, 'view_money'));

drop policy if exists "owner manages ec staff permissions" on public.ec_staff_permissions;
create policy "owner manages ec staff permissions" on public.ec_staff_permissions for all to authenticated
  using (public.is_business_owner(business_id)) with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.employees e where e.id = employee_id and e.business_id = ec_staff_permissions.business_id));
drop policy if exists "staff see own ec permissions" on public.ec_staff_permissions;
create policy "staff see own ec permissions" on public.ec_staff_permissions for select to authenticated using (employee_id = public.my_employee_id());

-- ---------------------------------------------------------------------
-- Sign-up: save the answers, the channels they sell on and their categories
-- ---------------------------------------------------------------------
create or replace function public.ec_save_signup(p_type text, p_channels text[], p_fulfilment text[], p_has_staff boolean,
  p_contractors boolean, p_in_person boolean, p_categories text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce');
  kinds text[] := array['shopify', 'woocommerce', 'wix', 'squarespace', 'bigcommerce', 'etsy', 'ebay', 'amazon_au', 'meta_shop', 'tiktok_shop', 'own_website', 'markets', 'other'];
  names text[] := array['Shopify', 'WooCommerce', 'Wix', 'Squarespace', 'BigCommerce', 'Etsy', 'eBay', 'Amazon AU', 'Instagram / Facebook Shop', 'TikTok Shop', 'Own website', 'Markets / pop-ups', 'Other'];
  i int;
  c text;
  n int := 0;
begin
  if biz is null then raise exception 'Only the owner of an online store can do this.'; end if;
  insert into public.ec_settings (business_id, business_type, channels, fulfilment, has_staff, uses_contractors, sells_in_person, updated_at)
  values (biz, left(coalesce(p_type, 'other'), 40), coalesce(p_channels, '{}'), coalesce(p_fulfilment, '{}'), coalesce(p_has_staff, false),
    coalesce(p_contractors, false), coalesce(p_in_person, false), now())
  on conflict (business_id) do update set business_type = excluded.business_type, channels = excluded.channels,
    fulfilment = excluded.fulfilment, has_staff = excluded.has_staff, uses_contractors = excluded.uses_contractors,
    sells_in_person = excluded.sells_in_person, updated_at = now();
  -- A channel for each place they sell (connected later in Integrations), plus manual orders.
  for i in 1 .. array_length(kinds, 1) loop
    if kinds[i] = any (coalesce(p_channels, '{}')) then
      insert into public.ec_channels (business_id, kind, name, sort) values (biz, kinds[i], names[i], i)
      on conflict do nothing;
    end if;
  end loop;
  insert into public.ec_channels (business_id, kind, name, sort) values (biz, 'manual', 'Manual / phone orders', 100) on conflict do nothing;
  -- Their product categories (the same table as NexGain Retail).
  foreach c in array coalesce(p_categories, '{}') loop
    c := left(btrim(regexp_replace(c, '\s+', ' ', 'g')), 60);
    continue when c = '';
    insert into public.product_categories (business_id, name, sort) values (biz, c, n) on conflict do nothing;
    n := n + 1;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- The owner's dashboard: today / this week / this month, and the cards
-- ---------------------------------------------------------------------
create or replace function public.ec_dashboard(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select b.id, coalesce(nullif(b.timezone, ''), 'Australia/Brisbane') as tz
    from public.businesses b where b.id = (select id from public.businesses where owner_id = auth.uid() limit 1)
  ),
  t as (
    select coalesce(sum(d.orders), 0)::int as orders, coalesce(sum(d.revenue), 0) as revenue, coalesce(sum(d.refunds), 0) as refunds,
      coalesce(sum(d.fees), 0) as fees, coalesce(sum(d.cost_of_goods), 0) as cogs, coalesce(sum(d.shipping_cost), 0) as shipping,
      coalesce(sum(d.units), 0)::int as units
    from public.ec_daily_totals d, me where d.business_id = me.id and d.day between p_from and p_to
  )
  select jsonb_build_object(
    'orders', t.orders,
    'revenue', t.revenue - t.refunds,
    -- Real profit so far: sales less refunds, cost of goods, fees and shipping (ad spend and expenses come later).
    'profit', t.revenue - t.refunds - t.cogs - t.fees - t.shipping,
    'averageOrder', case when t.orders > 0 then round((t.revenue - t.refunds) / t.orders, 2) else 0 end,
    'units', t.units,
    'costsKnown', t.cogs > 0,
    'toShip', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.status in ('unfulfilled', 'packing', 'packed') and o.payment_status in ('paid', 'partially_refunded')),
    'late', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.status in ('unfulfilled', 'packing', 'packed', 'on_hold')
      and o.ship_by < (now() at time zone me.tz)::date),
    'lowStock', (select count(*) from public.product_variants v join public.products p on p.id = v.product_id, me
      where v.business_id = me.id and not p.archived and p.product_type in ('physical', 'bundle')
        and coalesce((select sum(l.quantity) from public.stock_levels l where l.variant_id = v.id), 0) <= p.low_stock_level),
    'deliveriesDue', (select count(*) from public.purchase_orders po, me where po.business_id = me.id and po.status in ('sent', 'pending')
      and coalesce(po.expected_date, po.requested_date) <= (now() at time zone me.tz)::date + 7),
    'products', (select count(*) from public.products p, me where p.business_id = me.id and not p.archived),
    'channels', (select count(*) from public.ec_channels c, me where c.business_id = me.id and c.kind <> 'manual'),
    'connected', (select count(*) from public.ec_channels c, me where c.business_id = me.id and c.status = 'connected')
  )
  from t;
$$;

revoke all on function private.ec_order_number() from public, anon, authenticated;
revoke all on function private.ec_item_business() from public, anon, authenticated;
revoke all on function private.ec_refresh_day(uuid, date) from public, anon, authenticated;
revoke all on function private.ec_order_changed() from public, anon, authenticated;
revoke all on function private.ec_item_changed() from public, anon, authenticated;
revoke all on function public.ec_staff_can(uuid, text) from public, anon;
revoke all on function public.ec_save_signup(text, text[], text[], boolean, boolean, boolean, text[]) from public, anon;
revoke all on function public.ec_dashboard(date, date) from public, anon;
grant execute on function public.ec_staff_can(uuid, text) to authenticated;
grant execute on function public.ec_save_signup(text, text[], text[], boolean, boolean, boolean, text[]) to authenticated;
grant execute on function public.ec_dashboard(date, date) to authenticated;

-- New orders show up straight away (Orders list, packing queue).
do $$
begin
  alter publication supabase_realtime add table public.ec_orders;
exception when duplicate_object then null;
end;
$$;
