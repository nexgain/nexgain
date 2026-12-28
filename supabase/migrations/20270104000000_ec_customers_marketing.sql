-- =====================================================================
-- NexGain E-commerce (System 8), part 5: customers, customer service,
-- reviews & marketing. Rules: docs/ecommerce/RULES.md.
-- Run after 20270103000000_ec_shipping_returns.sql.
--
--   * Customers: NexGain Retail's pos_customers (merged by email / phone,
--     marketing consent, unsubscribe link), filled from every channel's
--     orders, with tags, notes, birthday, channels, total spent, orders,
--     first / last order. Groups: VIP, repeat, one-time, at risk, new.
--   * ec_flows (+ log): automatic emails (welcome, after purchase, review
--     request after delivery, win-back with a discount, birthday discount,
--     back in stock), sent from the owner's own Gmail / Outlook by the
--     ec-flows function, ONLY to customers who agreed to marketing and
--     haven't unsubscribed (Spam Act), each with the unsubscribe link.
--     Back-in-stock alerts go only to people who asked for them.
--   * ec_conversations (+ messages, saved replies): the customer service
--     inbox (email now; Instagram, Messenger, Shopify chat, TikTok when
--     connected), assigned to staff, open / closed, reply times.
--   * ec_reviews: ratings per product, bad review alerts, replies.
--   * ec_discounts: discount codes (synced to Shopify for % / $ off), uses,
--     revenue and profit after discount.
--   * ec_partners: influencers (gifted products, posted, link, code, sales,
--     commission) and affiliates (code + commission).
--   * ec_loyalty_settings / ec_loyalty_ledger: points earned on paid orders.
--   * ec_gift_cards (+ ledger): gift card balances.
--
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Customers (Retail's pos_customers, with e-commerce details)
-- ---------------------------------------------------------------------
alter table public.pos_customers add column if not exists tags text[] not null default '{}';
alter table public.pos_customers add column if not exists notes text not null default '' check (length(notes) <= 5000);
alter table public.pos_customers add column if not exists birthday date;
alter table public.pos_customers add column if not exists channels text[] not null default '{}';
alter table public.pos_customers add column if not exists total_spent numeric(12, 2) not null default 0;
alter table public.pos_customers add column if not exists orders_count int not null default 0;
alter table public.pos_customers add column if not exists first_order_at timestamptz;
alter table public.pos_customers add column if not exists last_order_at timestamptz;
create index if not exists pos_customers_email on public.pos_customers (business_id, lower(email));
create index if not exists pos_customers_last_order on public.pos_customers (business_id, last_order_at desc);

/** Totals for one customer from their e-commerce orders (paid, not cancelled, less refunds). */
create or replace function private.ec_customer_refresh(p_customer uuid)
returns void language sql security definer set search_path = '' as $$
  update public.pos_customers k set
    total_spent = coalesce(t.spent, 0), orders_count = coalesce(t.n, 0), first_order_at = t.first_at, last_order_at = t.last_at,
    channels = coalesce(t.channels, '{}')
  from (
    select sum(o.total - o.refunded_total) as spent, count(*)::int as n, min(o.placed_at) as first_at, max(o.placed_at) as last_at,
      array_agg(distinct c.kind) filter (where c.kind is not null) as channels
    from public.ec_orders o left join public.ec_channels c on c.id = o.channel_id
    where o.customer_id = p_customer and o.status <> 'cancelled' and o.payment_status <> 'failed'
  ) t
  where k.id = p_customer;
$$;

/**
 * Links an e-commerce order to its customer: the same email (or phone) is the
 * same customer, on every channel. A new customer is made when there's none.
 */
create or replace function private.ec_link_customer()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  cid uuid;
  em text := private.norm_email(new.customer_email);
  ph text := private.norm_phone(new.customer_phone);
  addr text;
begin
  if em = '' and ph = '' then return null; end if;
  select id into cid from public.pos_customers
  where business_id = new.business_id and ((em <> '' and private.norm_email(email) = em) or (ph <> '' and private.norm_phone(phone) = ph))
  order by (em <> '' and private.norm_email(email) = em) desc, first_seen limit 1;
  addr := case when new.shipping_address is null then '' else left(concat_ws(', ', new.shipping_address ->> 'address1', new.shipping_address ->> 'city',
    new.shipping_address ->> 'province', new.shipping_address ->> 'zip', new.shipping_address ->> 'country'), 500) end;
  if cid is null then
    insert into public.pos_customers (business_id, name, email, phone, address, first_seen, last_seen)
    values (new.business_id, left(new.customer_name, 200), left(lower(btrim(new.customer_email)), 200), left(new.customer_phone, 50), addr, new.placed_at, new.placed_at)
    returning id into cid;
  else
    update public.pos_customers set
      name = case when name = '' then left(new.customer_name, 200) else name end,
      email = case when email = '' then left(lower(btrim(new.customer_email)), 200) else email end,
      phone = case when phone = '' then left(new.customer_phone, 50) else phone end,
      address = case when addr <> '' then addr else address end,
      last_seen = greatest(last_seen, new.placed_at)
    where id = cid;
  end if;
  if new.customer_id is distinct from cid then
    update public.ec_orders set customer_id = cid where id = new.id;
  end if;
  perform private.ec_customer_refresh(cid);
  if tg_op = 'UPDATE' and old.customer_id is not null and old.customer_id <> cid then perform private.ec_customer_refresh(old.customer_id); end if;
  return null;
end;
$$;
drop trigger if exists ec_orders_customer on public.ec_orders;
create trigger ec_orders_customer after insert or update of customer_email, customer_phone, status, payment_status, total, refunded_total
  on public.ec_orders for each row execute function private.ec_link_customer();

-- Existing e-commerce orders are linked now.
do $$
declare
  o record;
begin
  for o in select id from public.ec_orders where customer_id is null and (customer_email <> '' or customer_phone <> '') loop
    update public.ec_orders set customer_email = customer_email where id = o.id;
  end loop;
end;
$$;

/** The customer group: vip, repeat, one_time, at_risk (no order in 90 days), new (first order in 30 days). */
create or replace function public.ec_customer_group(p_orders int, p_spent numeric, p_first timestamptz, p_last timestamptz, p_vip_spent numeric)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_orders = 0 then 'none'
    when p_vip_spent > 0 and p_spent >= p_vip_spent then 'vip'
    when p_last < now() - interval '90 days' then 'at_risk'
    when p_first > now() - interval '30 days' and p_orders = 1 then 'new'
    when p_orders >= 2 then 'repeat'
    else 'one_time' end;
$$;

/**
 * The Customers list (30 at a time): search, group filter, sort. VIP = the top
 * 10% by total spent (at least $200). Includes average order and lifetime value.
 */
create or replace function public.ec_customer_list(p_search text, p_group text, p_sort text, p_page int)
returns table (id uuid, name text, email text, phone text, tags text[], channels text[], total_spent numeric, orders_count int, average_order numeric,
  first_order_at timestamptz, last_order_at timestamptz, marketing_consent boolean, unsubscribed boolean, customer_group text, total_rows bigint)
language sql stable security definer set search_path = '' as $$
  with biz as (
    select b.id from public.businesses b
    where b.system_type = 'ecommerce' and (b.owner_id = auth.uid() or (b.id = public.my_employee_business_id() and public.ec_staff_can(b.id, 'view_customers')))
    limit 1
  ),
  vip as (
    select greatest(coalesce(percentile_cont(0.9) within group (order by k.total_spent), 0), 200)::numeric as spent
    from public.pos_customers k join biz on k.business_id = biz.id where k.orders_count > 0
  ),
  cl as (
    select k.*, public.ec_customer_group(k.orders_count, k.total_spent, k.first_order_at, k.last_order_at, vip.spent) as grp
    from public.pos_customers k join biz on k.business_id = biz.id, vip
    where (coalesce(btrim(p_search), '') = '' or k.name ilike '%' || btrim(p_search) || '%' or k.email ilike '%' || btrim(p_search) || '%'
      or k.phone ilike '%' || btrim(p_search) || '%' or btrim(p_search) ilike any (k.tags))
  )
  select r.id, r.name, r.email, r.phone, r.tags, r.channels, r.total_spent, r.orders_count,
    case when r.orders_count > 0 then round(r.total_spent / r.orders_count, 2) else 0 end,
    r.first_order_at, r.last_order_at, r.marketing_consent and r.unsubscribed_at is null, r.unsubscribed_at is not null, r.grp,
    count(*) over ()
  from cl r
  where coalesce(p_group, 'all') = 'all' or r.grp = p_group
  order by case when p_sort = 'spent' then r.total_spent end desc nulls last,
    case when p_sort = 'orders' then r.orders_count end desc nulls last,
    case when p_sort = 'name' then lower(r.name) end asc,
    r.last_order_at desc nulls last
  limit 30 offset greatest(coalesce(p_page, 0), 0) * 30;
$$;

/** Owner edits a customer: tags, notes, birthday, and marketing consent (only with their agreement; never after unsubscribing). */
create or replace function public.ec_update_customer(p_id uuid, p_tags text[], p_notes text, p_birthday date, p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  k public.pos_customers;
begin
  select * into k from public.pos_customers where id = p_id;
  if k.id is null or not public.is_business_owner(k.business_id) or (select system_type from public.businesses where id = k.business_id) <> 'ecommerce' then
    raise exception 'You can’t change this customer.' using errcode = 'NXS00';
  end if;
  if p_consent and k.unsubscribed_at is not null then raise exception 'This customer unsubscribed, so they can’t be sent marketing again.'; end if;
  update public.pos_customers set
    tags = coalesce((select array_agg(distinct left(btrim(t), 40)) from unnest(coalesce(p_tags, '{}')) t where btrim(t) <> ''), '{}'),
    notes = left(coalesce(p_notes, ''), 5000), birthday = p_birthday,
    marketing_consent = coalesce(p_consent, false), consent_at = case when p_consent and not k.marketing_consent then now() else consent_at end
  where id = p_id;
end;
$$;

drop policy if exists "staff see ec customers" on public.pos_customers;
create policy "staff see ec customers" on public.pos_customers for select to authenticated using (public.ec_staff_can(business_id, 'view_customers'));

-- ---------------------------------------------------------------------
-- Automatic follow-ups (flows)
-- ---------------------------------------------------------------------
create table if not exists public.ec_flows (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('welcome', 'post_purchase', 'review_request', 'win_back', 'birthday', 'back_in_stock')),
  enabled boolean not null default false,
  -- Days after the trigger (first order, delivery, last order...).
  delay_days int not null default 0 check (delay_days between 0 and 730),
  subject text not null default '' check (length(subject) <= 200),
  message text not null default '' check (length(message) <= 5000),
  discount_code text not null default '' check (length(discount_code) <= 60),
  updated_at timestamptz not null default now(),
  unique (business_id, kind)
);

create table if not exists public.ec_flow_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  flow_id uuid not null references public.ec_flows (id) on delete cascade,
  customer_id uuid references public.pos_customers (id) on delete set null,
  -- What it was about (an order, a variant, a year for birthdays): sent once per key.
  about text not null,
  email text not null default '',
  status text not null check (status in ('sent', 'skipped', 'failed')),
  reason text not null default '' check (length(reason) <= 300),
  sent_at timestamptz not null default now(),
  unique (flow_id, customer_id, about)
);
create index if not exists ec_flow_log_business on public.ec_flow_log (business_id, sent_at desc);

create table if not exists public.ec_back_in_stock (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  email text not null check (length(btrim(email)) between 3 and 200),
  name text not null default '' check (length(name) <= 200),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (variant_id, email)
);

/**
 * Who each enabled flow should email now (the ec-flows function sends them
 * and logs each one, so nobody is emailed twice for the same thing). Only
 * customers who agreed to marketing and haven't unsubscribed — except
 * back-in-stock, which only goes to people who asked to be told.
 */
create or replace function public.ec_flows_due()
returns table (business_id uuid, flow_id uuid, kind text, customer_id uuid, email text, name text, about text, unsubscribe_token text,
  subject text, message text, discount_code text, product_name text)
language sql stable security definer set search_path = '' as $$
  with f as (select fl.* from public.ec_flows fl join public.businesses b on b.id = fl.business_id where fl.enabled and b.system_type = 'ecommerce'),
  ok as (select k.* from public.pos_customers k where k.marketing_consent and k.unsubscribed_at is null and k.email <> '')
  -- Welcome: after the first order.
  select f.business_id, f.id, f.kind, k.id, k.email, k.name, 'welcome', k.unsubscribe_token, f.subject, f.message, f.discount_code, null::text
  from f join ok k on k.business_id = f.business_id
  where f.kind = 'welcome' and k.orders_count >= 1 and k.first_order_at <= now() - make_interval(days => f.delay_days) and k.first_order_at > now() - interval '60 days'
  union all
  -- After purchase / review request: each delivered (or shipped) order.
  select f.business_id, f.id, f.kind, k.id, k.email, k.name, 'order:' || o.id, k.unsubscribe_token, f.subject, f.message, f.discount_code,
    (select i.name from public.ec_order_items i where i.order_id = o.id order by i.sort limit 1)
  from f join public.ec_orders o on o.business_id = f.business_id join ok k on k.id = o.customer_id
  where f.kind in ('post_purchase', 'review_request') and o.status in ('shipped', 'delivered')
    and coalesce(o.delivered_at, o.shipped_at) <= now() - make_interval(days => f.delay_days)
    and coalesce(o.delivered_at, o.shipped_at) > now() - interval '45 days'
  union all
  -- Win-back: no order for delay_days (once per last order).
  select f.business_id, f.id, f.kind, k.id, k.email, k.name, 'last:' || to_char(k.last_order_at, 'YYYY-MM-DD'), k.unsubscribe_token, f.subject, f.message, f.discount_code, null
  from f join ok k on k.business_id = f.business_id
  where f.kind = 'win_back' and k.orders_count >= 1 and k.last_order_at <= now() - make_interval(days => greatest(f.delay_days, 30))
  union all
  -- Birthday: on (or delay_days before) their birthday, once a year.
  select f.business_id, f.id, f.kind, k.id, k.email, k.name, 'birthday:' || extract(year from now())::int, k.unsubscribe_token, f.subject, f.message, f.discount_code, null
  from f join ok k on k.business_id = f.business_id
  where f.kind = 'birthday' and k.birthday is not null
    and to_char(current_date + f.delay_days, 'MM-DD') = to_char(k.birthday, 'MM-DD')
  union all
  -- Back in stock: people who asked, once the variant has stock again.
  select f.business_id, f.id, f.kind, null::uuid, r.email, r.name, 'bis:' || r.id, coalesce(k.unsubscribe_token, ''), f.subject, f.message, f.discount_code,
    (select p.name from public.product_variants v join public.products p on p.id = v.product_id where v.id = r.variant_id)
  from f join public.ec_back_in_stock r on r.business_id = f.business_id
  left join public.pos_customers k on k.business_id = r.business_id and lower(k.email) = lower(r.email)
  where f.kind = 'back_in_stock' and r.notified_at is null and (k.unsubscribed_at is null)
    and coalesce((select sum(l.quantity) from public.stock_levels l where l.variant_id = r.variant_id), 0) > 0;
$$;
-- Only the ec-flows function (server key) may list who's due an email.
revoke all on function public.ec_flows_due() from public, anon, authenticated;
grant execute on function public.ec_flows_due() to service_role;

-- ---------------------------------------------------------------------
-- Customer service inbox
-- ---------------------------------------------------------------------
create table if not exists public.ec_conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  channel text not null default 'email' check (channel in ('email', 'instagram', 'messenger', 'shopify_chat', 'tiktok', 'manual')),
  external_thread_id text check (external_thread_id is null or length(external_thread_id) <= 300),
  customer_id uuid references public.pos_customers (id) on delete set null,
  customer_name text not null default '' check (length(customer_name) <= 200),
  customer_handle text not null default '' check (length(customer_handle) <= 200),
  subject text not null default '' check (length(subject) <= 300),
  status text not null default 'open' check (status in ('open', 'closed')),
  assigned_to uuid references public.employees (id) on delete set null,
  order_id uuid references public.ec_orders (id) on delete set null,
  unread boolean not null default true,
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  first_response_seconds int,
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, channel, external_thread_id)
);
create index if not exists ec_conversations_inbox on public.ec_conversations (business_id, status, last_message_at desc);
create index if not exists ec_conversations_assigned on public.ec_conversations (assigned_to) where status = 'open';

create table if not exists public.ec_conversation_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  conversation_id uuid not null references public.ec_conversations (id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  body text not null check (length(body) <= 20000),
  sender_name text not null default '' check (length(sender_name) <= 200),
  external_id text check (external_id is null or length(external_id) <= 300),
  -- Sent by: an employee (out), or null for the owner / the customer.
  sent_by uuid references public.employees (id) on delete set null,
  status text not null default 'sent' check (status in ('sent', 'sending', 'failed', 'received')),
  created_at timestamptz not null default now(),
  unique (conversation_id, external_id)
);
create index if not exists ec_conversation_messages_thread on public.ec_conversation_messages (conversation_id, created_at);

/** Keeps a conversation's times, unread flag and first reply time up to date. */
create or replace function private.ec_message_added()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c public.ec_conversations;
begin
  select * into c from public.ec_conversations where id = new.conversation_id;
  if new.direction = 'in' then
    update public.ec_conversations set last_message_at = greatest(last_message_at, new.created_at), last_inbound_at = new.created_at,
      unread = true, status = 'open', alerted_at = null where id = c.id;
  else
    update public.ec_conversations set last_message_at = greatest(last_message_at, new.created_at), last_outbound_at = new.created_at, unread = false,
      first_response_seconds = coalesce(first_response_seconds, case when c.last_inbound_at is not null then extract(epoch from new.created_at - c.created_at)::int end)
    where id = c.id;
  end if;
  return null;
end;
$$;
drop trigger if exists ec_conversation_messages_added on public.ec_conversation_messages;
create trigger ec_conversation_messages_added after insert on public.ec_conversation_messages for each row execute function private.ec_message_added();

create table if not exists public.ec_saved_replies (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 80),
  body text not null check (length(body) <= 5000),
  sort int not null default 0,
  created_at timestamptz not null default now()
);

/** Unanswered customer messages (no reply for 4 hours): the owner (and the assigned worker) are told once. */
create or replace function private.ec_unanswered_alerts()
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in
    select c.id, c.business_id, b.owner_id, c.customer_name, c.channel, c.assigned_to
    from public.ec_conversations c join public.businesses b on b.id = c.business_id
    where c.status = 'open' and c.alerted_at is null and c.last_inbound_at is not null
      and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
      and c.last_inbound_at < now() - interval '4 hours'
  loop
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    values (r.business_id, r.owner_id, 'owner', 'ec_unanswered', 'Customer waiting for a reply',
      coalesce(nullif(r.customer_name, ''), 'A customer') || ' · ' || r.channel,
      coalesce(nullif(r.customer_name, ''), 'A customer') || ' has been waiting more than 4 hours for a reply in your Customer Inbox.', r.id);
    update public.ec_conversations set alerted_at = now() where id = r.id;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Reviews
-- ---------------------------------------------------------------------
create table if not exists public.ec_reviews (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  channel_id uuid references public.ec_channels (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  external_id text check (external_id is null or length(external_id) <= 200),
  rating int not null check (rating between 1 and 5),
  title text not null default '' check (length(title) <= 200),
  body text not null default '' check (length(body) <= 5000),
  author text not null default '' check (length(author) <= 120),
  reviewed_on date not null default current_date,
  reply text not null default '' check (length(reply) <= 5000),
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, channel_id, external_id)
);
create index if not exists ec_reviews_product on public.ec_reviews (business_id, product_id, reviewed_on desc);

create or replace function private.ec_bad_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.rating <= 2 then
    insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, related_id)
    select new.business_id, b.owner_id, 'owner', 'ec_bad_review', new.rating || '-star review',
      coalesce((select name from public.products where id = new.product_id), 'A product') || ' · ' || left(coalesce(nullif(new.title, ''), new.body), 80),
      coalesce(nullif(new.author, ''), 'A customer') || ' left a ' || new.rating || '-star review. Reply quickly and fix the problem.', new.id
    from public.businesses b where b.id = new.business_id;
  end if;
  return null;
end;
$$;
drop trigger if exists ec_reviews_bad on public.ec_reviews;
create trigger ec_reviews_bad after insert on public.ec_reviews for each row execute function private.ec_bad_review();

-- ---------------------------------------------------------------------
-- Discount codes
-- ---------------------------------------------------------------------
create table if not exists public.ec_discounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  code text not null check (code ~ '^[A-Za-z0-9_-]{2,40}$'),
  title text not null default '' check (length(title) <= 120),
  kind text not null default 'percent' check (kind in ('percent', 'amount', 'free_shipping')),
  value numeric(10, 2) not null default 0 check (value >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  usage_limit int check (usage_limit is null or usage_limit > 0),
  once_per_customer boolean not null default false,
  min_subtotal numeric(10, 2),
  channel_id uuid references public.ec_channels (id) on delete set null,
  external_id text,
  sync_error text not null default '' check (length(sync_error) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, code)
);

/** Each discount code's uses, revenue, discount given and profit after the discount (from orders that used it). */
create or replace function public.ec_discount_report(p_days int default 365)
returns table (code text, uses int, revenue numeric, discount numeric, profit numeric)
language sql stable security definer set search_path = '' as $$
  with biz as (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1)
  select upper(c), count(*)::int, sum(o.total - o.refunded_total), sum(o.discount_total),
    sum(o.total - o.tax_total - o.refunded_total - o.cost_total - o.shipping_cost - o.packaging_cost - o.fees_total - o.platform_fees)
  from public.ec_orders o join biz on o.business_id = biz.id, unnest(o.discount_codes) c
  where o.status <> 'cancelled' and o.placed_at > now() - make_interval(days => greatest(p_days, 1))
  group by upper(c);
$$;

-- ---------------------------------------------------------------------
-- Influencers and affiliates
-- ---------------------------------------------------------------------
create table if not exists public.ec_partners (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null default 'influencer' check (kind in ('influencer', 'affiliate')),
  name text not null check (length(btrim(name)) between 1 and 120),
  handle text not null default '' check (length(handle) <= 120),
  platform text not null default '' check (length(platform) <= 40),
  email text not null default '' check (length(email) <= 200),
  discount_code text not null default '' check (length(discount_code) <= 60),
  commission_percent numeric(5, 2) not null default 0 check (commission_percent between 0 and 100),
  commission_paid numeric(12, 2) not null default 0 check (commission_paid >= 0),
  posted boolean not null default false,
  post_url text not null default '' check (length(post_url) <= 500),
  -- Products gifted: [{ variant_id, quantity, date }] (taken off stock as "Influencer gift").
  gifts jsonb not null default '[]',
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ec_partners_business on public.ec_partners (business_id, kind);

/** Sales from each partner's code, and commission owed (sales ex GST x commission % - paid). */
create or replace function public.ec_partner_report()
returns table (partner_id uuid, orders int, sales numeric, commission_earned numeric, commission_owed numeric)
language sql stable security definer set search_path = '' as $$
  with biz as (select id from public.businesses where owner_id = auth.uid() and system_type = 'ecommerce' limit 1)
  select p.id, count(o.id)::int, coalesce(sum(o.total - o.refunded_total), 0),
    round(coalesce(sum(o.total - o.tax_total - o.refunded_total), 0) * p.commission_percent / 100, 2),
    greatest(round(coalesce(sum(o.total - o.tax_total - o.refunded_total), 0) * p.commission_percent / 100, 2) - p.commission_paid, 0)
  from public.ec_partners p join biz on p.business_id = biz.id
  left join public.ec_orders o on o.business_id = p.business_id and o.status <> 'cancelled' and p.discount_code <> ''
    and upper(p.discount_code) = any (select upper(x) from unnest(o.discount_codes) x)
  group by p.id, p.commission_percent, p.commission_paid;
$$;

-- ---------------------------------------------------------------------
-- Loyalty points and gift cards
-- ---------------------------------------------------------------------
create table if not exists public.ec_loyalty_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  enabled boolean not null default false,
  points_per_dollar numeric(6, 2) not null default 1 check (points_per_dollar >= 0),
  -- What 100 points are worth ($) when redeemed.
  value_per_100_points numeric(8, 2) not null default 5 check (value_per_100_points >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.ec_loyalty_ledger (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.pos_customers (id) on delete cascade,
  order_id uuid references public.ec_orders (id) on delete set null,
  points int not null,
  reason text not null default '' check (length(reason) <= 200),
  created_at timestamptz not null default now()
);
create unique index if not exists ec_loyalty_once_per_order on public.ec_loyalty_ledger (order_id) where order_id is not null and points > 0;
create index if not exists ec_loyalty_customer on public.ec_loyalty_ledger (customer_id);

/** Points for paid orders (once per order); a cancelled order's points are taken back. */
create or replace function private.ec_loyalty_points()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  st public.ec_loyalty_settings;
  pts int;
begin
  if new.customer_id is null then return null; end if;
  select * into st from public.ec_loyalty_settings where business_id = new.business_id;
  if st.business_id is null or not st.enabled then return null; end if;
  if new.status = 'cancelled' then
    insert into public.ec_loyalty_ledger (business_id, customer_id, order_id, points, reason)
    select new.business_id, l.customer_id, null, -l.points, 'Order ' || new.order_number || ' cancelled'
    from public.ec_loyalty_ledger l where l.order_id = new.id and l.points > 0
      and not exists (select 1 from public.ec_loyalty_ledger x where x.reason = 'Order ' || new.order_number || ' cancelled' and x.customer_id = l.customer_id);
    return null;
  end if;
  if new.payment_status not in ('paid', 'partially_refunded') then return null; end if;
  pts := floor((new.total - new.refunded_total) * st.points_per_dollar)::int;
  if pts > 0 then
    insert into public.ec_loyalty_ledger (business_id, customer_id, order_id, points, reason)
    values (new.business_id, new.customer_id, new.id, pts, 'Order ' || new.order_number) on conflict do nothing;
  end if;
  return null;
end;
$$;
drop trigger if exists ec_orders_loyalty on public.ec_orders;
create trigger ec_orders_loyalty after insert or update of payment_status, status, customer_id on public.ec_orders for each row execute function private.ec_loyalty_points();

create table if not exists public.ec_gift_cards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  code text not null check (length(btrim(code)) between 4 and 40),
  initial_value numeric(10, 2) not null check (initial_value > 0),
  balance numeric(10, 2) not null check (balance >= 0),
  customer_email text not null default '' check (length(customer_email) <= 200),
  expires_on date,
  -- The same card on a channel (e.g. a Shopify gift card), if it was made there.
  channel_id uuid references public.ec_channels (id) on delete set null,
  external_id text,
  note text not null default '' check (length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (business_id, code)
);

create table if not exists public.ec_gift_card_ledger (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  gift_card_id uuid not null references public.ec_gift_cards (id) on delete cascade,
  amount numeric(10, 2) not null,
  order_id uuid references public.ec_orders (id) on delete set null,
  note text not null default '' check (length(note) <= 200),
  created_at timestamptz not null default now()
);

/** Uses (negative) or tops up (positive) a gift card; the balance never goes below 0. */
create or replace function public.ec_gift_card_change(p_card uuid, p_amount numeric, p_note text default '')
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  g public.ec_gift_cards;
begin
  select * into g from public.ec_gift_cards where id = p_card for update;
  if g.id is null or not public.is_business_owner(g.business_id) then raise exception 'You can’t change this gift card.' using errcode = 'NXS00'; end if;
  if g.balance + p_amount < 0 then raise exception 'Only $% left on this card.', g.balance; end if;
  update public.ec_gift_cards set balance = balance + p_amount where id = p_card;
  insert into public.ec_gift_card_ledger (business_id, gift_card_id, amount, note) values (g.business_id, p_card, p_amount, left(coalesce(p_note, ''), 200));
  return g.balance + p_amount;
end;
$$;

-- ---------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['ec_flows', 'ec_flow_log', 'ec_back_in_stock', 'ec_conversations', 'ec_conversation_messages', 'ec_saved_replies', 'ec_reviews',
    'ec_discounts', 'ec_partners', 'ec_loyalty_settings', 'ec_loyalty_ledger', 'ec_gift_cards', 'ec_gift_card_ledger'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "owner manages %s" on public.%I', t, t);
    execute format('create policy "owner manages %s" on public.%I for all to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id))', t, t);
  end loop;
end;
$$;

-- Customer service staff: conversations assigned to them (or unassigned), and saved replies.
drop policy if exists "staff see ec conversations" on public.ec_conversations;
create policy "staff see ec conversations" on public.ec_conversations for select to authenticated
  using (public.ec_staff_can(business_id, 'reply_customers') and (assigned_to is null or assigned_to = public.my_employee_id()));
drop policy if exists "staff update ec conversations" on public.ec_conversations;
create policy "staff update ec conversations" on public.ec_conversations for update to authenticated
  using (public.ec_staff_can(business_id, 'reply_customers') and (assigned_to is null or assigned_to = public.my_employee_id()))
  with check (public.ec_staff_can(business_id, 'reply_customers'));
drop policy if exists "staff see ec conversation messages" on public.ec_conversation_messages;
create policy "staff see ec conversation messages" on public.ec_conversation_messages for select to authenticated
  using (exists (select 1 from public.ec_conversations c where c.id = conversation_id and public.ec_staff_can(c.business_id, 'reply_customers')
    and (c.assigned_to is null or c.assigned_to = public.my_employee_id())));
drop policy if exists "staff see ec saved replies" on public.ec_saved_replies;
create policy "staff see ec saved replies" on public.ec_saved_replies for select to authenticated using (public.ec_staff_can(business_id, 'reply_customers'));
drop policy if exists "staff see ec reviews" on public.ec_reviews;
create policy "staff see ec reviews" on public.ec_reviews for select to authenticated using (public.ec_staff_can(business_id, 'reply_customers'));

revoke all on function private.ec_customer_refresh(uuid) from public, anon, authenticated;
revoke all on function private.ec_link_customer() from public, anon, authenticated;
revoke all on function private.ec_message_added() from public, anon, authenticated;
revoke all on function private.ec_unanswered_alerts() from public, anon, authenticated;
revoke all on function private.ec_bad_review() from public, anon, authenticated;
revoke all on function private.ec_loyalty_points() from public, anon, authenticated;
revoke all on function public.ec_customer_list(text, text, text, int) from public, anon;
revoke all on function public.ec_update_customer(uuid, text[], text, date, boolean) from public, anon;
revoke all on function public.ec_discount_report(int) from public, anon;
revoke all on function public.ec_partner_report() from public, anon;
revoke all on function public.ec_gift_card_change(uuid, numeric, text) from public, anon;
grant execute on function public.ec_customer_list(text, text, text, int) to authenticated;
grant execute on function public.ec_update_customer(uuid, text[], text, date, boolean) to authenticated;
grant execute on function public.ec_discount_report(int) to authenticated;
grant execute on function public.ec_partner_report() to authenticated;
grant execute on function public.ec_gift_card_change(uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------------
-- Timers
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('ec-unanswered', 'ec-flows', 'ec-inbox-sync');
    perform cron.schedule('ec-unanswered', '*/30 * * * *', 'select private.ec_unanswered_alerts()');
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      -- Follow-up emails: 9am Brisbane (23:00 UTC).
      perform cron.schedule('ec-flows', '0 23 * * *', $job$
        select net.http_post(
          url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/ec-flows',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
          body := '{"action":"flows"}'::jsonb, timeout_milliseconds := 60000)
        where exists (select 1 from public.ec_flows where enabled)
      $job$);
      -- Customer emails into the inbox: every 10 minutes.
      perform cron.schedule('ec-inbox-sync', '*/10 * * * *', $job$
        select net.http_post(
          url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/ec-flows',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')),
          body := '{"action":"inbox"}'::jsonb, timeout_milliseconds := 60000)
        where exists (select 1 from public.businesses where system_type = 'ecommerce')
      $job$);
    end if;
  end if;
end;
$$;
