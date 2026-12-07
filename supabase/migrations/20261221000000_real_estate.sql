-- =====================================================================
-- NexGain Real Estate (System 6): solo agents and agencies with staff.
--
--   re_settings     Solo ("It's just me") or Agency ("I run an agency with
--                   staff"), the default agency fee % and commission split %.
--   re_agents       An agency's sales agents / property managers and their pay
--                   setup. employee_id is filled in when the agent signs up to
--                   the agent app (later), so nothing needs restructuring.
--   re_listings     Sales listings: Appraisal -> Listed -> Under offer ->
--                   Settling -> Settled. Marking one Settled works out the
--                   agency fee (sale price x fee %) automatically.
--   re_events       The schedule: open homes, appraisals, inspections, calls.
--   re_leads        Buyer / seller leads with automatic follow-up reminders.
--   re_rentals      The rent roll (agencies): tenant, weekly rent, lease end,
--                   rent paid up to (arrears).
--   re_commissions  One per settled sale with an agent: the fee, the agent's
--                   split and what the agency keeps.
-- Listings, events, leads, rentals and commissions all carry agent_id.
-- Every table: owners see only their own business (row level security).
--
-- Changes to existing parts (only additions):
--   businesses.system_type can be 'realestate'.
--   private.gst_items: settled agency fees count as GST collected.
--
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

alter table public.businesses drop constraint if exists businesses_system_type_check;
alter table public.businesses add constraint businesses_system_type_check
  check (system_type in ('service', 'bookings', 'retail', 'hospitality', 'leisure', 'realestate'));

-- ---------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------
create table if not exists public.re_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  mode text not null default 'solo' check (mode in ('solo', 'agency')),
  -- The agency fee as a % of the sale price, GST included (e.g. 2.2).
  default_fee_percent numeric(6, 3) not null default 2.2 check (default_fee_percent >= 0 and default_fee_percent <= 20),
  -- Agencies: the agent's default share of the fee (e.g. 40).
  default_split_percent numeric(5, 2) not null default 40 check (default_split_percent >= 0 and default_split_percent <= 100),
  updated_at timestamptz not null default now()
);
alter table public.re_settings enable row level security;
revoke all on public.re_settings from anon;
grant select, insert, update on public.re_settings to authenticated;
drop policy if exists "owner manages re settings" on public.re_settings;
create policy "owner manages re settings" on public.re_settings for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "staff read re settings" on public.re_settings;
create policy "staff read re settings" on public.re_settings for select to authenticated
  using (business_id = public.my_employee_business_id());

-- ---------------------------------------------------------------------
-- Agents (agencies)
-- ---------------------------------------------------------------------
create table if not exists public.re_agents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- Filled in once they sign up (or link their existing NexGain staff profile).
  employee_id uuid unique references public.employees (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 100),
  email text not null default '',
  phone text not null default '',
  role text not null default 'Sales agent',
  -- 'commission' = X% of each sale's fee (employee, payroll + super)
  -- 'retainer'   = a weekly retainer plus a lower % (employee, payroll + super)
  -- 'contractor' = ABN contractor: X% of the fee, paid by invoice (no payroll or super)
  pay_type text not null default 'commission' check (pay_type in ('commission', 'retainer', 'contractor')),
  split_percent numeric(5, 2) not null default 40 check (split_percent >= 0 and split_percent <= 100),
  retainer_weekly numeric(10, 2) not null default 0 check (retainer_weekly >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists re_agents_business on public.re_agents (business_id);

-- ---------------------------------------------------------------------
-- Listings
-- ---------------------------------------------------------------------
create table if not exists public.re_listings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  agent_id uuid references public.re_agents (id) on delete set null,
  address text not null check (length(btrim(address)) between 1 and 200),
  suburb text not null default '',
  state text not null default '',
  postcode text not null default '',
  property_type text not null default 'House',
  beds int check (beds is null or beds between 0 and 50),
  baths int check (baths is null or baths between 0 and 50),
  cars int check (cars is null or cars between 0 and 50),
  -- How the price shows, e.g. "$1.45m – $1.55m", "Offers over $700,000", "Auction".
  price_text text not null default '',
  price_low numeric(14, 2),
  price_high numeric(14, 2),
  stage text not null default 'appraisal' check (stage in ('appraisal', 'listed', 'under_offer', 'settling', 'settled', 'withdrawn')),
  vendor_name text not null default '',
  vendor_phone text not null default '',
  vendor_email text not null default '',
  enquiries int not null default 0 check (enquiries >= 0),
  offers int not null default 0 check (offers >= 0),
  note text not null default '',
  appraisal_at timestamptz,
  listed_on date,
  finance_date date,
  settlement_date date,
  sale_price numeric(14, 2) check (sale_price is null or sale_price > 0),
  -- The fee % for this listing (the default when added; editable).
  fee_percent numeric(6, 3) check (fee_percent is null or (fee_percent >= 0 and fee_percent <= 20)),
  -- Worked out by the database when it settles: never typed in.
  fee_amount numeric(14, 2),
  gst_amount numeric(14, 2),
  settled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists re_listings_business on public.re_listings (business_id, stage);
create index if not exists re_listings_agent on public.re_listings (agent_id);

-- ---------------------------------------------------------------------
-- Schedule, leads and rentals
-- ---------------------------------------------------------------------
create table if not exists public.re_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  agent_id uuid references public.re_agents (id) on delete set null,
  listing_id uuid references public.re_listings (id) on delete cascade,
  kind text not null default 'other' check (kind in ('open_home', 'appraisal', 'inspection', 'call', 'auction', 'meeting', 'other')),
  title text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz,
  notes text not null default '',
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists re_events_business on public.re_events (business_id, starts_at);

create table if not exists public.re_leads (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  agent_id uuid references public.re_agents (id) on delete set null,
  -- The property they enquired about or attended.
  listing_id uuid references public.re_listings (id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 100),
  phone text not null default '',
  email text not null default '',
  kind text not null default 'buyer' check (kind in ('buyer', 'seller', 'landlord', 'tenant', 'other')),
  -- What they want, e.g. "3 bed house in Ashgrove under $1.2m".
  wants text not null default '',
  status text not null default 'new' check (status in ('new', 'contacted', 'hot', 'won', 'lost')),
  -- Follow up again this many days after each contact (automatic reminders).
  follow_up_days int not null default 3 check (follow_up_days between 1 and 90),
  next_follow_up date,
  last_contacted_at timestamptz,
  reminder_sent_on date,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists re_leads_business on public.re_leads (business_id, next_follow_up);

create table if not exists public.re_rentals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- The property manager looking after it.
  agent_id uuid references public.re_agents (id) on delete set null,
  address text not null check (length(btrim(address)) between 1 and 200),
  suburb text not null default '',
  landlord_name text not null default '',
  tenant_name text not null default '',
  tenant_phone text not null default '',
  tenant_email text not null default '',
  weekly_rent numeric(10, 2) not null default 0 check (weekly_rent >= 0),
  lease_start date,
  lease_end date,
  -- Rent is paid up to (and including) this day; before today = in arrears.
  paid_to date,
  vacant boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists re_rentals_business on public.re_rentals (business_id);

-- ---------------------------------------------------------------------
-- Commission (agencies): one per settled sale with an agent
-- ---------------------------------------------------------------------
create table if not exists public.re_commissions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  listing_id uuid not null unique references public.re_listings (id) on delete cascade,
  agent_id uuid references public.re_agents (id) on delete set null,
  -- Copied when it was worked out, so later changes never change it.
  pay_type text not null check (pay_type in ('commission', 'retainer', 'contractor')),
  sale_price numeric(14, 2) not null,
  fee_amount numeric(14, 2) not null,
  split_percent numeric(5, 2) not null,
  agent_amount numeric(14, 2) not null,
  agency_amount numeric(14, 2) not null,
  -- ready -> in_payroll (employees, added to a week's payroll) / invoiced (contractors) -> paid
  status text not null default 'ready' check (status in ('ready', 'in_payroll', 'invoiced', 'paid')),
  -- The pay period it was added to (employees).
  pay_period_start date,
  pay_run_id uuid references public.pay_runs (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists re_commissions_business on public.re_commissions (business_id, status);

-- ---------------------------------------------------------------------
-- Who sees what: owners their own business; agents (later) their own records.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['re_agents', 're_listings', 're_events', 're_leads', 're_rentals', 're_commissions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "owner manages %s" on public.%I', t, t);
    execute format('create policy "owner manages %s" on public.%I for all to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id))', t, t);
  end loop;
end;
$$;
-- The agent app (later): each agent sees their own agent record and what's assigned to them.
drop policy if exists "agent reads own agent record" on public.re_agents;
create policy "agent reads own agent record" on public.re_agents for select to authenticated
  using (employee_id is not null and employee_id = public.my_employee_id());
create or replace function private.my_re_agent_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select id from public.re_agents where employee_id is not null and employee_id = public.my_employee_id();
$$;
revoke all on function private.my_re_agent_ids() from public, anon;
grant execute on function private.my_re_agent_ids() to authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['re_listings', 're_events', 're_leads', 're_rentals', 're_commissions'] loop
    execute format('drop policy if exists "agent reads own %s" on public.%I', t, t);
    execute format('create policy "agent reads own %s" on public.%I for select to authenticated using (agent_id in (select private.my_re_agent_ids()))', t, t);
  end loop;
end;
$$;

-- Each row belongs to the business it was made in, and an agent must be one of its own.
create or replace function private.re_row_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.business_id := old.business_id;
    if to_jsonb(new) ? 'created_at' then new.created_at := old.created_at; end if;
  end if;
  if to_jsonb(new) ? 'agent_id' and (to_jsonb(new) ->> 'agent_id') is not null
     and not exists (select 1 from public.re_agents a where a.id = (to_jsonb(new) ->> 'agent_id')::uuid and a.business_id = new.business_id) then
    raise exception 'That agent isn''t part of this business.';
  end if;
  if to_jsonb(new) ? 'updated_at' then new := jsonb_populate_record(new, jsonb_build_object('updated_at', now())); end if;
  return new;
end;
$$;
revoke all on function private.re_row_guard() from public, anon, authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['re_listings', 're_events', 're_leads', 're_rentals'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_guard', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function private.re_row_guard()', t || '_guard', t);
  end loop;
end;
$$;

-- Agents: an agent who signs up later is linked to their staff profile in the same business only.
create or replace function private.re_agent_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.business_id := old.business_id;
    new.created_at := old.created_at;
  end if;
  if new.employee_id is not null and not exists (select 1 from public.employees e where e.id = new.employee_id and e.business_id = new.business_id) then
    raise exception 'That staff member isn''t part of this business.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.re_agent_guard() from public, anon, authenticated;
drop trigger if exists re_agents_guard on public.re_agents;
create trigger re_agents_guard before insert or update on public.re_agents
  for each row execute function private.re_agent_guard();

-- ---------------------------------------------------------------------
-- Settling a sale: the fee, its GST and (agencies) the agent's commission
-- ---------------------------------------------------------------------
create or replace function private.re_listing_settle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  st public.re_settings;
  gst_on boolean;
begin
  select * into st from public.re_settings where business_id = new.business_id;
  if new.fee_percent is null then new.fee_percent := coalesce(st.default_fee_percent, 2.2); end if;
  -- Never typed in: worked out here.
  if tg_op = 'UPDATE' and old.stage = 'settled' and new.stage = 'settled' then
    -- Already settled: changing the price or % works the fee out again (unless the agent has been paid).
    if (new.sale_price, new.fee_percent) is distinct from (old.sale_price, old.fee_percent)
       and exists (select 1 from public.re_commissions c where c.listing_id = new.id and c.status <> 'ready') then
      raise exception 'The agent''s commission for this sale is already being paid, so the price and fee can''t change.';
    end if;
  end if;
  if new.stage = 'settled' then
    if new.sale_price is null then raise exception 'Enter the sale price to mark it as settled.'; end if;
    select coalesce(b.gst_registered, false) into gst_on from public.businesses b where b.id = new.business_id;
    new.fee_amount := round(new.sale_price * new.fee_percent / 100, 2);
    new.gst_amount := case when gst_on then round(new.fee_amount / 11, 2) else 0 end;
    if new.settled_at is null then new.settled_at := now(); end if;
    if new.settlement_date is null then new.settlement_date := (now() at time zone 'Australia/Brisbane')::date; end if;
  else
    if tg_op = 'UPDATE' and old.stage = 'settled'
       and exists (select 1 from public.re_commissions c where c.listing_id = new.id and c.status <> 'ready') then
      raise exception 'The agent''s commission for this sale is already being paid, so it has to stay settled.';
    end if;
    new.fee_amount := null;
    new.gst_amount := null;
    new.settled_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.re_listing_settle() from public, anon, authenticated;
drop trigger if exists re_listings_settle on public.re_listings;
create trigger re_listings_settle before insert or update on public.re_listings
  for each row execute function private.re_listing_settle();

-- After it settles: the agent's commission (agencies with an agent on the listing).
create or replace function private.re_listing_commission()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ag public.re_agents;
  st public.re_settings;
  agent_part numeric;
begin
  select * into st from public.re_settings where business_id = new.business_id;
  if new.stage = 'settled' and new.agent_id is not null and coalesce(st.mode, 'solo') = 'agency' then
    select * into ag from public.re_agents where id = new.agent_id;
    agent_part := round(new.fee_amount * ag.split_percent / 100, 2);
    insert into public.re_commissions (business_id, listing_id, agent_id, pay_type, sale_price, fee_amount, split_percent, agent_amount, agency_amount)
    values (new.business_id, new.id, ag.id, ag.pay_type, new.sale_price, new.fee_amount, ag.split_percent, agent_part, new.fee_amount - agent_part)
    on conflict (listing_id) do update set
      agent_id = excluded.agent_id, pay_type = excluded.pay_type, sale_price = excluded.sale_price, fee_amount = excluded.fee_amount,
      split_percent = excluded.split_percent, agent_amount = excluded.agent_amount, agency_amount = excluded.agency_amount, updated_at = now()
    where public.re_commissions.status = 'ready';
  else
    -- No longer settled (or no agent): a commission not paid yet goes.
    delete from public.re_commissions where listing_id = new.id and status = 'ready';
  end if;
  return new;
end;
$$;
revoke all on function private.re_listing_commission() from public, anon, authenticated;
drop trigger if exists re_listings_commission on public.re_listings;
create trigger re_listings_commission after insert or update of stage, sale_price, fee_percent, agent_id on public.re_listings
  for each row execute function private.re_listing_commission();

-- ---------------------------------------------------------------------
-- Leads: the next follow-up is worked out after each contact
-- ---------------------------------------------------------------------
create or replace function private.re_lead_follow_up()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status in ('won', 'lost') then
    new.next_follow_up := null;
  elsif tg_op = 'INSERT' and new.next_follow_up is null then
    new.next_follow_up := (now() at time zone 'Australia/Brisbane')::date;
  elsif tg_op = 'UPDATE' and new.last_contacted_at is distinct from old.last_contacted_at and new.last_contacted_at is not null
        and new.next_follow_up is not distinct from old.next_follow_up then
    new.next_follow_up := (new.last_contacted_at at time zone 'Australia/Brisbane')::date + new.follow_up_days;
  end if;
  return new;
end;
$$;
drop trigger if exists re_leads_follow_up on public.re_leads;
create trigger re_leads_follow_up before insert or update on public.re_leads
  for each row execute function private.re_lead_follow_up();

-- Every morning: "Leads to call today" for the owner (the agent app will get its own later).
create or replace function private.send_re_lead_reminders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  today date := (now() at time zone 'Australia/Brisbane')::date;
  sent int := 0;
begin
  for r in
    select l.business_id, b.owner_id, count(*) as due, string_agg(l.name, ', ' order by l.next_follow_up, l.name) as names
    from public.re_leads l join public.businesses b on b.id = l.business_id
    where b.system_type = 'realestate' and l.status not in ('won', 'lost') and l.next_follow_up <= today
      and (l.reminder_sent_on is null or l.reminder_sent_on < today)
    group by l.business_id, b.owner_id
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (r.business_id, r.owner_id, 'owner', 're_lead_follow_up',
      r.due || ' lead' || case when r.due = 1 then '' else 's' end || ' to call today',
      'Follow up: ' || left(r.names, 180) || '. Open Leads to call or email them.');
    update public.re_leads set reminder_sent_on = today
    where business_id = r.business_id and status not in ('won', 'lost') and next_follow_up <= today;
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function private.send_re_lead_reminders() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from cron.job where jobname = 're-lead-reminders') then
    perform cron.unschedule('re-lead-reminders');
  end if;
  -- 7:30 am Brisbane time (21:30 UTC).
  perform cron.schedule('re-lead-reminders', '30 21 * * *', 'select private.send_re_lead_reminders()');
end;
$$;

-- ---------------------------------------------------------------------
-- GST: settled agency fees count as GST collected. The latest version (from
-- 20261209000000_leisure.sql) with the "fees" part added; nothing else changed.
-- ---------------------------------------------------------------------
create or replace function private.gst_items(bid uuid, q date)
returns table (
  kind text,        -- 'sale' (GST collected) or 'expense' (GST credit)
  source text,      -- 'invoice', 'receipt', 'bank', 'expense', 'booking', 'sale'
  ref_id uuid,
  day date,
  description text,
  amount numeric,   -- the full amount (incl. GST)
  gst numeric,      -- the GST counted (0 when not claimable yet)
  note text         -- '', 'estimated' or 'needs receipt'
)
language sql stable set search_path = '' as $$
  with bounds as (select q as s, (q + interval '3 months')::date as e),
  no_gst as (select unnest(array['Income', 'Transfers', 'Wages & super', 'Wages', 'Tax', 'Bank fees']) as category),
  -- GST collected: invoices paid in the quarter.
  sales(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'sale'::text, 'invoice'::text, d.id, (d.paid_at at time zone 'Australia/Brisbane')::date,
      coalesce(nullif(d.number, ''), 'Invoice') || coalesce(' · ' || nullif(d.client ->> 'name', ''), ''),
      private.doc_gst(d.items, 1) + d.gst_amount, -- subtotal + GST
      d.gst_amount, ''::text
    from public.sales_docs d, bounds b
    where d.business_id = bid and d.kind = 'invoice' and d.status = 'Paid' and d.paid_at is not null
      and (d.paid_at at time zone 'Australia/Brisbane')::date >= b.s
      and (d.paid_at at time zone 'Australia/Brisbane')::date < b.e
      and d.gst_amount > 0
  ),
  -- Receipts: the GST printed on them, dated by what they're linked to.
  receipts(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'expense'::text, 'receipt'::text, r.id,
      coalesce(t.date, x.date, r.receipt_date, (r.created_at at time zone 'Australia/Brisbane')::date),
      coalesce(nullif(r.supplier, ''), 'Receipt'), coalesce(r.total, 0), coalesce(r.gst, 0), ''::text
    from public.receipts r
    left join public.bank_transactions t on t.id = r.bank_transaction_id
    left join public.expenses x on x.id = r.expense_id
    where r.business_id = bid and r.status = 'ready' and coalesce(r.gst, 0) > 0
  ),
  -- Bank purchases with no receipt.
  bank(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'expense'::text, 'bank'::text, t.id, t.date, coalesce(nullif(t.merchant, ''), t.description), -t.amount,
      case when -t.amount <= 82.50 then round(-t.amount / 11, 2) else 0 end,
      case when -t.amount <= 82.50 then 'estimated' else 'needs receipt' end
    from public.bank_transactions t, bounds b
    where t.business_id = bid and t.amount < 0 and t.date >= b.s and t.date < b.e
      and t.category not in (select category from no_gst)
      and not exists (select 1 from public.receipts r where r.bank_transaction_id = t.id and r.status = 'ready' and coalesce(r.gst, 0) > 0)
  ),
  -- Expenses typed in by the owner, with no receipt. Their own GST when
  -- recorded; otherwise 1/11 up to $82.50 as before. An expense that IS a bank
  -- transaction is already counted above, so it's left out here.
  typed(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'expense'::text, 'expense'::text, x.id, x.date, coalesce(nullif(x.description, ''), x.category), x.amount,
      case when x.gst is not null then x.gst when x.amount <= 82.50 then round(x.amount / 11, 2) else 0 end,
      case when x.gst is not null then '' when x.amount <= 82.50 then 'estimated' else 'needs receipt' end
    from public.expenses x, bounds b
    where x.business_id = bid and x.date >= b.s and x.date < b.e
      and x.transaction_id is null
      and x.category not in (select category from no_gst)
      and not exists (select 1 from public.receipts r where r.expense_id = x.id and r.status = 'ready' and coalesce(r.gst, 0) > 0)
  ),
  -- NexGain Bookings: appointments that have happened (or were marked Completed),
  -- dated by the appointment in the business's own time zone. Prices include GST.
  -- Only booking businesses have bookings, so this adds nothing for anyone else.
  booked(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'sale'::text, 'booking'::text, k.id, (k.starts_at at time zone z.timezone)::date,
      k.service_name || ' · ' || k.customer_name, k.price, round(k.price / 11, 2), ''::text
    from public.bookings k, bounds b, public.businesses z
    where k.business_id = bid and z.id = bid and k.price > 0
      and (k.status = 'completed' or (k.status = 'confirmed' and k.ends_at <= now()))
      and (k.starts_at at time zone z.timezone)::date >= b.s
      and (k.starts_at at time zone z.timezone)::date < b.e
  ),
  -- NexGain Retail: sales (and returns, as negatives) in the quarter, dated in the
  -- business's own time zone, with the GST worked out when each was made.
  -- Only retail businesses have sales, so this adds nothing for anyone else.
  sold(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'sale'::text, 'sale'::text, sl.id, (sl.sold_at at time zone z.timezone)::date,
      case when sl.quantity < 0 then 'Return · ' else '' end || sl.item_name || ' × ' || abs(sl.quantity),
      sl.total, sl.gst, ''::text
    from public.sales sl, bounds b, public.businesses z
    where sl.business_id = bid and z.id = bid and sl.gst <> 0
      and (sl.sold_at at time zone z.timezone)::date >= b.s
      and (sl.sold_at at time zone z.timezone)::date < b.e
  ),
  -- NexGain Hospitality: sales recorded in the app (Record sale, End of day),
  -- and later POS / Stripe / online sales (same table), dated in the business's
  -- own time zone. Menu prices include GST, so the GST is 1/11 of each sale.
  -- Only GST-registered hospitality businesses, so this adds nothing for anyone
  -- else. (Invoices are counted above, once.)
  menu(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'sale'::text, 'sale'::text, ms.id, (ms.sold_at at time zone z.timezone)::date,
      case ms.source when 'day' then 'End of day sales' when 'import' then 'Imported sales'
        when 'pos' then 'Card machine sales' when 'stripe' then 'Card sales' when 'online' then 'Online orders' else 'Sale' end
        || coalesce(' · ' || nullif(ms.note, ''), ''),
      ms.total, round(ms.total / 11, 2), ''::text
    from public.menu_sales ms, bounds b, public.businesses z
    where ms.business_id = bid and z.id = bid and z.system_type in ('hospitality', 'leisure') and z.gst_registered and ms.total > 0
      and (ms.sold_at at time zone z.timezone)::date >= b.s
      and (ms.sold_at at time zone z.timezone)::date < b.e
  ),
  -- NexGain Real Estate: agency fees on settled sales, dated by the settlement
  -- day. The fee includes GST, so its GST (1/11) is saved on the listing when it
  -- settles (only for GST-registered agencies). Adds nothing for anyone else.
  fees(kind, source, ref_id, day, description, amount, gst, note) as (
    select 'sale'::text, 'fee'::text, l.id, coalesce(l.settlement_date, (l.settled_at at time zone z.timezone)::date),
      'Agency fee · ' || l.address, l.fee_amount, l.gst_amount, ''::text
    from public.re_listings l, bounds b, public.businesses z
    where l.business_id = bid and z.id = bid and l.stage = 'settled' and coalesce(l.gst_amount, 0) > 0
      and coalesce(l.settlement_date, (l.settled_at at time zone z.timezone)::date) >= b.s
      and coalesce(l.settlement_date, (l.settled_at at time zone z.timezone)::date) < b.e
  )
  select * from sales
  union all select r.* from receipts r, bounds b where r.day >= b.s and r.day < b.e
  union all select * from bank
  union all select * from typed
  union all select * from booked
  union all select * from sold
  union all select * from menu
  union all select * from fees;
$$;
revoke all on function private.gst_items(uuid, date) from public, anon, authenticated;
