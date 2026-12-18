-- =====================================================================
-- NexGain E-commerce (System 8), part 8: the team and employee side.
-- Rules: docs/ecommerce/RULES.md. Run after 20270106000000_ec_money_planning.sql.
--
--   * Staff permissions: Orders, Packing, Products / stock, Receiving,
--     Customer inbox, Content, Reviews, Analytics, Profit & money (OFF by
--     default), Suppliers, Marketing, and a preset role (Packer, Customer
--     Service, Warehouse, Marketing, Manager, or Custom).
--   * Money is enforced by the database: staff without "Profit & money" can't
--     read order totals, costs, fees or profit (they get orders to pack through
--     ec_staff_orders(), which leaves money out), payouts, expenses, ad spend
--     or any Money page.
--   * Packing: pick list by location, wrong-item scans counted, packing photo
--     (staff can upload to <business>/packing/), mark packed / shipped with
--     tracking, packed-today counter.
--   * Staff see their own tasks (and tick them off), SOPs and documents the
--     owner shares, content plans (Content), reviews (Reviews), best sellers by
--     units (Analytics), discount codes (Marketing), suppliers and deliveries
--     (Suppliers / Receiving).
--   * ec_staff_performance(): orders packed, time to pack, wrong scans,
--     customer replies, tasks done and hours, per person.
--   * Contractor invoices in other currencies converted to AUD (per hour, per
--     job or a fixed amount), added to Expenses when paid.
--   * Phone notifications (ec-team-push): express / priority orders to
--     packers, customer messages to the person they're assigned to, roster
--     changes to the people on the shift.
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Staff permissions
-- ---------------------------------------------------------------------
alter table public.ec_staff_permissions add column if not exists receiving boolean not null default false;
alter table public.ec_staff_permissions add column if not exists content boolean not null default false;
alter table public.ec_staff_permissions add column if not exists reviews boolean not null default false;
alter table public.ec_staff_permissions add column if not exists analytics boolean not null default false;
alter table public.ec_staff_permissions add column if not exists suppliers boolean not null default false;
alter table public.ec_staff_permissions add column if not exists marketing boolean not null default false;
alter table public.ec_staff_permissions add column if not exists role text not null default 'custom';
alter table public.ec_staff_permissions drop constraint if exists ec_staff_permissions_role_check;
alter table public.ec_staff_permissions add constraint ec_staff_permissions_role_check
  check (role in ('packer', 'customer_service', 'warehouse', 'marketing', 'manager', 'custom'));

/** May the signed-in worker do this in their business? */
create or replace function public.ec_staff_can(p_business uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case p_permission
      when 'view_orders' then coalesce(p.view_orders, true)
      when 'pack_orders' then coalesce(p.pack_orders, true)
      when 'edit_products' then coalesce(p.edit_products, false)
      when 'view_stock' then coalesce(p.view_stock, true)
      when 'view_customers' then coalesce(p.view_customers, false)
      when 'reply_customers' then coalesce(p.reply_customers, false)
      when 'view_money' then coalesce(p.view_money, false)
      when 'receiving' then coalesce(p.receiving, false)
      when 'content' then coalesce(p.content, false)
      when 'reviews' then coalesce(p.reviews, false)
      when 'analytics' then coalesce(p.analytics, false)
      when 'suppliers' then coalesce(p.suppliers, false)
      when 'marketing' then coalesce(p.marketing, false)
      else false end
    from public.employees e
    left join public.ec_staff_permissions p on p.employee_id = e.id
    where e.user_id = auth.uid() and e.business_id = p_business and e.deleted_at is null and e.status <> 'inactive'
    limit 1), false);
$$;

-- ---------------------------------------------------------------------
-- Money: orders are only readable directly by the owner and staff allowed
-- to see money. Everyone else uses ec_staff_orders() below.
-- ---------------------------------------------------------------------
drop policy if exists "staff see ec orders" on public.ec_orders;
create policy "staff see ec orders" on public.ec_orders for select to authenticated
  using (public.ec_staff_can(business_id, 'view_orders') and public.ec_staff_can(business_id, 'view_money'));
drop policy if exists "staff see ec order items" on public.ec_order_items;
create policy "staff see ec order items" on public.ec_order_items for select to authenticated
  using (public.ec_staff_can(business_id, 'view_orders') and public.ec_staff_can(business_id, 'view_money'));

alter table public.ec_orders add column if not exists pack_wrong_scans int not null default 0;
alter table public.ec_orders add column if not exists packing_started_at timestamptz;

/**
 * Orders for the team, without money: the ones to pack (express / priority
 * first, then oldest), or one order by id. Each item has its stock per
 * location (for the pick list) and barcodes (for scanning).
 */
create or replace function public.ec_staff_orders(p_order uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  biz uuid := coalesce((select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1), public.my_employee_business_id());
  tz text;
begin
  if biz is null or not (public.is_business_owner(biz) or public.ec_staff_can(biz, 'view_orders') or public.ec_staff_can(biz, 'pack_orders')) then
    raise exception 'You can''t see orders.' using errcode = 'NXS00';
  end if;
  tz := coalesce((select nullif(timezone, '') from public.businesses where id = biz), 'Australia/Brisbane');
  return jsonb_build_object(
    'packedToday', (select count(*) from public.ec_orders where business_id = biz and packed_at >= ((now() at time zone tz)::date::timestamp at time zone tz)),
    'packedTodayByMe', (select count(*) from public.ec_orders where business_id = biz and packed_by = public.my_employee_id()
      and packed_at >= ((now() at time zone tz)::date::timestamp at time zone tz)),
    'orders', coalesce((
      select jsonb_agg(q.x order by q.sort_key)
      from (
        select jsonb_build_object(
          'id', o.id, 'number', o.order_number, 'status', o.status, 'placedAt', o.placed_at, 'shipBy', o.ship_by,
          'priority', o.priority or o.shipping_method ilike '%express%' or o.shipping_method ilike '%priority%',
          'shippingMethod', o.shipping_method, 'customerName', o.customer_name, 'address', o.shipping_address,
          'notes', o.notes, 'giftNote', o.gift_note, 'giftWrap', o.gift_wrap, 'risky', o.risk_level = 'high' and not o.risk_cleared,
          'packedBy', o.packed_by_name, 'packedAt', o.packed_at, 'packingPhoto', o.packing_photo,
          'trackingNumber', o.tracking_number, 'carrier', o.carrier, 'channel', coalesce(c.name, 'Manual'),
          'items', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', i.id, 'variantId', i.variant_id, 'name', i.name, 'variantName', i.variant_name, 'sku', i.sku, 'quantity', i.quantity,
              'barcodes', (select jsonb_agg(b) from (select v.barcode as b from public.product_variants v where v.id = i.variant_id and coalesce(v.barcode, '') <> ''
                 union select p.barcode from public.product_variants v join public.products p on p.id = v.product_id where v.id = i.variant_id and coalesce(p.barcode, '') <> '') bb),
              'locations', (select jsonb_agg(jsonb_build_object('name', sl.name, 'quantity', l.quantity) order by l.quantity desc)
                 from public.stock_levels l join public.store_locations sl on sl.id = l.store_id where l.variant_id = i.variant_id and l.quantity > 0)
            ) order by i.sort)
            from public.ec_order_items i where i.order_id = o.id and i.quantity > 0), '[]'::jsonb)
        ) as x,
        (case when o.priority or o.shipping_method ilike '%express%' then 0 else 1 end)::text || to_char(o.placed_at, 'YYYYMMDDHH24MISS') as sort_key
        from public.ec_orders o left join public.ec_channels c on c.id = o.channel_id
        where o.business_id = biz
          and ((p_order is not null and o.id = p_order)
            or (p_order is null and o.status in ('unfulfilled', 'packing', 'packed') and o.payment_status in ('paid', 'partially_refunded')))
        order by 2
        limit 300
      ) q), '[]'::jsonb)
  );
end;
$$;

/** Packing steps for the team: start, a wrong item scanned, add a note / photo, packed, shipped (with tracking). */
create or replace function public.ec_staff_pack(p_order uuid, p_action text, p_value text default null, p_carrier text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
begin
  select * into o from public.ec_orders where id = p_order;
  if o.id is null or not (public.is_business_owner(o.business_id) or public.ec_staff_can(o.business_id, 'pack_orders')) then
    raise exception 'You can''t pack this order.' using errcode = 'NXS00';
  end if;
  if p_action = 'start' then
    update public.ec_orders set packing_started_at = coalesce(packing_started_at, now()) where id = p_order;
    if o.status = 'unfulfilled' then perform public.ec_set_order_status(p_order, 'packing'); end if;
  elsif p_action = 'wrong_item' then
    update public.ec_orders set pack_wrong_scans = pack_wrong_scans + 1 where id = p_order;
  elsif p_action = 'note' then
    update public.ec_orders set notes = left(concat_ws(E'\n', nullif(notes, ''), 'Packing: ' || btrim(coalesce(p_value, ''))), 2000) where id = p_order;
  elsif p_action = 'photo' then
    if coalesce(p_value, '') !~ ('^' || o.business_id::text || '/packing/') then raise exception 'That photo isn''t in this business.'; end if;
    update public.ec_orders set packing_photo = p_value where id = p_order;
  elsif p_action = 'packed' then
    perform public.ec_set_order_status(p_order, 'packed', null);
  elsif p_action = 'shipped' then
    update public.ec_orders set tracking_number = coalesce(nullif(btrim(coalesce(p_value, '')), ''), tracking_number),
      carrier = coalesce(nullif(btrim(coalesce(p_carrier, '')), ''), carrier) where id = p_order;
    perform public.ec_set_order_status(p_order, 'shipped', null);
  else
    raise exception 'Unknown action.';
  end if;
end;
$$;

-- Packing photos: staff who pack can add and see <business>/packing/... files.
drop policy if exists "ec staff packing photos read" on storage.objects;
create policy "ec staff packing photos read" on storage.objects for select to authenticated
  using (bucket_id = 'business-files' and (storage.foldername(name))[2] = 'packing'
    and (storage.foldername(name))[1] = public.my_employee_business_id()::text
    and public.ec_staff_can(public.my_employee_business_id(), 'pack_orders'));
drop policy if exists "ec staff packing photos upload" on storage.objects;
create policy "ec staff packing photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'business-files' and (storage.foldername(name))[2] = 'packing'
    and (storage.foldername(name))[1] = public.my_employee_business_id()::text
    and public.ec_staff_can(public.my_employee_business_id(), 'pack_orders'));
-- Documents the owner shares with staff.
drop policy if exists "ec staff shared documents" on storage.objects;
create policy "ec staff shared documents" on storage.objects for select to authenticated
  using (bucket_id = 'business-files' and (storage.foldername(name))[2] = 'documents'
    and exists (select 1 from public.ec_documents d where d.file_path = storage.objects.name and d.staff_can_see
      and d.business_id = public.my_employee_business_id()));

-- ---------------------------------------------------------------------
-- What else staff can see
-- ---------------------------------------------------------------------
drop policy if exists "staff see own ec tasks" on public.ec_tasks;
create policy "staff see own ec tasks" on public.ec_tasks for select to authenticated
  using (business_id = public.my_employee_business_id() and assignee_id = public.my_employee_id());
drop policy if exists "staff see shared ec sops" on public.ec_sops;
create policy "staff see shared ec sops" on public.ec_sops for select to authenticated
  using (business_id = public.my_employee_business_id() and staff_can_see);
drop policy if exists "staff see shared ec documents" on public.ec_documents;
create policy "staff see shared ec documents" on public.ec_documents for select to authenticated
  using (business_id = public.my_employee_business_id() and staff_can_see);
drop policy if exists "staff see ec plan items" on public.ec_plan_items;
create policy "staff see ec plan items" on public.ec_plan_items for select to authenticated
  using (public.ec_staff_can(business_id, 'content') or (business_id = public.my_employee_business_id() and assignee_id = public.my_employee_id()));
drop policy if exists "staff see ec photos" on public.ec_photos;
create policy "staff see ec photos" on public.ec_photos for select to authenticated using (public.ec_staff_can(business_id, 'content'));
drop policy if exists "staff see ec reviews" on public.ec_reviews;
create policy "staff see ec reviews" on public.ec_reviews for select to authenticated
  using (public.ec_staff_can(business_id, 'reply_customers') or public.ec_staff_can(business_id, 'reviews'));
drop policy if exists "staff see ec discounts" on public.ec_discounts;
create policy "staff see ec discounts" on public.ec_discounts for select to authenticated using (public.ec_staff_can(business_id, 'marketing'));
drop policy if exists "staff see ec purchase orders" on public.ec_purchase_orders;
create policy "staff see ec purchase orders" on public.ec_purchase_orders for select to authenticated
  using (public.ec_staff_can(business_id, 'suppliers') or public.ec_staff_can(business_id, 'receiving'));
drop policy if exists "staff see ec po lines" on public.ec_po_lines;
create policy "staff see ec po lines" on public.ec_po_lines for select to authenticated
  using (public.ec_staff_can(business_id, 'suppliers') or public.ec_staff_can(business_id, 'receiving'));

/** A team member ticks off (or reopens) one of their tasks. */
create or replace function public.ec_staff_task(p_task uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('todo', 'doing', 'done') then raise exception 'Unknown status.'; end if;
  update public.ec_tasks set status = p_status
  where id = p_task and (assignee_id = public.my_employee_id() or public.is_business_owner(business_id));
  if not found then raise exception 'That task isn''t yours.' using errcode = 'NXS00'; end if;
end;
$$;

/** A team member with Reviews (or Customer inbox) saves a reply to a review. */
create or replace function public.ec_staff_review_reply(p_review uuid, p_reply text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select business_id from public.ec_reviews where id = p_review);
begin
  if biz is null or not (public.is_business_owner(biz) or public.ec_staff_can(biz, 'reviews') or public.ec_staff_can(biz, 'reply_customers')) then
    raise exception 'You can''t reply to reviews.' using errcode = 'NXS00';
  end if;
  update public.ec_reviews set reply = left(btrim(coalesce(p_reply, '')), 3000), replied_at = case when btrim(coalesce(p_reply, '')) = '' then null else now() end
  where id = p_review;
end;
$$;

/** Best sellers by units (no money) for staff with Analytics. */
create or replace function public.ec_staff_best_sellers(p_days int default 30)
returns table (name text, units bigint, orders bigint)
language sql stable security definer set search_path = '' as $$
  select i.name, sum(i.quantity)::bigint, count(distinct i.order_id)::bigint
  from public.ec_order_items i join public.ec_orders o on o.id = i.order_id
  where o.business_id = public.my_employee_business_id() and public.ec_staff_can(o.business_id, 'analytics')
    and o.status <> 'cancelled' and o.placed_at > now() - make_interval(days => greatest(1, least(p_days, 366)))
  group by i.name
  order by 2 desc
  limit 50;
$$;

-- Receiving: the app turns on "Products / stock" with Receiving (receiving a
-- delivery adds stock, which needs it).

-- ---------------------------------------------------------------------
-- Staff performance (owner, or staff allowed to see money)
-- ---------------------------------------------------------------------
create or replace function public.ec_staff_performance(p_from date, p_to date)
returns table (employee_id uuid, name text, orders_packed bigint, avg_minutes_to_pack numeric, wrong_scans bigint, replies bigint, tasks_done bigint, hours numeric)
language sql stable security definer set search_path = '' as $$
  with biz as (
    select b.id, coalesce(nullif(b.timezone, ''), 'Australia/Brisbane') as tz from public.businesses b
    where b.owner_id = auth.uid() and b.system_type = 'ecommerce'
    union
    select b.id, coalesce(nullif(b.timezone, ''), 'Australia/Brisbane') from public.businesses b
    where b.id = public.my_employee_business_id() and public.ec_staff_can(b.id, 'view_money')
  ),
  r as (select biz.id, (p_from::timestamp at time zone biz.tz) as t0, ((p_to + 1)::timestamp at time zone biz.tz) as t1 from biz)
  select e.id, coalesce(nullif(e.full_name, ''), 'Team member'),
    (select count(*) from public.ec_orders o where o.business_id = r.id and o.packed_by = e.id and o.packed_at >= r.t0 and o.packed_at < r.t1),
    (select round(avg(extract(epoch from (o.packed_at - coalesce(o.packing_started_at, o.packed_at))) / 60)::numeric, 1)
      from public.ec_orders o where o.business_id = r.id and o.packed_by = e.id and o.packed_at >= r.t0 and o.packed_at < r.t1 and o.packing_started_at is not null),
    (select coalesce(sum(o.pack_wrong_scans), 0) from public.ec_orders o where o.business_id = r.id and o.packed_by = e.id and o.packed_at >= r.t0 and o.packed_at < r.t1),
    (select count(*) from public.ec_conversation_messages m where m.business_id = r.id and m.sent_by = e.id and m.direction = 'out' and m.created_at >= r.t0 and m.created_at < r.t1),
    (select count(*) from public.ec_tasks k where k.business_id = r.id and k.done_by = e.user_id and k.done_at >= r.t0 and k.done_at < r.t1),
    (select round(coalesce(sum(extract(epoch from (least(coalesce(c.ended_at, now()), r.t1) - greatest(c.started_at, r.t0)))) / 3600, 0)::numeric, 1)
      from public.clock_sessions c where c.employee_id = e.id and c.started_at < r.t1 and coalesce(c.ended_at, now()) > r.t0)
  from r join public.employees e on e.business_id = r.id and e.deleted_at is null
  order by 3 desc, 2;
$$;

-- ---------------------------------------------------------------------
-- Contractor invoices in other currencies (converted to AUD)
-- ---------------------------------------------------------------------
create table if not exists public.ec_contractor_bills (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete set null,
  contractor_name text not null check (length(btrim(contractor_name)) between 1 and 200),
  invoice_number text not null default '' check (length(invoice_number) <= 60),
  description text not null default '' check (length(description) <= 1000),
  pay_basis text not null default 'job' check (pay_basis in ('hour', 'job', 'fixed')),
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  rate numeric(12, 2) not null default 0 check (rate >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  -- 1 unit of the invoice's currency = this many AUD.
  fx_rate numeric(12, 6) not null default 1 check (fx_rate > 0),
  amount numeric(12, 2) generated always as (round(quantity * rate, 2)) stored,
  amount_aud numeric(12, 2) generated always as (round(quantity * rate * fx_rate, 2)) stored,
  invoice_date date not null default current_date,
  due_date date,
  paid_at timestamptz,
  expense_id uuid references public.expenses (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ec_contractor_bills_business on public.ec_contractor_bills (business_id, invoice_date desc);
alter table public.ec_contractor_bills enable row level security;
drop policy if exists "owner manages ec contractor bills" on public.ec_contractor_bills;
create policy "owner manages ec contractor bills" on public.ec_contractor_bills for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "contractor sees own ec bills" on public.ec_contractor_bills;
create policy "contractor sees own ec bills" on public.ec_contractor_bills for select to authenticated
  using (employee_id = public.my_employee_id());

-- ---------------------------------------------------------------------
-- Phone notifications for the team (sent by the ec-team-push function)
-- ---------------------------------------------------------------------
create or replace function private.ec_team_push(p_event text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  perform net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/ec-team-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
    body := jsonb_build_object('event', p_event, 'id', p_id), timeout_milliseconds := 30000);
exception when others then
  -- A notification must never stop an order, message or shift being saved.
  null;
end;
$$;

create or replace function private.ec_push_priority_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.priority or new.shipping_method ilike '%express%')
    and new.status in ('unfulfilled', 'packing') and new.payment_status in ('paid', 'partially_refunded')
    and (tg_op = 'INSERT' or not (old.priority or old.shipping_method ilike '%express%') or old.payment_status not in ('paid', 'partially_refunded')) then
    perform private.ec_team_push('priority_order', new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists ec_orders_push_priority on public.ec_orders;
create trigger ec_orders_push_priority after insert or update of priority, shipping_method, payment_status on public.ec_orders
  for each row execute function private.ec_push_priority_order();

create or replace function private.ec_push_assigned()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to then
    perform private.ec_team_push('assigned_message', new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists ec_conversations_push_assigned on public.ec_conversations;
create trigger ec_conversations_push_assigned after update of assigned_to on public.ec_conversations
  for each row execute function private.ec_push_assigned();

create or replace function private.ec_push_roster()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.businesses b where b.id = new.business_id and b.system_type = 'ecommerce')
    and (tg_op = 'INSERT' or new.date is distinct from old.date or new.start_time is distinct from old.start_time
      or new.end_time is distinct from old.end_time or new.employee_ids is distinct from old.employee_ids) then
    perform private.ec_team_push('roster', new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists shifts_ec_push on public.shifts;
create trigger shifts_ec_push after insert or update on public.shifts
  for each row execute function private.ec_push_roster();

revoke all on function private.ec_team_push(text, uuid) from public, anon, authenticated;
revoke all on function private.ec_push_priority_order() from public, anon, authenticated;
revoke all on function private.ec_push_assigned() from public, anon, authenticated;
revoke all on function private.ec_push_roster() from public, anon, authenticated;
revoke all on function public.ec_staff_can(uuid, text) from public, anon;
revoke all on function public.ec_staff_orders(uuid) from public, anon;
revoke all on function public.ec_staff_pack(uuid, text, text, text) from public, anon;
revoke all on function public.ec_staff_task(uuid, text) from public, anon;
revoke all on function public.ec_staff_review_reply(uuid, text) from public, anon;
revoke all on function public.ec_staff_best_sellers(int) from public, anon;
revoke all on function public.ec_staff_performance(date, date) from public, anon;
grant execute on function public.ec_staff_can(uuid, text) to authenticated;
grant execute on function public.ec_staff_orders(uuid) to authenticated;
grant execute on function public.ec_staff_pack(uuid, text, text, text) to authenticated;
grant execute on function public.ec_staff_task(uuid, text) to authenticated;
grant execute on function public.ec_staff_review_reply(uuid, text) to authenticated;
grant execute on function public.ec_staff_best_sellers(int) to authenticated;
grant execute on function public.ec_staff_performance(date, date) to authenticated;

/** A customer's recent orders for the team's Customer Inbox (status and tracking, no money). */
create or replace function public.ec_staff_customer_orders(p_customer uuid)
returns table (id uuid, order_number text, status text, carrier text, tracking_number text, tracking_url text, placed_at timestamptz, total numeric)
language sql stable security definer set search_path = '' as $$
  select o.id, o.order_number, o.status, o.carrier, o.tracking_number, o.tracking_url, o.placed_at,
    case when public.is_business_owner(o.business_id) or public.ec_staff_can(o.business_id, 'view_money') then o.total else null end
  from public.ec_orders o
  where o.customer_id = p_customer
    and (public.is_business_owner(o.business_id) or public.ec_staff_can(o.business_id, 'reply_customers') or public.ec_staff_can(o.business_id, 'view_orders'))
  order by o.placed_at desc
  limit 5;
$$;
revoke all on function public.ec_staff_customer_orders(uuid) from public, anon;
grant execute on function public.ec_staff_customer_orders(uuid) to authenticated;
