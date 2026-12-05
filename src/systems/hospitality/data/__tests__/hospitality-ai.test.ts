// NexGain Hospitality: the AI lookups, Yes / No proposals and daily Insights,
// and the Expenses page's revenue / profit maths. FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import { hospitalityInsights, runHospitalityTool } from '../../../../../supabase/functions/_shared/ai/hospitality';
import type { HospitalityData } from '../../../../../supabase/functions/_shared/ai/hospitality-types';
import type { BusinessSnapshot } from '../../../../../supabase/functions/_shared/ai/types';
import { categoryName, expensesFromBank, moneySummary } from '@/systems/hospitality/data/profit';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const NOW = new Date('2030-07-20T02:00:00Z'); // Sat 20 Jul 2030 (Brisbane)

const sale = (id: string, day: string, lines: [string, string, number, number][]) => ({
  id,
  day,
  total: lines.reduce((t, l) => t + l[2] * l[3], 0),
  source: 'sale',
  lines: lines.map(([menuItemId, name, quantity, price]) => ({ menuItemId, name, quantity, total: quantity * price })),
});

const data: HospitalityData = {
  businessId: 'b1',
  gstRegistered: true,
  menu: [
    { id: 'm1', name: 'Flat White', price: 4.8, cost: 1, category: 'Coffee', active: true },
    { id: 'm2', name: 'Chicken Burger', price: 18.5, cost: 6, category: 'Lunch', active: true },
    { id: 'm3', name: 'Kale Smoothie', price: 9, cost: 3, category: 'Drinks', active: true },
  ],
  sales: [
    sale('s1', '2030-07-02', [['m1', 'Flat White', 40, 5], ['m2', 'Chicken Burger', 10, 18.5]]),
    sale('s2', '2030-07-15', [['m1', 'Flat White', 30, 5], ['m2', 'Chicken Burger', 6, 18.5], ['m3', 'Kale Smoothie', 1, 9]]),
    sale('s3', '2030-06-10', [['m1', 'Flat White', 50, 5]]),
  ],
  invoices: [{ day: '2030-07-10', total: 400 }],
  expenses: [
    { id: 'e1', day: '2030-07-05', amount: 230, category: 'Ingredients/Food', description: 'Bidfood', payee: 'Bidfood', supplierId: 'sup1', source: 'manual' },
    { id: 'e2', day: '2030-07-08', amount: 100, category: 'Rent', description: 'Rent', payee: 'Landlord', supplierId: null, source: 'manual' },
    { id: 'e3', day: '2030-07-12', amount: 80, category: 'Food & Supplies', description: 'Fresh Co invoice', payee: 'Fresh Co', supplierId: 'sup2', source: 'invoice' },
  ],
  suppliers: [
    { id: 'sup1', name: 'Bidfood', email: 'a@b.co' },
    { id: 'sup2', name: 'Fresh Co', email: 'c@d.co' },
  ],
  orders: [],
  products: [{ id: 'p1', supplierId: 'sup2', name: 'Avocados', unit: 'box', price: 56 }],
  priceChanges: [{ productId: 'p1', supplierId: 'sup2', oldPrice: 50, newPrice: 56, day: '2030-07-01' }],
};

const snapshot = { contractorInvoices: [], payslips: [{ id: 'ps1', employeeId: 'x', periodStart: '2030-07-08', periodEnd: '2030-07-14', payDate: '2030-07-15', hours: 30, gross: 900, tax: 100, net: 800, super: 100 }] } as unknown as BusinessSnapshot;

describe('AI lookups (cafes and restaurants)', () => {
  it('works out revenue, expenses, wages and profit', () => {
    const r = runHospitalityTool(data, snapshot, 'hospitality_money', { period: 'month:2030-07' }, NOW).result as Record<string, unknown>;
    // Sales 200 + 185 + 150 + 111 + 9 = 655, plus a 400 invoice.
    expect(r.revenue).toBe(1055);
    expect(r.expenses_excluding_wages).toBe(410);
    expect(r.wages_and_super).toBe(1000);
    expect(r.profit).toBe(-355);
  });

  it('counts every kind of sale as revenue, with no invoices at all', () => {
    const cafe: HospitalityData = {
      ...data,
      invoices: [],
      sales: [
        { ...sale('a', '2030-07-03', [['m1', 'Flat White', 2, 5]]), source: 'sale' },
        { ...sale('b', '2030-07-04', [['m2', 'Chicken Burger', 2, 18.5]]), source: 'pos' },
        { ...sale('c', '2030-07-05', [['m3', 'Kale Smoothie', 1, 9]]), source: 'online' },
        { ...sale('d', '2030-07-06', [['m1', 'Flat White', 1, 5]]), source: 'stripe' },
      ],
    };
    const r = runHospitalityTool(cafe, snapshot, 'hospitality_money', { period: 'month:2030-07' }, NOW).result as {
      revenue: number;
      number_of_sales: number;
      revenue_by_source: { source: string; amount: number }[];
    };
    expect(r.revenue).toBe(61);
    expect(r.number_of_sales).toBe(4);
    expect(r.revenue_by_source.map((x) => x.source)).toEqual(['Card machine / POS', 'Recorded in the app', 'Online orders', 'Card payments']);
  });

  it('finds the best and worst sellers', () => {
    const best = runHospitalityTool(data, snapshot, 'hospitality_menu_sellers', { period: 'month:2030-07', order: 'best', limit: 1 }, NOW).result as { items: { name: string }[] };
    expect(best.items[0].name).toBe('Flat White');
    const worst = runHospitalityTool(data, snapshot, 'hospitality_menu_sellers', { period: 'month:2030-07', order: 'worst', limit: 1 }, NOW).result as { items: { name: string }[] };
    expect(worst.items[0].name).toBe('Kale Smoothie');
  });

  it('adds up ingredient spending and spending per supplier', () => {
    const spend = runHospitalityTool(data, snapshot, 'hospitality_spending', { period: 'month:2030-07', category: 'ingredients' }, NOW).result as { total: number };
    expect(spend.total).toBe(310);
    const suppliers = runHospitalityTool(data, snapshot, 'hospitality_supplier_spend', { period: 'month:2030-07' }, NOW).result as { suppliers: { supplier: string; spent: number }[] };
    expect(suppliers.suppliers[0]).toMatchObject({ supplier: 'Bidfood', spent: 230 });
  });
});

describe('changes only after the owner taps Yes', () => {
  it('proposes adding a menu item as a card (nothing saved)', () => {
    const out = runHospitalityTool(data, snapshot, 'hospitality_propose_add_menu_item', { name: 'Chicken Wrap', price: 16 }, NOW);
    expect((out.result as { status: string }).status).toBe('waiting_for_owner');
    expect(out.actions?.[0]).toMatchObject({ kind: 'add_menu_item', question: 'Add Chicken Wrap – $16.00?' });
  });

  it('changes a price only for an item that’s on the menu', () => {
    const out = runHospitalityTool(data, snapshot, 'hospitality_propose_change_price', { item: 'flat white', new_price: 5 }, NOW);
    expect(out.actions?.[0]).toMatchObject({ kind: 'change_price', question: 'Change Flat White from $4.80 to $5.00?', payload: { menu_item_id: 'm1', price: 5 } });
    expect(runHospitalityTool(data, snapshot, 'hospitality_propose_change_price', { item: 'pizza', new_price: 5 }, NOW).actions).toBeUndefined();
  });

  it('proposes an expense linked to a known supplier, and a supplier only with an email', () => {
    const out = runHospitalityTool(data, snapshot, 'hospitality_propose_add_expense', { amount: 230, payee: 'Bidfood', category: 'ingredients' }, NOW);
    expect(out.actions?.[0]).toMatchObject({ kind: 'add_expense', payload: { supplier_id: 'sup1', category: 'Ingredients/Food', amount: 230 } });
    expect(runHospitalityTool(data, snapshot, 'hospitality_propose_add_supplier', { name: 'Meat Co', email: 'nope' }, NOW).actions).toBeUndefined();
    expect(runHospitalityTool(data, snapshot, 'hospitality_propose_add_supplier', { name: 'Meat Co', email: 'orders@meat.example' }, NOW).actions?.[0].kind).toBe('add_supplier');
  });
});

describe('daily insights', () => {
  it('spots a supplier price rise and the best seller', () => {
    const found = hospitalityInsights(data, snapshot, NOW);
    const rise = found.find((i) => i.key === 'hosp_price_rise:p1');
    expect(rise?.summary).toMatch(/Fresh Co has raised the price of Avocados by 12%/);
    expect(found.find((i) => i.key === 'hosp_menu_mix')?.summary).toMatch(/^Flat White is your best seller this month/);
  });
});

describe('Expenses page maths', () => {
  it('works out profit and margin, green or red', () => {
    const entries = [{ amount: 300 }, { amount: 200 }] as never;
    expect(moneySummary(1000, entries)).toEqual({ revenue: 1000, expenses: 500, profit: 500, margin: 50 });
    expect(moneySummary(0, entries).margin).toBeNull();
    expect(moneySummary(400, entries).profit).toBe(-100);
  });

  it('shows older category names under today’s', () => {
    expect(categoryName('Food & Supplies')).toBe('Ingredients/Food');
    expect(categoryName('Rent')).toBe('Rent');
  });

  it('later: turns bank payments into expenses once, never twice', () => {
    const tx = [
      { id: 't1', date: '2030-07-01', amount: -120, merchant: 'BIDFOOD', description: '', category: 'Food & Supplies' },
      { id: 't2', date: '2030-07-02', amount: 50, merchant: 'Refund', description: '', category: 'Income' },
      { id: 't3', date: '2030-07-03', amount: -40, merchant: 'Officeworks', description: '', category: 'Other' },
    ] as never;
    const already = [{ id: 'x', transactionId: 't3' }] as never;
    const drafts = expensesFromBank(tx, already);
    expect(drafts.map((d) => [d.transactionId, d.amount, d.category, d.source])).toEqual([['t1', 120, 'Ingredients/Food', 'bank']]);
  });
});
