-- =====================================================================
-- NexGain Bookings ONLY: pay arrangements for workers (barbers, salons,
-- nails, tattoo...). Step 1 of the pay arrangements work: the tables and the
-- automatic commission split. Nothing changes for existing workers.
--
-- Worker types (employees.employment_type), booking businesses only:
--   Full-time / Part-time / Casual / Salary  wages, as now
--   Contractor                               as now (invoices)
--   Commission     the shop takes the client's payment; the worker keeps a %
--                  of each service. "Employee on commission" (payroll + super)
--                  or "Contractor on commission" (paid out, no payroll/super).
--   Chair renter   pays the shop rent and keeps everything they earn.
--
-- Adds:
--   worker_pay_arrangements  each Commission / Chair renter worker's settings
--   bookings.commission_percent, worker_share, shop_share, tip, split_at,
--            commission_payout_id   (saved when a booking is marked complete,
--                                    so changing the % later never changes old bookings)
--   commission_payouts       what's been paid out to contractors on commission
--   rent_charges             chair rent due / paid
--
-- Run once, after the earlier files:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Commission and chair renter worker types: booking businesses only
-- ---------------------------------------------------------------------
create or replace function private.check_booking_worker_type()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sys text;
begin
  if new.employment_type in ('Commission', 'Chair renter') then
    select system_type into sys from public.businesses where id = new.business_id;
    if sys is distinct from 'bookings' then
      raise exception 'Commission and chair renter workers are only for NexGain Bookings businesses.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists employees_booking_worker_type on public.employees;
create trigger employees_booking_worker_type before insert or update of employment_type on public.employees
  for each row execute function private.check_booking_worker_type();

-- ---------------------------------------------------------------------
-- Each Commission / Chair renter worker's settings (set by the owner)
-- ---------------------------------------------------------------------
create table if not exists public.worker_pay_arrangements (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- Commission: the worker's % of each service (1-100). null until the owner sets it.
  commission_percent numeric(5, 2) check (commission_percent is null or (commission_percent >= 1 and commission_percent <= 100)),
  -- Commission: 'employee' (payroll + super) or 'contractor' (paid out). null until the owner picks.
  commission_kind text check (commission_kind in ('employee', 'contractor')),
  -- Employee on commission: full-time, part-time or casual (the ATO needs it for STP).
  commission_basis text check (commission_basis in ('F', 'P', 'C')),
  -- Chair renter: rent and how often.
  rent_amount numeric(10, 2) check (rent_amount is null or rent_amount >= 0),
  rent_period text check (rent_period in ('daily', 'weekly', 'monthly')),
  -- First day rent applies (defaults to when they joined).
  rent_start_date date,
  -- 'rostered' = the owner rosters them; 'own_hours' = they set their own hours.
  -- Chair renters always set their own hours.
  availability_mode text not null default 'rostered' check (availability_mode in ('rostered', 'own_hours')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists worker_pay_arrangements_business on public.worker_pay_arrangements (business_id);

alter table public.worker_pay_arrangements enable row level security;
revoke all on public.worker_pay_arrangements from anon;
grant select, insert, update on public.worker_pay_arrangements to authenticated;
drop policy if exists "owner and worker read pay arrangement" on public.worker_pay_arrangements;
create policy "owner and worker read pay arrangement" on public.worker_pay_arrangements for select to authenticated
  using (public.is_business_owner(business_id) or employee_id = public.my_employee_id());
drop policy if exists "owner adds pay arrangement" on public.worker_pay_arrangements;
create policy "owner adds pay arrangement" on public.worker_pay_arrangements for insert to authenticated
  with check (exists (select 1 from public.employees e where e.id = employee_id and public.is_business_owner(e.business_id)));
drop policy if exists "owner changes pay arrangement" on public.worker_pay_arrangements;
create policy "owner changes pay arrangement" on public.worker_pay_arrangements for update to authenticated
  using (public.is_business_owner(business_id));

create or replace function private.guard_pay_arrangement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
begin
  select * into emp from public.employees where id = new.employee_id;
  if emp.id is null then raise exception 'Worker not found.'; end if;
  new.business_id := emp.business_id;
  if emp.employment_type = 'Chair renter' then new.availability_mode := 'own_hours'; end if;
  if new.rent_start_date is null then new.rent_start_date := coalesce(emp.start_date, current_date); end if;
  if tg_op = 'UPDATE' then new.created_at := old.created_at; end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists worker_pay_arrangements_guard on public.worker_pay_arrangements;
create trigger worker_pay_arrangements_guard before insert or update on public.worker_pay_arrangements
  for each row execute function private.guard_pay_arrangement();

-- A Commission / Chair renter worker always has a settings row (made when they
-- sign up or the owner changes their type). Changing back to another type
-- keeps the row (old bookings keep their saved split either way).
create or replace function private.make_pay_arrangement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.employment_type in ('Commission', 'Chair renter') then
    insert into public.worker_pay_arrangements (employee_id, business_id)
    values (new.id, new.business_id) on conflict (employee_id) do nothing;
    if new.employment_type = 'Chair renter' then
      update public.worker_pay_arrangements set availability_mode = 'own_hours' where employee_id = new.id and availability_mode <> 'own_hours';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists employees_make_pay_arrangement on public.employees;
create trigger employees_make_pay_arrangement after insert or update of employment_type on public.employees
  for each row execute function private.make_pay_arrangement();

-- ---------------------------------------------------------------------
-- Commission payouts (contractors on commission) and chair rent
-- ---------------------------------------------------------------------
create table if not exists public.commission_payouts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id),
  period_start date not null,
  period_end date not null,
  -- Worker's commission share + tips (the amount paid).
  commission_total numeric(12, 2) not null default 0,
  tips_total numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  booking_count int not null default 0,
  status text not null default 'approved' check (status in ('approved', 'paid')),
  file_downloaded_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists commission_payouts_business on public.commission_payouts (business_id, created_at desc);
alter table public.commission_payouts enable row level security;
revoke all on public.commission_payouts from anon, authenticated;
grant select on public.commission_payouts to authenticated;
drop policy if exists "owner and worker read payouts" on public.commission_payouts;
create policy "owner and worker read payouts" on public.commission_payouts for select to authenticated
  using (public.is_business_owner(business_id) or employee_id = public.my_employee_id());

create table if not exists public.rent_charges (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  due_date date not null,
  amount numeric(10, 2) not null check (amount >= 0),
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'waived')),
  paid_at timestamptz,
  -- 'manual' (owner marked it) or 'stripe' (paid in the app).
  paid_method text check (paid_method in ('manual', 'stripe')),
  stripe_session_id text,
  reminder_sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (employee_id, period_start)
);
create index if not exists rent_charges_business on public.rent_charges (business_id, due_date);
alter table public.rent_charges enable row level security;
revoke all on public.rent_charges from anon, authenticated;
grant select on public.rent_charges to authenticated;
drop policy if exists "owner and renter read rent" on public.rent_charges;
create policy "owner and renter read rent" on public.rent_charges for select to authenticated
  using (public.is_business_owner(business_id) or employee_id = public.my_employee_id());

-- ---------------------------------------------------------------------
-- The split, saved on each booking when it's marked complete
-- ---------------------------------------------------------------------
alter table public.bookings add column if not exists commission_percent numeric(5, 2);
alter table public.bookings add column if not exists worker_share numeric(10, 2);
alter table public.bookings add column if not exists shop_share numeric(10, 2);
alter table public.bookings add column if not exists tip numeric(10, 2) not null default 0;
alter table public.bookings add column if not exists split_at timestamptz;
alter table public.bookings add column if not exists commission_payout_id uuid references public.commission_payouts (id) on delete set null;
alter table public.bookings drop constraint if exists bookings_tip_check;
alter table public.bookings add constraint bookings_tip_check check (tip >= 0 and tip <= 100000);
create index if not exists bookings_commission_payout on public.bookings (commission_payout_id);

-- Worked out by the database only (the app can't set the shares itself).
--   Commission:   worker share = price x their % at that moment; the shop keeps the rest.
--   Chair renter: they keep everything (worker share = price, shop share = 0).
--   Everyone else: no split (paid wages as now).
-- Tips always go 100% to the worker (kept separately in tip).
create or replace function private.booking_commission_split()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp_type text;
  arr public.worker_pay_arrangements;
  price numeric;
begin
  -- Never set by hand.
  if tg_op = 'UPDATE' then
    new.commission_percent := old.commission_percent;
    new.worker_share := old.worker_share;
    new.shop_share := old.shop_share;
    new.split_at := old.split_at;
    new.commission_payout_id := old.commission_payout_id;
    -- Already paid out: stays completed with the same tip.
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
      if arr.commission_percent is not null then
        new.commission_percent := arr.commission_percent;
        new.worker_share := round(price * arr.commission_percent / 100, 2);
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
    -- Back to booked / no-show: no split.
    new.commission_percent := null;
    new.worker_share := null;
    new.shop_share := null;
    new.split_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists bookings_commission_split on public.bookings;
create trigger bookings_commission_split before insert or update on public.bookings
  for each row execute function private.booking_commission_split();

-- Staff add the tip on their own completed booking (the owner can change any).
create or replace function public.booking_staff_set_tip(p_booking uuid, p_tip numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bk public.bookings;
begin
  if p_tip is null or p_tip < 0 or p_tip > 100000 then raise exception 'Check the tip amount.'; end if;
  select b.* into bk from public.bookings b join public.booking_staff st on st.id = b.staff_id
  where b.id = p_booking and st.employee_id = public.my_employee_id() for update of b;
  if bk.id is null then raise exception 'This isn''t one of your bookings.'; end if;
  if bk.status <> 'completed' then raise exception 'Mark the booking as completed first.'; end if;
  update public.bookings set tip = round(p_tip, 2), updated_at = now() where id = bk.id;
end;
$$;
revoke execute on function public.booking_staff_set_tip(uuid, numeric) from public, anon;
grant execute on function public.booking_staff_set_tip(uuid, numeric) to authenticated;

-- Employee Delete Account: their arrangement goes with their other details.
-- (Rent and payouts stay with the owner as business records.)
create or replace function private.delete_pay_arrangement_on_account_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('nexgain.account_deletion', true) = 'on' and new.deleted_at is not null and old.deleted_at is null then
    delete from public.worker_pay_arrangements where employee_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists employees_pay_arrangement_account_deletion on public.employees;
create trigger employees_pay_arrangement_account_deletion after update of deleted_at on public.employees
  for each row execute function private.delete_pay_arrangement_on_account_deletion();

-- ---------------------------------------------------------------------
-- Employee sign-up: which system the business uses (so only NexGain
-- Bookings businesses offer Commission and Chair renter). Like
-- find_business_by_code, it works before the person has an account.
-- ---------------------------------------------------------------------
create or replace function public.business_system_by_code(p_code text)
returns text language sql stable security definer set search_path = '' as $$
  select b.system_type from public.businesses b where b.invite_code = upper(trim(p_code));
$$;
revoke execute on function public.business_system_by_code(text) from public;
grant execute on function public.business_system_by_code(text) to anon, authenticated;


-- =====================================================================
-- Step 4: availability. Chair renters (and commission workers the owner set
-- to "Sets own hours") are booked in the weekly hours they set themselves
-- (booking_staff.hours), not the roster. Everyone else: unchanged.
-- =====================================================================

-- Does this bookable person set their own hours?
create or replace function private.sets_own_hours(p_staff uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select e.employment_type = 'Chair renter'
      or (e.employment_type = 'Commission' and coalesce(a.availability_mode, 'rostered') = 'own_hours')
    from public.booking_staff st
    join public.employees e on e.id = st.employee_id
    left join public.worker_pay_arrangements a on a.employee_id = e.id
    where st.id = p_staff
  ), false);
$$;
revoke execute on function private.sets_own_hours(uuid) from public, anon, authenticated;

-- The free times (latest version from 20261125000000_bookings_staff_services.sql,
-- with the own-hours windows added; nothing else changed).
create or replace function private.free_slots(p_business uuid, p_service uuid, p_staff uuid, p_day date, p_ignore uuid default null)
returns table (starts_at timestamptz, staff_id uuid)
language sql stable security definer set search_path = '' as $$
  with s as (
    select bs.*, b.timezone as tz
    from public.booking_settings bs join public.businesses b on b.id = bs.business_id
    where bs.business_id = p_business and bs.accepting and b.system_type = 'bookings'
  ),
  svc as (
    select * from public.booking_services where id = p_service and business_id = p_business and active
  ),
  staff as (
    select st.* from public.booking_staff st, svc
    where st.business_id = p_business and st.active
      and (p_staff is null or st.id = p_staff)
      -- They do this service (ticked in My Services & Prices).
      and exists (select 1 from public.booking_staff_prices p where p.staff_id = st.id and p.service_id = svc.id)
  ),
  opening as (
    select s.opening_hours -> (extract(isodow from p_day)::int - 1) as o from s
  ),
  -- Rostered shifts with proper "HH:MM" times, for this day and the day before
  -- (a shift past midnight carries on into this day).
  shifts as (
    select sh.date, sh.start_time::time as t_start, sh.end_time::time as t_end, sh.employee_ids
    from public.shifts sh
    where sh.business_id = p_business and sh.date between p_day - 1 and p_day
      and sh.start_time ~ '^[0-9]{1,2}:[0-9]{2}$' and sh.end_time ~ '^[0-9]{1,2}:[0-9]{2}$'
  ),
  -- When each person can be booked today, in local business time.
  windows as (
    -- The owner: the opening hours.
    select st.id as staff_id, p_day + (o.o ->> 'start')::time as w_start, p_day + (o.o ->> 'end')::time as w_end
    from staff st, opening o
    where st.is_owner and coalesce((o.o ->> 'open')::boolean, false)
    union all
    -- Staff: today's shifts (one past midnight runs to the end of today).
    select st.id, p_day + sh.t_start, case when sh.t_end > sh.t_start then p_day + sh.t_end else (p_day + 1)::timestamp end
    from staff st join shifts sh on sh.date = p_day and st.employee_id = any (sh.employee_ids)
    where not st.is_owner and not private.sets_own_hours(st.id)
    union all
    -- Staff: the rest of last night's shift, after midnight.
    select st.id, p_day::timestamp, p_day + sh.t_end
    from staff st join shifts sh on sh.date = p_day - 1 and st.employee_id = any (sh.employee_ids)
    where not st.is_owner and not private.sets_own_hours(st.id) and sh.t_end <= sh.t_start and sh.t_end > time '00:00'
    union all
    -- NexGain Bookings pay arrangements: chair renters (and commission workers
    -- set to "Sets own hours") use the weekly hours they set themselves, not the roster.
    select st.id, p_day + (st.hours -> (extract(isodow from p_day)::int - 1) ->> 'start')::time,
      p_day + (st.hours -> (extract(isodow from p_day)::int - 1) ->> 'end')::time
    from staff st
    where not st.is_owner and private.sets_own_hours(st.id)
      and jsonb_typeof(st.hours) = 'array'
      and coalesce((st.hours -> (extract(isodow from p_day)::int - 1) ->> 'working')::boolean, false)
      and (st.hours -> (extract(isodow from p_day)::int - 1) ->> 'start') ~ '^[0-9]{1,2}:[0-9]{2}$'
      and (st.hours -> (extract(isodow from p_day)::int - 1) ->> 'end') ~ '^[0-9]{1,2}:[0-9]{2}$'
      and (st.hours -> (extract(isodow from p_day)::int - 1) ->> 'end')::time > (st.hours -> (extract(isodow from p_day)::int - 1) ->> 'start')::time
  ),
  -- Possible start times: every slot_minutes (15) through each window, plus the
  -- moment each of their bookings (and its gap) ends, so the next booking can
  -- start straight after (a 45-minute booking at 10:30 frees them at 11:15).
  starts as (
    select w.staff_id, w.w_start, w.w_end, g.local_start
    from windows w, s, svc,
      generate_series(w.w_start, w.w_end - make_interval(mins => svc.duration_minutes), make_interval(mins => s.slot_minutes)) as g (local_start)
    union
    select w.staff_id, w.w_start, w.w_end, (b.blocked_until at time zone s.tz) as local_start
    from windows w, s, svc, public.bookings b
    where b.staff_id = w.staff_id and b.status in ('confirmed', 'completed', 'no_show') and b.id is distinct from p_ignore
      and (b.blocked_until at time zone s.tz) >= w.w_start
      and (b.blocked_until at time zone s.tz) + make_interval(mins => svc.duration_minutes) <= w.w_end
  ),
  candidates as (
    select distinct st.staff_id, (st.local_start at time zone s.tz) as starts_at,
      make_interval(mins => svc.duration_minutes) as length,
      make_interval(mins => svc.duration_minutes + s.buffer_minutes) as busy
    from starts st, s, svc
    where p_day between (now() at time zone s.tz)::date and (now() at time zone s.tz)::date + s.max_days_ahead
      -- The whole service fits inside their shift (or opening hours).
      and st.local_start + make_interval(mins => svc.duration_minutes) <= st.w_end
  )
  select c.starts_at, c.staff_id
  from candidates c, s
  where c.starts_at >= now() + make_interval(mins => s.min_notice_minutes)
    and not exists (
      select 1 from public.bookings b
      where b.staff_id = c.staff_id and b.status in ('confirmed', 'completed', 'no_show') and b.id is distinct from p_ignore
        and tstzrange(b.starts_at, b.blocked_until) && tstzrange(c.starts_at, c.starts_at + c.busy)
    )
    and not exists (
      select 1 from public.booking_time_off t
      where t.business_id = p_business and t.status = 'approved' and (t.staff_id is null or t.staff_id = c.staff_id)
        and tstzrange(t.starts_at, t.ends_at) && tstzrange(c.starts_at, c.starts_at + c.length)
    )
  order by c.starts_at, c.staff_id;
$$;

revoke execute on function private.free_slots(uuid, uuid, uuid, date, uuid) from public, anon, authenticated;

-- Bookings must fit inside the person's rostered times (as in
-- 20261126000000_bookings_roster_rules.sql), or their own hours for people who set them.
create or replace function private.check_booking_on_roster()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  st public.booking_staff;
  tz text;
  v_start timestamp;
  v_end timestamp;
  day jsonb;
begin
  if new.status not in ('confirmed', 'completed', 'no_show') then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('confirmed', 'completed', 'no_show')
     and (old.starts_at, old.ends_at, old.staff_id) is not distinct from (new.starts_at, new.ends_at, new.staff_id) then
    return new;
  end if;

  select * into st from public.booking_staff where id = new.staff_id;
  if st.id is null or st.is_owner then return new; end if;

  select b.timezone into tz from public.businesses b where b.id = new.business_id;
  v_start := new.starts_at at time zone tz;
  v_end := new.ends_at at time zone tz;

  if private.sets_own_hours(st.id) then
    day := case when jsonb_typeof(st.hours) = 'array' then st.hours -> (extract(isodow from v_start)::int - 1) end;
    if day is null or not coalesce((day ->> 'working')::boolean, false)
      or (day ->> 'start') !~ '^[0-9]{1,2}:[0-9]{2}$' or (day ->> 'end') !~ '^[0-9]{1,2}:[0-9]{2}$'
      or v_start < v_start::date + (day ->> 'start')::time
      or v_end > v_start::date + (day ->> 'end')::time then
      raise exception 'This person isn''t available for all of that time.' using errcode = 'NXR01';
    end if;
    return new;
  end if;

  if not exists (
    select 1 from public.shifts sh
    where sh.business_id = new.business_id
      and st.employee_id = any (sh.employee_ids)
      and sh.date between v_start::date - 1 and v_start::date
      and sh.start_time ~ '^[0-9]{1,2}:[0-9]{2}$' and sh.end_time ~ '^[0-9]{1,2}:[0-9]{2}$'
      and v_start >= sh.date + sh.start_time::time
      and v_end <= sh.date + sh.end_time::time
        + case when sh.end_time::time <= sh.start_time::time then interval '1 day' else interval '0' end
  ) then
    raise exception 'This person isn''t rostered on for all of that time.' using errcode = 'NXR01';
  end if;
  return new;
end;
$$;
revoke execute on function private.check_booking_on_roster() from public, anon, authenticated;

-- Workers who set their own hours save them straight away (no owner approval).
-- p_hours: 7 days, Monday first: [{ "working": true, "start": "09:00", "end": "17:00" }, ...]
create or replace function public.booking_set_own_hours(p_hours jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  st public.booking_staff;
  d jsonb;
begin
  select * into st from public.booking_staff where employee_id = public.my_employee_id();
  if st.id is null then raise exception 'Only staff who can be booked can set hours.'; end if;
  if not private.sets_own_hours(st.id) then raise exception 'Your hours are set by your manager''s roster.'; end if;
  if jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) <> 7 then raise exception 'Send all 7 days.'; end if;
  for d in select * from jsonb_array_elements(p_hours) loop
    if coalesce((d ->> 'working')::boolean, false) and (
      (d ->> 'start') !~ '^[0-9]{1,2}:[0-9]{2}$' or (d ->> 'end') !~ '^[0-9]{1,2}:[0-9]{2}$'
      or (d ->> 'end')::time <= (d ->> 'start')::time) then
      raise exception 'Each working day needs a start time before its end time.';
    end if;
  end loop;
  update public.booking_staff set hours = p_hours where id = st.id;
end;
$$;
revoke execute on function public.booking_set_own_hours(jsonb) from public, anon;
grant execute on function public.booking_set_own_hours(jsonb) to authenticated;

-- =====================================================================
-- Step 5: commission payouts (contractors on commission). Employees on
-- commission are paid through payroll instead.
-- =====================================================================
alter table public.commission_payouts add column if not exists payout_number int;

-- (Replaces the version above: payouts may set commission_payout_id.)
create or replace function private.booking_commission_split()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp_type text;
  arr public.worker_pay_arrangements;
  price numeric;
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
      if arr.commission_percent is not null then
        new.commission_percent := arr.commission_percent;
        new.worker_share := round(price * arr.commission_percent / 100, 2);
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

-- Owner: pay a contractor on commission for a period (their share of each
-- completed booking that hasn't been paid out yet, plus tips).
create or replace function public.create_commission_payout(p_employee uuid, p_start date, p_end date)
returns public.commission_payouts language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
  arr public.worker_pay_arrangements;
  tz text;
  po public.commission_payouts;
  n int;
begin
  select * into emp from public.employees where id = p_employee;
  if emp.id is null or not public.is_business_owner(emp.business_id) then raise exception 'Not allowed.'; end if;
  select * into arr from public.worker_pay_arrangements where employee_id = emp.id;
  if emp.employment_type <> 'Commission' or arr.commission_kind is distinct from 'contractor' then
    raise exception 'Only contractors on commission are paid out here. Employees on commission are paid through payroll.';
  end if;
  if p_end < p_start then raise exception 'Check the dates.'; end if;
  select timezone into tz from public.businesses where id = emp.business_id;

  perform pg_advisory_xact_lock(hashtext('commission_payout:' || emp.business_id::text));
  select coalesce(max(payout_number), 0) + 1 into n from public.commission_payouts where business_id = emp.business_id;

  insert into public.commission_payouts (business_id, employee_id, period_start, period_end, payout_number)
  values (emp.business_id, emp.id, p_start, p_end, n) returning * into po;

  perform set_config('nexgain.commission_payout', 'on', true);
  update public.bookings b set commission_payout_id = po.id
  from public.booking_staff st
  where st.id = b.staff_id and st.employee_id = emp.id
    and b.status = 'completed' and b.worker_share is not null and b.commission_payout_id is null
    and (b.starts_at at time zone tz)::date between p_start and p_end;
  perform set_config('nexgain.commission_payout', 'off', true);

  update public.commission_payouts c set
    commission_total = coalesce(x.share, 0), tips_total = coalesce(x.tips, 0),
    total = coalesce(x.share, 0) + coalesce(x.tips, 0), booking_count = coalesce(x.cnt, 0)
  from (select sum(worker_share) as share, sum(tip) as tips, count(*) as cnt from public.bookings where commission_payout_id = po.id) x
  where c.id = po.id
  returning c.* into po;

  if po.booking_count = 0 then
    delete from public.commission_payouts where id = po.id;
    raise exception 'There are no completed bookings to pay out in that period.';
  end if;
  return po;
end;
$$;
revoke execute on function public.create_commission_payout(uuid, date, date) from public, anon;
grant execute on function public.create_commission_payout(uuid, date, date) to authenticated;

-- Bank details for the payment file (decrypted only for the owner, like pay_run_bank_details).
create or replace function public.commission_payout_bank_details(p_payout uuid)
returns table (
  employee_id uuid, bank_country text, account_name text, bsb text, account_number text,
  account_type text, iban text, bic text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.commission_payouts c where c.id = p_payout and public.is_business_owner(c.business_id)) then
    raise exception 'Not allowed.';
  end if;
  return query
    select c.employee_id, ep.bank_country, private.dec(ep.account_name_enc), private.dec(ep.bsb_enc),
      private.dec(ep.account_number_enc), ep.account_type, private.dec(ep.iban_enc), private.dec(ep.bic_enc)
    from public.commission_payouts c
    left join public.employee_private ep on ep.employee_id = c.employee_id
    where c.id = p_payout;
end;
$$;
revoke execute on function public.commission_payout_bank_details(uuid) from public, anon;
grant execute on function public.commission_payout_bank_details(uuid) to authenticated;

create or replace function public.record_commission_payout_file(p_payout uuid)
returns public.commission_payouts language plpgsql security definer set search_path = '' as $$
declare
  po public.commission_payouts;
begin
  update public.commission_payouts set file_downloaded_at = now()
  where id = p_payout and public.is_business_owner(business_id) returning * into po;
  if po.id is null then raise exception 'Not allowed.'; end if;
  return po;
end;
$$;
revoke execute on function public.record_commission_payout_file(uuid) from public, anon;
grant execute on function public.record_commission_payout_file(uuid) to authenticated;

-- Marked as paid: the worker is told ("You've been paid!").
create or replace function public.mark_commission_payout_paid(p_payout uuid)
returns public.commission_payouts language plpgsql security definer set search_path = '' as $$
declare
  po public.commission_payouts;
begin
  update public.commission_payouts set status = 'paid', paid_at = now()
  where id = p_payout and status = 'approved' and public.is_business_owner(business_id) returning * into po;
  if po.id is null then raise exception 'This payout wasn''t found or is already paid.'; end if;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body)
  select po.business_id, e.user_id, 'employee', 'commission_paid', 'You''ve been paid!',
    'Your commission of $' || to_char(po.total, 'FM999,999,990.00') || ' has been paid.',
    'Your commission of $' || to_char(po.total, 'FM999,999,990.00') || ' for ' ||
      to_char(po.period_start, 'DD Mon') || ' – ' || to_char(po.period_end, 'DD Mon YYYY') || ' (' || po.booking_count ||
      ' booking' || case when po.booking_count = 1 then '' else 's' end || ', including $' || to_char(po.tips_total, 'FM999,999,990.00') ||
      ' in tips) has been paid. See My earnings.'
  from public.employees e where e.id = po.employee_id and e.user_id is not null;
  return po;
end;
$$;
revoke execute on function public.mark_commission_payout_paid(uuid) from public, anon;
grant execute on function public.mark_commission_payout_paid(uuid) to authenticated;

-- =====================================================================
-- Step 6: chair rent. Rent charges are made automatically from each chair
-- renter's rent and how often:
--   weekly   one charge per week (Monday to Sunday), due the Monday
--   monthly  one per month, due on the 1st
--   daily    one per day they're available to work (their own hours), due that day
-- Made up to a week ahead, and back to when rent started (at most 60 days back).
-- =====================================================================
create or replace function private.generate_rent_charges(p_employee uuid default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  d date;
  from_day date;
  until_day date;
  made int := 0;
  n int;
begin
  for r in
    select a.*, e.business_id as biz, st.hours, coalesce(b.timezone, 'Australia/Brisbane') as tz
    from public.worker_pay_arrangements a
    join public.employees e on e.id = a.employee_id
    join public.businesses b on b.id = e.business_id
    left join public.booking_staff st on st.employee_id = e.id
    where e.employment_type = 'Chair renter' and e.deleted_at is null and coalesce(e.status, 'active') <> 'inactive'
      and a.rent_amount is not null and a.rent_period is not null
      and (p_employee is null or a.employee_id = p_employee)
  loop
    until_day := (now() at time zone r.tz)::date + 7;
    from_day := greatest(coalesce(r.rent_start_date, current_date), (now() at time zone r.tz)::date - 60);
    if r.rent_period = 'weekly' then
      d := from_day - ((extract(isodow from from_day)::int) - 1);
      while d <= until_day loop
        insert into public.rent_charges (business_id, employee_id, period_start, period_end, due_date, amount)
        values (r.biz, r.employee_id, d, d + 6, d, r.rent_amount) on conflict (employee_id, period_start) do nothing;
        get diagnostics n = row_count; made := made + n;
        d := d + 7;
      end loop;
    elsif r.rent_period = 'monthly' then
      d := date_trunc('month', from_day)::date;
      while d <= until_day loop
        insert into public.rent_charges (business_id, employee_id, period_start, period_end, due_date, amount)
        values (r.biz, r.employee_id, d, (d + interval '1 month' - interval '1 day')::date, d, r.rent_amount) on conflict (employee_id, period_start) do nothing;
        get diagnostics n = row_count; made := made + n;
        d := (d + interval '1 month')::date;
      end loop;
    else
      d := from_day;
      while d <= until_day loop
        if jsonb_typeof(r.hours) = 'array' and coalesce((r.hours -> (extract(isodow from d)::int - 1) ->> 'working')::boolean, false) then
          insert into public.rent_charges (business_id, employee_id, period_start, period_end, due_date, amount)
          values (r.biz, r.employee_id, d, d, d, r.rent_amount) on conflict (employee_id, period_start) do nothing;
          get diagnostics n = row_count; made := made + n;
        end if;
        d := d + 1;
      end loop;
    end if;
    -- A new rent amount applies to rent not yet due (and unpaid).
    update public.rent_charges set amount = r.rent_amount
    where employee_id = r.employee_id and status = 'unpaid' and due_date > (now() at time zone r.tz)::date and amount <> r.rent_amount;
  end loop;
  return made;
end;
$$;
revoke all on function private.generate_rent_charges(uuid) from public, anon, authenticated;

-- When the owner saves the rent (or a renter changes their hours), the charges update.
create or replace function private.rent_settings_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.generate_rent_charges(new.employee_id);
  return new;
end;
$$;
drop trigger if exists worker_pay_arrangements_rent on public.worker_pay_arrangements;
create trigger worker_pay_arrangements_rent after insert or update of rent_amount, rent_period, rent_start_date on public.worker_pay_arrangements
  for each row execute function private.rent_settings_changed();

create or replace function private.rent_hours_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.employee_id is not null and new.hours is distinct from old.hours then
    perform private.generate_rent_charges(new.employee_id);
  end if;
  return new;
end;
$$;
drop trigger if exists booking_staff_rent_hours on public.booking_staff;
create trigger booking_staff_rent_hours after update of hours on public.booking_staff
  for each row execute function private.rent_hours_changed();

-- Owner: rent received (or "Mark as unpaid" if they tapped it by mistake). The renter is told.
create or replace function public.set_rent_paid(p_charge uuid, p_paid boolean)
returns public.rent_charges language plpgsql security definer set search_path = '' as $$
declare
  c public.rent_charges;
begin
  update public.rent_charges set
    status = case when p_paid then 'paid' else 'unpaid' end,
    paid_at = case when p_paid then now() end,
    paid_method = case when p_paid then 'manual' end
  where id = p_charge and public.is_business_owner(business_id) and status <> case when p_paid then 'paid' else 'unpaid' end
  returning * into c;
  if c.id is null then raise exception 'This rent wasn''t found or is already marked that way.'; end if;
  if p_paid then
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    select c.business_id, e.user_id, 'employee', 'rent_paid', 'Rent received',
      'Your rent of $' || to_char(c.amount, 'FM999,999,990.00') || ' (due ' || to_char(c.due_date, 'FMDD Mon') || ') has been marked as paid.'
    from public.employees e where e.id = c.employee_id and e.user_id is not null;
  end if;
  return c;
end;
$$;
revoke execute on function public.set_rent_paid(uuid, boolean) from public, anon;
grant execute on function public.set_rent_paid(uuid, boolean) to authenticated;

-- Paid in the app with Stripe: only the rent-pay Edge Function (after Stripe says it's paid).
create or replace function public.rent_paid_by_stripe_as_service(p_charge uuid, p_session text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.rent_charges;
begin
  update public.rent_charges set status = 'paid', paid_at = now(), paid_method = 'stripe', stripe_session_id = p_session
  where id = p_charge and status = 'unpaid' returning * into c;
  if c.id is null then return; end if;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  select c.business_id, b.owner_id, 'owner', 'rent_paid', 'Rent paid',
    coalesce(e.full_name, 'A chair renter') || ' paid rent of $' || to_char(c.amount, 'FM999,999,990.00') || ' (due ' || to_char(c.due_date, 'FMDD Mon') || ').'
  from public.businesses b, public.employees e where b.id = c.business_id and e.id = c.employee_id;
end;
$$;
revoke execute on function public.rent_paid_by_stripe_as_service(uuid, text) from public, anon, authenticated;
grant execute on function public.rent_paid_by_stripe_as_service(uuid, text) to service_role;

-- Every day: make the next charges and remind renters before rent is due.
--   weekly / monthly: 2 days before it's due
--   daily: one reminder each Monday for that week's days
create or replace function private.send_rent_reminders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  sent int := 0;
begin
  perform private.generate_rent_charges(null);
  for r in
    select c.*, e.user_id, a.rent_period, coalesce(b.timezone, 'Australia/Brisbane') as tz
    from public.rent_charges c
    join public.employees e on e.id = c.employee_id
    join public.businesses b on b.id = c.business_id
    left join public.worker_pay_arrangements a on a.employee_id = c.employee_id
    where c.status = 'unpaid' and c.reminder_sent_at is null and e.user_id is not null
      and coalesce(a.rent_period, 'weekly') <> 'daily'
      and c.due_date between (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date
                         and (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date + 2
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (r.business_id, r.user_id, 'employee', 'rent_due', 'Rent due ' || to_char(r.due_date, 'FMDD Mon'),
      'Your rent of $' || to_char(r.amount, 'FM999,999,990.00') || ' is due on ' || to_char(r.due_date, 'FMDay FMDD Mon') || '. Open Rent to pay it.');
    update public.rent_charges set reminder_sent_at = now() where id = r.id;
    sent := sent + 1;
  end loop;

  -- Daily rent: Monday's reminder for the week.
  for r in
    select c.employee_id, c.business_id, e.user_id, sum(c.amount) as total, count(*) as days, min(c.due_date) as first_day
    from public.rent_charges c
    join public.employees e on e.id = c.employee_id
    join public.businesses b on b.id = c.business_id
    join public.worker_pay_arrangements a on a.employee_id = c.employee_id and a.rent_period = 'daily'
    where c.status = 'unpaid' and c.reminder_sent_at is null and e.user_id is not null
      and extract(isodow from (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date) = 1
      and c.due_date between (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date
                         and (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date + 6
    group by c.employee_id, c.business_id, e.user_id
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (r.business_id, r.user_id, 'employee', 'rent_due', 'Rent this week',
      'Your chair rent this week is $' || to_char(r.total, 'FM999,999,990.00') || ' (' || r.days || ' day' || case when r.days = 1 then '' else 's' end || '). Open Rent to pay it.');
    update public.rent_charges c set reminder_sent_at = now()
    from public.businesses b
    where c.employee_id = r.employee_id and b.id = c.business_id and c.status = 'unpaid' and c.reminder_sent_at is null
      and c.due_date between (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date
                         and (now() at time zone coalesce(b.timezone, 'Australia/Brisbane'))::date + 6;
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function private.send_rent_reminders() from public, anon, authenticated;

-- Every day at 8:00 am Brisbane time (22:00 UTC).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'rent-reminders') then
    perform cron.unschedule('rent-reminders');
  end if;
  perform cron.schedule('rent-reminders', '0 22 * * *', 'select private.send_rent_reminders()');
end;
$$;

-- Rent for chair renters who are already set up.
select private.generate_rent_charges(null);


-- =====================================================================
-- Step 8: Stripe for chair renters. A chair renter's booking deposits go to
-- THEIR OWN connected Stripe account (they connect it in the app). Everyone
-- else's deposits still go to the shop's account. Deposit settings (flat or %,
-- set by the owner or the staff member) work the same.
-- =====================================================================
alter table public.worker_pay_arrangements add column if not exists stripe_account_id text;
alter table public.worker_pay_arrangements add column if not exists stripe_charges_enabled boolean not null default false;
alter table public.worker_pay_arrangements add column if not exists stripe_details_submitted boolean not null default false;
create unique index if not exists worker_pay_arrangements_stripe on public.worker_pay_arrangements (stripe_account_id) where stripe_account_id is not null;

-- (Replaces the version above.) Also: only the server sets the Stripe columns.
create or replace function private.guard_pay_arrangement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
  server boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role' or auth.uid() is null;
begin
  select * into emp from public.employees where id = new.employee_id;
  if emp.id is null then raise exception 'Worker not found.'; end if;
  new.business_id := emp.business_id;
  if emp.employment_type = 'Chair renter' then new.availability_mode := 'own_hours'; end if;
  if new.rent_start_date is null then new.rent_start_date := coalesce(emp.start_date, current_date); end if;
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    if not server then
      new.stripe_account_id := old.stripe_account_id;
      new.stripe_charges_enabled := old.stripe_charges_enabled;
      new.stripe_details_submitted := old.stripe_details_submitted;
    end if;
  elsif not server then
    new.stripe_account_id := null;
    new.stripe_charges_enabled := false;
    new.stripe_details_submitted := false;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.is_chair_renter_staff(p_staff uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select e.employment_type = 'Chair renter' from public.booking_staff st
    join public.employees e on e.id = st.employee_id where st.id = p_staff), false);
$$;

-- Can a booking with this person take a deposit right now?
create or replace function private.staff_takes_deposits(p_business uuid, p_staff uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when private.is_chair_renter_staff(p_staff) then coalesce((
      select a.stripe_account_id is not null and a.stripe_charges_enabled
      from public.booking_staff st join public.worker_pay_arrangements a on a.employee_id = st.employee_id
      where st.id = p_staff), false)
    else private.takes_deposits(p_business) end;
$$;

-- Which Stripe account a booking's deposit goes to (null = none can take it).
create or replace function private.booking_deposit_account(p_booking uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when private.is_chair_renter_staff(bk.staff_id) then (
      select a.stripe_account_id from public.booking_staff st join public.worker_pay_arrangements a on a.employee_id = st.employee_id
      where st.id = bk.staff_id and a.stripe_charges_enabled)
    else (select b.stripe_account_id from public.businesses b where b.id = bk.business_id and b.stripe_charges_enabled) end
  from public.bookings bk where bk.id = p_booking;
$$;
revoke all on function private.is_chair_renter_staff(uuid) from public, anon, authenticated;
revoke all on function private.staff_takes_deposits(uuid, uuid) from public, anon, authenticated;
revoke all on function private.booking_deposit_account(uuid) from public, anon, authenticated;

-- For the server (booking-deposits / stripe-refund / stripe-webhook).
create or replace function public.booking_deposit_account_as_service(p_booking uuid)
returns text language sql stable security definer set search_path = '' as $$
  select private.booking_deposit_account(p_booking);
$$;
revoke execute on function public.booking_deposit_account_as_service(uuid) from public, anon, authenticated;
grant execute on function public.booking_deposit_account_as_service(uuid) to service_role;

-- The booking page, booking_create and booking_deposit_paid (latest versions from
-- 20261202000000_stripe_deposits.sql), with only the chair renter change.
create or replace function public.booking_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'business', jsonb_build_object(
      'name', b.name, 'logo', b.logo, 'timezone', b.timezone, 'phone', b.phone,
      'currency', upper(left(coalesce(nullif(b.currency, ''), 'AUD'), 3)),
      'email', coalesce(nullif(b.business_email, ''), b.owner_email),
      -- The booking business type picked at sign-up, e.g. "hair/barber" (sets the page's wording).
      'type', coalesce(bs.business_types[1], '')
    ),
    'accepting', bs.accepting,
    'maxDaysAhead', bs.max_days_ahead,
    'cancelNoticeHours', bs.cancel_notice_hours,
    'cancellationPolicy', bs.cancellation_policy,
    -- The owner's deposit (staff with their own deposit have it under staff[].deposit).
    -- No deposit until the business's Stripe account can take payments.
    'deposit', case when private.takes_deposits(b.id)
      then jsonb_build_object('type', bs.deposit_type, 'value', bs.deposit_value)
      else jsonb_build_object('type', 'none', 'value', 0) end,
    'cancellationFee', jsonb_build_object('enabled', bs.cancellation_fee_enabled, 'type', bs.cancellation_fee_type,
      'value', bs.cancellation_fee_value, 'hours', bs.cancellation_fee_hours),
    'today', (now() at time zone b.timezone)::date,
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sv.id, 'name', sv.name, 'description', sv.description, 'duration', sv.duration_minutes,
        'price', sv.price, 'category', sv.category,
        -- Who does it (bookable staff who ticked it) and what each charges: { "<staff id>": 55.00 }.
        'staffIds', coalesce((
          select jsonb_agg(p.staff_id) from public.booking_staff_prices p
          join public.booking_staff st on st.id = p.staff_id and st.active
          where p.service_id = sv.id
        ), '[]'),
        'staffPrices', coalesce((
          select jsonb_object_agg(p.staff_id, coalesce(p.price, sv.price)) from public.booking_staff_prices p
          join public.booking_staff st on st.id = p.staff_id and st.active
          where p.service_id = sv.id
        ), '{}')
      ) order by sv.sort, sv.name)
      from public.booking_services sv where sv.business_id = b.id and sv.active
    ), '[]'),
    'staff', coalesce((
      -- Bookable staff (the owner only if they do the work). photoPath is turned into a
      -- short-lived picture link by the booking-page function. deposit: their own
      -- deposit, or null = the business's.
      select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'photoPath', e.photo_path,
        'deposit', case
          -- Chair renters: deposits go to their own Stripe account (none until they've connected it).
          when private.is_chair_renter_staff(st.id) then case
            when not private.staff_takes_deposits(b.id, st.id) then jsonb_build_object('type', 'none', 'value', 0)
            when st.deposit_type in ('fixed', 'percent') then jsonb_build_object('type', st.deposit_type, 'value', st.deposit_value)
            else jsonb_build_object('type', bs.deposit_type, 'value', bs.deposit_value) end
          when st.deposit_type in ('fixed', 'percent') and private.takes_deposits(b.id)
          then jsonb_build_object('type', st.deposit_type, 'value', st.deposit_value) end
      ) order by st.sort, st.name)
      from public.booking_staff st left join public.employees e on e.id = st.employee_id
      where st.business_id = b.id and st.active
    ), '[]')
  )
  from public.booking_settings bs join public.businesses b on b.id = bs.business_id
  where bs.slug = lower(btrim(p_slug)) and b.system_type = 'bookings';
$$;
-- (Existing permissions are kept: only the booking-page server function can call these.)

create or replace function public.booking_create(
  p_slug text, p_service uuid, p_staff uuid, p_start timestamptz,
  p_name text, p_phone text, p_email text, p_notes text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.booking_settings;
  tz text;
  svc public.booking_services;
  v_day date;
  cand record;
  new_id uuid;
  v_price numeric;
  v_deposit numeric;
  v_ready boolean;
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_notes text := left(btrim(coalesce(p_notes, '')), 1000);
begin
  select bs.* into s from public.booking_settings bs where bs.slug = lower(btrim(p_slug));
  select b.timezone into tz from public.businesses b where b.id = s.business_id and b.system_type = 'bookings';
  if s.business_id is null or tz is null or not s.accepting then return jsonb_build_object('error', 'not_found'); end if;

  select * into svc from public.booking_services where id = p_service and business_id = s.business_id and active;
  if svc.id is null then return jsonb_build_object('error', 'service'); end if;

  -- A name, and an email and/or a mobile (whichever the confirmation goes to; the page checks which).
  if length(v_name) not between 1 and 100
     or (v_email <> '' and (v_email !~ '^[^[:space:]@<>",;]+@[^[:space:]@<>",;]+[.][^[:space:]@<>",;]+$' or length(v_email) > 200))
     or (v_phone <> '' and (length(regexp_replace(v_phone, '[^0-9]', '', 'g')) not between 6 and 15 or length(v_phone) > 30))
     or (v_email = '' and v_phone = '') then
    return jsonb_build_object('error', 'details');
  end if;

  -- Unpaid holds that ran out free their times first.
  perform public.booking_release_expired();

  -- Stops one person filling the diary.
  if (select count(*) from public.bookings
      where business_id = s.business_id and status = 'confirmed' and starts_at > now()
        and ((v_email <> '' and customer_email = v_email) or (v_phone <> '' and customer_phone = v_phone))) >= 5 then
    return jsonb_build_object('error', 'too_many');
  end if;

  v_ready := private.takes_deposits(s.business_id);
  v_day := (p_start at time zone tz)::date;
  for cand in
    select f.staff_id from private.free_slots(s.business_id, svc.id, p_staff, v_day) f
    where f.starts_at = p_start
    order by (select count(*) from public.bookings b
              where b.staff_id = f.staff_id and b.status = 'confirmed' and (b.starts_at at time zone tz)::date = v_day), random()
  loop
    begin
      -- Their own price for this service, or the usual one.
      v_price := coalesce((select p.price from public.booking_staff_prices p where p.staff_id = cand.staff_id and p.service_id = svc.id), svc.price);
      -- Their own deposit, or the owner's; none until Stripe can take payments.
      -- (Chair renters: only once their own Stripe account can take payments.)
      v_deposit := case when private.staff_takes_deposits(s.business_id, cand.staff_id) then private.staff_deposit(cand.staff_id, v_price, s) else 0 end;
      insert into public.bookings (
        business_id, service_id, staff_id, staff_chosen, service_name, duration_minutes, price,
        customer_name, customer_phone, customer_email, notes, starts_at, ends_at, blocked_until, source,
        deposit_amount, payment_status, hold_until
      ) values (
        s.business_id, svc.id, cand.staff_id, p_staff is not null, svc.name, svc.duration_minutes, v_price,
        v_name, v_phone, v_email, v_notes, p_start, p_start + make_interval(mins => svc.duration_minutes),
        p_start + make_interval(mins => svc.duration_minutes + s.buffer_minutes), 'online',
        -- With a deposit: awaiting it, and the time is held while the customer pays.
        v_deposit, case when v_deposit > 0 then 'pending' else 'none' end,
        case when v_deposit > 0 then now() + interval '36 minutes' end
      ) returning id into new_id;
      return jsonb_build_object('booking', private.booking_customer_view(new_id));
    exception when exclusion_violation then
      -- Someone booked this staff member at the same moment: try the next one.
      null;
    end;
  end loop;
  return jsonb_build_object('error', 'taken');
end;
$$;

create or replace function public.booking_deposit_paid(p_booking uuid, p_payment_intent text, p_account text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  bk public.bookings;
  acct text;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null then return 'not_found'; end if;
  -- The account the deposit was taken on: a chair renter's own, or the business's.
  acct := case when private.is_chair_renter_staff(bk.staff_id)
    then (select a.stripe_account_id from public.booking_staff st join public.worker_pay_arrangements a on a.employee_id = st.employee_id where st.id = bk.staff_id)
    else (select b.stripe_account_id from public.businesses b where b.id = bk.business_id) end;
  if acct is distinct from p_account then return 'wrong_account'; end if;
  if bk.payment_status in ('paid', 'refunded') then
    return case when bk.payment_ref is distinct from p_payment_intent then 'duplicate' else 'already' end;
  end if;
  if bk.status <> 'confirmed' or bk.payment_status <> 'pending' then return 'cancelled'; end if;
  update public.bookings set payment_status = 'paid', payment_ref = p_payment_intent, deposit_paid_at = now(),
    hold_until = null, updated_at = now()
  where id = bk.id;
  return 'paid';
end;
$$;
