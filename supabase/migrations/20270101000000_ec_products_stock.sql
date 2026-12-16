-- =====================================================================
-- NexGain E-commerce (System 8), part 2: products, stock & suppliers.
-- Rules: docs/ecommerce/RULES.md. Run after 20261231000000_ecommerce.sql.
--
--   * products / product_variants (NexGain Retail's tables): status
--     (active / draft / archived), compare-at price, landed cost, stock mode
--     (tracked, supplier holds it, print-on-demand, made to order, digital,
--     pre-order), digital file link, pre-order ship date. All optional, so
--     Retail works exactly as before.
--   * ec_channel_prices: a different price on one channel (e.g. Amazon).
--   * ec_bundle_items: what's inside a bundle / kit.
--   * ec_materials (+ movements, + ec_product_materials): raw materials for
--     made-to-order products, with their own stock and reorder level.
--   * ec_batches: batch numbers and expiry dates.
--   * ec_stock_costs: stock written off (damaged, lost, influencer gift,
--     sample, stocktake correction, expired), counted as a cost in profit.
--   * ec_packaging (+ movements): mailers, boxes, tissue, stickers, labels.
--   * suppliers: country, currency, minimum order, payment terms, files;
--     ec_supplier_products: what each supplier sells you and for how much
--     (+ price history for the scorecard and price-rise insights).
--   * ec_purchase_orders (+ lines, payments): purchase orders with the full
--     status list, deposits / balances, currency rate, landed cost (freight,
--     duty, import GST, insurance, other) spread over the units, receiving.
--   * ec_samples: samples from suppliers.
--   * A daily check (8am Brisbane): expiring batches, materials and packaging
--     to reorder, purchase order payments due.
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Products and variants: e-commerce details
-- ---------------------------------------------------------------------
alter table public.products add column if not exists ec_status text not null default 'active';
alter table public.products drop constraint if exists products_ec_status_check;
alter table public.products add constraint products_ec_status_check check (ec_status in ('active', 'draft', 'archived'));
alter table public.products add column if not exists compare_at_price numeric(10, 2) check (compare_at_price is null or compare_at_price >= 0);
alter table public.products add column if not exists landed_cost numeric(10, 2) check (landed_cost is null or landed_cost >= 0);
alter table public.products add column if not exists stock_mode text not null default 'tracked';
alter table public.products drop constraint if exists products_stock_mode_check;
alter table public.products add constraint products_stock_mode_check
  check (stock_mode in ('tracked', 'supplier', 'print_on_demand', 'made_to_order', 'digital', 'preorder'));
alter table public.products add column if not exists digital_url text not null default '' check (length(digital_url) <= 1000);
alter table public.products add column if not exists preorder_ship_date date;
alter table public.products add column if not exists is_bundle boolean not null default false;

alter table public.product_variants add column if not exists stock_mode text;
alter table public.product_variants drop constraint if exists product_variants_stock_mode_check;
alter table public.product_variants add constraint product_variants_stock_mode_check
  check (stock_mode is null or stock_mode in ('tracked', 'supplier', 'print_on_demand', 'made_to_order', 'digital', 'preorder'));
alter table public.product_variants add column if not exists compare_at_price numeric(10, 2) check (compare_at_price is null or compare_at_price >= 0);
alter table public.product_variants add column if not exists landed_cost numeric(10, 2) check (landed_cost is null or landed_cost >= 0);

create index if not exists products_ec_status on public.products (business_id, ec_status, name);

-- "Archived" in e-commerce is the same as Retail's archived flag.
create or replace function private.ec_product_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.ec_status is distinct from old.ec_status then
    new.archived := new.ec_status = 'archived';
  elsif new.archived is distinct from old.archived then
    new.ec_status := case when new.archived then 'archived' else 'active' end;
  end if;
  return new;
end;
$$;
drop trigger if exists products_ec_status_sync on public.products;
create trigger products_ec_status_sync before insert or update on public.products for each row execute function private.ec_product_status();

-- ---------------------------------------------------------------------
-- Price per channel
-- ---------------------------------------------------------------------
create table if not exists public.ec_channel_prices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  channel_id uuid not null references public.ec_channels (id) on delete cascade,
  price numeric(10, 2) not null check (price >= 0),
  updated_at timestamptz not null default now(),
  unique (variant_id, channel_id)
);
create index if not exists ec_channel_prices_business on public.ec_channel_prices (business_id);

-- ---------------------------------------------------------------------
-- Bundles and kits
-- ---------------------------------------------------------------------
create table if not exists public.ec_bundle_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  bundle_product_id uuid not null references public.products (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  quantity int not null default 1 check (quantity between 1 and 1000),
  unique (bundle_product_id, variant_id)
);
create index if not exists ec_bundle_items_business on public.ec_bundle_items (business_id);
create index if not exists ec_bundle_items_variant on public.ec_bundle_items (variant_id);

-- ---------------------------------------------------------------------
-- Raw materials (made to order / handmade)
-- ---------------------------------------------------------------------
create table if not exists public.ec_materials (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  unit text not null default 'each' check (length(unit) <= 20),
  quantity numeric(12, 3) not null default 0,
  reorder_level numeric(12, 3) not null default 0 check (reorder_level >= 0),
  unit_cost numeric(10, 4) check (unit_cost is null or unit_cost >= 0),
  supplier_id uuid references public.suppliers (id) on delete set null,
  notes text not null default '' check (length(notes) <= 500),
  archived boolean not null default false,
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ec_materials_name on public.ec_materials (business_id, lower(btrim(name)));

create table if not exists public.ec_product_materials (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  -- Empty: every variant of the product uses it.
  variant_id uuid references public.product_variants (id) on delete cascade,
  material_id uuid not null references public.ec_materials (id) on delete cascade,
  quantity numeric(12, 3) not null check (quantity > 0)
);
create index if not exists ec_product_materials_product on public.ec_product_materials (product_id);
create index if not exists ec_product_materials_business on public.ec_product_materials (business_id);

create table if not exists public.ec_material_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  material_id uuid not null references public.ec_materials (id) on delete cascade,
  change numeric(12, 3) not null,
  quantity_after numeric(12, 3) not null,
  reason text not null check (reason in ('received', 'used', 'adjusted', 'damaged', 'returned')),
  note text not null default '' check (length(note) <= 300),
  order_id uuid references public.ec_orders (id) on delete set null,
  actor_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists ec_material_movements_material on public.ec_material_movements (material_id, created_at desc);

-- ---------------------------------------------------------------------
-- Batches and expiry dates
-- ---------------------------------------------------------------------
create table if not exists public.ec_batches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  store_id uuid references public.store_locations (id) on delete set null,
  batch_number text not null default '' check (length(batch_number) <= 60),
  expiry_date date,
  quantity int not null default 0 check (quantity >= 0),
  purchase_order_id uuid,
  alerted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ec_batches_expiry on public.ec_batches (business_id, expiry_date) where quantity > 0;
create index if not exists ec_batches_variant on public.ec_batches (variant_id);

-- ---------------------------------------------------------------------
-- Stock written off (a cost in profit)
-- ---------------------------------------------------------------------
create table if not exists public.ec_stock_costs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid references public.product_variants (id) on delete set null,
  store_id uuid references public.store_locations (id) on delete set null,
  reason text not null check (reason in ('damaged', 'lost', 'gift', 'sample', 'stocktake', 'expired', 'packaging', 'material')),
  quantity numeric(12, 3) not null,
  unit_cost numeric(10, 4) not null default 0,
  total numeric(12, 2) generated always as (round(quantity * unit_cost, 2)) stored,
  note text not null default '' check (length(note) <= 300),
  happened_on date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists ec_stock_costs_business on public.ec_stock_costs (business_id, happened_on);

-- ---------------------------------------------------------------------
-- Packaging supplies
-- ---------------------------------------------------------------------
create table if not exists public.ec_packaging (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  kind text not null default 'other' check (kind in ('mailer', 'box', 'tissue', 'sticker', 'label', 'filler', 'tape', 'card', 'other')),
  quantity int not null default 0 check (quantity >= 0),
  reorder_level int not null default 0 check (reorder_level >= 0),
  unit_cost numeric(10, 4) check (unit_cost is null or unit_cost >= 0),
  -- How many go in every order by default (e.g. 1 sticker, 1 thank-you card).
  per_order int not null default 0 check (per_order between 0 and 100),
  supplier_id uuid references public.suppliers (id) on delete set null,
  archived boolean not null default false,
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ec_packaging_name on public.ec_packaging (business_id, lower(btrim(name)));

create table if not exists public.ec_packaging_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  packaging_id uuid not null references public.ec_packaging (id) on delete cascade,
  change int not null,
  quantity_after int not null,
  reason text not null check (reason in ('received', 'used', 'adjusted', 'damaged')),
  order_id uuid references public.ec_orders (id) on delete set null,
  note text not null default '' check (length(note) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists ec_packaging_movements_item on public.ec_packaging_movements (packaging_id, created_at desc);

-- ---------------------------------------------------------------------
-- Suppliers
-- ---------------------------------------------------------------------
alter table public.suppliers add column if not exists country text not null default '' check (length(country) <= 60);
alter table public.suppliers add column if not exists currency text not null default 'AUD' check (currency ~ '^[A-Z]{3}$');
alter table public.suppliers add column if not exists min_order_qty int check (min_order_qty is null or min_order_qty between 0 and 1000000);
alter table public.suppliers add column if not exists payment_terms text not null default '' check (length(payment_terms) <= 200);
alter table public.suppliers add column if not exists files text[] not null default '{}' check (cardinality(files) <= 20);

create table if not exists public.ec_supplier_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  supplier_sku text not null default '' check (length(supplier_sku) <= 80),
  supplier_price numeric(12, 4) check (supplier_price is null or supplier_price >= 0),
  moq int check (moq is null or moq between 0 and 1000000),
  updated_at timestamptz not null default now(),
  unique (supplier_id, variant_id)
);
create index if not exists ec_supplier_products_business on public.ec_supplier_products (business_id);

create table if not exists public.ec_supplier_price_history (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  old_price numeric(12, 4),
  new_price numeric(12, 4),
  changed_at timestamptz not null default now()
);
create index if not exists ec_supplier_price_history_supplier on public.ec_supplier_price_history (supplier_id, changed_at desc);

create or replace function private.ec_supplier_price_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.supplier_price is distinct from old.supplier_price and old.supplier_price is not null then
    insert into public.ec_supplier_price_history (business_id, supplier_id, variant_id, old_price, new_price)
    values (new.business_id, new.supplier_id, new.variant_id, old.supplier_price, new.supplier_price);
  end if;
  return new;
end;
$$;
drop trigger if exists ec_supplier_products_price on public.ec_supplier_products;
create trigger ec_supplier_products_price after update on public.ec_supplier_products for each row execute function private.ec_supplier_price_changed();

-- ---------------------------------------------------------------------
-- Purchase orders
-- ---------------------------------------------------------------------
create table if not exists public.ec_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  supplier_id uuid references public.suppliers (id) on delete set null,
  number text not null default '' check (length(number) <= 30),
  status text not null default 'draft' check (status in ('draft', 'sent', 'confirmed', 'deposit_paid', 'in_production', 'shipped', 'in_transit',
    'arrived', 'partially_received', 'completed', 'cancelled')),
  currency text not null default 'AUD' check (currency ~ '^[A-Z]{3}$'),
  -- 1 unit of the supplier's currency = this many of the business's currency (the rate used).
  fx_rate numeric(14, 6) not null default 1 check (fx_rate > 0),
  order_date date not null default current_date,
  expected_date date,
  -- Where it's received into.
  store_id uuid references public.store_locations (id) on delete set null,
  -- Landed costs (in the business's currency), spread over the units by value.
  freight numeric(12, 2) not null default 0 check (freight >= 0),
  duty numeric(12, 2) not null default 0 check (duty >= 0),
  import_gst numeric(12, 2) not null default 0 check (import_gst >= 0),
  insurance numeric(12, 2) not null default 0 check (insurance >= 0),
  other_fees numeric(12, 2) not null default 0 check (other_fees >= 0),
  -- Import GST is usually claimed back: when true it isn't part of the landed cost.
  import_gst_claimable boolean not null default true,
  deposit_percent numeric(5, 2) not null default 0 check (deposit_percent between 0 and 100),
  notes text not null default '' check (length(notes) <= 2000),
  tracking text not null default '' check (length(tracking) <= 200),
  sent_at timestamptz,
  arrived_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ec_purchase_orders_number on public.ec_purchase_orders (business_id, number) where number <> '';
create index if not exists ec_purchase_orders_status on public.ec_purchase_orders (business_id, status, expected_date);
create index if not exists ec_purchase_orders_supplier on public.ec_purchase_orders (supplier_id);

create table if not exists public.ec_po_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  purchase_order_id uuid not null references public.ec_purchase_orders (id) on delete cascade,
  variant_id uuid references public.product_variants (id) on delete set null,
  -- A material or packaging line instead of a product.
  material_id uuid references public.ec_materials (id) on delete set null,
  packaging_id uuid references public.ec_packaging (id) on delete set null,
  description text not null default '' check (length(description) <= 200),
  quantity int not null check (quantity between 1 and 1000000),
  -- In the supplier's currency.
  unit_cost numeric(12, 4) not null default 0 check (unit_cost >= 0),
  received_qty int not null default 0 check (received_qty >= 0),
  damaged_qty int not null default 0 check (damaged_qty >= 0),
  -- Worked out when received: (unit cost x rate) + its share of the landed costs.
  landed_unit_cost numeric(12, 4),
  sort int not null default 0
);
create index if not exists ec_po_lines_order on public.ec_po_lines (purchase_order_id, sort);

create table if not exists public.ec_po_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  purchase_order_id uuid not null references public.ec_purchase_orders (id) on delete cascade,
  kind text not null default 'deposit' check (kind in ('deposit', 'balance', 'other')),
  -- In the supplier's currency.
  amount numeric(12, 2) not null check (amount >= 0),
  due_date date,
  paid_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ec_po_payments_due on public.ec_po_payments (business_id, due_date) where paid_at is null;

-- PO-0001 and up, per business.
create or replace function private.ec_po_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.number = '' then
    perform pg_advisory_xact_lock(hashtext('ec_po:' || new.business_id::text));
    select 'PO-' || lpad((coalesce(max(nullif(regexp_replace(number, '\D', '', 'g'), '')::bigint), 0) + 1)::text, 4, '0')
    into new.number from public.ec_purchase_orders where business_id = new.business_id;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists ec_purchase_orders_number on public.ec_purchase_orders;
create trigger ec_purchase_orders_number before insert or update on public.ec_purchase_orders for each row execute function private.ec_po_number();

-- ---------------------------------------------------------------------
-- Samples
-- ---------------------------------------------------------------------
create table if not exists public.ec_samples (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  supplier_id uuid references public.suppliers (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 150),
  status text not null default 'ordered' check (status in ('ordered', 'received', 'approved', 'rejected')),
  cost numeric(12, 2) check (cost is null or cost >= 0),
  currency text not null default 'AUD' check (currency ~ '^[A-Z]{3}$'),
  ordered_on date not null default current_date,
  received_on date,
  notes text not null default '' check (length(notes) <= 2000),
  photos text[] not null default '{}' check (cardinality(photos) <= 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ec_samples_business on public.ec_samples (business_id, status);

-- ---------------------------------------------------------------------
-- Changing stock (owner)
-- ---------------------------------------------------------------------

/** The variant's cost: its landed cost, else its cost, else the product's landed cost / cost price. */
create or replace function private.ec_variant_cost(p_variant uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(v.landed_cost, v.cost, p.landed_cost, p.cost_price, 0)
  from public.product_variants v join public.products p on p.id = v.product_id where v.id = p_variant;
$$;

/**
 * A stock write-off or correction with a reason. p_quantity is signed:
 * negative takes stock away (damaged, lost, gift, sample, expired, or a
 * stocktake that found fewer), positive adds it (a stocktake that found more).
 * What's taken away is recorded as a cost (ec_stock_costs) so profit includes it.
 */
create or replace function public.ec_adjust_stock(p_variant uuid, p_store uuid, p_reason text, p_quantity int, p_note text default '')
returns int language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select pv.business_id from public.product_variants pv where pv.id = p_variant);
  allowed boolean;
  left_now int;
  label text;
begin
  allowed := biz is not null and (public.is_business_owner(biz) or public.ec_staff_can(biz, 'edit_products'));
  if not allowed then raise exception 'You can’t change stock here.' using errcode = 'NXS00'; end if;
  if p_reason not in ('damaged', 'lost', 'gift', 'sample', 'stocktake', 'expired') then raise exception 'Choose a reason.'; end if;
  if p_quantity is null or p_quantity = 0 or abs(p_quantity) > 100000 then raise exception 'Enter how many (up to 100000).'; end if;
  if p_quantity > 0 and p_reason <> 'stocktake' then raise exception 'Only a stocktake correction can add stock.'; end if;
  label := case p_reason when 'damaged' then 'Damaged' when 'lost' then 'Lost' when 'gift' then 'Influencer gift' when 'sample' then 'Sample'
    when 'expired' then 'Expired' else 'Stocktake correction' end;
  left_now := private.apply_stock_change(biz, p_variant, p_store, case when p_reason in ('damaged', 'lost', 'expired') then 'damaged' else 'adjusted' end,
    p_quantity, label || coalesce(nullif(': ' || btrim(coalesce(p_note, '')), ': '), ''), null, private.ec_variant_cost(p_variant));
  if p_quantity < 0 then
    insert into public.ec_stock_costs (business_id, variant_id, store_id, reason, quantity, unit_cost, note)
    values (biz, p_variant, p_store, p_reason, -p_quantity, private.ec_variant_cost(p_variant), left(btrim(coalesce(p_note, '')), 300));
  end if;
  return left_now;
end;
$$;

/** Materials: received (+), used / damaged (-), or adjusted to a new count. */
create or replace function public.ec_material_change(p_material uuid, p_reason text, p_change numeric, p_note text default '')
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  m public.ec_materials;
  new_qty numeric;
begin
  select * into m from public.ec_materials where id = p_material for update;
  if m.id is null or not public.is_business_owner(m.business_id) then raise exception 'You can’t change this material.' using errcode = 'NXS00'; end if;
  if p_reason not in ('received', 'used', 'adjusted', 'damaged') then raise exception 'Choose a reason.'; end if;
  new_qty := m.quantity + p_change;
  update public.ec_materials set quantity = new_qty, updated_at = now(),
    alerted_at = case when new_qty > reorder_level then null else alerted_at end
  where id = p_material;
  insert into public.ec_material_movements (business_id, material_id, change, quantity_after, reason, note, actor_name)
  values (m.business_id, p_material, p_change, new_qty, p_reason, left(btrim(coalesce(p_note, '')), 300), private.stock_actor_name(m.business_id));
  if p_reason = 'damaged' and p_change < 0 then
    insert into public.ec_stock_costs (business_id, reason, quantity, unit_cost, note)
    values (m.business_id, 'material', -p_change, coalesce(m.unit_cost, 0), m.name);
  end if;
  return new_qty;
end;
$$;

/** Packaging: received (+), used / damaged (-), adjusted. */
create or replace function public.ec_packaging_change(p_item uuid, p_reason text, p_change int, p_note text default '')
returns int language plpgsql security definer set search_path = '' as $$
declare
  k public.ec_packaging;
  new_qty int;
begin
  select * into k from public.ec_packaging where id = p_item for update;
  if k.id is null or not (public.is_business_owner(k.business_id) or public.ec_staff_can(k.business_id, 'pack_orders')) then
    raise exception 'You can’t change this packaging.' using errcode = 'NXS00';
  end if;
  if p_reason not in ('received', 'used', 'adjusted', 'damaged') then raise exception 'Choose a reason.'; end if;
  new_qty := greatest(k.quantity + p_change, 0);
  update public.ec_packaging set quantity = new_qty, updated_at = now(),
    alerted_at = case when new_qty > reorder_level then null else alerted_at end
  where id = p_item;
  insert into public.ec_packaging_movements (business_id, packaging_id, change, quantity_after, reason, note)
  values (k.business_id, p_item, new_qty - k.quantity, new_qty, p_reason, left(btrim(coalesce(p_note, '')), 300));
  return new_qty;
end;
$$;

-- ---------------------------------------------------------------------
-- Receiving a purchase order
-- ---------------------------------------------------------------------

/**
 * Receives (part of) a purchase order into a stock location:
 *   p_lines = [{ "line": id, "received": 10, "damaged": 1, "batch": "B12", "expiry": "2027-06-30" }]
 * Good units go into stock (logged "Purchase order PO-0001"), damaged ones
 * are recorded as damaged. Each line's landed unit cost is worked out from
 * the supplier price x the rate used, plus its share (by value) of freight,
 * duty, import GST (when not claimable), insurance and other fees, and saved
 * as the variant's landed cost (so product cost = real landed cost).
 * Status becomes partially_received or completed. Returns the new status.
 */
create or replace function public.ec_po_receive(p_po uuid, p_store uuid, p_lines jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  po public.ec_purchase_orders;
  l record;
  v_line public.ec_po_lines;
  total_value numeric;
  extras numeric;
  landed numeric;
  good int;
  outstanding int;
  new_status text;
begin
  select * into po from public.ec_purchase_orders where id = p_po for update;
  if po.id is null or not (public.is_business_owner(po.business_id) or public.ec_staff_can(po.business_id, 'view_stock')) then
    raise exception 'You can’t receive this order.' using errcode = 'NXS00';
  end if;
  if po.status in ('cancelled', 'completed', 'draft') then raise exception 'This order can’t be received (it’s %).', po.status; end if;
  perform private.check_store(po.business_id, p_store);

  select coalesce(sum(quantity * unit_cost), 0) into total_value from public.ec_po_lines where purchase_order_id = p_po;
  extras := po.freight + po.duty + po.insurance + po.other_fees + case when po.import_gst_claimable then 0 else po.import_gst end;

  for l in select * from jsonb_to_recordset(coalesce(p_lines, '[]')) as x(line uuid, received int, damaged int, batch text, expiry date) loop
    select * into v_line from public.ec_po_lines where id = l.line and purchase_order_id = p_po for update;
    if v_line.id is null then raise exception 'That line isn’t on this order.'; end if;
    good := greatest(coalesce(l.received, 0), 0);
    if good = 0 and coalesce(l.damaged, 0) = 0 then continue; end if;
    landed := round(v_line.unit_cost * po.fx_rate
      + case when total_value > 0 then extras * (v_line.quantity * v_line.unit_cost / total_value) / v_line.quantity else extras / greatest(v_line.quantity, 1) end, 4);
    update public.ec_po_lines set received_qty = received_qty + good, damaged_qty = damaged_qty + greatest(coalesce(l.damaged, 0), 0),
      landed_unit_cost = landed
    where id = v_line.id;
    if v_line.variant_id is not null and good > 0 then
      perform private.apply_stock_change(po.business_id, v_line.variant_id, p_store, 'received', good, 'Purchase order ' || po.number, null, landed);
      update public.product_variants set landed_cost = round(landed, 2) where id = v_line.variant_id;
      update public.products set landed_cost = round(landed, 2), updated_at = now()
      where id = (select product_id from public.product_variants where id = v_line.variant_id)
        and (select count(*) from public.product_variants where product_id = (select product_id from public.product_variants where id = v_line.variant_id)) = 1;
      if coalesce(btrim(l.batch), '') <> '' or l.expiry is not null then
        insert into public.ec_batches (business_id, variant_id, store_id, batch_number, expiry_date, quantity, purchase_order_id)
        values (po.business_id, v_line.variant_id, p_store, left(coalesce(btrim(l.batch), ''), 60), l.expiry, good, p_po);
      end if;
    elsif v_line.material_id is not null and good > 0 then
      update public.ec_materials set quantity = quantity + good, unit_cost = landed, alerted_at = null, updated_at = now() where id = v_line.material_id;
      insert into public.ec_material_movements (business_id, material_id, change, quantity_after, reason, note, actor_name)
      select po.business_id, id, good, quantity, 'received', 'Purchase order ' || po.number, private.stock_actor_name(po.business_id)
      from public.ec_materials where id = v_line.material_id;
    elsif v_line.packaging_id is not null and good > 0 then
      update public.ec_packaging set quantity = quantity + good, unit_cost = landed, alerted_at = null, updated_at = now() where id = v_line.packaging_id;
      insert into public.ec_packaging_movements (business_id, packaging_id, change, quantity_after, reason, note)
      select po.business_id, id, good, quantity, 'received', 'Purchase order ' || po.number from public.ec_packaging where id = v_line.packaging_id;
    end if;
    if coalesce(l.damaged, 0) > 0 then
      insert into public.ec_stock_costs (business_id, variant_id, store_id, reason, quantity, unit_cost, note)
      values (po.business_id, v_line.variant_id, p_store, 'damaged', l.damaged, landed, 'Arrived damaged on ' || po.number);
    end if;
  end loop;

  select coalesce(sum(greatest(quantity - received_qty - damaged_qty, 0)), 0) into outstanding from public.ec_po_lines where purchase_order_id = p_po;
  new_status := case when outstanding = 0 then 'completed' else 'partially_received' end;
  update public.ec_purchase_orders set status = new_status, store_id = coalesce(p_store, store_id),
    arrived_at = coalesce(arrived_at, now()), completed_at = case when outstanding = 0 then now() else completed_at end
  where id = p_po;
  return new_status;
end;
$$;

-- ---------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------

/**
 * Stock report per variant: on hand, its value at cost, units sold in the
 * last p_days, when it last sold, and sell-through (sold / (sold + on hand)).
 */
create or replace function public.ec_stock_report(p_days int default 90)
returns table (variant_id uuid, product_id uuid, on_hand int, unit_cost numeric, stock_value numeric, sold int, last_sold_at timestamptz, sell_through numeric)
language sql stable security definer set search_path = '' as $$
  with biz as (
    select x.id from (select coalesce((select id from public.businesses where owner_id = auth.uid() limit 1), public.my_employee_business_id()) as id) x
    where x.id is not null and (public.is_business_owner(x.id) or public.ec_staff_can(x.id, 'view_money'))
  ),
  lv as (
    select l.variant_id, sum(l.quantity)::int as qty from public.stock_levels l join biz on l.business_id = biz.id group by l.variant_id
  ),
  sold as (
    select m.variant_id, (-sum(m.change))::int as qty
    from public.stock_movements m join biz on m.business_id = biz.id
    where m.kind = 'sold' and m.created_at > now() - make_interval(days => greatest(p_days, 1))
    group by m.variant_id
  ),
  last_sale as (
    select m.variant_id, max(m.created_at) as last_at from public.stock_movements m join biz on m.business_id = biz.id where m.kind = 'sold' group by m.variant_id
  )
  select v.id, v.product_id, coalesce(lv.qty, 0), private.ec_variant_cost(v.id),
    round(coalesce(lv.qty, 0) * private.ec_variant_cost(v.id), 2),
    coalesce(sold.qty, 0), last_sale.last_at,
    case when coalesce(sold.qty, 0) + coalesce(lv.qty, 0) > 0
      then round(coalesce(sold.qty, 0)::numeric / (coalesce(sold.qty, 0) + coalesce(lv.qty, 0)) * 100, 1) else 0 end
  from public.product_variants v
  join public.products p on p.id = v.product_id
  join biz on v.business_id = biz.id
  left join lv on lv.variant_id = v.id
  left join sold on sold.variant_id = v.id
  left join last_sale on last_sale.variant_id = v.id
  where not p.archived;
$$;

/** Supplier scorecard: orders, on time %, faulty %, price changes in the last year. */
create or replace function public.ec_supplier_scorecard()
returns table (supplier_id uuid, orders int, on_time_pct numeric, faulty_pct numeric, price_rises int, price_drops int, avg_rise_pct numeric)
language sql stable security definer set search_path = '' as $$
  with biz as (select b.id from public.businesses b where b.owner_id = auth.uid() limit 1)
  select s.id,
    (select count(*)::int from public.ec_purchase_orders o where o.supplier_id = s.id and o.status <> 'cancelled'),
    (select case when count(*) filter (where o.arrived_at is not null and o.expected_date is not null) = 0 then null
       else round(100.0 * count(*) filter (where o.arrived_at is not null and o.expected_date is not null and o.arrived_at::date <= o.expected_date)
         / count(*) filter (where o.arrived_at is not null and o.expected_date is not null), 0) end
     from public.ec_purchase_orders o where o.supplier_id = s.id),
    (select case when coalesce(sum(l.received_qty + l.damaged_qty), 0) = 0 then null
       else round(100.0 * sum(l.damaged_qty) / sum(l.received_qty + l.damaged_qty), 1) end
     from public.ec_po_lines l join public.ec_purchase_orders o on o.id = l.purchase_order_id where o.supplier_id = s.id),
    (select count(*)::int from public.ec_supplier_price_history h where h.supplier_id = s.id and h.new_price > h.old_price and h.changed_at > now() - interval '1 year'),
    (select count(*)::int from public.ec_supplier_price_history h where h.supplier_id = s.id and h.new_price < h.old_price and h.changed_at > now() - interval '1 year'),
    (select round(avg((h.new_price - h.old_price) / nullif(h.old_price, 0) * 100), 1) from public.ec_supplier_price_history h
     where h.supplier_id = s.id and h.new_price > h.old_price and h.changed_at > now() - interval '1 year')
  from public.suppliers s, biz where s.business_id = biz.id;
$$;

-- ---------------------------------------------------------------------
-- Daily check: expiry, materials, packaging, purchase order payments
-- ---------------------------------------------------------------------
create or replace function private.ec_daily_stock_checks()
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  -- Batches expiring in the next 30 days (once per batch).
  for r in
    select bt.id, bt.business_id, b.owner_id, p.name, bt.batch_number, bt.expiry_date, bt.quantity
    from public.ec_batches bt join public.product_variants v on v.id = bt.variant_id join public.products p on p.id = v.product_id
    join public.businesses b on b.id = bt.business_id
    where b.system_type = 'ecommerce' and bt.quantity > 0 and bt.alerted_at is null and bt.expiry_date is not null
      and bt.expiry_date <= current_date + 30
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_expiry', 'Stock expiring soon',
      r.name || ' · ' || r.quantity || ' expire ' || to_char(r.expiry_date, 'DD Mon'),
      r.quantity || ' of ' || r.name || coalesce(' (batch ' || nullif(r.batch_number, '') || ')', '') || ' expire on ' || to_char(r.expiry_date, 'DD Mon YYYY')
        || '. Sell them first, bundle them, or write them off.', r.id);
    update public.ec_batches set alerted_at = now() where id = r.id;
  end loop;

  -- Materials at or below their reorder level.
  for r in
    select m.id, m.business_id, b.owner_id, m.name, m.quantity, m.unit
    from public.ec_materials m join public.businesses b on b.id = m.business_id
    where b.system_type = 'ecommerce' and not m.archived and m.alerted_at is null and m.quantity <= m.reorder_level and m.reorder_level > 0
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_material_low', 'Material to reorder', r.name || ' · ' || r.quantity || ' ' || r.unit || ' left',
      r.name || ' is down to ' || r.quantity || ' ' || r.unit || '. Reorder it so you can keep making orders.', r.id);
    update public.ec_materials set alerted_at = now() where id = r.id;
  end loop;

  -- Packaging at or below its reorder level.
  for r in
    select k.id, k.business_id, b.owner_id, k.name, k.quantity
    from public.ec_packaging k join public.businesses b on b.id = k.business_id
    where b.system_type = 'ecommerce' and not k.archived and k.alerted_at is null and k.quantity <= k.reorder_level and k.reorder_level > 0
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_packaging_low', 'Packaging to reorder', r.name || ' · ' || r.quantity || ' left',
      'You have ' || r.quantity || ' ' || r.name || ' left. Reorder before you run out of packing supplies.', r.id);
    update public.ec_packaging set alerted_at = now() where id = r.id;
  end loop;

  -- Supplier payments due in the next 3 days (or overdue), once.
  for r in
    select p.id, p.business_id, b.owner_id, o.number, p.kind, p.amount, o.currency, p.due_date, s.name as supplier
    from public.ec_po_payments p join public.ec_purchase_orders o on o.id = p.purchase_order_id
    join public.businesses b on b.id = p.business_id left join public.suppliers s on s.id = o.supplier_id
    where p.paid_at is null and p.reminded_at is null and p.due_date is not null and p.due_date <= current_date + 3 and o.status <> 'cancelled'
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_po_payment', initcap(r.kind) || ' payment due',
      r.number || ' · ' || r.currency || ' ' || to_char(r.amount, 'FM999,999,990.00') || ' due ' || to_char(r.due_date, 'DD Mon'),
      'The ' || r.kind || ' for ' || r.number || coalesce(' (' || r.supplier || ')', '') || ' is due on ' || to_char(r.due_date, 'DD Mon YYYY') || '.', r.id);
    update public.ec_po_payments set reminded_at = now() where id = r.id;
  end loop;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'ec-daily-stock-checks';
    -- 8am Brisbane (22:00 UTC).
    perform cron.schedule('ec-daily-stock-checks', '0 22 * * *', 'select private.ec_daily_stock_checks()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['ec_channel_prices', 'ec_bundle_items', 'ec_materials', 'ec_product_materials', 'ec_material_movements', 'ec_batches',
    'ec_stock_costs', 'ec_packaging', 'ec_packaging_movements', 'ec_supplier_products', 'ec_supplier_price_history', 'ec_purchase_orders',
    'ec_po_lines', 'ec_po_payments', 'ec_samples'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "owner manages %s" on public.%I', t, t);
    execute format('create policy "owner manages %s" on public.%I for all to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id))', t, t);
  end loop;
  -- Staff who may see stock see stock-related tables (never costs or supplier prices).
  foreach t in array array['ec_bundle_items', 'ec_materials', 'ec_product_materials', 'ec_batches', 'ec_packaging'] loop
    execute format('drop policy if exists "staff see %s" on public.%I', t, t);
    execute format('create policy "staff see %s" on public.%I for select to authenticated using (public.ec_staff_can(business_id, ''view_stock''))', t, t);
  end loop;
  -- Staff who receive deliveries see open purchase orders and their lines.
  foreach t in array array['ec_purchase_orders', 'ec_po_lines'] loop
    execute format('drop policy if exists "staff see %s" on public.%I', t, t);
    execute format('create policy "staff see %s" on public.%I for select to authenticated using (public.ec_staff_can(business_id, ''view_stock''))', t, t);
  end loop;
end;
$$;

revoke all on function private.ec_product_status() from public, anon, authenticated;
revoke all on function private.ec_supplier_price_changed() from public, anon, authenticated;
revoke all on function private.ec_po_number() from public, anon, authenticated;
revoke all on function private.ec_variant_cost(uuid) from public, anon, authenticated;
revoke all on function private.ec_daily_stock_checks() from public, anon, authenticated;
revoke all on function public.ec_adjust_stock(uuid, uuid, text, int, text) from public, anon;
revoke all on function public.ec_material_change(uuid, text, numeric, text) from public, anon;
revoke all on function public.ec_packaging_change(uuid, text, int, text) from public, anon;
revoke all on function public.ec_po_receive(uuid, uuid, jsonb) from public, anon;
revoke all on function public.ec_stock_report(int) from public, anon;
revoke all on function public.ec_supplier_scorecard() from public, anon;
grant execute on function public.ec_adjust_stock(uuid, uuid, text, int, text) to authenticated;
grant execute on function public.ec_material_change(uuid, text, numeric, text) to authenticated;
grant execute on function public.ec_packaging_change(uuid, text, int, text) to authenticated;
grant execute on function public.ec_po_receive(uuid, uuid, jsonb) to authenticated;
grant execute on function public.ec_stock_report(int) to authenticated;
grant execute on function public.ec_supplier_scorecard() to authenticated;

-- ---------------------------------------------------------------------
-- Home dashboard: low stock counts tracked products only (not bundles,
-- dropship, print-on-demand, digital or pre-order), plus low materials and
-- packaging; deliveries due come from e-commerce purchase orders.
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
    'profit', t.revenue - t.refunds - t.cogs - t.fees - t.shipping,
    'averageOrder', case when t.orders > 0 then round((t.revenue - t.refunds) / t.orders, 2) else 0 end,
    'units', t.units,
    'costsKnown', t.cogs > 0,
    'toShip', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.status in ('unfulfilled', 'packing', 'packed') and o.payment_status in ('paid', 'partially_refunded')),
    'late', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.status in ('unfulfilled', 'packing', 'packed', 'on_hold')
      and o.ship_by < (now() at time zone me.tz)::date),
    'lowStock', (select count(*) from public.product_variants v join public.products p on p.id = v.product_id, me
      where v.business_id = me.id and not p.archived and p.ec_status = 'active' and not p.is_bundle
        and coalesce(v.stock_mode, p.stock_mode) = 'tracked'
        and coalesce((select sum(l.quantity) from public.stock_levels l where l.variant_id = v.id), 0) <= p.low_stock_level)
      + (select count(*) from public.ec_materials m, me where m.business_id = me.id and not m.archived and m.reorder_level > 0 and m.quantity <= m.reorder_level)
      + (select count(*) from public.ec_packaging k, me where k.business_id = me.id and not k.archived and k.reorder_level > 0 and k.quantity <= k.reorder_level),
    'deliveriesDue', (select count(*) from public.ec_purchase_orders po, me where po.business_id = me.id
      and po.status in ('sent', 'confirmed', 'deposit_paid', 'in_production', 'shipped', 'in_transit', 'arrived', 'partially_received')
      and coalesce(po.expected_date, (now() at time zone me.tz)::date) <= (now() at time zone me.tz)::date + 7),
    'products', (select count(*) from public.products p, me where p.business_id = me.id and not p.archived),
    'channels', (select count(*) from public.ec_channels c, me where c.business_id = me.id and c.kind <> 'manual'),
    'connected', (select count(*) from public.ec_channels c, me where c.business_id = me.id and c.status = 'connected')
  )
  from t;
$$;
