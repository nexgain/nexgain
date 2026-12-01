// NexGain Retail: supplier invoices (Notifications › Invoices). FAKE invoices only.
import { describe, expect, it, jest } from '@jest/globals';

import { sortInvoices } from '@/systems/retail/components/owner/supplier-invoices-ui';
import { daysUntilDue, dueText, invoiceState, paymentLines, type SupplierInvoice } from '@/systems/retail/data/supplier-invoices';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const TODAY = new Date(2030, 5, 15); // 15 Jun 2030

const invoice = (id: string, extra: Partial<SupplierInvoice> = {}): SupplierInvoice => ({
  id,
  supplierId: 's1',
  orderId: null,
  fromEmail: 'accounts@apparel.example',
  subject: 'Invoice',
  receivedAt: '2030-06-01T00:00:00Z',
  supplierName: 'Apparel Co.',
  invoiceNumber: `INV-${id}`,
  amount: 1250,
  currency: 'AUD',
  invoiceDate: '2030-06-01',
  dueDate: '2030-06-20',
  payment: {},
  filePath: null,
  fileType: null,
  status: 'unpaid',
  paidAt: null,
  expenseId: null,
  seen: false,
  ...extra,
});

describe('supplier invoices', () => {
  it('is Unpaid, Overdue once the due date has passed, or Paid', () => {
    expect(invoiceState(invoice('a'), TODAY)).toBe('unpaid');
    expect(invoiceState(invoice('a', { dueDate: '2030-06-15' }), TODAY)).toBe('unpaid');
    expect(invoiceState(invoice('a', { dueDate: '2030-06-14' }), TODAY)).toBe('overdue');
    expect(invoiceState(invoice('a', { dueDate: '2030-06-01', status: 'paid' }), TODAY)).toBe('paid');
    expect(invoiceState(invoice('a', { dueDate: null }), TODAY)).toBe('unpaid');
  });

  it('says when it’s due', () => {
    expect(daysUntilDue(invoice('a'), TODAY)).toBe(5);
    expect(dueText(invoice('a'), TODAY)).toBe('Due in 5 days');
    expect(dueText(invoice('a', { dueDate: '2030-06-15' }), TODAY)).toBe('Due today');
    expect(dueText(invoice('a', { dueDate: '2030-06-16' }), TODAY)).toBe('Due tomorrow');
    expect(dueText(invoice('a', { dueDate: '2030-06-12' }), TODAY)).toBe('3 days overdue');
    expect(dueText(invoice('a', { dueDate: null }), TODAY)).toBe('No due date');
  });

  it('lists the payment details found, in order, for the copy buttons', () => {
    expect(paymentLines({ link: 'https://pay.example/1', bsb: '062000', accountName: 'Apparel Co', accountNumber: '12345678', reference: 'INV-9' })).toEqual([
      { label: 'Account name', value: 'Apparel Co' },
      { label: 'BSB', value: '062000' },
      { label: 'Account number', value: '12345678' },
      { label: 'Payment reference', value: 'INV-9' },
    ]);
    expect(paymentLines({})).toEqual([]);
  });

  it('shows overdue first, then unpaid by due date, then paid', () => {
    const list = [
      invoice('paid', { status: 'paid', paidAt: '2030-06-10T00:00:00Z' }),
      invoice('later', { dueDate: '2030-07-01' }),
      invoice('soon', { dueDate: '2030-06-16' }),
      invoice('late', { dueDate: '2030-06-01' }),
    ];
    expect(sortInvoices(list, TODAY).map((i) => i.id)).toEqual(['late', 'soon', 'later', 'paid']);
  });
});
