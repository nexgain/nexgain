-- NexGain Bookings: booking_deposit_paid with BOTH
--   * the chair renter account check (20261217000000_booking_pay_arrangements.sql):
--     a chair renter's deposit is taken on their own Stripe account, and
--   * clearing deposit_processing (20261216000000_deposit_bank_payments.sql):
--     a bank payment (PayTo / direct debit) that has now cleared.
-- Needs 20261216000000 and 20261217000000 first. Safe to run again.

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
    hold_until = null, deposit_processing = false, updated_at = now()
  where id = bk.id;
  return 'paid';
end;
$$;
