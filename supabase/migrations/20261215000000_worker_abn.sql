-- =====================================================================
-- NexGain Bookings ONLY: "Are you working under an ABN?" for chair renters
-- and commission workers.
--
--   employees.has_abn   true  = on their own ABN (runs their own business):
--                               NOT on the Employees page, NOT in payroll,
--                               super, Single Touch Payroll or payslips. They
--                               show on "Chair Renters & Commission".
--                       false = an employee (commission workers go through
--                               payroll and super like everyone else).
--                       null  = not answered yet (workers from before this
--                               update): left out of payroll until the owner
--                               confirms.
--   employees.abn       the ABN (already used for contractors).
--
-- The worker answers at sign-up; after that only the owner can change it.
-- Nothing changes for any other worker type or any other NexGain system.
--
-- Run once, after 20261214000000_staff_price_rules.sql:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================
alter table public.employees add column if not exists has_abn boolean;

-- After sign-up, only the owner changes the ABN answer (it decides payroll).
create or replace function private.guard_worker_abn()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('nexgain.worker_abn', true) = 'on' or current_setting('nexgain.account_deletion', true) = 'on'
     or auth.uid() is null or public.is_business_owner(old.business_id) then
    return new;
  end if;
  new.has_abn := old.has_abn;
  if old.employment_type in ('Commission', 'Chair renter') then new.abn := old.abn; end if;
  return new;
end;
$$;
revoke all on function private.guard_worker_abn() from public, anon, authenticated;
drop trigger if exists employees_guard_worker_abn on public.employees;
create trigger employees_guard_worker_abn before update of has_abn, abn on public.employees
  for each row execute function private.guard_worker_abn();

-- Sign-up: the new chair renter / commission worker saves their answer (once).
create or replace function public.booking_set_my_abn(p_has_abn boolean, p_abn text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
  digits text := regexp_replace(coalesce(p_abn, ''), '\D', '', 'g');
begin
  select * into emp from public.employees where id = public.my_employee_id();
  if emp.id is null then raise exception 'Please log in again.'; end if;
  if emp.employment_type not in ('Commission', 'Chair renter') then raise exception 'Only chair renters and commission workers answer this.'; end if;
  if emp.has_abn is not null then raise exception 'Already answered. Ask the shop owner to change it.'; end if;
  if p_has_abn is null then raise exception 'Choose Yes or No.'; end if;
  if p_has_abn and length(digits) <> 11 then raise exception 'An ABN is 11 digits.'; end if;
  perform set_config('nexgain.worker_abn', 'on', true);
  update public.employees set has_abn = p_has_abn, abn = case when p_has_abn then digits else abn end where id = emp.id;
  perform set_config('nexgain.worker_abn', 'off', true);
end;
$$;
revoke execute on function public.booking_set_my_abn(boolean, text) from public, anon;
grant execute on function public.booking_set_my_abn(boolean, text) to authenticated;

-- Commission payouts: decided by the ABN answer now (replaces the version in
-- 20261213000000_booking_pay_arrangements.sql; nothing else changed).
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
  -- Only commission workers on an ABN (employees on commission are paid through payroll).
  if emp.employment_type <> 'Commission' or emp.has_abn is not true then
    raise exception 'Only commission workers on an ABN are paid out here. Employees on commission are paid through payroll.';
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
