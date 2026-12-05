-- NexGain Hospitality (System 4): Suppliers and ordering, for restaurants and
-- cafes. This is NOT stock tracking: nothing here counts how much a business
-- has. It only helps owners order food and supplies in from their suppliers.
--
--   * hospitality_suppliers: who they order from (business name, contact,
--     email (required: orders are emailed there), phone, notes).
--   * hospitality_ingredients: what they order (Burger Bun, Chicken Breast,
--     napkins...), each saved once for the whole business, with the unit it's
--     ordered in (each, kg, g, L, mL, carton, box, tray, bag, dozen) and an
--     optional usual supplier.
--   * hospitality_menu_item_ingredients: which menu items use which
--     ingredients (one ingredient can be in many menu items).
--   * hospitality_orders: orders to a supplier: PO-0001 numbers (per
--     business), notes, requested delivery date, and Draft / Sent / Received.
--     "Received" is only a label: it never changes anything else.
--   * hospitality_order_items: what was ordered: the name and unit at the
--     time (kept even if the ingredient is later renamed or deleted) and the amount.
-- Row Level Security: each business only ever sees its own rows (the owner).
-- Safe to run more than once. Needs 20261128000000_hospitality.sql first.

-- ---------------------------------------------------------------------
-- Suppliers
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_suppliers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  contact_name text not null default '' check (length(contact_name) <= 100),
  email text not null check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and length(email) <= 200),
  phone text not null default '' check (length(phone) <= 40),
  notes text not null default '' check (length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hospitality_suppliers_unique_name on public.hospitality_suppliers (business_id, lower(btrim(name)));

-- ---------------------------------------------------------------------
-- Ingredients and supplies (shared across the business's menu)
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_ingredients (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  unit text not null default 'each' check (unit in ('each', 'kg', 'g', 'L', 'mL', 'carton', 'box', 'tray', 'bag', 'dozen')),
  supplier_id uuid references public.hospitality_suppliers (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- "Burger Bun" is saved once per business.
create unique index if not exists hospitality_ingredients_unique_name on public.hospitality_ingredients (business_id, lower(btrim(name)));

create table if not exists public.hospitality_menu_item_ingredients (
  business_id uuid not null references public.businesses (id) on delete cascade,
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  ingredient_id uuid not null references public.hospitality_ingredients (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (menu_item_id, ingredient_id)
);
create index if not exists hospitality_menu_item_ingredients_ingredient on public.hospitality_menu_item_ingredients (ingredient_id);

-- ---------------------------------------------------------------------
-- Orders to suppliers
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- PO-0001, PO-0002... per business (set automatically).
  number text not null default '',
  supplier_id uuid references public.hospitality_suppliers (id) on delete set null,
  -- Kept so past orders still show who they went to if the supplier is deleted.
  supplier_name text not null default '' check (length(supplier_name) <= 100),
  status text not null default 'draft' check (status in ('draft', 'sent', 'received')),
  notes text not null default '' check (length(notes) <= 1000),
  requested_date date,
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hospitality_orders_business on public.hospitality_orders (business_id, created_at desc);

create table if not exists public.hospitality_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.hospitality_orders (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  ingredient_id uuid references public.hospitality_ingredients (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 100),
  unit text not null check (unit in ('each', 'kg', 'g', 'L', 'mL', 'carton', 'box', 'tray', 'bag', 'dozen')),
  quantity numeric(10, 3) not null check (quantity > 0 and quantity <= 100000),
  sort int not null default 0
);
create index if not exists hospitality_order_items_order on public.hospitality_order_items (order_id);

-- Order numbers: PO-0001 and up, per business.
create or replace function private.hospitality_order_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.number = '' then
    perform pg_advisory_xact_lock(hashtext('hospitality_orders:' || new.business_id::text));
    select 'PO-' || lpad((coalesce(max(nullif(regexp_replace(number, '\D', '', 'g'), '')::int), 0) + 1)::text, 4, '0')
    into new.number from public.hospitality_orders where business_id = new.business_id;
  end if;
  return new;
end;
$$;
drop trigger if exists hospitality_orders_number on public.hospitality_orders;
create trigger hospitality_orders_number before insert on public.hospitality_orders
  for each row execute function private.hospitality_order_number();

-- ---------------------------------------------------------------------
-- Row Level Security: the business's owner only, and links only within the business
-- ---------------------------------------------------------------------
alter table public.hospitality_suppliers enable row level security;
alter table public.hospitality_ingredients enable row level security;
alter table public.hospitality_menu_item_ingredients enable row level security;
alter table public.hospitality_orders enable row level security;
alter table public.hospitality_order_items enable row level security;

drop policy if exists "owner manages hospitality suppliers" on public.hospitality_suppliers;
create policy "owner manages hospitality suppliers" on public.hospitality_suppliers for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

drop policy if exists "owner manages hospitality ingredients" on public.hospitality_ingredients;
create policy "owner manages hospitality ingredients" on public.hospitality_ingredients for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and (supplier_id is null or exists (select 1 from public.hospitality_suppliers s where s.id = supplier_id and s.business_id = hospitality_ingredients.business_id))
  );

drop policy if exists "owner manages menu item ingredients" on public.hospitality_menu_item_ingredients;
create policy "owner manages menu item ingredients" on public.hospitality_menu_item_ingredients for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.menu_items m where m.id = menu_item_id and m.business_id = hospitality_menu_item_ingredients.business_id)
    and exists (select 1 from public.hospitality_ingredients i where i.id = ingredient_id and i.business_id = hospitality_menu_item_ingredients.business_id)
  );

drop policy if exists "owner manages hospitality orders" on public.hospitality_orders;
create policy "owner manages hospitality orders" on public.hospitality_orders for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and (supplier_id is null or exists (select 1 from public.hospitality_suppliers s where s.id = supplier_id and s.business_id = hospitality_orders.business_id))
  );

drop policy if exists "owner manages hospitality order items" on public.hospitality_order_items;
create policy "owner manages hospitality order items" on public.hospitality_order_items for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.hospitality_orders o where o.id = order_id and o.business_id = hospitality_order_items.business_id)
    and (ingredient_id is null or exists (select 1 from public.hospitality_ingredients i where i.id = ingredient_id and i.business_id = hospitality_order_items.business_id))
  );
