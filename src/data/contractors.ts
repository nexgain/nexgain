// Contractors: workers whose employment type is "Contractor" (see isContractor).
// They're paid by invoice only (never payroll or super), and keep their
// licences (employee_qualifications) and insurance (contractor_insurances)
// up to date. This file holds their insurance, the "expired / expires soon"
// warnings the owner sees, and invoice payment status (unpaid / paid / overdue).
import { todayKey } from '@/data/business-time';
import type { ContractorInvoice } from '@/data/contractor-invoices';
import { isContractor, useEmployees, type Employee } from '@/data/employees';
import { documentKind, uploadDocument, type QualificationDocument } from '@/data/qualifications';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// Who is on which page
// ---------------------------------------------------------------------------

/** Contractors page: only contractors (not ones who deleted their account). */
export function contractorsOf(employees: Employee[]) {
  return employees.filter((e) => isContractor(e) && !e.deletedAt);
}

/** Employees page: Full-time, Part-time, Casual and Salary workers (never contractors, or anyone who deleted their account). */
export function nonContractorsOf<T extends Pick<Employee, 'employmentType'> & { deletedAt?: string | null }>(people: T[]) {
  return people.filter((p) => !isContractor(p) && !p.deletedAt);
}

// ---------------------------------------------------------------------------
// Insurance
// ---------------------------------------------------------------------------

export const INSURANCE_TYPES = ['Public Liability', 'Professional Indemnity', 'Workers Compensation', 'Income Protection', 'Other'] as const;

export type ContractorInsurance = {
  id: string;
  employeeId: string;
  kind: string;
  provider: string;
  policyNumber: string;
  /** "YYYY-MM-DD" */
  expiryDate: string | null;
  document: { name: string; kind: 'image' | 'pdf'; storagePath: string; uri: string | null } | null;
};

export type InsuranceInput = {
  kind: string;
  provider: string;
  policyNumber: string;
  expiryDate: string | null;
  document: Omit<QualificationDocument, 'kind'> | null;
};

type InsuranceRow = {
  id: string;
  employee_id: string;
  kind: string;
  provider: string;
  policy_number: string;
  expiry_date: string | null;
  file_name: string | null;
  storage_path: string | null;
  mime_type: string | null;
};

/** Insurance per contractor (employee id). */
export const insuranceStore = createStore<Record<string, ContractorInsurance[]>>({});

export function useInsurance(employeeId: string | null | undefined): ContractorInsurance[] | null {
  const all = insuranceStore.use();
  return employeeId ? (all[employeeId] ?? null) : null;
}

/** One contractor's insurance, with short-lived links to open the files. */
export async function loadInsurance(employeeId: string) {
  const { data, error } = await supabase
    .from('contractor_insurances')
    .select('id, employee_id, kind, provider, policy_number, expiry_date, file_name, storage_path, mime_type')
    .eq('employee_id', employeeId)
    .order('expiry_date', { ascending: false, nullsFirst: false });
  if (error) throw error;
  const rows = data as InsuranceRow[];
  const paths = rows.map((r) => r.storage_path).filter((p): p is string => !!p);
  const links: Record<string, string> = {};
  if (paths.length > 0) {
    const signed = await supabase.storage.from('employee-documents').createSignedUrls(paths, 60 * 60);
    for (const d of signed.data ?? []) if (d.path && d.signedUrl) links[d.path] = d.signedUrl;
  }
  const list: ContractorInsurance[] = rows.map((r) => ({
    id: r.id,
    employeeId: r.employee_id,
    kind: r.kind,
    provider: r.provider,
    policyNumber: r.policy_number,
    expiryDate: r.expiry_date,
    document: r.storage_path
      ? { name: r.file_name ?? 'Document', kind: documentKind(r.file_name ?? '', r.mime_type), storagePath: r.storage_path, uri: links[r.storage_path] ?? null }
      : null,
  }));
  insuranceStore.set((all) => ({ ...all, [employeeId]: list }));
  return list;
}

/** Adds insurance, or (with `existing`) edits / renews it. A new file replaces the old one. Throws if it couldn't be saved. */
export async function saveInsurance(employee: { id: string; businessId: string }, input: InsuranceInput, existing?: ContractorInsurance) {
  const doc = input.document;
  const storagePath = doc ? await uploadDocument(employee, doc, 'insurance') : null;
  const cols = {
    kind: input.kind.trim() || 'Public Liability',
    provider: input.provider.trim(),
    policy_number: input.policyNumber.trim(),
    expiry_date: input.expiryDate,
    ...(doc ? { file_name: doc.name, storage_path: storagePath, mime_type: doc.mimeType || null } : {}),
  };
  const { error } = existing
    ? await supabase.from('contractor_insurances').update(cols).eq('id', existing.id)
    : await supabase.from('contractor_insurances').insert({ ...cols, employee_id: employee.id, business_id: employee.businessId });
  if (error) {
    if (storagePath) supabase.storage.from('employee-documents').remove([storagePath]).catch(() => {});
    throw error;
  }
  if (doc && existing?.document) supabase.storage.from('employee-documents').remove([existing.document.storagePath]).catch(() => {});
  await loadInsurance(employee.id).catch(() => {});
}

export async function deleteInsurance(item: ContractorInsurance) {
  const { error } = await supabase.from('contractor_insurances').delete().eq('id', item.id);
  if (error) throw error;
  if (item.document) supabase.storage.from('employee-documents').remove([item.document.storagePath]).catch(() => {});
  insuranceStore.set((all) => ({ ...all, [item.employeeId]: (all[item.employeeId] ?? []).filter((i) => i.id !== item.id) }));
}

// ---------------------------------------------------------------------------
// Expiry warnings (licences and insurance)
// ---------------------------------------------------------------------------

/** Warn the owner this many days before a licence or insurance expires. */
export const EXPIRY_WARNING_DAYS = 30;

/** Something with an expiry date: a licence or an insurance policy. */
export type CoverItem = { id: string; employeeId: string; type: 'licence' | 'insurance'; name: string; expiryDate: string | null };

export type CoverWarning = { tone: 'expired' | 'expiring'; label: string; count: number };

const DAY_MS = 24 * 60 * 60 * 1000;
const daysUntil = (dateKey: string, today: string) =>
  Math.round((Date.UTC(+dateKey.slice(0, 4), +dateKey.slice(5, 7) - 1, +dateKey.slice(8, 10)) - Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))) / DAY_MS);

/** "Expired", "Expires today", "Expires in 12 days", or null when it's fine (or has no expiry). */
export function expiryLabel(expiryDate: string | null, today = todayKey()) {
  if (!expiryDate) return null;
  const days = daysUntil(expiryDate, today);
  if (days < 0) return { tone: 'expired' as const, label: 'Expired' };
  if (days > EXPIRY_WARNING_DAYS) return null;
  return { tone: 'expiring' as const, label: days === 0 ? 'Expires today' : `Expires in ${days} day${days === 1 ? '' : 's'}` };
}

/** The badge for a contractor: anything expired wins over "expiring soon". null when everything is fine. */
export function coverWarning(items: Pick<CoverItem, 'expiryDate'>[], today = todayKey()): CoverWarning | null {
  const labels = items.map((i) => expiryLabel(i.expiryDate, today)).filter((l): l is NonNullable<typeof l> => !!l);
  if (labels.length === 0) return null;
  const expired = labels.filter((l) => l.tone === 'expired').length;
  return expired > 0
    ? { tone: 'expired', label: expired === 1 ? 'Expired' : `${expired} expired`, count: labels.length }
    : { tone: 'expiring', label: labels.length === 1 ? 'Expires soon' : `${labels.length} expire soon`, count: labels.length };
}

/** Every contractor's licences and insurance expiry dates (no files), for the Contractors list badges. */
export const coverStore = createStore<CoverItem[]>([]);

export function useCover() {
  return coverStore.use();
}

/** Loads licence and insurance expiry dates for these contractors (owner only). */
export async function loadCover(employeeIds: string[]) {
  if (employeeIds.length === 0) {
    coverStore.set([]);
    return;
  }
  const [quals, insurance] = await Promise.all([
    supabase.from('employee_qualifications').select('id, employee_id, name, expiry_date').in('employee_id', employeeIds),
    supabase.from('contractor_insurances').select('id, employee_id, kind, expiry_date').in('employee_id', employeeIds),
  ]);
  if (quals.error) throw quals.error;
  type Q = { id: string; employee_id: string; name: string; expiry_date: string | null };
  type I = { id: string; employee_id: string; kind: string; expiry_date: string | null };
  coverStore.set([
    ...(quals.data as Q[]).map((q): CoverItem => ({ id: q.id, employeeId: q.employee_id, type: 'licence', name: q.name, expiryDate: q.expiry_date })),
    // Before the contractors migration has been run there's no insurance table yet: licences still work.
    ...((insurance.error ? [] : insurance.data) as I[]).map(
      (i): CoverItem => ({ id: i.id, employeeId: i.employee_id, type: 'insurance', name: `${i.kind} insurance`, expiryDate: i.expiry_date }),
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Invoice payment status: unpaid, paid or overdue
// ---------------------------------------------------------------------------

export type PaymentStatus = 'unpaid' | 'paid' | 'overdue';

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = { unpaid: 'Unpaid', paid: 'Paid', overdue: 'Overdue' };

/**
 * Paid once the owner marks it paid; Overdue when it's been sent (or approved)
 * and the due date has passed; otherwise Unpaid. null for drafts and declined
 * invoices (the owner hasn't got anything to pay).
 */
export function paymentStatus(invoice: Pick<ContractorInvoice, 'status' | 'dueDate'>, today = todayKey()): PaymentStatus | null {
  if (invoice.status === 'paid') return 'paid';
  if (invoice.status !== 'sent' && invoice.status !== 'approved') return null;
  return invoice.dueDate && invoice.dueDate < today ? 'overdue' : 'unpaid';
}

/** Total paid and total still owed (unpaid + overdue) across invoices. */
export function invoiceTotalsByStatus(invoices: Pick<ContractorInvoice, 'status' | 'dueDate' | 'total'>[], today = todayKey()) {
  const round = (n: number) => Math.round(n * 100) / 100;
  let paid = 0;
  let outstanding = 0;
  let overdue = 0;
  for (const inv of invoices) {
    const s = paymentStatus(inv, today);
    if (s === 'paid') paid += inv.total;
    else if (s) {
      outstanding += inv.total;
      if (s === 'overdue') overdue += inv.total;
    }
  }
  return { paid: round(paid), outstanding: round(outstanding), overdue: round(overdue) };
}

/** How many contractors have a licence or insurance that has expired or expires within 30 days (for menu badges). */
export function useContractorAlerts() {
  const contractors = contractorsOf(useEmployees());
  const cover = useCover();
  return contractors.filter((c) => coverWarning(cover.filter((i) => i.employeeId === c.id))).length;
}
