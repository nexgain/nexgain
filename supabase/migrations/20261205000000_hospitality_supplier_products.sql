-- NexGain Hospitality (restaurants and cafes): which supplier sells what.
-- Still NOT stock tracking. Nothing existing is deleted.
--
--   * hospitality_supplier_products: "Products they sell" on each supplier's
--     page: name, unit, optional pack size ("pack of 12") and optional price.
--     New Order shows only the chosen supplier's products.
--   * hospitality_ingredient_suppliers: which suppliers an ingredient is bought
--     from (one or more). Linking an ingredient to a supplier adds it to that
--     supplier's products automatically (trigger below). Each ingredient's
--     existing "usual supplier" is copied in, with its product.
--   * hospitality_order_items.product_id: the product ordered (for "Repeat last order").
--   * The unit "pack" is added.
-- Row Level Security: each business only ever sees its own rows (the owner).
-- Safe to run more than once. Needs 20261203000000_hospitality_ordering.sql first.

-- ---------------------------------------------------------------------
-- Units: "pack" added (everything already saved stays valid)
-- ---------------------------------------------------------------------
alter table public.hospitality_ingredients drop constraint if exists hospitality_ingredients_unit_check;
alter table public.hospitality_ingredients add constraint hospitality_ingredients_unit_check
  check (unit in ('each', 'kg', 'g', 'L', 'mL', 'pack', 'box', 'carton', 'tray', 'bag', 'dozen'));
alter table public.hospitality_order_items drop constraint if exists hospitality_order_items_unit_check;
alter table public.hospitality_order_items add constraint hospitality_order_items_unit_check
  check (unit in ('each', 'kg', 'g', 'L', 'mL', 'pack', 'box', 'carton', 'tray', 'bag', 'dozen'));

-- ---------------------------------------------------------------------
-- Products each supplier sells
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_supplier_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  supplier_id uuid not null references public.hospitality_suppliers (id) on delete cascade,
  -- The ingredient it is (when it came from one).
  ingredient_id uuid references public.hospitality_ingredients (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 100),
  unit text not null default 'each' check (unit in ('each', 'kg', 'g', 'L', 'mL', 'pack', 'box', 'carton', 'tray', 'bag', 'dozen')),
  pack_size text not null default '' check (length(pack_size) <= 40),
  price numeric(10, 2) check (price is null or price >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Each product once per supplier.
create unique index if not exists hospitality_supplier_products_unique_name on public.hospitality_supplier_products (supplier_id, lower(btrim(name)));
create index if not exists hospitality_supplier_products_business on public.hospitality_supplier_products (business_id);

-- ---------------------------------------------------------------------
-- Which suppliers each ingredient comes from (one or more)
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_ingredient_suppliers (
  business_id uuid not null references public.businesses (id) on delete cascade,
  ingredient_id uuid not null references public.hospitality_ingredients (id) on delete cascade,
  supplier_id uuid not null references public.hospitality_suppliers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (ingredient_id, supplier_id)
);
create index if not exists hospitality_ingredient_suppliers_supplier on public.hospitality_ingredient_suppliers (supplier_id);

-- Linking an ingredient to a supplier adds it to their "Products they sell" (once).
create or replace function private.hospitality_link_adds_product()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.hospitality_supplier_products (business_id, supplier_id, ingredient_id, name, unit)
  select new.business_id, new.supplier_id, i.id, i.name, i.unit
  from public.hospitality_ingredients i
  where i.id = new.ingredient_id
    and not exists (
      select 1 from public.hospitality_supplier_products p
      where p.supplier_id = new.supplier_id and (p.ingredient_id = i.id or lower(btrim(p.name)) = lower(btrim(i.name)))
    );
  return new;
end;
$$;
drop trigger if exists hospitality_ingredient_suppliers_product on public.hospitality_ingredient_suppliers;
create trigger hospitality_ingredient_suppliers_product after insert on public.hospitality_ingredient_suppliers
  for each row execute function private.hospitality_link_adds_product();

-- Existing "usual supplier" choices become links (each adds its product through the trigger).
insert into public.hospitality_ingredient_suppliers (business_id, ingredient_id, supplier_id)
select i.business_id, i.id, i.supplier_id
from public.hospitality_ingredients i
where i.supplier_id is not null
on conflict do nothing;

-- Links made before the trigger existed: their products too.
insert into public.hospitality_supplier_products (business_id, supplier_id, ingredient_id, name, unit)
select l.business_id, l.supplier_id, i.id, i.name, i.unit
from public.hospitality_ingredient_suppliers l
join public.hospitality_ingredients i on i.id = l.ingredient_id
where not exists (
  select 1 from public.hospitality_supplier_products p
  where p.supplier_id = l.supplier_id and (p.ingredient_id = i.id or lower(btrim(p.name)) = lower(btrim(i.name)))
);

-- ---------------------------------------------------------------------
-- Order items: the product ordered
-- ---------------------------------------------------------------------
alter table public.hospitality_order_items
  add column if not exists product_id uuid references public.hospitality_supplier_products (id) on delete set null;

-- ---------------------------------------------------------------------
-- Row Level Security: the business's owner only, links only within the business
-- ---------------------------------------------------------------------
alter table public.hospitality_supplier_products enable row level security;
alter table public.hospitality_ingredient_suppliers enable row level security;

drop policy if exists "owner manages supplier products" on public.hospitality_supplier_products;
create policy "owner manages supplier products" on public.hospitality_supplier_products for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.hospitality_suppliers s where s.id = supplier_id and s.business_id = hospitality_supplier_products.business_id)
    and (ingredient_id is null or exists (select 1 from public.hospitality_ingredients i where i.id = ingredient_id and i.business_id = hospitality_supplier_products.business_id))
  );

drop policy if exists "owner manages ingredient suppliers" on public.hospitality_ingredient_suppliers;
create policy "owner manages ingredient suppliers" on public.hospitality_ingredient_suppliers for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.hospitality_ingredients i where i.id = ingredient_id and i.business_id = hospitality_ingredient_suppliers.business_id)
    and exists (select 1 from public.hospitality_suppliers s where s.id = supplier_id and s.business_id = hospitality_ingredient_suppliers.business_id)
  );

drop policy if exists "owner manages hospitality order items" on public.hospitality_order_items;
create policy "owner manages hospitality order items" on public.hospitality_order_items for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.hospitality_orders o where o.id = order_id and o.business_id = hospitality_order_items.business_id)
    and (ingredient_id is null or exists (select 1 from public.hospitality_ingredients i where i.id = ingredient_id and i.business_id = hospitality_order_items.business_id))
    and (product_id is null or exists (select 1 from public.hospitality_supplier_products p where p.id = product_id and p.business_id = hospitality_order_items.business_id))
  );
