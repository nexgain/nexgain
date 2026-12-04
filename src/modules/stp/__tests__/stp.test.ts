// Single Touch Payroll: the shared rules (used by both the app and the stp
// Edge Function) and the ATO withholding formulas. FAKE people and numbers only.
import { describe, expect, it, jest } from '@jest/globals';

import { auWithholdingWeekly, taxOnPay, taxSetupFor } from '@/data/tax';

import {
  amountsOfPayslip,
  financialYearOf,
  isValidAbn,
  maskReport,
  missingDetails,
  payeeOf,
  taxTreatmentCode,
  totalGross,
  totalsAddUp,
  validateReport,
  yearToDate,
  EMPTY_AMOUNTS,
  type PayslipForStp,
  type StpBusiness,
  type StpEmployee,
  type StpReport,
} from '../shared';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const employee = (changes: Partial<StpEmployee> = {}): StpEmployee => ({
  employeeId: 'e1',
  payrollId: 'NG-ABC123',
  firstName: 'Fake',
  middleName: '',
  familyName: 'Person',
  dateOfBirth: '1990-01-01',
  address: { line1: '1 Test St', line2: '', suburb: 'Testville', state: 'QLD', postcode: '4000', country: 'AU' },
  email: 'fake@example.com',
  startDate: '2024-01-01',
  endDate: null,
  cessationReason: null,
  employmentType: 'Full-time',
  salaryBasis: null,
  residency: 'resident',
  claimsTaxFreeThreshold: true,
  studyLoan: false,
  hasTfn: true,
  tfnExemption: null,
  incomeType: null,
  ...changes,
});

const business: StpBusiness = {
  // A valid test ABN (passes the checksum).
  abn: '51824753556',
  branch: '001',
  legalName: 'Fake Pty Ltd',
  bmsId: 'bms-1',
  contactName: 'Fake Owner',
  contactPhone: '0400000000',
  contactEmail: 'owner@example.com',
  ssid: 'MOCK123',
  setupComplete: true,
};

const slip = (changes: Partial<PayslipForStp> = {}): PayslipForStp => ({
  id: 'p1',
  employeeId: 'e1',
  payRunId: 'r1',
  payDate: '2026-08-07',
  periodStart: '2026-07-27',
  periodEnd: '2026-08-02',
  gross: 1230,
  ordinaryPay: 1140,
  overtimePay: 90,
  tax: 217,
  super: 136.8,
  lines: [],
  ...changes,
});

const report = (payees: StpReport['payees'], totals = { gross: 1230, paygWithheld: 217 }): StpReport => ({
  kind: 'pay_event',
  financialYear: 2027,
  payer: { abn: business.abn, branch: '001', bmsId: 'bms-1', legalName: 'Fake Pty Ltd', contact: { name: 'Fake Owner', phone: '0400000000', email: 'owner@example.com' } },
  payDate: '2026-08-07',
  runDateTime: '2026-08-07T00:00:00Z',
  totals,
  payees,
  declaration: { name: '', date: '2026-08-07', accepted: false },
  software: { name: 'NexGain', version: '1.0.0', productId: 'MOCK' },
});

describe('ABN check', () => {
  it('accepts a valid ABN (with or without spaces) and rejects a wrong one', () => {
    expect(isValidAbn('51 824 753 556')).toBe(true);
    expect(isValidAbn('51824753557')).toBe(false);
    expect(isValidAbn('123')).toBe(false);
  });
});

describe('financial year', () => {
  it('July to June', () => {
    expect(financialYearOf('2026-06-30')).toBe(2026);
    expect(financialYearOf('2026-07-01')).toBe(2027);
  });
});

describe('tax treatment codes', () => {
  it('regular, foreign, no TFN and working holiday makers', () => {
    expect(taxTreatmentCode({ residency: 'resident', claimsTaxFreeThreshold: true, studyLoan: false, noTfn: false })).toBe('RTXXXX');
    expect(taxTreatmentCode({ residency: 'resident', claimsTaxFreeThreshold: false, studyLoan: true, noTfn: false })).toBe('RNSXXX');
    expect(taxTreatmentCode({ residency: 'foreign', claimsTaxFreeThreshold: false, studyLoan: false, noTfn: false })).toBe('FFXXXX');
    expect(taxTreatmentCode({ residency: 'resident', claimsTaxFreeThreshold: true, studyLoan: false, noTfn: true })).toBe('NAXXXX');
    expect(taxTreatmentCode({ residency: 'whm', claimsTaxFreeThreshold: false, studyLoan: false, noTfn: false })).toBe('HRXXXX');
  });
});

describe('payslip -> STP amounts', () => {
  it('splits gross into salary and wages, overtime and paid leave, adding back to the payslip', () => {
    const p = slip({ gross: 1400, ordinaryPay: 1100, overtimePay: 90, lines: [{ kind: 'saturday', amount: 50 }, { kind: 'annualLeave', amount: 140 }, { kind: 'leaveLoading', amount: 20 }] });
    const a = amountsOfPayslip(p, 1100);
    expect(a.gross).toBe(1150);
    expect(a.overtime).toBe(90);
    expect(a.paidLeave).toEqual({ O: 160 });
    expect(totalGross(a)).toBe(1400);
  });

  it('year to date: only this financial year, up to the pay date, without voided pay runs', () => {
    const slips = [
      slip({ id: 'a', payDate: '2026-06-26', payRunId: 'old' }),
      slip({ id: 'b', payDate: '2026-07-10', payRunId: 'r1' }),
      slip({ id: 'c', payDate: '2026-07-17', payRunId: 'r2' }),
      slip({ id: 'd', payDate: '2026-07-24', payRunId: 'r3' }),
      slip({ id: 'e', payDate: '2026-07-31', payRunId: 'r4', employeeId: 'someone-else' }),
    ];
    const ytd = yearToDate(slips, 'e1', 2027, '2026-07-24', new Map(), new Set(['r2']));
    expect(totalGross(ytd)).toBe(2460);
    expect(ytd.paygWithheld).toBe(434);
  });
});

describe('checks before sending', () => {
  it('a complete report has no problems and its totals match the payslips', () => {
    const e = employee();
    const r = report([payeeOf(e, amountsOfPayslip(slip(), null), { start: '2026-07-27', end: '2026-08-02' }, false)]);
    expect(validateReport(r, business, [e])).toEqual([]);
    expect(totalsAddUp(r, [slip()])).toBe(true);
    expect(totalsAddUp(r, [slip({ tax: 216 })])).toBe(false);
  });

  it('lists missing details with where to fix them', () => {
    const e = employee({ dateOfBirth: null, hasTfn: false, address: { line1: '', line2: '', suburb: '', state: '', postcode: '', country: 'AU' } });
    expect(missingDetails(e)).toEqual(['Tax file number (or a reason there isn’t one)', 'Date of birth', 'Home address']);
    const issues = validateReport(report([payeeOf(e, EMPTY_AMOUNTS, { start: '2026-07-27', end: '2026-08-02' }, false)]), { ...business, abn: '123', ssid: null }, [e]);
    expect(issues.map((i) => i.fix)).toEqual(['setup', 'business', 'employee', 'employee', 'employee']);
  });

  it('salaried employees need full-time or part-time chosen; leavers need a reason', () => {
    expect(missingDetails(employee({ employmentType: 'Salary' }))).toEqual(['Full-time or part-time (salary)']);
    expect(missingDetails(employee({ employmentType: 'Salary', salaryBasis: 'P', endDate: '2026-08-01' }))).toEqual(['Reason for leaving']);
  });
});

describe('TFNs', () => {
  it('the app only ever has exemption codes; saved reports show the last 3 digits', () => {
    expect(payeeOf(employee(), EMPTY_AMOUNTS, { start: 'a', end: 'b' }, false).tfnOrExemption).toBeNull();
    expect(payeeOf(employee({ hasTfn: false, tfnExemption: 'refused' }), EMPTY_AMOUNTS, { start: 'a', end: 'b' }, false).tfnOrExemption).toBe('000000000');
    const p = { ...payeeOf(employee(), EMPTY_AMOUNTS, { start: 'a', end: 'b' }, false), tfnOrExemption: '123456782' };
    const masked = maskReport(report([p]));
    expect(masked.payees[0].tfnOrExemption).toBe('••• ••• 782');
    expect(JSON.stringify(masked)).not.toContain('123456782');
  });
});

describe('ATO PAYG withholding (Schedule 1)', () => {
  it('weekly, with and without the tax-free threshold', () => {
    expect(auWithholdingWeekly(300, { claimsTaxFreeThreshold: true, payDate: '2026-08-07' })).toBe(0);
    expect(auWithholdingWeekly(1230, { claimsTaxFreeThreshold: true, payDate: '2026-08-07' })).toBe(217);
    expect(auWithholdingWeekly(1500, { claimsTaxFreeThreshold: false, payDate: '2026-08-07' })).toBe(415);
  });

  it('foreign residents, working holiday makers and no TFN', () => {
    expect(auWithholdingWeekly(1000, { claimsTaxFreeThreshold: false, residency: 'foreign', payDate: '2026-08-07' })).toBe(300);
    expect(auWithholdingWeekly(1000, { claimsTaxFreeThreshold: false, residency: 'whm', payDate: '2026-08-07' })).toBe(150);
    expect(auWithholdingWeekly(1000.75, { claimsTaxFreeThreshold: true, noTfnRefused: true, payDate: '2026-08-07' })).toBe(470);
  });

  it('a fortnight is twice the weekly amount on half the pay; contractors pay none', () => {
    const setup = taxSetupFor({ country: 'AU' });
    expect(taxOnPay(2460, setup, { contractor: false, claimsTaxFreeThreshold: true, payDate: '2026-08-07' }, 2)).toBe(434);
    expect(taxOnPay(2460, setup, { contractor: true, claimsTaxFreeThreshold: true }, 2)).toBe(0);
  });
});
