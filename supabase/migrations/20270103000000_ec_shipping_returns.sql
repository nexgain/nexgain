-- =====================================================================
-- NexGain E-commerce (System 8), part 4: shipping, dropshipping & returns.
-- Rules: docs/ecommerce/RULES.md. Run after 20270102000000_ec_channels_orders.sql.
--
--   * ec_shipping_rates: courier rates (weight band, zone, price, days) for
--     the cheapest / fastest comparison. Filled in by the owner from their
--     courier accounts until the courier connections are switched on.
--   * Orders: who fulfils them (you, a 3PL, the supplier, a print partner),
--     the location the stock comes from (3PL stock comes from the 3PL
--     location), parcel size, label printed, delivery dates.
--   * ec_parcel_claims: lost / damaged parcel claims with the courier.
--   * ec_dropship_orders: orders for dropship and print-on-demand products,
--     one per supplier, queued for the supplier (sent automatically once the
--     supplier connection is switched on), with the supplier's cost (for
--     profit) and tracking back.
--   * ec_returns (+ items): requests (owner or the customer's returns page),
--     reasons, return label, inspection (restock / damaged / write-off),
--     refund, exchange or store credit; return shipping and write-offs are
--     costs; returns rate per product (ec_returns_report).
--   * ec_store_credit: store credit per customer email.
--   * ec_warranty_claims: warranty claims.
--   * ec_page_settings: the branded order tracking / returns page (link name,
--     colours, return window, policy text).
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Courier rates (for the comparison)
-- ---------------------------------------------------------------------
create table if not exists public.ec_shipping_rates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  carrier text not null check (length(btrim(carrier)) between 1 and 60),
  service text not null default '' check (length(service) <= 60),
  -- metro / regional / remote (Australia) or international.
  zone text not null default 'metro' check (zone in ('metro', 'regional', 'remote', 'international')),
  max_weight_g int not null check (max_weight_g between 1 and 100000),
  -- Longest side the service takes (cm); null = no limit set.
  max_length_cm int check (max_length_cm is null or max_length_cm between 1 and 500),
  price numeric(10, 2) not null check (price >= 0),
  days_min int not null default 2 check (days_min between 0 and 60),
  days_max int not null default 5 check (days_max between 0 and 90),
  express boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists ec_shipping_rates_business on public.ec_shipping_rates (business_id, zone, max_weight_g);

-- ---------------------------------------------------------------------
-- Orders: who fulfils them, parcel, label
-- ---------------------------------------------------------------------
alter table public.ec_orders add column if not exists fulfilled_by text not null default 'self';
alter table public.ec_orders drop constraint if exists ec_orders_fulfilled_by_check;
alter table public.ec_orders add constraint ec_orders_fulfilled_by_check check (fulfilled_by in ('self', '3pl', 'supplier', 'print_on_demand', 'digital'));
alter table public.ec_orders add column if not exists fulfil_location_id uuid references public.store_locations (id) on delete set null;
alter table public.ec_orders add column if not exists parcel_weight_g int check (parcel_weight_g is null or parcel_weight_g between 0 and 100000);
alter table public.ec_orders add column if not exists parcel_dims text not null default '' check (length(parcel_dims) <= 40);
alter table public.ec_orders add column if not exists label_printed_at timestamptz;
alter table public.ec_orders add column if not exists estimated_delivery date;
alter table public.ec_orders add column if not exists customer_notified_at timestamptz;
create index if not exists ec_orders_fulfilled_by on public.ec_orders (business_id, fulfilled_by) where status in ('unfulfilled', 'packing', 'packed');

-- Settings: the 3PL that ships your orders (stock comes from there), and the default parcel.
alter table public.ec_settings add column if not exists default_3pl_location_id uuid references public.store_locations (id) on delete set null;
alter table public.ec_settings add column if not exists sender_address jsonb;
alter table public.ec_settings add column if not exists default_weight_g int not null default 500 check (default_weight_g between 1 and 100000);

/** Takes stock for an order, from the preferred location first (a 3PL), then the location with the most. */
create or replace function private.ec_take_stock(p_business uuid, p_variant uuid, p_qty int, p_note text, p_price numeric, p_cost numeric)
returns int language plpgsql security definer set search_path = '' as $$
declare
  l record;
  need int := p_qty;
  t int;
  prefer uuid := nullif(current_setting('nexgain.prefer_location', true), '')::uuid;
begin
  for l in select store_id, quantity from public.stock_levels where variant_id = p_variant and quantity > 0
           order by (store_id is not distinct from prefer) desc, quantity desc loop
    exit when need <= 0;
    t := least(need, l.quantity);
    perform private.apply_stock_change(p_business, p_variant, l.store_id, 'sold', -t, p_note, p_price, p_cost);
    need := need - t;
  end loop;
  return p_qty - need;
end;
$$;

/** New orders: a business with a 3PL has its orders fulfilled there (stock comes from the 3PL location). */
create or replace function private.ec_order_fulfiller()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  tpl uuid;
begin
  select default_3pl_location_id into tpl from public.ec_settings where business_id = new.business_id;
  if tpl is not null and new.fulfilled_by = 'self' and new.fulfil_location_id is null then
    new.fulfilled_by := '3pl';
    new.fulfil_location_id := tpl;
  end if;
  -- Stock for this order comes from its fulfilment location first (this transaction only).
  perform set_config('nexgain.prefer_location', coalesce(new.fulfil_location_id::text, ''), true);
  return new;
end;
$$;
drop trigger if exists ec_orders_fulfiller on public.ec_orders;
create trigger ec_orders_fulfiller before insert on public.ec_orders for each row execute function private.ec_order_fulfiller();

/** Order items' stock: the order's fulfilment location is preferred (set for this transaction only). */
create or replace function private.ec_item_prefer_location()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  loc uuid;
begin
  select fulfil_location_id into loc from public.ec_orders where id = new.order_id;
  perform set_config('nexgain.prefer_location', coalesce(loc::text, ''), true);
  return new;
end;
$$;
drop trigger if exists ec_order_items_prefer on public.ec_order_items;
create trigger ec_order_items_prefer before update of stock_done on public.ec_order_items for each row execute function private.ec_item_prefer_location();

-- Prefer the location from the first stock change of each order (set before items are processed).
create or replace function private.ec_order_prefer_location()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('nexgain.prefer_location', coalesce(new.fulfil_location_id::text, ''), true);
  return new;
end;
$$;
drop trigger if exists ec_orders_prefer on public.ec_orders;
create trigger ec_orders_prefer before update on public.ec_orders for each row execute function private.ec_order_prefer_location();

-- ---------------------------------------------------------------------
-- Lost / damaged parcel claims
-- ---------------------------------------------------------------------
create table if not exists public.ec_parcel_claims (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid references public.ec_orders (id) on delete set null,
  carrier text not null default '' check (length(carrier) <= 60),
  tracking_number text not null default '' check (length(tracking_number) <= 100),
  kind text not null default 'lost' check (kind in ('lost', 'damaged', 'late')),
  status text not null default 'open' check (status in ('open', 'lodged', 'approved', 'paid', 'rejected', 'closed')),
  claim_ref text not null default '' check (length(claim_ref) <= 100),
  amount_claimed numeric(10, 2),
  amount_paid numeric(10, 2),
  notes text not null default '' check (length(notes) <= 2000),
  lodged_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ec_parcel_claims_business on public.ec_parcel_claims (business_id, status);

-- ---------------------------------------------------------------------
-- Dropship / print-on-demand orders to suppliers
-- ---------------------------------------------------------------------
create table if not exists public.ec_dropship_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null references public.ec_orders (id) on delete cascade,
  supplier_id uuid references public.suppliers (id) on delete set null,
  -- 'manual' until the service is connected (cj, aliexpress, printful, printify).
  service text not null default 'manual' check (service in ('manual', 'cj', 'aliexpress', 'printful', 'printify')),
  kind text not null default 'dropship' check (kind in ('dropship', 'print_on_demand')),
  status text not null default 'to_send' check (status in ('to_send', 'sent', 'in_production', 'shipped', 'delivered', 'cancelled', 'problem')),
  items jsonb not null default '[]',
  supplier_order_ref text not null default '' check (length(supplier_order_ref) <= 120),
  supplier_cost numeric(12, 2),
  supplier_currency text not null default 'AUD',
  tracking_number text not null default '' check (length(tracking_number) <= 100),
  tracking_url text not null default '' check (length(tracking_url) <= 500),
  carrier text not null default '' check (length(carrier) <= 60),
  sent_at timestamptz,
  shipped_at timestamptz,
  notes text not null default '' check (length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, supplier_id, kind)
);
create index if not exists ec_dropship_orders_status on public.ec_dropship_orders (business_id, status);

/** When an order's dropship / print-on-demand items are processed, they're queued for their supplier. */
create or replace function private.ec_queue_dropship()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sup uuid;
  k text;
begin
  if new.stock_mode not in ('supplier', 'print_on_demand') or not new.stock_done or (old.stock_done and old.stock_mode = new.stock_mode) then return null; end if;
  select p.supplier_id into sup from public.products p where p.id = new.product_id;
  k := case when new.stock_mode = 'print_on_demand' then 'print_on_demand' else 'dropship' end;
  insert into public.ec_dropship_orders (business_id, order_id, supplier_id, kind, items)
  values (new.business_id, new.order_id, sup, k,
    jsonb_build_array(jsonb_build_object('item_id', new.id, 'name', new.name, 'variant', new.variant_name, 'sku', new.sku, 'quantity', new.quantity, 'properties', new.properties)))
  on conflict (order_id, supplier_id, kind) do update
    set items = case when public.ec_dropship_orders.items @> jsonb_build_array(jsonb_build_object('item_id', new.id)) then public.ec_dropship_orders.items
                     else public.ec_dropship_orders.items || jsonb_build_array(jsonb_build_object('item_id', new.id, 'name', new.name, 'variant', new.variant_name,
                       'sku', new.sku, 'quantity', new.quantity, 'properties', new.properties)) end,
        updated_at = now();
  -- The whole order is shipped by the supplier when every item is theirs.
  if not exists (select 1 from public.ec_order_items i where i.order_id = new.order_id and i.stock_mode not in ('supplier', 'print_on_demand', 'digital')) then
    update public.ec_orders set fulfilled_by = k where id = new.order_id and fulfilled_by = 'self';
  end if;
  return null;
end;
$$;
drop trigger if exists ec_order_items_dropship on public.ec_order_items;
create trigger ec_order_items_dropship after update of stock_done, stock_mode on public.ec_order_items for each row execute function private.ec_queue_dropship();

/**
 * The supplier's cost for a dropship order goes into the order's cost of
 * goods (spread over its items by quantity); their tracking goes on the order.
 */
create or replace function private.ec_dropship_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  units int;
  ids uuid[];
begin
  if new.supplier_cost is distinct from old.supplier_cost and new.supplier_cost is not null then
    select array_agg((x ->> 'item_id')::uuid), sum((x ->> 'quantity')::int) into ids, units from jsonb_array_elements(new.items) x;
    if units > 0 then
      update public.ec_order_items set unit_cost = round(new.supplier_cost / units, 4) where id = any (ids);
      update public.ec_orders set cost_total = coalesce((select sum((it.quantity - it.refunded_quantity) * coalesce(it.unit_cost, 0)) from public.ec_order_items it where it.order_id = new.order_id), 0)
      where id = new.order_id;
    end if;
  end if;
  if new.tracking_number <> '' and new.tracking_number is distinct from old.tracking_number then
    update public.ec_orders set tracking_number = new.tracking_number, tracking_url = coalesce(nullif(new.tracking_url, ''), tracking_url),
      carrier = coalesce(nullif(new.carrier, ''), carrier),
      status = case when status in ('unfulfilled', 'packing', 'packed') then 'shipped' else status end
    where id = new.order_id;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists ec_dropship_orders_changed on public.ec_dropship_orders;
create trigger ec_dropship_orders_changed before update on public.ec_dropship_orders for each row execute function private.ec_dropship_changed();

-- ---------------------------------------------------------------------
-- Returns, exchanges, store credit
-- ---------------------------------------------------------------------
create table if not exists public.ec_returns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid references public.ec_orders (id) on delete set null,
  number text not null default '' check (length(number) <= 30),
  source text not null default 'owner' check (source in ('owner', 'customer')),
  status text not null default 'requested' check (status in ('requested', 'approved', 'label_sent', 'received', 'inspected', 'refunded', 'exchanged', 'credited', 'rejected', 'closed')),
  reason text not null default 'other' check (reason in ('too_small', 'too_big', 'not_as_described', 'damaged', 'faulty', 'wrong_item', 'changed_mind', 'late', 'other')),
  details text not null default '' check (length(details) <= 2000),
  resolution text not null default 'refund' check (resolution in ('refund', 'exchange', 'store_credit')),
  customer_name text not null default '' check (length(customer_name) <= 200),
  customer_email text not null default '' check (length(customer_email) <= 200),
  refund_amount numeric(12, 2) not null default 0 check (refund_amount >= 0),
  -- What the return shipping cost you (a cost in profit).
  return_shipping_cost numeric(10, 2) not null default 0 check (return_shipping_cost >= 0),
  return_carrier text not null default '' check (length(return_carrier) <= 60),
  return_tracking text not null default '' check (length(return_tracking) <= 100),
  exchange_order_id uuid references public.ec_orders (id) on delete set null,
  photos text[] not null default '{}' check (cardinality(photos) <= 6),
  internal_notes text not null default '' check (length(internal_notes) <= 2000),
  received_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ec_returns_business on public.ec_returns (business_id, status, created_at desc);
create unique index if not exists ec_returns_number on public.ec_returns (business_id, number) where number <> '';

create table if not exists public.ec_return_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  return_id uuid not null references public.ec_returns (id) on delete cascade,
  order_item_id uuid references public.ec_order_items (id) on delete set null,
  variant_id uuid references public.product_variants (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  name text not null default '' check (length(name) <= 300),
  quantity int not null default 1 check (quantity between 1 and 1000),
  -- After inspection.
  outcome text check (outcome is null or outcome in ('restock', 'damaged', 'write_off')),
  inspected_at timestamptz
);
create index if not exists ec_return_items_return on public.ec_return_items (return_id);
create index if not exists ec_return_items_product on public.ec_return_items (business_id, product_id);

create or replace function private.ec_return_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.number = '' then
    perform pg_advisory_xact_lock(hashtext('ec_ret:' || new.business_id::text));
    select 'RET-' || lpad((coalesce(max(nullif(regexp_replace(number, '\D', '', 'g'), '')::bigint), 0) + 1)::text, 4, '0')
    into new.number from public.ec_returns where business_id = new.business_id;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists ec_returns_number on public.ec_returns;
create trigger ec_returns_number before insert or update on public.ec_returns for each row execute function private.ec_return_number();

create table if not exists public.ec_store_credit (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_email text not null check (length(btrim(customer_email)) between 3 and 200),
  amount numeric(12, 2) not null,
  reason text not null default '' check (length(reason) <= 200),
  return_id uuid references public.ec_returns (id) on delete set null,
  order_id uuid references public.ec_orders (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ec_store_credit_customer on public.ec_store_credit (business_id, lower(customer_email));

/**
 * Inspects returned items: [{ "item": return item id, "outcome": "restock" | "damaged" | "write_off" }].
 * Restocked items go back on the shelf (into p_store); damaged / written-off
 * ones are a cost in profit. The return becomes "inspected".
 */
create or replace function public.ec_inspect_return(p_return uuid, p_store uuid, p_items jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.ec_returns;
  x record;
  it public.ec_return_items;
begin
  select * into r from public.ec_returns where id = p_return for update;
  if r.id is null or not (public.is_business_owner(r.business_id) or public.ec_staff_can(r.business_id, 'view_stock')) then
    raise exception 'You can’t inspect this return.' using errcode = 'NXS00';
  end if;
  perform private.check_store(r.business_id, p_store);
  for x in select * from jsonb_to_recordset(coalesce(p_items, '[]')) as t(item uuid, outcome text) loop
    select * into it from public.ec_return_items where id = x.item and return_id = p_return for update;
    if it.id is null or it.inspected_at is not null then continue; end if;
    if x.outcome not in ('restock', 'damaged', 'write_off') then raise exception 'Choose restock, damaged or write off.'; end if;
    if x.outcome = 'restock' and it.variant_id is not null then
      perform private.apply_stock_change(r.business_id, it.variant_id, p_store, 'returned', it.quantity, 'Return ' || r.number);
    elsif it.variant_id is not null then
      insert into public.ec_stock_costs (business_id, variant_id, store_id, reason, quantity, unit_cost, note)
      values (r.business_id, it.variant_id, p_store, 'damaged', it.quantity, private.ec_variant_cost(it.variant_id), 'Return ' || r.number || ' (' || replace(x.outcome, '_', ' ') || ')');
    end if;
    update public.ec_return_items set outcome = x.outcome, inspected_at = now() where id = it.id;
  end loop;
  update public.ec_returns set status = case when status in ('requested', 'approved', 'label_sent', 'received') then 'inspected' else status end,
    received_at = coalesce(received_at, now())
  where id = p_return;
end;
$$;

/**
 * Finishes a return: a refund (manual orders: the order's refunded total goes
 * up; channel orders are refunded in the channel, which then updates NexGain),
 * store credit (added to the customer's balance), or an exchange (the new
 * order made for it).
 */
create or replace function public.ec_resolve_return(p_return uuid, p_resolution text, p_amount numeric, p_exchange_order uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.ec_returns;
  o public.ec_orders;
  ch text;
begin
  select * into r from public.ec_returns where id = p_return for update;
  if r.id is null or not public.is_business_owner(r.business_id) then raise exception 'Only the owner can finish a return.' using errcode = 'NXS00'; end if;
  if p_resolution not in ('refund', 'exchange', 'store_credit') then raise exception 'Choose refund, exchange or store credit.'; end if;
  select * into o from public.ec_orders where id = r.order_id;
  if p_resolution = 'refund' and o.id is not null then
    select kind into ch from public.ec_channels where id = o.channel_id;
    if coalesce(ch, 'manual') in ('manual', 'in_person', 'markets', 'other', 'own_website') or o.external_id is null then
      update public.ec_orders set refunded_total = least(total, refunded_total + coalesce(p_amount, 0)),
        payment_status = case when refunded_total + coalesce(p_amount, 0) >= total then 'refunded' else 'partially_refunded' end,
        status = case when status in ('shipped', 'delivered') then 'returned' else status end
      where id = o.id;
    else
      update public.ec_orders set status = case when status in ('shipped', 'delivered') then 'returned' else status end where id = o.id;
    end if;
  elsif p_resolution = 'store_credit' then
    if coalesce(nullif(btrim(r.customer_email), ''), nullif(btrim(o.customer_email), '')) is null then raise exception 'Add the customer’s email to give store credit.'; end if;
    insert into public.ec_store_credit (business_id, customer_email, amount, reason, return_id, order_id)
    values (r.business_id, lower(coalesce(nullif(btrim(r.customer_email), ''), o.customer_email)), coalesce(p_amount, 0), 'Return ' || r.number, r.id, r.order_id);
    if o.id is not null then update public.ec_orders set status = case when status in ('shipped', 'delivered') then 'returned' else status end where id = o.id; end if;
  else
    if o.id is not null then update public.ec_orders set status = case when status in ('shipped', 'delivered') then 'returned' else status end where id = o.id; end if;
  end if;
  update public.ec_returns set status = case p_resolution when 'refund' then 'refunded' when 'store_credit' then 'credited' else 'exchanged' end,
    resolution = p_resolution, refund_amount = coalesce(p_amount, 0), exchange_order_id = p_exchange_order, resolved_at = now()
  where id = p_return;
  if o.id is not null then
    insert into public.ec_order_events (order_id, business_id, kind, message)
    values (o.id, o.business_id, 'return', 'Return ' || r.number || ': ' || replace(p_resolution, '_', ' ') || case when coalesce(p_amount, 0) > 0 then ' $' || to_char(p_amount, 'FM999,990.00') else '' end);
  end if;
end;
$$;

/** Returns rate per product (last p_days): units sold, units returned, %, main reason. */
create or replace function public.ec_returns_report(p_days int default 180)
returns table (product_id uuid, sold int, returned int, rate numeric, top_reason text)
language sql stable security definer set search_path = '' as $$
  with biz as (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1),
  sold as (
    select i.product_id, sum(i.quantity)::int as qty from public.ec_order_items i join public.ec_orders o on o.id = i.order_id join biz on o.business_id = biz.id
    where o.placed_at > now() - make_interval(days => greatest(p_days, 1)) and o.status <> 'cancelled' and i.product_id is not null group by i.product_id
  ),
  ret as (
    select ri.product_id, sum(ri.quantity)::int as qty, mode() within group (order by r.reason) as reason
    from public.ec_return_items ri join public.ec_returns r on r.id = ri.return_id join biz on r.business_id = biz.id
    where r.created_at > now() - make_interval(days => greatest(p_days, 1)) and r.status <> 'rejected' and ri.product_id is not null group by ri.product_id
  )
  select coalesce(sold.product_id, ret.product_id), coalesce(sold.qty, 0), coalesce(ret.qty, 0),
    case when coalesce(sold.qty, 0) > 0 then round(coalesce(ret.qty, 0)::numeric / sold.qty * 100, 1) else null end, ret.reason
  from sold full join ret on ret.product_id = sold.product_id;
$$;

-- ---------------------------------------------------------------------
-- Warranty claims
-- ---------------------------------------------------------------------
create table if not exists public.ec_warranty_claims (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid references public.ec_orders (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  supplier_id uuid references public.suppliers (id) on delete set null,
  customer_name text not null default '' check (length(customer_name) <= 200),
  customer_email text not null default '' check (length(customer_email) <= 200),
  issue text not null default '' check (length(issue) <= 2000),
  status text not null default 'open' check (status in ('open', 'with_supplier', 'repair', 'replaced', 'refunded', 'rejected', 'closed')),
  cost numeric(10, 2) not null default 0 check (cost >= 0),
  supplier_credit numeric(10, 2) not null default 0 check (supplier_credit >= 0),
  photos text[] not null default '{}' check (cardinality(photos) <= 6),
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ec_warranty_claims_business on public.ec_warranty_claims (business_id, status);

-- ---------------------------------------------------------------------
-- The branded tracking / returns page (docs/order on GitHub Pages + ec-order-page)
-- ---------------------------------------------------------------------
create table if not exists public.ec_page_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  -- The page address: .../order/?s=<slug>
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,40}$'),
  brand_colour text not null default '#0B63E5' check (brand_colour ~ '^#[0-9A-Fa-f]{6}$'),
  returns_enabled boolean not null default true,
  return_window_days int not null default 30 check (return_window_days between 0 and 365),
  returns_policy text not null default '' check (length(returns_policy) <= 4000),
  support_email text not null default '' check (length(support_email) <= 200),
  updated_at timestamptz not null default now()
);

/** The page: an order looked up by number + the customer's email (nothing else is ever shown). */
create or replace function public.ec_page_order(p_slug text, p_number text, p_email text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'business', b.name, 'logo', null, 'colour', ps.brand_colour, 'returnsEnabled', ps.returns_enabled,
    'returnWindowDays', ps.return_window_days, 'policy', ps.returns_policy, 'supportEmail', coalesce(nullif(ps.support_email, ''), b.business_email),
    'order', case when o.id is null then null else jsonb_build_object(
      'number', o.order_number, 'placedAt', o.placed_at, 'status', o.status, 'shippedAt', o.shipped_at, 'deliveredAt', o.delivered_at,
      'carrier', o.carrier, 'trackingNumber', o.tracking_number, 'trackingUrl', o.tracking_url, 'estimatedDelivery', o.estimated_delivery,
      'expectedShipDate', o.expected_ship_date,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'variant', i.variant_name, 'quantity', i.quantity - i.refunded_quantity) order by i.sort), '[]')
                from public.ec_order_items i where i.order_id = o.id),
      'returns', (select coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'status', r.status, 'createdAt', r.created_at)), '[]') from public.ec_returns r where r.order_id = o.id)
    ) end)
  from public.ec_page_settings ps
  join public.businesses b on b.id = ps.business_id
  left join public.ec_orders o on o.business_id = ps.business_id
    and lower(btrim(o.order_number, ' #')) = lower(btrim(p_number, ' #'))
    and lower(btrim(o.customer_email)) = lower(btrim(p_email)) and btrim(p_email) <> ''
  where ps.slug = lower(btrim(p_slug))
  limit 1;
$$;

/** The page: a customer's return request (only for their own order, within the return window). */
create or replace function public.ec_page_request_return(p_slug text, p_number text, p_email text, p_reason text, p_details text, p_resolution text, p_items jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  ps public.ec_page_settings;
  o public.ec_orders;
  rid uuid;
  num text;
  x record;
  it public.ec_order_items;
  n int := 0;
begin
  select * into ps from public.ec_page_settings where slug = lower(btrim(p_slug));
  if ps.business_id is null or not ps.returns_enabled then raise exception 'Returns aren’t open for this store.'; end if;
  select * into o from public.ec_orders where business_id = ps.business_id and lower(btrim(order_number, ' #')) = lower(btrim(p_number, ' #'))
    and lower(btrim(customer_email)) = lower(btrim(p_email)) and btrim(p_email) <> '';
  if o.id is null then raise exception 'We couldn’t find that order. Check the order number and email.'; end if;
  if o.status not in ('shipped', 'delivered') then raise exception 'This order hasn’t been delivered yet.'; end if;
  if coalesce(o.delivered_at, o.shipped_at, o.placed_at) < now() - make_interval(days => ps.return_window_days) then
    raise exception 'This order is past the % day return window.', ps.return_window_days;
  end if;
  if exists (select 1 from public.ec_returns where order_id = o.id and status in ('requested', 'approved', 'label_sent') and source = 'customer'
             and created_at > now() - interval '1 day') then
    raise exception 'You’ve already asked to return this order. We’ll be in touch.';
  end if;
  insert into public.ec_returns (business_id, order_id, source, reason, details, resolution, customer_name, customer_email)
  values (o.business_id, o.id, 'customer',
    case when p_reason in ('too_small', 'too_big', 'not_as_described', 'damaged', 'faulty', 'wrong_item', 'changed_mind', 'late') then p_reason else 'other' end,
    left(coalesce(p_details, ''), 2000), case when p_resolution in ('exchange', 'store_credit') then p_resolution else 'refund' end,
    o.customer_name, o.customer_email)
  returning id, number into rid, num;
  for x in select * from jsonb_to_recordset(coalesce(p_items, '[]')) as t(id uuid, quantity int) loop
    select * into it from public.ec_order_items where id = x.id and order_id = o.id;
    if it.id is null or coalesce(x.quantity, 0) < 1 then continue; end if;
    insert into public.ec_return_items (business_id, return_id, order_item_id, variant_id, product_id, name, quantity)
    values (o.business_id, rid, it.id, it.variant_id, it.product_id, it.name || coalesce(nullif(' · ' || it.variant_name, ' · '), ''), least(x.quantity, it.quantity - it.refunded_quantity));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose at least one item to return.'; end if;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
  select o.business_id, b.owner_id, 'owner', 'ec_return', 'Return requested', num || ' · ' || coalesce(nullif(o.customer_name, ''), 'A customer') || ' · ' || o.order_number,
    coalesce(nullif(o.customer_name, ''), 'A customer') || ' asked to return items from ' || o.order_number || '. Approve it in Shipping › Returns.', rid
  from public.businesses b where b.id = o.business_id;
  return num;
end;
$$;

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['ec_shipping_rates', 'ec_parcel_claims', 'ec_dropship_orders', 'ec_returns', 'ec_return_items', 'ec_store_credit', 'ec_warranty_claims', 'ec_page_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "owner manages %s" on public.%I', t, t);
    execute format('create policy "owner manages %s" on public.%I for all to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id))', t, t);
  end loop;
  -- Packers see the courier rates (choosing a service) and returns to inspect.
  foreach t in array array['ec_shipping_rates'] loop
    execute format('drop policy if exists "staff see %s" on public.%I', t, t);
    execute format('create policy "staff see %s" on public.%I for select to authenticated using (public.ec_staff_can(business_id, ''pack_orders''))', t, t);
  end loop;
  foreach t in array array['ec_returns', 'ec_return_items'] loop
    execute format('drop policy if exists "staff see %s" on public.%I', t, t);
    execute format('create policy "staff see %s" on public.%I for select to authenticated using (public.ec_staff_can(business_id, ''view_stock''))', t, t);
  end loop;
end;
$$;

revoke all on function private.ec_order_fulfiller() from public, anon, authenticated;
revoke all on function private.ec_item_prefer_location() from public, anon, authenticated;
revoke all on function private.ec_order_prefer_location() from public, anon, authenticated;
revoke all on function private.ec_queue_dropship() from public, anon, authenticated;
revoke all on function private.ec_dropship_changed() from public, anon, authenticated;
revoke all on function private.ec_return_number() from public, anon, authenticated;
revoke all on function public.ec_inspect_return(uuid, uuid, jsonb) from public, anon;
revoke all on function public.ec_resolve_return(uuid, text, numeric, uuid) from public, anon;
revoke all on function public.ec_returns_report(int) from public, anon;
grant execute on function public.ec_inspect_return(uuid, uuid, jsonb) to authenticated;
grant execute on function public.ec_resolve_return(uuid, text, numeric, uuid) to authenticated;
grant execute on function public.ec_returns_report(int) to authenticated;
-- The public page only through its edge function (server key).
revoke all on function public.ec_page_order(text, text, text) from public, anon, authenticated;
revoke all on function public.ec_page_request_return(text, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.ec_page_order(text, text, text) to service_role;
grant execute on function public.ec_page_request_return(text, text, text, text, text, text, jsonb) to service_role;
