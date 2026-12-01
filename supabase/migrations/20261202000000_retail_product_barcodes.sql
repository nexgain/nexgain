-- NexGain Retail (System 3): one barcode per product, not one per size.
--
--   * products.barcode: each product's own barcode (e.g. "Black NeoVision
--     T-Shirt" has one barcode for S, M, L and XL). A product saved without one
--     gets "NX" and 10 digits made for it, never used before in the business.
--   * product_variants.barcode becomes optional (''), for sizes that already
--     have their own barcode (a supplier's per-size tag, or a NexGain label
--     printed before this change). Those still scan and open that size.
--     NexGain never makes a barcode for a size again.
--   * Every barcode (product or size) is used once only in a business.
--   * Existing products: each one takes its first size's barcode as its own
--     (so labels already printed with it keep working). The other sizes keep
--     theirs, so no printed label stops scanning. Stock isn't touched: it
--     stays on each size.
--   * Staff Scanner: the catalogue includes the product's barcode.
-- Safe to run more than once. Needs the earlier retail migrations first.

-- ---------------------------------------------------------------------
-- Columns and rules
-- ---------------------------------------------------------------------
alter table public.products add column if not exists barcode text not null default '';
alter table public.products add column if not exists barcode_generated boolean not null default false;
alter table public.products drop constraint if exists products_barcode_check;
alter table public.products add constraint products_barcode_check check (barcode = '' or barcode ~ '^[ -~]{1,64}$');

alter table public.product_variants drop constraint if exists product_variants_barcode_check;
alter table public.product_variants add constraint product_variants_barcode_check check (barcode = '' or barcode ~ '^[ -~]{1,64}$');

drop index if exists public.product_variants_unique_barcode;
create unique index if not exists product_variants_unique_barcode on public.product_variants (business_id, barcode) where barcode <> '';
create unique index if not exists products_unique_barcode on public.products (business_id, barcode) where barcode <> '';

/** Whether a barcode is already on a product or size in the business (other than the one being saved). */
create or replace function private.barcode_in_use(p_business uuid, p_code text, p_product uuid, p_variant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.products where business_id = p_business and barcode = p_code and id is distinct from p_product)
      or exists (select 1 from public.product_variants where business_id = p_business and barcode = p_code and id is distinct from p_variant);
$$;

-- Products: a blank barcode gets one made; a typed / scanned one must be new to the business.
create or replace function private.product_barcode()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  candidate text;
begin
  new.barcode := btrim(coalesce(new.barcode, ''));
  if new.barcode <> '' then
    if (tg_op = 'INSERT' or new.barcode is distinct from old.barcode)
       and private.barcode_in_use(new.business_id, new.barcode, new.id, null) then
      raise exception 'That barcode is already on another product. Each barcode can only be used once.' using errcode = '23505';
    end if;
    return new;
  end if;
  loop
    candidate := 'NX' || lpad((floor(random() * 10000000000))::bigint::text, 10, '0');
    exit when not private.barcode_in_use(new.business_id, candidate, null, null);
  end loop;
  new.barcode := candidate;
  new.barcode_generated := true;
  return new;
end;
$$;
drop trigger if exists products_barcode on public.products;
create trigger products_barcode before insert or update of barcode on public.products
  for each row execute function private.product_barcode();

-- Sizes: no barcode is made any more; one that's there must be new to the business.
create or replace function private.product_variant_barcode()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.barcode := btrim(coalesce(new.barcode, ''));
  if new.barcode = '' then
    new.barcode_generated := false;
    return new;
  end if;
  if (tg_op = 'INSERT' or new.barcode is distinct from old.barcode)
     and private.barcode_in_use(new.business_id, new.barcode, null, new.id) then
    raise exception 'That barcode is already on another product. Each barcode can only be used once.' using errcode = '23505';
  end if;
  return new;
end;
$$;
drop trigger if exists product_variants_barcode on public.product_variants;
create trigger product_variants_barcode before insert or update of barcode on public.product_variants
  for each row execute function private.product_variant_barcode();

-- ---------------------------------------------------------------------
-- Existing products: one barcode each (stock isn't touched)
-- ---------------------------------------------------------------------
do $$
declare
  p record;
  v record;
begin
  for p in select id from public.products where barcode = '' loop
    select pv.id, pv.barcode, pv.barcode_generated into v
    from public.product_variants pv
    where pv.product_id = p.id and pv.barcode <> ''
    order by pv.sort, pv.created_at
    limit 1;
    if v.id is not null then
      -- The first size's barcode moves to the product (so its printed labels still scan).
      update public.product_variants set barcode = '' where id = v.id;
      update public.products set barcode = v.barcode, barcode_generated = v.barcode_generated where id = p.id;
    else
      -- No barcode anywhere: the trigger makes one.
      update public.products set barcode = '' where id = p.id;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Staff Scanner: the product's barcode too (still no cost prices or suppliers)
-- ---------------------------------------------------------------------
create or replace function public.retail_staff_catalogue()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.name, 'sku', p.sku, 'barcode', p.barcode, 'brand', p.brand,
    'category', coalesce(c.name, ''), 'sellPrice', p.sell_price, 'gstIncluded', p.gst_included,
    'lowStockLevel', p.low_stock_level, 'photo', p.photos[1],
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'size', v.size, 'colour', v.colour, 'sku', v.sku, 'barcode', v.barcode,
        'stock', coalesce((select jsonb_object_agg(coalesce(l.store_id::text, ''), l.quantity) from public.stock_levels l where l.variant_id = v.id), '{}')
      ) order by v.sort)
      from public.product_variants v where v.product_id = p.id
    ), '[]')
  ) order by p.name), '[]')
  from public.products p
  left join public.product_categories c on c.id = p.category_id
  where p.business_id = public.my_employee_business_id() and not p.archived;
$$;
revoke execute on function public.retail_staff_catalogue() from public, anon;
grant execute on function public.retail_staff_catalogue() to authenticated;
