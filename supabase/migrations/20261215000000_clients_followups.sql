-- NexGain: Clients, follow-up reminders and Customers.
--
-- SERVICE (System 1)
--   * clients: + notes, "happy to receive reminders and offers" (marketing_consent,
--     consent_at), unsubscribed_at and a secret unsubscribe_token.
--   * jobs.service_type: the service the job was for (e.g. "Pressure washing").
--   * When a job is marked Completed, its client is saved automatically (or the
--     existing client with the same email or phone is used: no duplicates) and
--     the job is linked to them. Completed jobs from before this file are added now.
--   * follow_up_rules: "6 months after a Pressure washing job, email this message".
--     follow_up_log: every reminder sent or skipped (and why), shown on the client.
--     The send-reminders function sends them (email only for now), at most once
--     per rule and job, and never to clients who didn't agree or unsubscribed
--     (Australian Spam Act), or who've had / booked the same job again since.
-- RETAIL (System 3)
--   * pos_customers: customers from sales that came with their details (online
--     orders; till sales only when the customer gave an email or phone). Merged by
--     email / phone. Never made for anonymous sales. Consent only from the checkout.
-- BOOKINGS (System 2)
--   * bookings.marketing_consent: the "Happy to receive reminders and offers" tick
--     on the booking page (unticked unless the customer ticks it).
--   * booking_customer_list(): the Customers list, built from bookings.
-- EVERY SYSTEM
--   * marketing_unsubscribe(token): the unsubscribe link in every message.
-- Needs 20261214000000_stripe_sales.sql first. Safe to run again.

-- ---------------------------------------------------------------------
-- Matching people by email / phone
-- ---------------------------------------------------------------------
create or replace function private.norm_email(t text)
returns text language sql immutable set search_path = '' as $$
  select lower(btrim(coalesce(t, '')));
$$;

/** Digits only; +61 4xx -> 04xx (so "0412 345 678" and "+61412345678" match). '' when too short. */
create or replace function private.norm_phone(t text)
returns text language sql immutable set search_path = '' as $$
  select case
    when length(d) < 6 then ''
    when d like '61%' and length(d) = 11 then '0' || substr(d, 3)
    else d end
  from (select regexp_replace(coalesce(t, ''), '[^0-9]', '', 'g') as d) x;
$$;

create or replace function private.new_unsubscribe_token()
returns text language sql volatile set search_path = '' as $$
  select translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/=', '-_');
$$;

-- ---------------------------------------------------------------------
-- SERVICE: clients and jobs
-- ---------------------------------------------------------------------
alter table public.clients add column if not exists notes text not null default '';
alter table public.clients add column if not exists marketing_consent boolean not null default false;
alter table public.clients add column if not exists consent_at timestamptz;
alter table public.clients add column if not exists unsubscribed_at timestamptz;
alter table public.clients add column if not exists unsubscribe_token text;
alter table public.clients add column if not exists updated_at timestamptz not null default now();
update public.clients set unsubscribe_token = private.new_unsubscribe_token() where unsubscribe_token is null;
alter table public.clients alter column unsubscribe_token set default private.new_unsubscribe_token();
create unique index if not exists clients_unsubscribe_token on public.clients (unsubscribe_token);
alter table public.clients drop constraint if exists clients_notes_check;
alter table public.clients add constraint clients_notes_check check (length(notes) <= 5000);

alter table public.jobs add column if not exists service_type text not null default '';

-- Owners can already see and change their clients (earlier policy); make sure.
alter table public.clients enable row level security;
drop policy if exists "owner manages clients" on public.clients;
create policy "owner manages clients" on public.clients for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

-- Consent: when the tick goes on, note when; once unsubscribed, the tick can't come back on.
create or replace function private.client_consent()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.marketing_consent and new.unsubscribed_at is not null then
    if tg_op = 'UPDATE' and old.unsubscribed_at is not null then
      raise exception 'This client unsubscribed, so they can''t be sent reminders or offers again.';
    end if;
  end if;
  if new.marketing_consent and (tg_op = 'INSERT' or not old.marketing_consent) then new.consent_at := now(); end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists clients_consent on public.clients;
create trigger clients_consent before insert or update on public.clients
  for each row execute function private.client_consent();

/**
 * The business's client with this email or phone (or, with neither, this exact
 * name); made when there isn't one. Blank details on the existing client are
 * filled in. Returns null when there's nothing to go on.
 */
create or replace function private.find_or_make_client(p_business uuid, p_name text, p_email text, p_phone text, p_address text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e text := private.norm_email(p_email);
  p text := private.norm_phone(p_phone);
  n text := lower(btrim(coalesce(p_name, '')));
  found uuid;
begin
  if e = '' and p = '' and n = '' then return null; end if;
  select id into found from public.clients
  where business_id = p_business
    and ((e <> '' and private.norm_email(email) = e)
      or (p <> '' and private.norm_phone(phone) = p)
      or (e = '' and p = '' and lower(btrim(name)) = n))
  order by created_at limit 1;
  if found is not null then
    update public.clients set
      name = case when btrim(name) = '' then btrim(coalesce(p_name, '')) else name end,
      email = case when btrim(email) = '' then btrim(coalesce(p_email, '')) else email end,
      phone = case when btrim(phone) = '' then btrim(coalesce(p_phone, '')) else phone end,
      address = case when btrim(address) = '' then btrim(coalesce(p_address, '')) else address end
    where id = found;
    return found;
  end if;
  insert into public.clients (business_id, name, email, phone, address)
  values (p_business, btrim(coalesce(p_name, '')), btrim(coalesce(p_email, '')), btrim(coalesce(p_phone, '')), btrim(coalesce(p_address, '')))
  returning id into found;
  return found;
end;
$$;

/**
 * A completed job: its client is saved (or the existing one with the same email
 * or phone is used) and its service type comes from its quote when not set.
 */
create or replace function private.fill_completed_job(j public.jobs)
returns public.jobs language plpgsql security definer set search_path = '' as $$
declare
  q public.sales_docs;
  c public.clients;
  same uuid;
begin
  if j.quote_id is not null then select * into q from public.sales_docs where id = j.quote_id; end if;
  if btrim(j.service_type) = '' and q.id is not null and btrim(coalesce(q.job_type, '')) <> '' then j.service_type := btrim(q.job_type); end if;
  if j.client_id is null then
    if q.id is not null then
      j.client_id := private.find_or_make_client(j.business_id, q.client ->> 'name', q.client ->> 'email', q.client ->> 'phone',
        coalesce(nullif(q.client ->> 'address', ''), j.address));
    end if;
  else
    -- Already linked: if an older client has the same email or phone, use that one (no duplicates).
    select * into c from public.clients where id = j.client_id;
    if c.id is not null then
      select id into same from public.clients
      where business_id = c.business_id and id <> c.id and created_at < c.created_at
        and ((private.norm_email(c.email) <> '' and private.norm_email(email) = private.norm_email(c.email))
          or (private.norm_phone(c.phone) <> '' and private.norm_phone(phone) = private.norm_phone(c.phone)))
      order by created_at limit 1;
      if same is not null then j.client_id := same; end if;
    end if;
  end if;
  if j.completed_at is null then j.completed_at := now(); end if;
  return j;
end;
$$;

create or replace function private.job_completed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed' or new.client_id is distinct from old.client_id) then
    new := private.fill_completed_job(new);
  end if;
  return new;
end;
$$;
drop trigger if exists jobs_completed_client on public.jobs;
create trigger jobs_completed_client before insert or update on public.jobs
  for each row execute function private.job_completed();

-- Clients from jobs already completed before this file.
do $$
declare
  j public.jobs;
  f public.jobs;
begin
  for j in select * from public.jobs where status = 'completed' loop
    f := private.fill_completed_job(j);
    if f.client_id is distinct from j.client_id or f.service_type is distinct from j.service_type or f.completed_at is distinct from j.completed_at then
      update public.jobs set client_id = f.client_id, service_type = f.service_type, completed_at = f.completed_at where id = j.id;
    end if;
  end loop;
end;
$$;

/**
 * The Clients list: everyone with at least one job (or added by hand), with
 * their last job, how many jobs and how much they've spent (paid invoices).
 * A job's amount is its invoice (made from the job's quote), else the quote.
 */
create or replace function public.client_list()
returns table (id uuid, name text, email text, phone text, address text, notes text, marketing_consent boolean, unsubscribed_at timestamptz,
  jobs int, last_job_at timestamptz, last_job_amount numeric, total_spent numeric)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select c.* from public.clients c join public.businesses b on b.id = c.business_id where b.owner_id = auth.uid()
  ),
  job_amounts as (
    select j.client_id, j.id, coalesce(j.completed_at, j.scheduled_start) as at,
      coalesce(
        (select private.doc_gst(i.items, 1) + i.gst_amount from public.sales_docs i
          where i.kind = 'invoice' and i.source_quote_id = j.quote_id and j.quote_id is not null order by i.created_at desc limit 1),
        (select private.doc_gst(q.items, 1) + q.gst_amount from public.sales_docs q where q.id = j.quote_id)) as amount
    from public.jobs j join mine m on m.id = j.client_id
    where j.status <> 'cancelled'
  ),
  paid as (
    select m.id as client_id, sum(private.doc_gst(i.items, 1) + i.gst_amount) as total
    from mine m join public.sales_docs i on i.business_id = m.business_id and i.kind = 'invoice' and i.status = 'Paid'
      and (i.source_quote_id in (select j.quote_id from public.jobs j where j.client_id = m.id and j.quote_id is not null)
        or (private.norm_email(m.email) <> '' and private.norm_email(i.client ->> 'email') = private.norm_email(m.email)))
    group by m.id
  )
  select m.id, m.name, m.email, m.phone, m.address, m.notes, m.marketing_consent, m.unsubscribed_at,
    (select count(*)::int from job_amounts a where a.client_id = m.id),
    (select max(a.at) from job_amounts a where a.client_id = m.id),
    (select a.amount from job_amounts a where a.client_id = m.id order by a.at desc limit 1),
    coalesce((select p.total from paid p where p.client_id = m.id), 0)
  from mine m
  order by (select max(a.at) from job_amounts a where a.client_id = m.id) desc nulls last, m.name;
$$;

-- ---------------------------------------------------------------------
-- SERVICE: follow-up reminder rules and their log
-- ---------------------------------------------------------------------
create table if not exists public.follow_up_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- The service it's for (matches jobs.service_type, or a job title containing it).
  service text not null check (length(btrim(service)) between 1 and 100),
  wait_amount int not null check (wait_amount between 1 and 120),
  wait_unit text not null check (wait_unit in ('weeks', 'months', 'years')),
  subject text not null default '' check (length(subject) <= 200),
  message text not null check (length(btrim(message)) between 1 and 5000),
  -- Optional offer: e.g. "10% off", valid for this many days after the email.
  discount text not null default '' check (length(discount) <= 100),
  offer_days int check (offer_days is null or offer_days between 1 and 365),
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists follow_up_rules_business on public.follow_up_rules (business_id);

create table if not exists public.follow_up_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  client_id uuid references public.clients (id) on delete cascade,
  rule_id uuid references public.follow_up_rules (id) on delete set null,
  job_id uuid references public.jobs (id) on delete set null,
  -- e.g. "1 year after Pressure washing" (kept if the rule is deleted).
  rule_label text not null default '',
  channel text not null default 'email' check (channel in ('email', 'sms')),
  status text not null check (status in ('sending', 'sent', 'skipped', 'failed')),
  reason text not null default '',
  sent_to text not null default '',
  created_at timestamptz not null default now(),
  unique (rule_id, job_id)
);
create index if not exists follow_up_log_client on public.follow_up_log (client_id, created_at desc);

alter table public.follow_up_rules enable row level security;
alter table public.follow_up_log enable row level security;
drop policy if exists "owner manages follow up rules" on public.follow_up_rules;
create policy "owner manages follow up rules" on public.follow_up_rules for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owner sees follow up log" on public.follow_up_log;
create policy "owner sees follow up log" on public.follow_up_log for select to authenticated using (public.is_business_owner(business_id));

create or replace function private.rule_wait(r public.follow_up_rules)
returns interval language sql immutable set search_path = '' as $$
  select case r.wait_unit
    when 'weeks' then make_interval(weeks => r.wait_amount)
    when 'months' then make_interval(months => r.wait_amount)
    else make_interval(years => r.wait_amount) end;
$$;

/** Is this job one of the rule's service? Its service type, or (without one) its title. */
create or replace function private.job_is_service(j public.jobs, p_service text)
returns boolean language sql immutable set search_path = '' as $$
  select lower(btrim(j.service_type)) = lower(btrim(p_service))
    or (btrim(j.service_type) = '' and position(lower(btrim(p_service)) in lower(j.title)) > 0);
$$;

/**
 * The follow-ups due now (for send-reminders, server only). Each rule and job
 * is only ever handled once: a "sending" log line is written first, or a
 * "skipped" one with the reason (no consent, unsubscribed, no email, already
 * had or booked the same job again). Between 9 am and 5 pm business time only.
 * A job that became due more than 30 days ago is skipped quietly (e.g. a new rule).
 */
create or replace function public.followup_claim_due(p_limit int default 40)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x record;
  reason text;
  out jsonb := '[]';
  log_id uuid;
  label text;
begin
  for x in
    select r as rule, j as job, c as client, b.id as business_id, b.name as business_name, b.phone as business_phone,
      coalesce(nullif(b.business_email, ''), b.owner_email) as business_email, b.timezone as tz
    from public.follow_up_rules r
    join public.businesses b on b.id = r.business_id and b.system_type = 'service'
    join public.jobs j on j.business_id = r.business_id and j.status = 'completed' and j.completed_at is not null
      and private.job_is_service(j, r.service)
    left join public.clients c on c.id = j.client_id
    where r.enabled
      and j.completed_at + private.rule_wait(r) <= now()
      and j.completed_at + private.rule_wait(r) > now() - interval '30 days'
      and (now() at time zone coalesce(nullif(b.timezone, ''), 'Australia/Brisbane'))::time between time '09:00' and time '17:00'
      and not exists (select 1 from public.follow_up_log l where l.rule_id = r.id and l.job_id = j.id)
    order by j.completed_at
    limit greatest(coalesce(p_limit, 40), 1)
  loop
    label := (x.rule).wait_amount || ' ' || case when (x.rule).wait_amount = 1 then rtrim((x.rule).wait_unit, 's') else (x.rule).wait_unit end
      || ' after ' || (x.rule).service;
    reason := case
      when (x.client).id is null then 'No client saved for this job'
      when (x.client).unsubscribed_at is not null then 'Unsubscribed'
      when not (x.client).marketing_consent then 'Hasn''t agreed to reminders and offers'
      when private.norm_email((x.client).email) = '' then 'No email address'
      when exists (
        select 1 from public.jobs j2
        where j2.client_id = (x.client).id and j2.id <> (x.job).id and j2.status <> 'cancelled'
          and private.job_is_service(j2, (x.rule).service)
          and coalesce(j2.completed_at, j2.scheduled_start) > (x.job).completed_at
      ) then 'Already had or booked this service again'
      else null end;
    insert into public.follow_up_log (business_id, client_id, rule_id, job_id, rule_label, status, reason, sent_to)
    values (x.business_id, (x.client).id, (x.rule).id, (x.job).id, label, case when reason is null then 'sending' else 'skipped' end,
      coalesce(reason, ''), case when reason is null then btrim((x.client).email) else '' end)
    on conflict (rule_id, job_id) do nothing
    returning id into log_id;
    if log_id is not null and reason is null then
      out := out || jsonb_build_object(
        'log_id', log_id,
        'business_id', x.business_id,
        'business_name', x.business_name,
        'business_phone', coalesce(x.business_phone, ''),
        'business_email', coalesce(x.business_email, ''),
        'timezone', coalesce(nullif(x.tz, ''), 'Australia/Brisbane'),
        'client_name', (x.client).name,
        'client_email', btrim((x.client).email),
        'unsubscribe_token', (x.client).unsubscribe_token,
        'service', (x.rule).service,
        'wait_amount', (x.rule).wait_amount,
        'wait_unit', (x.rule).wait_unit,
        'subject', (x.rule).subject,
        'message', (x.rule).message,
        'discount', (x.rule).discount,
        'offer_days', (x.rule).offer_days,
        'job_title', (x.job).title,
        'completed_at', (x.job).completed_at
      );
    end if;
    log_id := null;
  end loop;
  return out;
end;
$$;

/** How the send went (server only). */
create or replace function public.followup_done(p_log uuid, p_status text, p_reason text)
returns void language sql security definer set search_path = '' as $$
  update public.follow_up_log set status = p_status, reason = left(coalesce(p_reason, ''), 300) where id = p_log;
$$;

-- ---------------------------------------------------------------------
-- RETAIL: customers from sales that came with their details
-- ---------------------------------------------------------------------
create table if not exists public.pos_customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null default '' check (length(name) <= 200),
  email text not null default '' check (length(email) <= 200),
  phone text not null default '' check (length(phone) <= 50),
  -- The last shipping address they gave.
  address text not null default '' check (length(address) <= 500),
  marketing_consent boolean not null default false,
  consent_at timestamptz,
  unsubscribed_at timestamptz,
  unsubscribe_token text not null default private.new_unsubscribe_token() unique,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists pos_customers_business on public.pos_customers (business_id);
alter table public.pos_customers enable row level security;
drop policy if exists "owner sees pos customers" on public.pos_customers;
create policy "owner sees pos customers" on public.pos_customers for select to authenticated using (public.is_business_owner(business_id));

alter table public.pos_sales add column if not exists customer_id uuid references public.pos_customers (id) on delete set null;
alter table public.pos_sales add column if not exists customer_name text not null default '';
alter table public.pos_sales add column if not exists customer_phone text not null default '';
alter table public.pos_sales add column if not exists shipping_address text not null default '';

/**
 * Links a sale to its customer (retail only), when it came with an email or a
 * phone number. The same email or phone = the same customer; if two customers
 * turn out to be the same person (one matched by email, one by phone) they're
 * merged. Consent only ever goes on from a checkout's own "send me offers" tick.
 */
create or replace function public.pos_link_customer(p_sale uuid, p_name text, p_email text, p_phone text, p_address text, p_consent boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s public.pos_sales;
  e text := private.norm_email(p_email);
  p text := private.norm_phone(p_phone);
  keep uuid;
  other uuid;
begin
  select * into s from public.pos_sales where id = p_sale;
  if s.id is null or (select system_type from public.businesses where id = s.business_id) <> 'retail' then return null; end if;
  if e = '' and p = '' then return null; end if;
  select id into keep from public.pos_customers
  where business_id = s.business_id and ((e <> '' and private.norm_email(email) = e) or (p <> '' and private.norm_phone(phone) = p))
  order by first_seen limit 1;
  if keep is null then
    insert into public.pos_customers (business_id, name, email, phone, address, first_seen, last_seen)
    values (s.business_id, left(btrim(coalesce(p_name, '')), 200), left(btrim(coalesce(p_email, '')), 200), left(btrim(coalesce(p_phone, '')), 50),
      left(btrim(coalesce(p_address, '')), 500), s.sold_at, s.sold_at)
    returning id into keep;
  else
    -- Any other record for the same person (by the other detail) is merged into this one.
    for other in select id from public.pos_customers
      where business_id = s.business_id and id <> keep
        and ((e <> '' and private.norm_email(email) = e) or (p <> '' and private.norm_phone(phone) = p))
    loop
      update public.pos_sales set customer_id = keep where customer_id = other;
      update public.pos_customers k set
        marketing_consent = k.marketing_consent or (o.marketing_consent and o.unsubscribed_at is null),
        unsubscribed_at = coalesce(k.unsubscribed_at, o.unsubscribed_at),
        first_seen = least(k.first_seen, o.first_seen)
      from public.pos_customers o where o.id = other and k.id = keep;
      delete from public.pos_customers where id = other;
    end loop;
    update public.pos_customers set
      name = case when btrim(coalesce(p_name, '')) <> '' then left(btrim(p_name), 200) else name end,
      email = case when btrim(email) = '' then left(btrim(coalesce(p_email, '')), 200) else email end,
      phone = case when btrim(phone) = '' then left(btrim(coalesce(p_phone, '')), 50) else phone end,
      address = case when btrim(coalesce(p_address, '')) <> '' then left(btrim(p_address), 500) else address end,
      last_seen = greatest(last_seen, s.sold_at)
    where id = keep;
  end if;
  if coalesce(p_consent, false) then
    update public.pos_customers set marketing_consent = true, consent_at = coalesce(consent_at, now())
    where id = keep and unsubscribed_at is null;
  end if;
  update public.pos_sales set customer_id = keep, customer_name = left(btrim(coalesce(p_name, '')), 200),
    customer_phone = left(btrim(coalesce(p_phone, '')), 50), shipping_address = left(btrim(coalesce(p_address, '')), 500)
  where id = s.id;
  return keep;
end;
$$;

/** The retail Customers list: total spent (less refunds), orders and the last order. */
create or replace function public.pos_customer_list()
returns table (id uuid, name text, email text, phone text, address text, marketing_consent boolean, unsubscribed_at timestamptz,
  orders int, total_spent numeric, last_order_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select k.id, k.name, k.email, k.phone, k.address, k.marketing_consent, k.unsubscribed_at,
    count(s.id)::int, coalesce(sum(s.total - s.refunded), 0), max(s.sold_at)
  from public.pos_customers k
  left join public.pos_sales s on s.customer_id = k.id
  where public.is_business_owner(k.business_id)
  group by k.id
  order by max(s.sold_at) desc nulls last;
$$;

-- ---------------------------------------------------------------------
-- BOOKINGS: the "Happy to receive reminders and offers" tick, and Customers
-- ---------------------------------------------------------------------
alter table public.bookings add column if not exists marketing_consent boolean not null default false;
alter table public.bookings add column if not exists marketing_consent_at timestamptz;

/**
 * The bookings Customers list: everyone who's booked, grouped by email (or
 * mobile): visits, spent, no-shows, last and next visit, and whether their
 * latest booking ticked "Happy to receive reminders and offers".
 */
create or replace function public.booking_customer_list()
returns table (key text, name text, email text, phone text, visits int, upcoming int, no_shows int, cancelled int, total_spent numeric,
  last_visit timestamptz, next_visit timestamptz, marketing_consent boolean)
language sql stable security definer set search_path = '' as $$
  with mine as (
    select bk.*, coalesce(nullif(private.norm_email(bk.customer_email), ''), nullif(private.norm_phone(bk.customer_phone), ''),
      'name:' || lower(btrim(bk.customer_name))) as k
    from public.bookings bk
    where public.is_business_owner(bk.business_id)
  )
  select m.k,
    (array_agg(m.customer_name order by m.starts_at desc))[1],
    (array_agg(m.customer_email order by m.starts_at desc) filter (where coalesce(m.customer_email, '') <> ''))[1],
    (array_agg(m.customer_phone order by m.starts_at desc) filter (where coalesce(m.customer_phone, '') <> ''))[1],
    count(*) filter (where m.status = 'completed' or (m.status = 'confirmed' and m.starts_at <= now()))::int,
    count(*) filter (where m.status = 'confirmed' and m.starts_at > now())::int,
    count(*) filter (where m.status = 'no_show')::int,
    count(*) filter (where m.status = 'cancelled')::int,
    coalesce(sum(m.price) filter (where m.status = 'completed' or (m.status = 'confirmed' and m.starts_at <= now())), 0),
    max(m.starts_at) filter (where m.starts_at <= now() and m.status <> 'cancelled'),
    min(m.starts_at) filter (where m.starts_at > now() and m.status = 'confirmed'),
    (array_agg(m.marketing_consent order by m.created_at desc))[1]
  from mine m
  group by m.k
  order by max(m.starts_at) desc;
$$;

-- ---------------------------------------------------------------------
-- EVERY SYSTEM: the unsubscribe link
-- ---------------------------------------------------------------------

/** Who this link is for (the business name only), or null. */
create or replace function public.marketing_unsubscribe_info(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('business', b.name, 'unsubscribed', c.unsubscribed_at is not null)
      from public.clients c join public.businesses b on b.id = c.business_id where c.unsubscribe_token = p_token),
    (select jsonb_build_object('business', b.name, 'unsubscribed', k.unsubscribed_at is not null)
      from public.pos_customers k join public.businesses b on b.id = k.business_id where k.unsubscribe_token = p_token));
$$;

/** Unsubscribes for good: never messaged again (shown as Unsubscribed to the owner). */
create or replace function public.marketing_unsubscribe(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  info jsonb := public.marketing_unsubscribe_info(p_token);
begin
  if info is null or length(coalesce(p_token, '')) < 16 then return null; end if;
  update public.clients set unsubscribed_at = coalesce(unsubscribed_at, now()), marketing_consent = false where unsubscribe_token = p_token;
  update public.pos_customers set unsubscribed_at = coalesce(unsubscribed_at, now()), marketing_consent = false where unsubscribe_token = p_token;
  return info || jsonb_build_object('unsubscribed', true);
end;
$$;

revoke execute on function private.norm_email(text) from public, anon, authenticated;
revoke execute on function private.norm_phone(text) from public, anon, authenticated;
revoke execute on function private.new_unsubscribe_token() from public, anon, authenticated;
revoke execute on function private.client_consent() from public, anon, authenticated;
revoke execute on function private.find_or_make_client(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function private.fill_completed_job(public.jobs) from public, anon, authenticated;
revoke execute on function private.job_completed() from public, anon, authenticated;
revoke execute on function private.rule_wait(public.follow_up_rules) from public, anon, authenticated;
revoke execute on function private.job_is_service(public.jobs, text) from public, anon, authenticated;
revoke execute on function public.followup_claim_due(int) from public, anon, authenticated;
revoke execute on function public.followup_done(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.pos_link_customer(uuid, text, text, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.marketing_unsubscribe_info(text) from public, anon, authenticated;
revoke execute on function public.marketing_unsubscribe(text) from public, anon, authenticated;
revoke execute on function public.client_list() from public, anon;
revoke execute on function public.pos_customer_list() from public, anon;
revoke execute on function public.booking_customer_list() from public, anon;
grant execute on function public.client_list() to authenticated;
grant execute on function public.pos_customer_list() to authenticated;
grant execute on function public.booking_customer_list() to authenticated;
