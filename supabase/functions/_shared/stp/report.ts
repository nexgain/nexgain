// Single Touch Payroll (STP Phase 2): year-to-date totals, the report
// (NexGain's own clean JSON, converted for the SSP in ssp-adapter.ts), and the
// checks run before sending. Shared by the app (review screen) and the server
// (stp Edge Function), so the owner sees exactly what's sent. Pure functions,
// tested in src/modules/stp/__tests__/stp.test.ts.
//
// TFNs never go in here on the app side: the server adds them right before
// sending, and saves the report with them masked.
import {
  employmentBasisOf,
  taxTreatmentCode,
  TFN_EXEMPTION_CODE,
  type CessationReason,
  type EmploymentBasis,
  type IncomeType,
  type PaidLeaveType,
  type Residency,
  type TfnExemption,
} from './codes.ts';

const round = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// ABN
// ---------------------------------------------------------------------------

/** The official ABN check: 11 digits, subtract 1 from the first, weights, total divisible by 89. */
export function isValidAbn(abn: string) {
  const d = abn.replace(/\D/g, '');
  if (d.length !== 11) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = d.split('').reduce((t, c, i) => t + (Number(c) - (i === 0 ? 1 : 0)) * weights[i], 0);
  return sum % 89 === 0;
}

// ---------------------------------------------------------------------------
// Financial year
// ---------------------------------------------------------------------------

/** The Australian financial year a date is in, e.g. "2026-12-04" -> 2027 (1 July 2026 – 30 June 2027). */
export function financialYearOf(dateKey: string) {
  const [y, m] = dateKey.split('-').map(Number);
  return m >= 7 ? y + 1 : y;
}

export const financialYearLabel = (fy: number) => `1 July ${fy - 1} – 30 June ${fy}`;
export const financialYearRange = (fy: number) => ({ start: `${fy - 1}-07-01`, end: `${fy}-06-30` });

// ---------------------------------------------------------------------------
// Year-to-date totals (from the same payslips the employee sees)
// ---------------------------------------------------------------------------

/** What a payslip saved (and its weekend / public holiday / leave lines, if any). */
export type PayslipForStp = {
  id: string;
  employeeId: string;
  payRunId: string | null;
  /** "YYYY-MM-DD" */
  payDate: string;
  periodStart: string;
  periodEnd: string;
  gross: number;
  ordinaryPay: number;
  overtimePay: number;
  tax: number;
  super: number;
  /** The extra lines (src/data/leave): kind + amount. */
  lines: { kind: string; amount: number }[];
};

/** The STP gross categories for one pay (or a year). */
export type StpAmounts = {
  /** Salary and wages: ordinary hours, weekend / public holiday rates for ordinary hours, public holidays not worked. */
  gross: number;
  overtime: number;
  /** Paid leave by type (NexGain: annual and sick / personal are "O"). */
  paidLeave: Partial<Record<PaidLeaveType, number>>;
  /** Not recorded in NexGain yet (TODO(ATO) when added). */
  allowances: Record<string, number>;
  bonusesCommissions: number;
  salarySacrificeSuper: number;
  salarySacrificeOther: number;
  /** Deductions (not recorded in NexGain yet). */
  unionFees: number;
  workplaceGiving: number;
  childSupport: number;
  /** Lump sums and termination payments (TODO(ATO): not supported yet). */
  lumpSums: Record<string, number>;
  paygWithheld: number;
  /** What super is worked out on (Payday Super). */
  qualifyingEarnings: number;
  superLiability: number;
  /** Reportable employer super contributions (not recorded in NexGain yet). */
  resc: number;
};

export const EMPTY_AMOUNTS: StpAmounts = {
  gross: 0,
  overtime: 0,
  paidLeave: {},
  allowances: {},
  bonusesCommissions: 0,
  salarySacrificeSuper: 0,
  salarySacrificeOther: 0,
  unionFees: 0,
  workplaceGiving: 0,
  childSupport: 0,
  lumpSums: {},
  paygWithheld: 0,
  qualifyingEarnings: 0,
  superLiability: 0,
  resc: 0,
};

/**
 * One payslip split into STP categories. The payslip's gross always equals the
 * total of the categories (gross + overtime + paid leave + ...), so the
 * payslip and the report never disagree.
 *   Weekend / public holiday hours: ordinary hours at a higher rate are salary
 *   and wages; overtime hours at a weekend rate stay overtime.
 *   TODO(ATO): confirm annual leave loading is reported with "Other paid leave"
 *   (O) rather than gross for these employees.
 */
export function amountsOfPayslip(p: PayslipForStp, qualifyingEarnings: number | null): StpAmounts {
  const sum = (kinds: string[]) => p.lines.filter((l) => kinds.includes(l.kind)).reduce((t, l) => t + l.amount, 0);
  const leave = sum(['annualLeave', 'sickLeave', 'leaveLoading']);
  // Everything that isn't leave or overtime is salary and wages.
  const gross = round(p.gross - leave - p.overtimePay);
  return {
    ...EMPTY_AMOUNTS,
    gross,
    overtime: round(p.overtimePay),
    paidLeave: leave > 0 ? { O: round(leave) } : {},
    paygWithheld: round(p.tax),
    qualifyingEarnings: round(qualifyingEarnings ?? p.ordinaryPay),
    superLiability: round(p.super),
  };
}

export function addAmounts(a: StpAmounts, b: StpAmounts): StpAmounts {
  const merge = (x: Record<string, number>, y: Record<string, number>) => {
    const out: Record<string, number> = { ...x };
    for (const [k, v] of Object.entries(y)) out[k] = round((out[k] ?? 0) + v);
    return out;
  };
  return {
    gross: round(a.gross + b.gross),
    overtime: round(a.overtime + b.overtime),
    paidLeave: merge(a.paidLeave, b.paidLeave) as StpAmounts['paidLeave'],
    allowances: merge(a.allowances, b.allowances),
    bonusesCommissions: round(a.bonusesCommissions + b.bonusesCommissions),
    salarySacrificeSuper: round(a.salarySacrificeSuper + b.salarySacrificeSuper),
    salarySacrificeOther: round(a.salarySacrificeOther + b.salarySacrificeOther),
    unionFees: round(a.unionFees + b.unionFees),
    workplaceGiving: round(a.workplaceGiving + b.workplaceGiving),
    childSupport: round(a.childSupport + b.childSupport),
    lumpSums: merge(a.lumpSums, b.lumpSums),
    paygWithheld: round(a.paygWithheld + b.paygWithheld),
    qualifyingEarnings: round(a.qualifyingEarnings + b.qualifyingEarnings),
    superLiability: round(a.superLiability + b.superLiability),
    resc: round(a.resc + b.resc),
  };
}

/** The total gross pay in the categories (what the payslips add up to). */
export function totalGross(a: StpAmounts) {
  const sum = (r: Record<string, number>) => Object.values(r).reduce((t, v) => t + v, 0);
  return round(a.gross + a.overtime + sum(a.paidLeave) + sum(a.allowances) + a.bonusesCommissions + sum(a.lumpSums));
}

/**
 * An employee's year-to-date totals for a financial year, up to and including
 * `upToPayDate`. Payslips in pay runs marked as a mistake (voided) are left out.
 */
export function yearToDate(
  payslips: PayslipForStp[],
  employeeId: string,
  fy: number,
  upToPayDate: string,
  qualifying: Map<string, number>,
  voidedPayRuns: Set<string> = new Set(),
): StpAmounts {
  const { start } = financialYearRange(fy);
  return payslips
    .filter((p) => p.employeeId === employeeId && p.payDate >= start && p.payDate <= upToPayDate && !(p.payRunId && voidedPayRuns.has(p.payRunId)))
    .reduce((t, p) => addAmounts(t, amountsOfPayslip(p, qualifying.get(p.id) ?? null)), EMPTY_AMOUNTS);
}

// ---------------------------------------------------------------------------
// The report (NexGain's own JSON: ssp-adapter.ts converts it for the SSP)
// ---------------------------------------------------------------------------

export type StpKind = 'pay_event' | 'update' | 'finalisation' | 'correction';

export type StpBusiness = {
  abn: string;
  branch: string;
  legalName: string;
  /** Business Management Software ID: generated once per business, never changes. */
  bmsId: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  ssid: string | null;
  setupComplete: boolean;
};

/** An employee's details for STP (TFN is added on the server only). */
export type StpEmployee = {
  employeeId: string;
  /** NexGain's employee ID (never changes), e.g. NG-3F9A2C. */
  payrollId: string;
  firstName: string;
  middleName: string;
  familyName: string;
  dateOfBirth: string | null;
  address: { line1: string; line2: string; suburb: string; state: string; postcode: string; country: string };
  email: string;
  startDate: string | null;
  endDate: string | null;
  cessationReason: CessationReason | null;
  employmentType: string;
  salaryBasis: 'F' | 'P' | null;
  residency: Residency;
  claimsTaxFreeThreshold: boolean;
  studyLoan: boolean;
  /** Has a TFN saved (encrypted) in NexGain. */
  hasTfn: boolean;
  tfnExemption: TfnExemption | null;
  incomeType: IncomeType | null;
};

export type StpPayee = {
  employeeId: string;
  payrollId: string;
  /** Filled in on the server ("TFN" here only ever holds an exemption code in the app). */
  tfnOrExemption: string | null;
  name: { first: string; middle: string; family: string };
  dateOfBirth: string | null;
  address: StpEmployee['address'];
  email: string;
  startDate: string | null;
  endDate: string | null;
  cessationReason: CessationReason | null;
  employmentBasis: EmploymentBasis | null;
  taxTreatment: string;
  incomeType: IncomeType;
  periodStart: string;
  periodEnd: string;
  /** Final event: the employee is finalised for the year (end of year, or they left). */
  final: boolean;
  ytd: StpAmounts;
};

export type StpReport = {
  kind: StpKind;
  financialYear: number;
  payer: {
    abn: string;
    branch: string;
    bmsId: string;
    legalName: string;
    contact: { name: string; phone: string; email: string };
  };
  /** Pay date ("YYYY-MM-DD"; update / finalisation: the date sent). */
  payDate: string;
  /** When the report was made (ISO). */
  runDateTime: string;
  /** This pay run's totals (pay events only; 0 for updates / finalisations). */
  totals: { gross: number; paygWithheld: number };
  payees: StpPayee[];
  declaration: { name: string; date: string; accepted: boolean };
  software: { name: string; version: string; productId: string };
};

/** One employee's line in the report. */
export function payeeOf(e: StpEmployee, ytd: StpAmounts, period: { start: string; end: string }, final: boolean): StpPayee {
  const noTfn = !e.hasTfn;
  return {
    employeeId: e.employeeId,
    payrollId: e.payrollId,
    // Only exemption codes are known here; a real TFN is added on the server.
    tfnOrExemption: e.hasTfn ? null : e.tfnExemption ? TFN_EXEMPTION_CODE[e.tfnExemption] : null,
    name: { first: e.firstName.trim(), middle: e.middleName.trim(), family: e.familyName.trim() },
    dateOfBirth: e.dateOfBirth,
    address: e.address,
    email: e.email,
    startDate: e.startDate,
    endDate: e.endDate,
    cessationReason: e.endDate ? e.cessationReason : null,
    employmentBasis: employmentBasisOf(e.employmentType, e.salaryBasis),
    taxTreatment: taxTreatmentCode({ residency: e.residency, claimsTaxFreeThreshold: e.claimsTaxFreeThreshold, studyLoan: e.studyLoan, noTfn }),
    incomeType: e.incomeType ?? (e.residency === 'whm' ? 'WHM' : 'SAW'),
    periodStart: period.start,
    periodEnd: period.end,
    final,
    ytd,
  };
}

// ---------------------------------------------------------------------------
// Checks before sending (plain English, each with what to fix)
// ---------------------------------------------------------------------------

export type StpIssue = {
  /** Where the Fix button goes. */
  fix: 'setup' | 'business' | 'employee' | 'payroll';
  employeeId?: string;
  message: string;
};

/** Missing details for one employee (also used for the "Missing STP details" badge). */
export function missingDetails(e: StpEmployee): string[] {
  const out: string[] = [];
  if (!e.hasTfn && !e.tfnExemption) out.push('Tax file number (or a reason there isn’t one)');
  if (!e.firstName.trim() || !e.familyName.trim()) out.push('Full legal name');
  if (!e.dateOfBirth) out.push('Date of birth');
  if (!e.address.line1.trim() || !e.address.suburb.trim() || !e.address.state.trim() || !/^\d{4}$/.test(e.address.postcode.trim())) out.push('Home address');
  if (!e.startDate) out.push('Start date');
  if (!employmentBasisOf(e.employmentType, e.salaryBasis)) out.push('Full-time or part-time (salary)');
  if (e.endDate && !e.cessationReason) out.push('Reason for leaving');
  return out;
}

export function validateReport(report: StpReport, business: StpBusiness, employees: StpEmployee[]): StpIssue[] {
  const issues: StpIssue[] = [];
  if (!business.setupComplete) issues.push({ fix: 'setup', message: 'Finish setting up STP (connecting NexGain to the ATO) first.' });
  if (!business.ssid) issues.push({ fix: 'setup', message: 'There’s no Software ID yet. Open STP setup to get one.' });
  if (!isValidAbn(business.abn)) issues.push({ fix: 'business', message: 'Your ABN isn’t valid. Check the 11 digits in STP settings.' });
  if (!/^\d{1,3}$/.test(business.branch)) issues.push({ fix: 'business', message: 'Your branch number should be 1 to 3 digits (usually 001).' });
  if (!business.legalName.trim()) issues.push({ fix: 'business', message: 'Add your legal business name in STP settings.' });
  if (!business.contactName.trim() || !business.contactPhone.trim() || !/@/.test(business.contactEmail)) issues.push({ fix: 'business', message: 'Add the STP contact person’s name, phone and email in STP settings.' });
  if (report.payees.length === 0) issues.push({ fix: 'payroll', message: 'There’s no one in this report.' });
  for (const p of report.payees) {
    const e = employees.find((x) => x.employeeId === p.employeeId);
    const name = `${p.name.first} ${p.name.family}`.trim() || 'An employee';
    if (e) for (const m of missingDetails(e)) issues.push({ fix: 'employee', employeeId: p.employeeId, message: `${name}: missing ${m.toLowerCase()}.` });
    const values = [p.ytd.gross, p.ytd.overtime, p.ytd.paygWithheld, p.ytd.superLiability, p.ytd.qualifyingEarnings, ...Object.values(p.ytd.paidLeave)];
    if (values.some((v) => v < 0)) issues.push({ fix: 'payroll', employeeId: p.employeeId, message: `${name}: a year-to-date amount is negative. Check their pay runs.` });
  }
  if (report.totals.gross < 0 || report.totals.paygWithheld < 0) issues.push({ fix: 'payroll', message: 'The pay run totals are negative. Check the pay run.' });
  return issues;
}

/** Checks the pay run totals equal the payslips they came from (to the cent). */
export function totalsAddUp(report: StpReport, payslipsInRun: PayslipForStp[]) {
  const gross = round(payslipsInRun.reduce((t, p) => t + p.gross, 0));
  const tax = round(payslipsInRun.reduce((t, p) => t + p.tax, 0));
  return gross === report.totals.gross && tax === report.totals.paygWithheld;
}

/** A copy safe to save and show: any TFN replaced by its last 3 digits. */
export function maskReport(report: StpReport): StpReport {
  return {
    ...report,
    payees: report.payees.map((p) => ({
      ...p,
      tfnOrExemption: p.tfnOrExemption && /^\d{9}$/.test(p.tfnOrExemption) && !Object.values(TFN_EXEMPTION_CODE).includes(p.tfnOrExemption) ? `••• ••• ${p.tfnOrExemption.slice(-3)}` : p.tfnOrExemption,
    })),
  };
}
