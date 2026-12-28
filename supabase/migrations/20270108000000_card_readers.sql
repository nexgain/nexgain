-- =====================================================================
-- NexGain: Card readers & tills (Integrations › Card readers & tills), for
-- Retail, Café / restaurant, Booking, Entertainment & Leisure and
-- E-commerce (markets / events). Builds on the sales import tables
-- (20261213000000_sales_imports.sql ... 20261229000000_lightspeed.sql);
-- nothing here changes how Square, Stripe, Tyro (sales import) or Lightspeed work.
--
--   card_readers         each reader / till a business connects: Zeller, Bank
--                        EFTPOS (Linkly), Windcave, Shift4 (Smartpay), Quest,
--                        Tyro (built-in till payments) and FPOS (a till), with a
--                        friendly name ("Front counter"). Several per business.
--   card_reader_secrets  passwords, keys, pairing secrets: encrypted by the
--                        server, no access from the app at all.
--   card_reader_requests "My reader isn't listed": what owners asked for.
--   till_orders / till_order_lines   NexGain's built-in till: the items rung up.
--   card_payments        every payment on a till order (card or cash), and refunds:
--                        approved / declined / cancelled / still waiting, card type,
--                        last 4 digits only, approval code, terminal, surcharge, tip.
--                        Only an approved payment (or cash) pays the order.
--   pos_sales            new sources: 'nexgain' (the built-in till), 'fpos' (FPOS
--                        sales export), 'linkly', 'windcave', 'smartpay', 'quest'
--                        (card reader reports); terminal_id; match_state.
--   Matching             a card payment and the till sale it paid for are the same
--                        sale: linked (duplicate_of), never counted twice. New
--                        readers / FPOS only link when exactly ONE sale fits (same
--                        amount, within 10 minutes, same terminal when both say);
--                        two that fit = "Unmatched payments" for the owner, and not
--                        counted until the owner links it with one tap.
--   pos_import_rows()    an uploaded CSV (FPOS sales, or a card reader report) saved
--                        like any other sale.
--   Timer                every minute: payments still waiting are checked with the
--                        machine (card-reader-pay, action "sweep").
--
-- CORRECTED 28 Dec 2026: keeps the Shopify POS matching that is already live in
-- pos_apply_sale (Shopify in-store sales are treated as a till, like Lightspeed).
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Readers
-- ---------------------------------------------------------------------
create table if not exists public.card_readers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider text not null check (provider in ('zeller', 'linkly', 'windcave', 'smartpay', 'quest', 'tyro', 'fpos')),
  name text not null check (length(btrim(name)) between 1 and 60),
  -- connected = ready to take payments; waiting_approval = saved, but the provider
  -- hasn't approved NexGain yet; error = the last test failed.
  status text not null default 'connected' check (status in ('connected', 'waiting_approval', 'error', 'disconnected')),
  -- Windcave Station ID, Tyro TID, Linkly terminal (Catid), Zeller / Quest terminal ID.
  terminal_id text not null default '' check (length(terminal_id) <= 64),
  -- Not secret: e.g. { "bank": "CommBank" }, { "mid": "..." }, FPOS: { "card_reader_id": "..." }.
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  last_tested_at timestamptz,
  last_error text not null default '' check (length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists card_readers_business on public.card_readers (business_id, provider);
create unique index if not exists card_readers_name on public.card_readers (business_id, lower(btrim(name))) where status <> 'disconnected';

create table if not exists public.card_reader_secrets (
  reader_id uuid primary key references public.card_readers (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- "iv.ciphertext" (AES-GCM, TOKEN_ENCRYPTION_KEY), the same way Square tokens are kept.
  secret text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.card_reader_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider_name text not null check (length(btrim(provider_name)) between 1 and 100),
  system_type text not null default '' check (length(system_type) <= 30),
  created_at timestamptz not null default now()
);
create index if not exists card_reader_requests_name on public.card_reader_requests (lower(btrim(provider_name)));

-- ---------------------------------------------------------------------
-- The built-in till
-- ---------------------------------------------------------------------
create table if not exists public.till_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  number int not null default 0,
  status text not null default 'open' check (status in ('open', 'paid', 'cancelled', 'refunded', 'part_refunded')),
  total numeric(12, 2) not null check (total > 0),
  gst numeric(12, 2) not null default 0 check (gst >= 0),
  paid_amount numeric(12, 2) not null default 0,
  refunded numeric(12, 2) not null default 0 check (refunded >= 0),
  note text not null default '' check (length(note) <= 300),
  booking_id uuid references public.bookings (id) on delete set null,
  created_by uuid,
  created_by_name text not null default '' check (length(created_by_name) <= 100),
  pos_sale_id uuid references public.pos_sales (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists till_orders_business on public.till_orders (business_id, created_at desc);

create table if not exists public.till_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.till_orders (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  menu_item_id uuid references public.menu_items (id) on delete set null,
  variant_id uuid references public.product_variants (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 200),
  variation text not null default '' check (length(variation) <= 200),
  sku text not null default '' check (length(sku) <= 100),
  quantity numeric(10, 2) not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  total numeric(12, 2) not null check (total >= 0),
  gst numeric(12, 2) not null default 0,
  sort int not null default 0
);
create index if not exists till_order_lines_order on public.till_order_lines (order_id, sort);

create table if not exists public.card_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  till_order_id uuid not null references public.till_orders (id) on delete cascade,
  reader_id uuid references public.card_readers (id) on delete set null,
  provider text not null check (provider in ('zeller', 'linkly', 'windcave', 'smartpay', 'quest', 'tyro', 'cash')),
  kind text not null default 'purchase' check (kind in ('purchase', 'refund')),
  -- The amount asked for (dollars), not counting surcharge or tip.
  amount numeric(12, 2) not null check (amount > 0),
  surcharge numeric(12, 2) not null default 0,
  tip numeric(12, 2) not null default 0,
  -- pending = sent, waiting for the machine; unknown = the connection dropped and the
  -- machine hasn't said yet (still being checked: never charged again meanwhile).
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled', 'unknown', 'error')),
  -- NexGain's own unique reference for this attempt (sent to the machine; retries reuse it).
  reference text not null unique check (length(reference) between 8 and 64),
  -- The provider's id for it (Tyro pay request id, Smartpay transaction id, Linkly session...).
  provider_ref text not null default '' check (length(provider_ref) <= 300),
  card_type text not null default '' check (length(card_type) <= 40),
  last4 text not null default '' check (last4 = '' or last4 ~ '^[0-9]{4}$'),
  approval_code text not null default '' check (length(approval_code) <= 40),
  terminal_id text not null default '' check (length(terminal_id) <= 64),
  -- What the machine is showing / why it failed ("Insert card", "Declined - insufficient funds").
  message text not null default '' check (length(message) <= 300),
  refund_of uuid references public.card_payments (id) on delete set null,
  -- The provider's answer with card numbers removed (for support).
  raw jsonb not null default '{}',
  created_by uuid,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  checked_at timestamptz
);
create index if not exists card_payments_order on public.card_payments (till_order_id, created_at);
create index if not exists card_payments_waiting on public.card_payments (status, created_at) where status in ('pending', 'unknown');
create index if not exists card_payments_provider_ref on public.card_payments (business_id, provider, provider_ref) where provider_ref <> '';

-- Till order numbers 1, 2, 3... per business.
create or replace function private.till_order_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.number = 0 then
    perform pg_advisory_xact_lock(hashtext('till_orders:' || new.business_id::text));
    select coalesce(max(number), 0) + 1 into new.number from public.till_orders where business_id = new.business_id;
  end if;
  return new;
end;
$$;
drop trigger if exists till_orders_number on public.till_orders;
create trigger till_orders_number before insert on public.till_orders for each row execute function private.till_order_number();

-- ---------------------------------------------------------------------
-- Sales: new sources and matching columns
-- ---------------------------------------------------------------------
alter table public.pos_sales drop constraint if exists pos_sales_source_check;
alter table public.pos_sales add constraint pos_sales_source_check
  check (source in ('square', 'stripe', 'shopify', 'woocommerce', 'csv', 'tyro', 'lightspeed', 'zeller',
    'nexgain', 'fpos', 'linkly', 'windcave', 'smartpay', 'quest'));
-- The card machine / till terminal it came from (helps match payments to till sales).
alter table public.pos_sales add column if not exists terminal_id text not null default '';
-- Card reader payments when the business uses another till: 'ambiguous' (two till
-- sales fit: not counted until the owner picks), 'unmatched' (no till sale fits yet:
-- counted on its own, shown to the owner), 'own' (the owner said it's its own sale).
alter table public.pos_sales add column if not exists match_state text;
alter table public.pos_sales drop constraint if exists pos_sales_match_state_check;
alter table public.pos_sales add constraint pos_sales_match_state_check check (match_state is null or match_state in ('ambiguous', 'unmatched', 'own'));
create index if not exists pos_sales_match_state on public.pos_sales (business_id, match_state) where match_state is not null;

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
alter table public.card_readers enable row level security;
alter table public.card_reader_secrets enable row level security;
alter table public.card_reader_requests enable row level security;
alter table public.till_orders enable row level security;
alter table public.till_order_lines enable row level security;
alter table public.card_payments enable row level security;

-- Readers: the owner sees them and may rename them; connecting (and the secrets) is the server's job.
drop policy if exists "owner sees card readers" on public.card_readers;
create policy "owner sees card readers" on public.card_readers for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "staff see card readers" on public.card_readers;
create policy "staff see card readers" on public.card_readers for select to authenticated
  using (business_id = public.my_employee_business_id() and status = 'connected');
-- (card_reader_secrets: no policies at all, so only the server can read it.)
drop policy if exists "owner adds card reader requests" on public.card_reader_requests;
create policy "owner adds card reader requests" on public.card_reader_requests for insert to authenticated with check (public.is_business_owner(business_id));
drop policy if exists "owner sees card reader requests" on public.card_reader_requests;
create policy "owner sees card reader requests" on public.card_reader_requests for select to authenticated using (public.is_business_owner(business_id));
-- Till orders: the owner and their staff see them; they're made and paid through the functions below.
drop policy if exists "team sees till orders" on public.till_orders;
create policy "team sees till orders" on public.till_orders for select to authenticated
  using (public.is_business_owner(business_id) or business_id = public.my_employee_business_id());
drop policy if exists "team sees till order lines" on public.till_order_lines;
create policy "team sees till order lines" on public.till_order_lines for select to authenticated
  using (public.is_business_owner(business_id) or business_id = public.my_employee_business_id());
drop policy if exists "team sees card payments" on public.card_payments;
create policy "team sees card payments" on public.card_payments for select to authenticated
  using (public.is_business_owner(business_id) or business_id = public.my_employee_business_id());

-- The business of the signed-in owner, or of the signed-in team member.
create or replace function private.till_business()
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((select id from public.businesses where owner_id = auth.uid() limit 1), public.my_employee_business_id());
$$;

-- ---------------------------------------------------------------------
-- The till: make an order, take cash, cancel
-- ---------------------------------------------------------------------
/**
 * p: { note, booking_id, lines: [{ menu_item_id?, variant_id?, name, variation, sku, quantity, unit_price }] }
 * Prices include GST. Returns { id, number, total }.
 */
create or replace function public.till_create_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := private.till_business();
  gst_on boolean;
  oid uuid;
  num int;
  l jsonb;
  k int := 0;
  v_total numeric := 0;
  v_line numeric;
  v_name text;
begin
  if biz is null then raise exception 'Please log in again.'; end if;
  if jsonb_typeof(p -> 'lines') <> 'array' or jsonb_array_length(p -> 'lines') = 0 then raise exception 'Add at least one item.'; end if;
  if jsonb_array_length(p -> 'lines') > 200 then raise exception 'That''s too many items for one order.'; end if;
  select coalesce(gst_registered, false) into gst_on from public.businesses where id = biz;
  for l in select * from jsonb_array_elements(p -> 'lines') loop
    if coalesce((l ->> 'quantity')::numeric, 0) <= 0 or coalesce((l ->> 'unit_price')::numeric, -1) < 0 then
      raise exception 'Check the quantities and prices.';
    end if;
    v_total := v_total + round((l ->> 'quantity')::numeric * (l ->> 'unit_price')::numeric, 2);
  end loop;
  if v_total <= 0 then raise exception 'The order total must be more than $0.'; end if;
  if (p ->> 'booking_id') is not null and not exists (select 1 from public.bookings where id = (p ->> 'booking_id')::uuid and business_id = biz) then
    raise exception 'That booking isn''t in this business.';
  end if;
  insert into public.till_orders (business_id, total, gst, note, booking_id, created_by, created_by_name)
  values (biz, v_total, case when gst_on then round(v_total / 11, 2) else 0 end, left(coalesce(p ->> 'note', ''), 300),
    (p ->> 'booking_id')::uuid, auth.uid(),
    coalesce((select left(full_name, 100) from public.employees where user_id = auth.uid() and business_id = biz limit 1),
      (select left(owner_name, 100) from public.businesses where id = biz and owner_id = auth.uid()), ''))
  returning id, number into oid, num;
  for l in select * from jsonb_array_elements(p -> 'lines') loop
    v_line := round((l ->> 'quantity')::numeric * (l ->> 'unit_price')::numeric, 2);
    v_name := left(coalesce(nullif(btrim(l ->> 'name'), ''), 'Item'), 200);
    insert into public.till_order_lines (order_id, business_id, menu_item_id, variant_id, name, variation, sku, quantity, unit_price, total, gst, sort)
    values (oid, biz,
      (select id from public.menu_items where id = nullif(l ->> 'menu_item_id', '')::uuid and business_id = biz),
      (select id from public.product_variants where id = nullif(l ->> 'variant_id', '')::uuid and business_id = biz),
      v_name, left(coalesce(l ->> 'variation', ''), 200), left(coalesce(l ->> 'sku', ''), 100),
      (l ->> 'quantity')::numeric, (l ->> 'unit_price')::numeric, v_line, case when gst_on then round(v_line / 11, 2) else 0 end, k);
    k := k + 1;
  end loop;
  return jsonb_build_object('id', oid, 'number', num, 'total', v_total);
end;
$$;

/**
 * Once the approved payments (card + cash) cover the order: it's paid, and saved as
 * a sale like every other (stock, best sellers, GST, profit, AI). Safe to call again.
 */
create or replace function private.till_finalize(p_order uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.till_orders;
  paid numeric;
  v_surcharge numeric;
  v_tip numeric;
  methods int;
  has_cash boolean;
  detail text;
  term text;
  reader_name text;
  sale uuid;
begin
  select * into o from public.till_orders where id = p_order for update;
  if o.id is null then return null; end if;
  if o.status <> 'open' then return o.pos_sale_id; end if;
  select coalesce(sum(amount), 0), coalesce(sum(surcharge), 0), coalesce(sum(tip), 0),
    count(distinct case when provider = 'cash' then 'cash' else 'card' end), bool_or(provider = 'cash')
  into paid, v_surcharge, v_tip, methods, has_cash
  from public.card_payments where till_order_id = o.id and kind = 'purchase' and status = 'approved';
  update public.till_orders set paid_amount = paid, updated_at = now() where id = o.id;
  if paid + 0.005 < o.total then return null; end if;

  select string_agg(nullif(btrim(card_type || case when last4 <> '' then ' ••' || last4 else '' end), ''), ', ' order by created_at),
    max(nullif(terminal_id, ''))
  into detail, term
  from public.card_payments where till_order_id = o.id and kind = 'purchase' and status = 'approved' and provider <> 'cash';
  select r.name into reader_name from public.card_payments c join public.card_readers r on r.id = c.reader_id
  where c.till_order_id = o.id and c.status = 'approved' order by c.created_at limit 1;

  insert into public.pos_sales (business_id, source, external_id, channel, payment_method, payment_detail, total, gst, tip, fees, refunded,
    summary, staff_name, location_name, sold_at, description, terminal_id)
  values (o.business_id, 'nexgain', o.id::text, 'in_person',
    case when methods > 1 then 'mixed' when has_cash then 'cash' else 'card' end,
    left(coalesce(detail, case when has_cash then 'Cash' else '' end), 100),
    o.total + v_surcharge, o.gst, v_tip, 0, 0,
    left(coalesce((select string_agg(name || case when quantity <> 1 then ' ×' || trim(to_char(quantity, 'FM9999990.##')) else '' end, ', ' order by sort)
      from public.till_order_lines where order_id = o.id), 'Sale'), 300),
    left(o.created_by_name, 100), left(coalesce(reader_name, 'NexGain till'), 100), now(), 'Till order #' || o.number, coalesce(term, ''))
  on conflict (business_id, source, external_id) do update set updated_at = now()
  returning id into sale;

  if not exists (select 1 from public.pos_sale_lines where sale_id = sale) then
    insert into public.pos_sale_lines (sale_id, business_id, item_key, name, variation, sku, quantity, total, gst, menu_item_id, variant_id, sort)
    select sale, o.business_id,
      case when l.menu_item_id is not null then 'menu:' || l.menu_item_id
           when l.variant_id is not null then 'variant:' || l.variant_id
           else left('name:' || lower(l.name || '|' || l.variation), 300) end,
      l.name, l.variation, l.sku, l.quantity, l.total, l.gst, l.menu_item_id, l.variant_id, l.sort
    from public.till_order_lines l where l.order_id = o.id;
  end if;

  -- A booking paid at the till.
  if o.booking_id is not null then
    update public.bookings set paid_at = now(), paid_amount = o.total,
      paid_method = case when methods > 1 then 'mixed' when has_cash then 'cash' else 'card' end, updated_at = now()
    where id = o.booking_id and paid_at is null;
    update public.pos_sales set booking_id = o.booking_id where id = sale;
  end if;

  update public.till_orders set status = 'paid', paid_amount = paid, paid_at = now(), pos_sale_id = sale, updated_at = now() where id = o.id;
  perform public.pos_apply_sale(sale);
  -- E-commerce: in-person sales become orders straight away.
  if exists (select 1 from public.businesses where id = o.business_id and system_type = 'ecommerce') then
    perform private.ec_import_pos_sales_for(o.business_id);
  end if;
  return sale;
end;
$$;

/** An approved refund on a till order: the sale's refunded amount goes up (a full refund puts stock back). */
create or replace function private.till_refunded(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.till_orders;
  r numeric;
begin
  select * into o from public.till_orders where id = p_order for update;
  if o.id is null then return; end if;
  select coalesce(sum(amount), 0) into r from public.card_payments where till_order_id = o.id and kind = 'refund' and status = 'approved';
  update public.till_orders set refunded = least(r, o.total),
    status = case when r + 0.005 >= o.total then 'refunded' when r > 0 then 'part_refunded' else status end, updated_at = now()
  where id = o.id;
  if o.pos_sale_id is not null then
    update public.pos_sales set refunded = least(r, total), updated_at = now() where id = o.pos_sale_id;
    perform public.pos_apply_sale(o.pos_sale_id);
  end if;
end;
$$;

/** Cash taken for (part of) a till order, or a cash refund. */
create or replace function public.till_cash(p_order uuid, p_amount numeric, p_refund boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.till_orders;
  remaining numeric;
begin
  select * into o from public.till_orders where id = p_order;
  if o.id is null or o.business_id is distinct from private.till_business() then raise exception 'That order wasn''t found.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount.'; end if;
  if p_refund then
    if o.status not in ('paid', 'part_refunded') then raise exception 'Only a paid order can be refunded.'; end if;
    if p_amount > o.total - o.refunded + 0.005 then raise exception 'That''s more than is left to refund.'; end if;
  else
    if o.status <> 'open' then raise exception 'This order is already paid.'; end if;
    if exists (select 1 from public.card_payments where till_order_id = o.id and status in ('pending', 'unknown')) then
      raise exception 'A card payment is still in progress on the machine. Wait for it first.';
    end if;
    remaining := o.total - o.paid_amount;
    if p_amount > remaining + 0.005 then raise exception 'That''s more than is left to pay. Give change from the cash instead.'; end if;
  end if;
  insert into public.card_payments (business_id, till_order_id, provider, kind, amount, status, reference, message, created_by, completed_at)
  values (o.business_id, o.id, 'cash', case when p_refund then 'refund' else 'purchase' end, round(p_amount, 2), 'approved',
    'cash-' || replace(gen_random_uuid()::text, '-', ''), 'Cash', auth.uid(), now());
  if p_refund then
    perform private.till_refunded(o.id);
  else
    perform private.till_finalize(o.id);
  end if;
  return (select to_jsonb(t) from (select status, paid_amount, refunded, total from public.till_orders where id = o.id) t);
end;
$$;

/** Cancel an order nobody has paid anything on. */
create or replace function public.till_cancel_order(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.till_orders set status = 'cancelled', updated_at = now()
  where id = p_order and business_id = private.till_business() and status = 'open'
    and not exists (select 1 from public.card_payments c where c.till_order_id = p_order and c.status in ('approved', 'pending', 'unknown'));
  if not found then raise exception 'This order can''t be cancelled (something has been paid, or a payment is in progress).'; end if;
end;
$$;

-- For the server (card-reader-pay) only: after a card payment or refund is approved.
create or replace function public.till_payment_done(p_payment uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.card_payments;
begin
  select * into c from public.card_payments where id = p_payment;
  if c.id is null then return null; end if;
  if c.status = 'approved' then
    if c.kind = 'refund' then perform private.till_refunded(c.till_order_id); else perform private.till_finalize(c.till_order_id); end if;
  end if;
  return (select to_jsonb(t) from (select status, paid_amount, refunded, total from public.till_orders where id = c.till_order_id) t);
end;
$$;

-- ---------------------------------------------------------------------
-- Matching card payments to till sales (replaces pos_apply_sale from
-- 20261229000000_lightspeed.sql). Square / Stripe / Tyro with Lightspeed work
-- exactly as before; the new readers and tills use the "only one fits" rule.
-- ---------------------------------------------------------------------
/** Till sales a card payment could be (same amount, within 10 minutes, same terminal when both say). */
create or replace function private.pos_till_candidates(s public.pos_sales)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select t.id from public.pos_sales t
  where t.business_id = s.business_id and t.status = 'completed' and t.return_of is null and t.duplicate_of is null
    and (t.source in ('fpos', 'nexgain') or (t.source in ('lightspeed', 'shopify') and t.channel = 'in_person' and s.source in ('zeller', 'linkly', 'windcave', 'smartpay', 'quest')))
    and abs(t.total - s.total) <= 0.01
    and t.sold_at between s.sold_at - interval '10 minutes' and s.sold_at + interval '10 minutes'
    and (t.terminal_id = '' or s.terminal_id = '' or lower(t.terminal_id) = lower(s.terminal_id))
    and not exists (select 1 from public.pos_sales d where d.duplicate_of = t.id and d.id <> s.id)
    -- A NexGain till sale paid on the same reader: only that provider's report can be it.
    and (t.source <> 'nexgain' or exists (select 1 from public.card_payments cp
      where cp.business_id = t.business_id and cp.till_order_id::text = t.external_id and cp.provider = s.source and cp.status = 'approved'));
$$;

/** Card payments a till sale could be paid by. */
create or replace function private.pos_payment_candidates(t public.pos_sales)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.pos_sales s
  where s.business_id = t.business_id and s.status = 'completed' and s.channel = 'in_person' and s.duplicate_of is null
    and coalesce(s.match_state, '') <> 'own'
    and (s.source in ('zeller', 'linkly', 'windcave', 'smartpay', 'quest')
      or (t.source = 'fpos' and s.source in ('square', 'stripe', 'tyro')))
    and abs(t.total - s.total) <= 0.01
    and s.sold_at between t.sold_at - interval '10 minutes' and t.sold_at + interval '10 minutes'
    and (t.terminal_id = '' or s.terminal_id = '' or lower(t.terminal_id) = lower(s.terminal_id))
    and (t.source <> 'nexgain' or exists (select 1 from public.card_payments cp
      where cp.business_id = t.business_id and cp.till_order_id::text = t.external_id and cp.provider = s.source and cp.status = 'approved'))
    and not exists (select 1 from public.pos_sales d where d.duplicate_of = t.id);
$$;

/** The business rings sales up on another till (FPOS, Lightspeed). */
create or replace function private.pos_uses_till(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.pos_sales where business_id = p_business and (source in ('fpos', 'lightspeed') or (source = 'shopify' and channel = 'in_person')) and sold_at > now() - interval '30 days')
    or exists (select 1 from public.card_readers where business_id = p_business and provider = 'fpos' and status <> 'disconnected');
$$;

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
  n int;
  exact uuid;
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
  -- (Square / Stripe / Tyro): the same amount within 10 minutes, one to one.
  -- The till sale is the main record; the payment is kept but linked (duplicate_of).
  -- (Unchanged from 20261229000000_lightspeed.sql.)
  if s.status = 'completed' and s.total > 0 and s.return_of is null then
    if s.source in ('lightspeed', 'shopify') and s.channel = 'in_person' then
      select o.id into other from public.pos_sales o
      where o.business_id = s.business_id and o.source in ('square', 'stripe', 'tyro') and o.channel = 'in_person'
        and o.duplicate_of is null and o.status = 'completed' and abs(o.total - s.total) <= 0.01
        and o.sold_at between s.sold_at - interval '10 minutes' and s.sold_at + interval '10 minutes'
        and not exists (select 1 from public.pos_sales d where d.duplicate_of = s.id)
      order by abs(extract(epoch from o.sold_at - s.sold_at))
      limit 1;
      if other is not null then
        update public.pos_sales set duplicate_of = s.id where id = other;
        perform private.pos_unapply_sale(other);
      end if;
    elsif s.source in ('square', 'stripe', 'tyro') and s.channel = 'in_person' then
      select t.id into other from public.pos_sales t
      where t.business_id = s.business_id and t.source in ('lightspeed', 'shopify') and t.channel = 'in_person' and t.status = 'completed' and t.return_of is null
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

    -- New readers and tills (Zeller, Linkly, Windcave, Smartpay, Quest; FPOS, NexGain till):
    -- linked only when exactly ONE sale fits.
    if s.channel = 'in_person' and coalesce(s.match_state, '') <> 'own'
      and (s.source in ('zeller', 'linkly', 'windcave', 'smartpay', 'quest')
        or (s.source in ('square', 'stripe', 'tyro') and exists (select 1 from public.pos_sales f where f.business_id = s.business_id and f.source = 'fpos'))) then
      -- A payment NexGain's own till already took on this reader (same provider reference): that till sale.
      select t.id into exact from public.card_payments cp join public.pos_sales t
        on t.business_id = cp.business_id and t.source = 'nexgain' and t.external_id = cp.till_order_id::text
      where cp.business_id = s.business_id and cp.provider = s.source and cp.status = 'approved' and cp.provider_ref <> ''
        and (cp.provider_ref = s.external_id or cp.reference = s.external_id)
      limit 1;
      if exact is not null then
        update public.pos_sales set duplicate_of = exact, match_state = null where id = s.id;
        perform private.pos_unapply_sale(s.id);
        return;
      end if;
      select count(*), min(x::text)::uuid into n, other from private.pos_till_candidates(s) x;
      if n = 1 then
        update public.pos_sales set duplicate_of = other, match_state = null where id = s.id;
        perform private.pos_unapply_sale(s.id);
        return;
      elsif n > 1 then
        -- Two (or more) till sales fit: the owner picks. Not counted meanwhile.
        update public.pos_sales set match_state = 'ambiguous' where id = s.id;
        perform private.pos_unapply_sale(s.id);
        return;
      elsif private.pos_uses_till(s.business_id) then
        -- No till sale yet (it may be uploaded later): counted on its own, shown to the owner.
        update public.pos_sales set match_state = 'unmatched' where id = s.id;
        s.match_state := 'unmatched';
      elsif s.match_state is not null then
        -- No other till any more: it's simply a sale.
        update public.pos_sales set match_state = null where id = s.id;
        s.match_state := null;
      end if;
    elsif s.source in ('fpos', 'nexgain', 'lightspeed', 'shopify') and s.channel = 'in_person' then
      -- A till sale: the one card payment it was paid by (Lightspeed: new readers only, above handles the rest).
      select count(*), min(x::text)::uuid into n, other from private.pos_payment_candidates(s) x;
      if n = 1 then
        select count(*) into n from private.pos_till_candidates((select p from public.pos_sales p where p.id = other)) y;
        if n = 1 then
          update public.pos_sales set duplicate_of = s.id, match_state = null where id = other;
          perform private.pos_unapply_sale(other);
        else
          update public.pos_sales set match_state = 'ambiguous' where id = other;
          perform private.pos_unapply_sale(other);
        end if;
      elsif n > 1 then
        update public.pos_sales set match_state = 'ambiguous' where id in (select x from private.pos_payment_candidates(s) x);
        for other in select x from private.pos_payment_candidates(s) x loop
          perform private.pos_unapply_sale(other);
        end loop;
      end if;
    end if;
  end if;
  if s.match_state = 'ambiguous' then return; end if;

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
      values (s.business_id, s.sold_at, 'import', case when s.source = 'nexgain' then 'NexGain till' else initcap(s.source) end, s.id, s.channel, s.payment_method, null)
      on conflict (pos_sale_id) where pos_sale_id is not null
      do update set sold_at = excluded.sold_at, channel = excluded.channel, payment_method = excluded.payment_method
      returning id into ms;
      update public.pos_sales set menu_sale_id = ms where id = s.id;
      delete from public.menu_sale_items where sale_id = ms;
      -- Voided or fully refunded: no items (no revenue). Otherwise each item less what was returned.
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
                case when s.source = 'nexgain' then 'NexGain till sale' else initcap(s.source) || ' sale (' || replace(s.channel, '_', ' ') || ')' end);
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
          v_store, case when s.source = 'nexgain' then coalesce(nullif(s.staff_name, ''), 'NexGain till') else initcap(s.source) end, s.sold_at, s.id, l.id, s.channel);
        update public.pos_sale_lines set applied = true, stock_taken = take where id = l.id;
      end loop;

      -- A full refund (Square / Stripe / the NexGain till): the stock comes back and the sale is reversed.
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

-- Daily totals: not voided sales, duplicates, or payments waiting for the owner to pick their till sale.
create or replace function public.pos_daily_totals(p_from date)
returns table (day date, source text, channel text, sales int, total numeric, refunded numeric, fees numeric, gst numeric, tips numeric)
language sql stable security definer set search_path = '' as $$
  select (s.sold_at at time zone coalesce(nullif(b.timezone, ''), 'Australia/Brisbane'))::date as day,
    s.source, s.channel, count(*)::int, sum(s.total), sum(s.refunded), sum(s.fees), sum(s.gst), sum(s.tip)
  from public.pos_sales s join public.businesses b on b.id = s.business_id
  where public.is_business_owner(s.business_id) and s.sold_at >= p_from - 1
    and s.status <> 'voided' and s.duplicate_of is null and coalesce(s.match_state, '') <> 'ambiguous'
  group by 1, 2, 3
  order by 1;
$$;

-- ---------------------------------------------------------------------
-- Unmatched payments (owner)
-- ---------------------------------------------------------------------
/** Card payments not linked to a till sale yet, each with the till sales that could be it. */
create or replace function public.pos_unmatched_payments()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'source', s.source, 'total', s.total, 'soldAt', s.sold_at, 'terminalId', s.terminal_id,
    'paymentDetail', s.payment_detail, 'state', s.match_state,
    'candidates', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'source', t.source, 'total', t.total, 'soldAt', t.sold_at, 'summary', t.summary, 'terminalId', t.terminal_id)
        order by abs(extract(epoch from t.sold_at - s.sold_at)))
      from public.pos_sales t
      where t.business_id = s.business_id and (t.source in ('fpos', 'nexgain', 'lightspeed') or (t.source = 'shopify' and t.channel = 'in_person')) and t.status = 'completed' and t.duplicate_of is null
        and abs(t.total - s.total) <= 0.01 and t.sold_at between s.sold_at - interval '30 minutes' and s.sold_at + interval '30 minutes'
        and not exists (select 1 from public.pos_sales d where d.duplicate_of = t.id)), '[]'::jsonb)
  ) order by s.sold_at desc), '[]'::jsonb)
  from public.pos_sales s
  where s.business_id = (select id from public.businesses where owner_id = auth.uid() limit 1)
    and s.match_state in ('ambiguous', 'unmatched') and s.duplicate_of is null and s.sold_at > now() - interval '90 days';
$$;

/** The owner links a card payment to its till sale (p_till), or says it's a sale of its own (p_till null). */
create or replace function public.pos_link_payment(p_payment uuid, p_till uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.pos_sales;
  t public.pos_sales;
begin
  select * into s from public.pos_sales where id = p_payment;
  if s.id is null or not public.is_business_owner(s.business_id) then raise exception 'That payment wasn''t found.'; end if;
  if p_till is null then
    update public.pos_sales set match_state = 'own' where id = s.id;
    perform public.pos_apply_sale(s.id);
    return;
  end if;
  select * into t from public.pos_sales where id = p_till;
  if t.id is null or t.business_id <> s.business_id or t.source not in ('fpos', 'nexgain', 'lightspeed', 'shopify') then raise exception 'That till sale wasn''t found.'; end if;
  if exists (select 1 from public.pos_sales d where d.duplicate_of = t.id and d.id <> s.id) then
    raise exception 'That till sale is already linked to another payment.';
  end if;
  update public.pos_sales set duplicate_of = t.id, match_state = null where id = s.id;
  perform private.pos_unapply_sale(s.id);
end;
$$;

-- ---------------------------------------------------------------------
-- Uploading a CSV (FPOS sales export, or a card reader's transaction report)
-- ---------------------------------------------------------------------
/**
 * p_sales: [{ external_id, sold_at, total, gst, tip, payment_method, payment_detail, terminal_id, staff_name,
 *             lines: [{ name, variation, sku, quantity, total, gst }] }]
 * Each sale is saved once (uploading the same file again changes nothing). Returns how many were new.
 */
create or replace function public.pos_import_rows(p_source text, p_sales jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select id from public.businesses where owner_id = auth.uid() limit 1);
  x jsonb;
  l jsonb;
  sid uuid;
  k int;
  n int := 0;
  gst_on boolean;
begin
  if biz is null then raise exception 'Only the business owner can upload sales.'; end if;
  if p_source not in ('fpos', 'zeller', 'linkly', 'windcave', 'smartpay', 'quest') then raise exception 'Unknown source.'; end if;
  if jsonb_typeof(p_sales) <> 'array' then raise exception 'Nothing to upload.'; end if;
  if jsonb_array_length(p_sales) > 2000 then raise exception 'Upload at most 2,000 sales at a time.'; end if;
  select coalesce(gst_registered, false) into gst_on from public.businesses where id = biz;
  for x in select * from jsonb_array_elements(p_sales) loop
    continue when coalesce(nullif(btrim(x ->> 'external_id'), ''), '') = '' or (x ->> 'sold_at') is null;
    continue when coalesce((x ->> 'total')::numeric, 0) = 0;
    insert into public.pos_sales (business_id, source, external_id, channel, payment_method, payment_detail, total, gst, tip, fees, refunded,
      summary, staff_name, location_name, sold_at, terminal_id, description)
    values (biz, p_source, left(btrim(x ->> 'external_id'), 200), 'in_person',
      case when x ->> 'payment_method' in ('card', 'cash', 'other', 'mixed') then x ->> 'payment_method' else 'card' end,
      left(coalesce(x ->> 'payment_detail', ''), 100), round((x ->> 'total')::numeric, 2),
      round(coalesce((x ->> 'gst')::numeric, case when gst_on then (x ->> 'total')::numeric / 11 else 0 end), 2),
      round(coalesce((x ->> 'tip')::numeric, 0), 2), 0, 0,
      left(coalesce((select string_agg(e ->> 'name', ', ') from jsonb_array_elements(coalesce(x -> 'lines', '[]'::jsonb)) e), case when p_source = 'fpos' then 'FPOS sale' else 'Card payment' end), 300),
      left(coalesce(x ->> 'staff_name', ''), 100), case when p_source = 'fpos' then 'FPOS' else '' end, (x ->> 'sold_at')::timestamptz,
      left(coalesce(x ->> 'terminal_id', ''), 64), 'Uploaded from a CSV file')
    on conflict (business_id, source, external_id) do nothing
    returning id into sid;
    continue when sid is null;
    n := n + 1;
    k := 0;
    for l in select * from jsonb_array_elements(coalesce(x -> 'lines', '[]'::jsonb)) loop
      continue when coalesce(btrim(l ->> 'name'), '') = '';
      insert into public.pos_sale_lines (sale_id, business_id, item_key, name, variation, sku, quantity, total, gst, sort)
      values (sid, biz,
        left(coalesce(nullif('sku:' || btrim(l ->> 'sku'), 'sku:'), 'name:' || lower(btrim(l ->> 'name') || '|' || coalesce(l ->> 'variation', ''))), 300),
        left(btrim(l ->> 'name'), 200), left(coalesce(l ->> 'variation', ''), 200), left(coalesce(l ->> 'sku', ''), 100),
        coalesce((l ->> 'quantity')::numeric, 1), round(coalesce((l ->> 'total')::numeric, 0), 2),
        round(coalesce((l ->> 'gst')::numeric, case when gst_on then coalesce((l ->> 'total')::numeric, 0) / 11 else 0 end), 2), k);
      k := k + 1;
    end loop;
    perform public.pos_apply_sale(sid);
    sid := null;
  end loop;
  if exists (select 1 from public.businesses where id = biz and system_type = 'ecommerce') then
    perform private.ec_import_pos_sales_for(biz);
  end if;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- E-commerce: card machine sales into Orders, leaving out payments linked to
-- (or waiting to be linked to) a till sale (replaces the version in
-- 20270102000000_ec_channels_orders.sql; otherwise unchanged).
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
      and ps.duplicate_of is null and coalesce(ps.match_state, '') <> 'ambiguous'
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
    values (p_business, chan, s.source || ':' || s.external_id,
      case when s.source = 'nexgain' then 'Till ' || coalesce((select '#' || number from public.till_orders where id::text = s.external_id), left(s.external_id, 8))
        else initcap(s.source) || ' ' || left(s.external_id, 8) end, 'delivered',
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

-- ---------------------------------------------------------------------
-- Permissions on the functions
-- ---------------------------------------------------------------------
revoke all on function private.till_business() from public, anon;
grant execute on function private.till_business() to authenticated;
revoke all on function private.till_order_number() from public, anon, authenticated;
revoke all on function private.till_finalize(uuid) from public, anon, authenticated;
revoke all on function private.till_refunded(uuid) from public, anon, authenticated;
revoke all on function private.pos_till_candidates(public.pos_sales) from public, anon, authenticated;
revoke all on function private.pos_payment_candidates(public.pos_sales) from public, anon, authenticated;
revoke all on function private.pos_uses_till(uuid) from public, anon, authenticated;
revoke all on function public.till_create_order(jsonb) from public, anon;
revoke all on function public.till_cash(uuid, numeric, boolean) from public, anon;
revoke all on function public.till_cancel_order(uuid) from public, anon;
revoke all on function public.till_payment_done(uuid) from public, anon, authenticated;
revoke all on function public.pos_unmatched_payments() from public, anon;
revoke all on function public.pos_link_payment(uuid, uuid) from public, anon;
revoke all on function public.pos_import_rows(text, jsonb) from public, anon;
grant execute on function public.till_create_order(jsonb) to authenticated;
grant execute on function public.till_cash(uuid, numeric, boolean) to authenticated;
grant execute on function public.till_cancel_order(uuid) to authenticated;
grant execute on function public.till_payment_done(uuid) to service_role;
grant execute on function public.pos_unmatched_payments() to authenticated;
grant execute on function public.pos_link_payment(uuid, uuid) to authenticated;
grant execute on function public.pos_import_rows(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Timer: every minute, payments still waiting are checked with the machine.
-- Uses the project address and timer password already in Supabase Vault.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.schedule('card-reader-sweep', '* * * * *', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/card-reader-pay',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
        body := '{"action":"sweep"}'::jsonb, timeout_milliseconds := 60000)
      where exists (select 1 from public.card_payments where status in ('pending', 'unknown') and created_at > now() - interval '1 day')
    $job$);
  end if;
end;
$$;
