-- =====================================================================
-- NexGain E-commerce (System 8), part 7: money, analytics, AI, calendar &
-- planning, events & markets, tasks / SOPs / documents, wholesale and
-- subscriptions. Rules: docs/ecommerce/RULES.md.
-- Run after 20270105000000_ec_meta_ads.sql.
--
--   * ec_dashboard(): Home's profit is now REAL profit: sales (less GST when
--     registered, less refunds) minus product costs, shipping, packaging,
--     fees, stock written off, ad spend and other expenses.
--   * Money: payouts matched to bank deposits (the owner confirms),
--     software & subscriptions tracker, monthly budgets, loans (incl. stock
--     loans), tax registrations (GST, UK VAT, US sales tax...).
--   * Analytics: goals and competitor price watch.
--   * Calendar & planning: launches, sale events, content, photoshoots
--     (ec_plan_items) and a photo library (ec_photos).
--   * Events & markets: stall fee, costs, the stock location used and the
--     sales / profit of each event (ec_market_report).
--   * Tasks (with repeats), SOPs, documents (with expiry dates) and
--     compliance check-ups.
--   * Wholesale: stockists, price lists with minimum order quantities,
--     wholesale orders with invoice numbers, payment terms and due dates.
--   * Subscriptions: subscribers, renewals, failed payments (MRR on screen).
--   * Daily reminders (8am Brisbane) to Notifications: overdue invoices,
--     renewals, repayments, expiring documents, compliance check-ups,
--     subscription renewals and failed payments, overdue tasks.
--   * Weekly summary: Monday 7am Brisbane (the ec-flows function, action weekly).
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Money: software & subscriptions the business pays for
-- ---------------------------------------------------------------------
create table if not exists public.ec_software (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  category text not null default 'Software' check (length(category) <= 60),
  cost numeric(12, 2) not null default 0 check (cost >= 0),
  currency text not null default 'AUD' check (length(currency) = 3),
  billing text not null default 'monthly' check (billing in ('weekly', 'monthly', 'quarterly', 'yearly')),
  next_renewal date,
  active boolean not null default true,
  url text not null default '' check (length(url) <= 500),
  notes text not null default '' check (length(notes) <= 1000),
  reminded_for date,
  created_at timestamptz not null default now()
);
create index if not exists ec_software_business on public.ec_software (business_id, active, next_renewal);

-- Monthly budget per expense category ("Advertising: $1,500 in March").
create table if not exists public.ec_budgets (
  business_id uuid not null references public.businesses (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  category text not null check (length(btrim(category)) between 1 and 60),
  amount numeric(12, 2) not null check (amount >= 0),
  primary key (business_id, month, category)
);

-- Loans: business loans, stock loans (e.g. Shopify Capital), cards, BNPL.
create table if not exists public.ec_loans (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  lender text not null check (length(btrim(lender)) between 1 and 120),
  kind text not null default 'stock_loan' check (kind in ('stock_loan', 'business_loan', 'credit_card', 'line_of_credit', 'bnpl', 'other')),
  amount_borrowed numeric(12, 2) not null default 0 check (amount_borrowed >= 0),
  -- Total to pay back (borrowed + interest / fixed fee), if known.
  total_to_repay numeric(12, 2) check (total_to_repay is null or total_to_repay >= 0),
  interest_rate numeric(6, 3) check (interest_rate is null or interest_rate between 0 and 100),
  repayment numeric(12, 2) not null default 0 check (repayment >= 0),
  frequency text not null default 'monthly' check (frequency in ('daily', 'weekly', 'fortnightly', 'monthly', 'percent_of_sales')),
  -- percent_of_sales loans (Shopify Capital...): the % of each day's sales.
  percent_of_sales numeric(5, 2) check (percent_of_sales is null or percent_of_sales between 0 and 100),
  started_on date,
  next_due date,
  purchase_order_id uuid references public.ec_purchase_orders (id) on delete set null,
  notes text not null default '' check (length(notes) <= 1000),
  closed boolean not null default false,
  reminded_for date,
  created_at timestamptz not null default now()
);
create index if not exists ec_loans_business on public.ec_loans (business_id, closed);

create table if not exists public.ec_loan_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  loan_id uuid not null references public.ec_loans (id) on delete cascade,
  paid_on date not null default current_date,
  amount numeric(12, 2) not null check (amount > 0),
  notes text not null default '' check (length(notes) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists ec_loan_payments_loan on public.ec_loan_payments (loan_id, paid_on desc);

-- Where the business is registered for tax (GST in Australia, VAT in the
-- UK, sales tax in US states...). Overseas sales per country are worked out
-- from orders, so the owner sees when a threshold is getting close.
create table if not exists public.ec_tax_registrations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  country text not null check (country ~ '^[A-Z]{2}$'),
  region text not null default '' check (length(region) <= 60),
  kind text not null default 'gst' check (kind in ('gst', 'vat', 'sales_tax', 'other')),
  registered boolean not null default false,
  number text not null default '' check (length(number) <= 60),
  rate numeric(5, 2) check (rate is null or rate between 0 and 100),
  threshold numeric(14, 2) check (threshold is null or threshold >= 0),
  threshold_currency text not null default 'AUD' check (length(threshold_currency) = 3),
  notes text not null default '' check (length(notes) <= 1000),
  created_at timestamptz not null default now(),
  unique (business_id, country, region, kind)
);

-- Payouts matched to the bank deposit (the owner confirms each match).
create or replace function public.ec_confirm_payout(p_payout uuid, p_bank_transaction uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select business_id from public.ec_payouts where id = p_payout);
begin
  if biz is null or not public.is_business_owner(biz) then raise exception 'That payout isn''t in your business.'; end if;
  if p_bank_transaction is not null and not exists (select 1 from public.bank_transactions where id = p_bank_transaction and business_id = biz) then
    raise exception 'That bank deposit isn''t in your business.';
  end if;
  update public.ec_payouts
  set bank_transaction_id = p_bank_transaction::text, confirmed_at = case when p_bank_transaction is null then null else now() end
  where id = p_payout;
end;
$$;

-- ---------------------------------------------------------------------
-- Analytics: goals and competitor prices
-- ---------------------------------------------------------------------
create table if not exists public.ec_goals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  metric text not null check (metric in ('sales', 'profit', 'orders', 'average_order', 'new_customers', 'repeat_rate')),
  period text not null default 'month' check (period in ('week', 'month', 'quarter', 'year')),
  target numeric(14, 2) not null check (target > 0),
  starts_on date not null default date_trunc('month', current_date)::date,
  notes text not null default '' check (length(notes) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists ec_goals_business on public.ec_goals (business_id, starts_on desc);

-- Competitor prices, one row per check (so the history shows).
create table if not exists public.ec_competitor_prices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  product_id uuid references public.products (id) on delete cascade,
  competitor text not null check (length(btrim(competitor)) between 1 and 120),
  url text not null default '' check (length(url) <= 1000),
  price numeric(12, 2) not null check (price >= 0),
  shipping numeric(12, 2) check (shipping is null or shipping >= 0),
  checked_on date not null default current_date,
  notes text not null default '' check (length(notes) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists ec_competitor_prices_product on public.ec_competitor_prices (business_id, product_id, checked_on desc);

-- ---------------------------------------------------------------------
-- Calendar & planning
-- ---------------------------------------------------------------------
create table if not exists public.ec_plan_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('launch', 'sale', 'content', 'photoshoot', 'other')),
  title text not null check (length(btrim(title)) between 1 and 200),
  starts_on date not null,
  ends_on date,
  status text not null default 'planned' check (status in ('idea', 'planned', 'in_progress', 'done', 'cancelled')),
  -- Content: instagram, tiktok, facebook, email, blog, other.
  platform text not null default '' check (length(platform) <= 40),
  product_ids uuid[] not null default '{}',
  discount_code text not null default '' check (length(discount_code) <= 40),
  -- [{ "text": "Order samples", "done": false }]
  checklist jsonb not null default '[]' check (jsonb_typeof(checklist) = 'array'),
  caption text not null default '' check (length(caption) <= 5000),
  location text not null default '' check (length(location) <= 300),
  budget numeric(12, 2) check (budget is null or budget >= 0),
  assignee_id uuid references public.employees (id) on delete set null,
  notes text not null default '' check (length(notes) <= 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ec_plan_items_dates check (ends_on is null or ends_on >= starts_on)
);
create index if not exists ec_plan_items_business on public.ec_plan_items (business_id, starts_on);

-- Photo library (files in the private business-files bucket, under the business's folder).
create table if not exists public.ec_photos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  path text not null check (length(path) between 1 and 500),
  product_id uuid references public.products (id) on delete set null,
  plan_item_id uuid references public.ec_plan_items (id) on delete set null,
  tags text[] not null default '{}',
  caption text not null default '' check (length(caption) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists ec_photos_business on public.ec_photos (business_id, created_at desc);

-- ---------------------------------------------------------------------
-- Events & markets
-- ---------------------------------------------------------------------
create table if not exists public.ec_market_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 200),
  starts_on date not null,
  ends_on date,
  venue text not null default '' check (length(venue) <= 300),
  stall_fee numeric(12, 2) not null default 0 check (stall_fee >= 0),
  other_costs numeric(12, 2) not null default 0 check (other_costs >= 0),
  -- The stock location the stall sells from (a "Market" location).
  location_id uuid references public.store_locations (id) on delete set null,
  status text not null default 'planned' check (status in ('planned', 'booked', 'done', 'cancelled')),
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  constraint ec_market_events_dates check (ends_on is null or ends_on >= starts_on)
);
create index if not exists ec_market_events_business on public.ec_market_events (business_id, starts_on desc);

alter table public.ec_orders add column if not exists market_event_id uuid references public.ec_market_events (id) on delete set null;
create index if not exists ec_orders_market_event on public.ec_orders (market_event_id) where market_event_id is not null;

/**
 * Each event's sales and profit: orders tagged with the event, plus in-person
 * / market orders on the event's days that aren't tagged to another event.
 */
create or replace function public.ec_market_report()
returns table (event_id uuid, orders int, sales numeric, goods numeric, fees numeric, profit numeric)
language sql stable security definer set search_path = '' as $$
  with biz as (
    select b.id, coalesce(nullif(b.timezone, ''), 'Australia/Brisbane') as tz, coalesce(b.gst_registered, false) as gst
    from public.businesses b
    where b.owner_id = auth.uid() or (b.id = public.my_employee_business_id() and public.ec_staff_can(b.id, 'view_money'))
  ),
  m as (
    select e.id, e.business_id, e.starts_on, coalesce(e.ends_on, e.starts_on) as ends_on, e.stall_fee + e.other_costs as costs
    from public.ec_market_events e join biz on biz.id = e.business_id
  ),
  o as (
    select m.id as event_id, x.total, x.tax_total, x.refunded_total, x.cost_total, x.fees_total + x.platform_fees as fees, biz.gst
    from m join biz on biz.id = m.business_id
    join public.ec_orders x on x.business_id = m.business_id
    left join public.ec_channels c on c.id = x.channel_id
    where x.status <> 'cancelled' and x.payment_status <> 'failed'
      and (x.market_event_id = m.id
        or (x.market_event_id is null and c.kind in ('markets', 'in_person')
          and (x.placed_at at time zone biz.tz)::date between m.starts_on and m.ends_on))
  )
  select m.id,
    count(o.event_id)::int,
    coalesce(sum(o.total - o.refunded_total), 0),
    coalesce(sum(o.cost_total), 0),
    coalesce(sum(o.fees), 0),
    round(coalesce(sum(o.total - o.refunded_total - case when o.gst then o.tax_total else 0 end - o.cost_total - o.fees), 0) - m.costs, 2)
  from m left join o on o.event_id = m.id
  group by m.id, m.costs;
$$;

-- ---------------------------------------------------------------------
-- Tasks, SOPs, documents and compliance
-- ---------------------------------------------------------------------
create table if not exists public.ec_sops (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  category text not null default '' check (length(category) <= 60),
  -- ["Check the order notes", "Pick the items"...]
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  staff_can_see boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.ec_tasks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 300),
  notes text not null default '' check (length(notes) <= 3000),
  due_on date,
  assignee_id uuid references public.employees (id) on delete set null,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  sop_id uuid references public.ec_sops (id) on delete set null,
  plan_item_id uuid references public.ec_plan_items (id) on delete cascade,
  repeat text not null default 'none' check (repeat in ('none', 'daily', 'weekly', 'monthly')),
  done_at timestamptz,
  done_by uuid,
  reminded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ec_tasks_business on public.ec_tasks (business_id, status, due_on);
create index if not exists ec_tasks_assignee on public.ec_tasks (assignee_id, status) where assignee_id is not null;

-- A repeating task that's done comes back with its next due date.
create or replace function private.ec_task_done()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'done' and old.status <> 'done' then
    new.done_at := now();
    new.done_by := auth.uid();
    if new.repeat <> 'none' then
      insert into public.ec_tasks (business_id, title, notes, due_on, assignee_id, priority, sop_id, repeat)
      values (new.business_id, new.title, new.notes,
        coalesce(new.due_on, current_date) + case new.repeat when 'daily' then interval '1 day' when 'weekly' then interval '7 days' else interval '1 month' end,
        new.assignee_id, new.priority, new.sop_id, new.repeat);
    end if;
  elsif new.status <> 'done' then
    new.done_at := null;
    new.done_by := null;
  end if;
  return new;
end;
$$;
drop trigger if exists ec_tasks_done on public.ec_tasks;
create trigger ec_tasks_done before update of status on public.ec_tasks for each row execute function private.ec_task_done();

create table if not exists public.ec_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  kind text not null default 'other' check (kind in ('policy', 'certificate', 'contract', 'licence', 'insurance', 'compliance', 'supplier', 'other')),
  -- Written policies (returns, shipping, privacy, terms) live here as text.
  body text not null default '' check (length(body) <= 50000),
  -- An uploaded file in the private business-files bucket.
  file_path text check (file_path is null or length(file_path) <= 500),
  expires_on date,
  staff_can_see boolean not null default false,
  notes text not null default '' check (length(notes) <= 2000),
  reminded_for date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ec_documents_business on public.ec_documents (business_id, kind);

-- Compliance check-ups (ACCC consumer law, TGA, labelling...): the list is in
-- the app; this keeps when each was last checked and when it's next due.
create table if not exists public.ec_compliance_checks (
  business_id uuid not null references public.businesses (id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]{1,60}$'),
  checked_on date,
  next_due date,
  not_relevant boolean not null default false,
  notes text not null default '' check (length(notes) <= 1000),
  reminded_for date,
  primary key (business_id, key)
);

-- ---------------------------------------------------------------------
-- Wholesale
-- ---------------------------------------------------------------------
create table if not exists public.ec_price_lists (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  -- Products not listed below are sold at the retail price less this %.
  percent_off numeric(5, 2) not null default 50 check (percent_off between 0 and 100),
  -- Smallest order (in dollars, ex shipping) a stockist can place.
  min_order_value numeric(12, 2) not null default 0 check (min_order_value >= 0),
  notes text not null default '' check (length(notes) <= 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.ec_price_list_items (
  price_list_id uuid not null references public.ec_price_lists (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  price numeric(12, 2) not null check (price >= 0),
  moq int not null default 1 check (moq >= 1),
  primary key (price_list_id, variant_id)
);

create table if not exists public.ec_wholesale_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid references public.pos_customers (id) on delete set null,
  business_name text not null check (length(btrim(business_name)) between 1 and 200),
  contact_name text not null default '' check (length(contact_name) <= 200),
  email text not null default '' check (length(email) <= 200),
  phone text not null default '' check (length(phone) <= 40),
  abn text not null default '' check (length(abn) <= 20),
  address text not null default '' check (length(address) <= 500),
  price_list_id uuid references public.ec_price_lists (id) on delete set null,
  terms_days int not null default 30 check (terms_days between 0 and 180),
  credit_limit numeric(12, 2) check (credit_limit is null or credit_limit >= 0),
  active boolean not null default true,
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists ec_wholesale_accounts_business on public.ec_wholesale_accounts (business_id, active);

alter table public.ec_orders add column if not exists wholesale_account_id uuid references public.ec_wholesale_accounts (id) on delete set null;
alter table public.ec_orders add column if not exists invoice_number text check (invoice_number is null or length(invoice_number) <= 40);
alter table public.ec_orders add column if not exists invoice_due date;
alter table public.ec_orders add column if not exists invoice_sent_at timestamptz;
alter table public.ec_orders add column if not exists invoice_paid_at timestamptz;
alter table public.ec_orders add column if not exists invoice_reminded_at timestamptz;
create index if not exists ec_orders_wholesale on public.ec_orders (business_id, wholesale_account_id) where wholesale_account_id is not null;
create unique index if not exists ec_orders_invoice_number on public.ec_orders (business_id, invoice_number) where invoice_number is not null;

/** Turns a new manual order into a wholesale order: invoice number (INV-0001...), due date from the stockist's terms. */
create or replace function public.ec_make_wholesale(p_order uuid, p_account uuid, p_paid boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o public.ec_orders;
  a public.ec_wholesale_accounts;
  v_number text;
begin
  select * into o from public.ec_orders where id = p_order;
  if o.id is null or not public.is_business_owner(o.business_id) then raise exception 'That order isn''t in your business.'; end if;
  select * into a from public.ec_wholesale_accounts where id = p_account and business_id = o.business_id;
  if a.id is null then raise exception 'That stockist isn''t in your business.'; end if;
  v_number := o.invoice_number;
  if v_number is null then
    perform pg_advisory_xact_lock(hashtext('ec_invoices:' || o.business_id::text));
    select 'INV-' || lpad((coalesce(max(nullif(regexp_replace(invoice_number, '\D', '', 'g'), '')::bigint), 0) + 1)::text, 4, '0')
    into v_number from public.ec_orders where business_id = o.business_id and invoice_number like 'INV-%';
  end if;
  update public.ec_orders
  set wholesale_account_id = a.id, invoice_number = v_number,
    customer_id = coalesce(customer_id, a.customer_id),
    invoice_due = coalesce(invoice_due, (placed_at at time zone 'UTC')::date + a.terms_days),
    payment_status = case when p_paid then 'paid' else 'pending' end,
    invoice_paid_at = case when p_paid then now() else null end
  where id = o.id;
  return v_number;
end;
$$;

/** Marks a wholesale invoice paid (or not paid), or as sent / reminded. */
create or replace function public.ec_wholesale_invoice(p_order uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz uuid := (select business_id from public.ec_orders where id = p_order and wholesale_account_id is not null);
begin
  if biz is null or not public.is_business_owner(biz) then raise exception 'That invoice isn''t in your business.'; end if;
  if p_action = 'paid' then
    update public.ec_orders set invoice_paid_at = now(), payment_status = 'paid' where id = p_order;
  elsif p_action = 'unpaid' then
    update public.ec_orders set invoice_paid_at = null, payment_status = 'pending' where id = p_order;
  elsif p_action = 'sent' then
    update public.ec_orders set invoice_sent_at = now() where id = p_order;
  elsif p_action = 'reminded' then
    update public.ec_orders set invoice_reminded_at = now() where id = p_order;
  else
    raise exception 'Unknown action.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Subscriptions (subscription boxes, repeat deliveries)
-- ---------------------------------------------------------------------
create table if not exists public.ec_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid references public.pos_customers (id) on delete set null,
  customer_name text not null default '' check (length(customer_name) <= 200),
  email text not null default '' check (length(email) <= 200),
  plan text not null check (length(btrim(plan)) between 1 and 200),
  product_id uuid references public.products (id) on delete set null,
  price numeric(12, 2) not null default 0 check (price >= 0),
  every text not null default 'month' check (every in ('week', 'fortnight', 'month', 'quarter', 'year')),
  status text not null default 'active' check (status in ('active', 'paused', 'past_due', 'cancelled')),
  started_on date not null default current_date,
  next_renewal date,
  cancelled_on date,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  failed_payments int not null default 0 check (failed_payments >= 0),
  last_failed_on date,
  source text not null default 'manual' check (source in ('manual', 'shopify', 'stripe', 'other')),
  notes text not null default '' check (length(notes) <= 2000),
  reminded_for date,
  created_at timestamptz not null default now()
);
create index if not exists ec_subscriptions_business on public.ec_subscriptions (business_id, status, next_renewal);

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  -- Owner only (staff money access is set per person in part 8).
  foreach t in array array['ec_software', 'ec_budgets', 'ec_loans', 'ec_loan_payments', 'ec_tax_registrations', 'ec_goals',
    'ec_competitor_prices', 'ec_plan_items', 'ec_photos', 'ec_market_events', 'ec_sops', 'ec_tasks', 'ec_documents',
    'ec_compliance_checks', 'ec_price_lists', 'ec_price_list_items', 'ec_wholesale_accounts', 'ec_subscriptions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "owner manages %s" on public.%I', t, t);
    execute format('create policy "owner manages %s" on public.%I for all to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id))', t, t);
  end loop;
  -- Staff allowed to see money can see (not change) the money pages.
  foreach t in array array['ec_software', 'ec_budgets', 'ec_loans', 'ec_loan_payments', 'ec_tax_registrations', 'ec_goals'] loop
    execute format('drop policy if exists "money staff see %s" on public.%I', t, t);
    execute format('create policy "money staff see %s" on public.%I for select to authenticated using (public.ec_staff_can(business_id, ''view_money''))', t, t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Home: real profit
-- ---------------------------------------------------------------------
create or replace function public.ec_dashboard(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select b.id, coalesce(nullif(b.timezone, ''), 'Australia/Brisbane') as tz, coalesce(b.gst_registered, false) as gst
    from public.businesses b where b.id = (select id from public.businesses where owner_id = auth.uid() limit 1)
  ),
  t as (
    select coalesce(sum(d.orders), 0)::int as orders, coalesce(sum(d.revenue), 0) as revenue, coalesce(sum(d.refunds), 0) as refunds,
      coalesce(sum(d.fees), 0) as fees, coalesce(sum(d.cost_of_goods), 0) as cogs, coalesce(sum(d.shipping_cost), 0) as shipping,
      coalesce(sum(d.units), 0)::int as units
    from public.ec_daily_totals d, me where d.business_id = me.id and d.day between p_from and p_to
  ),
  x as (
    -- GST collected (sales are shown incl. GST; profit is worked out without it).
    select coalesce(sum(case when me.gst then o.tax_total * (1 - case when o.total > 0 then least(o.refunded_total / o.total, 1) else 0 end) else 0 end), 0) as gst
    from public.ec_orders o, me
    where o.business_id = me.id and o.status <> 'cancelled' and o.payment_status <> 'failed'
      and o.placed_at >= (p_from::timestamp at time zone me.tz) and o.placed_at < ((p_to + 1)::timestamp at time zone me.tz)
  ),
  c as (
    select
      (select coalesce(sum(a.spend), 0) from public.ec_ad_daily a, me where a.business_id = me.id and a.day between p_from and p_to) as ads,
      -- Ad spend comes from Meta above, so its "Advertising" lines aren't counted twice.
      (select coalesce(sum(e.amount), 0) from public.expenses e, me where e.business_id = me.id and e.date between p_from and p_to
        and coalesce(e.source, '') <> 'ads') as expenses,
      (select coalesce(sum(w.total), 0) from public.ec_stock_costs w, me where w.business_id = me.id and w.happened_on between p_from and p_to) as write_offs
  )
  select jsonb_build_object(
    'orders', t.orders,
    'revenue', t.revenue - t.refunds,
    'grossProfit', round(t.revenue - t.refunds - x.gst - t.cogs - t.fees - t.shipping, 2),
    'profit', round(t.revenue - t.refunds - x.gst - t.cogs - t.fees - t.shipping - c.ads - c.expenses - c.write_offs, 2),
    'gst', round(x.gst, 2),
    'adSpend', round(c.ads, 2),
    'expenses', round(c.expenses, 2),
    'writeOffs', round(c.write_offs, 2),
    'averageOrder', case when t.orders > 0 then round((t.revenue - t.refunds) / t.orders, 2) else 0 end,
    'units', t.units,
    'costsKnown', t.cogs > 0,
    'toShip', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.status in ('unfulfilled', 'packing', 'packed') and o.payment_status in ('paid', 'partially_refunded')),
    'late', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.status in ('unfulfilled', 'packing', 'packed', 'on_hold')
      and o.ship_by < (now() at time zone me.tz)::date),
    'lowStock', (select count(*) from public.product_variants v join public.products p on p.id = v.product_id, me
      where v.business_id = me.id and not p.archived and p.ec_status = 'active' and not p.is_bundle
        and coalesce(v.stock_mode, p.stock_mode) = 'tracked'
        and coalesce((select sum(l.quantity) from public.stock_levels l where l.variant_id = v.id), 0) <= p.low_stock_level)
      + (select count(*) from public.ec_materials m, me where m.business_id = me.id and not m.archived and m.reorder_level > 0 and m.quantity <= m.reorder_level)
      + (select count(*) from public.ec_packaging k, me where k.business_id = me.id and not k.archived and k.reorder_level > 0 and k.quantity <= k.reorder_level),
    'deliveriesDue', (select count(*) from public.ec_purchase_orders po, me where po.business_id = me.id
      and po.status in ('sent', 'confirmed', 'deposit_paid', 'in_production', 'shipped', 'in_transit', 'arrived', 'partially_received')
      and coalesce(po.expected_date, (now() at time zone me.tz)::date) <= (now() at time zone me.tz)::date + 7),
    'overdueInvoices', (select count(*) from public.ec_orders o, me where o.business_id = me.id and o.wholesale_account_id is not null
      and o.invoice_paid_at is null and o.status <> 'cancelled' and o.invoice_due < (now() at time zone me.tz)::date),
    'unanswered', (select count(*) from public.ec_conversations c, me where c.business_id = me.id and c.status = 'open'
      and c.last_inbound_at is not null and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)),
    'tasksDue', (select count(*) from public.ec_tasks k, me where k.business_id = me.id and k.status <> 'done' and k.due_on <= (now() at time zone me.tz)::date),
    'products', (select count(*) from public.products p, me where p.business_id = me.id and not p.archived),
    'channels', (select count(*) from public.ec_channels c, me where c.business_id = me.id and c.kind <> 'manual'),
    'connected', (select count(*) from public.ec_channels c, me where c.business_id = me.id and c.status = 'connected')
  )
  from t, x, c;
$$;

-- ---------------------------------------------------------------------
-- Daily reminders (8am Brisbane) into the owner's Notifications
-- ---------------------------------------------------------------------
create or replace function private.ec_daily_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  -- Wholesale invoices overdue (once a week per invoice).
  for r in
    select o.id, o.business_id, b.owner_id, o.invoice_number, o.total - o.refunded_total as owing, o.invoice_due, a.business_name
    from public.ec_orders o join public.businesses b on b.id = o.business_id
    join public.ec_wholesale_accounts a on a.id = o.wholesale_account_id
    where o.invoice_paid_at is null and o.status <> 'cancelled' and o.invoice_due < current_date
      and (o.invoice_reminded_at is null or o.invoice_reminded_at < now() - interval '7 days')
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_invoice_overdue', 'Wholesale invoice overdue',
      r.invoice_number || ' · ' || r.business_name,
      r.business_name || ' hasn''t paid invoice ' || r.invoice_number || ' ($' || to_char(r.owing, 'FM999,999,990.00') || ', due ' || to_char(r.invoice_due, 'DD Mon') || '). Open Wholesale to send a reminder.', r.id);
    update public.ec_orders set invoice_reminded_at = now() where id = r.id;
  end loop;

  -- Software renewing in the next 3 days.
  for r in
    select s.id, s.business_id, b.owner_id, s.name, s.cost, s.currency, s.next_renewal
    from public.ec_software s join public.businesses b on b.id = s.business_id
    where s.active and s.next_renewal between current_date and current_date + 3 and s.reminded_for is distinct from s.next_renewal
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_software_renewal', r.name || ' renews soon',
      to_char(r.next_renewal, 'DD Mon') || ' · ' || r.currency || ' ' || to_char(r.cost, 'FM999,990.00'),
      r.name || ' renews on ' || to_char(r.next_renewal, 'DD Mon') || ' (' || r.currency || ' ' || to_char(r.cost, 'FM999,990.00') || '). Cancel it before then if you don''t use it.', r.id);
    update public.ec_software set reminded_for = r.next_renewal where id = r.id;
  end loop;

  -- Loan repayments due in the next 3 days.
  for r in
    select l.id, l.business_id, b.owner_id, l.lender, l.repayment, l.next_due
    from public.ec_loans l join public.businesses b on b.id = l.business_id
    where not l.closed and l.next_due between current_date and current_date + 3 and l.reminded_for is distinct from l.next_due
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_loan_due', 'Repayment due: ' || r.lender,
      to_char(r.next_due, 'DD Mon') || ' · $' || to_char(r.repayment, 'FM999,990.00'),
      'Your ' || r.lender || ' repayment of $' || to_char(r.repayment, 'FM999,990.00') || ' is due on ' || to_char(r.next_due, 'DD Mon') || '.', r.id);
    update public.ec_loans set reminded_for = r.next_due where id = r.id;
  end loop;

  -- Documents expiring in the next 30 days (certificates, insurance, licences).
  for r in
    select d.id, d.business_id, b.owner_id, d.title, d.expires_on
    from public.ec_documents d join public.businesses b on b.id = d.business_id
    where d.expires_on between current_date and current_date + 30 and d.reminded_for is distinct from d.expires_on
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_document_expiring', r.title || ' expires soon', 'Expires ' || to_char(r.expires_on, 'DD Mon YYYY'),
      r.title || ' expires on ' || to_char(r.expires_on, 'DD Mon YYYY') || '. Renew it and add the new copy in Documents.', r.id);
    update public.ec_documents set reminded_for = r.expires_on where id = r.id;
  end loop;

  -- Compliance check-ups due.
  for r in
    select c.business_id, c.key, b.owner_id, c.next_due
    from public.ec_compliance_checks c join public.businesses b on b.id = c.business_id
    where not c.not_relevant and c.next_due <= current_date and c.reminded_for is distinct from c.next_due
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body)
    values (r.business_id, r.owner_id, 'owner', 'ec_compliance_due', 'Compliance check-up due', replace(r.key, '_', ' '),
      'It''s time to check this again: ' || replace(r.key, '_', ' ') || '. Open Tasks & SOPs › Compliance.');
    update public.ec_compliance_checks set reminded_for = r.next_due where business_id = r.business_id and key = r.key;
  end loop;

  -- Subscriptions: payments failed, and renewals to pack in the next 2 days (one note per business).
  for r in
    select s.business_id, b.owner_id,
      count(*) filter (where s.status = 'past_due') as failed,
      count(*) filter (where s.status = 'active' and s.next_renewal between current_date and current_date + 2) as renewing
    from public.ec_subscriptions s join public.businesses b on b.id = s.business_id
    where s.status in ('active', 'past_due') and s.reminded_for is distinct from current_date
    group by s.business_id, b.owner_id
  loop
    if r.failed > 0 or r.renewing > 0 then
      insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body)
      values (r.business_id, r.owner_id, 'owner', 'ec_subscriptions', 'Subscriptions today',
        r.renewing || ' renewing · ' || r.failed || ' failed payment' || case when r.failed = 1 then '' else 's' end,
        case when r.renewing > 0 then r.renewing || ' subscription' || case when r.renewing = 1 then '' else 's' end || ' renew in the next 2 days (boxes to pack). ' else '' end
        || case when r.failed > 0 then r.failed || ' subscriber' || case when r.failed = 1 then '''s' else 's''' end || ' payment failed: contact them to update their card.' else '' end);
    end if;
    update public.ec_subscriptions set reminded_for = current_date where business_id = r.business_id and status in ('active', 'past_due');
  end loop;

  -- Overdue tasks (one note per business per day).
  for r in
    select k.business_id, b.owner_id, count(*) as n
    from public.ec_tasks k join public.businesses b on b.id = k.business_id
    where k.status <> 'done' and k.due_on < current_date and (k.reminded_at is null or k.reminded_at < now() - interval '20 hours')
    group by k.business_id, b.owner_id
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body)
    values (r.business_id, r.owner_id, 'owner', 'ec_tasks_overdue', 'Tasks overdue', r.n || ' task' || case when r.n = 1 then '' else 's' end,
      'You have ' || r.n || ' overdue task' || case when r.n = 1 then '' else 's' end || '. Open Tasks & SOPs to catch up or move the dates.');
    update public.ec_tasks set reminded_at = now() where business_id = r.business_id and status <> 'done' and due_on < current_date;
  end loop;
end;
$$;

revoke all on function private.ec_daily_reminders() from public, anon, authenticated;
revoke all on function private.ec_task_done() from public, anon, authenticated;
revoke all on function public.ec_confirm_payout(uuid, uuid) from public, anon;
revoke all on function public.ec_market_report() from public, anon;
revoke all on function public.ec_make_wholesale(uuid, uuid, boolean) from public, anon;
revoke all on function public.ec_wholesale_invoice(uuid, text) from public, anon;
revoke all on function public.ec_dashboard(date, date) from public, anon;
grant execute on function public.ec_confirm_payout(uuid, uuid) to authenticated;
grant execute on function public.ec_market_report() to authenticated;
grant execute on function public.ec_make_wholesale(uuid, uuid, boolean) to authenticated;
grant execute on function public.ec_wholesale_invoice(uuid, text) to authenticated;
grant execute on function public.ec_dashboard(date, date) to authenticated;

-- ---------------------------------------------------------------------
-- Timers
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- 8am Brisbane = 22:00 UTC.
    perform cron.schedule('ec-daily-reminders', '0 22 * * *', 'select private.ec_daily_reminders()');
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      -- Weekly summary: Monday 7am Brisbane = Sunday 21:00 UTC.
      perform cron.schedule('ec-weekly', '0 21 * * 0', $job$
        select net.http_post(
          url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/ec-flows',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
          body := '{"action":"weekly"}'::jsonb, timeout_milliseconds := 60000)
        where exists (select 1 from public.businesses where system_type = 'ecommerce')
      $job$);
    end if;
  end if;
end;
$$;
