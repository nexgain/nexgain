-- NexGain Bookings: flexible deposits, set by the owner and by each staff member.
--
--   * No limits: a flat deposit can be any amount above 0 (cents allowed, e.g.
--     12.50) and is NO LONGER capped at the service price. A percentage can be
--     anything above 0 up to 100 (e.g. 12.5).
--   * Owner default: booking_settings.deposit_type ('none', 'fixed', 'percent')
--     and deposit_value, as before. Old 'full' deposits become 100%.
--   * Staff's own deposit: booking_staff.deposit_type
--       'default' = use the owner's default (the starting value for everyone)
--       'fixed'   = their own flat amount
--       'percent' = their own percentage
--     set by the staff member in My Services & Prices (or by the owner) through
--     booking_set_staff_deposit below.
--   * booking_create and booking_page use the same rule, so the booking page
--     and the database always work out the same deposit:
--       the staff member's own deposit if they set one, otherwise the owner's.
--   * No payments yet: a booking with a deposit keeps payment_status 'pending'.
--
-- booking_create is the latest version (20261124000000_booking_confirmations.sql)
-- and booking_page the latest (20261126000000_bookings_roster_rules.sql), with the
-- staff deposit added. Safe to run again.

-- ---------------------------------------------------------------------
-- Owner's default: tidy old values, then the new checks
-- ---------------------------------------------------------------------
update public.booking_settings set deposit_type = 'percent', deposit_value = 100 where deposit_type = 'full';
-- A deposit "on" with no amount never took anything: switch it off.
update public.booking_settings set deposit_type = 'none' where deposit_type in ('fixed', 'percent') and deposit_value <= 0;

alter table public.booking_settings drop constraint if exists booking_settings_deposit_amount_check;
alter table public.booking_settings add constraint booking_settings_deposit_amount_check check (
  deposit_type not in ('fixed', 'percent') or deposit_value > 0);
-- (booking_settings_fee_check from 20261123000000 already stops percentages over 100.)

-- ---------------------------------------------------------------------
-- Each staff member's own deposit
-- ---------------------------------------------------------------------
alter table public.booking_staff add column if not exists deposit_type text not null default 'default';
alter table public.booking_staff add column if not exists deposit_value numeric(10, 2) not null default 0;
alter table public.booking_staff drop constraint if exists booking_staff_deposit_check;
alter table public.booking_staff add constraint booking_staff_deposit_check check (
  deposit_type in ('default', 'fixed', 'percent')
  and deposit_value >= 0
  and (deposit_type = 'default' or deposit_value > 0)
  and (deposit_type <> 'percent' or deposit_value <= 100));

-- ---------------------------------------------------------------------
-- The deposit for a price: none, a flat amount (no cap) or a percentage.
-- (Same rules as depositFor in src/systems/bookings/data/bookings.ts and docs/book/index.html.)
-- ---------------------------------------------------------------------
create or replace function private.deposit_for(p_price numeric, p_type text, p_value numeric)
returns numeric language sql immutable set search_path = '' as $$
  select case
    when p_type = 'fixed' then round(greatest(coalesce(p_value, 0), 0), 2)
    when p_type = 'percent' then round(coalesce(p_price, 0) * least(greatest(coalesce(p_value, 0), 0), 100) / 100, 2)
    when p_type = 'full' then coalesce(p_price, 0)
    else 0 end;
$$;

-- The deposit when this staff member does the work: their own setting, or the owner's.
create or replace function private.staff_deposit(p_staff uuid, p_price numeric, s public.booking_settings)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when st.deposit_type in ('fixed', 'percent')
      then private.deposit_for(p_price, st.deposit_type, st.deposit_value)
      else private.deposit_for(p_price, s.deposit_type, s.deposit_value) end
    from public.booking_staff st where st.id = p_staff
  ), private.deposit_for(p_price, s.deposit_type, s.deposit_value));
$$;

-- ---------------------------------------------------------------------
-- Staff (for themselves) or the owner (for anyone) set a staff deposit.
-- p_type: 'default' (use the business's), 'fixed' or 'percent'.
-- ---------------------------------------------------------------------
create or replace function public.booking_set_staff_deposit(p_staff uuid, p_type text, p_value numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  st public.booking_staff;
begin
  select * into st from public.booking_staff where id = p_staff;
  if st.id is null
     or not (public.is_business_owner(st.business_id) or (st.employee_id is not null and st.employee_id = public.my_employee_id())) then
    raise exception 'You can only change your own deposit.';
  end if;
  if p_type not in ('default', 'fixed', 'percent') then raise exception 'Choose a deposit type.'; end if;
  if p_type <> 'default' and (p_value is null or p_value <= 0) then
    raise exception 'Enter a deposit amount above 0.';
  end if;
  if p_type = 'percent' and p_value > 100 then raise exception 'A percentage can''t be more than 100%%.'; end if;
  update public.booking_staff
    set deposit_type = p_type, deposit_value = case when p_type = 'default' then 0 else round(p_value, 2) end
  where id = st.id;
end;
$$;

-- ---------------------------------------------------------------------
-- The booking page: as before, plus each staff member's own deposit
-- ---------------------------------------------------------------------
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
    'deposit', jsonb_build_object('type', bs.deposit_type, 'value', bs.deposit_value),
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
        'deposit', case when st.deposit_type in ('fixed', 'percent')
          then jsonb_build_object('type', st.deposit_type, 'value', st.deposit_value) end
      ) order by st.sort, st.name)
      from public.booking_staff st left join public.employees e on e.id = st.employee_id
      where st.business_id = b.id and st.active
    ), '[]')
  )
  from public.booking_settings bs join public.businesses b on b.id = bs.business_id
  where bs.slug = lower(btrim(p_slug)) and b.system_type = 'bookings';
$$;

-- ---------------------------------------------------------------------
-- Booking: as before, with the staff member's deposit (or the owner's)
-- ---------------------------------------------------------------------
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

  -- Stops one person filling the diary.
  if (select count(*) from public.bookings
      where business_id = s.business_id and status = 'confirmed' and starts_at > now()
        and ((v_email <> '' and customer_email = v_email) or (v_phone <> '' and customer_phone = v_phone))) >= 5 then
    return jsonb_build_object('error', 'too_many');
  end if;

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
      -- Their own deposit, or the owner's. No payments yet: it stays 'pending'.
      v_deposit := private.staff_deposit(cand.staff_id, v_price, s);
      insert into public.bookings (
        business_id, service_id, staff_id, staff_chosen, service_name, duration_minutes, price,
        customer_name, customer_phone, customer_email, notes, starts_at, ends_at, blocked_until, source,
        deposit_amount, payment_status
      ) values (
        s.business_id, svc.id, cand.staff_id, p_staff is not null, svc.name, svc.duration_minutes, v_price,
        v_name, v_phone, v_email, v_notes, p_start, p_start + make_interval(mins => svc.duration_minutes),
        p_start + make_interval(mins => svc.duration_minutes + s.buffer_minutes), 'online',
        v_deposit, case when v_deposit > 0 then 'pending' else 'none' end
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

revoke execute on function private.deposit_for(numeric, text, numeric) from public, anon, authenticated;
revoke execute on function private.staff_deposit(uuid, numeric, public.booking_settings) from public, anon, authenticated;
revoke execute on function public.booking_page(text) from public, anon, authenticated;
revoke execute on function public.booking_create(text, uuid, uuid, timestamptz, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.booking_set_staff_deposit(uuid, text, numeric) from public, anon;
grant execute on function public.booking_set_staff_deposit(uuid, text, numeric) to authenticated;
