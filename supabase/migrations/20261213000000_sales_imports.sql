-- NexGain: sales from tills and online shops (Stage 1: Square).
--
-- Every sale from a connected till or website is saved ONCE (the same sale
-- arriving twice just updates it), with:
--   source          'square' (later 'shopify', 'woocommerce', 'csv'; room for
--                   'tyro', 'lightspeed', 'zeller')
--   channel         'in_person' (the till), 'online' (website), 'qr_table'
--                   (QR / order-at-table) or 'pickup_delivery'
--   payment_method  'card', 'cash', 'other' or 'mixed'
--   total (what the customer paid, incl. GST, not counting tips), gst, tip,
--   fees (the till company's fees), refunded, and when it was sold.
--
--   * pos_sales: one row per sale (all business types), pos_sale_lines: its items.
--   * The items then go into the business type's OWN tables (never mixed):
--       café / restaurant  -> menu_sales + menu_sale_items (matched to menu_items)
--       retail / clothing  -> sales (matched to product_variants; stock goes down)
--       bookings           -> the matching booking is marked paid
--   * pos_item_links: items the owner matched by hand ("Match these items"):
--     NexGain remembers them for every later sale.
--   * pos_sync_state: per connection, when it last synced and the last sale.
--   * pos_webhook_events: webhook events already handled (repeats do nothing).
-- Safe to run again.

-- ---------------------------------------------------------------------
-- Sales (all business types)
-- ---------------------------------------------------------------------
create table if not exists public.pos_sales (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  source text not null check (source in ('square', 'shopify', 'woocommerce', 'csv', 'tyro', 'lightspeed', 'zeller')),
  -- The sale's id at the source (Square: the order id, or the payment id without an order).
  external_id text not null,
  channel text not null default 'in_person' check (channel in ('in_person', 'online', 'qr_table', 'pickup_delivery')),
  payment_method text not null default 'card' check (payment_method in ('card', 'cash', 'other', 'mixed')),
  -- e.g. "Visa ••4242" (never the card number).
  payment_detail text not null default '' check (length(payment_detail) <= 100),
  total numeric(12, 2) not null default 0,
  gst numeric(12, 2) not null default 0,
  tip numeric(12, 2) not null default 0,
  fees numeric(12, 2) not null default 0,
  refunded numeric(12, 2) not null default 0 check (refunded >= 0),
  -- "Flat white ×2, Muffin" (for lists).
  summary text not null default '' check (length(summary) <= 300),
  -- Who served (from the till), e.g. "Alex".
  staff_name text not null default '' check (length(staff_name) <= 100),
  location_name text not null default '' check (length(location_name) <= 100),
  sold_at timestamptz not null,
  -- Where it went in the business type's own tables.
  menu_sale_id uuid references public.menu_sales (id) on delete set null,
  booking_id uuid references public.bookings (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, source, external_id)
);
create index if not exists pos_sales_business_time on public.pos_sales (business_id, sold_at desc);
create index if not exists pos_sales_booking on public.pos_sales (booking_id) where booking_id is not null;

create table if not exists public.pos_sale_lines (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pos_sales (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- How the item is recognised next time: the source's item id, or "name:<item name | option>".
  item_key text not null check (length(item_key) between 1 and 300),
  name text not null default '' check (length(name) <= 200),
  -- e.g. "Large", "M / Black".
  variation text not null default '' check (length(variation) <= 200),
  sku text not null default '' check (length(sku) <= 100),
  quantity numeric(10, 2) not null default 1,
  -- What was paid for this line (after discounts, incl. GST).
  total numeric(12, 2) not null default 0,
  gst numeric(12, 2) not null default 0,
  -- What it was matched to (one or the other, by business type).
  menu_item_id uuid references public.menu_items (id) on delete set null,
  variant_id uuid references public.product_variants (id) on delete set null,
  -- The owner said "not one of mine" (e.g. a gift card): don't ask again.
  ignored boolean not null default false,
  -- Already saved into the business type's tables (stock taken off once only).
  applied boolean not null default false,
  sort int not null default 0
);
create index if not exists pos_sale_lines_sale on public.pos_sale_lines (sale_id);
create index if not exists pos_sale_lines_key on public.pos_sale_lines (business_id, item_key);

create table if not exists public.pos_item_links (
  business_id uuid not null references public.businesses (id) on delete cascade,
  source text not null,
  item_key text not null,
  menu_item_id uuid references public.menu_items (id) on delete cascade,
  variant_id uuid references public.product_variants (id) on delete cascade,
  ignored boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (business_id, source, item_key)
);

create table if not exists public.pos_sync_state (
  business_id uuid not null references public.businesses (id) on delete cascade,
  source text not null,
  -- The first import (the last 90 days): where it's up to, and when it finished.
  sync_cursor text,
  synced_from timestamptz,
  backfill_done_at timestamptz,
  last_synced_at timestamptz,
  last_sale_at timestamptz,
  last_error text not null default '',
  primary key (business_id, source)
);

create table if not exists public.pos_webhook_events (
  source text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  primary key (source, event_id)
);

-- The type tables: where each row came from.
alter table public.menu_sales add column if not exists pos_sale_id uuid references public.pos_sales (id) on delete cascade;
alter table public.menu_sales add column if not exists channel text not null default 'in_person';
alter table public.menu_sales add column if not exists payment_method text;
alter table public.menu_sale_items add column if not exists pos_line_id uuid references public.pos_sale_lines (id) on delete set null;
create unique index if not exists menu_sales_pos_sale on public.menu_sales (pos_sale_id) where pos_sale_id is not null;

alter table public.sales add column if not exists pos_sale_id uuid references public.pos_sales (id) on delete cascade;
alter table public.sales add column if not exists pos_line_id uuid references public.pos_sale_lines (id) on delete set null;
alter table public.sales add column if not exists channel text not null default 'in_person';
create index if not exists sales_pos_line on public.sales (pos_line_id) where pos_line_id is not null;

alter table public.bookings add column if not exists paid_at timestamptz;
alter table public.bookings add column if not exists paid_amount numeric(10, 2);
alter table public.bookings add column if not exists paid_method text;

-- Owners see their sales and sync status; only the server writes them.
alter table public.pos_sales enable row level security;
alter table public.pos_sale_lines enable row level security;
alter table public.pos_item_links enable row level security;
alter table public.pos_sync_state enable row level security;
alter table public.pos_webhook_events enable row level security;
drop policy if exists "owner sees pos sales" on public.pos_sales;
create policy "owner sees pos sales" on public.pos_sales for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owner sees pos sale lines" on public.pos_sale_lines;
create policy "owner sees pos sale lines" on public.pos_sale_lines for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owner sees pos item links" on public.pos_item_links;
create policy "owner sees pos item links" on public.pos_item_links for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owner sees pos sync state" on public.pos_sync_state;
create policy "owner sees pos sync state" on public.pos_sync_state for select to authenticated using (public.is_business_owner(business_id));

-- ---------------------------------------------------------------------
-- Matching an item to the menu / a product
-- ---------------------------------------------------------------------
create or replace function private.pos_norm(t text)
returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(coalesce(t, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

/** Matches one line: the owner's own link first, then a single obvious match. */
create or replace function private.pos_match_line(l public.pos_sale_lines, p_source text, p_type text)
returns public.pos_sale_lines language plpgsql security definer set search_path = '' as $$
declare
  link public.pos_item_links;
  found uuid;
  n int;
begin
  select * into link from public.pos_item_links where business_id = l.business_id and source = p_source and item_key = l.item_key;
  if link.business_id is not null then
    l.menu_item_id := link.menu_item_id;
    l.variant_id := link.variant_id;
    l.ignored := link.ignored;
    return l;
  end if;
  if p_type = 'hospitality' then
    -- The same name ("Flat White"), or the name with its option ("Flat White Large").
    select count(*), min(m.id::text)::uuid into n, found from public.menu_items m
    where m.business_id = l.business_id
      and (private.pos_norm(m.name) = private.pos_norm(l.name)
        or (l.variation <> '' and private.pos_norm(m.name) = private.pos_norm(l.name || ' ' || l.variation)));
    if n = 1 then l.menu_item_id := found; end if;
  elsif p_type = 'retail' then
    -- The SKU / barcode first, then the product name with its size / colour.
    if l.sku <> '' then
      select count(*), min(v.id::text)::uuid into n, found from public.product_variants v
      where v.business_id = l.business_id and (lower(v.sku) = lower(l.sku) or v.barcode = l.sku);
      if n = 1 then l.variant_id := found; return l; end if;
    end if;
    select count(*), min(v.id::text)::uuid into n, found
    from public.product_variants v join public.products p on p.id = v.product_id
    where v.business_id = l.business_id and not p.archived
      and private.pos_norm(p.name) = private.pos_norm(l.name)
      and (l.variation = ''
        or private.pos_norm(concat_ws(' ', nullif(v.size, ''), nullif(v.colour, ''))) = private.pos_norm(l.variation)
        or private.pos_norm(v.size) = private.pos_norm(l.variation));
    if n = 1 then l.variant_id := found; end if;
  end if;
  return l;
end;
$$;

-- ---------------------------------------------------------------------
-- Bookings: link a till payment to its booking (same person, time and amount)
-- ---------------------------------------------------------------------
create or replace function private.pos_match_booking(s public.pos_sales)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  found uuid;
  n int;
  first_name text := split_part(private.pos_norm(s.staff_name), ' ', 1);
begin
  if s.booking_id is not null or s.total <= 0 then return s.booking_id; end if;
  with c as (
    select b.id, st.name as staff
    from public.bookings b join public.booking_staff st on st.id = b.staff_id
    where b.business_id = s.business_id and b.status in ('confirmed', 'completed')
      and b.paid_at is null
      -- Paid between an hour before it starts and four hours after it ends.
      and s.sold_at between b.starts_at - interval '1 hour' and b.ends_at + interval '4 hours'
      -- The whole price, or what was left after a paid deposit.
      and b.price is not null
      and (abs(b.price - s.total) < 0.01
        or (b.payment_status = 'paid' and abs(b.price - (b.deposit_amount - b.deposit_refunded) - s.total) < 0.01))
      and not exists (select 1 from public.pos_sales o where o.booking_id = b.id)
  ),
  -- The till's staff name, when it matches someone, narrows it down.
  named as (select * from c where first_name <> '' and split_part(private.pos_norm(c.staff), ' ', 1) = first_name)
  select count(*), min(id::text)::uuid into n, found
  from (select id from named union all select id from c where not exists (select 1 from named)) x;
  if n <> 1 then return null; end if;
  update public.bookings set paid_at = s.sold_at, paid_amount = s.total, paid_method = s.payment_method, updated_at = now()
  where id = found;
  update public.pos_sales set booking_id = found where id = s.id;
  return found;
end;
$$;

-- ---------------------------------------------------------------------
-- Saving a sale into the business type's own tables
-- (run by the server after each sale is saved; safe to run again)
-- ---------------------------------------------------------------------
create or replace function public.pos_apply_sale(p_sale uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.pos_sales;
  btype text;
  l public.pos_sale_lines;
  ms uuid;
  v_store uuid;
  v_have int;
  qty int;
  take int;
  unit numeric;
  label text;
begin
  select * into s from public.pos_sales where id = p_sale for update;
  if s.id is null then return; end if;
  select system_type into btype from public.businesses where id = s.business_id;

  -- Match any items not matched yet.
  for l in select * from public.pos_sale_lines where sale_id = s.id and menu_item_id is null and variant_id is null and not ignored loop
    l := private.pos_match_line(l, s.source, btype);
    update public.pos_sale_lines set menu_item_id = l.menu_item_id, variant_id = l.variant_id, ignored = l.ignored where id = l.id;
  end loop;

  if btype = 'hospitality' then
    -- One menu sale, its items rebuilt from the lines (so updates and matches show).
    insert into public.menu_sales (business_id, sold_at, source, note, pos_sale_id, channel, payment_method, recorded_by)
    values (s.business_id, s.sold_at, 'import', initcap(s.source), s.id, s.channel, s.payment_method, null)
    on conflict (pos_sale_id) where pos_sale_id is not null
    do update set sold_at = excluded.sold_at, channel = excluded.channel, payment_method = excluded.payment_method
    returning id into ms;
    update public.pos_sales set menu_sale_id = ms where id = s.id;
    delete from public.menu_sale_items where sale_id = ms;
    insert into public.menu_sale_items (sale_id, business_id, menu_item_id, item_name, category_name, quantity, unit_price, unit_cost, pos_line_id)
    select ms, s.business_id, l2.menu_item_id,
      left(coalesce(nullif(btrim(m.name), ''), nullif(btrim(l2.name || coalesce(nullif(' (' || l2.variation || ')', ' ()'), '')), ''), 'Item'), 100),
      coalesce(c.name, ''),
      greatest(l2.quantity, 0.01),
      round(greatest(l2.total, 0) / greatest(l2.quantity, 0.01), 2),
      m.cost, l2.id
    from public.pos_sale_lines l2
    left join public.menu_items m on m.id = l2.menu_item_id
    left join public.menu_categories c on c.id = m.category_id
    where l2.sale_id = s.id and not l2.ignored and l2.quantity > 0;
    update public.pos_sale_lines set applied = true where sale_id = s.id;

  elsif btype = 'retail' then
    for l in select * from public.pos_sale_lines where sale_id = s.id and not applied and not ignored and quantity > 0 order by sort loop
      qty := greatest(round(l.quantity)::int, 1);
      unit := round(l.total / qty, 2);
      label := coalesce(nullif(btrim(l.name), ''), 'Item') || coalesce(nullif(' · ' || l.variation, ' · '), '');
      v_store := null;
      v_have := 0;
      if l.variant_id is not null then
        -- Stock goes down (from the store with the most), never below 0.
        select sl.store_id, sl.quantity into v_store, v_have from public.stock_levels sl
        where sl.variant_id = l.variant_id order by sl.quantity desc limit 1;
        take := least(qty, coalesce(v_have, 0));
        if take > 0 then
          perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'sold', -take,
            initcap(s.source) || ' sale (' || replace(s.channel, '_', ' ') || ')');
        end if;
        select p.name || coalesce(nullif(' · ' || concat_ws(' / ', nullif(v.size, ''), nullif(v.colour, '')), ' · '), '') into label
        from public.product_variants v join public.products p on p.id = v.product_id where v.id = l.variant_id;
      end if;
      insert into public.sales (business_id, variant_id, product_id, item_name, quantity, unit_price, gst_included, total, gst,
        store_id, sold_by, sold_at, pos_sale_id, pos_line_id, channel)
      values (s.business_id, l.variant_id, (select product_id from public.product_variants where id = l.variant_id),
        left(coalesce(label, 'Item'), 200), qty, unit, true, l.total, l.gst,
        v_store, initcap(s.source), s.sold_at, s.id, l.id, s.channel);
      update public.pos_sale_lines set applied = true where id = l.id;
    end loop;

  elsif btype = 'bookings' then
    perform private.pos_match_booking(s);
  end if;

  insert into public.pos_sync_state (business_id, source, last_sale_at, last_synced_at)
  values (s.business_id, s.source, s.sold_at, now())
  on conflict (business_id, source) do update
    set last_sale_at = greatest(coalesce(pos_sync_state.last_sale_at, excluded.last_sale_at), excluded.last_sale_at),
        last_synced_at = now();
end;
$$;

-- ---------------------------------------------------------------------
-- "Match these items": the owner links an item once; NexGain remembers it
-- ---------------------------------------------------------------------

/** Items from the till/website not matched to the menu or a product yet, most sold first. */
create or replace function public.pos_unmatched_items()
returns table (source text, item_key text, name text, variation text, sku text, times_sold numeric, last_sold timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.source, l.item_key, max(l.name), max(l.variation), max(l.sku), sum(l.quantity), max(s.sold_at)
  from public.pos_sale_lines l join public.pos_sales s on s.id = l.sale_id
  join public.businesses b on b.id = l.business_id
  where public.is_business_owner(l.business_id) and b.system_type in ('hospitality', 'retail')
    and l.menu_item_id is null and l.variant_id is null and not l.ignored
  group by s.source, l.item_key
  order by sum(l.quantity) desc, max(s.sold_at) desc
  limit 200;
$$;

/**
 * Links an item from the till/website to a menu item (café) or a product size /
 * colour (retail), or marks it "not one of mine" (p_ignore). Past sales of it
 * are updated too. (Past retail sales don't change stock; new ones do.)
 */
create or replace function public.pos_link_item(p_source text, p_item_key text, p_menu_item uuid, p_variant uuid, p_ignore boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select id from public.businesses where owner_id = auth.uid());
  label text;
begin
  if biz is null then raise exception 'Only the business owner can match items.'; end if;
  if p_menu_item is not null and not exists (select 1 from public.menu_items where id = p_menu_item and business_id = biz) then
    raise exception 'That menu item isn''t in this business.';
  end if;
  if p_variant is not null and not exists (select 1 from public.product_variants where id = p_variant and business_id = biz) then
    raise exception 'That product isn''t in this business.';
  end if;
  if not coalesce(p_ignore, false) and p_menu_item is null and p_variant is null then raise exception 'Choose what it is.'; end if;

  insert into public.pos_item_links (business_id, source, item_key, menu_item_id, variant_id, ignored, updated_at)
  values (biz, p_source, p_item_key, p_menu_item, p_variant, coalesce(p_ignore, false), now())
  on conflict (business_id, source, item_key) do update
    set menu_item_id = excluded.menu_item_id, variant_id = excluded.variant_id, ignored = excluded.ignored, updated_at = now();

  update public.pos_sale_lines l set menu_item_id = p_menu_item, variant_id = p_variant, ignored = coalesce(p_ignore, false)
  from public.pos_sales s
  where s.id = l.sale_id and s.business_id = biz and s.source = p_source and l.item_key = p_item_key;

  -- Café: the past sales' items now count towards that menu item.
  update public.menu_sale_items i set menu_item_id = p_menu_item,
    item_name = coalesce((select left(m.name, 100) from public.menu_items m where m.id = p_menu_item), i.item_name),
    category_name = coalesce((select c.name from public.menu_items m join public.menu_categories c on c.id = m.category_id where m.id = p_menu_item), i.category_name),
    unit_cost = coalesce((select m.cost from public.menu_items m where m.id = p_menu_item), i.unit_cost)
  from public.pos_sale_lines l
  where i.pos_line_id = l.id and l.business_id = biz and l.item_key = p_item_key and p_menu_item is not null;

  -- Retail: the past sales now count towards that product.
  if p_variant is not null then
    select p.name || coalesce(nullif(' · ' || concat_ws(' / ', nullif(v.size, ''), nullif(v.colour, '')), ' · '), '') into label
    from public.product_variants v join public.products p on p.id = v.product_id where v.id = p_variant;
    update public.sales x set variant_id = p_variant, product_id = (select product_id from public.product_variants where id = p_variant), item_name = left(label, 200)
    from public.pos_sale_lines l
    where x.pos_line_id = l.id and l.business_id = biz and l.item_key = p_item_key;
  end if;
  -- "Not one of mine": take it out of the café's sales.
  if coalesce(p_ignore, false) then
    delete from public.menu_sale_items i using public.pos_sale_lines l
    where i.pos_line_id = l.id and l.business_id = biz and l.item_key = p_item_key;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Money in: each day's till / online sales (for Transactions), by source and
-- channel, in the business's time zone. total = paid for the goods (no tips).
-- ---------------------------------------------------------------------
create or replace function public.pos_daily_totals(p_from date)
returns table (day date, source text, channel text, sales int, total numeric, refunded numeric, fees numeric, gst numeric, tips numeric)
language sql stable security definer set search_path = '' as $$
  select (s.sold_at at time zone coalesce(nullif(b.timezone, ''), 'Australia/Brisbane'))::date as day,
    s.source, s.channel, count(*)::int, sum(s.total), sum(s.refunded), sum(s.fees), sum(s.gst), sum(s.tip)
  from public.pos_sales s join public.businesses b on b.id = s.business_id
  where public.is_business_owner(s.business_id) and s.sold_at >= p_from - 1
  group by 1, 2, 3
  order by 1;
$$;
revoke execute on function public.pos_daily_totals(date) from public, anon;
grant execute on function public.pos_daily_totals(date) to authenticated;

revoke execute on function private.pos_norm(text) from public, anon, authenticated;
revoke execute on function private.pos_match_line(public.pos_sale_lines, text, text) from public, anon, authenticated;
revoke execute on function private.pos_match_booking(public.pos_sales) from public, anon, authenticated;
revoke execute on function public.pos_apply_sale(uuid) from public, anon, authenticated;
revoke execute on function public.pos_unmatched_items() from public, anon;
revoke execute on function public.pos_link_item(text, text, uuid, uuid, boolean) from public, anon;
grant execute on function public.pos_unmatched_items() to authenticated;
grant execute on function public.pos_link_item(text, text, uuid, uuid, boolean) to authenticated;
