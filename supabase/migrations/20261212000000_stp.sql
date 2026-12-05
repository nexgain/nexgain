-- =====================================================================
-- NexGain: Single Touch Payroll (STP Phase 2 + Payday Super), Australia only.
-- One shared setup for all five systems.
--
-- Adds (nothing existing is removed):
--   stp_settings        Each business's STP setup: ABN, branch, contact person,
--                       BMS ID (made once, never changes), Software ID (SSID).
--   employee_stp        Each employee's STP details from their TFN declaration
--                       (legal names, structured address, residency, study loan,
--                       why there's no TFN, salary basis, leaving date/reason).
--   employee_private.tfn_last3
--                       The last 3 digits of the TFN (the only part ever shown).
--   stp_submissions     Every report sent to the ATO. Can't be edited or deleted
--                       by anyone (kept at least 5 years). TFNs inside are masked.
--   stp_voided_pay_runs Pay runs the owner marked as a mistake (left out of
--                       year-to-date totals; a correction is then sent).
--   stp_audit_log       Who did what: TFN views, edits, reports sent. Never edited.
--   stp_reminders       So each reminder is only sent once.
--
-- Changes to an existing function (approved: "last 3 digits only"):
--   get_employee_private now returns the TFN as "••• ••• 123" (owners must
--   have passed MFA to see even that), and every owner view is logged.
--   Nothing in NexGain needs the full TFN except the stp Edge Function, which
--   decrypts it with stp_tfn_as_service (server only) right before sending.
--
-- Run once, after the earlier files:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- Is the signed-in person's login protected by MFA this session?
create or replace function private.has_mfa()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;
revoke all on function private.has_mfa() from public, anon;
grant execute on function private.has_mfa() to authenticated;

create or replace function private.is_service_role()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'service_role';
$$;
revoke all on function private.is_service_role() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Audit log (first, so everything below can write to it)
-- ---------------------------------------------------------------------
create table if not exists public.stp_audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid,
  -- e.g. tfn_viewed, employee_stp_changed, stp_settings_changed, stp_sent, stp_result, pay_run_voided
  action text not null,
  employee_id uuid,
  -- Never a TFN or pay amounts: just what changed (field names) or ids.
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists stp_audit_log_business_idx on public.stp_audit_log (business_id, created_at desc);
alter table public.stp_audit_log enable row level security;
revoke all on public.stp_audit_log from anon, authenticated;
grant select on public.stp_audit_log to authenticated;
drop policy if exists "owner reads audit log" on public.stp_audit_log;
create policy "owner reads audit log" on public.stp_audit_log for select to authenticated
  using (public.is_business_owner(business_id));

create or replace function private.stp_audit(p_business uuid, p_action text, p_employee uuid, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.stp_audit_log (business_id, user_id, action, employee_id, details)
  values (p_business, auth.uid(), p_action, p_employee, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function private.stp_audit(uuid, text, uuid, jsonb) from public, anon, authenticated;

-- Records that must be kept: nobody can change them, and they're only deleted
-- when the whole business closes its NexGain account (Delete Account).
create or replace function private.stp_keep_records()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('nexgain.account_deletion', true) = 'on' then return old; end if;
    raise exception 'STP records are kept for at least 5 years and can''t be deleted.';
  end if;
  raise exception 'STP records can''t be changed.';
end;
$$;
drop trigger if exists stp_audit_log_keep on public.stp_audit_log;
create trigger stp_audit_log_keep before update or delete on public.stp_audit_log
  for each row execute function private.stp_keep_records();

-- ---------------------------------------------------------------------
-- STP settings (one row per business)
-- ---------------------------------------------------------------------
create table if not exists public.stp_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  -- Business Management Software ID: made once, never changes.
  bms_id uuid not null default gen_random_uuid(),
  abn text not null default '',
  branch text not null default '001',
  legal_name text not null default '',
  contact_name text not null default '',
  contact_phone text not null default '',
  contact_email text not null default '',
  -- Software Subscription ID from the SSP (set by the stp Edge Function only).
  ssid text,
  ssp_name text,
  -- The owner ticked "I've notified the ATO" (Access Manager / phone).
  ato_notified_at timestamptz,
  setup_completed_at timestamptz,
  -- Which wizard screen they got up to (1-5), for "Set up later".
  setup_step int not null default 1 check (setup_step between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.stp_settings enable row level security;
revoke all on public.stp_settings from anon;
grant select, insert, update on public.stp_settings to authenticated;
drop policy if exists "owner reads stp settings" on public.stp_settings;
create policy "owner reads stp settings" on public.stp_settings for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owner adds stp settings" on public.stp_settings;
create policy "owner adds stp settings" on public.stp_settings for insert to authenticated
  with check (public.is_business_owner(business_id));
drop policy if exists "owner changes stp settings" on public.stp_settings;
create policy "owner changes stp settings" on public.stp_settings for update to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

create or replace function private.guard_stp_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  changed text[];
begin
  if tg_op = 'INSERT' then
    if not private.is_service_role() then
      new.ssid := null;
      new.ssp_name := null;
    end if;
    new.bms_id := gen_random_uuid();
    return new;
  end if;
  new.business_id := old.business_id;
  new.bms_id := old.bms_id;
  new.created_at := old.created_at;
  if not private.is_service_role() then
    new.ssid := old.ssid;
    new.ssp_name := old.ssp_name;
  end if;
  new.updated_at := now();
  select array_agg(k) into changed from jsonb_each(to_jsonb(new)) n(k, v)
  where k not in ('updated_at') and v is distinct from (to_jsonb(old) -> k);
  if changed is not null then
    perform private.stp_audit(new.business_id, 'stp_settings_changed', null, jsonb_build_object('fields', changed));
  end if;
  return new;
end;
$$;
drop trigger if exists stp_settings_guard on public.stp_settings;
create trigger stp_settings_guard before insert or update on public.stp_settings
  for each row execute function private.guard_stp_settings();

-- ---------------------------------------------------------------------
-- Employees' STP details (TFN declaration answers)
-- ---------------------------------------------------------------------
create table if not exists public.employee_stp (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  first_name text not null default '',
  middle_name text not null default '',
  family_name text not null default '',
  address_line1 text not null default '',
  address_line2 text not null default '',
  suburb text not null default '',
  state text not null default '',
  postcode text not null default '',
  country text not null default 'AU',
  residency text not null default 'resident' check (residency in ('resident', 'foreign', 'whm')),
  tfn_exemption text check (tfn_exemption in ('applied', 'under18', 'pensioner', 'refused')),
  study_loan boolean not null default false,
  -- Salaried employees only: full-time (F) or part-time (P).
  salary_basis text check (salary_basis in ('F', 'P')),
  -- null = worked out (SAW, or WHM for working holiday makers).
  income_type text,
  -- Leaving (set by the owner).
  end_date date,
  cessation_reason text check (cessation_reason in ('V', 'I', 'D', 'R', 'F', 'C', 'T')),
  declared_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists employee_stp_business_idx on public.employee_stp (business_id);
alter table public.employee_stp enable row level security;
revoke all on public.employee_stp from anon;
grant select, insert, update on public.employee_stp to authenticated;
drop policy if exists "owner and employee read stp details" on public.employee_stp;
create policy "owner and employee read stp details" on public.employee_stp for select to authenticated
  using (public.is_business_owner(business_id) or employee_id = public.my_employee_id());
drop policy if exists "owner and employee add stp details" on public.employee_stp;
create policy "owner and employee add stp details" on public.employee_stp for insert to authenticated
  with check (employee_id = public.my_employee_id()
    or exists (select 1 from public.employees e where e.id = employee_id and public.is_business_owner(e.business_id)));
drop policy if exists "owner and employee change stp details" on public.employee_stp;
create policy "owner and employee change stp details" on public.employee_stp for update to authenticated
  using (public.is_business_owner(business_id) or employee_id = public.my_employee_id());

create or replace function private.guard_employee_stp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
  changed text[];
begin
  select * into emp from public.employees where id = new.employee_id;
  if emp.id is null then raise exception 'Employee not found.'; end if;
  if emp.employment_type = 'Contractor' then raise exception 'Contractors aren''t reported through STP (they invoice).'; end if;
  new.business_id := emp.business_id;
  -- Only the owner records when (and why) someone left.
  if not public.is_business_owner(emp.business_id) and not private.is_service_role() then
    if tg_op = 'INSERT' then
      new.end_date := null;
      new.cessation_reason := null;
      new.salary_basis := null;
    else
      new.end_date := old.end_date;
      new.cessation_reason := old.cessation_reason;
      new.salary_basis := old.salary_basis;
    end if;
  end if;
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    select array_agg(k) into changed from jsonb_each(to_jsonb(new)) n(k, v)
    where k not in ('updated_at') and v is distinct from (to_jsonb(old) -> k);
  else
    changed := array['created'];
  end if;
  if changed is not null then
    perform private.stp_audit(emp.business_id, 'employee_stp_changed', emp.id, jsonb_build_object('fields', changed));
  end if;
  return new;
end;
$$;
drop trigger if exists employee_stp_guard on public.employee_stp;
create trigger employee_stp_guard before insert or update on public.employee_stp
  for each row execute function private.guard_employee_stp();

-- Employee Delete Account removes these with their other private details.
create or replace function private.delete_employee_stp_on_account_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('nexgain.account_deletion', true) = 'on' and new.deleted_at is not null and old.deleted_at is null then
    -- Keep the legal name (pay records need it); remove the home address.
    update public.employee_stp set address_line1 = '', address_line2 = '', suburb = '', state = '', postcode = ''
    where employee_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists employees_stp_account_deletion on public.employees;
create trigger employees_stp_account_deletion after update of deleted_at on public.employees
  for each row execute function private.delete_employee_stp_on_account_deletion();

-- ---------------------------------------------------------------------
-- TFN: last 3 digits only
-- ---------------------------------------------------------------------
alter table public.employee_private add column if not exists tfn_last3 text;

create or replace function private.set_tfn_last3()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  t text;
begin
  if tg_op = 'INSERT' or new.tfn_enc is distinct from old.tfn_enc then
    t := case when new.tfn_enc is null then null else regexp_replace(coalesce(private.dec(new.tfn_enc), ''), '\D', '', 'g') end;
    new.tfn_last3 := case when t is null or length(t) < 3 then null else right(t, 3) end;
  end if;
  return new;
end;
$$;
drop trigger if exists employee_private_tfn_last3 on public.employee_private;
create trigger employee_private_tfn_last3 before insert or update on public.employee_private
  for each row execute function private.set_tfn_last3();

-- TFNs saved before this update.
update public.employee_private
set tfn_last3 = right(regexp_replace(coalesce(private.dec(tfn_enc), ''), '\D', '', 'g'), 3)
where tfn_enc is not null and tfn_last3 is null;

-- Bank details and the MASKED TFN (replaces the version in
-- 20261009000000_payment_files.sql). Bank details are unchanged.
drop function if exists public.get_employee_private(uuid);
create function public.get_employee_private(p_employee_id uuid)
returns table (
  account_name text, bsb text, account_number text, tfn text,
  bank_country text, account_type text, iban text, bic text
)
language plpgsql volatile security definer set search_path = '' as $$
declare
  biz uuid;
  is_me boolean := p_employee_id = public.my_employee_id();
begin
  select e.business_id into biz from public.employees e where e.id = p_employee_id;
  if not (is_me or (biz is not null and public.is_business_owner(biz))) then
    raise exception 'Not allowed.';
  end if;
  if not is_me and exists (select 1 from public.employee_private ep where ep.employee_id = p_employee_id and ep.has_tfn) then
    perform private.stp_audit(biz, 'tfn_viewed', p_employee_id, jsonb_build_object('mfa', private.has_mfa()));
  end if;
  return query
    select private.dec(ep.account_name_enc), private.dec(ep.bsb_enc), private.dec(ep.account_number_enc),
      case
        when not ep.has_tfn then null
        -- Owners see even the last 3 digits only after MFA.
        when not is_me and not private.has_mfa() then '••• ••• •••'
        when ep.tfn_last3 is null then '••• ••• •••'
        else '••• ••• ' || ep.tfn_last3
      end,
      ep.bank_country, ep.account_type, private.dec(ep.iban_enc), private.dec(ep.bic_enc)
    from public.employee_private ep where ep.employee_id = p_employee_id;
end;
$$;
revoke execute on function public.get_employee_private(uuid) from public, anon;
grant execute on function public.get_employee_private(uuid) to authenticated;

-- The full TFN: ONLY for the stp Edge Function (service role), right before sending.
create or replace function public.stp_tfns_as_service(p_business uuid, p_employees uuid[])
returns table (employee_id uuid, tfn text)
language sql stable security definer set search_path = '' as $$
  select ep.employee_id, regexp_replace(coalesce(private.dec(ep.tfn_enc), ''), '\D', '', 'g')
  from public.employee_private ep
  join public.employees e on e.id = ep.employee_id
  where e.business_id = p_business and ep.employee_id = any(p_employees) and ep.has_tfn;
$$;
revoke execute on function public.stp_tfns_as_service(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.stp_tfns_as_service(uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------
-- Reports sent (immutable)
-- ---------------------------------------------------------------------
create table if not exists public.stp_submissions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('pay_event', 'update', 'finalisation', 'correction')),
  financial_year int not null,
  -- Pay events: the pay run reported. Corrections: the pay run corrected.
  pay_run_id uuid references public.pay_runs (id),
  pay_date date not null,
  status text not null default 'sending' check (status in ('draft', 'sending', 'pending', 'accepted', 'rejected', 'failed')),
  mode text not null default 'mock' check (mode in ('mock', 'test', 'live')),
  ssp_submission_id text,
  -- The whole report as sent, with TFNs masked.
  payload jsonb not null,
  employee_count int not null default 0,
  total_gross numeric(12, 2) not null default 0,
  total_payg numeric(12, 2) not null default 0,
  -- The ATO's messages (codes + plain English).
  messages jsonb not null default '[]',
  declared_by uuid,
  declared_name text not null default '',
  declared_at timestamptz,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  last_checked_at timestamptz
);
create index if not exists stp_submissions_business_idx on public.stp_submissions (business_id, created_at desc);
create index if not exists stp_submissions_pay_run_idx on public.stp_submissions (pay_run_id);
alter table public.stp_submissions enable row level security;
revoke all on public.stp_submissions from anon, authenticated;
grant select on public.stp_submissions to authenticated;
drop policy if exists "owner reads stp reports" on public.stp_submissions;
create policy "owner reads stp reports" on public.stp_submissions for select to authenticated
  using (public.is_business_owner(business_id));

-- Only the result can change (status, ATO messages, dates); never the report itself.
create or replace function private.guard_stp_submission()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('nexgain.account_deletion', true) = 'on' then return old; end if;
    raise exception 'STP reports are kept for at least 5 years and can''t be deleted.';
  end if;
  if new.payload is distinct from old.payload or new.kind is distinct from old.kind
    or new.business_id is distinct from old.business_id or new.pay_run_id is distinct from old.pay_run_id
    or new.pay_date is distinct from old.pay_date or new.total_gross is distinct from old.total_gross
    or new.total_payg is distinct from old.total_payg or new.declared_name is distinct from old.declared_name
    or new.created_at is distinct from old.created_at then
    raise exception 'A sent STP report can''t be changed. Send an update or correction instead.';
  end if;
  if old.status in ('accepted', 'rejected') and new.status is distinct from old.status then
    raise exception 'This report already has its final result.';
  end if;
  return new;
end;
$$;
drop trigger if exists stp_submissions_guard on public.stp_submissions;
create trigger stp_submissions_guard before update or delete on public.stp_submissions
  for each row execute function private.guard_stp_submission();

-- Pay runs marked as a mistake (left out of year-to-date totals).
create table if not exists public.stp_voided_pay_runs (
  pay_run_id uuid primary key references public.pay_runs (id),
  business_id uuid not null references public.businesses (id) on delete cascade,
  reason text not null default '',
  voided_by uuid,
  created_at timestamptz not null default now()
);
alter table public.stp_voided_pay_runs enable row level security;
revoke all on public.stp_voided_pay_runs from anon, authenticated;
grant select on public.stp_voided_pay_runs to authenticated;
drop policy if exists "owner reads voided pay runs" on public.stp_voided_pay_runs;
create policy "owner reads voided pay runs" on public.stp_voided_pay_runs for select to authenticated
  using (public.is_business_owner(business_id));
drop trigger if exists stp_voided_keep on public.stp_voided_pay_runs;
create trigger stp_voided_keep before update or delete on public.stp_voided_pay_runs
  for each row execute function private.stp_keep_records();

-- Pay runs and payslips reported to the ATO are payroll records: kept with the
-- business (they already can't be deleted from the app). A deleted business
-- takes them with it (see Delete Account).

-- ---------------------------------------------------------------------
-- Reminders: overdue pay events, end-of-year finalisation (1 June, 1 July)
-- ---------------------------------------------------------------------
create table if not exists public.stp_reminders (
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null,
  key text not null,
  created_at timestamptz not null default now(),
  primary key (business_id, kind, key)
);
alter table public.stp_reminders enable row level security;
revoke all on public.stp_reminders from anon, authenticated;

create or replace function private.send_stp_reminders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  b record;
  r record;
  today date := (now() at time zone 'Australia/Sydney')::date;
  fy int;
  sent int := 0;
begin
  for b in
    select biz.id, biz.owner_id from public.businesses biz
    join public.stp_settings s on s.business_id = biz.id
    where biz.country = 'AU' and s.setup_completed_at is not null
  loop
    -- A pay run whose pay day has passed with no report sent (or only rejected ones).
    for r in
      select pr.id, pr.payroll_number, pr.pay_date from public.pay_runs pr
      where pr.business_id = b.id and pr.pay_date < today
        and pr.pay_date >= (select s.setup_completed_at::date from public.stp_settings s where s.business_id = b.id)
        and not exists (select 1 from public.stp_voided_pay_runs v where v.pay_run_id = pr.id)
        and not exists (select 1 from public.stp_submissions x where x.pay_run_id = pr.id and x.kind = 'pay_event' and x.status in ('sending', 'pending', 'accepted'))
    loop
      insert into public.stp_reminders (business_id, kind, key) values (b.id, 'overdue', r.id::text) on conflict do nothing;
      if found then
        insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
        values (b.id, b.owner_id, 'owner', 'stp_overdue', 'STP report overdue',
          'Payroll ' || lpad(r.payroll_number::text, 3, '0') || ' (paid ' || to_char(r.pay_date, 'FMDD Mon') || ') hasn''t been reported to the ATO. Open Payroll to send it.');
        sent := sent + 1;
      end if;
    end loop;

    -- End of year finalisation: due 14 July. Reminders on 1 June and 1 July.
    fy := case when extract(month from today) >= 7 then extract(year from today)::int + 1 else extract(year from today)::int end;
    if to_char(today, 'MM-DD') between '06-01' and '06-30' then
      insert into public.stp_reminders (business_id, kind, key) values (b.id, 'finalise_june', fy::text) on conflict do nothing;
      if found then
        insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
        values (b.id, b.owner_id, 'owner', 'stp_finalisation', 'End of financial year is coming',
          'After your last pay run for June, finalise your employees'' STP for the year (due 14 July). Open Payroll > STP.');
        sent := sent + 1;
      end if;
    elsif to_char(today, 'MM-DD') between '07-01' and '07-14' then
      -- The year that just ended, if anyone was paid in it and it isn't finalised.
      if exists (select 1 from public.payslips p where p.business_id = b.id and p.pay_date between make_date(fy - 2, 7, 1) and make_date(fy - 1, 6, 30))
        and not exists (select 1 from public.stp_submissions x where x.business_id = b.id and x.kind = 'finalisation' and x.financial_year = fy - 1 and x.status = 'accepted')
      then
        insert into public.stp_reminders (business_id, kind, key) values (b.id, 'finalise_july', (fy - 1)::text) on conflict do nothing;
        if found then
          insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
          values (b.id, b.owner_id, 'owner', 'stp_finalisation', 'Finalise STP by 14 July',
            'Finalise your employees'' STP for ' || (fy - 2) || '–' || right((fy - 1)::text, 2) || ' by 14 July so their income statements are ready in myGov. Open Payroll > STP.');
          sent := sent + 1;
        end if;
      end if;
    end if;
  end loop;
  return sent;
end;
$$;
revoke all on function private.send_stp_reminders() from public, anon, authenticated;

-- Every day at 9:00 am Brisbane time (23:00 UTC), like the GST reminders.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'stp-reminders') then
    perform cron.unschedule('stp-reminders');
  end if;
  perform cron.schedule('stp-reminders', '0 23 * * *', 'select private.send_stp_reminders()');
end;
$$;
