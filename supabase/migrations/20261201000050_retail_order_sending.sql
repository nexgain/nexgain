-- NexGain Retail (System 3): sending orders to suppliers, and low stock colours.
--   * suppliers.address: the supplier's address (shown in Choose supplier and on
--     the purchase order PDF).
--   * products.low_stock_level: new products start at 10 (was 5). Products
--     already saved keep the level they have.
--   * Row Level Security on every table used here, again (safe to repeat): each
--     business only ever sees and changes its own suppliers, products, orders
--     and order items.
-- The orders themselves (purchase_orders with PO-0001 numbers and statuses,
-- purchase_order_lines with each item and quantity, and "Mark as received"
-- adding the quantities to stock) come from 20261127000300_retail_orders.sql;
-- products.supplier_id and products.low_stock_level from 20261127000200_retail_stock.sql.
-- Safe to run more than once. Needs the earlier retail migrations first.

alter table public.suppliers add column if not exists address text not null default '' check (length(address) <= 300);

alter table public.products alter column low_stock_level set default 10;

-- Row Level Security: owners only, their own business only.
alter table public.suppliers enable row level security;
alter table public.products enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;

drop policy if exists "owner manages suppliers" on public.suppliers;
create policy "owner manages suppliers" on public.suppliers for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

drop policy if exists "owner manages products" on public.products;
create policy "owner manages products" on public.products for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

drop policy if exists "owner manages purchase orders" on public.purchase_orders;
create policy "owner manages purchase orders" on public.purchase_orders for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    -- The supplier must be one of this business's own.
    and (supplier_id is null or exists (select 1 from public.suppliers s where s.id = supplier_id and s.business_id = purchase_orders.business_id))
  );

drop policy if exists "owner manages purchase order lines" on public.purchase_order_lines;
create policy "owner manages purchase order lines" on public.purchase_order_lines for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and exists (select 1 from public.purchase_orders o where o.id = order_id and o.business_id = purchase_order_lines.business_id)
    and exists (select 1 from public.product_variants v where v.id = variant_id and v.business_id = purchase_order_lines.business_id)
  );
