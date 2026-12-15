-- =====================================================================
-- NexGain: Lightspeed Retail (X-Series) till, for NexGain Retail (shops and
-- clothing) and Entertainment & Leisure. Builds on the existing sales import
-- (20261213000000_sales_imports.sql, 20261214000000_stripe_sales.sql); nothing
-- here changes how Square or Stripe sales work.
--
--   connected_accounts  can now hold a 'lightspeed' connection. Its tokens stay
--                       encrypted, server-only (no access from the app), as for
--                       Square. external_id = the store's domain prefix.
--   pos_sales           status ('completed' / 'voided'), return_of (a return rung up
--                       as its own sale points at the original), duplicate_of (a card
--                       payment from Square / Stripe / Tyro / Zeller that is the same
--                       sale as a Lightspeed till sale: kept, linked, never counted twice).
--   pos_sale_lines      discount.
--   pos_sync_state      catalog_cursor / catalog_done_at (the first product import).
--   pos_import_catalog  the store's products into NexGain: retail -> matched by SKU or
--                       barcode, the rest created (never twice); leisure -> menu items.
--   pos_apply_sale      voided sales reversed; returns taken off the original (retail:
--                       stock back); duplicates linked instead of double counted.
--   pos_daily_totals    leaves out voided sales and duplicates.
--   Timer               every 5 minutes, lightspeed-poll catches up every store
--                       (Lightspeed itself says webhooks can be missed).
--
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Connections and columns
-- ---------------------------------------------------------------------
alter table public.connected_accounts drop constraint if exists connected_accounts_provider_check;
alter table public.connected_accounts add constraint connected_accounts_provider_check
  check (provider in ('google', 'microsoft', 'square', 'lightspeed'));

alter table public.pos_sales add column if not exists status text not null default 'completed';
alter table public.pos_sales drop constraint if exists pos_sales_status_check;
alter table public.pos_sales add constraint pos_sales_status_check check (status in ('completed', 'voided'));
-- A return rung up as its own sale (Lightspeed): the original sale.
alter table public.pos_sales add column if not exists return_of uuid references public.pos_sales (id) on delete set null;
alter table public.pos_sales add column if not exists return_of_external text not null default '';
-- The same sale seen twice (the card payment AND the till sale): this one isn't counted.
alter table public.pos_sales add column if not exists duplicate_of uuid references public.pos_sales (id) on delete set null;
create index if not exists pos_sales_return_of on public.pos_sales (return_of) where return_of is not null;
create index if not exists pos_sales_duplicate_of on public.pos_sales (duplicate_of) where duplicate_of is not null;

alter table public.pos_sale_lines add column if not exists discount numeric(12, 2) not null default 0;

alter table public.pos_sync_state add column if not exists catalog_cursor text;
alter table public.pos_sync_state add column if not exists catalog_done_at timestamptz;

-- ---------------------------------------------------------------------
-- The store's products into NexGain (called by the Lightspeed sync, server only)
-- ---------------------------------------------------------------------
-- p_items: [{ key, family, name, variant, sku, barcode, price, category }]
create or replace function public.pos_import_catalog(p_business uuid, p_source text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  btype text;
  it jsonb;
  k text;
  n int;
  v uuid;
  prod uuid;
  cat uuid;
  mi uuid;
  bc text;
  generated boolean;
  full_name text;
  matched int := 0;
  created int := 0;
begin
  select system_type into btype from public.businesses where id = p_business;
  if btype not in ('retail', 'leisure', 'hospitality') then return jsonb_build_object('matched', 0, 'created', 0); end if;

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    k := left(coalesce(it ->> 'key', ''), 300);
    if k = '' or coalesce(btrim(it ->> 'name'), '') = '' then continue; end if;
    -- Seen before (imported, or matched by hand): never twice.
    if exists (select 1 from public.pos_item_links l where l.business_id = p_business and l.source = p_source and l.item_key = k) then continue; end if;

    if btype = 'retail' then
      v := null;
      -- An existing product: the same SKU, then the same barcode (exactly one match only).
      if coalesce(it ->> 'sku', '') <> '' then
        select count(*), min(pv.id::text)::uuid into n, v from public.product_variants pv
        where pv.business_id = p_business and (lower(pv.sku) = lower(it ->> 'sku') or pv.barcode = it ->> 'sku')
          -- Not one already linked to a different Lightspeed product.
          and not exists (select 1 from public.pos_item_links li where li.variant_id = pv.id and li.source = p_source and li.item_key <> k);
        if n <> 1 then v := null; end if;
      end if;
      if v is null and coalesce(it ->> 'barcode', '') <> '' then
        select count(*), min(pv.id::text)::uuid into n, v from public.product_variants pv
        where pv.business_id = p_business and (pv.barcode = it ->> 'barcode' or lower(pv.sku) = lower(it ->> 'barcode'))
          and not exists (select 1 from public.pos_item_links li where li.variant_id = pv.id and li.source = p_source and li.item_key <> k);
        if n <> 1 then v := null; end if;
      end if;

      if v is not null then
        matched := matched + 1;
      else
        -- New: one product per name (a Lightspeed product family), one variant per option.
        select count(*), min(p.id::text)::uuid into n, prod from public.products p
        where p.business_id = p_business and not p.archived and private.pos_norm(p.name) = private.pos_norm(it ->> 'name');
        if n <> 1 then
          cat := null;
          if coalesce(btrim(it ->> 'category'), '') <> '' then
            select c.id into cat from public.product_categories c where c.business_id = p_business and lower(btrim(c.name)) = lower(btrim(it ->> 'category'));
            if cat is null then
              insert into public.product_categories (business_id, name, sort)
              values (p_business, left(btrim(it ->> 'category'), 60), (select coalesce(max(sort), 0) + 1 from public.product_categories where business_id = p_business))
              returning id into cat;
            end if;
          end if;
          insert into public.products (business_id, name, category_id, sell_price)
          values (p_business, left(btrim(it ->> 'name'), 120), cat, nullif(round(coalesce((it ->> 'price')::numeric, 0), 2), 0))
          returning id into prod;
        end if;
        -- Its barcode if it's free and printable, else its SKU, else one NexGain makes.
        bc := coalesce(nullif(btrim(it ->> 'barcode'), ''), nullif(btrim(it ->> 'sku'), ''));
        generated := false;
        if bc is null or bc !~ '^[ -~]{1,64}$' or exists (select 1 from public.product_variants pv where pv.business_id = p_business and pv.barcode = bc) then
          bc := 'LS' || upper(substr(md5(p_business::text || k), 1, 12));
          generated := true;
        end if;
        v := null;
        insert into public.product_variants (business_id, product_id, size, sku, barcode, barcode_generated)
        values (p_business, prod, left(coalesce(it ->> 'variant', ''), 40), left(coalesce(it ->> 'sku', ''), 60), bc, generated)
        on conflict do nothing
        returning id into v;
        if v is null then
          select pv.id into v from public.product_variants pv
          where pv.product_id = prod and lower(pv.size) = lower(left(coalesce(it ->> 'variant', ''), 40)) and pv.colour = '';
        end if;
        if v is null then continue; end if;
        created := created + 1;
      end if;
      insert into public.pos_item_links (business_id, source, item_key, variant_id) values (p_business, p_source, k, v)
      on conflict (business_id, source, item_key) do nothing;

    else
      -- Entertainment & leisure (and cafés): drinks, snacks, games, entry passes... as menu items.
      full_name := left(btrim(it ->> 'name') || coalesce(nullif(' ' || btrim(it ->> 'variant'), ' '), ''), 100);
      select count(*), min(m.id::text)::uuid into n, mi from public.menu_items m
      where m.business_id = p_business and private.pos_norm(m.name) = private.pos_norm(full_name);
      if n = 1 then
        matched := matched + 1;
      else
        cat := null;
        select c.id into cat from public.menu_categories c
        where c.business_id = p_business and lower(btrim(c.name)) = lower(btrim(coalesce(nullif(it ->> 'category', ''), 'Till items')))
        limit 1;
        if cat is null then
          insert into public.menu_categories (business_id, name, sort)
          values (p_business, left(btrim(coalesce(nullif(it ->> 'category', ''), 'Till items')), 60),
            (select coalesce(max(sort), 0) + 1 from public.menu_categories where business_id = p_business))
          returning id into cat;
        end if;
        insert into public.menu_items (business_id, category_id, name, price)
        values (p_business, cat, full_name, greatest(round(coalesce((it ->> 'price')::numeric, 0), 2), 0))
        returning id into mi;
        created := created + 1;
      end if;
      insert into public.pos_item_links (business_id, source, item_key, menu_item_id) values (p_business, p_source, k, mi)
      on conflict (business_id, source, item_key) do nothing;
    end if;
  end loop;
  return jsonb_build_object('matched', matched, 'created', created);
end;
$$;
revoke all on function public.pos_import_catalog(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.pos_import_catalog(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- Taking a sale back out (a duplicate card payment): stock back, its rows removed
-- ---------------------------------------------------------------------
create or replace function private.pos_unapply_sale(p_sale uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.pos_sales;
  btype text;
  l public.pos_sale_lines;
  v_store uuid;
begin
  select * into s from public.pos_sales where id = p_sale;
  if s.id is null then return; end if;
  select system_type into btype from public.businesses where id = s.business_id;
  if btype = 'retail' then
    if not s.restocked then
      for l in select * from public.pos_sale_lines where sale_id = s.id and applied and variant_id is not null and stock_taken > 0 loop
        select sl.store_id into v_store from public.stock_levels sl where sl.variant_id = l.variant_id order by sl.quantity desc limit 1;
        perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'returned', l.stock_taken, initcap(s.source) || ' sale linked to the till sale');
      end loop;
    end if;
    delete from public.sales where pos_sale_id = s.id;
  elsif btype in ('hospitality', 'leisure') then
    update public.pos_sales set menu_sale_id = null where id = s.id;
    delete from public.menu_sales where pos_sale_id = s.id;
  end if;
  update public.pos_sale_lines set applied = false, stock_taken = 0 where sale_id = s.id;
end;
$$;
revoke all on function private.pos_unapply_sale(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Filing a sale (replaces the version in 20261214000000_stripe_sales.sql;
-- unchanged for completed Square / Stripe sales with no Lightspeed till)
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
  other uuid;
  orig uuid;
begin
  select * into s from public.pos_sales where id = p_sale for update;
  if s.id is null then return; end if;
  select system_type into btype from public.businesses where id = s.business_id;

  -- Already counted as part of a till sale: nothing to file.
  if s.duplicate_of is not null then return; end if;

  -- A voided sale cancels its returns too (so stock and revenue end up exactly as before the sale).
  if s.status = 'voided' then
    for other in select r.id from public.pos_sales r where r.return_of = s.id and r.status = 'completed' loop
      update public.pos_sales set status = 'voided' where id = other;
      perform public.pos_apply_sale(other);
    end loop;
  end if;

  -- A return whose original arrived later: link it now (and the original picks up its returns).
  if s.return_of is null and s.return_of_external <> '' then
    select o.id into orig from public.pos_sales o
    where o.business_id = s.business_id and o.source = s.source and o.external_id = s.return_of_external;
    if orig is not null then
      update public.pos_sales set return_of = orig where id = s.id;
      s.return_of := orig;
    end if;
  end if;
  if s.return_of is null then
    update public.pos_sales r set return_of = s.id
    where r.business_id = s.business_id and r.source = s.source and r.return_of is null and r.return_of_external = s.external_id and s.external_id <> '';
  end if;

  -- The same sale seen twice: a till sale (Lightspeed) and the card payment for it
  -- (Square / Stripe / Tyro / Zeller): the same amount within 10 minutes, one to one.
  -- The till sale is the main record; the payment is kept but linked (duplicate_of).
  if s.status = 'completed' and s.total > 0 and s.return_of is null then
    if s.source = 'lightspeed' then
      select o.id into other from public.pos_sales o
      where o.business_id = s.business_id and o.source in ('square', 'stripe', 'tyro', 'zeller') and o.channel = 'in_person'
        and o.duplicate_of is null and o.status = 'completed' and abs(o.total - s.total) <= 0.01
        and o.sold_at between s.sold_at - interval '10 minutes' and s.sold_at + interval '10 minutes'
        and not exists (select 1 from public.pos_sales d where d.duplicate_of = s.id)
      order by abs(extract(epoch from o.sold_at - s.sold_at))
      limit 1;
      if other is not null then
        update public.pos_sales set duplicate_of = s.id where id = other;
        perform private.pos_unapply_sale(other);
      end if;
    elsif s.source in ('square', 'stripe', 'tyro', 'zeller') and s.channel = 'in_person' then
      select t.id into other from public.pos_sales t
      where t.business_id = s.business_id and t.source = 'lightspeed' and t.status = 'completed' and t.return_of is null
        and abs(t.total - s.total) <= 0.01
        and t.sold_at between s.sold_at - interval '10 minutes' and s.sold_at + interval '10 minutes'
        and not exists (select 1 from public.pos_sales d where d.duplicate_of = t.id and d.id <> s.id)
      order by abs(extract(epoch from t.sold_at - s.sold_at))
      limit 1;
      if other is not null then
        update public.pos_sales set duplicate_of = other where id = s.id;
        perform private.pos_unapply_sale(s.id);
        return;
      end if;
    end if;
  end if;

  -- Match any items not matched yet.
  for l in select * from public.pos_sale_lines where sale_id = s.id and menu_item_id is null and variant_id is null and not ignored and not one_off loop
    l := private.pos_match_line(l, s.source, btype);
    update public.pos_sale_lines set menu_item_id = l.menu_item_id, variant_id = l.variant_id, ignored = l.ignored where id = l.id;
  end loop;

  if btype in ('hospitality', 'leisure') then
    if s.return_of is not null then
      -- A return: no sale of its own; the original is filed again without the returned items.
      update public.pos_sale_lines set applied = true where sale_id = s.id;
      perform public.pos_apply_sale(s.return_of);
    else
      -- One menu sale, its items rebuilt from the lines (so updates, matches and returns show).
      insert into public.menu_sales (business_id, sold_at, source, note, pos_sale_id, channel, payment_method, recorded_by)
      values (s.business_id, s.sold_at, 'import', initcap(s.source), s.id, s.channel, s.payment_method, null)
      on conflict (pos_sale_id) where pos_sale_id is not null
      do update set sold_at = excluded.sold_at, channel = excluded.channel, payment_method = excluded.payment_method
      returning id into ms;
      update public.pos_sales set menu_sale_id = ms where id = s.id;
      delete from public.menu_sale_items where sale_id = ms;
      -- Voided: no items (no revenue). Otherwise each item less what was returned.
      if s.status <> 'voided' then
        insert into public.menu_sale_items (sale_id, business_id, menu_item_id, item_name, category_name, quantity, unit_price, unit_cost, pos_line_id)
        select ms, s.business_id, x.menu_item_id, x.item_name, x.category_name, x.net_qty, round(greatest(x.total, 0) / x.quantity, 2), x.cost, x.id
        from (
          select l2.id, l2.menu_item_id, l2.quantity, l2.total, m.cost,
            left(coalesce(nullif(btrim(m.name), ''), nullif(btrim(l2.name || coalesce(nullif(' (' || l2.variation || ')', ' ()'), '')), ''), 'Item'), 100) as item_name,
            coalesce(c.name, '') as category_name,
            l2.quantity - coalesce((
              select sum(abs(r.quantity)) from public.pos_sale_lines r join public.pos_sales rs on rs.id = r.sale_id
              where rs.return_of = s.id and rs.status = 'completed' and r.item_key = l2.item_key and r.quantity < 0
            ), 0) as net_qty
          from public.pos_sale_lines l2
          left join public.menu_items m on m.id = l2.menu_item_id
          left join public.menu_categories c on c.id = m.category_id
          where l2.sale_id = s.id and not l2.ignored and l2.quantity > 0
        ) x
        where x.net_qty >= 0.01;
      end if;
      update public.pos_sale_lines set applied = true where sale_id = s.id;
    end if;

  elsif btype = 'retail' then
    if s.status = 'voided' then
      -- Cancelled after it was rung up: stock back and the sale reversed (once).
      if not s.restocked then
        for l in select * from public.pos_sale_lines where sale_id = s.id and applied and not ignored order by sort loop
          if l.variant_id is not null and l.stock_taken <> 0 then
            select sl.store_id into v_store from public.stock_levels sl where sl.variant_id = l.variant_id order by sl.quantity desc limit 1;
            if l.stock_taken > 0 then
              perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'returned', l.stock_taken, initcap(s.source) || ' sale voided');
            else
              -- A voided return: the returned stock goes out again (never below 0).
              select coalesce(sum(sl.quantity), 0) into v_have from public.stock_levels sl where sl.variant_id = l.variant_id and sl.store_id is not distinct from v_store;
              take := least(abs(l.stock_taken), v_have);
              if take > 0 then
                perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'sold', -take, initcap(s.source) || ' return voided');
              end if;
            end if;
          end if;
          insert into public.sales (business_id, variant_id, product_id, item_name, quantity, unit_price, gst_included, total, gst,
            store_id, sold_by, sold_at, pos_sale_id, pos_line_id, channel)
          select x.business_id, x.variant_id, x.product_id, x.item_name, -x.quantity, x.unit_price, x.gst_included, -x.total, -x.gst,
            x.store_id, x.sold_by, now(), x.pos_sale_id, x.pos_line_id, x.channel
          from public.sales x where x.pos_line_id = l.id;
        end loop;
        update public.pos_sales set restocked = true where id = s.id;
      end if;
    else
      for l in select * from public.pos_sale_lines where sale_id = s.id and not applied and not ignored and quantity <> 0 order by sort loop
        qty := greatest(round(abs(l.quantity))::int, 1);
        unit := round(abs(l.total) / qty, 2);
        label := coalesce(nullif(btrim(l.name), ''), 'Item') || coalesce(nullif(' · ' || l.variation, ' · '), '');
        v_store := null;
        v_have := 0;
        take := 0;
        if l.variant_id is not null then
          select sl.store_id, sl.quantity into v_store, v_have from public.stock_levels sl
          where sl.variant_id = l.variant_id order by sl.quantity desc limit 1;
          if l.quantity > 0 then
            -- Sold: stock goes down (from the store with the most), never below 0.
            take := least(qty, coalesce(v_have, 0));
            if take > 0 then
              perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'sold', -take,
                initcap(s.source) || ' sale (' || replace(s.channel, '_', ' ') || ')');
            end if;
          else
            -- Returned (a Lightspeed return): the stock comes back.
            perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'returned', qty, initcap(s.source) || ' return');
            take := -qty;
          end if;
          select p.name || coalesce(nullif(' · ' || concat_ws(' / ', nullif(v.size, ''), nullif(v.colour, '')), ' · '), '') into label
          from public.product_variants v join public.products p on p.id = v.product_id where v.id = l.variant_id;
        end if;
        insert into public.sales (business_id, variant_id, product_id, item_name, quantity, unit_price, gst_included, total, gst,
          store_id, sold_by, sold_at, pos_sale_id, pos_line_id, channel)
        values (s.business_id, l.variant_id, (select product_id from public.product_variants where id = l.variant_id),
          left(coalesce(label, 'Item'), 200), case when l.quantity > 0 then qty else -qty end, unit, true, l.total, l.gst,
          v_store, initcap(s.source), s.sold_at, s.id, l.id, s.channel);
        update public.pos_sale_lines set applied = true, stock_taken = take where id = l.id;
      end loop;

      -- A full refund (Square / Stripe): the stock comes back and the sale is reversed.
      -- (A part refund only reduces the money: it doesn't say which item came back.)
      if s.total > 0 and s.refunded >= s.total - 0.005 and not s.restocked then
        for l in select * from public.pos_sale_lines where sale_id = s.id and applied and not ignored and quantity > 0 order by sort loop
          if l.variant_id is not null and l.stock_taken > 0 then
            select sl.store_id into v_store from public.stock_levels sl where sl.variant_id = l.variant_id order by sl.quantity desc limit 1;
            perform private.apply_stock_change(s.business_id, l.variant_id, v_store, 'returned', l.stock_taken,
              initcap(s.source) || ' refund');
          end if;
          insert into public.sales (business_id, variant_id, product_id, item_name, quantity, unit_price, gst_included, total, gst,
            store_id, sold_by, sold_at, pos_sale_id, pos_line_id, channel)
          select x.business_id, x.variant_id, x.product_id, x.item_name, -x.quantity, x.unit_price, x.gst_included, -x.total, -x.gst,
            x.store_id, x.sold_by, now(), x.pos_sale_id, x.pos_line_id, x.channel
          from public.sales x where x.pos_line_id = l.id and x.quantity > 0;
        end loop;
        update public.pos_sales set restocked = true where id = s.id;
      end if;
    end if;

  elsif btype = 'bookings' then
    perform private.pos_match_booking(s);

  elsif btype = 'service' then
    perform private.pos_match_invoice(s);
  end if;

  insert into public.pos_sync_state (business_id, source, last_sale_at, last_synced_at)
  values (s.business_id, s.source, s.sold_at, now())
  on conflict (business_id, source) do update
    set last_sale_at = greatest(coalesce(pos_sync_state.last_sale_at, excluded.last_sale_at), excluded.last_sale_at),
        last_synced_at = now();
end;
$$;

-- ---------------------------------------------------------------------
-- Daily totals (Transactions income, Home): not voided sales or duplicates
-- ---------------------------------------------------------------------
create or replace function public.pos_daily_totals(p_from date)
returns table (day date, source text, channel text, sales int, total numeric, refunded numeric, fees numeric, gst numeric, tips numeric)
language sql stable security definer set search_path = '' as $$
  select (s.sold_at at time zone coalesce(nullif(b.timezone, ''), 'Australia/Brisbane'))::date as day,
    s.source, s.channel, count(*)::int, sum(s.total), sum(s.refunded), sum(s.fees), sum(s.gst), sum(s.tip)
  from public.pos_sales s join public.businesses b on b.id = s.business_id
  where public.is_business_owner(s.business_id) and s.sold_at >= p_from - 1
    and s.status <> 'voided' and s.duplicate_of is null
  group by 1, 2, 3
  order by 1;
$$;

-- ---------------------------------------------------------------------
-- Every 5 minutes: lightspeed-poll catches up every connected store.
-- Uses the project address and timer password already in Supabase Vault
-- (from the reminders timer: 'project_url' and 'reminders_cron_secret').
-- ---------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
select cron.schedule(
  'lightspeed-poll',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/lightspeed-poll',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  where exists (select 1 from public.connected_accounts where provider = 'lightspeed');
  $$
);
