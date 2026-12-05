// Contractors: who goes on which page, invoice status (unpaid / paid / overdue),
// licence and insurance expiry warnings, the "Contractors" expense (never wages),
// and what the AI Assistant and daily health check know about them.
// Sample data only: nothing here touches the real database.
import { describe, expect, it, jest } from '@jest/globals';

import { buildSampleSnapshot } from '@/data/ai-sample-data';
import type { ContractorInvoice } from '@/data/contractor-invoices';
import { contractorsOf, coverWarning, expiryLabel, invoiceTotalsByStatus, nonContractorsOf, paymentStatus } from '@/data/contractors';
import type { Employee } from '@/data/employees';
import { CONTRACTORS_CATEGORY, expenseEntries, WAGES_CATEGORY } from '@/data/finance';

import { runHealthCheck } from '../../../supabase/functions/_shared/ai/insights';
import { runTool } from '../../../supabase/functions/_shared/ai/tools';
import type { BusinessSnapshot } from '../../../supabase/functions/_shared/ai/types';

// No database in tests.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const TODAY = '2026-11-10';

describe('who goes on which page', () => {
  const people = (['Full-time', 'Part-time', 'Casual', 'Salary', 'Contractor'] as const).map((t) => ({ employmentType: t }));

  it('puts only contractors on the Contractors page, and never on the Employees page', () => {
    expect(contractorsOf(people as Employee[]).map((p) => p.employmentType)).toEqual(['Contractor']);
    expect(nonContractorsOf(people).map((p) => p.employmentType)).toEqual(['Full-time', 'Part-time', 'Casual', 'Salary']);
  });
});

describe('contractor invoice status', () => {
  it('is paid, unpaid or overdue (drafts and declined invoices have none)', () => {
    expect(paymentStatus({ status: 'paid', dueDate: '2026-11-01' }, TODAY)).toBe('paid');
    expect(paymentStatus({ status: 'sent', dueDate: '2026-11-20' }, TODAY)).toBe('unpaid');
    expect(paymentStatus({ status: 'approved', dueDate: null }, TODAY)).toBe('unpaid');
    expect(paymentStatus({ status: 'sent', dueDate: '2026-11-09' }, TODAY)).toBe('overdue');
    expect(paymentStatus({ status: 'draft', dueDate: '2026-11-01' }, TODAY)).toBeNull();
    expect(paymentStatus({ status: 'declined', dueDate: '2026-11-01' }, TODAY)).toBeNull();
  });

  it('totals what was paid and what is still owed', () => {
    const totals = invoiceTotalsByStatus(
      [
        { status: 'paid', dueDate: null, total: 500 },
        { status: 'sent', dueDate: '2026-11-30', total: 200 },
        { status: 'approved', dueDate: '2026-11-01', total: 300 },
        { status: 'declined', dueDate: null, total: 999 },
      ],
      TODAY,
    );
    expect(totals).toEqual({ paid: 500, outstanding: 500, overdue: 300 });
  });
});

describe('licence and insurance warnings', () => {
  it('warns when expired or expiring within 30 days', () => {
    expect(expiryLabel('2026-11-09', TODAY)).toEqual({ tone: 'expired', label: 'Expired' });
    expect(expiryLabel('2026-11-10', TODAY)).toEqual({ tone: 'expiring', label: 'Expires today' });
    expect(expiryLabel('2026-12-10', TODAY)).toEqual({ tone: 'expiring', label: 'Expires in 30 days' });
    expect(expiryLabel('2026-12-11', TODAY)).toBeNull();
    expect(expiryLabel(null, TODAY)).toBeNull();
  });

  it('shows one badge per contractor, expired first', () => {
    expect(coverWarning([{ expiryDate: '2027-06-01' }, { expiryDate: null }], TODAY)).toBeNull();
    expect(coverWarning([{ expiryDate: '2026-11-20' }], TODAY)?.tone).toBe('expiring');
    expect(coverWarning([{ expiryDate: '2026-11-20' }, { expiryDate: '2026-10-01' }], TODAY)).toEqual({ tone: 'expired', label: 'Expired', count: 2 });
  });
});

describe('the Contractors expense', () => {
  it('counts paid contractor invoices as "Contractors", never as wages', () => {
    const invoice = (status: ContractorInvoice['status'], paidAt: string | null) =>
      ({ id: `inv-${status}`, employeeId: 'c1', number: 'INV-0001', status, total: 880, paidAt, sentDetails: null }) as ContractorInvoice;
    const entries = expenseEntries([], [], [], [invoice('paid', '2026-11-05T01:00:00Z'), invoice('sent', null)]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ category: CONTRACTORS_CATEGORY, source: 'contractor', amount: 880, docId: 'inv-paid' });
    expect(entries.some((e) => e.category === WAGES_CATEGORY)).toBe(false);
  });
});

describe('AI Assistant and health check', () => {
  const NOW = new Date('2026-11-10T00:00:00Z');
  const base = buildSampleSnapshot(NOW);
  const s: BusinessSnapshot = {
    ...base,
    employees: [
      ...base.employees,
      {
        id: 'c1',
        name: 'Sam Spark',
        role: 'Electrician',
        employmentType: 'Contractor',
        status: 'active',
        payRate: null,
        payType: 'hourly',
        businessName: 'Spark Electrical',
        abn: '51824753556',
      },
    ],
    qualifications: [...base.qualifications, { id: 'lic1', employeeId: 'c1', name: 'Electrical Licence', expiryDate: '2026-11-25', licenceNumber: 'EL123' }],
    contractorInsurance: [{ id: 'ins1', employeeId: 'c1', kind: 'Public Liability', provider: 'QBE', policyNumber: 'PL1', expiryDate: '2026-11-01' }],
    contractorInvoices: [
      ...base.contractorInvoices,
      { id: 'ci1', employeeId: 'c1', number: 'INV-0001', invoiceDate: '2026-11-02', dueDate: '2026-11-09', status: 'paid', total: 1100, gst: 100, paidAt: '2026-11-03T02:00:00Z' },
      { id: 'ci2', employeeId: 'c1', number: 'INV-0002', invoiceDate: '2026-11-04', dueDate: '2026-11-08', status: 'sent', total: 440, gst: 40, paidAt: null },
    ],
  };

  it('answers "how much have I paid contractors this month?" and "whose licence is expiring?"', () => {
    const r = runTool(s, 'get_contractors', { period: 'this_month' }, NOW).result as Record<string, any>;
    expect(r.contractors).toBe(1);
    expect(r.total_paid_in_period).toBe(1100);
    expect(r.total_outstanding).toBe(440);
    expect(r.total_overdue).toBe(440);
    expect(r.people[0]).toMatchObject({ name: 'Sam Spark', business_name: 'Spark Electrical' });
    expect(r.licences_and_insurance_expired_or_expiring).toEqual([
      { contractor: 'Sam Spark', item: 'Electrical Licence', type: 'licence', expiry_date: '2026-11-25', status: 'expires_within_30_days' },
      { contractor: 'Sam Spark', item: 'Public Liability insurance', type: 'insurance', expiry_date: '2026-11-01', status: 'expired' },
    ]);
  });

  it('counts contractor payments as a separate cost in profit', () => {
    const before = runTool(base, 'get_revenue_and_profit', { period: 'this_month' }, NOW).result as Record<string, any>;
    const after = runTool(s, 'get_revenue_and_profit', { period: 'this_month' }, NOW).result as Record<string, any>;
    expect(after.contractors).toBe(1100);
    expect(after.wages_and_super).toBe(before.wages_and_super);
    expect(after.profit).toBe(Math.round((before.profit - 1100) * 100) / 100);
  });

  it('alerts the owner about expiring contractor licences and insurance', () => {
    const found = runHealthCheck(s, NOW);
    const insurance = found.find((i) => i.check === 'contractor_insurance_expiring');
    expect(insurance?.title).toBe("Sam Spark's Public Liability insurance expired 9 days ago");
    expect(insurance?.placements).toContain('notification');
    const licence = found.find((i) => i.key === 'qualification:lic1:2026-11-25');
    expect(licence?.placements).toContain('notification');
  });
});
