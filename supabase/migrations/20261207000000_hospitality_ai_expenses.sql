-- NexGain Hospitality (cafes and restaurants): AI, Insights and Expenses.
-- Other systems: nothing changes for them (new columns have defaults, and the
-- GST change only applies when an expense has its own GST recorded).
--
--   * expenses: who was paid (payee), how (payment_method), the GST recorded
--     separately (gst), where it came from (source: manual / invoice /
--     supplier_order / bank / payroll), the supplier (supplier_id) and the bank
--     transaction it is (transaction_id). One bank payment can only ever be
--     one expense, so nothing is counted twice when the bank feed arrives.
--   * hospitality_expense_categories: the owner's own expense categories.
--   * menu_sales.source: also 'pos', 'stripe' and 'online', so card machine /
--     POS / online ordering sales (being connected separately) go into the SAME
--     table every revenue number reads from (Dashboard, AI, Insights, Expenses).
--   * ai_insights.read_at: insights the owner has marked as read.
--   * hospitality_product_price_history: every change to a supplier product's
--     price, so the AI can spot supplier price rises.
--   * GST: an expense with its own GST uses it; an expense linked to a bank
--     transaction is counted once (with the bank transaction).
-- Row Level Security: each business only ever sees its own rows (the owner).
-- Safe to run more than once. Needs the earlier hospitality migrations first.

-- ---------------------------------------------------------------------
-- Expenses: the extra details
-- ---------------------------------------------------------------------
alter table public.expenses add column if not exists payee text not null default '';
alter table public.expenses add column if not exists payment_method text;
alter table public.expenses add column if not exists gst numeric(10, 2);
alter table public.expenses add column if not exists source text not null default 'manual';
alter table public.expenses add column if not exists supplier_id uuid references public.hospitality_suppliers (id) on delete set null;
alter table public.expenses add column if not exists transaction_id uuid references public.bank_transactions (id) on delete set null;

alter table public.expenses drop constraint if exists expenses_payee_check;
alter table public.expenses add constraint expenses_payee_check check (length(payee) <= 120);
alter table public.expenses drop constraint if exists expenses_payment_method_check;
alter table public.expenses add constraint expenses_payment_method_check
  check (payment_method is null or payment_method in ('card', 'bank_transfer', 'cash', 'invoice'));
alter table public.expenses drop constraint if exists expenses_gst_check;
alter table public.expenses add constraint expenses_gst_check check (gst is null or gst >= 0);
alter table public.expenses drop constraint if exists expenses_source_check;
alter table public.expenses add constraint expenses_source_check
  check (source in ('manual', 'invoice', 'supplier_order', 'bank', 'payroll'));

-- One bank payment = at most one expense (never counted twice).
create unique index if not exists expenses_unique_transaction on public.expenses (transaction_id) where transaction_id is not null;

-- ---------------------------------------------------------------------
-- The owner's own expense categories
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_expense_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index if not exists hospitality_expense_categories_unique on public.hospitality_expense_categories (business_id, lower(btrim(name)));
alter table public.hospitality_expense_categories enable row level security;
drop policy if exists "owner manages expense categories" on public.hospitality_expense_categories;
create policy "owner manages expense categories" on public.hospitality_expense_categories for all to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));

-- ---------------------------------------------------------------------
-- Revenue: one table for every kind of sale (recorded, POS, Stripe, online)
-- ---------------------------------------------------------------------
alter table public.menu_sales drop constraint if exists menu_sales_source_check;
alter table public.menu_sales add constraint menu_sales_source_check
  check (source in ('sale', 'day', 'import', 'pos', 'stripe', 'online'));

-- ---------------------------------------------------------------------
-- Insights: marked as read
-- ---------------------------------------------------------------------
alter table public.ai_insights add column if not exists read_at timestamptz;

-- ---------------------------------------------------------------------
-- Supplier product price history (for "price went up" insights)
-- ---------------------------------------------------------------------
create table if not exists public.hospitality_product_price_history (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  product_id uuid not null references public.hospitality_supplier_products (id) on delete cascade,
  supplier_id uuid not null references public.hospitality_suppliers (id) on delete cascade,
  old_price numeric(10, 2),
  new_price numeric(10, 2),
  changed_at timestamptz not null default now()
);
create index if not exists hospitality_product_price_history_business on public.hospitality_product_price_history (business_id, changed_at desc);
alter table public.hospitality_product_price_history enable row level security;
drop policy if exists "owner sees product price history" on public.hospitality_product_price_history;
create policy "owner sees product price history" on public.hospitality_product_price_history for select to authenticated
  using (public.is_business_owner(business_id));

create or replace function private.hospitality_product_price_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.price is not null then
    insert into public.hospitality_product_price_history (business_id, product_id, supplier_id, old_price, new_price)
    values (new.business_id, new.id, new.supplier_id, null, new.price);
  elsif tg_op = 'UPDATE' and new.price is distinct from old.price then
    insert into public.hospitality_product_price_history (business_id, product_id, supplier_id, old_price, new_price)
    values (new.business_id, new.id, new.supplier_id, old.price, new.price);
  end if;
  return new;
end;
$$;
drop trigger if exists hospitality_supplier_products_price on public.hospitality_supplier_products;
create trigger hospitality_supplier_products_price after insert or update of price on public.hospitality_supplier_products
  for each row execute function private.hospitality_product_price_changed();

-- ---------------------------------------------------------------------
-- GST: an expense's own GST is used when it has one; an expense linked to a
-- bank transaction is counted once (with the bank transaction). Everything
-- else is exactly as before (copied from 20261129000000_hospitality_invoices.sql).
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
    where ms.business_id = bid and z.id = bid and z.system_type = 'hospitality' and z.gst_registered and ms.total > 0
      and (ms.sold_at at time zone z.timezone)::date >= b.s
      and (ms.sold_at at time zone z.timezone)::date < b.e
  )
  select * from sales
  union all select r.* from receipts r, bounds b where r.day >= b.s and r.day < b.e
  union all select * from bank
  union all select * from typed
  union all select * from booked
  union all select * from sold
  union all select * from menu;
$$;
