-- NexGain: Stripe sales tracking, in all five systems (and Square in all five).
--
--   * Stripe is a sales source like Square ('stripe' in pos_sales.source). A
--     business connects its own existing Stripe account ("Connect with Stripe",
--     OAuth) or a new one made through NexGain, and every payment on it comes
--     in: website / QR ordering page / payment links / Stripe invoices / Stripe
--     Terminal. Payments NexGain itself makes (booking deposits) are skipped.
--   * One Stripe account can be connected to several businesses (the unique
--     index on businesses.stripe_account_id is removed).
--     businesses.stripe_connected_via: 'created' (made through NexGain) or 'oauth'.
--   * Sales now go into every system's own tables:
--       café / restaurant and leisure -> menu_sales + menu_sale_items
--       retail   -> sales (stock goes down; a FULL refund puts it back)
--       bookings -> the matching booking is marked paid
--       service  -> the matching invoice is marked Paid when it's certain
--                   (same amount AND the invoice number or the customer's
--                   email); otherwise NexGain asks the owner first.
--   * One-off payments (no items, e.g. "Payment for Table 4") are saved with
--     their description and never asked about in "Match these items".
-- Needs 20261213000000_sales_imports.sql first. Safe to run again.

-- ---------------------------------------------------------------------
-- Stripe accounts: several businesses per account; how it was connected
-- ---------------------------------------------------------------------
drop index if exists public.businesses_stripe_account;
create index if not exists businesses_stripe_account_lookup on public.businesses (stripe_account_id) where stripe_account_id is not null;
alter table public.businesses add column if not exists stripe_connected_via text;
alter table public.businesses drop constraint if exists businesses_stripe_connected_via_check;
alter table public.businesses add constraint businesses_stripe_connected_via_check
  check (stripe_connected_via is null or stripe_connected_via in ('created', 'oauth'));
-- Accounts made before this file were made through NexGain.
update public.businesses set stripe_connected_via = 'created' where stripe_account_id is not null and stripe_connected_via is null;

-- Only the server sets the Stripe columns (the owner can't mark themselves "connected").
create or replace function private.protect_stripe_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.stripe_account_id := old.stripe_account_id;
    new.stripe_charges_enabled := old.stripe_charges_enabled;
    new.stripe_details_submitted := old.stripe_details_submitted;
    new.stripe_connected_via := old.stripe_connected_via;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Sales: Stripe as a source, the customer, invoices, refunds back to stock
-- ---------------------------------------------------------------------
alter table public.pos_sales drop constraint if exists pos_sales_source_check;
alter table public.pos_sales add constraint pos_sales_source_check
  check (source in ('square', 'stripe', 'shopify', 'woocommerce', 'csv', 'tyro', 'lightspeed', 'zeller'));
-- The payment's own description ("Payment for Table 4", "Invoice INV-0004") and the customer's email.
alter table public.pos_sales add column if not exists description text not null default '';
alter table public.pos_sales add column if not exists customer_email text not null default '';
-- Service businesses: the invoice it paid, or the one NexGain thinks it paid (owner asked first).
alter table public.pos_sales add column if not exists invoice_id uuid references public.sales_docs (id) on delete set null;
alter table public.pos_sales add column if not exists invoice_suggestion uuid references public.sales_docs (id) on delete set null;
alter table public.pos_sales add column if not exists invoice_checked boolean not null default false;
-- Retail: stock already put back after a full refund.
alter table public.pos_sales add column if not exists restocked boolean not null default false;
alter table public.pos_sales drop constraint if exists pos_sales_description_check;
alter table public.pos_sales add constraint pos_sales_description_check check (length(description) <= 500 and length(customer_email) <= 200);

-- A payment with no items: saved with its description, never "matched".
alter table public.pos_sale_lines add column if not exists one_off boolean not null default false;
-- Retail: how much stock this line took off (so a full refund puts back exactly that).
alter table public.pos_sale_lines add column if not exists stock_taken int not null default 0;

-- ---------------------------------------------------------------------
-- Service businesses: a payment that pays an invoice
-- ---------------------------------------------------------------------

/** What's owing on an invoice: its total (items + GST). */
create or replace function private.invoice_owing(d public.sales_docs)
returns numeric language sql immutable set search_path = '' as $$
  select private.doc_gst(d.items, 1) + coalesce(d.gst_amount, 0);
$$;

/** Marks an invoice Paid from a till / online payment, and tells the owner. */
create or replace function private.pos_pay_invoice(s public.pos_sales, d public.sales_docs, p_auto boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_user uuid;
  amount text := '$' || to_char(s.total, 'FM999,999,990.00');
  source_name text := initcap(s.source);
begin
  update public.sales_docs set status = 'Paid', paid_at = s.sold_at, receipt_status = 'not_sent' where id = d.id and status <> 'Paid';
  update public.pos_sales set invoice_id = d.id, invoice_suggestion = null, invoice_checked = true where id = s.id;
  select owner_id into owner_user from public.businesses where id = s.business_id;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, details, related_doc_id)
  values (s.business_id, owner_user, 'owner', 'payment_matched',
    'Invoice ' || d.number || ' marked as paid',
    amount || ' was paid by ' || source_name || ' on ' || to_char(s.sold_at at time zone 'Australia/Brisbane', 'DD Mon') || '.',
    case when p_auto
      then 'NexGain matched a ' || source_name || ' payment of ' || amount || ' to invoice ' || d.number || ' (same amount, and '
        || case when s.description ilike '%' || d.number || '%' then 'it mentions ' || d.number else 'it came from the customer''s email' end
        || ') and marked it as paid.'
      else 'You confirmed a ' || source_name || ' payment of ' || amount || ' paid invoice ' || d.number || ', so it''s marked as paid.' end,
    jsonb_build_array(
      jsonb_build_object('label', 'Invoice', 'value', d.number),
      jsonb_build_object('label', 'Amount', 'value', amount),
      jsonb_build_object('label', 'Paid with', 'value', source_name || coalesce(nullif(' · ' || s.payment_detail, ' · '), '')),
      jsonb_build_object('label', 'Matched by', 'value', case when p_auto then 'NexGain (automatic)' else 'You' end)
    ),
    d.id);
end;
$$;


/**
 * Finds the invoice a payment paid: the same amount as what's owing, on an
 * invoice that isn't paid yet. Marked Paid straight away only when it's
 * certain (the payment mentions the invoice number, or came from the invoice
 * customer's email). Otherwise, when exactly one invoice has that amount, it's
 * saved for the owner to check ("Is this $450 for INV-0004?").
 */
create or replace function private.pos_match_invoice(s public.pos_sales)
returns void language plpgsql security definer set search_path = '' as $$
declare
  n_sure int;
  sure uuid;
  n_maybe int;
  maybe uuid;
  d public.sales_docs;
  words text := lower(s.description || ' ' || s.summary);
  email text := lower(btrim(s.customer_email));
begin
  if s.invoice_id is not null or s.invoice_checked or s.total <= 0 then return; end if;
  select count(*) filter (where c.strong), (min(c.id::text) filter (where c.strong))::uuid, count(*), (min(c.id::text))::uuid
  into n_sure, sure, n_maybe, maybe
  from (
    select x.id,
      (btrim(x.number) <> '' and position(lower(btrim(x.number)) in words) > 0)
        or (email <> '' and lower(btrim(coalesce(x.client ->> 'email', ''))) = email) as strong
    from public.sales_docs x
    where x.business_id = s.business_id and x.kind = 'invoice' and x.status in ('Pending', 'Overdue')
      and abs(private.invoice_owing(x) - s.total) < 0.01
      and not exists (select 1 from public.pos_sales o where o.invoice_id = x.id)
  ) c;
  if n_sure = 1 then
    select * into d from public.sales_docs where id = sure;
    perform private.pos_pay_invoice(s, d, true);
  elsif n_maybe = 1 then
    update public.pos_sales set invoice_suggestion = maybe where id = s.id;
  end if;
end;
$$;

/** Payments NexGain isn't sure about: "Is this $450 Stripe payment for INV-0004?" (owner only). */
create or replace function public.pos_invoice_questions()
returns table (sale_id uuid, source text, amount numeric, sold_at timestamptz, description text, payment_detail text,
  invoice_id uuid, invoice_number text, client_name text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.source, s.total, s.sold_at, coalesce(nullif(s.description, ''), s.summary), s.payment_detail,
    d.id, d.number, coalesce(nullif(d.client ->> 'business', ''), d.client ->> 'name', '')
  from public.pos_sales s join public.sales_docs d on d.id = s.invoice_suggestion
  where public.is_business_owner(s.business_id) and s.invoice_id is null and not s.invoice_checked
    and d.status in ('Pending', 'Overdue')
  order by s.sold_at desc
  limit 50;
$$;

/** The owner's answer: yes = mark the invoice Paid; no = leave the payment as income. */
create or replace function public.pos_answer_invoice(p_sale uuid, p_yes boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.pos_sales;
  d public.sales_docs;
begin
  select * into s from public.pos_sales where id = p_sale and public.is_business_owner(business_id) for update;
  if s.id is null then raise exception 'That payment wasn''t found.'; end if;
  if p_yes then
    select * into d from public.sales_docs where id = s.invoice_suggestion and business_id = s.business_id;
    if d.id is null then raise exception 'That invoice wasn''t found.'; end if;
    if d.status = 'Paid' then raise exception 'That invoice is already paid.'; end if;
    perform private.pos_pay_invoice(s, d, false);
  else
    update public.pos_sales set invoice_suggestion = null, invoice_checked = true where id = s.id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Matching an item: one-off payments are never matched (or asked about)
-- ---------------------------------------------------------------------
create or replace function private.pos_match_line(l public.pos_sale_lines, p_source text, p_type text)
returns public.pos_sale_lines language plpgsql security definer set search_path = '' as $$
declare
  link public.pos_item_links;
  found uuid;
  n int;
begin
  if l.one_off then return l; end if;
  select * into link from public.pos_item_links where business_id = l.business_id and source = p_source and item_key = l.item_key;
  if link.business_id is not null then
    l.menu_item_id := link.menu_item_id;
    l.variant_id := link.variant_id;
    l.ignored := link.ignored;
    return l;
  end if;
  if p_type in ('hospitality', 'leisure') then
    -- The same name ("Flat White", "Monthly membership"), or the name with its option ("Flat White Large").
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
-- Saving a sale into the business type's own tables (all five systems)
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
  for l in select * from public.pos_sale_lines where sale_id = s.id and menu_item_id is null and variant_id is null and not ignored and not one_off loop
    l := private.pos_match_line(l, s.source, btype);
    update public.pos_sale_lines set menu_item_id = l.menu_item_id, variant_id = l.variant_id, ignored = l.ignored where id = l.id;
  end loop;

  if btype in ('hospitality', 'leisure') then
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
      take := 0;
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
      update public.pos_sale_lines set applied = true, stock_taken = take where id = l.id;
    end loop;

    -- A full refund: the stock comes back and the sale is reversed (returns).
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

-- "Match these items": leisure too; one-off payments are never listed.
create or replace function public.pos_unmatched_items()
returns table (source text, item_key text, name text, variation text, sku text, times_sold numeric, last_sold timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.source, l.item_key, max(l.name), max(l.variation), max(l.sku), sum(l.quantity), max(s.sold_at)
  from public.pos_sale_lines l join public.pos_sales s on s.id = l.sale_id
  join public.businesses b on b.id = l.business_id
  where public.is_business_owner(l.business_id) and b.system_type in ('hospitality', 'leisure', 'retail')
    and l.menu_item_id is null and l.variant_id is null and not l.ignored and not l.one_off
  group by s.source, l.item_key
  order by sum(l.quantity) desc, max(s.sold_at) desc
  limit 200;
$$;

revoke execute on function private.invoice_owing(public.sales_docs) from public, anon, authenticated;
revoke execute on function private.pos_pay_invoice(public.pos_sales, public.sales_docs, boolean) from public, anon, authenticated;
revoke execute on function private.pos_match_invoice(public.pos_sales) from public, anon, authenticated;
revoke execute on function private.pos_match_line(public.pos_sale_lines, text, text) from public, anon, authenticated;
revoke execute on function public.pos_apply_sale(uuid) from public, anon, authenticated;
revoke execute on function public.pos_unmatched_items() from public, anon;
revoke execute on function public.pos_invoice_questions() from public, anon;
revoke execute on function public.pos_answer_invoice(uuid, boolean) from public, anon;
grant execute on function public.pos_unmatched_items() to authenticated;
grant execute on function public.pos_invoice_questions() to authenticated;
grant execute on function public.pos_answer_invoice(uuid, boolean) to authenticated;
