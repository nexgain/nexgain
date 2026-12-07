-- =====================================================================
-- NexGain Real Estate: agents add and update their own listings.
--
--   An agent (a staff member the owner has linked on the Agents page) can add
--   a listing from their own app; it's saved under their name and shows on
--   the owner's Listings page straight away. They can update their own
--   listings (details, status: Listed, Under offer, Under contract, Sold...).
--   They can't delete listings (they mark them Withdrawn), move them to
--   another agent, or change the agency fee %: that stays the owner's.
--   The owner gets a notification when an agent adds a listing or changes
--   its status.
--
-- Needs 20261221000000_real_estate.sql first.
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- Agents: add and update listings that are theirs (they already can read them).
drop policy if exists "agent adds own listings" on public.re_listings;
create policy "agent adds own listings" on public.re_listings for insert to authenticated
  with check (agent_id in (select private.my_re_agent_ids()) and business_id = public.my_employee_business_id());
drop policy if exists "agent updates own listings" on public.re_listings;
create policy "agent updates own listings" on public.re_listings for update to authenticated
  using (agent_id in (select private.my_re_agent_ids()))
  with check (agent_id in (select private.my_re_agent_ids()));

-- What an agent can't change. Runs before the other listing triggers (they go in name order).
create or replace function private.re_listing_agent_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_business_owner(new.business_id) then return new; end if;
  if not exists (select 1 from public.re_agents a where a.id = new.agent_id and a.active) then
    raise exception 'You''re not set up as an active agent. Ask the agency owner.';
  end if;
  if tg_op = 'INSERT' then
    -- The agency's default fee % (filled in by the settle trigger).
    new.fee_percent := null;
  else
    new.fee_percent := old.fee_percent;
    new.agent_id := old.agent_id;
  end if;
  return new;
end;
$$;
revoke all on function private.re_listing_agent_guard() from public, anon, authenticated;
drop trigger if exists re_listings_agent_guard on public.re_listings;
create trigger re_listings_agent_guard before insert or update on public.re_listings
  for each row execute function private.re_listing_agent_guard();

-- Tell the owner when an agent adds a listing or changes its status.
create or replace function private.re_listing_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  who text;
  owner uuid;
  label text;
begin
  if new.agent_id is null or public.is_business_owner(new.business_id) then return new; end if;
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage then return new; end if;
  select a.name into who from public.re_agents a where a.id = new.agent_id;
  select b.owner_id into owner from public.businesses b where b.id = new.business_id;
  if owner is null then return new; end if;
  label := case new.stage
    when 'appraisal' then 'Appraisal' when 'listed' then 'Listed' when 'under_offer' then 'Under offer'
    when 'settling' then 'Under contract' when 'settled' then 'Sold' when 'withdrawn' then 'Withdrawn' else new.stage end;
  insert into public.notifications (business_id, recipient_id, audience, type, title, summary)
  values (
    new.business_id, owner, 'owner', 're_listing',
    case when tg_op = 'INSERT' then coalesce(who, 'An agent') || ' added a listing' else new.address || ' is now ' || label end,
    case when tg_op = 'INSERT' then new.address || coalesce(nullif(', ' || new.suburb, ', '), '') || ' · ' || label || '. Open Listings to see it.'
         else coalesce(who, 'The agent') || ' changed it to ' || label
              || case when new.stage = 'settled' and new.sale_price is not null then ' at $' || to_char(new.sale_price, 'FM999,999,999') || '. The commission is on the Agents page.' else '.' end
    end
  );
  return new;
end;
$$;
revoke all on function private.re_listing_notify() from public, anon, authenticated;
drop trigger if exists re_listings_notify on public.re_listings;
create trigger re_listings_notify after insert or update of stage on public.re_listings
  for each row execute function private.re_listing_notify();

-- New and changed listings (and commission) show on the owner's phone straight away.
do $$
declare
  t text;
begin
  foreach t in array array['re_listings', 're_commissions'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end;
$$;
