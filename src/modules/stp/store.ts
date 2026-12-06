// Single Touch Payroll: the app's data (one module for all five systems).
//
// STP only exists for Australian businesses (isStpBusiness). Everything is
// read straight from the database (row level security: owners see their own
// business; employees see only their own details). Reports are built, checked
// and sent by the stp Edge Function, never in the app, and the app never gets
// a full TFN.
//
// No TFNs or pay amounts are ever logged here (only "couldn't save" messages).
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import { businessStore, type BusinessProfile } from '@/data/business';
import { employeesStore, isContractor, type Employee } from '@/data/employees';
import { createStore } from '@/data/store';
import { arrangementOf, isOffPayrollWorker } from '@/systems/bookings/data/pay-arrangements';


import {
  financialYearOf,
  missingDetails,
  type CessationReason,
  type IncomeType,
  type Residency,
  type StpEmployee,
  type StpIssue,
  type StpKind,
  type StpReport,
  type TfnExemption,
} from './shared';

/** NexGain Bookings employees on commission: the owner's full-time / part-time / casual choice. */
const BASIS_TYPE: Record<string, string> = { F: 'Full-time', P: 'Part-time', C: 'Casual' };

export const isStpBusiness = (business: Pick<BusinessProfile, 'country'> | null | undefined) => business?.country === 'AU';

/** Employees reported through STP: everyone except contractors and former employees with no pay. */
export const isStpEmployee = (e: Pick<Employee, 'employmentType'> & { id?: string; hasAbn?: boolean | null }) =>
  // NexGain Bookings: chair renters and commission workers on an ABN (or not confirmed yet) aren't reported either.
  !isContractor(e) && !isOffPayrollWorker(e);

// ---------------------------------------------------------------------------
// Business settings
// ---------------------------------------------------------------------------

export type StpSettings = {
  bmsId: string;
  abn: string;
  branch: string;
  legalName: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  ssid: string | null;
  sspName: string | null;
  atoNotifiedAt: string | null;
  setupCompletedAt: string | null;
  setupStep: number;
};

type SettingsRow = {
  bms_id: string; abn: string; branch: string; legal_name: string; contact_name: string; contact_phone: string;
  contact_email: string; ssid: string | null; ssp_name: string | null; ato_notified_at: string | null;
  setup_completed_at: string | null; setup_step: number;
};

const settingsFrom = (r: SettingsRow): StpSettings => ({
  bmsId: r.bms_id,
  abn: r.abn,
  branch: r.branch,
  legalName: r.legal_name,
  contactName: r.contact_name,
  contactPhone: r.contact_phone,
  contactEmail: r.contact_email,
  ssid: r.ssid,
  sspName: r.ssp_name,
  atoNotifiedAt: r.ato_notified_at,
  setupCompletedAt: r.setup_completed_at,
  setupStep: r.setup_step,
});

// ---------------------------------------------------------------------------
// Employees' STP details
// ---------------------------------------------------------------------------

export type EmployeeStp = {
  employeeId: string;
  firstName: string;
  middleName: string;
  familyName: string;
  addressLine1: string;
  addressLine2: string;
  suburb: string;
  state: string;
  postcode: string;
  country: string;
  residency: Residency;
  tfnExemption: TfnExemption | null;
  studyLoan: boolean;
  salaryBasis: 'F' | 'P' | null;
  incomeType: IncomeType | null;
  endDate: string | null;
  cessationReason: CessationReason | null;
  declaredAt: string | null;
};

type EmployeeStpRow = {
  employee_id: string; first_name: string; middle_name: string; family_name: string; address_line1: string;
  address_line2: string; suburb: string; state: string; postcode: string; country: string; residency: Residency;
  tfn_exemption: TfnExemption | null; study_loan: boolean; salary_basis: 'F' | 'P' | null; income_type: IncomeType | null;
  end_date: string | null; cessation_reason: CessationReason | null; declared_at: string | null;
};

const employeeStpFrom = (r: EmployeeStpRow): EmployeeStp => ({
  employeeId: r.employee_id,
  firstName: r.first_name,
  middleName: r.middle_name,
  familyName: r.family_name,
  addressLine1: r.address_line1,
  addressLine2: r.address_line2,
  suburb: r.suburb,
  state: r.state,
  postcode: r.postcode,
  country: r.country,
  residency: r.residency,
  tfnExemption: r.tfn_exemption,
  studyLoan: r.study_loan,
  salaryBasis: r.salary_basis,
  incomeType: r.income_type,
  endDate: r.end_date,
  cessationReason: r.cessation_reason,
  declaredAt: r.declared_at,
});

export const emptyEmployeeStp = (employee: Pick<Employee, 'id' | 'firstName' | 'lastName'>): EmployeeStp => ({
  employeeId: employee.id,
  firstName: employee.firstName,
  middleName: '',
  familyName: employee.lastName,
  addressLine1: '',
  addressLine2: '',
  suburb: '',
  state: '',
  postcode: '',
  country: 'AU',
  residency: 'resident',
  tfnExemption: null,
  studyLoan: false,
  salaryBasis: null,
  incomeType: null,
  endDate: null,
  cessationReason: null,
  declaredAt: null,
});

/** The same mapping the server uses (so the badge and the server's checks agree). */
export function stpEmployeeOf(e: Employee, s: EmployeeStp | undefined): StpEmployee {
  return {
    employeeId: e.id,
    payrollId: e.employeeId,
    firstName: s?.firstName || e.firstName,
    middleName: s?.middleName ?? '',
    familyName: s?.familyName || e.lastName,
    dateOfBirth: e.dateOfBirth,
    address: {
      line1: s?.addressLine1 ?? '', line2: s?.addressLine2 ?? '', suburb: s?.suburb ?? '',
      state: s?.state ?? '', postcode: s?.postcode ?? '', country: s?.country ?? 'AU',
    },
    email: e.email,
    startDate: e.startDate,
    endDate: s?.endDate ?? null,
    cessationReason: s?.cessationReason ?? null,
    // NexGain Bookings employees on commission: the full-time / part-time / casual the owner chose.
    employmentType: e.employmentType === 'Commission' ? (BASIS_TYPE[arrangementOf(e.id)?.commissionBasis ?? ''] ?? 'Commission') : e.employmentType,
    salaryBasis: s?.salaryBasis ?? null,
    residency: s?.residency ?? 'resident',
    claimsTaxFreeThreshold: e.taxFreeThreshold,
    studyLoan: s?.studyLoan ?? false,
    hasTfn: e.hasTfn,
    tfnExemption: s?.tfnExemption ?? null,
    incomeType: s?.incomeType ?? null,
  };
}

/** What's missing for STP (empty = ready). Contractors: never asked. */
export function missingStpDetails(e: Employee, s: EmployeeStp | undefined) {
  if (!isStpEmployee(e)) return [];
  return missingDetails(stpEmployeeOf(e, s));
}

// ---------------------------------------------------------------------------
// Reports sent
// ---------------------------------------------------------------------------

export type SubmissionStatus = 'draft' | 'sending' | 'pending' | 'accepted' | 'rejected' | 'failed';
export type AtoMessage = { code: string; text: string; severity: 'error' | 'warning' | 'info' };

export type StpSubmission = {
  id: string;
  kind: StpKind;
  financialYear: number;
  payRunId: string | null;
  payDate: string;
  status: SubmissionStatus;
  mode: 'mock' | 'test' | 'live';
  payload: StpReport;
  employeeCount: number;
  totalGross: number;
  totalPayg: number;
  messages: AtoMessage[];
  declaredName: string;
  declaredAt: string | null;
  createdAt: string;
  respondedAt: string | null;
};

type SubmissionRow = {
  id: string; kind: StpKind; financial_year: number; pay_run_id: string | null; pay_date: string; status: SubmissionStatus;
  mode: 'mock' | 'test' | 'live'; payload: StpReport; employee_count: number; total_gross: number; total_payg: number;
  messages: AtoMessage[] | null; declared_name: string; declared_at: string | null; created_at: string; responded_at: string | null;
};

const submissionFrom = (r: SubmissionRow): StpSubmission => ({
  id: r.id,
  kind: r.kind,
  financialYear: r.financial_year,
  payRunId: r.pay_run_id,
  payDate: r.pay_date,
  status: r.status,
  mode: r.mode,
  payload: r.payload,
  employeeCount: r.employee_count,
  totalGross: Number(r.total_gross),
  totalPayg: Number(r.total_payg),
  messages: r.messages ?? [],
  declaredName: r.declared_name,
  declaredAt: r.declared_at,
  createdAt: r.created_at,
  respondedAt: r.responded_at,
});

export const KIND_LABEL: Record<StpKind, string> = {
  pay_event: 'Pay event',
  update: 'Update event',
  correction: 'Correction',
  finalisation: 'Finalisation',
};

export const STATUS_LABEL: Record<SubmissionStatus, string> = {
  draft: 'Draft',
  sending: 'Sending',
  pending: 'Waiting for the ATO',
  accepted: 'Accepted',
  rejected: 'Rejected',
  failed: 'Not sent',
};

export const STATUS_TONE: Record<SubmissionStatus, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  draft: 'neutral',
  sending: 'info',
  pending: 'info',
  accepted: 'success',
  rejected: 'danger',
  failed: 'danger',
};

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

type StpState = {
  loaded: boolean;
  /** The database update hasn't been run yet. */
  notReady: boolean;
  settings: StpSettings | null;
  employees: EmployeeStp[];
  submissions: StpSubmission[];
  voidedPayRuns: string[];
};

export const stpStore = createStore<StpState>({ loaded: false, notReady: false, settings: null, employees: [], submissions: [], voidedPayRuns: [] });
export const useStp = () => stpStore.use();

const notReadyError = (m: string) => /could not find|does not exist|schema cache/i.test(m);

/** Owner: everything STP for their business. */
export async function loadStp() {
  const business = businessStore.get();
  if (!business?.id || !isStpBusiness(business)) return;
  const [s, e, sub, v] = await Promise.all([
    supabase.from('stp_settings').select('*').eq('business_id', business.id).maybeSingle<SettingsRow>(),
    supabase.from('employee_stp').select('*').eq('business_id', business.id),
    supabase.from('stp_submissions').select('*').eq('business_id', business.id).order('created_at', { ascending: false }).limit(500),
    supabase.from('stp_voided_pay_runs').select('pay_run_id').eq('business_id', business.id),
  ]);
  const err = s.error ?? e.error ?? sub.error ?? v.error;
  if (err) {
    stpStore.set((x) => ({ ...x, loaded: true, notReady: notReadyError(err.message) }));
    if (!notReadyError(err.message)) console.warn('Could not load STP:', err.message);
    return;
  }
  stpStore.set({
    loaded: true,
    notReady: false,
    settings: s.data ? settingsFrom(s.data) : null,
    employees: ((e.data ?? []) as EmployeeStpRow[]).map(employeeStpFrom),
    submissions: ((sub.data ?? []) as SubmissionRow[]).map(submissionFrom),
    voidedPayRuns: ((v.data ?? []) as { pay_run_id: string }[]).map((r) => r.pay_run_id),
  });
}

/** Employee: their own STP details. */
export async function loadMyStp(employeeId: string) {
  const { data, error } = await supabase.from('employee_stp').select('*').eq('employee_id', employeeId).maybeSingle<EmployeeStpRow>();
  if (error) {
    stpStore.set((x) => ({ ...x, loaded: true, notReady: notReadyError(error.message) }));
    return;
  }
  stpStore.set((x) => ({ ...x, loaded: true, notReady: false, employees: data ? [employeeStpFrom(data), ...x.employees.filter((r) => r.employeeId !== employeeId)] : x.employees }));
}

export async function saveStpSettings(changes: Partial<Omit<StpSettings, 'bmsId' | 'ssid' | 'sspName'>>): Promise<string | null> {
  const business = businessStore.get();
  if (!business?.id) return 'Please log in again.';
  const cols: Record<string, unknown> = { business_id: business.id };
  if (changes.abn !== undefined) cols.abn = changes.abn.replace(/\D/g, '');
  if (changes.branch !== undefined) cols.branch = changes.branch.replace(/\D/g, '').padStart(3, '0').slice(-3);
  if (changes.legalName !== undefined) cols.legal_name = changes.legalName.trim();
  if (changes.contactName !== undefined) cols.contact_name = changes.contactName.trim();
  if (changes.contactPhone !== undefined) cols.contact_phone = changes.contactPhone.trim();
  if (changes.contactEmail !== undefined) cols.contact_email = changes.contactEmail.trim();
  if (changes.atoNotifiedAt !== undefined) cols.ato_notified_at = changes.atoNotifiedAt;
  if (changes.setupCompletedAt !== undefined) cols.setup_completed_at = changes.setupCompletedAt;
  if (changes.setupStep !== undefined) cols.setup_step = changes.setupStep;
  const { data, error } = await supabase.from('stp_settings').upsert(cols, { onConflict: 'business_id' }).select('*').single<SettingsRow>();
  if (error) {
    console.warn('Could not save STP settings:', error.message);
    return notReadyError(error.message) ? 'STP isn’t switched on yet (the database update hasn’t been run).' : 'Couldn’t save. Please try again.';
  }
  stpStore.set((x) => ({ ...x, settings: settingsFrom(data) }));
  return null;
}

export async function saveEmployeeStp(row: EmployeeStp, extra?: { dateOfBirth?: string | null }): Promise<string | null> {
  const cols = {
    employee_id: row.employeeId,
    first_name: row.firstName.trim(),
    middle_name: row.middleName.trim(),
    family_name: row.familyName.trim(),
    address_line1: row.addressLine1.trim(),
    address_line2: row.addressLine2.trim(),
    suburb: row.suburb.trim(),
    state: row.state.trim().toUpperCase(),
    postcode: row.postcode.trim(),
    country: row.country || 'AU',
    residency: row.residency,
    tfn_exemption: row.tfnExemption,
    study_loan: row.studyLoan,
    salary_basis: row.salaryBasis,
    income_type: row.incomeType,
    end_date: row.endDate,
    cessation_reason: row.endDate ? row.cessationReason : null,
    declared_at: row.declaredAt,
  };
  const { data, error } = await supabase.from('employee_stp').upsert(cols, { onConflict: 'employee_id' }).select('*').single<EmployeeStpRow>();
  if (error) {
    console.warn('Could not save STP details:', error.message);
    return notReadyError(error.message) ? 'STP isn’t switched on yet (the database update hasn’t been run).' : 'Couldn’t save. Please try again.';
  }
  if (extra && extra.dateOfBirth !== undefined) {
    const { error: dobError } = await supabase.from('employees').update({ date_of_birth: extra.dateOfBirth }).eq('id', row.employeeId);
    if (dobError) return 'Couldn’t save the date of birth. Please try again.';
    employeesStore.set((list) => list.map((e) => (e.id === row.employeeId ? { ...e, dateOfBirth: extra.dateOfBirth ?? null } : e)));
  }
  stpStore.set((x) => ({ ...x, employees: [employeeStpFrom(data), ...x.employees.filter((r) => r.employeeId !== row.employeeId)] }));
  return null;
}

// ---------------------------------------------------------------------------
// The stp Edge Function
// ---------------------------------------------------------------------------

export type ReportRequest = {
  kind: StpKind;
  payRunId?: string;
  financialYear?: number;
  employeeIds?: string[];
  zeroEmployeeIds?: string[];
};

type StpResult<T> = { data: T; error: null; code?: undefined; issues?: undefined } | { data: null; error: string; code?: string; issues?: StpIssue[] };

async function callStp<T>(body: Record<string, unknown>, fallback: string): Promise<StpResult<T>> {
  const { data, error } = await supabase.functions.invoke('stp', { body });
  if (!error) return { data: data as T, error: null };
  if (error instanceof FunctionsHttpError) {
    const reply = (await error.context.json().catch(() => null)) as { error?: string; message?: string; issues?: StpIssue[] } | null;
    if (reply) return { data: null, error: reply.message ?? fallback, code: reply.error, issues: reply.issues };
  }
  if (error instanceof FunctionsFetchError) return { data: null, error: 'No internet connection. Check your connection and try again.' };
  return { data: null, error: fallback };
}

export const stpInfo = () => callStp<{ ssp: { name: string; abn: string; mode: string }; software: { name: string; version: string; productId: string }; mode: string }>({ action: 'info' }, 'Couldn’t reach NexGain. Please try again.');

export async function createSsid() {
  const r = await callStp<{ ssid: string; ssp: { name: string } }>({ action: 'subscription' }, 'Couldn’t get your Software ID. Please try again.');
  if (r.data) await loadStp();
  return r;
}

export const previewReport = (req: ReportRequest) =>
  callStp<{ report: StpReport; issues: StpIssue[]; late: boolean; totalsOk: boolean; alreadySent: boolean }>({ action: 'preview', ...req }, 'Couldn’t build the report. Please try again.');

export async function sendReport(req: ReportRequest, declarationName: string) {
  const r = await callStp<{ submissionId: string; status: SubmissionStatus }>(
    { action: 'send', ...req, declaration: { name: declarationName, accepted: true } },
    'Couldn’t send the report. Please try again.',
  );
  await loadStp();
  return r;
}

export async function refreshStpStatuses() {
  const r = await callStp<{ updated: number }>({ action: 'status' }, 'Couldn’t check with the ATO. Please try again.');
  await loadStp();
  return r;
}

export async function voidPayRun(payRunId: string, reason: string) {
  const r = await callStp<{ voided: boolean }>({ action: 'void', payRunId, reason }, 'Couldn’t mark the pay run. Please try again.');
  await loadStp();
  return r;
}

// ---------------------------------------------------------------------------
// Status helpers
// ---------------------------------------------------------------------------

/** The newest pay event for a pay run (or null when it hasn't been reported). */
export function payEventFor(payRunId: string, submissions: StpSubmission[]) {
  return submissions.find((s) => s.payRunId === payRunId && s.kind === 'pay_event' && s.status !== 'failed') ?? null;
}

/** A pay run whose pay day has passed with no report (or only a rejected one). */
export function isOverdue(run: { id: string; payDate: string }, state: Pick<StpState, 'submissions' | 'voidedPayRuns' | 'settings'>, today: string) {
  if (!state.settings?.setupCompletedAt) return false;
  if (run.payDate < state.settings.setupCompletedAt.slice(0, 10)) return false;
  if (state.voidedPayRuns.includes(run.id)) return false;
  const sent = payEventFor(run.id, state.submissions);
  if (sent && sent.status !== 'rejected') return false;
  return run.payDate <= today;
}

/** Finalisation is due by 14 July for the year just ended; shown from 1 June. */
export function finalisationDue(today: string, submissions: StpSubmission[]) {
  const [, m, d] = today.split('-').map(Number);
  const fy = financialYearOf(today);
  const inJune = m === 6;
  const earlyJuly = m === 7 && d <= 14;
  if (!inJune && !earlyJuly) return null;
  const year = earlyJuly ? fy - 1 : fy;
  const done = submissions.some((s) => s.kind === 'finalisation' && s.financialYear === year && s.status === 'accepted');
  return done ? null : { financialYear: year, dueDate: `${year}-07-14`, overdueSoon: earlyJuly };
}

// ---------------------------------------------------------------------------
// Pay calculations (see src/data/tax.ts): the TFN declaration answers
// ---------------------------------------------------------------------------

/** What changes an employee's PAYG withholding (resident unless they said otherwise). */
export function withholdingOf(employeeId: string) {
  const s = stpStore.get().employees.find((r) => r.employeeId === employeeId);
  if (!s) return {};
  const employee = employeesStore.get().find((e) => e.id === employeeId);
  return {
    residency: s.residency,
    studyLoan: s.studyLoan,
    // Only when they actually chose not to give one (not while it's just missing).
    noTfnRefused: s.tfnExemption === 'refused' && !employee?.hasTfn,
  };
}
