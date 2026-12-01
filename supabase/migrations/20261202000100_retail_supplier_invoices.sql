-- NexGain Retail (System 3): invoices from suppliers and manufacturers.
--
--   * supplier_invoices: invoices found in the owner's connected email (Gmail
--     or Outlook) from a supplier saved in the app, read by the AI: invoice
--     number, amount, due date and how to pay (bank details or a payment link).
--     Each is linked to the matching stock order where possible. The invoice
--     file (PDF or photo) is saved in business-files/<business>/invoices/.
--     Emails from suppliers that aren't invoices are remembered too
--     (is_invoice = false) so they aren't read again; the app hides them.
--   * Unpaid / Paid. Overdue = unpaid and past its due date (worked out live).
--     "Mark as paid" records an expense (Stock purchases) and links it here.
--     NexGain never pays anything itself.
--   * retail_invoice_reminders(): tells the owner (Notifications) 3 days before
--     an unpaid invoice is due, and once when it goes overdue. Run by the app
--     when the owner opens it, and by the invoice check.
-- Row Level Security: only the business's owner sees or changes its invoices.
-- Safe to run more than once. Needs the earlier retail migrations first.

create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  supplier_id uuid references public.suppliers (id) on delete set null,
  order_id uuid references public.purchase_orders (id) on delete set null,
  -- Where it came from: the email account and the email's own id (each email is read once).
  provider text not null check (provider in ('google', 'microsoft')),
  message_id text not null check (length(message_id) <= 300),
  from_email text not null default '' check (length(from_email) <= 200),
  subject text not null default '' check (length(subject) <= 300),
  received_at timestamptz not null default now(),
  is_invoice boolean not null default true,
  -- What the AI read (the owner can correct it).
  supplier_name text not null default '' check (length(supplier_name) <= 120),
  invoice_number text not null default '' check (length(invoice_number) <= 60),
  amount numeric(12, 2) check (amount is null or amount >= 0),
  currency text not null default '' check (length(currency) <= 3),
  invoice_date date,
  due_date date,
  -- How to pay: { accountName, bankName, bsb, accountNumber, payId, bpayBiller, bpayRef, iban, swift, reference, link, other }
  payment jsonb not null default '{}'::jsonb,
  file_path text,
  file_type text check (file_type is null or file_type in ('pdf', 'image')),
  status text not null default 'unpaid' check (status in ('unpaid', 'paid')),
  paid_at timestamptz,
  expense_id uuid references public.expenses (id) on delete set null,
  -- false = new (the Invoices section shows how many are new).
  seen boolean not null default false,
  due_reminded_at timestamptz,
  overdue_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, provider, message_id)
);
create index if not exists supplier_invoices_business on public.supplier_invoices (business_id, received_at desc);

alter table public.supplier_invoices enable row level security;
drop policy if exists "owner sees supplier invoices" on public.supplier_invoices;
create policy "owner sees supplier invoices" on public.supplier_invoices for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owner updates supplier invoices" on public.supplier_invoices;
create policy "owner updates supplier invoices" on public.supplier_invoices for update to authenticated
  using (public.is_business_owner(business_id))
  with check (
    public.is_business_owner(business_id)
    and (supplier_id is null or exists (select 1 from public.suppliers s where s.id = supplier_id and s.business_id = supplier_invoices.business_id))
    and (order_id is null or exists (select 1 from public.purchase_orders o where o.id = order_id and o.business_id = supplier_invoices.business_id))
    and (expense_id is null or exists (select 1 from public.expenses e where e.id = expense_id and e.business_id = supplier_invoices.business_id))
  );
drop policy if exists "owner deletes supplier invoices" on public.supplier_invoices;
create policy "owner deletes supplier invoices" on public.supplier_invoices for delete to authenticated
  using (public.is_business_owner(business_id));
-- New invoices are only added by the invoice check (retail-invoices Edge Function, with the service key).

-- New invoices show straight away.
do $$
begin
  begin
    alter publication supabase_realtime add table public.supplier_invoices;
  exception when duplicate_object then null;
  end;
end;
$$;

/**
 * Due-soon (3 days before) and overdue reminders for the signed-in owner's
 * unpaid supplier invoices, each sent once (in Notifications). Returns how
 * many were sent.
 */
create or replace function public.retail_invoice_reminders()
returns int language plpgsql security definer set search_path = '' as $$
declare
  biz uuid;
  owner uuid;
  r record;
  sent int := 0;
  label text;
begin
  select b.id, b.owner_id into biz, owner from public.businesses b where b.owner_id = auth.uid();
  if biz is null then return 0; end if;
  for r in
    select i.id, i.invoice_number, i.amount, i.due_date, i.due_reminded_at, i.overdue_notified_at,
           coalesce(nullif(s.name, ''), nullif(i.supplier_name, ''), 'A supplier') as supplier
    from public.supplier_invoices i
    left join public.suppliers s on s.id = i.supplier_id
    where i.business_id = biz and i.is_invoice and i.status = 'unpaid' and i.due_date is not null
  loop
    label := r.supplier || case when r.invoice_number <> '' then ' · ' || r.invoice_number else '' end
      || case when r.amount is not null then ' · $' || to_char(r.amount, 'FM999,999,990.00') else '' end;
    if r.due_date < current_date and r.overdue_notified_at is null then
      insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, details, related_id)
      values (biz, owner, 'owner', 'supplier_invoice', 'Invoice overdue', label,
        'This supplier invoice was due on ' || to_char(r.due_date, 'FMDD Mon YYYY') || ' and isn''t marked as paid. Open it to see how to pay, or mark it as paid if you already have.',
        jsonb_build_array(jsonb_build_object('label', 'Due', 'value', to_char(r.due_date, 'FMDD Mon YYYY'))), r.id);
      update public.supplier_invoices set overdue_notified_at = now(), due_reminded_at = coalesce(due_reminded_at, now()) where id = r.id;
      sent := sent + 1;
    elsif r.due_date >= current_date and r.due_date <= current_date + 3 and r.due_reminded_at is null then
      insert into public.notifications (business_id, recipient_id, audience, type, title, summary, body, details, related_id)
      values (biz, owner, 'owner', 'supplier_invoice', 'Invoice due soon', label,
        'This supplier invoice is due on ' || to_char(r.due_date, 'FMDD Mon YYYY') || '. Open it to see how to pay. NexGain never pays anything for you.',
        jsonb_build_array(jsonb_build_object('label', 'Due', 'value', to_char(r.due_date, 'FMDD Mon YYYY'))), r.id);
      update public.supplier_invoices set due_reminded_at = now() where id = r.id;
      sent := sent + 1;
    end if;
  end loop;
  return sent;
end;
$$;
revoke execute on function public.retail_invoice_reminders() from public, anon;
grant execute on function public.retail_invoice_reminders() to authenticated;
