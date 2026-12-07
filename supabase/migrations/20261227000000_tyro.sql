-- NexGain: Tyro (Australia only), Stage A.
--
--   * tyro_connections: a business's Tyro Merchant ID (MID), whether Tyro says
--     NexGain is authorised for it, its Tyro Connect location (online
--     payments), and the owner's choices:
--       terminal_sales  bring in the EFTPOS machines' sales (off by default
--                       for real estate)
--       online_payments take booking deposits with Tyro instead of Stripe
--                       (Stripe stays the default)
--   * tyro_terminals: the EFTPOS machines the owner paired (Terminal ID / TID,
--     checked against the machine's serial number so only someone with the
--     machine can pair it). Only sales from these come in. A MID can be
--     connected to one NexGain business only.
--   * tyro_tokens: Tyro's access tokens, reused for 12 hours (Tyro only allows
--     about 12 new tokens every 11 hours). Server only.
--   * Tyro EFTPOS sales are saved in pos_sales like Square and Stripe
--     (source 'tyro'), amount only: the machine doesn't know the items.
--   * Booking deposits: bookings.deposit_provider says who took the deposit
--     ('stripe' or 'tyro'). checkout_session_id holds Stripe's page id or
--     Tyro's pay request id; payment_ref the Stripe payment / Tyro pay request.
-- Needs 20261216000000 and 20261217000000 first. Safe to run again.

create table if not exists public.tyro_connections (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  mid text not null check (mid ~ '^[A-Za-z0-9-]{1,30}$'),
  merchant_name text not null default '' check (length(merchant_name) <= 200),
  -- Tyro Connect location id (online payments), e.g. "tc-examplelocation-3000".
  location_id text not null default '' check (length(location_id) <= 100),
  authorised boolean not null default false,
  terminal_sales boolean not null default true,
  online_payments boolean not null default false,
  connected_at timestamptz not null default now(),
  checked_at timestamptz
);

-- One business per MID: a Tyro account's sales can't be read by another business.
create unique index if not exists tyro_connections_mid on public.tyro_connections (mid);

create table if not exists public.tyro_terminals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  tid text not null check (tid ~ '^[A-Za-z0-9-]{1,30}$'),
  name text not null default '' check (length(name) <= 100),
  serial_number text not null default '' check (length(serial_number) <= 100),
  created_at timestamptz not null default now(),
  unique (business_id, tid)
);

create table if not exists public.tyro_tokens (
  audience text primary key,
  access_token text not null,
  expires_at timestamptz not null
);

-- Owners see their own Tyro details; only the server changes them.
alter table public.tyro_connections enable row level security;
alter table public.tyro_terminals enable row level security;
alter table public.tyro_tokens enable row level security;
drop policy if exists "owner sees tyro connection" on public.tyro_connections;
create policy "owner sees tyro connection" on public.tyro_connections for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owner sees tyro terminals" on public.tyro_terminals;
create policy "owner sees tyro terminals" on public.tyro_terminals for select to authenticated using (public.is_business_owner(business_id));
-- (tyro_tokens: no policies, so only the server can read it.)

-- ---------------------------------------------------------------------
-- Booking deposits with Tyro
-- ---------------------------------------------------------------------
alter table public.bookings add column if not exists deposit_provider text not null default 'stripe';
alter table public.bookings drop constraint if exists bookings_deposit_provider_check;
alter table public.bookings add constraint bookings_deposit_provider_check check (deposit_provider in ('stripe', 'tyro'));

/** The business takes online payments with Tyro (the owner chose it, and it's set up). */
create or replace function private.tyro_online(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select t.online_payments and t.location_id <> '' from public.tyro_connections t where t.business_id = p_business), false);
$$;

-- Whether this business can take deposits right now: Stripe, or Tyro when chosen.
-- (Chair renters still use their own Stripe account: private.staff_takes_deposits.)
create or replace function private.takes_deposits(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select b.stripe_account_id is not null and b.stripe_charges_enabled
                   from public.businesses b where b.id = p_business), false)
    or private.tyro_online(p_business);
$$;

-- Stripe's payment page for a deposit (as 20261202000000, and it's a Stripe deposit).
create or replace function public.booking_set_checkout(p_booking uuid, p_session text, p_hold_until timestamptz)
returns boolean language sql security definer set search_path = '' as $$
  with done as (
    update public.bookings set checkout_session_id = p_session, hold_until = p_hold_until, deposit_provider = 'stripe', updated_at = now()
    where id = p_booking and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from done);
$$;

-- Tyro's pay request for a deposit: the time stays held while the customer pays.
create or replace function public.booking_set_tyro_checkout(p_booking uuid, p_pay_request text, p_hold_until timestamptz)
returns boolean language sql security definer set search_path = '' as $$
  with done as (
    update public.bookings set checkout_session_id = p_pay_request, hold_until = p_hold_until, deposit_provider = 'tyro', updated_at = now()
    where id = p_booking and status = 'confirmed' and payment_status = 'pending'
    returning 1
  )
  select exists (select 1 from done);
$$;

-- Tyro says a deposit's pay request succeeded. Returns (like booking_deposit_paid):
--   'paid' first time (send the confirmation), 'already' a repeat, 'duplicate' a
--   second payment (refund it), 'cancelled' the booking was cancelled first
--   (refund it), 'not_found' no booking with this pay request.
create or replace function public.booking_deposit_paid_tyro(p_booking uuid, p_pay_request text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  bk public.bookings;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null then return 'not_found'; end if;
  if bk.payment_status in ('paid', 'refunded') then
    return case when bk.payment_ref is distinct from p_pay_request then 'duplicate' else 'already' end;
  end if;
  -- Only the pay request NexGain made for this booking (not an old one, not someone else's).
  if bk.deposit_provider <> 'tyro' or bk.checkout_session_id is distinct from p_pay_request then return 'duplicate'; end if;
  if bk.status <> 'confirmed' or bk.payment_status <> 'pending' then return 'cancelled'; end if;
  update public.bookings set payment_status = 'paid', payment_ref = p_pay_request, deposit_paid_at = now(),
    hold_until = null, deposit_processing = false, updated_at = now()
  where id = bk.id;
  return 'paid';
end;
$$;

revoke execute on function private.tyro_online(uuid) from public, anon, authenticated;
revoke execute on function private.takes_deposits(uuid) from public, anon, authenticated;
revoke execute on function public.booking_set_checkout(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.booking_set_tyro_checkout(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.booking_deposit_paid_tyro(uuid, text) from public, anon, authenticated;
