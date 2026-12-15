-- =====================================================================
-- NexGain Delivery & Logistics (System 7): couriers and parcel delivery.
--
--   dl_settings        Depot, the usual driver pay, the pre-start checklist.
--   dl_drivers         Driver details per employee: licence + expiry, e-tag, van.
--                      Employees and subcontractors (employment_type 'Contractor').
--   dl_vans            Fleet: rego + expiry, service due, odometer, e-tag.
--   dl_pay_agreements  What the owner offers each driver: an hourly rate
--                      (employees) or rate per drop x cut % (subcontractors),
--                      who pays fuel / tolls / fines. The driver must accept.
--                      Accepting an employee's agreement sets their pay rate.
--   dl_shifts          Clock in / out with GPS and breaks. Employee shifts are
--                      copied into clock_sessions (one per stretch between
--                      breaks), so the shared Payroll pays them; subcontractor
--                      shifts are records only.
--   dl_locations       GPS points while a driver is on shift (live map).
--   dl_checks          Pre-start van checks (opened by clocking in).
--   dl_clients         Who the business delivers for, and what they pay per drop.
--   dl_inbound         Bulk deliveries arriving at the depot (Expected -> Arrived).
--   dl_manifests       A day's list of parcels from a client (typed or CSV).
--   dl_runs            A driver's run for a day (van, status, end of day).
--   dl_parcels         Each parcel: Expected -> Arrived -> Loaded -> Out ->
--                      Delivered / Failed (-> Returned), with proof photos.
--   dl_fuel_cards      Fuel cards. The card number is encrypted (never readable
--                      from the app); only the last 4 digits are shown.
--   dl_fuel_fills      Fill-ups (receipt photo, CSV import or typed).
--   dl_tolls           Tolls to charge a driver or to pay back to one (Linkt CSV).
--   dl_fines           Speeding / parking / red light fines and who pays.
--   dl_incidents       Damage, accidents, injuries, theft.
-- Row level security: drivers only see and change their own rows; owners see
-- their whole company. Photos: storage bucket 'delivery' (<business>/<employee>/...).
--
-- Changes to existing parts (only additions):
--   businesses.system_type can be 'delivery'.
--   clock_sessions.dl_shift_id (links an employee's payroll hours to the shift).
--   guard_employee_update(): an accepted pay agreement may set the pay rate.
--
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

alter table public.businesses drop constraint if exists businesses_system_type_check;
alter table public.businesses add constraint businesses_system_type_check
  check (system_type in ('service', 'bookings', 'retail', 'hospitality', 'leisure', 'realestate', 'delivery', 'ecommerce'));

-- Is this person (the signed-in user) the owner of, or a driver at, this business?
create or replace function private.dl_member(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_business_owner(p_business) or p_business = public.my_employee_business_id();
$$;
revoke all on function private.dl_member(uuid) from public, anon;
grant execute on function private.dl_member(uuid) to authenticated;

-- 'employee' or 'subcontractor' (subcontractors are the shared "Contractor" worker type).
create or replace function private.dl_kind(p_employee uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when employment_type = 'Contractor' then 'subcontractor' else 'employee' end
  from public.employees where id = p_employee;
$$;
revoke all on function private.dl_kind(uuid) from public, anon;
grant execute on function private.dl_kind(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------
create table if not exists public.dl_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  depot_address text not null default '',
  depot_lat double precision,
  depot_lng double precision,
  default_hourly_rate numeric(8, 2) not null default 32 check (default_hourly_rate >= 0 and default_hourly_rate <= 500),
  default_rate_per_drop numeric(8, 2) not null default 2.5 check (default_rate_per_drop >= 0 and default_rate_per_drop <= 100),
  default_subbie_cut numeric(5, 2) not null default 85 check (default_subbie_cut >= 0 and default_subbie_cut <= 100),
  default_fuel_paid_by text not null default 'business' check (default_fuel_paid_by in ('business', 'driver')),
  -- The pre-start van check: a list of item names.
  checklist text[] not null default array['Tyres & wheels', 'Lights & indicators', 'Mirrors & windscreen', 'Brakes', 'Oil & coolant', 'Body damage', 'Load area clean & secure', 'Fuel level OK'],
  -- Shifts open longer than this are flagged "missed clock-out".
  max_shift_hours numeric(4, 1) not null default 12 check (max_shift_hours between 4 and 24),
  -- Show sample data until the first real van, driver or parcel is added.
  show_sample boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.dl_settings enable row level security;
revoke all on public.dl_settings from anon;
grant select, insert, update on public.dl_settings to authenticated;
drop policy if exists "owner manages dl settings" on public.dl_settings;
create policy "owner manages dl settings" on public.dl_settings for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "drivers read dl settings" on public.dl_settings;
create policy "drivers read dl settings" on public.dl_settings for select to authenticated
  using (business_id = public.my_employee_business_id());

-- ---------------------------------------------------------------------
-- Vans
-- ---------------------------------------------------------------------
create table if not exists public.dl_vans (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  rego text not null default '' check (length(rego) <= 12),
  make_model text not null default '',
  rego_expiry date,
  service_due_on date,
  service_due_km int check (service_due_km is null or service_due_km >= 0),
  odometer_km int check (odometer_km is null or odometer_km >= 0),
  etag_number text not null default '',
  -- How many litres the tank holds (fuel alerts).
  tank_litres numeric(6, 1) check (tank_litres is null or tank_litres > 0),
  active boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_vans_business on public.dl_vans (business_id);
alter table public.dl_vans enable row level security;
revoke all on public.dl_vans from anon;
grant select, insert, update, delete on public.dl_vans to authenticated;
drop policy if exists "owner manages vans" on public.dl_vans;
create policy "owner manages vans" on public.dl_vans for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "drivers read vans" on public.dl_vans;
create policy "drivers read vans" on public.dl_vans for select to authenticated
  using (business_id = public.my_employee_business_id());

-- ---------------------------------------------------------------------
-- Drivers
-- ---------------------------------------------------------------------
create table if not exists public.dl_drivers (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  licence_number text not null default '' check (length(licence_number) <= 30),
  licence_class text not null default '' check (length(licence_class) <= 10),
  licence_expiry date,
  etag_provider text not null default '' check (length(etag_provider) <= 40),
  etag_number text not null default '' check (length(etag_number) <= 40),
  van_id uuid references public.dl_vans (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_drivers_business on public.dl_drivers (business_id);
alter table public.dl_drivers enable row level security;
revoke all on public.dl_drivers from anon;
grant select, insert, update on public.dl_drivers to authenticated;
drop policy if exists "owner manages drivers" on public.dl_drivers;
create policy "owner manages drivers" on public.dl_drivers for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own details" on public.dl_drivers;
create policy "driver reads own details" on public.dl_drivers for select to authenticated
  using (employee_id = public.my_employee_id());
drop policy if exists "driver adds own details" on public.dl_drivers;
create policy "driver adds own details" on public.dl_drivers for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id() and van_id is null);
drop policy if exists "driver updates own details" on public.dl_drivers;
create policy "driver updates own details" on public.dl_drivers for update to authenticated
  using (employee_id = public.my_employee_id()) with check (employee_id = public.my_employee_id());

-- Drivers can't give themselves a van or move business.
create or replace function private.dl_guard_driver()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.employee_id := old.employee_id;
    new.business_id := old.business_id;
    if not public.is_business_owner(old.business_id) then new.van_id := old.van_id; end if;
  else
    new.business_id := (select business_id from public.employees where id = new.employee_id);
  end if;
  if new.van_id is not null and not exists (select 1 from public.dl_vans v where v.id = new.van_id and v.business_id = new.business_id) then
    raise exception 'That van isn''t part of this business.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists dl_drivers_guard on public.dl_drivers;
create trigger dl_drivers_guard before insert or update on public.dl_drivers
  for each row execute function private.dl_guard_driver();

-- ---------------------------------------------------------------------
-- Pay agreements
-- ---------------------------------------------------------------------
create table if not exists public.dl_pay_agreements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  kind text not null check (kind in ('employee', 'subcontractor')),
  -- Employees.
  hourly_rate numeric(8, 2) check (hourly_rate is null or (hourly_rate >= 0 and hourly_rate <= 500)),
  -- Subcontractors: rate per delivered parcel, and their cut of it.
  rate_per_drop numeric(8, 2) check (rate_per_drop is null or (rate_per_drop >= 0 and rate_per_drop <= 100)),
  cut_percent numeric(5, 2) check (cut_percent is null or (cut_percent >= 0 and cut_percent <= 100)),
  fuel_paid_by text not null default 'business' check (fuel_paid_by in ('business', 'driver')),
  tolls_paid_by text not null default 'business' check (tolls_paid_by in ('business', 'driver')),
  fines_paid_by text not null default 'driver' check (fines_paid_by in ('business', 'driver')),
  notes text not null default '' check (length(notes) <= 1000),
  -- sent: waiting for the driver. accepted: in force. declined: the driver said no.
  -- replaced: a newer agreement took over.
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined', 'replaced')),
  decline_reason text not null default '',
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind <> 'employee' or hourly_rate is not null),
  check (kind <> 'subcontractor' or (rate_per_drop is not null and cut_percent is not null))
);
create index if not exists dl_pay_agreements_employee on public.dl_pay_agreements (employee_id, created_at desc);
alter table public.dl_pay_agreements enable row level security;
revoke all on public.dl_pay_agreements from anon;
grant select, insert on public.dl_pay_agreements to authenticated;
drop policy if exists "owner reads agreements" on public.dl_pay_agreements;
create policy "owner reads agreements" on public.dl_pay_agreements for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owner sends agreements" on public.dl_pay_agreements;
create policy "owner sends agreements" on public.dl_pay_agreements for insert to authenticated
  with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own agreements" on public.dl_pay_agreements;
create policy "driver reads own agreements" on public.dl_pay_agreements for select to authenticated
  using (employee_id = public.my_employee_id());

-- A new agreement: stamped with the right business and kind; an older one still
-- waiting is replaced. The driver gets a notification.
create or replace function private.dl_prepare_agreement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
begin
  select * into emp from public.employees where id = new.employee_id;
  if emp.id is null or emp.business_id <> new.business_id then raise exception 'That driver isn''t part of this business.'; end if;
  new.kind := private.dl_kind(new.employee_id);
  new.status := 'sent';
  new.responded_at := null;
  new.decline_reason := '';
  if new.kind = 'employee' and new.hourly_rate is null then raise exception 'Enter the hourly rate.'; end if;
  if new.kind = 'subcontractor' and (new.rate_per_drop is null or new.cut_percent is null) then raise exception 'Enter the rate per drop and the cut.'; end if;
  update public.dl_pay_agreements set status = 'replaced' where employee_id = new.employee_id and status = 'sent';
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (new.business_id, emp.user_id, 'employee', 'dl_agreement', 'New pay agreement',
          'Your pay agreement is ready. Open the app to read and accept it.');
  return new;
end;
$$;
drop trigger if exists dl_pay_agreements_prepare on public.dl_pay_agreements;
create trigger dl_pay_agreements_prepare before insert on public.dl_pay_agreements
  for each row execute function private.dl_prepare_agreement();

-- The shared employee guard: unchanged, plus one extra case, an accepted pay
-- agreement (dl_respond_agreement) may set the employee's hourly pay rate.
create or replace function public.guard_employee_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('nexgain.account_deletion', true) = 'on' then
    new.updated_at := now();
    return new;
  end if;
  new.user_id := old.user_id;
  new.business_id := old.business_id;
  if not public.is_business_owner(old.business_id) then
    if current_setting('nexgain.dl_pay_agreement', true) is distinct from old.id::text then
      new.pay_rate := old.pay_rate;
      new.pay_type := old.pay_type;
    end if;
    new.overtime_rate := old.overtime_rate;
    new.employment_type := old.employment_type;
    new.status := old.status;
    new.start_date := old.start_date;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- The driver accepts or declines their agreement.
create or replace function public.dl_respond_agreement(p_id uuid, p_accept boolean, p_reason text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.dl_pay_agreements;
  owner uuid;
  who text;
begin
  select * into a from public.dl_pay_agreements where id = p_id;
  if a.id is null or a.employee_id is distinct from public.my_employee_id() then raise exception 'That pay agreement isn''t yours.'; end if;
  if a.status <> 'sent' then raise exception 'This pay agreement has already been answered.'; end if;
  if p_accept then
    update public.dl_pay_agreements set status = 'replaced' where employee_id = a.employee_id and status = 'accepted';
    update public.dl_pay_agreements set status = 'accepted', responded_at = now() where id = p_id;
    if a.kind = 'employee' then
      perform set_config('nexgain.dl_pay_agreement', a.employee_id::text, true);
      update public.employees set pay_rate = a.hourly_rate, pay_type = 'hourly' where id = a.employee_id;
      perform set_config('nexgain.dl_pay_agreement', '', true);
    end if;
  else
    update public.dl_pay_agreements set status = 'declined', responded_at = now(), decline_reason = left(coalesce(p_reason, ''), 500) where id = p_id;
  end if;
  select b.owner_id into owner from public.businesses b where b.id = a.business_id;
  select full_name into who from public.employees where id = a.employee_id;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (a.business_id, owner, 'owner', 'dl_agreement',
          coalesce(who, 'A driver') || case when p_accept then ' accepted their pay agreement' else ' declined their pay agreement' end,
          case when p_accept then 'It''s now in force.' else coalesce(nullif(btrim(p_reason), ''), 'No reason given.') || ' Open Drivers to send a new one.' end);
end;
$$;
revoke all on function public.dl_respond_agreement(uuid, boolean, text) from public, anon;
grant execute on function public.dl_respond_agreement(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------
-- Shifts (clock in / out) and GPS
-- ---------------------------------------------------------------------
create table if not exists public.dl_shifts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  van_id uuid references public.dl_vans (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  start_lat double precision,
  start_lng double precision,
  end_lat double precision,
  end_lng double precision,
  -- [{"start": "...", "end": "..." | null}], oldest first.
  breaks jsonb not null default '[]' check (jsonb_typeof(breaks) = 'array'),
  -- open: still clocked in. pending: waiting for the owner. approved: checked.
  status text not null default 'open' check (status in ('open', 'pending', 'approved')),
  owner_edited boolean not null default false,
  edit_note text not null default '' check (length(edit_note) <= 300),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);
create index if not exists dl_shifts_business on public.dl_shifts (business_id, started_at desc);
create index if not exists dl_shifts_employee on public.dl_shifts (employee_id, started_at desc);
-- Only one open shift per driver.
create unique index if not exists dl_shifts_one_open on public.dl_shifts (employee_id) where ended_at is null;
alter table public.dl_shifts enable row level security;
revoke all on public.dl_shifts from anon;
grant select, insert, update, delete on public.dl_shifts to authenticated;
drop policy if exists "owner manages shifts" on public.dl_shifts;
create policy "owner manages shifts" on public.dl_shifts for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own shifts" on public.dl_shifts;
create policy "driver reads own shifts" on public.dl_shifts for select to authenticated
  using (employee_id = public.my_employee_id());
drop policy if exists "driver clocks in" on public.dl_shifts;
create policy "driver clocks in" on public.dl_shifts for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id());
drop policy if exists "driver updates own open shift" on public.dl_shifts;
create policy "driver updates own open shift" on public.dl_shifts for update to authenticated
  using (employee_id = public.my_employee_id() and status = 'open') with check (employee_id = public.my_employee_id());

-- Links an employee's payroll hours to the shift they came from.
alter table public.clock_sessions add column if not exists dl_shift_id uuid references public.dl_shifts (id) on delete cascade;
create index if not exists clock_sessions_dl_shift on public.clock_sessions (dl_shift_id);

-- Drivers can only clock in / out, take breaks and set their van; the owner can
-- edit times and approve. Clocking out sends it to the owner (pending).
create or replace function private.dl_guard_shift()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  is_owner boolean := public.is_business_owner(coalesce(old.business_id, new.business_id));
begin
  if tg_op = 'INSERT' then
    new.business_id := (select business_id from public.employees where id = new.employee_id);
    if not is_owner then
      new.status := 'open';
      new.started_at := least(coalesce(new.started_at, now()), now());
      new.ended_at := null;
      new.owner_edited := false;
      new.approved_at := null;
    end if;
  else
    new.employee_id := old.employee_id;
    new.business_id := old.business_id;
    if not is_owner then
      new.started_at := old.started_at;
      new.owner_edited := old.owner_edited;
      new.edit_note := old.edit_note;
      new.approved_at := old.approved_at;
      new.status := case when new.ended_at is not null then 'pending' else 'open' end;
    else
      if new.status = 'approved' and old.status <> 'approved' then new.approved_at := now(); end if;
      if new.status <> 'approved' then new.approved_at := null; end if;
      if new.ended_at is not null and new.status = 'open' then new.status := 'pending'; end if;
      if new.ended_at is null and new.status <> 'open' then new.status := 'open'; end if;
      if (new.started_at, new.ended_at, new.breaks) is distinct from (old.started_at, old.ended_at, old.breaks) then new.owner_edited := true; end if;
    end if;
  end if;
  if new.van_id is not null and not exists (select 1 from public.dl_vans v where v.id = new.van_id and v.business_id = new.business_id) then
    raise exception 'That van isn''t part of this business.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists dl_shifts_guard on public.dl_shifts;
create trigger dl_shifts_guard before insert or update on public.dl_shifts
  for each row execute function private.dl_guard_shift();

-- Employee shifts -> clock_sessions (what Payroll pays): one session per stretch
-- of work between breaks. Subcontractors' shifts are records only.
create or replace function private.dl_sync_clock()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  t timestamptz;
  b jsonb;
  b_start timestamptz;
  b_end timestamptz;
begin
  delete from public.clock_sessions where dl_shift_id = new.id;
  if private.dl_kind(new.employee_id) <> 'employee' then return new; end if;
  t := new.started_at;
  for b in select value from jsonb_array_elements(new.breaks) order by (value ->> 'start')::timestamptz loop
    b_start := (b ->> 'start')::timestamptz;
    b_end := nullif(b ->> 'end', '')::timestamptz;
    if b_start is null or b_start < t then continue; end if;
    if new.ended_at is not null and b_start >= new.ended_at then exit; end if;
    insert into public.clock_sessions (business_id, employee_id, started_at, ended_at, dl_shift_id)
    values (new.business_id, new.employee_id, t, b_start, new.id);
    if b_end is null then return new; end if; -- on a break right now
    t := b_end;
  end loop;
  insert into public.clock_sessions (business_id, employee_id, started_at, ended_at, dl_shift_id)
  values (new.business_id, new.employee_id, t, case when new.ended_at is null then null else greatest(new.ended_at, t) end, new.id);
  return new;
end;
$$;
drop trigger if exists dl_shifts_clock on public.dl_shifts;
create trigger dl_shifts_clock after insert or update on public.dl_shifts
  for each row execute function private.dl_sync_clock();

create table if not exists public.dl_locations (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  shift_id uuid references public.dl_shifts (id) on delete cascade,
  at timestamptz not null default now(),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m real
);
create index if not exists dl_locations_recent on public.dl_locations (business_id, at desc);
create index if not exists dl_locations_employee on public.dl_locations (employee_id, at desc);
alter table public.dl_locations enable row level security;
revoke all on public.dl_locations from anon;
grant select, insert on public.dl_locations to authenticated;
drop policy if exists "owner reads locations" on public.dl_locations;
create policy "owner reads locations" on public.dl_locations for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "driver reads own locations" on public.dl_locations;
create policy "driver reads own locations" on public.dl_locations for select to authenticated
  using (employee_id = public.my_employee_id());
-- Only while clocked in to that shift.
drop policy if exists "driver adds own location" on public.dl_locations;
create policy "driver adds own location" on public.dl_locations for insert to authenticated
  with check (
    employee_id = public.my_employee_id() and business_id = public.my_employee_business_id()
    and exists (select 1 from public.dl_shifts s where s.id = shift_id and s.employee_id = public.my_employee_id() and s.ended_at is null)
  );

-- ---------------------------------------------------------------------
-- Pre-start van checks
-- ---------------------------------------------------------------------
create table if not exists public.dl_checks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  shift_id uuid references public.dl_shifts (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  -- [{"label": "Tyres & wheels", "ok": true, "note": ""}]
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  all_ok boolean not null default true,
  odometer_km int check (odometer_km is null or odometer_km >= 0),
  notes text not null default '' check (length(notes) <= 1000),
  photo_path text,
  created_at timestamptz not null default now()
);
create index if not exists dl_checks_business on public.dl_checks (business_id, created_at desc);
alter table public.dl_checks enable row level security;
revoke all on public.dl_checks from anon;
grant select, insert on public.dl_checks to authenticated;
drop policy if exists "owner reads checks" on public.dl_checks;
create policy "owner reads checks" on public.dl_checks for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "driver reads own checks" on public.dl_checks;
create policy "driver reads own checks" on public.dl_checks for select to authenticated using (employee_id = public.my_employee_id());
drop policy if exists "driver adds own check" on public.dl_checks;
create policy "driver adds own check" on public.dl_checks for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id());

-- A failed check tells the owner straight away, and the odometer updates the van.
create or replace function private.dl_after_check()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  who text;
  van text;
  failed text;
begin
  if new.van_id is not null and new.odometer_km is not null then
    update public.dl_vans set odometer_km = greatest(coalesce(odometer_km, 0), new.odometer_km), updated_at = now() where id = new.van_id;
  end if;
  if new.all_ok then return new; end if;
  select b.owner_id into owner from public.businesses b where b.id = new.business_id;
  select full_name into who from public.employees where id = new.employee_id;
  select name into van from public.dl_vans where id = new.van_id;
  select string_agg(i ->> 'label', ', ') into failed from jsonb_array_elements(new.items) i where (i ->> 'ok')::boolean is false;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (new.business_id, owner, 'owner', 'dl_check_failed',
          coalesce(van, 'A van') || ' failed its pre-start check',
          coalesce(who, 'A driver') || ' reported: ' || coalesce(failed, 'a problem') || '.');
  return new;
end;
$$;
drop trigger if exists dl_checks_after on public.dl_checks;
create trigger dl_checks_after after insert on public.dl_checks
  for each row execute function private.dl_after_check();

-- ---------------------------------------------------------------------
-- Clients, inbound deliveries, manifests, runs, parcels
-- ---------------------------------------------------------------------
create table if not exists public.dl_clients (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  contact_name text not null default '',
  phone text not null default '',
  email text not null default '',
  -- What the client pays per delivered parcel, and per failed attempt (ex GST).
  rate_per_drop numeric(8, 2) not null default 0 check (rate_per_drop >= 0 and rate_per_drop <= 1000),
  rate_per_failed numeric(8, 2) not null default 0 check (rate_per_failed >= 0 and rate_per_failed <= 1000),
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_clients_business on public.dl_clients (business_id);
alter table public.dl_clients enable row level security;
revoke all on public.dl_clients from anon;
grant select, insert, update, delete on public.dl_clients to authenticated;
drop policy if exists "owner manages clients" on public.dl_clients;
create policy "owner manages clients" on public.dl_clients for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

create table if not exists public.dl_inbound (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  client_id uuid references public.dl_clients (id) on delete set null,
  expected_on date not null,
  expected_time text not null default '' check (length(expected_time) <= 20),
  reference text not null default '' check (length(reference) <= 80),
  parcel_count int not null default 0 check (parcel_count >= 0 and parcel_count <= 100000),
  status text not null default 'expected' check (status in ('expected', 'arrived', 'cancelled')),
  arrived_at timestamptz,
  notes text not null default '' check (length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_inbound_business on public.dl_inbound (business_id, expected_on);
alter table public.dl_inbound enable row level security;
revoke all on public.dl_inbound from anon;
grant select, insert, update, delete on public.dl_inbound to authenticated;
drop policy if exists "owner manages inbound" on public.dl_inbound;
create policy "owner manages inbound" on public.dl_inbound for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

create table if not exists public.dl_manifests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  client_id uuid references public.dl_clients (id) on delete set null,
  manifest_date date not null,
  name text not null default '' check (length(name) <= 100),
  source text not null default 'manual' check (source in ('manual', 'csv')),
  created_at timestamptz not null default now()
);
create index if not exists dl_manifests_business on public.dl_manifests (business_id, manifest_date desc);
alter table public.dl_manifests enable row level security;
revoke all on public.dl_manifests from anon;
grant select, insert, update, delete on public.dl_manifests to authenticated;
drop policy if exists "owner manages manifests" on public.dl_manifests;
create policy "owner manages manifests" on public.dl_manifests for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

create table if not exists public.dl_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  run_date date not null,
  employee_id uuid references public.employees (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  name text not null default '' check (length(name) <= 60),
  status text not null default 'planned' check (status in ('planned', 'loading', 'out', 'done')),
  started_at timestamptz,
  finished_at timestamptz,
  -- End of day.
  eod_at timestamptz,
  eod_returned int check (eod_returned is null or eod_returned >= 0),
  eod_notes text not null default '' check (length(eod_notes) <= 1000),
  km_start int,
  km_end int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_runs_business on public.dl_runs (business_id, run_date desc);
create index if not exists dl_runs_employee on public.dl_runs (employee_id, run_date desc);
alter table public.dl_runs enable row level security;
revoke all on public.dl_runs from anon;
grant select, insert, update, delete on public.dl_runs to authenticated;
drop policy if exists "owner manages runs" on public.dl_runs;
create policy "owner manages runs" on public.dl_runs for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own runs" on public.dl_runs;
create policy "driver reads own runs" on public.dl_runs for select to authenticated using (employee_id = public.my_employee_id());
drop policy if exists "driver updates own runs" on public.dl_runs;
create policy "driver updates own runs" on public.dl_runs for update to authenticated
  using (employee_id = public.my_employee_id()) with check (employee_id = public.my_employee_id());

create table if not exists public.dl_parcels (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  manifest_id uuid references public.dl_manifests (id) on delete set null,
  client_id uuid references public.dl_clients (id) on delete set null,
  run_id uuid references public.dl_runs (id) on delete set null,
  employee_id uuid references public.employees (id) on delete set null,
  barcode text not null check (length(btrim(barcode)) between 1 and 80),
  -- Copied from the client, so drivers see who it's from without seeing the client's rates.
  sender_name text not null default '',
  recipient_name text not null default '',
  recipient_phone text not null default '',
  address text not null default '',
  suburb text not null default '',
  postcode text not null default '',
  lat double precision,
  lng double precision,
  notes text not null default '' check (length(notes) <= 500),
  due_on date not null,
  status text not null default 'expected' check (status in ('expected', 'arrived', 'loaded', 'out', 'delivered', 'failed', 'returned')),
  stop_order int,
  loaded_at timestamptz,
  delivered_at timestamptz,
  proof_photo_path text,
  proof_name text not null default '',
  failed_at timestamptz,
  failed_reason text not null default '' check (length(failed_reason) <= 300),
  failed_photo_path text,
  returned_at timestamptz,
  sms_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists dl_parcels_barcode_day on public.dl_parcels (business_id, barcode, due_on);
create index if not exists dl_parcels_business on public.dl_parcels (business_id, due_on);
create index if not exists dl_parcels_employee on public.dl_parcels (employee_id, due_on);
create index if not exists dl_parcels_run on public.dl_parcels (run_id, stop_order);
alter table public.dl_parcels enable row level security;
revoke all on public.dl_parcels from anon;
grant select, insert, update, delete on public.dl_parcels to authenticated;
drop policy if exists "owner manages parcels" on public.dl_parcels;
create policy "owner manages parcels" on public.dl_parcels for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own parcels" on public.dl_parcels;
create policy "driver reads own parcels" on public.dl_parcels for select to authenticated using (employee_id = public.my_employee_id());
drop policy if exists "driver updates own parcels" on public.dl_parcels;
create policy "driver updates own parcels" on public.dl_parcels for update to authenticated
  using (employee_id = public.my_employee_id()) with check (employee_id = public.my_employee_id());

-- Drivers can only move a parcel along (and add proof / reasons); the
-- addresses, client and barcode stay as the owner set them. Times are stamped.
create or replace function private.dl_guard_parcel()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.business_id := old.business_id;
    -- dl_scan() may load an unassigned parcel onto the scanning driver's run.
    if not public.is_business_owner(old.business_id) and current_setting('nexgain.dl_scan', true) is distinct from 'on' then
      new.employee_id := old.employee_id;
      new.manifest_id := old.manifest_id;
      new.client_id := old.client_id;
      new.run_id := old.run_id;
      new.barcode := old.barcode;
      new.sender_name := old.sender_name;
      new.recipient_name := old.recipient_name;
      new.recipient_phone := old.recipient_phone;
      new.address := old.address;
      new.suburb := old.suburb;
      new.postcode := old.postcode;
      new.due_on := old.due_on;
      new.notes := old.notes;
      if new.status not in ('loaded', 'out', 'delivered', 'failed', 'returned') then new.status := old.status; end if;
    end if;
  end if;
  if new.status = 'loaded' and new.loaded_at is null then new.loaded_at := now(); end if;
  if new.status = 'delivered' and (tg_op = 'INSERT' or old.status <> 'delivered') then new.delivered_at := now(); new.failed_at := null; end if;
  if new.status = 'failed' and (tg_op = 'INSERT' or old.status <> 'failed') then new.failed_at := now(); new.delivered_at := null; end if;
  if new.status = 'returned' and new.returned_at is null then new.returned_at := now(); end if;
  if new.status <> 'delivered' then new.delivered_at := null; end if;
  if new.employee_id is not null and not exists (select 1 from public.employees e where e.id = new.employee_id and e.business_id = new.business_id) then
    raise exception 'That driver isn''t part of this business.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists dl_parcels_guard on public.dl_parcels;
create trigger dl_parcels_guard before insert or update on public.dl_parcels
  for each row execute function private.dl_guard_parcel();

-- A failed delivery tells the owner.
create or replace function private.dl_notify_failed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  who text;
begin
  if new.status <> 'failed' or old.status = 'failed' then return new; end if;
  select b.owner_id into owner from public.businesses b where b.id = new.business_id;
  select full_name into who from public.employees where id = new.employee_id;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (new.business_id, owner, 'owner', 'dl_parcel_failed', 'Parcel couldn''t be delivered',
          coalesce(who, 'A driver') || ': ' || new.barcode || coalesce(nullif(' to ' || new.address, ' to '), '')
          || coalesce(nullif(' (' || new.failed_reason || ')', ' ()'), '') || '.');
  return new;
end;
$$;
drop trigger if exists dl_parcels_failed on public.dl_parcels;
create trigger dl_parcels_failed after update on public.dl_parcels
  for each row execute function private.dl_notify_failed();

-- Scanning a barcode (driver app). Finds today's parcel and loads it onto the
-- driver's run; tells them when it belongs to someone else or isn't on a manifest.
--   p_mode: 'load' (loading the van), 'stop' (at a stop: marks it Out), 'return' (end of day).
-- Returns {result: 'ok' | 'other_driver' | 'unknown' | 'already' | 'wrong_status', parcel: {...}, message}
create or replace function public.dl_scan(p_barcode text, p_mode text default 'load', p_add_unknown boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_employee_id();
  biz uuid := public.my_employee_business_id();
  code text := upper(btrim(coalesce(p_barcode, '')));
  today date;
  p public.dl_parcels;
  run uuid;
  other text;
begin
  if me is null then raise exception 'Only drivers can scan parcels.'; end if;
  if code = '' then raise exception 'Scan or type a barcode.'; end if;
  today := (now() at time zone coalesce((select timezone from public.businesses where id = biz), 'Australia/Brisbane'))::date;
  select * into p from public.dl_parcels where business_id = biz and upper(barcode) = code and due_on <= today
    order by due_on desc limit 1;
  select id into run from public.dl_runs where business_id = biz and employee_id = me and run_date = today order by created_at limit 1;

  if p.id is null then
    if p_mode <> 'load' or not p_add_unknown then
      return jsonb_build_object('result', 'unknown', 'message', 'This parcel isn''t on today''s manifest.');
    end if;
    if run is null then
      insert into public.dl_runs (business_id, run_date, employee_id, van_id, status)
      values (biz, today, me, (select van_id from public.dl_drivers where employee_id = me), 'loading') returning id into run;
    end if;
    insert into public.dl_parcels (business_id, barcode, due_on, status, employee_id, run_id, notes)
    values (biz, code, today, 'loaded', me, run, 'Added by scan (not on a manifest)') returning * into p;
    return jsonb_build_object('result', 'ok', 'parcel', to_jsonb(p), 'message', 'Added and loaded. The office has been told it wasn''t on a manifest.');
  end if;

  if p.employee_id is not null and p.employee_id <> me then
    select full_name into other from public.employees where id = p.employee_id;
    return jsonb_build_object('result', 'other_driver', 'message', 'This parcel is on ' || coalesce(other, 'another driver') || '''s run. Give it back to the depot.');
  end if;

  if p_mode = 'load' then
    if p.status in ('loaded', 'out') and p.employee_id = me then
      return jsonb_build_object('result', 'already', 'parcel', to_jsonb(p), 'message', 'Already scanned.');
    end if;
    if p.status in ('delivered', 'returned') then
      return jsonb_build_object('result', 'wrong_status', 'parcel', to_jsonb(p), 'message', 'This parcel was already ' || p.status || '.');
    end if;
    if run is null then
      insert into public.dl_runs (business_id, run_date, employee_id, van_id, status)
      values (biz, today, me, (select van_id from public.dl_drivers where employee_id = me), 'loading') returning id into run;
    end if;
    perform set_config('nexgain.dl_scan', 'on', true);
    update public.dl_parcels set status = 'loaded', employee_id = me, run_id = coalesce(p.run_id, run), loaded_at = coalesce(loaded_at, now())
      where id = p.id returning * into p;
    perform set_config('nexgain.dl_scan', '', true);
    return jsonb_build_object('result', 'ok', 'parcel', to_jsonb(p),
      'message', case when p.due_on < today then 'Loaded. Note: this one was due ' || to_char(p.due_on, 'DD Mon') || '.' else 'Loaded.' end);
  elsif p_mode = 'stop' then
    if p.employee_id is null then
      return jsonb_build_object('result', 'unknown', 'message', 'This parcel isn''t on your run.');
    end if;
    return jsonb_build_object('result', 'ok', 'parcel', to_jsonb(p), 'message', 'Found: ' || coalesce(nullif(p.recipient_name, ''), p.barcode) || '.');
  else -- return
    if p.status not in ('failed', 'loaded', 'out') then
      return jsonb_build_object('result', 'wrong_status', 'parcel', to_jsonb(p), 'message', 'This parcel was ' || p.status || ', not a return.');
    end if;
    update public.dl_parcels set status = 'returned' where id = p.id returning * into p;
    return jsonb_build_object('result', 'ok', 'parcel', to_jsonb(p), 'message', 'Returned to the depot.');
  end if;
end;
$$;
revoke all on function public.dl_scan(text, text, boolean) from public, anon;
grant execute on function public.dl_scan(text, text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Fuel
-- ---------------------------------------------------------------------
create table if not exists public.dl_fuel_cards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  provider text not null default '' check (length(provider) <= 40),
  last4 text not null default '' check (last4 ~ '^[0-9]{0,4}$'),
  -- Encrypted with private.enc(); the app can't read this column at all.
  card_number_enc bytea,
  expiry text not null default '' check (length(expiry) <= 7),
  daily_limit numeric(10, 2) check (daily_limit is null or daily_limit >= 0),
  weekly_limit numeric(10, 2) check (weekly_limit is null or weekly_limit >= 0),
  -- Added by the driver at sign-up (their own card) or by the owner.
  added_by text not null default 'owner' check (added_by in ('owner', 'driver')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_fuel_cards_business on public.dl_fuel_cards (business_id);
alter table public.dl_fuel_cards enable row level security;
revoke all on public.dl_fuel_cards from anon, authenticated;
grant select (id, business_id, employee_id, van_id, provider, last4, expiry, daily_limit, weekly_limit, added_by, active, created_at, updated_at)
  on public.dl_fuel_cards to authenticated;
grant update (employee_id, van_id, provider, expiry, daily_limit, weekly_limit, active) on public.dl_fuel_cards to authenticated;
grant delete on public.dl_fuel_cards to authenticated;
drop policy if exists "owner reads fuel cards" on public.dl_fuel_cards;
create policy "owner reads fuel cards" on public.dl_fuel_cards for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owner updates fuel cards" on public.dl_fuel_cards;
create policy "owner updates fuel cards" on public.dl_fuel_cards for update to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owner deletes fuel cards" on public.dl_fuel_cards;
create policy "owner deletes fuel cards" on public.dl_fuel_cards for delete to authenticated using (public.is_business_owner(business_id));
drop policy if exists "driver reads own fuel cards" on public.dl_fuel_cards;
create policy "driver reads own fuel cards" on public.dl_fuel_cards for select to authenticated using (employee_id = public.my_employee_id());

-- Adds a fuel card (owner, for anyone; a driver, for themselves). The number is
-- encrypted straight away; only the last 4 digits can ever be read back.
create or replace function public.dl_add_fuel_card(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_employee_id();
  biz uuid;
  emp uuid := nullif(p ->> 'employee_id', '')::uuid;
  digits text := regexp_replace(coalesce(p ->> 'number', ''), '\D', '', 'g');
  new_id uuid;
begin
  if me is not null then
    biz := public.my_employee_business_id();
    emp := me;
  else
    biz := (select id from public.businesses where owner_id = auth.uid() limit 1);
    if biz is null then raise exception 'Please sign in first.'; end if;
    if emp is not null and not exists (select 1 from public.employees where id = emp and business_id = biz) then
      raise exception 'That driver isn''t part of this business.';
    end if;
  end if;
  if length(digits) < 8 or length(digits) > 19 then raise exception 'Enter the whole card number (8 to 19 digits).'; end if;
  insert into public.dl_fuel_cards (business_id, employee_id, van_id, provider, last4, card_number_enc, expiry, daily_limit, weekly_limit, added_by)
  values (
    biz, emp,
    case when me is null then nullif(p ->> 'van_id', '')::uuid end,
    left(coalesce(p ->> 'provider', ''), 40), right(digits, 4), private.enc(digits), left(coalesce(p ->> 'expiry', ''), 7),
    case when me is null then nullif(p ->> 'daily_limit', '')::numeric end,
    case when me is null then nullif(p ->> 'weekly_limit', '')::numeric end,
    case when me is null then 'owner' else 'driver' end
  ) returning id into new_id;
  return new_id;
end;
$$;
revoke all on function public.dl_add_fuel_card(jsonb) from public, anon;
grant execute on function public.dl_add_fuel_card(jsonb) to authenticated;

create table if not exists public.dl_fuel_fills (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  card_id uuid references public.dl_fuel_cards (id) on delete set null,
  employee_id uuid references public.employees (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  filled_at timestamptz not null default now(),
  litres numeric(8, 2) check (litres is null or (litres > 0 and litres <= 2000)),
  amount numeric(10, 2) not null check (amount > 0 and amount <= 100000),
  station text not null default '' check (length(station) <= 120),
  fuel_type text not null default '' check (length(fuel_type) <= 30),
  odometer_km int check (odometer_km is null or odometer_km >= 0),
  receipt_path text,
  source text not null default 'manual' check (source in ('receipt', 'csv', 'manual')),
  -- Paid with a fuel card, or by the driver (to pay back).
  paid_with text not null default 'card' check (paid_with in ('card', 'driver')),
  -- e.g. "csv:<provider ref>", stops the same CSV line coming in twice.
  external_ref text,
  created_at timestamptz not null default now()
);
create unique index if not exists dl_fuel_fills_ref on public.dl_fuel_fills (business_id, external_ref) where external_ref is not null;
create index if not exists dl_fuel_fills_business on public.dl_fuel_fills (business_id, filled_at desc);
alter table public.dl_fuel_fills enable row level security;
revoke all on public.dl_fuel_fills from anon;
grant select, insert, update, delete on public.dl_fuel_fills to authenticated;
drop policy if exists "owner manages fuel fills" on public.dl_fuel_fills;
create policy "owner manages fuel fills" on public.dl_fuel_fills for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own fuel fills" on public.dl_fuel_fills;
create policy "driver reads own fuel fills" on public.dl_fuel_fills for select to authenticated using (employee_id = public.my_employee_id());
drop policy if exists "driver adds own fuel fill" on public.dl_fuel_fills;
create policy "driver adds own fuel fill" on public.dl_fuel_fills for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id() and source <> 'csv');

-- ---------------------------------------------------------------------
-- Tolls and fines
-- ---------------------------------------------------------------------
create table if not exists public.dl_tolls (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  -- charge_driver: on the business's e-tag, the driver pays it back (an invoice TO the driver).
  -- reimburse_driver: the driver paid it on their own tag, the business pays them (an invoice FROM the driver).
  direction text not null default 'charge_driver' check (direction in ('charge_driver', 'reimburse_driver')),
  trip_at timestamptz not null,
  road text not null default '' check (length(road) <= 120),
  amount numeric(8, 2) not null check (amount > 0 and amount <= 10000),
  tag_or_plate text not null default '' check (length(tag_or_plate) <= 40),
  reference text not null default '' check (length(reference) <= 80),
  source text not null default 'manual' check (source in ('linkt', 'manual', 'driver')),
  -- deduct: off their pay / invoice. reimburse: added to their pay / invoice.
  -- business: the business covers it. direct: the driver pays the business directly.
  settlement text not null default 'deduct' check (settlement in ('deduct', 'reimburse', 'business', 'direct')),
  status text not null default 'open' check (status in ('open', 'settled')),
  settled_at timestamptz,
  -- The subcontractor invoice it was settled on.
  invoice_id uuid references public.contractor_invoices (id) on delete set null,
  receipt_path text,
  created_at timestamptz not null default now()
);
create unique index if not exists dl_tolls_ref on public.dl_tolls (business_id, reference) where reference <> '';
create index if not exists dl_tolls_business on public.dl_tolls (business_id, trip_at desc);
alter table public.dl_tolls enable row level security;
revoke all on public.dl_tolls from anon;
grant select, insert, update, delete on public.dl_tolls to authenticated;
drop policy if exists "owner manages tolls" on public.dl_tolls;
create policy "owner manages tolls" on public.dl_tolls for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own tolls" on public.dl_tolls;
create policy "driver reads own tolls" on public.dl_tolls for select to authenticated using (employee_id = public.my_employee_id());
-- A driver claims a toll they paid themselves.
drop policy if exists "driver claims a toll" on public.dl_tolls;
create policy "driver claims a toll" on public.dl_tolls for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id()
              and direction = 'reimburse_driver' and source = 'driver' and status = 'open');

create table if not exists public.dl_fines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  kind text not null default 'speeding' check (kind in ('speeding', 'parking', 'red_light', 'toll', 'mobile_phone', 'other')),
  offence_at timestamptz not null,
  location text not null default '' check (length(location) <= 160),
  amount numeric(10, 2) not null check (amount >= 0 and amount <= 100000),
  reference text not null default '' check (length(reference) <= 80),
  due_on date,
  -- new -> nominated (driver named to the authority) -> paid / deducted; or disputed.
  status text not null default 'new' check (status in ('new', 'nominated', 'paid', 'deducted', 'disputed')),
  paid_by text not null default 'driver' check (paid_by in ('driver', 'business')),
  invoice_id uuid references public.contractor_invoices (id) on delete set null,
  notes text not null default '' check (length(notes) <= 1000),
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_fines_business on public.dl_fines (business_id, offence_at desc);
alter table public.dl_fines enable row level security;
revoke all on public.dl_fines from anon;
grant select, insert, update, delete on public.dl_fines to authenticated;
drop policy if exists "owner manages fines" on public.dl_fines;
create policy "owner manages fines" on public.dl_fines for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own fines" on public.dl_fines;
create policy "driver reads own fines" on public.dl_fines for select to authenticated using (employee_id = public.my_employee_id());

-- Who was driving this van at that time? (Tolls and fines are matched to the driver.)
create or replace function public.dl_driver_at(p_van uuid, p_at timestamptz)
returns uuid language sql stable security definer set search_path = '' as $$
  select s.employee_id from public.dl_shifts s
  where s.van_id = p_van and public.is_business_owner(s.business_id)
    and s.started_at <= p_at and coalesce(s.ended_at, now()) >= p_at
  order by s.started_at desc limit 1;
$$;
revoke all on function public.dl_driver_at(uuid, timestamptz) from public, anon;
grant execute on function public.dl_driver_at(uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- Incidents
-- ---------------------------------------------------------------------
create table if not exists public.dl_incidents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete set null,
  van_id uuid references public.dl_vans (id) on delete set null,
  parcel_id uuid references public.dl_parcels (id) on delete set null,
  kind text not null default 'damage' check (kind in ('damage', 'accident', 'injury', 'theft', 'customer', 'other')),
  happened_at timestamptz not null default now(),
  description text not null check (length(btrim(description)) between 1 and 2000),
  photo_paths text[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'closed')),
  resolution text not null default '' check (length(resolution) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dl_incidents_business on public.dl_incidents (business_id, happened_at desc);
alter table public.dl_incidents enable row level security;
revoke all on public.dl_incidents from anon;
grant select, insert, update, delete on public.dl_incidents to authenticated;
drop policy if exists "owner manages incidents" on public.dl_incidents;
create policy "owner manages incidents" on public.dl_incidents for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "driver reads own incidents" on public.dl_incidents;
create policy "driver reads own incidents" on public.dl_incidents for select to authenticated using (employee_id = public.my_employee_id());
drop policy if exists "driver reports incident" on public.dl_incidents;
create policy "driver reports incident" on public.dl_incidents for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id() and status = 'open');

create or replace function private.dl_notify_incident()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  who text;
begin
  if public.is_business_owner(new.business_id) then return new; end if;
  select b.owner_id into owner from public.businesses b where b.id = new.business_id;
  select full_name into who from public.employees where id = new.employee_id;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (new.business_id, owner, 'owner', 'dl_incident', coalesce(who, 'A driver') || ' reported an incident',
          initcap(replace(new.kind, '_', ' ')) || ': ' || left(new.description, 140));
  return new;
end;
$$;
drop trigger if exists dl_incidents_notify on public.dl_incidents;
create trigger dl_incidents_notify after insert on public.dl_incidents
  for each row execute function private.dl_notify_incident();

-- ---------------------------------------------------------------------
-- Subcontractor weekly invoices: drops x rate x cut, minus tolls and fines
-- the driver pays (and plus tolls to pay back). Made as a DRAFT on the
-- subcontractor's shared Invoices page; they check it and send it.
-- ---------------------------------------------------------------------
create or replace function private.dl_make_invoice(p_employee uuid, p_week_start date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
  a public.dl_pay_agreements;
  tz text;
  wk_from timestamptz;
  wk_to timestamptz;
  drops int;
  inv uuid;
  pos int := 0;
  r record;
begin
  select * into emp from public.employees where id = p_employee;
  if emp.id is null or emp.employment_type <> 'Contractor' then return null; end if;
  select * into a from public.dl_pay_agreements where employee_id = p_employee and status = 'accepted' order by created_at desc limit 1;
  if a.id is null then return null; end if;
  -- Once per week: skip if that week's invoice already exists.
  if exists (select 1 from public.contractor_invoices where employee_id = p_employee and notes like 'NexGain delivery week ' || to_char(p_week_start, 'YYYY-MM-DD') || '%') then
    return null;
  end if;
  tz := coalesce((select timezone from public.businesses where id = emp.business_id), 'Australia/Brisbane');
  wk_from := p_week_start::timestamp at time zone tz;
  wk_to := (p_week_start + 7)::timestamp at time zone tz;
  select count(*) into drops from public.dl_parcels where employee_id = p_employee and status = 'delivered' and delivered_at >= wk_from and delivered_at < wk_to;

  insert into public.contractor_invoices (employee_id, invoice_date, due_date, notes)
  values (p_employee, p_week_start + 7, p_week_start + 14,
          'NexGain delivery week ' || to_char(p_week_start, 'YYYY-MM-DD') || ' (' || to_char(p_week_start, 'DD Mon') || ' – ' || to_char(p_week_start + 6, 'DD Mon') || '). Made automatically from your drops; check it and send.')
  returning id into inv;

  insert into public.contractor_invoice_items (invoice_id, position, description, quantity, rate, amount)
  values (inv, pos, 'Deliveries: ' || drops || ' drops × $' || to_char(a.rate_per_drop, 'FM999990.00') || ' × ' || to_char(a.cut_percent, 'FM990.##') || '%',
          drops, round(a.rate_per_drop * a.cut_percent / 100, 2), round(drops * round(a.rate_per_drop * a.cut_percent / 100, 2), 2));

  for r in select id, trip_at, road, amount, direction from public.dl_tolls
           where employee_id = p_employee and status = 'open' and invoice_id is null and settlement in ('deduct', 'reimburse') and trip_at < wk_to
           order by trip_at loop
    pos := pos + 1;
    insert into public.contractor_invoice_items (invoice_id, position, description, quantity, rate, amount)
    values (inv, pos, case when r.direction = 'charge_driver' then 'Toll (less): ' else 'Toll paid back: ' end || coalesce(nullif(r.road, ''), 'toll') || ' ' || to_char(r.trip_at at time zone tz, 'DD Mon'),
            1, case when r.direction = 'charge_driver' then -r.amount else r.amount end, case when r.direction = 'charge_driver' then -r.amount else r.amount end);
    update public.dl_tolls set invoice_id = inv where id = r.id;
  end loop;

  for r in select id, kind, offence_at, amount from public.dl_fines
           where employee_id = p_employee and paid_by = 'driver' and status in ('new', 'nominated') and invoice_id is null and offence_at < wk_to
           order by offence_at loop
    pos := pos + 1;
    insert into public.contractor_invoice_items (invoice_id, position, description, quantity, rate, amount)
    values (inv, pos, 'Fine (less): ' || replace(r.kind, '_', ' ') || ' ' || to_char(r.offence_at at time zone tz, 'DD Mon'), 1, -r.amount, -r.amount);
    update public.dl_fines set invoice_id = inv where id = r.id;
  end loop;

  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (emp.business_id, emp.user_id, 'employee', 'dl_invoice_ready', 'Your weekly invoice is ready',
          drops || ' drops this week. Check it in Invoices, then send it.');
  return inv;
end;
$$;

-- The subcontractor (for themselves) or the owner (for any of theirs) makes a week's invoice now.
create or replace function public.dl_make_weekly_invoice(p_employee uuid, p_week_start date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select business_id from public.employees where id = p_employee);
  made uuid;
begin
  if p_employee is distinct from public.my_employee_id() and not public.is_business_owner(biz) then
    raise exception 'You can''t make an invoice for this driver.';
  end if;
  if extract(isodow from p_week_start) <> 1 then raise exception 'The week starts on a Monday.'; end if;
  made := private.dl_make_invoice(p_employee, p_week_start);
  if made is null then raise exception 'That week''s invoice already exists, or there''s no accepted pay agreement.'; end if;
  return made;
end;
$$;
revoke all on function public.dl_make_weekly_invoice(uuid, date) from public, anon;
grant execute on function public.dl_make_weekly_invoice(uuid, date) to authenticated;

-- Every Monday morning: last week's invoice for every subcontractor driver.
create or replace function private.dl_weekly_invoices()
returns void language plpgsql security definer set search_path = '' as $$
declare
  e record;
  tz text;
begin
  for e in select emp.id, emp.business_id from public.employees emp
           join public.businesses b on b.id = emp.business_id
           where b.system_type = 'delivery' and emp.employment_type = 'Contractor' loop
    tz := coalesce((select timezone from public.businesses where id = e.business_id), 'Australia/Brisbane');
    perform private.dl_make_invoice(e.id, (date_trunc('week', (now() at time zone tz)::date) - interval '7 days')::date);
  end loop;
end;
$$;

-- Every evening: owners hear about missed clock-outs; drivers' licences and
-- vans' rego / service coming up are flagged a fortnight ahead.
create or replace function private.dl_daily_checks()
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select s.id, s.business_id, b.owner_id, e.full_name from public.dl_shifts s
           join public.businesses b on b.id = s.business_id join public.employees e on e.id = s.employee_id
           left join public.dl_settings st on st.business_id = s.business_id
           where s.ended_at is null and s.started_at < now() - make_interval(hours => coalesce(st.max_shift_hours, 12)::int) loop
    if not exists (select 1 from public.notifications n where n.type = 'dl_missed_clock_out' and n.details ->> 'shift' = r.id::text) then
      insert into public.notifications (business_id, recipient_id, audience, type, title, summary, details)
      values (r.business_id, r.owner_id, 'owner', 'dl_missed_clock_out', r.full_name || ' didn''t clock out',
              'Open Timesheets to fix the finish time before payroll.', jsonb_build_object('shift', r.id));
    end if;
  end loop;
  for r in select d.business_id, b.owner_id, e.full_name, d.licence_expiry from public.dl_drivers d
           join public.businesses b on b.id = d.business_id join public.employees e on e.id = d.employee_id
           where d.licence_expiry = current_date + 14 loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (r.business_id, r.owner_id, 'owner', 'dl_fleet', r.full_name || '''s licence expires in 2 weeks', 'Expires ' || to_char(r.licence_expiry, 'DD Mon YYYY') || '.');
  end loop;
  for r in select v.business_id, b.owner_id, v.name, v.rego_expiry, v.service_due_on from public.dl_vans v
           join public.businesses b on b.id = v.business_id
           where v.active and (v.rego_expiry = current_date + 14 or v.service_due_on = current_date + 7) loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (r.business_id, r.owner_id, 'owner', 'dl_fleet',
            r.name || case when r.rego_expiry = current_date + 14 then ': rego due in 2 weeks' else ': service due in a week' end,
            'Open Fleet to see the details.');
  end loop;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('dl-weekly-invoices', 'dl-daily-checks');
    -- Monday 2am (Brisbane = 16:00 UTC Sunday).
    perform cron.schedule('dl-weekly-invoices', '0 16 * * 0', 'select private.dl_weekly_invoices()');
    -- 8pm Brisbane (10:00 UTC).
    perform cron.schedule('dl-daily-checks', '0 10 * * *', 'select private.dl_daily_checks()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Photos: <business id>/<employee id or "owner">/<file>. Drivers can add and
-- read their own; the owner reads all of the business's.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('delivery', 'delivery', false) on conflict (id) do nothing;
create or replace function private.dl_photo_ok(p_business text, p_who text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.owns_business_folder(p_business)
      or (p_business = public.my_employee_business_id()::text and p_who = public.my_employee_id()::text);
$$;
revoke all on function private.dl_photo_ok(text, text) from public, anon;
grant execute on function private.dl_photo_ok(text, text) to authenticated;
drop policy if exists "delivery photos read" on storage.objects;
create policy "delivery photos read" on storage.objects for select to authenticated
  using (bucket_id = 'delivery' and private.dl_photo_ok((storage.foldername(name))[1], (storage.foldername(name))[2]));
drop policy if exists "delivery photos upload" on storage.objects;
create policy "delivery photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'delivery' and private.dl_photo_ok((storage.foldername(name))[1], (storage.foldername(name))[2]));
drop policy if exists "delivery photos delete" on storage.objects;
create policy "delivery photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'delivery' and public.owns_business_folder((storage.foldername(name))[1]));

-- Live updates: the owner sees parcels, shifts and locations as drivers work.
do $$
declare
  t text;
begin
  foreach t in array array['dl_parcels', 'dl_shifts', 'dl_locations', 'dl_runs', 'dl_pay_agreements', 'dl_checks', 'dl_incidents', 'dl_drivers'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end;
$$;
