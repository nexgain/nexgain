-- =====================================================================
-- Terms & Conditions and Privacy Policy acceptances (all 6 systems).
--
--   terms_acceptances  one row each time someone accepts a document version:
--     owners and workers (user_id = their login) at sign-up and whenever a
--     document's version is bumped (src/constants/legal/index.ts); booking
--     clients (no login) when they tick the box on a business's booking page,
--     saved with the booking by the booking-page function.
--   Rows are never changed or deleted by the app (a record of what was agreed).
--   Who sees what: people see their own rows; owners also see their booking
--   clients' rows. Booking clients' rows are only written by the server.
--
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================
create table if not exists public.terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  -- The person's login (null for booking clients, who don't have one).
  user_id uuid references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'worker', 'booking_client')),
  document text not null check (document in ('owner_terms', 'worker_terms', 'booking_terms', 'privacy')),
  version text not null check (length(version) between 1 and 20),
  accepted_at timestamptz not null default now(),
  -- Booking clients: the business and booking they accepted for, and their email.
  business_id uuid references public.businesses (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete cascade,
  client_email text,
  check (user_id is not null or role = 'booking_client')
);
create index if not exists terms_acceptances_user on public.terms_acceptances (user_id, document);
create index if not exists terms_acceptances_business on public.terms_acceptances (business_id) where business_id is not null;

alter table public.terms_acceptances enable row level security;
revoke all on public.terms_acceptances from anon;
grant select, insert on public.terms_acceptances to authenticated;

-- Your own acceptances: read them and add new ones (only as yourself, never for a booking).
drop policy if exists "own terms acceptances" on public.terms_acceptances;
create policy "own terms acceptances" on public.terms_acceptances for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "accept terms as yourself" on public.terms_acceptances;
create policy "accept terms as yourself" on public.terms_acceptances for insert to authenticated
  with check (user_id = auth.uid() and role in ('owner', 'worker') and booking_id is null and business_id is null and client_email is null);
-- Owners: their booking clients' acceptances (a record of what each customer agreed to).
drop policy if exists "owner reads booking client acceptances" on public.terms_acceptances;
create policy "owner reads booking client acceptances" on public.terms_acceptances for select to authenticated
  using (role = 'booking_client' and business_id is not null and public.is_business_owner(business_id));

-- The time is always the server's, so it can't be back-dated.
create or replace function private.terms_acceptance_time()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.accepted_at := now();
  return new;
end;
$$;
drop trigger if exists terms_acceptance_time on public.terms_acceptances;
create trigger terms_acceptance_time before insert on public.terms_acceptances
  for each row execute function private.terms_acceptance_time();
