// Single Touch Payroll (STP Phase 2): the ATO codes NexGain uses, with plain
// English labels. Shared by the app (screens, validation) and the server
// (building the report). Pure: no database or network.
//
// Source: ATO "STP Phase 2 Business Implementation Guide" (BIG) and the
// PAYEVNT message structure. Anything not 100% certain is marked TODO(ATO)
// with exactly what to confirm with the sending service provider (SSP) / ATO.

/** Employment basis (BIG: "Employment basis code"). */
export type EmploymentBasis = 'F' | 'P' | 'C' | 'L' | 'V' | 'D' | 'N';
export const EMPLOYMENT_BASIS_LABEL: Record<EmploymentBasis, string> = {
  F: 'Full-time',
  P: 'Part-time',
  C: 'Casual',
  L: 'Labour hire',
  V: 'Voluntary agreement',
  D: 'Death beneficiary',
  N: 'Non-employee',
};

/** Income type (BIG: "Income type"). NexGain uses SAW, or WHM for working holiday makers. */
export type IncomeType = 'SAW' | 'WHM' | 'CHP' | 'IAA' | 'SWP' | 'FEI' | 'JPD' | 'VOL' | 'LAB' | 'OSP';
export const INCOME_TYPE_LABEL: Partial<Record<IncomeType, string>> = {
  SAW: 'Salary and wages',
  WHM: 'Working holiday maker',
};

/** Cessation (leaving) reason (BIG: "Cessation type code"). */
export type CessationReason = 'V' | 'I' | 'D' | 'R' | 'F' | 'C' | 'T';
export const CESSATION_LABEL: Record<CessationReason, string> = {
  V: 'Left voluntarily (resigned)',
  I: 'Ill-health',
  D: 'Deceased',
  R: 'Redundancy',
  F: 'Dismissal',
  C: 'Contract ended',
  T: 'Transfer to another employer or payroll',
};

/** Residency for tax purposes (asked on the TFN declaration). */
export type Residency = 'resident' | 'foreign' | 'whm';
export const RESIDENCY_LABEL: Record<Residency, string> = {
  resident: 'Australian resident for tax purposes',
  foreign: 'Foreign resident',
  whm: 'Working holiday maker',
};

/** Why there's no TFN (TFN declaration). */
export type TfnExemption = 'applied' | 'under18' | 'pensioner' | 'refused';
export const TFN_EXEMPTION_LABEL: Record<TfnExemption, string> = {
  applied: 'I’ve applied for a TFN (or asked the ATO about it)',
  under18: 'I’m under 18 and earn under $350 a week ($700 a fortnight)',
  pensioner: 'I get an Australian Government pension or benefit',
  refused: 'I don’t want to give my TFN',
};

/**
 * The TFN reported when there isn't one (BIG: "Payee TFN" exemption values).
 * TODO(ATO): confirm these exemption codes with the SSP:
 *   111111111 = applied for a TFN / enquiry made (pending)
 *   333333333 = under 18 and earning below the threshold
 *   444444444 = Australian Government pension / benefit recipient
 *   000000000 = payee chose not to quote a TFN
 *   (987654321 is sometimes used for "new payee, no TFN declaration yet": confirm whether NexGain should ever send it.)
 */
export const TFN_EXEMPTION_CODE: Record<TfnExemption, string> = {
  applied: '111111111',
  under18: '333333333',
  pensioner: '444444444',
  refused: '000000000',
};

/** Paid leave types (BIG: "Paid leave type"). NexGain records annual and sick / personal leave (O). */
export type PaidLeaveType = 'C' | 'U' | 'P' | 'W' | 'A' | 'O';
export const PAID_LEAVE_LABEL: Record<PaidLeaveType, string> = {
  C: 'Leave cashed out',
  U: 'Unused leave on termination',
  P: 'Paid parental leave',
  W: 'Workers’ compensation',
  A: 'Ancillary / defence leave',
  O: 'Other paid leave (annual, sick / personal, long service)',
};

/**
 * Allowance types (BIG: "Allowance type"). NexGain doesn't record allowances
 * yet, so none are reported. TODO(ATO): when allowances are added, map each to
 * its code (e.g. CD cents per km, AD award transport, LD laundry, MD overtime
 * meals, RD domestic travel, TD tools, KN tasks, QN qualifications, OD other).
 */
export type AllowanceType = 'CD' | 'AD' | 'LD' | 'MD' | 'RD' | 'TD' | 'KN' | 'QN' | 'OD';

/**
 * The tax treatment code (6 characters) from the employee's TFN declaration.
 * Position 1 = category, 2 = option (e.g. tax-free threshold), 3 = study and
 * training support loan, 4–6 = Medicare levy surcharge / exemption /
 * reduction (X = not applicable).
 *
 * TODO(ATO): confirm with the SSP / BIG "Tax treatment code" table:
 *   Regular, tax-free threshold claimed:         RT + (S|X) + XXX
 *   Regular, NO tax-free threshold:              RN + (S|X) + XXX
 *   Foreign resident:                            FF + (S|X) + XXX
 *   No TFN quoted (resident / foreign):          NA XXXX / NF XXXX
 *   Working holiday maker (registered employer): HR XXXX
 *   (Medicare levy variations, seniors and pensioners, daily casuals, actors,
 *   horticulture / shearing and voluntary agreements aren't supported yet.)
 */
export function taxTreatmentCode(d: {
  residency: Residency;
  claimsTaxFreeThreshold: boolean;
  studyLoan: boolean;
  noTfn: boolean;
}): string {
  if (d.residency === 'whm') return 'HRXXXX';
  if (d.noTfn) return d.residency === 'foreign' ? 'NFXXXX' : 'NAXXXX';
  const loan = d.studyLoan ? 'S' : 'X';
  if (d.residency === 'foreign') return `FF${loan}XXX`;
  return `R${d.claimsTaxFreeThreshold ? 'T' : 'N'}${loan}XXX`;
}

/** Full-time / part-time / casual from NexGain's worker type (salary: the owner chooses F or P). */
export function employmentBasisOf(employmentType: string, salaryBasis: 'F' | 'P' | null): EmploymentBasis | null {
  if (employmentType === 'Full-time') return 'F';
  if (employmentType === 'Part-time') return 'P';
  if (employmentType === 'Casual') return 'C';
  if (employmentType === 'Salary') return salaryBasis;
  // Older profiles with no worker type: treated as full-time (the owner can change it).
  if (!employmentType) return 'F';
  return null;
}
