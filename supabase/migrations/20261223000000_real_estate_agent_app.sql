-- =====================================================================
-- NexGain Real Estate (System 6): the agent app (agencies with staff).
--
-- Adds to the Real Estate tables (nothing in the other systems changes):
--   re_settings     the commission-only minimum earnings test amount (editable).
--   re_agents       pay types: retainer (salary/wage + commission), wage only,
--                   commission-only employee, ABN contractor; retainer "on top"
--                   or "draw"; tiered splits; property manager bonuses; the
--                   commission-only checklist (licence, experience, agreement).
--   re_listings     sale or lease; land size, description, photos; contract
--                   date; For lease / Leased with weekly rent and lease dates;
--                   the agency fee as a % or a flat $; a second (selling) agent
--                   and the % of the commission they get.
--   re_events       Settlement type; groups through an open home. Agents add,
--                   edit and delete their own appointments.
--   re_commissions  one row per agent per sale (listing + selling agent) and
--                   property manager bonuses. Commission is PAYABLE ON
--                   SETTLEMENT: "pending" (sold, owed) until the settlement
--                   date, then "ready" (to approve for payroll / invoice).
--   Agents are set up automatically when they join (and existing staff now);
--                   at sign-up they pick their role and pay type (the owner checks it).
--   Real estate licences (the staff member's qualifications): a reminder to
--   the agent and the owner 30 days before one expires.
--   Listing photos: private storage, the agency's folder.
--
-- Needs 20261221000000_real_estate.sql and 20261222000000_real_estate_agent_listings.sql first.
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Settings: the commission-only minimum earnings test (per year, editable)
-- ---------------------------------------------------------------------
alter table public.re_settings add column if not exists co_min_annual numeric(12, 2) check (co_min_annual is null or co_min_annual >= 0);

-- ---------------------------------------------------------------------
-- Agents: pay types and commission settings
-- ---------------------------------------------------------------------
alter table public.re_agents drop constraint if exists re_agents_pay_type_check;
alter table public.re_agents add constraint re_agents_pay_type_check
  -- 'retainer'   = salary / wage + commission (payroll + super)
  -- 'wage'       = salary / wage only, e.g. property managers and admin (payroll, the usual rules)
  -- 'commission' = commission-only EMPLOYEE (payroll, super and leave on commission)
  -- 'contractor' = commission-only ABN contractor (invoices; no payroll, super or leave)
  check (pay_type in ('retainer', 'wage', 'commission', 'contractor'));
alter table public.re_agents
  -- Retainer agents: commission paid on top of the retainer, or the retainer offset against it ("draw").
  add column if not exists retainer_mode text not null default 'on_top' check (retainer_mode in ('on_top', 'draw')),
  -- Tiered split: [{"from": 300000, "percent": 50}] = 50% once their agency fees this financial year pass $300,000.
  add column if not exists tiers jsonb not null default '[]',
  -- Property managers: a fixed bonus for each new lease / new management signed.
  add column if not exists lease_bonus numeric(10, 2) not null default 0 check (lease_bonus >= 0),
  add column if not exists management_bonus numeric(10, 2) not null default 0 check (management_bonus >= 0),
  -- Commission-only employees: what the owner confirmed (Real Estate Industry Award).
  add column if not exists co_licence_ok boolean not null default false,
  add column if not exists co_experience_ok boolean not null default false,
  add column if not exists co_agreement_ok boolean not null default false,
  add column if not exists co_agreement_path text,
  add column if not exists co_confirmed_at timestamptz,
  -- Set by the agent at sign-up (the owner checks and confirms the pay setup).
  add column if not exists needs_review boolean not null default false;

-- ---------------------------------------------------------------------
-- Listings: sale or lease, more details, flat fees, a second agent
-- ---------------------------------------------------------------------
alter table public.re_listings drop constraint if exists re_listings_stage_check;
alter table public.re_listings add constraint re_listings_stage_check
  -- listed = "For sale", settling = "Under contract", settled = "Sold".
  check (stage in ('appraisal', 'listed', 'under_offer', 'settling', 'settled', 'for_lease', 'leased', 'withdrawn'));
alter table public.re_listings
  add column if not exists listing_type text not null default 'sale' check (listing_type in ('sale', 'lease')),
  add column if not exists land_size text not null default '',
  add column if not exists description text not null default '',
  -- Storage paths in the re-listing-photos bucket: <business id>/<listing id>/<file>.
  add column if not exists photos jsonb not null default '[]',
  add column if not exists contract_date date,
  add column if not exists weekly_rent numeric(10, 2) check (weekly_rent is null or weekly_rent >= 0),
  add column if not exists lease_start date,
  add column if not exists lease_end date,
  add column if not exists fee_type text not null default 'percent' check (fee_type in ('percent', 'flat')),
  add column if not exists fee_flat numeric(12, 2) check (fee_flat is null or fee_flat >= 0),
  add column if not exists second_agent_id uuid references public.re_agents (id) on delete set null,
  -- The second (selling) agent's % of the agents' commission on this sale.
  add column if not exists second_agent_share numeric(5, 2) not null default 50 check (second_agent_share between 0 and 100);

-- A second agent shares the listing: they can see it too (only the listing agent edits it).
drop policy if exists "agent reads own re_listings" on public.re_listings;
create policy "agent reads own re_listings" on public.re_listings for select to authenticated
  using (agent_id in (select private.my_re_agent_ids()) or second_agent_id in (select private.my_re_agent_ids()));

-- The second agent must be one of this agency's agents; an agent can't change it to someone else's... but can name a colleague.
create or replace function private.re_listing_second_agent_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.second_agent_id is not null and not exists (select 1 from public.re_agents a where a.id = new.second_agent_id and a.business_id = new.business_id) then
    raise exception 'That agent isn''t part of this business.';
  end if;
  if new.second_agent_id = new.agent_id then new.second_agent_id := null; end if;
  if new.listing_type = 'lease' and new.stage in ('listed', 'under_offer', 'settling', 'settled') then
    raise exception 'A rental listing is For lease or Leased.';
  end if;
  if new.listing_type = 'sale' and new.stage in ('for_lease', 'leased') then
    raise exception 'A sale listing can''t be For lease or Leased. Change it to a lease listing.';
  end if;
  return new;
end;
$$;
revoke all on function private.re_listing_second_agent_guard() from public, anon, authenticated;
drop trigger if exists re_listings_second_agent on public.re_listings;
create trigger re_listings_second_agent before insert or update on public.re_listings
  for each row execute function private.re_listing_second_agent_guard();

-- The fee: a % of the sale price or a flat $ (GST included either way).
create or replace function private.re_listing_settle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  st public.re_settings;
  gst_on boolean;
begin
  select * into st from public.re_settings where business_id = new.business_id;
  if new.fee_percent is null then new.fee_percent := coalesce(st.default_fee_percent, 2.2); end if;
  if tg_op = 'UPDATE' and old.stage = 'settled' and new.stage = 'settled' then
    if (new.sale_price, new.fee_percent, new.fee_type, new.fee_flat) is distinct from (old.sale_price, old.fee_percent, old.fee_type, old.fee_flat)
       and exists (select 1 from public.re_commissions c where c.listing_id = new.id and c.status not in ('pending', 'ready')) then
      raise exception 'The agent''s commission for this sale is already being paid, so the price and fee can''t change.';
    end if;
  end if;
  if new.stage = 'settled' then
    if new.sale_price is null then raise exception 'Enter the sale price to mark it as sold.'; end if;
    if new.fee_type = 'flat' and new.fee_flat is null then raise exception 'Enter the agency fee (a flat $ amount).'; end if;
    select coalesce(b.gst_registered, false) into gst_on from public.businesses b where b.id = new.business_id;
    new.fee_amount := case when new.fee_type = 'flat' then round(new.fee_flat, 2) else round(new.sale_price * new.fee_percent / 100, 2) end;
    new.gst_amount := case when gst_on then round(new.fee_amount / 11, 2) else 0 end;
    if new.settled_at is null then new.settled_at := now(); end if;
    if new.settlement_date is null then new.settlement_date := (now() at time zone 'Australia/Brisbane')::date; end if;
  else
    if tg_op = 'UPDATE' and old.stage = 'settled'
       and exists (select 1 from public.re_commissions c where c.listing_id = new.id and c.status not in ('pending', 'ready')) then
      raise exception 'The agent''s commission for this sale is already being paid, so it has to stay sold.';
    end if;
    new.fee_amount := null;
    new.gst_amount := null;
    new.settled_at := null;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Appointments: Settlement, groups through an open home; agents manage their own
-- ---------------------------------------------------------------------
alter table public.re_events drop constraint if exists re_events_kind_check;
alter table public.re_events add constraint re_events_kind_check
  check (kind in ('open_home', 'inspection', 'appraisal', 'auction', 'settlement', 'call', 'meeting', 'other'));
alter table public.re_events add column if not exists groups_count int check (groups_count is null or groups_count between 0 and 1000);

drop policy if exists "agent adds own re_events" on public.re_events;
create policy "agent adds own re_events" on public.re_events for insert to authenticated
  with check (agent_id in (select private.my_re_agent_ids()) and business_id = public.my_employee_business_id());
drop policy if exists "agent updates own re_events" on public.re_events;
create policy "agent updates own re_events" on public.re_events for update to authenticated
  using (agent_id in (select private.my_re_agent_ids())) with check (agent_id in (select private.my_re_agent_ids()));
drop policy if exists "agent deletes own re_events" on public.re_events;
create policy "agent deletes own re_events" on public.re_events for delete to authenticated
  using (agent_id in (select private.my_re_agent_ids()));

-- An agent's open home / inspection / auction must be at one of their own listings.
create or replace function private.re_event_agent_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_business_owner(new.business_id) then return new; end if;
  if new.listing_id is not null and not exists (
    select 1 from public.re_listings l where l.id = new.listing_id and (l.agent_id = new.agent_id or l.second_agent_id = new.agent_id)
  ) then
    raise exception 'Choose one of your own listings.';
  end if;
  if new.kind in ('open_home', 'inspection', 'auction') and new.listing_id is null then
    raise exception 'Choose the listing for this appointment.';
  end if;
  return new;
end;
$$;
revoke all on function private.re_event_agent_guard() from public, anon, authenticated;
drop trigger if exists re_events_agent_guard on public.re_events;
create trigger re_events_agent_guard before insert or update on public.re_events
  for each row execute function private.re_event_agent_guard();

-- ---------------------------------------------------------------------
-- Commission: one row per agent per sale, bonuses, payable on settlement
-- ---------------------------------------------------------------------
alter table public.re_commissions drop constraint if exists re_commissions_listing_id_key;
alter table public.re_commissions alter column listing_id drop not null;
alter table public.re_commissions
  add column if not exists rental_id uuid references public.re_rentals (id) on delete cascade,
  add column if not exists kind text not null default 'sale' check (kind in ('sale', 'lease_bonus', 'management_bonus')),
  add column if not exists agent_role text not null default 'listing' check (agent_role in ('listing', 'selling', 'bonus')),
  -- What it's for, e.g. 'sale:<listing>:listing', 'sale:<listing>:selling', 'lease:<listing>', 'mgmt:<rental>'.
  add column if not exists source_key text,
  -- When it becomes payable (the settlement date for a sale).
  add column if not exists payable_on date;
update public.re_commissions set source_key = 'sale:' || listing_id || ':listing' where source_key is null and listing_id is not null;
alter table public.re_commissions alter column source_key set not null;
create unique index if not exists re_commissions_source on public.re_commissions (source_key);
alter table public.re_commissions drop constraint if exists re_commissions_status_check;
alter table public.re_commissions add constraint re_commissions_status_check
  -- pending = sold, owed once it settles; ready = payable (approve for payroll / invoice).
  check (status in ('pending', 'ready', 'in_payroll', 'invoiced', 'paid'));
alter table public.re_commissions drop constraint if exists re_commissions_pay_type_check;
alter table public.re_commissions add constraint re_commissions_pay_type_check
  check (pay_type in ('retainer', 'wage', 'commission', 'contractor'));
-- A second agent sees the commission rows that are theirs (already: agent_id in mine).

/** The agent's split for a sale: their tier once their agency fees this financial year pass it. */
create or replace function private.re_split_for(p_agent uuid, p_listing uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  ag public.re_agents;
  fy_month int;
  today date := (now() at time zone 'Australia/Brisbane')::date;
  fy_start date;
  billings numeric;
  tier numeric;
begin
  select * into ag from public.re_agents where id = p_agent;
  if ag.id is null then return 0; end if;
  if jsonb_typeof(ag.tiers) <> 'array' or jsonb_array_length(ag.tiers) = 0 then return ag.split_percent; end if;
  select coalesce(b.financial_year_start_month, 7) into fy_month from public.businesses b where b.id = ag.business_id;
  fy_start := make_date(extract(year from today)::int - case when extract(month from today) < fy_month then 1 else 0 end, fy_month, 1);
  select coalesce(sum(l.fee_amount), 0) into billings from public.re_listings l
  where (l.agent_id = p_agent or l.second_agent_id = p_agent) and l.stage = 'settled' and l.id <> p_listing
    and coalesce(l.settlement_date, (l.settled_at at time zone 'Australia/Brisbane')::date) >= fy_start;
  select max((t ->> 'percent')::numeric) into tier from jsonb_array_elements(ag.tiers) t
  where (t ->> 'from')::numeric <= billings and (t ->> 'percent') is not null;
  return greatest(ag.split_percent, coalesce(tier, 0));
end;
$$;
revoke all on function private.re_split_for(uuid, uuid) from public, anon, authenticated;

/** Adds or updates one commission row (never one that's already being paid). */
create or replace function private.re_put_commission(
  p_business uuid, p_key text, p_kind text, p_role text, p_listing uuid, p_rental uuid, p_agent uuid,
  p_sale numeric, p_fee numeric, p_split numeric, p_amount numeric, p_agency numeric, p_payable date
) returns void language plpgsql security definer set search_path = '' as $$
declare
  ag public.re_agents;
  st text;
begin
  select * into ag from public.re_agents where id = p_agent;
  st := case when p_payable is null or p_payable <= (now() at time zone 'Australia/Brisbane')::date then 'ready' else 'pending' end;
  insert into public.re_commissions (business_id, source_key, kind, agent_role, listing_id, rental_id, agent_id, pay_type, sale_price, fee_amount, split_percent, agent_amount, agency_amount, status, payable_on)
  values (p_business, p_key, p_kind, p_role, p_listing, p_rental, p_agent, ag.pay_type, coalesce(p_sale, 0), coalesce(p_fee, 0), coalesce(p_split, 0), p_amount, coalesce(p_agency, 0), st, p_payable)
  on conflict (source_key) do update set
    agent_id = excluded.agent_id, pay_type = excluded.pay_type, sale_price = excluded.sale_price, fee_amount = excluded.fee_amount,
    split_percent = excluded.split_percent, agent_amount = excluded.agent_amount, agency_amount = excluded.agency_amount,
    status = excluded.status, payable_on = excluded.payable_on, updated_at = now()
  where public.re_commissions.status in ('pending', 'ready');
end;
$$;
revoke all on function private.re_put_commission(uuid, text, text, text, uuid, uuid, uuid, numeric, numeric, numeric, numeric, numeric, date) from public, anon, authenticated;

-- After a sale (Sold) or a lease (Leased): the agents' commission and bonuses.
create or replace function private.re_listing_commission()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  st public.re_settings;
  ag public.re_agents;
  pct numeric;
  pool numeric;
  second_part numeric := 0;
begin
  select * into st from public.re_settings where business_id = new.business_id;
  if coalesce(st.mode, 'solo') <> 'agency' then
    delete from public.re_commissions where listing_id = new.id and status in ('pending', 'ready');
    return new;
  end if;

  if new.stage = 'settled' and new.agent_id is not null then
    pct := private.re_split_for(new.agent_id, new.id);
    pool := round(new.fee_amount * pct / 100, 2);
    if new.second_agent_id is not null then second_part := round(pool * new.second_agent_share / 100, 2); end if;
    perform private.re_put_commission(new.business_id, 'sale:' || new.id || ':listing', 'sale', 'listing', new.id, null, new.agent_id,
      new.sale_price, new.fee_amount, pct, pool - second_part, new.fee_amount - pool, new.settlement_date);
    if new.second_agent_id is not null then
      perform private.re_put_commission(new.business_id, 'sale:' || new.id || ':selling', 'sale', 'selling', new.id, null, new.second_agent_id,
        new.sale_price, new.fee_amount, pct, second_part, 0, new.settlement_date);
    else
      delete from public.re_commissions where source_key = 'sale:' || new.id || ':selling' and status in ('pending', 'ready');
    end if;
  else
    delete from public.re_commissions where listing_id = new.id and kind = 'sale' and status in ('pending', 'ready');
  end if;

  -- Property managers: a fixed bonus when a rental listing is Leased.
  if new.stage = 'leased' and new.agent_id is not null then
    select * into ag from public.re_agents where id = new.agent_id;
    if ag.lease_bonus > 0 then
      perform private.re_put_commission(new.business_id, 'lease:' || new.id, 'lease_bonus', 'bonus', new.id, null, ag.id,
        0, 0, 0, ag.lease_bonus, 0, null);
    end if;
  else
    delete from public.re_commissions where source_key = 'lease:' || new.id and status in ('pending', 'ready');
  end if;
  return new;
end;
$$;
drop trigger if exists re_listings_commission on public.re_listings;
create trigger re_listings_commission after insert or update of stage, sale_price, fee_percent, fee_type, fee_flat, agent_id, second_agent_id, second_agent_share, settlement_date on public.re_listings
  for each row execute function private.re_listing_commission();

-- Property managers: a fixed bonus for each new management (a rental added with them on it).
create or replace function private.re_rental_bonus()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ag public.re_agents;
begin
  if new.agent_id is null then return new; end if;
  if not exists (select 1 from public.re_settings s where s.business_id = new.business_id and s.mode = 'agency') then return new; end if;
  select * into ag from public.re_agents where id = new.agent_id;
  if ag.management_bonus > 0 then
    perform private.re_put_commission(new.business_id, 'mgmt:' || new.id, 'management_bonus', 'bonus', null, new.id, ag.id,
      0, 0, 0, ag.management_bonus, 0, null);
  end if;
  return new;
end;
$$;
revoke all on function private.re_rental_bonus() from public, anon, authenticated;
drop trigger if exists re_rentals_bonus on public.re_rentals;
create trigger re_rentals_bonus after insert on public.re_rentals
  for each row execute function private.re_rental_bonus();

-- ABN contractors: mark their own payable commission as invoiced when they add it to an invoice.
create or replace function public.re_mark_my_commission_invoiced(p_ids uuid[])
returns int language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.re_commissions c set status = 'invoiced', updated_at = now()
  where c.id = any (p_ids) and c.status = 'ready' and c.agent_id in (select private.my_re_agent_ids());
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.re_mark_my_commission_invoiced(uuid[]) from public, anon;
grant execute on function public.re_mark_my_commission_invoiced(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- Agents are set up automatically: everyone who joins a real estate business
-- becomes an agent straight away (their listings, schedule and commission
-- work at once), linked to the owner's agent card if the owner already added
-- them with the same email. At sign-up they choose their role and pay type;
-- the owner gets a notification to check it ("Check pay" on the Agents page).
-- ---------------------------------------------------------------------

/** A sensible starting pay type from what they entered (the owner confirms it). */
create or replace function private.re_default_pay_type(p_employment text, p_position text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_employment = 'Contractor' then 'contractor'
    when coalesce(p_position, '') ~* '(property manager|admin|reception|assistant|associate)' then 'wage'
    else 'retainer'
  end;
$$;
revoke all on function private.re_default_pay_type(text, text) from public, anon, authenticated;

/** Makes sure this staff member has an agent record (returns its id). */
create or replace function private.re_ensure_agent(p_employee uuid, p_role text, p_pay_type text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me public.employees;
  st public.re_settings;
  existing uuid;
  created boolean := false;
  owner uuid;
begin
  select * into me from public.employees where id = p_employee;
  if me.id is null then return null; end if;
  if not exists (select 1 from public.businesses b where b.id = me.business_id and b.system_type = 'realestate') then return null; end if;
  select * into st from public.re_settings where business_id = me.business_id;

  select id into existing from public.re_agents where employee_id = me.id;
  if existing is null then
    -- The owner may already have added them on the Agents page (same email): link that one.
    select id into existing from public.re_agents
    where business_id = me.business_id and employee_id is null and email <> '' and lower(email) = lower(coalesce(me.email, ''))
    order by created_at limit 1;
    if existing is not null then
      update public.re_agents set employee_id = me.id where id = existing;
    else
      insert into public.re_agents (business_id, employee_id, name, email, phone, role, pay_type, split_percent, needs_review)
      values (me.business_id, me.id, left(coalesce(nullif(btrim(me.full_name), ''), 'Agent'), 100), coalesce(me.email, ''), coalesce(me.phone, ''),
        coalesce(nullif(btrim(p_role), ''), nullif(btrim(me.position), ''), 'Sales Agent'),
        coalesce(p_pay_type, private.re_default_pay_type(me.employment_type, me.position)),
        coalesce(st.default_split_percent, 40), true)
      returning id into existing;
      created := true;
    end if;
  end if;

  if created then
    select b.owner_id into owner from public.businesses b where b.id = me.business_id;
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (me.business_id, owner, 'owner', 're_listing',
      coalesce(nullif(btrim(me.full_name), ''), 'A new agent') || ' joined your agency',
      'They’re set up as an agent and can add listings straight away. Open Agents to check their pay type and commission split.');
  end if;
  return existing;
end;
$$;
revoke all on function private.re_ensure_agent(uuid, text, text) from public, anon, authenticated;

-- New staff in a real estate business: an agent straight away.
create or replace function private.re_employee_joined()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.re_ensure_agent(new.id, null, null);
  return new;
end;
$$;
revoke all on function private.re_employee_joined() from public, anon, authenticated;
drop trigger if exists re_employee_joined on public.employees;
create trigger re_employee_joined after insert on public.employees
  for each row execute function private.re_employee_joined();

-- Sign-up: the role and pay type they chose. Until the owner has checked it
-- ("Check pay"), their own choice replaces the starting guess.
create or replace function public.re_register_me(p_role text, p_pay_type text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_employee_id();
  agent uuid;
begin
  if me is null then raise exception 'Join your agency first.'; end if;
  if p_pay_type not in ('retainer', 'wage', 'commission', 'contractor') then raise exception 'Choose how you''re paid.'; end if;
  agent := private.re_ensure_agent(me, p_role, p_pay_type);
  if agent is not null then
    update public.re_agents
    set role = coalesce(nullif(btrim(p_role), ''), role), pay_type = p_pay_type
    where id = agent and needs_review;
  end if;
  return agent;
end;
$$;
revoke all on function public.re_register_me(text, text) from public, anon;
grant execute on function public.re_register_me(text, text) to authenticated;

-- Staff who joined before this update: set them up as agents now.
do $$
declare
  e record;
begin
  for e in
    select emp.id from public.employees emp
    join public.businesses b on b.id = emp.business_id and b.system_type = 'realestate'
    where emp.deleted_at is null and not exists (select 1 from public.re_agents a where a.employee_id = emp.id)
  loop
    perform private.re_ensure_agent(e.id, null, null);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Every morning: commission that settled today becomes payable, and licence reminders
-- ---------------------------------------------------------------------
create table if not exists public.re_licence_reminders (
  qualification_id uuid not null references public.employee_qualifications (id) on delete cascade,
  expiry_date date not null,
  sent_at timestamptz not null default now(),
  primary key (qualification_id, expiry_date)
);
alter table public.re_licence_reminders enable row level security;
revoke all on public.re_licence_reminders from anon, authenticated;

create or replace function private.re_daily()
returns int language plpgsql security definer set search_path = '' as $$
declare
  r record;
  today date := (now() at time zone 'Australia/Brisbane')::date;
  n int := 0;
begin
  -- Settled: "Owed – pending settlement" becomes payable.
  for r in
    update public.re_commissions c set status = 'ready', updated_at = now()
    where c.status = 'pending' and c.payable_on is not null and c.payable_on <= today
    returning c.business_id, c.agent_id, c.agent_amount, c.listing_id
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    select r.business_id, b.owner_id, 'owner', 're_listing', 'Commission now payable',
      coalesce(a.name, 'An agent') || '’s commission of $' || to_char(r.agent_amount, 'FM999,999,990.00') || ' on '
        || coalesce(l.address, 'a sale') || ' is payable (it settled). Approve it on the Payroll page or Agents page.'
    from public.businesses b
    left join public.re_agents a on a.id = r.agent_id
    left join public.re_listings l on l.id = r.listing_id
    where b.id = r.business_id;
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    select r.business_id, e.user_id, 'employee', 're_commission', 'Your commission is payable',
      coalesce(l.address, 'Your sale') || ' has settled: $' || to_char(r.agent_amount, 'FM999,999,990.00') || ' is now payable.'
    from public.re_agents a join public.employees e on e.id = a.employee_id
    left join public.re_listings l on l.id = r.listing_id
    where a.id = r.agent_id and e.user_id is not null;
    n := n + 1;
  end loop;

  -- Real estate licences expiring in 30 days or less (once per expiry date): the agent and the owner.
  for r in
    select q.id, q.expiry_date, q.name, q.business_id, e.user_id, btrim(coalesce(e.full_name, '')) as who, b.owner_id
    from public.employee_qualifications q
    join public.employees e on e.id = q.employee_id
    join public.businesses b on b.id = q.business_id
    where b.system_type = 'realestate' and q.name ilike 'real estate licence%'
      and q.expiry_date is not null and q.expiry_date between today and today + 30
      and not exists (select 1 from public.re_licence_reminders x where x.qualification_id = q.id and x.expiry_date = q.expiry_date)
  loop
    insert into public.re_licence_reminders (qualification_id, expiry_date) values (r.id, r.expiry_date) on conflict do nothing;
    if r.user_id is not null then
      insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
      values (r.business_id, r.user_id, 'employee', 'document_added', 'Your licence expires soon',
        'Your ' || r.name || ' expires on ' || to_char(r.expiry_date, 'FMDD Mon YYYY') || '. Renew it, then update it in Profile.');
    end if;
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (r.business_id, r.owner_id, 'owner', 're_listing', r.who || '’s licence expires soon',
      r.who || '’s ' || r.name || ' expires on ' || to_char(r.expiry_date, 'FMDD Mon YYYY') || '.');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function private.re_daily() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from cron.job where jobname = 're-daily') then
    perform cron.unschedule('re-daily');
  end if;
  -- 6:00am Brisbane time.
  perform cron.schedule('re-daily', '0 20 * * *', 'select private.re_daily()');
end;
$$;

-- ---------------------------------------------------------------------
-- Listing photos: <business id>/<listing id>/<file>; the owner and the agency's agents
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('re-listing-photos', 're-listing-photos', false) on conflict (id) do nothing;
create or replace function private.re_photo_folder_ok(p_business text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.owns_business_folder(p_business)
      or exists (select 1 from public.re_agents a where a.business_id::text = p_business and a.active and a.employee_id = public.my_employee_id());
$$;
revoke all on function private.re_photo_folder_ok(text) from public, anon;
grant execute on function private.re_photo_folder_ok(text) to authenticated;
drop policy if exists "re photos read" on storage.objects;
create policy "re photos read" on storage.objects for select to authenticated
  using (bucket_id = 're-listing-photos' and private.re_photo_folder_ok((storage.foldername(name))[1]));
drop policy if exists "re photos upload" on storage.objects;
create policy "re photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 're-listing-photos' and private.re_photo_folder_ok((storage.foldername(name))[1]));
drop policy if exists "re photos delete" on storage.objects;
create policy "re photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 're-listing-photos' and private.re_photo_folder_ok((storage.foldername(name))[1]));

-- Live updates for the agent's schedule too.
do $$
begin
  begin
    alter publication supabase_realtime add table public.re_events;
  exception when duplicate_object then null;
  end;
  begin
    -- New agents (staff who just joined) appear on the owner's Agents page straight away.
    alter publication supabase_realtime add table public.re_agents;
  exception when duplicate_object then null;
  end;
end;
$$;
