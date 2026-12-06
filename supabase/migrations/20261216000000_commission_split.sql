-- =====================================================================
-- NexGain Bookings ONLY: the commission split.
--
--   booking_settings.default_commission_percent  the worker's % by default
--       (e.g. 70 = 70% to the worker, 30% to the shop). null = not set yet.
--   booking_settings.payment_collector  who takes the clients' payments:
--       'shop'   the shop pays the worker their share
--       'worker' the worker pays the shop its share
--   worker_pay_arrangements.commission_percent  (already there) a worker's own
--       split; empty = the default. The shop's % is always 100 minus the worker's.
--   commission_settlements  weeks the owner marked as settled with an ABN
--       commission worker.
--
-- Each completed booking still saves its split when it's completed (using the
-- worker's own split or the default at that moment), so changing the split
-- later never changes old bookings.
--
-- Run once, after 20261215000000_worker_abn.sql:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================
alter table public.booking_settings add column if not exists default_commission_percent numeric(5, 2);
alter table public.booking_settings drop constraint if exists booking_settings_commission_check;
alter table public.booking_settings add constraint booking_settings_commission_check
  check (default_commission_percent is null or (default_commission_percent >= 0 and default_commission_percent <= 100));
alter table public.booking_settings add column if not exists payment_collector text not null default 'shop';
alter table public.booking_settings drop constraint if exists booking_settings_payment_collector_check;
alter table public.booking_settings add constraint booking_settings_payment_collector_check check (payment_collector in ('shop', 'worker'));

-- A worker's own split can now be anything from 0 to 100 (it was 1 to 100).
alter table public.worker_pay_arrangements drop constraint if exists worker_pay_arrangements_commission_percent_check;
alter table public.worker_pay_arrangements add constraint worker_pay_arrangements_commission_percent_check
  check (commission_percent is null or (commission_percent >= 0 and commission_percent <= 100));

-- ---------------------------------------------------------------------
-- Settled weeks (ABN commission workers)
-- ---------------------------------------------------------------------
create table if not exists public.commission_settlements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  week_start date not null,
  week_end date not null,
  -- What was settled: 'shop_paid_worker' or 'worker_paid_shop', and how much.
  direction text not null check (direction in ('shop_paid_worker', 'worker_paid_shop')),
  amount numeric(12, 2) not null default 0,
  settled_by uuid default auth.uid(),
  settled_at timestamptz not null default now(),
  unique (employee_id, week_start)
);
create index if not exists commission_settlements_business on public.commission_settlements (business_id, week_start desc);
alter table public.commission_settlements enable row level security;
revoke all on public.commission_settlements from anon;
grant select, insert, delete on public.commission_settlements to authenticated;
drop policy if exists "owner and worker read settlements" on public.commission_settlements;
create policy "owner and worker read settlements" on public.commission_settlements for select to authenticated
  using (public.is_business_owner(business_id) or employee_id = public.my_employee_id());
drop policy if exists "owner settles" on public.commission_settlements;
create policy "owner settles" on public.commission_settlements for insert to authenticated
  with check (public.is_business_owner(business_id)
    and exists (select 1 from public.employees e where e.id = employee_id and e.business_id = commission_settlements.business_id));
drop policy if exists "owner undoes a settlement" on public.commission_settlements;
create policy "owner undoes a settlement" on public.commission_settlements for delete to authenticated
  using (public.is_business_owner(business_id));

-- When a settlement is recorded, the worker is told.
create or replace function private.notify_commission_settled()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  select new.business_id, e.user_id, 'employee', 'commission_settled', 'Commission settled',
    'Your commission for ' || to_char(new.week_start, 'FMDD Mon') || ' – ' || to_char(new.week_end, 'FMDD Mon') || ' is settled ($' ||
    to_char(new.amount, 'FM999,999,990.00') || case when new.direction = 'shop_paid_worker' then ' paid to you' else ' paid to the shop' end || ').'
  from public.employees e where e.id = new.employee_id and e.user_id is not null;
  return new;
end;
$$;
revoke all on function private.notify_commission_settled() from public, anon, authenticated;
drop trigger if exists commission_settlements_notify on public.commission_settlements;
create trigger commission_settlements_notify after insert on public.commission_settlements
  for each row execute function private.notify_commission_settled();

-- ---------------------------------------------------------------------
-- The split on each completed booking: the worker's own %, or the default
-- (replaces the version in 20261213000000_booking_pay_arrangements.sql).
-- ---------------------------------------------------------------------
create or replace function private.booking_commission_split()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp_type text;
  arr public.worker_pay_arrangements;
  price numeric;
  pct numeric;
  paying boolean := current_setting('nexgain.commission_payout', true) = 'on';
begin
  if tg_op = 'UPDATE' then
    new.commission_percent := old.commission_percent;
    new.worker_share := old.worker_share;
    new.shop_share := old.shop_share;
    new.split_at := old.split_at;
    if not paying then new.commission_payout_id := old.commission_payout_id; end if;
    if old.commission_payout_id is not null and (new.status is distinct from old.status or new.tip is distinct from old.tip) then
      raise exception 'This booking has already been paid out to the worker, so it can''t be changed.';
    end if;
  else
    new.commission_percent := null;
    new.worker_share := null;
    new.shop_share := null;
    new.split_at := null;
    new.commission_payout_id := null;
  end if;

  if new.status = 'completed' and new.split_at is null then
    select e.employment_type into emp_type
    from public.booking_staff st join public.employees e on e.id = st.employee_id
    where st.id = new.staff_id;
    price := coalesce(new.price, 0);
    if emp_type = 'Commission' then
      select a.* into arr from public.worker_pay_arrangements a
      join public.booking_staff st on st.employee_id = a.employee_id where st.id = new.staff_id;
      -- The worker's own split, or the business's default split.
      pct := coalesce(arr.commission_percent,
        (select bs.default_commission_percent from public.booking_settings bs where bs.business_id = new.business_id));
      if pct is not null then
        new.commission_percent := pct;
        new.worker_share := round(price * pct / 100, 2);
        new.shop_share := price - new.worker_share;
        new.split_at := now();
      end if;
    elsif emp_type = 'Chair renter' then
      new.commission_percent := 100;
      new.worker_share := price;
      new.shop_share := 0;
      new.split_at := now();
    end if;
  elsif new.status <> 'completed' and new.commission_payout_id is null then
    new.commission_percent := null;
    new.worker_share := null;
    new.shop_share := null;
    new.split_at := null;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Employee sign-up: the shop's default split and who collects payments, so a
-- new commission worker sees "Your commission: 70% to you, 30% to the shop".
-- Works before they have an account (like find_business_by_code).
-- ---------------------------------------------------------------------
create or replace function public.business_commission_by_code(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('workerPercent', bs.default_commission_percent, 'collector', bs.payment_collector)
  from public.businesses b join public.booking_settings bs on bs.business_id = b.id
  where b.invite_code = upper(trim(p_code)) and b.system_type = 'bookings';
$$;
revoke execute on function public.business_commission_by_code(text) from public;
grant execute on function public.business_commission_by_code(text) to anon, authenticated;
