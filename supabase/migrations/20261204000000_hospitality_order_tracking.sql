-- NexGain Hospitality (restaurants and cafes): tracking supplier orders and
-- their invoices. Still NOT stock tracking: nothing here counts stock.
--
--   * Order status: Pending (emailed to the supplier), On the way, Received.
--     The supplier doesn't use the app, so the owner moves it along.
--     (Draft = saved but not sent yet.) Orders that were "sent" become "pending".
--   * The supplier's invoice for each order: the file (a photo or PDF, kept in
--     the private business-files storage at <business id>/supplier-invoices/,
--     which only the business's owner can open), the amount and due date
--     (optional), and whether it's paid and when. "Mark as paid" records it as
--     an expense (Food & Supplies) and links it here. Bank payments are never
--     linked to an invoice automatically: the owner always confirms.
-- Row Level Security: each business only ever sees and changes its own orders.
-- Safe to run more than once. Needs 20261203000000_hospitality_ordering.sql first.

-- Statuses: draft / pending / on_the_way / received ("sent" becomes "pending").
alter table public.hospitality_orders drop constraint if exists hospitality_orders_status_check;
update public.hospitality_orders set status = 'pending' where status = 'sent';
alter table public.hospitality_orders add constraint hospitality_orders_status_check
  check (status in ('draft', 'pending', 'on_the_way', 'received'));
alter table public.hospitality_orders add column if not exists on_the_way_at timestamptz;

-- The supplier's invoice.
alter table public.hospitality_orders add column if not exists invoice_path text;
alter table public.hospitality_orders add column if not exists invoice_file_type text;
alter table public.hospitality_orders drop constraint if exists hospitality_orders_invoice_file_type_check;
alter table public.hospitality_orders add constraint hospitality_orders_invoice_file_type_check
  check (invoice_file_type is null or invoice_file_type in ('pdf', 'image'));
alter table public.hospitality_orders add column if not exists invoice_amount numeric(12, 2);
alter table public.hospitality_orders drop constraint if exists hospitality_orders_invoice_amount_check;
alter table public.hospitality_orders add constraint hospitality_orders_invoice_amount_check
  check (invoice_amount is null or invoice_amount >= 0);
alter table public.hospitality_orders add column if not exists invoice_due_date date;
alter table public.hospitality_orders add column if not exists invoice_paid boolean not null default false;
alter table public.hospitality_orders add column if not exists invoice_paid_at timestamptz;
alter table public.hospitality_orders add column if not exists invoice_expense_id uuid references public.expenses (id) on delete set null;

-- Row Level Security (again, now also checking the invoice's expense belongs to the same business).
alter table public.hospitality_orders enable row level security;
drop policy if exists "owner manages hospitality orders" on public.hospitality_orders;
create policy "owner manages hospitality orders" on public.hospitality_orders for all to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and (supplier_id is null or exists (select 1 from public.hospitality_suppliers s where s.id = supplier_id and s.business_id = hospitality_orders.business_id))
    and (invoice_expense_id is null or exists (select 1 from public.expenses e where e.id = invoice_expense_id and e.business_id = hospitality_orders.business_id))
    -- The invoice file must be in this business's own folder.
    and (invoice_path is null or split_part(invoice_path, '/', 1) = business_id::text)
  );
