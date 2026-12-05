-- NexGain Hospitality (cafes and restaurants): the Roster.
--
-- The roster reuses what the service-based system already has (nothing new
-- needed there):
--   * shifts: each rostered shift (date, start, end, employee, notes).
--   * employees.availability: the days (and times) each employee can work,
--     set on their Availability screen.
-- New here:
--   * employee_unavailable_dates: specific dates an employee can't work
--     (e.g. a holiday or appointment), added on their Availability screen.
--     The owner's Roster doesn't offer them on those dates.
-- Row Level Security: the owner sees their own business's staff dates;
-- each employee sees, adds and removes only their own.
-- Safe to run more than once.

create table if not exists public.employee_unavailable_dates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  date date not null,
  note text not null default '' check (length(note) <= 200),
  created_at timestamptz not null default now(),
  unique (employee_id, date)
);
create index if not exists employee_unavailable_dates_business on public.employee_unavailable_dates (business_id, date);

alter table public.employee_unavailable_dates enable row level security;

-- The owner: sees (and can remove) their own business's staff dates.
drop policy if exists "owner sees staff unavailable dates" on public.employee_unavailable_dates;
create policy "owner sees staff unavailable dates" on public.employee_unavailable_dates for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owner removes staff unavailable dates" on public.employee_unavailable_dates;
create policy "owner removes staff unavailable dates" on public.employee_unavailable_dates for delete to authenticated
  using (public.is_business_owner(business_id));

-- Each employee: only their own dates, in their own business.
drop policy if exists "employee sees own unavailable dates" on public.employee_unavailable_dates;
create policy "employee sees own unavailable dates" on public.employee_unavailable_dates for select to authenticated
  using (employee_id = public.my_employee_id());
drop policy if exists "employee adds own unavailable dates" on public.employee_unavailable_dates;
create policy "employee adds own unavailable dates" on public.employee_unavailable_dates for insert to authenticated
  with check (employee_id = public.my_employee_id() and business_id = public.my_employee_business_id());
drop policy if exists "employee removes own unavailable dates" on public.employee_unavailable_dates;
create policy "employee removes own unavailable dates" on public.employee_unavailable_dates for delete to authenticated
  using (employee_id = public.my_employee_id());
