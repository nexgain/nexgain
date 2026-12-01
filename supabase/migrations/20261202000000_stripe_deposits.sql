-- NexGain Bookings: real deposits with Stripe Connect (Australia, AUD).
--
--   * Each business connects its OWN Stripe account (full Stripe Dashboard; the
--     business is the merchant and pays its own Stripe fees). Saved here:
--       businesses.stripe_account_id      e.g. acct_123
--       businesses.stripe_charges_enabled true once Stripe lets it take payments
--       businesses.stripe_details_submitted true once onboarding was finished
--     Only the server (Edge Functions) can change these; the app can't.
--   * Deposits are only taken once the business's Stripe account can take
--     payments. Before that, bookings go through with no deposit.
--   * A booking with a deposit is saved straight away (so it holds the time) but
--     waits for the deposit: payment_status 'pending' and hold_until (about 35
--     minutes). The customer pays on Stripe's own page (Stripe Checkout, a direct
--     charge on the business's account). Stripe tells NexGain (stripe-webhook):
--       paid    -> payment_status 'paid', payment_ref = the PaymentIntent id
--       expired -> the booking is cancelled and the time is free again
--     If no answer comes, holds past hold_until are released anyway.
--   * Refunds: deposit_refunded is how much has been given back so far.
--   * stripe_events: Stripe event ids already handled (so a repeat does nothing).
-- booking_create and booking_page are the latest versions
-- (20261201000000_booking_flexible_deposits.sql) with the above. Safe to run again.

-- ---------------------------------------------------------------------
-- The business's Stripe account
-- ---------------------------------------------------------------------
alter table public.businesses add column if not exists stripe_account_id text;
alter table public.businesses add column if not exists stripe_charges_enabled boolean not null default false;
alter table public.businesses add column if not exists stripe_details_submitted boolean not null default false;
create unique index if not exists businesses_stripe_account on public.businesses (stripe_account_id) where stripe_account_id is not null;

-- Only the server sets these (the owner can't mark themselves as "connected").
create or replace function private.protect_stripe_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.stripe_account_id := old.stripe_account_id;
    new.stripe_charges_enabled := old.stripe_charges_enabled;
    new.stripe_details_submitted := old.stripe_details_submitted;
  end if;
  return new;
end;
$$;
drop trigger if exists businesses_protect_stripe on public.businesses;
create trigger businesses_protect_stripe before update on public.businesses
  for each row execute function private.protect_stripe_columns();

-- Whether this business can take deposits right now.
create or replace function private.takes_deposits(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select b.stripe_account_id is not null and b.stripe_charges_enabled
                   from public.businesses b where b.id = p_business), false);
$$;

-- ---------------------------------------------------------------------
-- Bookings: the hold, the Checkout page, and refunds
-- ---------------------------------------------------------------------
alter table public.bookings add column if not exists hold_until timestamptz;
alter table public.bookings add column if not exists checkout_session_id text;
alter table public.bookings add column if not exists deposit_paid_at timestamptz;
alter table public.bookings add column if not exists deposit_refunded numeric(10, 2) not null default 0;
alter table public.bookings drop constraint if exists bookings_deposit_refunded_check;
alter table public.bookings add constraint bookings_deposit_refunded_check check (deposit_refunded >= 0 and deposit_refunded <= deposit_amount);
create index if not exists bookings_hold_until on public.bookings (hold_until) where hold_until is not null;

-- Stripe events already handled (server only: no policies).
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;

-- ---------------------------------------------------------------------
-- Holds that were never paid: cancel them and free the time.
-- ---------------------------------------------------------------------
create or replace function public.booking_release_expired()
returns int language sql security definer set search_path = '' as $$
  with gone as (
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'customer',
      payment_status = 'failed', hold_until = null, updated_at = now()
    where hold_until < now() and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select count(*)::int from gone;
$$;

-- The Checkout page made for a booking (a new one on "Try again"), and how long the time is held.
create or replace function public.booking_set_checkout(p_booking uuid, p_session text, p_hold_until timestamptz)
returns boolean language sql security definer set search_path = '' as $$
  with done as (
    update public.bookings set checkout_session_id = p_session, hold_until = p_hold_until, updated_at = now()
    where id = p_booking and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from done);
$$;

-- Stripe says the deposit was paid. Returns what happened:
--   'paid'      first time: the booking is confirmed (send the confirmation)
--   'already'   already recorded (a repeat): nothing to do
--   'duplicate' paid twice (two Checkout pages): refund this one
--   'cancelled' the booking was cancelled first: refund this payment
--   'not_found' / 'wrong_account'
create or replace function public.booking_deposit_paid(p_booking uuid, p_payment_intent text, p_account text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  bk public.bookings;
  acct text;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null then return 'not_found'; end if;
  select stripe_account_id into acct from public.businesses where id = bk.business_id;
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

-- Stripe says the Checkout page ran out of time (unpaid): cancel the booking and free the time.
-- Only for the booking's current Checkout page (an older one replaced by "Try again" is ignored).
create or replace function public.booking_deposit_expired(p_booking uuid, p_session text)
returns boolean language sql security definer set search_path = '' as $$
  with gone as (
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'customer',
      payment_status = 'failed', hold_until = null, updated_at = now()
    where id = p_booking and checkout_session_id = p_session and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from gone);
$$;

-- How much of the deposit has been refunded in total (from Stripe). All of it = 'refunded'.
create or replace function public.booking_set_refunded(p_booking uuid, p_total numeric)
returns void language sql security definer set search_path = '' as $$
  update public.bookings set
    deposit_refunded = least(greatest(round(p_total, 2), deposit_refunded), deposit_amount),
    payment_status = case when least(greatest(round(p_total, 2), deposit_refunded), deposit_amount) >= deposit_amount
                          then 'refunded' else payment_status end,
    updated_at = now()
  where id = p_booking and payment_status in ('paid', 'refunded');
$$;

-- ---------------------------------------------------------------------
-- What the customer sees about their booking: as before (20261124000000),
-- plus the deposit (awaiting / refunded) and what they'd get back if they
-- cancelled now. Nothing can be changed while the deposit is still awaited.
-- ---------------------------------------------------------------------
create or replace function private.booking_customer_view(p_booking uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'token', bk.manage_token,
    'status', bk.status,
    'service', bk.service_name,
    'serviceId', bk.service_id,
    'duration', bk.duration_minutes,
    'price', bk.price,
    'staff', st.name,
    'staffId', case when bk.staff_chosen then bk.staff_id end,
    'start', bk.starts_at,
    'end', bk.ends_at,
    'customerName', bk.customer_name,
    'customerEmail', bk.customer_email,
    'customerPhone', bk.customer_phone,
    'confirmBy', bk.confirm_by,
    'canChange', bk.status = 'confirmed' and bk.payment_status <> 'pending'
      and now() < bk.starts_at - make_interval(hours => bs.cancel_notice_hours),
    -- With cancellation fees on, customers can cancel online until the appointment (a fee may apply).
    'canCancel', bk.status = 'confirmed' and bk.payment_status <> 'pending'
      and now() < bk.starts_at - case when bs.cancellation_fee_enabled then interval '0' else make_interval(hours => bs.cancel_notice_hours) end,
    'feeIfCancelledNow', private.cancel_fee_now(bk.price, bk.starts_at, bs),
    -- Cancelled before the notice period: the whole deposit back. Later: the business keeps it.
    'refundIfCancelledNow', case when bk.payment_status = 'paid' and now() < bk.starts_at - make_interval(hours => bs.cancel_notice_hours)
      then bk.deposit_amount - bk.deposit_refunded else 0 end,
    'depositAmount', bk.deposit_amount,
    'depositRefunded', bk.deposit_refunded,
    'paymentStatus', bk.payment_status,
    'awaitingDeposit', bk.status = 'confirmed' and bk.payment_status = 'pending' and bk.deposit_amount > 0,
    'cancellationFee', bk.cancellation_fee,
    'feeStatus', bk.fee_status,
    'feePolicy', jsonb_build_object('enabled', bs.cancellation_fee_enabled, 'type', bs.cancellation_fee_type,
      'value', bs.cancellation_fee_value, 'hours', bs.cancellation_fee_hours),
    'cancelNoticeHours', bs.cancel_notice_hours,
    'cancellationPolicy', bs.cancellation_policy,
    'business', jsonb_build_object(
      'name', b.name, 'slug', bs.slug, 'timezone', b.timezone, 'phone', b.phone,
      -- e.g. 'AUD' (from 'AUD – Australian Dollar').
      'currency', upper(left(coalesce(nullif(b.currency, ''), 'AUD'), 3)),
      'email', coalesce(nullif(b.business_email, ''), b.owner_email)
    )
  )
  from public.bookings bk
  join public.booking_staff st on st.id = bk.staff_id
  join public.businesses b on b.id = bk.business_id
  join public.booking_settings bs on bs.business_id = bk.business_id
  where bk.id = p_booking;
$$;

-- ---------------------------------------------------------------------
-- The booking page: deposits only show once Stripe can take them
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
        'deposit', case when st.deposit_type in ('fixed', 'percent') and private.takes_deposits(b.id)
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
-- Booking: as before; with a deposit, the booking holds the time while it's paid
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
      v_deposit := case when v_ready then private.staff_deposit(cand.staff_id, v_price, s) else 0 end;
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

revoke execute on function private.protect_stripe_columns() from public, anon, authenticated;
revoke execute on function private.takes_deposits(uuid) from public, anon, authenticated;
revoke execute on function public.booking_release_expired() from public, anon, authenticated;
revoke execute on function public.booking_set_checkout(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.booking_deposit_paid(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.booking_deposit_expired(uuid, text) from public, anon, authenticated;
revoke execute on function public.booking_set_refunded(uuid, numeric) from public, anon, authenticated;
revoke execute on function public.booking_page(text) from public, anon, authenticated;
revoke execute on function public.booking_create(text, uuid, uuid, timestamptz, text, text, text, text) from public, anon, authenticated;
