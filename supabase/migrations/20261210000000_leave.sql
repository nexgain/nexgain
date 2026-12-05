-- =====================================================================
-- NexGain: leave (annual and sick / carer's) and weekend & public holiday
-- pay rates, for all five systems (they share the same payroll).
--
-- ONLY ADDS new tables, functions and a trigger. No existing table, column,
-- function or row is changed. Nothing changes anyone's pay until the owner
-- saves "Leave & Pay Rates" (Payroll > Payroll Settings).
--
--   leave_settings           the business's Leave & Pay Rates (state, weeks of
--                            annual leave, sick days, loading, penalty rates,
--                            public holidays added / removed)
--   employee_leave_settings  per-employee overrides (rates, shift worker,
--                            standard weekly hours)
--   employee_leave           leave the owner records (annual / sick, dates,
--                            hours per day, note)
--   leave_ledger             every change to a balance: opening balances and
--                            adjustments (owner), leave earned and taken
--                            (added here when a pay run is marked paid)
--   payslip_extras           each payslip's weekend / public holiday / leave
--                            pay lines, leave earned and taken, and balances
--
-- Who can see what (row level security):
--   Owners: their own business only.
--   Employees: only their own leave, ledger, overrides and payslip extras
--   (and their business's settings, to show how leave builds up).
--   Contractors: no leave at all.
--
-- Run once, after the earlier files:
--   Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.leave_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  settings jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists public.employee_leave_settings (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  annual_rate numeric(10, 7) check (annual_rate is null or annual_rate between 0 and 1),
  sick_rate numeric(10, 7) check (sick_rate is null or sick_rate between 0 and 1),
  saturday_percent numeric(6, 2) check (saturday_percent is null or saturday_percent between 0 and 1000),
  sunday_percent numeric(6, 2) check (sunday_percent is null or sunday_percent between 0 and 1000),
  public_holiday_percent numeric(6, 2) check (public_holiday_percent is null or public_holiday_percent between 0 and 1000),
  shift_worker boolean not null default false,
  weekly_hours numeric(5, 2) check (weekly_hours is null or weekly_hours between 1 and 80),
  updated_at timestamptz not null default now()
);

create table if not exists public.employee_leave (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  leave_type text not null check (leave_type in ('annual', 'sick')),
  start_date date not null,
  end_date date not null,
  hours_per_day numeric(5, 2) not null check (hours_per_day > 0 and hours_per_day <= 24),
  note text not null default '' check (length(note) <= 300),
  status text not null default 'booked' check (status in ('booked', 'cancelled')),
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 366)
);
create index if not exists employee_leave_employee_idx on public.employee_leave (employee_id, start_date);

create table if not exists public.leave_ledger (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  leave_type text not null check (leave_type in ('annual', 'sick')),
  kind text not null check (kind in ('opening', 'accrued', 'taken', 'adjustment')),
  -- + earned, − taken.
  hours numeric(10, 4) not null,
  entry_date date not null default current_date,
  note text not null default '',
  pay_run_id uuid references public.pay_runs (id) on delete set null,
  payslip_id uuid references public.payslips (id) on delete set null,
  leave_id uuid references public.employee_leave (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists leave_ledger_employee_idx on public.leave_ledger (employee_id, entry_date);
-- Each payslip adds its leave earned / taken once only.
create unique index if not exists leave_ledger_once_per_payslip on public.leave_ledger
  (payslip_id, leave_type, kind, coalesce(leave_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where payslip_id is not null;

create table if not exists public.payslip_extras (
  payslip_id uuid primary key references public.payslips (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  pay_run_id uuid not null references public.pay_runs (id) on delete cascade,
  lines jsonb not null default '[]',
  moved_ordinary_hours numeric(10, 2) not null default 0,
  moved_overtime_hours numeric(10, 2) not null default 0,
  accrual_hours numeric(10, 2) not null default 0,
  annual_accrued numeric(10, 4) not null default 0,
  sick_accrued numeric(10, 4) not null default 0,
  annual_taken numeric(10, 2) not null default 0,
  sick_taken numeric(10, 2) not null default 0,
  -- [{ "leave_id": "...", "leave_type": "annual", "hours": 7.6 }]
  leave_taken jsonb not null default '[]',
  annual_balance numeric(10, 2),
  sick_balance numeric(10, 2),
  created_at timestamptz not null default now()
);
create index if not exists payslip_extras_run_idx on public.payslip_extras (pay_run_id);

-- ---------------------------------------------------------------------
-- New rows: stamped with the employee's business; never for contractors.
-- ---------------------------------------------------------------------

create or replace function private.leave_row_business()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  emp public.employees;
begin
  select * into emp from public.employees where id = new.employee_id;
  if emp.id is null then raise exception 'Employee not found.'; end if;
  -- (Only new rows: someone who has since become a contractor can still have old leave cancelled.)
  -- (The ledger is left alone: leave already earned is never refused.)
  if tg_op = 'INSERT' and tg_table_name <> 'leave_ledger' and emp.employment_type = 'Contractor' then raise exception 'Contractors don''t have leave (they invoice).'; end if;
  new.business_id := emp.business_id;
  return new;
end;
$$;
revoke all on function private.leave_row_business() from public, anon, authenticated;

drop trigger if exists employee_leave_settings_business on public.employee_leave_settings;
create trigger employee_leave_settings_business before insert or update on public.employee_leave_settings
  for each row execute function private.leave_row_business();
drop trigger if exists employee_leave_business on public.employee_leave;
create trigger employee_leave_business before insert or update on public.employee_leave
  for each row execute function private.leave_row_business();
drop trigger if exists leave_ledger_business on public.leave_ledger;
create trigger leave_ledger_business before insert on public.leave_ledger
  for each row execute function private.leave_row_business();

-- ---------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------

alter table public.leave_settings enable row level security;
alter table public.employee_leave_settings enable row level security;
alter table public.employee_leave enable row level security;
alter table public.leave_ledger enable row level security;
alter table public.payslip_extras enable row level security;

revoke all on public.leave_settings, public.employee_leave_settings, public.employee_leave, public.leave_ledger, public.payslip_extras from anon;
grant select, insert, update on public.leave_settings to authenticated;
grant select, insert, update on public.employee_leave_settings to authenticated;
grant select, insert, update on public.employee_leave to authenticated;
grant select, insert, delete on public.leave_ledger to authenticated;
grant select on public.payslip_extras to authenticated;

-- Settings: the owner manages them; staff can read their business's (to see how leave builds up).
drop policy if exists "owner manages leave settings" on public.leave_settings;
create policy "owner manages leave settings" on public.leave_settings for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "staff read their business leave settings" on public.leave_settings;
create policy "staff read their business leave settings" on public.leave_settings for select to authenticated
  using (business_id = public.my_employee_business_id());

-- Per-employee overrides: the owner manages them; each employee reads their own.
drop policy if exists "owner manages employee leave settings" on public.employee_leave_settings;
create policy "owner manages employee leave settings" on public.employee_leave_settings for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "employee reads own leave settings" on public.employee_leave_settings;
create policy "employee reads own leave settings" on public.employee_leave_settings for select to authenticated
  using (employee_id = public.my_employee_id());

-- Recorded leave: the owner records and cancels it; each employee reads their own.
drop policy if exists "owner manages leave" on public.employee_leave;
create policy "owner manages leave" on public.employee_leave for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "employee reads own leave" on public.employee_leave;
create policy "employee reads own leave" on public.employee_leave for select to authenticated
  using (employee_id = public.my_employee_id());

-- Ledger: the owner adds / removes opening balances and adjustments only (leave
-- earned and taken is added by the database when a pay run is marked paid).
drop policy if exists "owner reads leave ledger" on public.leave_ledger;
create policy "owner reads leave ledger" on public.leave_ledger for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owner adds opening balances and adjustments" on public.leave_ledger;
create policy "owner adds opening balances and adjustments" on public.leave_ledger for insert to authenticated
  with check (
    kind in ('opening', 'adjustment') and payslip_id is null and pay_run_id is null
    and exists (select 1 from public.employees e where e.id = employee_id and public.is_business_owner(e.business_id))
  );
drop policy if exists "owner removes opening balances and adjustments" on public.leave_ledger;
create policy "owner removes opening balances and adjustments" on public.leave_ledger for delete to authenticated
  using (public.is_business_owner(business_id) and kind in ('opening', 'adjustment'));
drop policy if exists "employee reads own leave ledger" on public.leave_ledger;
create policy "employee reads own leave ledger" on public.leave_ledger for select to authenticated
  using (employee_id = public.my_employee_id());

-- Payslip extras: read only (saved by save_payslip_extras below).
drop policy if exists "owner reads payslip extras" on public.payslip_extras;
create policy "owner reads payslip extras" on public.payslip_extras for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "employee reads own payslip extras" on public.payslip_extras;
create policy "employee reads own payslip extras" on public.payslip_extras for select to authenticated
  using (employee_id = public.my_employee_id());

-- ---------------------------------------------------------------------
-- Leave earned and taken go onto balances when a pay run is marked paid
-- (once: the unique index above stops it being added twice).
-- ---------------------------------------------------------------------

create or replace function private.post_leave_for_pay_run(p_pay_run_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Earned (annual and sick), dated the pay day.
  insert into public.leave_ledger (business_id, employee_id, leave_type, kind, hours, entry_date, note, pay_run_id, payslip_id)
  select x.business_id, x.employee_id, t.leave_type, 'accrued', t.hours, coalesce(r.pay_date, current_date),
    'Payroll ' || lpad(r.payroll_number::text, 3, '0'), r.id, x.payslip_id
  from public.payslip_extras x
  join public.pay_runs r on r.id = x.pay_run_id
  cross join lateral (values ('annual', x.annual_accrued), ('sick', x.sick_accrued)) as t(leave_type, hours)
  where x.pay_run_id = p_pay_run_id and t.hours > 0
  on conflict do nothing;

  -- Taken, one row per recorded leave.
  insert into public.leave_ledger (business_id, employee_id, leave_type, kind, hours, entry_date, note, pay_run_id, payslip_id, leave_id)
  select x.business_id, x.employee_id, l ->> 'leave_type', 'taken', -((l ->> 'hours')::numeric), coalesce(r.pay_date, current_date),
    coalesce(nullif(el.note, ''), case l ->> 'leave_type' when 'annual' then 'Annual leave' else 'Sick & carer''s leave' end),
    r.id, x.payslip_id, el.id
  from public.payslip_extras x
  join public.pay_runs r on r.id = x.pay_run_id
  cross join lateral jsonb_array_elements(x.leave_taken) l
  left join public.employee_leave el on el.id = (l ->> 'leave_id')::uuid and el.employee_id = x.employee_id
  where x.pay_run_id = p_pay_run_id and (l ->> 'hours')::numeric > 0 and (l ->> 'leave_type') in ('annual', 'sick')
  on conflict do nothing;
end;
$$;
revoke all on function private.post_leave_for_pay_run(uuid) from public, anon, authenticated;

create or replace function private.pay_run_paid_leave()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    -- Marking a pay run paid must never fail because of leave.
    begin
      perform private.post_leave_for_pay_run(new.id);
    exception when others then
      raise warning 'Leave was not added for pay run %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;
revoke all on function private.pay_run_paid_leave() from public, anon, authenticated;

drop trigger if exists pay_runs_paid_leave on public.pay_runs;
create trigger pay_runs_paid_leave after update of status on public.pay_runs
  for each row execute function private.pay_run_paid_leave();

-- ---------------------------------------------------------------------
-- Saving a pay run's extras (owner, straight after approving it).
-- ---------------------------------------------------------------------

create or replace function public.save_payslip_extras(p_pay_run_id uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  run public.pay_runs;
  saved integer;
begin
  select * into run from public.pay_runs where id = p_pay_run_id and public.is_business_owner(business_id);
  if run.id is null then raise exception 'Not allowed.'; end if;

  insert into public.payslip_extras (
    payslip_id, business_id, employee_id, pay_run_id, lines, moved_ordinary_hours, moved_overtime_hours, accrual_hours,
    annual_accrued, sick_accrued, annual_taken, sick_taken, leave_taken, annual_balance, sick_balance
  )
  select ps.id, ps.business_id, ps.employee_id, run.id,
    coalesce(x -> 'lines', '[]'::jsonb),
    coalesce((x ->> 'moved_ordinary_hours')::numeric, 0), coalesce((x ->> 'moved_overtime_hours')::numeric, 0),
    coalesce((x ->> 'accrual_hours')::numeric, 0),
    greatest(coalesce((x ->> 'annual_accrued')::numeric, 0), 0), greatest(coalesce((x ->> 'sick_accrued')::numeric, 0), 0),
    greatest(coalesce((x ->> 'annual_taken')::numeric, 0), 0), greatest(coalesce((x ->> 'sick_taken')::numeric, 0), 0),
    coalesce(x -> 'leave_taken', '[]'::jsonb),
    (x ->> 'annual_balance')::numeric, (x ->> 'sick_balance')::numeric
  from jsonb_array_elements(p_items) x
  -- Only this pay run's payslips, and never contractors.
  join public.payslips ps on ps.id = (x ->> 'payslip_id')::uuid and ps.pay_run_id = run.id
  join public.employees e on e.id = ps.employee_id and e.employment_type is distinct from 'Contractor'
  on conflict (payslip_id) do nothing;
  get diagnostics saved = row_count;

  -- Already marked paid (unusual): add the leave now.
  if run.status = 'paid' then perform private.post_leave_for_pay_run(run.id); end if;
  return saved;
end;
$$;
revoke execute on function public.save_payslip_extras(uuid, jsonb) from public, anon;
grant execute on function public.save_payslip_extras(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Live updates
-- ---------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['employee_leave', 'leave_ledger'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end;
$$;
