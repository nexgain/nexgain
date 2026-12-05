-- =====================================================================
-- NexGain: "Delete Account" (owners and employees, all five systems).
--
-- The deleting is done by the delete-account Edge Function (service role key,
-- never in the app), which first checks who is signed in. It calls ONE
-- database function below, so the database part is all-or-nothing: if any
-- step fails, nothing is deleted.
--
--   Owner deletes:    their employees are told the business has closed (a
--                     notice they see when they next log in), then the business
--                     (and everything in it: jobs, bookings, menu, stock,
--                     invoices, quotes, transactions, receipts, payroll, super,
--                     rosters, suppliers, settings...) and the owner's login
--                     are deleted.
--   Employee deletes: their bank details / TFN, super choice, licences,
--                     insurance, days off, leave and login are deleted, and
--                     they're taken off future shifts and the owner's lists.
--                     Records the owner has to keep (past payslips, invoices
--                     they sent) stay with the owner, with the employee's
--                     contact details removed. Their name stays on those pay
--                     records, as employers must keep them.
--
-- Changes to existing tables (needed so payslips can stay with the owner):
--   employees.user_id can now be empty (a former employee has no login), and
--   employees.deleted_at marks a former employee. guard_employee_update lets
--   only this deletion clear user_id. Nothing else changes.
--
-- Run once, after the earlier files:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

alter table public.employees add column if not exists deleted_at timestamptz;
alter table public.employees alter column user_id drop not null;

-- As in 20261007000000_overtime.sql, plus: the account deletion below may
-- clear user_id (and only it, while it runs).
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
    new.pay_rate := old.pay_rate;
    new.pay_type := old.pay_type;
    new.overtime_rate := old.overtime_rate;
    new.employment_type := old.employment_type;
    new.status := old.status;
    new.start_date := old.start_date;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Notices for people whose business closed its account. Not linked to the
-- business (so they survive it being deleted); shown when they next log in.
-- ---------------------------------------------------------------------
create table if not exists public.account_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  message text not null,
  created_at timestamptz not null default now()
);
create index if not exists account_notices_user_idx on public.account_notices (user_id, created_at desc);
alter table public.account_notices enable row level security;
revoke all on public.account_notices from anon;
grant select, delete on public.account_notices to authenticated;
drop policy if exists "people read their own notices" on public.account_notices;
create policy "people read their own notices" on public.account_notices for select to authenticated using (user_id = auth.uid());
drop policy if exists "people clear their own notices" on public.account_notices;
create policy "people clear their own notices" on public.account_notices for delete to authenticated using (user_id = auth.uid());

-- A former employee has no login, so notifications to them (e.g. "You've been
-- paid!" for their final pay, or a roster change) are quietly skipped instead
-- of stopping what the owner is doing.
create or replace function private.skip_notification_without_recipient()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.recipient_id is null then return null; end if;
  return new;
end;
$$;
revoke all on function private.skip_notification_without_recipient() from public, anon, authenticated;
drop trigger if exists notifications_skip_no_recipient on public.notifications;
create trigger notifications_skip_no_recipient before insert on public.notifications
  for each row execute function private.skip_notification_without_recipient();

-- Deletes an employee's rows from a table, if that table exists (some come
-- from optional updates that may not have been run yet).
create or replace function private.delete_employee_rows(p_table text, p_employee uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('public.' || p_table) is not null then
    execute format('delete from public.%I where employee_id = $1', p_table) using p_employee;
  end if;
end;
$$;
revoke all on function private.delete_employee_rows(text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The deletion itself (one transaction). Called only by the delete-account
-- Edge Function with the service role key, for the user it has checked.
-- Returns what was deleted, and the storage folders to empty.
-- ---------------------------------------------------------------------
create or replace function public.delete_account_as_service(p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  biz public.businesses;
  emp public.employees;
begin
  if p_user is null then raise exception 'No user.'; end if;
  perform set_config('nexgain.account_deletion', 'on', true);

  select * into biz from public.businesses where owner_id = p_user;
  if biz.id is not null then
    -- Tell each employee (they see it when they next log in).
    insert into public.account_notices (user_id, message)
    select e.user_id, coalesce(nullif(biz.name, ''), 'Your employer') || ' has closed its NexGain account, so your access to it has ended. If you need copies of your payslips, ask them directly.'
    from public.employees e
    where e.business_id = biz.id and e.user_id is not null and e.user_id <> p_user;

    -- Everything in the business goes with it (every business table deletes with it).
    delete from public.businesses where id = biz.id;
    delete from auth.users where id = p_user;
    return jsonb_build_object('role', 'owner', 'business_id', biz.id, 'folders', jsonb_build_array(
      jsonb_build_object('bucket', 'business-files', 'prefix', biz.id::text),
      jsonb_build_object('bucket', 'employee-documents', 'prefix', biz.id::text)
    ));
  end if;

  select * into emp from public.employees where user_id = p_user;
  if emp.id is not null then
    -- Super choice: employers must keep it (5 years), so it goes into the
    -- super history first with bank numbers masked, as when an owner removes
    -- an employee (see archive_employee_super in 20261111000000_super_details.sql).
    if to_regclass('public.employee_super_history') is not null then
      insert into public.employee_super_history (employee_id, business_id, employee_name, details, choice_received_at, choice_actioned_at, replaced_by)
      select emp.id, s.business_id, emp.full_name, jsonb_build_object(
        'choice', s.choice, 'fund_name', s.fund_name, 'fund_abn', s.fund_abn, 'usi', s.usi,
        'member_number', s.member_number, 'account_name', s.account_name, 'esa', s.esa,
        'smsf_account_name', s.smsf_account_name,
        'smsf_bsb', case when s.smsf_bsb_last3 is null then null else '•••' || s.smsf_bsb_last3 end,
        'smsf_account_number', case when s.smsf_account_last3 is null then null else '•••' || s.smsf_account_last3 end,
        'declared_at', s.declared_at, 'removed', true
      ), s.choice_received_at, s.choice_actioned_at, null
      from public.employee_super s
      where s.employee_id = emp.id;
    end if;

    -- Private and personal details.
    perform private.delete_employee_rows('employee_private', emp.id);
    perform private.delete_employee_rows('employee_super', emp.id);
    perform private.delete_employee_rows('employee_qualifications', emp.id);
    perform private.delete_employee_rows('contractor_insurances', emp.id);
    perform private.delete_employee_rows('employee_unavailable_dates', emp.id);
    perform private.delete_employee_rows('employee_leave_settings', emp.id);
    perform private.delete_employee_rows('employee_leave', emp.id);
    perform private.delete_employee_rows('leave_ledger', emp.id);

    -- NexGain Bookings: customers can't book them any more (past bookings stay).
    if to_regclass('public.booking_staff') is not null then
      update public.booking_staff set active = false where employee_id = emp.id;
    end if;

    -- Off future shifts (past shifts stay as the owner's record of who worked).
    update public.shifts set employee_ids = array_remove(employee_ids, emp.id)
    where emp.id = any(employee_ids) and date >= current_date;

    -- Contractor invoices: drafts go; sent ones stay with the owner (they may
    -- still need paying), without the contractor's phone and email. Bank
    -- details are removed from invoices that are already paid or declined.
    if to_regclass('public.contractor_invoices') is not null then
      delete from public.contractor_invoices where employee_id = emp.id and status = 'draft';
      update public.contractor_invoices set from_phone = null, from_email = null where employee_id = emp.id;
      update public.contractor_invoices
      set bank_account_name_enc = null, bank_bsb_enc = null, bank_account_number_enc = null, bank_last4 = null
      where employee_id = emp.id and status in ('paid', 'declined');
    end if;

    -- The employee record stays (past payslips and super records point to it),
    -- as a "former employee": no login and no personal details apart from the
    -- name the pay records need.
    update public.employees set
      user_id = null,
      deleted_at = now(),
      status = 'inactive',
      email = '',
      phone = null,
      date_of_birth = null,
      address = null,
      emergency_contact_name = null,
      emergency_contact_phone = null,
      availability = null,
      photo_path = null,
      super_fund = null
    where id = emp.id;

    delete from auth.users where id = p_user;
    return jsonb_build_object('role', 'employee', 'business_id', emp.business_id, 'employee_id', emp.id, 'folders', jsonb_build_array(
      jsonb_build_object('bucket', 'employee-documents', 'prefix', emp.business_id::text || '/' || emp.id::text)
    ));
  end if;

  -- Signed up but never joined a business (or theirs has already closed).
  delete from public.account_notices where user_id = p_user;
  delete from auth.users where id = p_user;
  return jsonb_build_object('role', 'none', 'folders', '[]'::jsonb);
end;
$$;
revoke execute on function public.delete_account_as_service(uuid) from public, anon, authenticated;
grant execute on function public.delete_account_as_service(uuid) to service_role;
