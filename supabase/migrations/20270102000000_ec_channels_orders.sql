-- =====================================================================
-- NexGain E-commerce (System 8), part 3: sales channels & orders.
-- Rules: docs/ecommerce/RULES.md. Run after 20270101000000_ec_products_stock.sql.
--
--   * Connections: ec_oauth_states (one-time codes while connecting),
--     ec_channel_secrets (encrypted access tokens; only the server can read
--     them), ec_webhook_events (each webhook handled once).
--   * ec_channel_products: each product / variant on a channel, matched to
--     a NexGain variant by SKU / barcode (or by hand), for importing orders,
--     the listing manager and pushing stock back (ec_stock_push queue).
--   * ec_orders: priority, shipping method, discount codes, gift note / wrap /
--     hide prices, fraud risk, internal notes, who packed it + packing photo,
--     tracking, pre-order ship date, platform fees, packaging cost, a
--     timeline (ec_order_events). "Returned" status added.
--   * Stock for every stock mode: tracked (from the location with the most),
--     bundles (each item inside), made to order (its materials), pre-orders
--     (when they ship), supplier / print-on-demand / digital (none).
--     Cancelling puts stock back; refunds with restock put it back.
--   * ec_import_order: the one way channel orders come in (webhooks and the
--     backup sync), saved once per channel order, never counted twice.
--   * ec_create_manual_order: phone / DM / market orders.
--   * Card machine sales (Square, Stripe, Tyro, Lightspeed) become "In
--     person" orders and take stock off (every 10 minutes, and when Orders opens).
--   * ec_payouts: Shopify Payments, Stripe, PayPal, Afterpay, Zip payouts.
--   * Timers: backup channel sync every 30 minutes (ec-channel-sync), daily
--     stuck-order check (tracking not moving for 5 days).
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Channels: an "In person" channel for card machine sales
-- ---------------------------------------------------------------------
alter table public.ec_channels drop constraint if exists ec_channels_kind_check;
alter table public.ec_channels add constraint ec_channels_kind_check check (kind in ('shopify', 'woocommerce', 'wix', 'squarespace', 'bigcommerce', 'etsy', 'ebay',
  'amazon_au', 'meta_shop', 'tiktok_shop', 'own_website', 'markets', 'other', 'manual', 'in_person'));

-- ---------------------------------------------------------------------
-- Connecting
-- ---------------------------------------------------------------------
create table if not exists public.ec_oauth_states (
  state text primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null,
  shop text not null default '',
  app_redirect text not null default '',
  expires_at timestamptz not null default now() + interval '15 minutes'
);

create table if not exists public.ec_channel_secrets (
  channel_id uuid primary key references public.ec_channels (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- Encrypted with the server's key (_shared/connections.ts encrypt()).
  access_token text not null,
  refresh_token text,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  scope text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.ec_webhook_events (
  id text primary key,
  business_id uuid references public.businesses (id) on delete cascade,
  topic text not null default '',
  received_at timestamptz not null default now()
);
create index if not exists ec_webhook_events_time on public.ec_webhook_events (received_at);

-- Only the server (service role) touches these: RLS on, no policies.
alter table public.ec_oauth_states enable row level security;
alter table public.ec_channel_secrets enable row level security;
alter table public.ec_webhook_events enable row level security;

-- ---------------------------------------------------------------------
-- Products on each channel (matching, listings, stock sync)
-- ---------------------------------------------------------------------
create table if not exists public.ec_channel_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  channel_id uuid not null references public.ec_channels (id) on delete cascade,
  variant_id uuid references public.product_variants (id) on delete set null,
  external_product_id text not null default '',
  external_variant_id text not null,
  external_inventory_item_id text not null default '',
  title text not null default '' check (length(title) <= 300),
  variant_title text not null default '' check (length(variant_title) <= 200),
  sku text not null default '' check (length(sku) <= 100),
  barcode text not null default '' check (length(barcode) <= 100),
  price numeric(12, 2),
  channel_stock int,
  -- matched: linked to a NexGain variant; unmatched: needs fixing; ignored: not stocked by NexGain.
  status text not null default 'unmatched' check (status in ('matched', 'unmatched', 'ignored')),
  -- Created by NexGain's listing manager (published from NexGain).
  published_by_nexgain boolean not null default false,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (channel_id, external_variant_id)
);
create index if not exists ec_channel_products_variant on public.ec_channel_products (variant_id) where variant_id is not null;
create index if not exists ec_channel_products_status on public.ec_channel_products (business_id, status);

-- Variants whose stock changed and should be sent to connected channels.
create table if not exists public.ec_stock_push (
  variant_id uuid primary key references public.product_variants (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  queued_at timestamptz not null default now()
);

create or replace function private.ec_queue_stock_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.ec_channel_products cp join public.ec_channels c on c.id = cp.channel_id
             where cp.variant_id = new.variant_id and cp.status = 'matched' and c.status = 'connected') then
    insert into public.ec_stock_push (variant_id, business_id) values (new.variant_id, new.business_id)
    on conflict (variant_id) do update set queued_at = now();
  end if;
  return null;
end;
$$;
drop trigger if exists stock_levels_ec_push on public.stock_levels;
create trigger stock_levels_ec_push after insert or update of quantity on public.stock_levels for each row execute function private.ec_queue_stock_push();

-- ---------------------------------------------------------------------
-- Payouts
-- ---------------------------------------------------------------------
create table if not exists public.ec_payouts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  source text not null check (source in ('shopify_payments', 'stripe', 'paypal', 'afterpay', 'zip', 'etsy', 'ebay', 'amazon', 'other')),
  channel_id uuid references public.ec_channels (id) on delete set null,
  external_id text not null,
  status text not null default '' check (length(status) <= 40),
  gross numeric(12, 2) not null default 0,
  fees numeric(12, 2) not null default 0,
  net numeric(12, 2) not null default 0,
  currency text not null default 'AUD',
  paid_on date,
  -- The bank deposit it was matched to (the owner confirms; part 7).
  bank_transaction_id text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, source, external_id)
);
create index if not exists ec_payouts_business on public.ec_payouts (business_id, paid_on desc);

-- ---------------------------------------------------------------------
-- Orders: more details
-- ---------------------------------------------------------------------
alter table public.ec_orders drop constraint if exists ec_orders_status_check;
alter table public.ec_orders add constraint ec_orders_status_check
  check (status in ('unfulfilled', 'packing', 'packed', 'shipped', 'delivered', 'returned', 'on_hold', 'cancelled'));
alter table public.ec_orders add column if not exists priority boolean not null default false;
alter table public.ec_orders add column if not exists shipping_method text not null default '' check (length(shipping_method) <= 120);
alter table public.ec_orders add column if not exists discount_codes text[] not null default '{}';
alter table public.ec_orders add column if not exists gift_note text not null default '' check (length(gift_note) <= 1000);
alter table public.ec_orders add column if not exists gift_wrap boolean not null default false;
alter table public.ec_orders add column if not exists hide_prices boolean not null default false;
alter table public.ec_orders add column if not exists customer_phone text not null default '' check (length(customer_phone) <= 40);
alter table public.ec_orders add column if not exists billing_country text not null default '' check (length(billing_country) <= 60);
alter table public.ec_orders add column if not exists risk_level text not null default 'none' check (risk_level in ('none', 'low', 'medium', 'high'));
alter table public.ec_orders add column if not exists risk_reasons text[] not null default '{}';
alter table public.ec_orders add column if not exists risk_cleared boolean not null default false;
alter table public.ec_orders add column if not exists internal_notes text not null default '' check (length(internal_notes) <= 2000);
alter table public.ec_orders add column if not exists packed_by uuid references public.employees (id) on delete set null;
alter table public.ec_orders add column if not exists packed_by_name text not null default '' check (length(packed_by_name) <= 120);
alter table public.ec_orders add column if not exists packed_at timestamptz;
alter table public.ec_orders add column if not exists packing_photo text not null default '' check (length(packing_photo) <= 500);
alter table public.ec_orders add column if not exists expected_ship_date date;
alter table public.ec_orders add column if not exists carrier text not null default '' check (length(carrier) <= 60);
alter table public.ec_orders add column if not exists tracking_number text not null default '' check (length(tracking_number) <= 100);
alter table public.ec_orders add column if not exists tracking_url text not null default '' check (length(tracking_url) <= 500);
alter table public.ec_orders add column if not exists tracking_updated_at timestamptz;
alter table public.ec_orders add column if not exists stuck_alerted_at timestamptz;
alter table public.ec_orders add column if not exists platform_fees numeric(12, 2) not null default 0;
alter table public.ec_orders add column if not exists packaging_cost numeric(12, 2) not null default 0;
alter table public.ec_orders add column if not exists stock_applied boolean not null default false;
alter table public.ec_orders add column if not exists packaging_applied boolean not null default false;
alter table public.ec_orders add column if not exists payment_link_url text not null default '' check (length(payment_link_url) <= 500);
alter table public.ec_orders add column if not exists payment_session_id text check (payment_session_id is null or length(payment_session_id) <= 200);
-- The channel's own "last changed" time: older webhooks never overwrite newer data.
alter table public.ec_orders add column if not exists source_updated_at timestamptz;
create index if not exists ec_orders_priority on public.ec_orders (business_id, priority desc, placed_at) where status in ('unfulfilled', 'packing', 'packed');
create index if not exists ec_orders_search on public.ec_orders (business_id, lower(customer_name));

alter table public.ec_order_items add column if not exists external_variant_id text check (external_variant_id is null or length(external_variant_id) <= 200);
alter table public.ec_order_items add column if not exists properties jsonb not null default '[]';
alter table public.ec_order_items add column if not exists stock_mode text not null default 'tracked';
alter table public.ec_order_items add column if not exists stock_done boolean not null default false;
alter table public.ec_order_items add column if not exists stock_taken int not null default 0;
alter table public.ec_order_items add column if not exists backordered int not null default 0;
alter table public.ec_order_items add column if not exists refunded_quantity int not null default 0;

create table if not exists public.ec_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ec_orders (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null default 'note' check (length(kind) <= 40),
  message text not null check (length(message) <= 500),
  actor_name text not null default '' check (length(actor_name) <= 120),
  created_at timestamptz not null default now()
);
create index if not exists ec_order_events_order on public.ec_order_events (order_id, created_at);

create or replace function private.ec_order_event(p_order uuid, p_kind text, p_message text)
returns void language sql security definer set search_path = '' as $$
  insert into public.ec_order_events (order_id, business_id, kind, message, actor_name)
  select o.id, o.business_id, p_kind, left(p_message, 500), coalesce(private.stock_actor_name(o.business_id), '')
  from public.ec_orders o where o.id = p_order;
$$;

-- ---------------------------------------------------------------------
-- Stock for an order (every stock mode), and putting it back
-- ---------------------------------------------------------------------

/** Takes up to p_qty of a variant from its locations (most stock first); returns how many were taken. */
create or replace function private.ec_take_stock(p_business uuid, p_variant uuid, p_qty int, p_note text, p_price numeric, p_cost numeric)
returns int language plpgsql security definer set search_path = '' as $$
declare
  l record;
  need int := p_qty;
  t int;
begin
  for l in select store_id, quantity from public.stock_levels where variant_id = p_variant and quantity > 0 order by quantity desc loop
    exit when need <= 0;
    t := least(need, l.quantity);
    perform private.apply_stock_change(p_business, p_variant, l.store_id, 'sold', -t, p_note, p_price, p_cost);
    need := need - t;
  end loop;
  return p_qty - need;
end;
$$;

/**
 * Applies stock for an order's items that haven't been done yet. Tracked
 * items come off stock (anything short is "backordered"); bundles take each
 * item inside; made-to-order uses its materials; pre-orders wait until the
 * order ships (p_shipping = true); supplier / print-on-demand / digital take
 * nothing. Also fills in each item's cost and the order's cost of goods.
 */
create or replace function private.ec_order_stock(p_order uuid, p_shipping boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
  i record;
  b record;
  m record;
  mode text;
  bundle boolean;
  taken int;
  cost numeric;
  note text;
  short int := 0;
begin
  select * into o from public.ec_orders where id = p_order for update;
  if o.id is null or o.status = 'cancelled' or o.payment_status = 'failed' then return; end if;
  note := 'Order ' || coalesce(nullif(o.order_number, ''), left(o.id::text, 8));
  for i in
    select it.*, p.is_bundle, coalesce(v.stock_mode, p.stock_mode, 'tracked') as mode_now, p.id as pid
    from public.ec_order_items it
    left join public.product_variants v on v.id = it.variant_id
    left join public.products p on p.id = v.product_id
    where it.order_id = p_order and not it.stock_done and it.variant_id is not null
  loop
    mode := i.mode_now;
    bundle := coalesce(i.is_bundle, false);
    if mode = 'preorder' and not p_shipping then
      update public.ec_order_items set stock_mode = 'preorder' where id = i.id;
      continue;
    end if;
    cost := coalesce(i.unit_cost, private.ec_variant_cost(i.variant_id));
    taken := 0;
    if bundle then
      cost := 0;
      for b in select bi.variant_id, bi.quantity from public.ec_bundle_items bi where bi.bundle_product_id = i.pid loop
        taken := private.ec_take_stock(o.business_id, b.variant_id, (i.quantity - i.refunded_quantity) * b.quantity, note || ' (bundle)', null, private.ec_variant_cost(b.variant_id));
        short := short + greatest((i.quantity - i.refunded_quantity) * b.quantity - taken, 0);
        cost := cost + b.quantity * private.ec_variant_cost(b.variant_id);
      end loop;
      update public.ec_order_items set stock_done = true, stock_mode = 'bundle', unit_cost = cost where id = i.id;
    elsif mode in ('tracked', 'preorder') then
      taken := private.ec_take_stock(o.business_id, i.variant_id, i.quantity - i.refunded_quantity, note, i.unit_price, cost);
      short := short + greatest(i.quantity - i.refunded_quantity - taken, 0);
      update public.ec_order_items set stock_done = true, stock_mode = mode, stock_taken = taken,
        backordered = greatest(i.quantity - i.refunded_quantity - taken, 0), unit_cost = cost where id = i.id;
    elsif mode = 'made_to_order' then
      for m in select pm.material_id, pm.quantity from public.ec_product_materials pm
               where pm.product_id = i.pid and (pm.variant_id is null or pm.variant_id = i.variant_id) loop
        update public.ec_materials set quantity = quantity - m.quantity * (i.quantity - i.refunded_quantity), updated_at = now() where id = m.material_id;
        insert into public.ec_material_movements (business_id, material_id, change, quantity_after, reason, note, order_id, actor_name)
        select o.business_id, mt.id, -m.quantity * (i.quantity - i.refunded_quantity), mt.quantity, 'used', note, o.id, ''
        from public.ec_materials mt where mt.id = m.material_id;
      end loop;
      update public.ec_order_items set stock_done = true, stock_mode = mode, unit_cost = cost where id = i.id;
    else
      -- Supplier holds it, print-on-demand, digital: no stock of yours.
      update public.ec_order_items set stock_done = true, stock_mode = mode, unit_cost = cost where id = i.id;
    end if;
  end loop;

  update public.ec_orders set stock_applied = true,
    cost_total = coalesce((select sum((it.quantity - it.refunded_quantity) * coalesce(it.unit_cost, 0)) from public.ec_order_items it where it.order_id = p_order), 0),
    updated_at = now()
  where id = p_order;
  if short > 0 then
    perform private.ec_order_event(p_order, 'stock', short || ' item' || case when short = 1 then '' else 's' end || ' not in stock (backordered).');
  end if;
end;
$$;

/** Puts back stock (and materials) an order took: when it's cancelled. */
create or replace function private.ec_order_return_stock(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
  i record;
  mv record;
begin
  select * into o from public.ec_orders where id = p_order;
  if o.id is null then return; end if;
  -- Units taken off by this order (from the stock history), put back where they came from.
  for mv in
    select m.variant_id, m.store_id, -sum(m.change)::int as qty
    from public.stock_movements m
    where m.business_id = o.business_id and m.kind = 'sold' and m.note like 'Order ' || coalesce(nullif(o.order_number, ''), left(o.id::text, 8)) || '%'
    group by m.variant_id, m.store_id
  loop
    if mv.qty > 0 then
      perform private.apply_stock_change(o.business_id, mv.variant_id, mv.store_id, 'returned', mv.qty, p_reason || ' ' || coalesce(nullif(o.order_number, ''), ''));
    end if;
  end loop;
  for mv in select material_id, -sum(change) as qty from public.ec_material_movements where order_id = p_order and reason = 'used' group by material_id loop
    update public.ec_materials set quantity = quantity + mv.qty, updated_at = now() where id = mv.material_id;
    insert into public.ec_material_movements (business_id, material_id, change, quantity_after, reason, note, order_id)
    select o.business_id, id, mv.qty, quantity, 'returned', p_reason, p_order from public.ec_materials where id = mv.material_id;
  end loop;
  update public.ec_order_items set stock_done = false, stock_taken = 0, backordered = 0 where order_id = p_order;
  update public.ec_orders set stock_applied = false where id = p_order;
end;
$$;

/** Packaging used in every order (per_order), taken when the order is packed; its cost goes on the order. */
create or replace function private.ec_order_packaging(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
  k record;
  v_total numeric := 0;
begin
  select * into o from public.ec_orders where id = p_order for update;
  if o.id is null or o.packaging_applied then return; end if;
  for k in select * from public.ec_packaging where business_id = o.business_id and not archived and per_order > 0 for update loop
    update public.ec_packaging set quantity = greatest(quantity - k.per_order, 0), updated_at = now() where id = k.id;
    insert into public.ec_packaging_movements (business_id, packaging_id, change, quantity_after, reason, order_id, note)
    values (o.business_id, k.id, -least(k.per_order, k.quantity), greatest(k.quantity - k.per_order, 0), 'used', p_order, coalesce(o.order_number, ''));
    v_total := v_total + k.per_order * coalesce(k.unit_cost, 0);
  end loop;
  update public.ec_orders set packaging_applied = true, packaging_cost = round(v_total, 2) where id = p_order;
end;
$$;

/** Status changes: dates, pre-orders taken when shipped, packaging when packed, stock back when cancelled. */
create or replace function private.ec_order_status_before()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'shipped' and new.shipped_at is null then new.shipped_at := now(); end if;
    if new.status = 'delivered' and new.delivered_at is null then new.delivered_at := now(); end if;
    if new.status = 'delivered' and new.shipped_at is null then new.shipped_at := now(); end if;
  end if;
  if new.tracking_number is distinct from old.tracking_number and new.tracking_number <> '' then new.tracking_updated_at := now(); end if;
  return new;
end;
$$;
drop trigger if exists ec_orders_status_before on public.ec_orders;
create trigger ec_orders_status_before before update on public.ec_orders for each row execute function private.ec_order_status_before();

create or replace function private.ec_order_status_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform private.ec_order_event(new.id, 'status', 'Status: ' || replace(new.status, '_', ' '));
    if new.status = 'cancelled' and old.stock_applied then
      perform private.ec_order_return_stock(new.id, 'Cancelled');
    elsif new.status in ('packed', 'shipped', 'delivered') and not new.packaging_applied and old.status not in ('packed', 'shipped', 'delivered') then
      perform private.ec_order_packaging(new.id);
    end if;
    if new.status in ('shipped', 'delivered') and old.status not in ('shipped', 'delivered') then
      -- Pre-orders come off stock when they ship.
      perform private.ec_order_stock(new.id, true);
    end if;
    if old.status = 'cancelled' and new.status <> 'cancelled' then
      perform private.ec_order_stock(new.id, new.status in ('shipped', 'delivered'));
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists ec_orders_status_after on public.ec_orders;
create trigger ec_orders_status_after after update on public.ec_orders for each row execute function private.ec_order_status_after();

-- ---------------------------------------------------------------------
-- Daily totals: packaging and platform fees count too
-- ---------------------------------------------------------------------
create or replace function private.ec_refresh_day(p_business uuid, p_day date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  tz text := coalesce((select nullif(timezone, '') from public.businesses where id = p_business), 'Australia/Brisbane');
begin
  delete from public.ec_daily_totals where business_id = p_business and day = p_day;
  insert into public.ec_daily_totals (business_id, day, channel_id, orders, revenue, refunds, fees, cost_of_goods, shipping_cost, units)
  select p_business, p_day, coalesce(o.channel_id, '00000000-0000-0000-0000-000000000000'),
    count(*)::int, sum(o.total), sum(o.refunded_total), sum(o.fees_total + o.platform_fees), sum(o.cost_total), sum(o.shipping_cost + o.packaging_cost),
    coalesce(sum((select sum(i.quantity - i.refunded_quantity) from public.ec_order_items i where i.order_id = o.id)), 0)::int
  from public.ec_orders o
  where o.business_id = p_business and o.status <> 'cancelled' and o.payment_status <> 'failed'
    and (o.placed_at at time zone tz)::date = p_day
  group by coalesce(o.channel_id, '00000000-0000-0000-0000-000000000000');
end;
$$;

-- ---------------------------------------------------------------------
-- Fraud / risk checks (before shipping)
-- ---------------------------------------------------------------------

/** Adds NexGain's own checks to the channel's risk: mismatched countries, a very large first order. */
create or replace function private.ec_order_risk(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
  reasons text[];
  level text;
  avg_total numeric;
  previous int;
  ship_country text;
begin
  select * into o from public.ec_orders where id = p_order;
  if o.id is null or o.risk_cleared then return; end if;
  reasons := o.risk_reasons;
  level := o.risk_level;
  ship_country := coalesce(o.shipping_address ->> 'country_code', o.shipping_address ->> 'country', '');
  if o.billing_country <> '' and ship_country <> '' and lower(o.billing_country) <> lower(ship_country)
     and not ('Billing and shipping countries differ' = any (reasons)) then
    reasons := array_append(reasons, 'Billing and shipping countries differ');
    if level in ('none', 'low') then level := 'medium'; end if;
  end if;
  if o.customer_email <> '' then
    select count(*) into previous from public.ec_orders x
    where x.business_id = o.business_id and lower(x.customer_email) = lower(o.customer_email) and x.id <> o.id and x.placed_at < o.placed_at;
    select avg(x.total) into avg_total from public.ec_orders x where x.business_id = o.business_id and x.status <> 'cancelled' and x.placed_at > now() - interval '180 days';
    if previous = 0 and avg_total is not null and o.total > greatest(avg_total * 3, 300)
       and not ('Unusually large first order' = any (reasons)) then
      reasons := array_append(reasons, 'Unusually large first order');
      if level in ('none', 'low') then level := 'medium'; end if;
    end if;
  end if;
  if level is distinct from o.risk_level or reasons is distinct from o.risk_reasons then
    update public.ec_orders set risk_level = level, risk_reasons = reasons,
      status = case when level = 'high' and status = 'unfulfilled' then 'on_hold' else status end
    where id = p_order;
    if level in ('medium', 'high') then
      insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
      select o.business_id, b.owner_id, 'owner', 'ec_order_risk', 'Check this order before shipping',
        coalesce(nullif(o.order_number, ''), 'An order') || ' · ' || array_to_string(reasons, ', '),
        coalesce(nullif(o.order_number, ''), 'An order') || ' from ' || coalesce(nullif(o.customer_name, ''), 'a customer') || ' looks risky: '
          || array_to_string(reasons, ', ') || '. Check the details before you ship it.', o.id
      from public.businesses b where b.id = o.business_id;
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Importing a channel order (webhooks and backup sync; server only)
-- ---------------------------------------------------------------------

/** The NexGain variant for a channel line: the channel product link, else SKU, else barcode. */
create or replace function private.ec_match_variant(p_business uuid, p_channel uuid, p_external_variant text, p_sku text, p_barcode text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select cp.variant_id from public.ec_channel_products cp where cp.channel_id = p_channel and cp.external_variant_id = p_external_variant and cp.status = 'matched'),
    (select v.id from public.product_variants v where v.business_id = p_business and nullif(btrim(p_sku), '') is not null and lower(v.sku) = lower(btrim(p_sku)) limit 1),
    (select v.id from public.product_variants v join public.products p on p.id = v.product_id where v.business_id = p_business
       and nullif(btrim(p_sku), '') is not null and lower(p.sku) = lower(btrim(p_sku)) and (select count(*) from public.product_variants x where x.product_id = p.id) = 1 limit 1),
    (select v.id from public.product_variants v where v.business_id = p_business and nullif(btrim(p_barcode), '') is not null and v.barcode = btrim(p_barcode) limit 1)
  );
$$;

/**
 * Saves one channel order (the edge functions turn each channel's own format
 * into this shape). Saved once per channel order (channel + external_id);
 * an older update never overwrites a newer one. New orders take stock;
 * cancellations put it back; refunded lines with restock put it back.
 *
 * p jsonb: { external_id, number, placed_at, updated_at, currency, payment_status,
 *   fulfillment_status, cancelled, customer_name, customer_email, customer_phone,
 *   shipping_address, billing_country, subtotal, discounts, shipping, tax, total,
 *   refunded, fees, platform_fees, discount_codes[], note, tags[], shipping_method,
 *   priority, risk_level, risk_reasons[], tracking_number, tracking_url, carrier,
 *   items: [{ external_line_id, external_variant_id, sku, barcode, name, variant_name,
 *             quantity, unit_price, discount, tax, total, properties }],
 *   restocked: [{ external_line_id, quantity }] }
 */
create or replace function public.ec_import_order(p_channel uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ch public.ec_channels;
  existing public.ec_orders;
  oid uuid;
  item jsonb;
  r jsonb;
  vid uuid;
  st text;
  pay text;
  n int := 0;
  is_new boolean := false;
  restock_qty int;
  v_line public.ec_order_items;
begin
  select * into ch from public.ec_channels where id = p_channel;
  if ch.id is null then raise exception 'Unknown channel.'; end if;
  select * into existing from public.ec_orders where channel_id = p_channel and external_id = p ->> 'external_id' for update;
  if existing.id is not null and existing.source_updated_at is not null and (p ->> 'updated_at') is not null
     and existing.source_updated_at >= (p ->> 'updated_at')::timestamptz then
    return existing.id; -- already have this (or a newer) version
  end if;

  pay := coalesce(p ->> 'payment_status', 'paid');
  if pay not in ('pending', 'paid', 'partially_refunded', 'refunded', 'failed') then pay := 'paid'; end if;
  -- Channel fulfilment -> NexGain status, never moving an order backwards in NexGain.
  st := case
    when coalesce((p ->> 'cancelled')::boolean, false) then 'cancelled'
    when p ->> 'fulfillment_status' = 'shipped' then 'shipped'
    when p ->> 'fulfillment_status' = 'delivered' then 'delivered'
    when p ->> 'fulfillment_status' = 'on_hold' then 'on_hold'
    else 'unfulfilled' end;
  if existing.id is not null and st = 'unfulfilled' and existing.status in ('packing', 'packed', 'shipped', 'delivered', 'returned', 'on_hold') then st := existing.status; end if;
  if existing.id is not null and st = 'shipped' and existing.status in ('delivered', 'returned') then st := existing.status; end if;

  if existing.id is null then
    is_new := true;
    insert into public.ec_orders (business_id, channel_id, external_id, order_number, status, payment_status, customer_name, customer_email, customer_phone,
      shipping_address, billing_country, currency, subtotal, discount_total, shipping_total, tax_total, total, refunded_total, fees_total, platform_fees,
      placed_at, paid_at, discount_codes, notes, tags, shipping_method, priority, risk_level, risk_reasons, tracking_number, tracking_url, carrier,
      source_updated_at, shipped_at)
    values (ch.business_id, p_channel, p ->> 'external_id', coalesce(nullif(p ->> 'number', ''), 'Order'), st, pay,
      left(coalesce(p ->> 'customer_name', ''), 200), left(coalesce(p ->> 'customer_email', ''), 200), left(coalesce(p ->> 'customer_phone', ''), 40),
      p -> 'shipping_address', left(coalesce(p ->> 'billing_country', ''), 60), left(upper(coalesce(nullif(p ->> 'currency', ''), 'AUD')), 3),
      coalesce((p ->> 'subtotal')::numeric, 0), coalesce((p ->> 'discounts')::numeric, 0), coalesce((p ->> 'shipping')::numeric, 0),
      coalesce((p ->> 'tax')::numeric, 0), coalesce((p ->> 'total')::numeric, 0), coalesce((p ->> 'refunded')::numeric, 0),
      coalesce((p ->> 'fees')::numeric, 0), coalesce((p ->> 'platform_fees')::numeric, 0),
      coalesce((p ->> 'placed_at')::timestamptz, now()), case when pay in ('paid', 'partially_refunded', 'refunded') then coalesce((p ->> 'placed_at')::timestamptz, now()) end,
      coalesce((select array_agg(left(x, 60)) from jsonb_array_elements_text(coalesce(p -> 'discount_codes', '[]')) x), '{}'),
      left(coalesce(p ->> 'note', ''), 2000),
      coalesce((select array_agg(left(x, 60)) from jsonb_array_elements_text(coalesce(p -> 'tags', '[]')) x), '{}'),
      left(coalesce(p ->> 'shipping_method', ''), 120), coalesce((p ->> 'priority')::boolean, false),
      coalesce(nullif(p ->> 'risk_level', ''), 'none'),
      coalesce((select array_agg(left(x, 120)) from jsonb_array_elements_text(coalesce(p -> 'risk_reasons', '[]')) x), '{}'),
      left(coalesce(p ->> 'tracking_number', ''), 100), left(coalesce(p ->> 'tracking_url', ''), 500), left(coalesce(p ->> 'carrier', ''), 60),
      (p ->> 'updated_at')::timestamptz, case when st in ('shipped', 'delivered') then now() end)
    returning id into oid;
    for item in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
      vid := private.ec_match_variant(ch.business_id, p_channel, item ->> 'external_variant_id', item ->> 'sku', item ->> 'barcode');
      insert into public.ec_order_items (order_id, business_id, product_id, variant_id, external_line_id, external_variant_id, name, variant_name, sku,
        quantity, unit_price, discount, tax, total, properties, sort)
      values (oid, ch.business_id, (select product_id from public.product_variants where id = vid), vid, item ->> 'external_line_id', item ->> 'external_variant_id',
        left(coalesce(item ->> 'name', ''), 300), left(coalesce(item ->> 'variant_name', ''), 200), left(coalesce(item ->> 'sku', ''), 100),
        greatest(coalesce((item ->> 'quantity')::int, 1), 0), coalesce((item ->> 'unit_price')::numeric, 0), coalesce((item ->> 'discount')::numeric, 0),
        coalesce((item ->> 'tax')::numeric, 0), coalesce((item ->> 'total')::numeric, 0), coalesce(item -> 'properties', '[]'), n);
      n := n + 1;
    end loop;
    perform private.ec_order_event(oid, 'created', 'Order came in from ' || ch.name);
  else
    oid := existing.id;
    update public.ec_orders set status = st, payment_status = pay,
      customer_name = left(coalesce(p ->> 'customer_name', customer_name), 200), customer_email = left(coalesce(p ->> 'customer_email', customer_email), 200),
      shipping_address = coalesce(p -> 'shipping_address', shipping_address),
      subtotal = coalesce((p ->> 'subtotal')::numeric, subtotal), discount_total = coalesce((p ->> 'discounts')::numeric, discount_total),
      shipping_total = coalesce((p ->> 'shipping')::numeric, shipping_total), tax_total = coalesce((p ->> 'tax')::numeric, tax_total),
      total = coalesce((p ->> 'total')::numeric, total), refunded_total = coalesce((p ->> 'refunded')::numeric, refunded_total),
      fees_total = greatest(fees_total, coalesce((p ->> 'fees')::numeric, 0)), platform_fees = greatest(platform_fees, coalesce((p ->> 'platform_fees')::numeric, 0)),
      paid_at = case when paid_at is null and pay in ('paid', 'partially_refunded', 'refunded') then now() else paid_at end,
      tracking_number = coalesce(nullif(p ->> 'tracking_number', ''), tracking_number), tracking_url = coalesce(nullif(p ->> 'tracking_url', ''), tracking_url),
      carrier = coalesce(nullif(p ->> 'carrier', ''), carrier),
      risk_level = case when risk_cleared then risk_level else coalesce(nullif(p ->> 'risk_level', ''), risk_level) end,
      source_updated_at = coalesce((p ->> 'updated_at')::timestamptz, now()), updated_at = now()
    where id = oid;
  end if;

  -- Refunded lines that were restocked: their stock comes back (once).
  for r in select * from jsonb_array_elements(coalesce(p -> 'restocked', '[]')) loop
    select * into v_line from public.ec_order_items where order_id = oid and external_line_id = r ->> 'external_line_id';
    restock_qty := least(coalesce((r ->> 'quantity')::int, 0), v_line.quantity) - v_line.refunded_quantity;
    if v_line.id is not null and restock_qty > 0 then
      update public.ec_order_items set refunded_quantity = refunded_quantity + restock_qty where id = v_line.id;
      if v_line.stock_done and v_line.variant_id is not null and v_line.stock_mode in ('tracked', 'preorder') and v_line.stock_taken > 0 then
        perform private.apply_stock_change(ch.business_id, v_line.variant_id,
          (select store_id from public.stock_levels where variant_id = v_line.variant_id order by quantity desc limit 1),
          'returned', least(restock_qty, v_line.stock_taken), 'Refund ' || coalesce(nullif(p ->> 'number', ''), ''));
        update public.ec_order_items set stock_taken = stock_taken - least(restock_qty, v_line.stock_taken) where id = v_line.id;
      end if;
    end if;
  end loop;

  if st <> 'cancelled' then
    perform private.ec_order_stock(oid, st in ('shipped', 'delivered'));
  end if;
  if is_new then
    perform private.ec_order_risk(oid);
    -- The owner hears about each new order (and staff who pack see it live in their queue).
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    select ch.business_id, b.owner_id, 'owner', 'ec_new_order', 'New order',
      coalesce(nullif(p ->> 'number', ''), 'Order') || ' · ' || ch.name || ' · $' || to_char(coalesce((p ->> 'total')::numeric, 0), 'FM999,999,990.00'),
      coalesce(nullif(p ->> 'customer_name', ''), 'A customer') || ' ordered on ' || ch.name || '.', oid
    from public.businesses b where b.id = ch.business_id and st <> 'cancelled';
  end if;
  update public.ec_channels set last_synced_at = now(), status = case when status = 'error' then 'connected' else status end, last_error = '' where id = p_channel;
  return oid;
end;
$$;

-- ---------------------------------------------------------------------
-- Manual orders (phone, DM, market) and order actions
-- ---------------------------------------------------------------------

/** Signed-in owner's business, or the worker's business when they may pack orders. */
create or replace function private.ec_order_actor_business(p_permission text)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1),
    (select e.business_id from public.employees e where e.user_id = auth.uid() and e.deleted_at is null and public.ec_staff_can(e.business_id, p_permission) limit 1)
  );
$$;

/**
 * A manual order:
 *   p = { customer_name, customer_email, customer_phone, shipping_address, channel: 'manual' | 'in_person',
 *         paid: bool, shipping, discount, note, gift_note, gift_wrap, hide_prices, priority,
 *         items: [{ variant_id, quantity, unit_price }] }
 * Prices include GST. Stock comes off straight away. Returns the order id.
 */
create or replace function public.ec_create_manual_order(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1);
  chan uuid;
  v_kind text := case when p ->> 'channel' = 'in_person' then 'in_person' else 'manual' end;
  oid uuid;
  it jsonb;
  v record;
  sub numeric := 0;
  n int := 0;
  usesgst boolean;
  v_total numeric;
begin
  if biz is null then raise exception 'Only the owner can add orders.' using errcode = 'NXS00'; end if;
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Add at least one product.'; end if;
  select c.id into chan from public.ec_channels c where c.business_id = biz and c.kind = v_kind limit 1;
  if chan is null then
    insert into public.ec_channels (business_id, kind, name, sort) values (biz, v_kind, case when v_kind = 'in_person' then 'In person' else 'Manual / phone orders' end, 100)
    returning id into chan;
  end if;
  select coalesce(gst_registered, false) into usesgst from public.businesses where id = biz;
  insert into public.ec_orders (business_id, channel_id, status, payment_status, customer_name, customer_email, customer_phone, shipping_address,
    notes, gift_note, gift_wrap, hide_prices, priority, shipping_total, discount_total, placed_at, paid_at)
  values (biz, chan, 'unfulfilled', case when coalesce((p ->> 'paid')::boolean, false) then 'paid' else 'pending' end,
    left(coalesce(p ->> 'customer_name', ''), 200), left(coalesce(p ->> 'customer_email', ''), 200), left(coalesce(p ->> 'customer_phone', ''), 40),
    p -> 'shipping_address', left(coalesce(p ->> 'note', ''), 2000), left(coalesce(p ->> 'gift_note', ''), 1000),
    coalesce((p ->> 'gift_wrap')::boolean, false), coalesce((p ->> 'hide_prices')::boolean, false), coalesce((p ->> 'priority')::boolean, false),
    greatest(coalesce((p ->> 'shipping')::numeric, 0), 0), greatest(coalesce((p ->> 'discount')::numeric, 0), 0), now(),
    case when coalesce((p ->> 'paid')::boolean, false) then now() end)
  returning id into oid;
  for it in select * from jsonb_array_elements(p -> 'items') loop
    select pv.id, pv.product_id, pv.size, pv.colour, pv.sku, pr.name, coalesce(pv.price, pr.sell_price, 0) as price into v
    from public.product_variants pv join public.products pr on pr.id = pv.product_id where pv.id = (it ->> 'variant_id')::uuid and pv.business_id = biz;
    if v.id is null then raise exception 'A product on this order isn’t in your store.'; end if;
    insert into public.ec_order_items (order_id, business_id, product_id, variant_id, name, variant_name, sku, quantity, unit_price, total, sort)
    values (oid, biz, v.product_id, v.id, v.name, concat_ws(' / ', nullif(v.size, ''), nullif(v.colour, '')), v.sku,
      greatest(coalesce((it ->> 'quantity')::int, 1), 1), coalesce((it ->> 'unit_price')::numeric, v.price),
      round(greatest(coalesce((it ->> 'quantity')::int, 1), 1) * coalesce((it ->> 'unit_price')::numeric, v.price), 2), n);
    sub := sub + greatest(coalesce((it ->> 'quantity')::int, 1), 1) * coalesce((it ->> 'unit_price')::numeric, v.price);
    n := n + 1;
  end loop;
  v_total := round(sub - greatest(coalesce((p ->> 'discount')::numeric, 0), 0) + greatest(coalesce((p ->> 'shipping')::numeric, 0), 0), 2);
  update public.ec_orders set subtotal = round(sub, 2), total = v_total, tax_total = case when usesgst then round(v_total / 11, 2) else 0 end where id = oid;
  perform private.ec_order_event(oid, 'created', 'Order added by hand');
  perform private.ec_order_stock(oid, false);
  return oid;
end;
$$;

/** Moves an order on (owner, or staff who may pack): packing, packed, shipped, delivered, on hold, cancelled, returned. */
create or replace function public.ec_set_order_status(p_order uuid, p_status text, p_photo text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
  emp record;
  owner_ok boolean;
begin
  select * into o from public.ec_orders where id = p_order;
  if o.id is null then raise exception 'That order wasn’t found.'; end if;
  owner_ok := public.is_business_owner(o.business_id);
  if not owner_ok and not public.ec_staff_can(o.business_id, 'pack_orders') then raise exception 'You can’t change this order.' using errcode = 'NXS00'; end if;
  if not owner_ok and p_status in ('cancelled', 'returned') then raise exception 'Only the owner can cancel or return an order.' using errcode = 'NXS00'; end if;
  if p_status not in ('unfulfilled', 'packing', 'packed', 'shipped', 'delivered', 'returned', 'on_hold', 'cancelled') then raise exception 'Unknown status.'; end if;
  if o.risk_level = 'high' and not o.risk_cleared and p_status in ('packed', 'shipped') and not owner_ok then
    raise exception 'This order was flagged as risky. The owner has to check it first.';
  end if;
  select e.id, e.full_name into emp from public.employees e where e.user_id = auth.uid() and e.business_id = o.business_id limit 1;
  update public.ec_orders set status = p_status,
    packed_by = case when p_status = 'packed' then coalesce(emp.id, packed_by) else packed_by end,
    packed_by_name = case when p_status = 'packed' then coalesce(emp.full_name, (select owner_name from public.businesses where id = o.business_id), packed_by_name) else packed_by_name end,
    packed_at = case when p_status = 'packed' then now() else packed_at end,
    packing_photo = coalesce(nullif(p_photo, ''), packing_photo),
    updated_at = now()
  where id = p_order;
end;
$$;

-- ---------------------------------------------------------------------
-- Card machine sales -> "In person" orders
-- ---------------------------------------------------------------------
create or replace function private.ec_import_pos_sales_for(p_business uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  chan uuid;
  s record;
  l record;
  oid uuid;
  vid uuid;
  n int := 0;
  k int;
begin
  if not exists (select 1 from public.businesses where id = p_business and system_type = 'ecommerce') then return 0; end if;
  select id into chan from public.ec_channels where business_id = p_business and kind = 'in_person' limit 1;
  for s in
    select ps.* from public.pos_sales ps
    where ps.business_id = p_business and ps.sold_at > now() - interval '120 days'
      and not exists (select 1 from public.ec_orders o where o.channel_id = chan and o.external_id = ps.source || ':' || ps.external_id)
    order by ps.sold_at
    limit 500
  loop
    if chan is null then
      insert into public.ec_channels (business_id, kind, name, status, sort) values (p_business, 'in_person', 'In person', 'connected', 99)
      on conflict do nothing returning id into chan;
      if chan is null then select id into chan from public.ec_channels where business_id = p_business and kind = 'in_person' limit 1; end if;
    end if;
    insert into public.ec_orders (business_id, channel_id, external_id, order_number, status, payment_status, total, tax_total, subtotal, refunded_total,
      fees_total, placed_at, paid_at, shipped_at, notes, shipping_method, source_updated_at)
    values (p_business, chan, s.source || ':' || s.external_id, initcap(s.source) || ' ' || left(s.external_id, 8), 'delivered',
      case when s.refunded >= s.total and s.total > 0 then 'refunded' when s.refunded > 0 then 'partially_refunded' else 'paid' end,
      s.total, s.gst, s.total, s.refunded, s.fees, s.sold_at, s.sold_at, s.sold_at,
      left(concat_ws(' · ', nullif(s.payment_detail, ''), nullif(s.location_name, ''), nullif(s.staff_name, '')), 2000), 'In person', s.updated_at)
    returning id into oid;
    k := 0;
    for l in select * from public.pos_sale_lines where sale_id = s.id and not ignored and quantity > 0 order by sort loop
      vid := coalesce(l.variant_id,
        (select v.id from public.product_variants v where v.business_id = p_business and nullif(btrim(l.sku), '') is not null and lower(v.sku) = lower(btrim(l.sku)) limit 1),
        (select v.id from public.product_variants v where v.business_id = p_business and nullif(btrim(l.sku), '') is not null and v.barcode = btrim(l.sku) limit 1));
      insert into public.ec_order_items (order_id, business_id, product_id, variant_id, external_line_id, name, variant_name, sku, quantity, unit_price, total, tax, sort)
      values (oid, p_business, (select product_id from public.product_variants where id = vid), vid, l.id::text, left(l.name, 300), left(l.variation, 200), left(l.sku, 100),
        greatest(round(l.quantity)::int, 1), round(l.total / greatest(l.quantity, 1), 2), l.total, l.gst, k);
      k := k + 1;
    end loop;
    perform private.ec_order_stock(oid, true);
    n := n + 1;
  end loop;
  -- Refunds that came in later.
  update public.ec_orders o set refunded_total = ps.refunded,
    payment_status = case when ps.refunded >= ps.total and ps.total > 0 then 'refunded' when ps.refunded > 0 then 'partially_refunded' else o.payment_status end
  from public.pos_sales ps
  where o.channel_id = chan and o.external_id = ps.source || ':' || ps.external_id and ps.refunded <> o.refunded_total;
  return n;
end;
$$;

/** The owner opening Orders: bring in new card machine sales now. */
create or replace function public.ec_import_my_pos_sales()
returns int language sql security definer set search_path = '' as $$
  select private.ec_import_pos_sales_for((select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1));
$$;

create or replace function private.ec_import_all_pos_sales()
returns void language plpgsql security definer set search_path = '' as $$
declare
  b record;
begin
  for b in select distinct ps.business_id from public.pos_sales ps join public.businesses x on x.id = ps.business_id
           where x.system_type = 'ecommerce' and ps.created_at > now() - interval '1 day' loop
    perform private.ec_import_pos_sales_for(b.business_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Stuck orders: shipped but tracking hasn't moved for 5 days
-- ---------------------------------------------------------------------
create or replace function private.ec_stuck_orders()
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in
    select o.id, o.business_id, b.owner_id, o.order_number, o.customer_name
    from public.ec_orders o join public.businesses b on b.id = o.business_id
    where o.status = 'shipped' and o.stuck_alerted_at is null and o.tracking_number <> ''
      and coalesce(o.tracking_updated_at, o.shipped_at) < now() - interval '5 days'
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_order_stuck', 'Parcel not moving', coalesce(nullif(r.order_number, ''), 'An order') || ' · no tracking update in 5 days',
      'The tracking for ' || coalesce(nullif(r.order_number, ''), 'an order') || ' to ' || coalesce(nullif(r.customer_name, ''), 'a customer')
        || ' hasn''t moved for 5 days. Check with the courier, and let the customer know.', r.id);
    update public.ec_orders set stuck_alerted_at = now() where id = r.id;
  end loop;
  delete from public.ec_webhook_events where received_at < now() - interval '30 days';
  delete from public.ec_oauth_states where expires_at < now();
end;
$$;

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
alter table public.ec_channel_products enable row level security;
alter table public.ec_stock_push enable row level security;
alter table public.ec_payouts enable row level security;
alter table public.ec_order_events enable row level security;

drop policy if exists "owner manages ec channel products" on public.ec_channel_products;
create policy "owner manages ec channel products" on public.ec_channel_products for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owner sees ec payouts" on public.ec_payouts;
create policy "owner sees ec payouts" on public.ec_payouts for select to authenticated using (public.is_business_owner(business_id) or public.ec_staff_can(business_id, 'view_money'));
drop policy if exists "owner confirms ec payouts" on public.ec_payouts;
create policy "owner confirms ec payouts" on public.ec_payouts for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "people see ec order events" on public.ec_order_events;
create policy "people see ec order events" on public.ec_order_events for select to authenticated
  using (public.is_business_owner(business_id) or public.ec_staff_can(business_id, 'view_orders'));
drop policy if exists "owner adds ec order events" on public.ec_order_events;
create policy "owner adds ec order events" on public.ec_order_events for insert to authenticated with check (public.is_business_owner(business_id));
-- (ec_stock_push: server only.)

-- The owner may edit channels they added (rename / disconnect); connecting is server-only.
drop policy if exists "owner renames ec channels" on public.ec_channels;
create policy "owner renames ec channels" on public.ec_channels for update to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id) and (status <> 'connected' or external_account_id is not null));

revoke all on function private.ec_queue_stock_push() from public, anon, authenticated;
revoke all on function private.ec_order_event(uuid, text, text) from public, anon, authenticated;
revoke all on function private.ec_take_stock(uuid, uuid, int, text, numeric, numeric) from public, anon, authenticated;
revoke all on function private.ec_order_stock(uuid, boolean) from public, anon, authenticated;
revoke all on function private.ec_order_return_stock(uuid, text) from public, anon, authenticated;
revoke all on function private.ec_order_packaging(uuid) from public, anon, authenticated;
revoke all on function private.ec_order_status_before() from public, anon, authenticated;
revoke all on function private.ec_order_status_after() from public, anon, authenticated;
revoke all on function private.ec_order_risk(uuid) from public, anon, authenticated;
revoke all on function private.ec_match_variant(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function private.ec_order_actor_business(text) from public, anon, authenticated;
revoke all on function private.ec_import_pos_sales_for(uuid) from public, anon, authenticated;
revoke all on function private.ec_import_all_pos_sales() from public, anon, authenticated;
revoke all on function private.ec_stuck_orders() from public, anon, authenticated;
-- Channel orders only ever come in through the server (service role).
revoke all on function public.ec_import_order(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.ec_create_manual_order(jsonb) from public, anon;
revoke all on function public.ec_set_order_status(uuid, text, text) from public, anon;
revoke all on function public.ec_import_my_pos_sales() from public, anon;
grant execute on function public.ec_create_manual_order(jsonb) to authenticated;
grant execute on function public.ec_set_order_status(uuid, text, text) to authenticated;
grant execute on function public.ec_import_my_pos_sales() to authenticated;
grant execute on function public.ec_import_order(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- Timers
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('ec-pos-sales', 'ec-stuck-orders', 'ec-channel-sync');
    perform cron.schedule('ec-pos-sales', '*/10 * * * *', 'select private.ec_import_all_pos_sales()');
    -- 9am Brisbane (23:00 UTC).
    perform cron.schedule('ec-stuck-orders', '0 23 * * *', 'select private.ec_stuck_orders()');
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      -- Backup sync every 30 minutes (webhooks can be missed): new orders, refunds, payouts, stock back to channels.
      perform cron.schedule('ec-channel-sync', '*/30 * * * *', $job$
        select net.http_post(
          url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/ec-channel-sync',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
          body := '{}'::jsonb,
          timeout_milliseconds := 60000)
        where exists (select 1 from public.ec_channels where status = 'connected' and kind not in ('manual', 'in_person', 'markets'))
      $job$);
    end if;
  end if;
end;
$$;
