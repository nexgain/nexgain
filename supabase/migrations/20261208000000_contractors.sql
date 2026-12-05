-- =====================================================================
-- NexGain: contractors
--   - a contractor's business name (optional, asked at sign-up)
--   - licence numbers on licences / tickets, and licences can be edited
--     (renewed) as well as added and removed
--   - contractors' insurance (e.g. public liability): provider, policy
--     number, expiry date and a file
-- Run once, after the earlier files:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
--
-- Who is a contractor is unchanged: employees.employment_type = 'Contractor'
-- (see 20261008000000_contractor_invoices.sql). Contractor invoices are
-- already locked down there: only the contractor who wrote an invoice and
-- the business owner can see it, and only contractors can create one.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Business name (contractors only; the employee can edit their own row).
-- ---------------------------------------------------------------------

alter table public.employees add column if not exists business_name text;

-- ---------------------------------------------------------------------
-- Licences: a licence number, and editing (to renew one: new expiry date,
-- number or file). The employee or their owner can edit, as with adding.
-- ---------------------------------------------------------------------

alter table public.employee_qualifications add column if not exists licence_number text;

drop policy if exists "qualifications editable by self and owner" on public.employee_qualifications;
create policy "qualifications editable by self and owner" on public.employee_qualifications for update to authenticated
  using (employee_id = public.my_employee_id() or public.is_business_owner(business_id))
  with check (employee_id = public.my_employee_id() or public.is_business_owner(business_id));

-- The employee and business can't be moved to someone else by an edit.
create or replace function public.guard_qualification_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.employee_id := old.employee_id;
  new.business_id := old.business_id;
  return new;
end;
$$;
drop trigger if exists employee_qualifications_guard on public.employee_qualifications;
create trigger employee_qualifications_guard before update on public.employee_qualifications
  for each row execute function public.guard_qualification_update();

-- ---------------------------------------------------------------------
-- Contractors' insurance. Files live in the private "employee-documents"
-- bucket at <business id>/<employee id>/insurance/<file> (the existing
-- storage rules already let the contractor and their owner use that folder).
-- ---------------------------------------------------------------------

create table if not exists public.contractor_insurances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- e.g. "Public Liability", "Professional Indemnity", "Workers Compensation"
  kind text not null default 'Public Liability',
  provider text not null default '',
  policy_number text not null default '',
  expiry_date date,
  file_name text,
  storage_path text,
  mime_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists contractor_insurances_employee_idx on public.contractor_insurances (employee_id);
create index if not exists contractor_insurances_business_idx on public.contractor_insurances (business_id);

-- New rows: always stamped with the contractor's own business.
create or replace function public.prepare_contractor_insurance()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.employee_id := old.employee_id;
    new.business_id := old.business_id;
  else
    new.business_id := (select business_id from public.employees where id = new.employee_id);
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists contractor_insurances_prepare on public.contractor_insurances;
create trigger contractor_insurances_prepare before insert or update on public.contractor_insurances
  for each row execute function public.prepare_contractor_insurance();

-- Security: the contractor sees and manages their own; the owner sees and
-- manages their business's. Other workers (full-time, part-time, casual,
-- salary) can't see or add any.
alter table public.contractor_insurances enable row level security;
revoke all on public.contractor_insurances from anon;
grant select, insert, update, delete on public.contractor_insurances to authenticated;

drop policy if exists "insurance visible to contractor and owner" on public.contractor_insurances;
create policy "insurance visible to contractor and owner" on public.contractor_insurances for select to authenticated
  using (employee_id = public.my_contractor_id() or public.is_business_owner(business_id));

drop policy if exists "insurance added by contractor or owner" on public.contractor_insurances;
create policy "insurance added by contractor or owner" on public.contractor_insurances for insert to authenticated
  with check (
    employee_id = public.my_contractor_id()
    or exists (
      select 1 from public.employees e
      where e.id = employee_id and e.employment_type = 'Contractor' and public.is_business_owner(e.business_id)
    )
  );

drop policy if exists "insurance edited by contractor or owner" on public.contractor_insurances;
create policy "insurance edited by contractor or owner" on public.contractor_insurances for update to authenticated
  using (employee_id = public.my_contractor_id() or public.is_business_owner(business_id))
  with check (employee_id = public.my_contractor_id() or public.is_business_owner(business_id));

drop policy if exists "insurance removed by contractor or owner" on public.contractor_insurances;
create policy "insurance removed by contractor or owner" on public.contractor_insurances for delete to authenticated
  using (employee_id = public.my_contractor_id() or public.is_business_owner(business_id));

-- ---------------------------------------------------------------------
-- Live updates
-- ---------------------------------------------------------------------

do $$
begin
  begin
    alter publication supabase_realtime add table public.contractor_insurances;
  exception when duplicate_object then null;
  end;
end;
$$;
