-- =====================================================================
-- NexGain Bookings: who sets a staff member's prices.
--   The owner sets everyone's prices (Bookings > staff member > Services & Prices).
--   Staff can still tick the services they do in My Services & Prices, but only
--   COMMISSION workers and CHAIR RENTERS can change their own prices. For
--   everyone else, a service they tick uses the price the owner set (or the
--   usual price), and they can't change it.
-- Nothing else changes. Run once, after 20261213000000_booking_pay_arrangements.sql:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================
create or replace function private.guard_staff_price()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp_type text;
begin
  -- The owner (and the server) can set any price.
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' or public.is_business_owner(new.business_id) then
    return new;
  end if;
  select e.employment_type into emp_type
  from public.booking_staff st join public.employees e on e.id = st.employee_id
  where st.id = new.staff_id;
  if emp_type in ('Commission', 'Chair renter') then return new; end if;
  -- Everyone else: the price stays as the owner set it.
  if tg_op = 'INSERT' then
    new.price := null;
  else
    new.price := old.price;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_staff_price() from public, anon, authenticated;
drop trigger if exists booking_staff_prices_guard on public.booking_staff_prices;
create trigger booking_staff_prices_guard before insert or update on public.booking_staff_prices
  for each row execute function private.guard_staff_price();
