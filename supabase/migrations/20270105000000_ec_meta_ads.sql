-- =====================================================================
-- NexGain E-commerce (System 8), part 6: Meta ads, VIEW-ONLY tracking.
-- Rules: docs/ecommerce/RULES.md. Run after 20270104000000_ec_customers_marketing.sql.
--
-- NexGain never creates, edits, pauses or changes ads or budgets: it only
-- reads them (Meta permission ads_read) through the ec-meta function.
--
--   * ec_ad_connections / ec_ad_secrets: the business's Meta login (Facebook
--     Login for Business), its long-lived token encrypted (server only).
--   * ec_ad_accounts: the ad accounts the owner picked.
--   * ec_ad_campaigns / ec_ad_sets / ec_ads: names and statuses (active,
--     paused, in review, rejected...), each ad's thumbnail and text, and the
--     NexGain product it sells (for real profit).
--   * ec_ad_daily: each ad's spend, reach, impressions, clicks, purchases and
--     purchase value per day.
--   * Ad spend goes into Expenses ("Advertising", one line per ad account per
--     month, kept up to date) so profit, GST and the AI include it.
--   * ec_product_unit_profit(): real profit per unit sold of each product
--     (after landed cost, shipping, packaging and fees) to work out each ad's
--     real profit.
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

create table if not exists public.ec_ad_connections (
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider text not null default 'meta' check (provider in ('meta', 'google', 'tiktok')),
  external_user_id text not null default '',
  external_user_name text not null default '' check (length(external_user_name) <= 200),
  status text not null default 'connected' check (status in ('connected', 'error', 'disconnected')),
  last_synced_at timestamptz,
  last_error text not null default '' check (length(last_error) <= 500),
  token_expires_at timestamptz,
  connected_at timestamptz not null default now(),
  primary key (business_id, provider)
);

create table if not exists public.ec_ad_secrets (
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider text not null default 'meta',
  access_token text not null,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (business_id, provider)
);

create table if not exists public.ec_ad_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider text not null default 'meta',
  external_id text not null check (length(external_id) <= 60),
  name text not null default '' check (length(name) <= 200),
  currency text not null default 'AUD',
  timezone text not null default '',
  account_status int,
  selected boolean not null default false,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, provider, external_id)
);

create table if not exists public.ec_ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  account_id uuid not null references public.ec_ad_accounts (id) on delete cascade,
  external_id text not null,
  name text not null default '' check (length(name) <= 300),
  status text not null default '',
  effective_status text not null default '',
  objective text not null default '',
  product_id uuid references public.products (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (account_id, external_id)
);

create table if not exists public.ec_ad_sets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  account_id uuid not null references public.ec_ad_accounts (id) on delete cascade,
  external_id text not null,
  campaign_external_id text not null default '',
  name text not null default '' check (length(name) <= 300),
  status text not null default '',
  effective_status text not null default '',
  updated_at timestamptz not null default now(),
  unique (account_id, external_id)
);

create table if not exists public.ec_ads (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  account_id uuid not null references public.ec_ad_accounts (id) on delete cascade,
  external_id text not null,
  campaign_external_id text not null default '',
  adset_external_id text not null default '',
  name text not null default '' check (length(name) <= 300),
  effective_status text not null default '',
  thumbnail_url text not null default '' check (length(thumbnail_url) <= 2000),
  title text not null default '' check (length(title) <= 500),
  body text not null default '' check (length(body) <= 5000),
  -- The product this ad sells (picked by the owner, or matched by name), for real profit.
  product_id uuid references public.products (id) on delete set null,
  alerted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (account_id, external_id)
);
create index if not exists ec_ads_business on public.ec_ads (business_id, campaign_external_id);

create table if not exists public.ec_ad_daily (
  business_id uuid not null references public.businesses (id) on delete cascade,
  account_id uuid not null references public.ec_ad_accounts (id) on delete cascade,
  ad_external_id text not null,
  campaign_external_id text not null default '',
  adset_external_id text not null default '',
  day date not null,
  spend numeric(12, 2) not null default 0,
  impressions int not null default 0,
  reach int not null default 0,
  clicks int not null default 0,
  purchases numeric(10, 2) not null default 0,
  purchase_value numeric(12, 2) not null default 0,
  currency text not null default 'AUD',
  primary key (account_id, ad_external_id, day)
);
create index if not exists ec_ad_daily_business on public.ec_ad_daily (business_id, day);

-- Ad spend as expenses: one line per ad account per month, updated as spend comes in.
alter table public.expenses drop constraint if exists expenses_source_check;
alter table public.expenses add constraint expenses_source_check
  check (source in ('manual', 'invoice', 'supplier_order', 'bank', 'payroll', 'ads'));

create table if not exists public.ec_ad_spend_expenses (
  account_id uuid not null references public.ec_ad_accounts (id) on delete cascade,
  month date not null,
  expense_id uuid references public.expenses (id) on delete set null,
  primary key (account_id, month)
);

/** Keeps each ad account's monthly "Advertising" expense equal to its spend (in AUD accounts; other currencies are noted). */
create or replace function private.ec_ad_spend_to_expenses(p_account uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.ec_ad_accounts;
  m record;
  eid uuid;
begin
  select * into a from public.ec_ad_accounts where id = p_account;
  if a.id is null then return; end if;
  for m in
    select date_trunc('month', day)::date as month, sum(spend) as spend, max(day) as last_day
    from public.ec_ad_daily where account_id = p_account and day > current_date - 400 group by 1
  loop
    select expense_id into eid from public.ec_ad_spend_expenses where account_id = p_account and month = m.month;
    if m.spend <= 0 then continue; end if;
    if eid is not null and exists (select 1 from public.expenses where id = eid) then
      update public.expenses set amount = round(m.spend, 2), date = least(m.last_day, (m.month + interval '1 month - 1 day')::date),
        description = 'Meta ads · ' || a.name || ' · ' || to_char(m.month, 'Mon YYYY') || case when a.currency <> 'AUD' then ' (' || a.currency || ')' else '' end,
        updated_at = now()
      where id = eid;
    else
      insert into public.expenses (business_id, date, amount, category, description, source, payee)
      values (a.business_id, least(m.last_day, (m.month + interval '1 month - 1 day')::date), round(m.spend, 2), 'Advertising',
        'Meta ads · ' || a.name || ' · ' || to_char(m.month, 'Mon YYYY') || case when a.currency <> 'AUD' then ' (' || a.currency || ')' else '' end, 'ads', 'Meta')
      returning id into eid;
      insert into public.ec_ad_spend_expenses (account_id, month, expense_id) values (p_account, m.month, eid)
      on conflict (account_id, month) do update set expense_id = excluded.expense_id;
    end if;
  end loop;
end;
$$;

/** Public wrapper for the server (ec-meta) after each sync. */
create or replace function public.ec_ad_sync_done(p_account uuid)
returns void language sql security definer set search_path = '' as $$
  select private.ec_ad_spend_to_expenses(p_account);
$$;

/**
 * Real profit per unit sold of each product between two days: sales (ex GST,
 * less refunds) - landed cost - its share of shipping, packaging and payment /
 * platform fees. Used for each ad's real profit (purchases x profit per sale - spend).
 */
create or replace function public.ec_product_unit_profit(p_from date, p_to date)
returns table (product_id uuid, units int, revenue numeric, profit numeric, profit_per_unit numeric, orders int)
language sql stable security definer set search_path = '' as $$
  with biz as (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1),
  lines as (
    select i.product_id, i.order_id, (i.quantity - i.refunded_quantity) as qty,
      i.total * case when o.total > 0 then (o.total - o.tax_total) / o.total else 1 end as net,
      (i.quantity - i.refunded_quantity) * coalesce(i.unit_cost, 0) as cost,
      (o.shipping_cost + o.packaging_cost + o.fees_total + o.platform_fees) * case when o.subtotal > 0 then i.total / o.subtotal else 0 end as overhead
    from public.ec_order_items i join public.ec_orders o on o.id = i.order_id join biz on o.business_id = biz.id
    where o.status not in ('cancelled') and o.payment_status <> 'failed' and o.placed_at::date between p_from and p_to and i.product_id is not null
  )
  select product_id, sum(qty)::int, round(sum(net), 2), round(sum(net - cost - overhead), 2),
    case when sum(qty) > 0 then round(sum(net - cost - overhead) / sum(qty), 2) else 0 end, count(distinct order_id)::int
  from lines group by product_id;
$$;

-- ---------------------------------------------------------------------
-- Who can see what (owners; staff who may see money). Everything is
-- written by the ec-meta function with the server key.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['ec_ad_connections', 'ec_ad_accounts', 'ec_ad_campaigns', 'ec_ad_sets', 'ec_ads', 'ec_ad_daily'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "owner sees %s" on public.%I', t, t);
    execute format('create policy "owner sees %s" on public.%I for select to authenticated using (public.is_business_owner(business_id) or public.ec_staff_can(business_id, ''view_money''))', t, t);
  end loop;
end;
$$;
-- The owner picks which accounts to track and which product each ad / campaign sells.
drop policy if exists "owner picks ec ad accounts" on public.ec_ad_accounts;
create policy "owner picks ec ad accounts" on public.ec_ad_accounts for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owner links ec ads" on public.ec_ads;
create policy "owner links ec ads" on public.ec_ads for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owner links ec ad campaigns" on public.ec_ad_campaigns;
create policy "owner links ec ad campaigns" on public.ec_ad_campaigns for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
alter table public.ec_ad_secrets enable row level security;
alter table public.ec_ad_spend_expenses enable row level security;

revoke all on function private.ec_ad_spend_to_expenses(uuid) from public, anon, authenticated;
revoke all on function public.ec_ad_sync_done(uuid) from public, anon, authenticated;
grant execute on function public.ec_ad_sync_done(uuid) to service_role;
revoke all on function public.ec_product_unit_profit(date, date) from public, anon;
grant execute on function public.ec_product_unit_profit(date, date) to authenticated;

-- Every 3 hours: new ad stats (ec-meta).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'ec-meta-sync';
    perform cron.schedule('ec-meta-sync', '15 */3 * * *', $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/ec-meta',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
        body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 60000)
      where exists (select 1 from public.ec_ad_connections where status = 'connected')
    $job$);
  end if;
end;
$$;
