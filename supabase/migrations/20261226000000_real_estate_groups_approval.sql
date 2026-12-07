-- =====================================================================
-- NexGain Real Estate (System 6): agents vs staff, listing approval and
-- reassigning listings.
--
-- 1. How someone works with the agency (chosen at sign-up, changeable by the owner):
--      GROUP A, AGENTS (list and sell their own properties)
--        commission         commission only
--        retainer           retainer (base wage) + commission
--        salary_commission  salary + commission / bonus
--        contractor         independent contractor (own ABN)
--      GROUP B, STAFF (work for the agency, no listings of their own)
--        wage               salary only (full-time / part-time)
--        casual             casual (hourly)
--        trainee            trainee / junior / learning
--    re_agents.worker_group ('agent' / 'staff') is worked out from the pay type,
--    so the app and the database only ever check the group.
--    Also: licence / registration number, months of sales experience, and a
--    base salary (salary + commission). Commission only needs 21+, 12+ months'
--    experience and a licence number (checked here, not just in the app).
-- 2. Staff can't create or edit listings or appointments (checked by the
--    database). Their schedule is shifts (the existing shifts table: only the
--    owner adds, changes or deletes them; staff see only their own).
-- 3. Listing approval: a listing an agent adds is "Pending approval" until the
--    owner approves it (Active) or sends it back with a reason ("Changes
--    needed"); the agent fixes it and resubmits. Owner listings go straight to
--    Active. Edits to an approved listing save straight away.
-- 4. Reassigning: only the owner can change a listing's agent (to a Group A
--    agent); each change is kept in the listing's history. When an agent is
--    removed, deactivated or moved to staff, their current listings stay with
--    the agency and show as "Needs agent".
--
-- Needs the three earlier real estate migrations (20261221, 20261222, 20261223).
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Pay types and groups
-- ---------------------------------------------------------------------
alter table public.re_agents drop constraint if exists re_agents_pay_type_check;
alter table public.re_agents add constraint re_agents_pay_type_check
  check (pay_type in ('commission', 'retainer', 'salary_commission', 'contractor', 'wage', 'casual', 'trainee'));
alter table public.re_commissions drop constraint if exists re_commissions_pay_type_check;
alter table public.re_commissions add constraint re_commissions_pay_type_check
  check (pay_type in ('commission', 'retainer', 'salary_commission', 'contractor', 'wage', 'casual', 'trainee'));

alter table public.re_agents
  add column if not exists licence_number text not null default '',
  add column if not exists experience_months int check (experience_months is null or experience_months between 0 and 1200),
  -- Salary + commission: their yearly base salary (paid weekly through payroll with their commission).
  add column if not exists base_salary_annual numeric(12, 2) not null default 0 check (base_salary_annual >= 0);
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 're_agents' and column_name = 'worker_group') then
    alter table public.re_agents add column worker_group text generated always as (
      case when pay_type in ('commission', 'retainer', 'salary_commission', 'contractor') then 'agent' else 'staff' end
    ) stored;
  end if;
end;
$$;

/** 'agent' (Group A) or 'staff' (Group B) for a pay type. */
create or replace function private.re_group(p_pay_type text)
returns text language sql immutable set search_path = '' as $$
  select case when p_pay_type in ('commission', 'retainer', 'salary_commission', 'contractor') then 'agent' else 'staff' end;
$$;

/** Commission only (Real Estate Industry Award): 21 or over, 12+ months' sales experience, and a licence / registration number. */
create or replace function private.re_commission_only_problem(p_employee uuid, p_licence text, p_experience int)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  dob date;
begin
  select e.date_of_birth into dob from public.employees e where e.id = p_employee;
  if dob is not null and dob > (now() at time zone 'Australia/Brisbane')::date - interval '21 years' then
    return 'Commission only is for agents aged 21 or over. Choose Retainer + commission instead.';
  end if;
  if coalesce(p_experience, 0) < 12 then
    return 'Commission only needs at least 12 months of real estate sales experience. Choose Retainer + commission instead.';
  end if;
  if coalesce(btrim(p_licence), '') = '' then
    return 'Commission only needs your licence or registration number. Choose Retainer + commission instead.';
  end if;
  return null;
end;
$$;
revoke all on function private.re_commission_only_problem(uuid, text, int) from public, anon, authenticated;

-- Sign-up: how they work with the agency, and the extra details. Replaces the starting
-- guess until the owner has checked it ("Check pay").
create or replace function public.re_register_me(
  p_role text, p_pay_type text, p_licence text, p_experience_months int, p_split numeric, p_base numeric
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_employee_id();
  agent uuid;
  problem text;
begin
  if me is null then raise exception 'Join your agency first.'; end if;
  if p_pay_type not in ('commission', 'retainer', 'salary_commission', 'contractor', 'wage', 'casual', 'trainee') then
    raise exception 'Choose how you work with the agency.';
  end if;
  if p_pay_type in ('commission', 'retainer', 'salary_commission', 'contractor') and coalesce(btrim(p_licence), '') = '' then
    raise exception 'Enter your licence or registration number.';
  end if;
  if p_pay_type = 'commission' then
    problem := private.re_commission_only_problem(me, p_licence, p_experience_months);
    if problem is not null then raise exception '%', problem; end if;
  end if;
  agent := private.re_ensure_agent(me, p_role, p_pay_type);
  if agent is not null then
    update public.re_agents set
      licence_number = coalesce(nullif(btrim(p_licence), ''), licence_number),
      experience_months = coalesce(p_experience_months, experience_months)
    where id = agent;
    update public.re_agents set
      role = coalesce(nullif(btrim(p_role), ''), role),
      pay_type = p_pay_type,
      split_percent = case when p_split is not null and p_split between 0 and 100 then p_split else split_percent end,
      retainer_weekly = case when p_pay_type = 'retainer' and p_base > 0 then p_base else retainer_weekly end,
      base_salary_annual = case when p_pay_type = 'salary_commission' and p_base > 0 then p_base else base_salary_annual end
    where id = agent and needs_review;
  end if;
  return agent;
end;
$$;
revoke all on function public.re_register_me(text, text, text, int, numeric, numeric) from public, anon;
grant execute on function public.re_register_me(text, text, text, int, numeric, numeric) to authenticated;

-- The owner can't make someone commission only unless they qualify (and only owners change pay setups).
create or replace function private.re_agent_pay_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  problem text;
begin
  if new.pay_type = 'commission' and new.employee_id is not null
     and (tg_op = 'INSERT' or old.pay_type is distinct from 'commission' or new.licence_number is distinct from old.licence_number or new.experience_months is distinct from old.experience_months) then
    problem := private.re_commission_only_problem(new.employee_id, new.licence_number, new.experience_months);
    if problem is not null then
      raise exception '%', replace(problem, 'Choose Retainer + commission instead.', 'Choose Retainer + commission for them instead.');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.re_agent_pay_guard() from public, anon, authenticated;
drop trigger if exists re_agents_pay_guard on public.re_agents;
create trigger re_agents_pay_guard before insert or update of pay_type, licence_number, experience_months, employee_id on public.re_agents
  for each row execute function private.re_agent_pay_guard();

-- ---------------------------------------------------------------------
-- 2. Only Group A agents can create or edit listings and appointments
-- ---------------------------------------------------------------------
create or replace function private.my_re_listing_agent_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select id from public.re_agents
  where employee_id is not null and employee_id = public.my_employee_id() and active and worker_group = 'agent';
$$;
revoke all on function private.my_re_listing_agent_ids() from public, anon;
grant execute on function private.my_re_listing_agent_ids() to authenticated;

drop policy if exists "agent adds own listings" on public.re_listings;
create policy "agent adds own listings" on public.re_listings for insert to authenticated
  with check (agent_id in (select private.my_re_listing_agent_ids()) and business_id = public.my_employee_business_id());
drop policy if exists "agent updates own listings" on public.re_listings;
create policy "agent updates own listings" on public.re_listings for update to authenticated
  using (agent_id in (select private.my_re_listing_agent_ids()))
  with check (agent_id in (select private.my_re_listing_agent_ids()));
drop policy if exists "agent adds own re_events" on public.re_events;
create policy "agent adds own re_events" on public.re_events for insert to authenticated
  with check (agent_id in (select private.my_re_listing_agent_ids()) and business_id = public.my_employee_business_id());
drop policy if exists "agent updates own re_events" on public.re_events;
create policy "agent updates own re_events" on public.re_events for update to authenticated
  using (agent_id in (select private.my_re_listing_agent_ids())) with check (agent_id in (select private.my_re_listing_agent_ids()));
drop policy if exists "agent deletes own re_events" on public.re_events;
create policy "agent deletes own re_events" on public.re_events for delete to authenticated
  using (agent_id in (select private.my_re_listing_agent_ids()));

-- ---------------------------------------------------------------------
-- 3. Listing approval, 4. reassigning and history
-- ---------------------------------------------------------------------
alter table public.re_listings
  -- approved = live ("Active"); pending = waiting for the owner; changes_needed = sent back with a reason.
  add column if not exists approval_status text not null default 'approved' check (approval_status in ('pending', 'changes_needed', 'approved')),
  add column if not exists rejection_reason text not null default '',
  add column if not exists submitted_at timestamptz,
  add column if not exists approved_at timestamptz,
  -- [{"at": "...", "text": "Reassigned from Sam to Jess by Owner"}], newest last.
  add column if not exists history jsonb not null default '[]';
alter table public.re_listings drop constraint if exists re_listings_reason_check;
alter table public.re_listings add constraint re_listings_reason_check
  check (approval_status <> 'changes_needed' or length(btrim(rejection_reason)) > 0);

/** Adds a line to a listing's history. */
create or replace function private.re_history(h jsonb, txt text)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(h, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'text', txt));
$$;

-- What an agent can't do (replaces the earlier version): change the agent, the fee %, or approve.
create or replace function private.re_listing_agent_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  who text;
  old_name text;
  new_name text;
  agent_group text;
begin
  -- Changes NexGain makes itself (e.g. an agent moved to staff): allowed as they are.
  if current_setting('nexgain.re_system', true) = 'on' then return new; end if;

  if public.is_business_owner(new.business_id) then
    -- The owner: listings they add are live straight away.
    if tg_op = 'INSERT' then
      if new.approval_status is distinct from 'approved' then new.approval_status := 'approved'; end if;
      new.approved_at := coalesce(new.approved_at, now());
      new.history := private.re_history('[]'::jsonb, 'Added by the owner');
      return new;
    end if;
    -- Reassigning: only to a Group A agent; kept in the history.
    if new.agent_id is distinct from old.agent_id then
      if new.agent_id is not null then
        select worker_group into agent_group from public.re_agents where id = new.agent_id;
        if agent_group is distinct from 'agent' then
          raise exception 'Listings can only be given to agents (not staff).';
        end if;
      end if;
      select name into old_name from public.re_agents where id = old.agent_id;
      select name into new_name from public.re_agents where id = new.agent_id;
      new.history := private.re_history(new.history,
        case
          when old.agent_id is null then 'Given to ' || coalesce(new_name, 'an agent') || ' by the owner'
          when new.agent_id is null then 'Taken off ' || coalesce(old_name, 'the agent') || ' by the owner (needs an agent)'
          else 'Reassigned from ' || coalesce(old_name, 'an agent') || ' to ' || coalesce(new_name, 'an agent') || ' by the owner'
        end);
    end if;
    -- Approving / sending back.
    if new.approval_status is distinct from old.approval_status then
      if new.approval_status = 'approved' then
        new.approved_at := now();
        new.history := private.re_history(new.history, 'Approved by the owner');
      elsif new.approval_status = 'changes_needed' then
        new.history := private.re_history(new.history, 'Sent back by the owner: ' || left(new.rejection_reason, 300));
      end if;
    end if;
    return new;
  end if;

  -- An agent.
  if not exists (select 1 from public.re_agents a where a.id = new.agent_id and a.active and a.worker_group = 'agent') then
    raise exception 'Only agents can add or change listings. Ask the agency owner.';
  end if;
  select name into who from public.re_agents where id = new.agent_id;
  if tg_op = 'INSERT' then
    new.fee_percent := null;
    new.approval_status := 'pending';
    new.rejection_reason := '';
    new.submitted_at := now();
    new.approved_at := null;
    new.history := private.re_history('[]'::jsonb, 'Added by ' || coalesce(who, 'the agent') || ' and sent for approval');
  else
    new.fee_percent := old.fee_percent;
    new.agent_id := old.agent_id;
    new.history := old.history;
    new.approved_at := old.approved_at;
    if old.approval_status = 'changes_needed' then
      -- Saving after it was sent back: resubmitted for approval.
      new.approval_status := 'pending';
      new.submitted_at := now();
      new.history := private.re_history(old.history, 'Changed and resubmitted by ' || coalesce(who, 'the agent'));
    else
      new.approval_status := old.approval_status;
      new.rejection_reason := old.rejection_reason;
      new.submitted_at := old.submitted_at;
    end if;
  end if;
  -- Not live yet: it can't be sold or leased until the owner approves it.
  if new.approval_status <> 'approved' and new.stage in ('settled', 'leased') then
    raise exception 'This listing is waiting for the owner’s approval, so it can’t be marked sold or leased yet.';
  end if;
  return new;
end;
$$;
revoke all on function private.re_listing_agent_guard() from public, anon, authenticated;

-- Tell the agent when the owner approves or sends back their listing; tell the
-- owner when an agent resubmits one.
create or replace function private.re_listing_approval_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  agent_user uuid;
  owner uuid;
  who text;
begin
  if new.approval_status is not distinct from old.approval_status then return new; end if;
  select e.user_id, a.name into agent_user, who from public.re_agents a left join public.employees e on e.id = a.employee_id where a.id = new.agent_id;
  if new.approval_status in ('approved', 'changes_needed') and agent_user is not null then
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (new.business_id, agent_user, 'employee', 're_listing',
      case when new.approval_status = 'approved' then new.address || ' is approved and live' else new.address || ': changes needed' end,
      case when new.approval_status = 'approved' then 'The agency approved your listing.' else 'The agency sent it back: ' || left(new.rejection_reason, 200) || ' Open it, fix it and save to resubmit.' end);
  elsif new.approval_status = 'pending' and old.approval_status = 'changes_needed' then
    select b.owner_id into owner from public.businesses b where b.id = new.business_id;
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
    values (new.business_id, owner, 'owner', 're_listing', coalesce(who, 'An agent') || ' resubmitted ' || new.address,
      'It’s waiting for your approval again. Open Listings to approve it.');
  end if;
  return new;
end;
$$;
revoke all on function private.re_listing_approval_notify() from public, anon, authenticated;
drop trigger if exists re_listings_approval_notify on public.re_listings;
create trigger re_listings_approval_notify after update of approval_status on public.re_listings
  for each row execute function private.re_listing_approval_notify();

-- The owner's notification when an agent adds a listing now says it needs approval.
create or replace function private.re_listing_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  who text;
  owner uuid;
  label text;
begin
  if new.agent_id is null or public.is_business_owner(new.business_id) or current_setting('nexgain.re_system', true) = 'on' then return new; end if;
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage then return new; end if;
  select a.name into who from public.re_agents a where a.id = new.agent_id;
  select b.owner_id into owner from public.businesses b where b.id = new.business_id;
  if owner is null then return new; end if;
  label := case new.stage
    when 'appraisal' then 'Appraisal' when 'listed' then 'For sale' when 'under_offer' then 'Under offer'
    when 'settling' then 'Under contract' when 'settled' then 'Sold' when 'for_lease' then 'For lease'
    when 'leased' then 'Leased' when 'withdrawn' then 'Withdrawn' else new.stage end;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (
    new.business_id, owner, 'owner', 're_listing',
    case when tg_op = 'INSERT' then coalesce(who, 'An agent') || ' added a listing to approve' else new.address || ' is now ' || label end,
    case when tg_op = 'INSERT' then new.address || coalesce(nullif(', ' || new.suburb, ', '), '') || '. Open Listings to approve it or send it back.'
         else coalesce(who, 'The agent') || ' changed it to ' || label
              || case when new.stage = 'settled' and new.sale_price is not null then ' at $' || to_char(new.sale_price, 'FM999,999,999') || '. The commission is on the Agents page.' else '.' end
    end
  );
  return new;
end;
$$;

-- Agents removed, deactivated or moved to staff: their current listings stay with
-- the agency, without an agent ("Needs agent"), so the owner can reassign them.
create or replace function private.re_agent_left()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  why text;
begin
  if tg_op = 'DELETE' then
    why := old.name || ' was removed';
  elsif private.re_group(old.pay_type) = 'agent' and private.re_group(new.pay_type) = 'staff' then
    why := old.name || ' moved to staff';
  elsif old.active and not new.active then
    why := old.name || ' left the agency';
  elsif old.employee_id is not null and new.employee_id is null then
    why := old.name || '’s account was removed';
  else
    return coalesce(new, old);
  end if;
  perform set_config('nexgain.re_system', 'on', true);
  update public.re_listings l set
    agent_id = null,
    history = private.re_history(l.history, why || ': needs a new agent')
  where l.agent_id = old.id and l.stage not in ('settled', 'leased', 'withdrawn');
  update public.re_listings l set second_agent_id = null
  where l.second_agent_id = old.id and l.stage not in ('settled', 'leased', 'withdrawn');
  perform set_config('nexgain.re_system', 'off', true);
  return coalesce(new, old);
end;
$$;
revoke all on function private.re_agent_left() from public, anon, authenticated;
drop trigger if exists re_agents_left on public.re_agents;
create trigger re_agents_left before update of pay_type, active, employee_id or delete on public.re_agents
  for each row execute function private.re_agent_left();

-- The other listing triggers leave NexGain's own changes alone.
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
