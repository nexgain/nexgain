-- NexGain Bookings: deposits paid by bank (PayTo / BECS Direct Debit), not just card.
--
-- Stripe's payment page offers whatever the business has switched on in its own
-- Stripe account: card (credit / debit, with Apple Pay and Google Pay) and, in
-- Australia, PayTo and BECS Direct Debit. ("Bank transfer" isn't available in
-- Australia.) Card payments are confirmed straight away. Bank payments are
-- confirmed LATER (PayTo usually within a minute, direct debit up to 2 working
-- days), so the booking mustn't be cancelled after the usual 30-minute hold:
--   * bookings.deposit_processing: the customer paid by bank and Stripe is
--     waiting for their bank. The time stays held (up to 5 days).
--   * booking_deposit_processing(): sets that, when Stripe's page is completed
--     but not paid yet. Paid later -> booking_deposit_paid (confirmation sent);
--     failed -> booking_deposit_expired (cancelled, time freed).
--   * The customer view gets depositProcessing (the booking page shows
--     "Your bank payment is being processed").
-- booking_customer_view, booking_deposit_paid and booking_deposit_expired are the
-- latest versions (20261202000000_stripe_deposits.sql) with this added.
-- Needs 20261215000000_clients_followups.sql first. Safe to run again.

alter table public.bookings add column if not exists deposit_processing boolean not null default false;

/** Stripe's page was completed with a bank payment that hasn't cleared yet: keep the time held. */
create or replace function public.booking_deposit_processing(p_booking uuid, p_session text)
returns boolean language sql security definer set search_path = '' as $$
  with done as (
    update public.bookings set deposit_processing = true, hold_until = now() + interval '5 days', updated_at = now()
    where id = p_booking and checkout_session_id = p_session and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from done);
$$;
revoke execute on function public.booking_deposit_processing(uuid, text) from public, anon, authenticated;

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
    -- Paid by bank (PayTo / direct debit): the bank hasn't confirmed yet (the time stays held).
    'depositProcessing', bk.status = 'confirmed' and bk.payment_status = 'pending' and bk.deposit_processing,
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
    hold_until = null, deposit_processing = false, updated_at = now()
  where id = bk.id;
  return 'paid';
end;
$$;

create or replace function public.booking_deposit_expired(p_booking uuid, p_session text)
returns boolean language sql security definer set search_path = '' as $$
  with gone as (
    update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'customer',
      payment_status = 'failed', hold_until = null, deposit_processing = false, updated_at = now()
    where id = p_booking and checkout_session_id = p_session and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from gone);
$$;
