// NexGain E-commerce part 2: products, stock and purchasing sums. FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import {
  bundleAvailable,
  deadStock,
  ecProductProblem,
  expiringBatches,
  materialsAvailable,
  packagingPerOrder,
  profitCalculator,
  reorderSuggestions,
  unitProfit,
  type EcProductDraft,
  type ReportRow,
} from '../data/catalog';
import { depositSplit, isPoLate, landedUnitCosts, onOrderByVariant, poExtras, poLandedTotal, poProblem, type PurchaseOrder } from '../data/purchasing';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const levels = (entries: [string, number][]) => new Map(entries.map(([v, q]) => [v, new Map([['', q]])]));

describe('profit', () => {
  it('works out profit and margin without GST', () => {
    expect(unitProfit(55, 20, true, true)).toEqual({ profit: 30, margin: 60 });
    expect(unitProfit(50, 20, true, false)).toEqual({ profit: 30, margin: 60 });
    expect(unitProfit(null, 20, true, true)).toBeNull();
  });
  it('the calculator includes fees, shipping, packaging and ads', () => {
    const r = profitCalculator({ price: 55, gstIncluded: true, usesGst: true, cost: 15, shipping: 5, packaging: 1, feePercent: 2, feeFixed: 0.3, adCost: 8, setupCost: 200 });
    expect(r.sell).toBe(50);
    expect(r.fees).toBe(1.4);
    expect(r.profit).toBe(19.6);
    expect(r.breakEvenSales).toBe(11);
    expect(r.breakEvenAdCost).toBe(27.6);
    expect(r.breakEvenRoas).toBeCloseTo(1.99, 2);
  });
  it('says when a product can never break even', () => {
    const r = profitCalculator({ price: 10, gstIncluded: false, usesGst: false, cost: 12, shipping: 0, packaging: 0, feePercent: 0, feeFixed: 0, adCost: 0, setupCost: 50 });
    expect(r.profit).toBeLessThan(0);
    expect(r.breakEvenSales).toBeNull();
    expect(r.breakEvenRoas).toBeNull();
  });
});

describe('bundles, materials and packaging', () => {
  it('a bundle is limited by its scarcest item', () => {
    const bundles = [
      { id: '1', bundleProductId: 'kit', variantId: 'soap', quantity: 2 },
      { id: '2', bundleProductId: 'kit', variantId: 'towel', quantity: 1 },
    ];
    expect(bundleAvailable(bundles, levels([['soap', 9], ['towel', 10]]), 'kit')).toBe(4);
    expect(bundleAvailable(bundles, levels([['soap', 9]]), 'kit')).toBe(0);
  });
  it('materials decide how many can be made', () => {
    const c = {
      productMaterials: [
        { id: 'a', productId: 'candle', variantId: null, materialId: 'wax', quantity: 0.3 },
        { id: 'b', productId: 'candle', variantId: null, materialId: 'wick', quantity: 1 },
      ],
      materials: [
        { id: 'wax', name: 'Wax', unit: 'kg', quantity: 3, reorderLevel: 1, unitCost: 8, supplierId: null, notes: '', archived: false },
        { id: 'wick', name: 'Wick', unit: 'each', quantity: 7, reorderLevel: 10, unitCost: 0.2, supplierId: null, notes: '', archived: false },
      ],
    };
    expect(materialsAvailable(c, 'candle', 'v1')).toBe(7);
    expect(materialsAvailable(c, 'mug', 'v1')).toBeNull();
  });
  it('adds up packaging used in every order', () => {
    const k = (perOrder: number, unitCost: number | null, archived = false) => ({ id: String(Math.random()), name: 'x', kind: 'mailer' as const, quantity: 10, reorderLevel: 2, unitCost, perOrder, supplierId: null, archived });
    expect(packagingPerOrder([k(1, 0.45), k(2, 0.05), k(1, 9, true), k(0, 1)])).toBe(0.55);
  });
});

describe('stock reports', () => {
  const row = (over: Partial<ReportRow>): ReportRow => ({ variantId: 'v', productId: 'p', onHand: 10, unitCost: 5, stockValue: 50, sold: 0, lastSoldAt: null, sellThrough: 0, ...over });
  const now = new Date('2026-12-15T00:00:00Z');
  it('finds dead stock', () => {
    const rows = [row({ variantId: 'a', lastSoldAt: '2026-06-01T00:00:00Z' }), row({ variantId: 'b', lastSoldAt: '2026-12-10T00:00:00Z' }), row({ variantId: 'c', onHand: 0 })];
    expect(deadStock(rows, 90, now).map((r) => r.variantId)).toEqual(['a']);
  });
  it('suggests reorders from sales speed and lead time', () => {
    const products = [{ id: 'p', supplierId: 's', lowStockLevel: 5 }];
    const suppliers = [{ id: 's', leadTimeDays: 20 }];
    // 90 sold in 90 days = 1 a day; 15 left = runs out before a 20-day delivery.
    const [r] = reorderSuggestions([row({ onHand: 15, sold: 90 })], products, suppliers, 90);
    expect(r).toMatchObject({ perDay: 1, daysLeft: 15, urgent: true, orderQty: 35 });
    // Plenty left: no suggestion.
    expect(reorderSuggestions([row({ onHand: 200, sold: 90 })], products, suppliers, 90)).toEqual([]);
  });
  it('lists batches expiring soon, soonest first', () => {
    const b = (id: string, expiryDate: string | null, quantity = 5) => ({ id, variantId: 'v', storeId: null, batchNumber: id, expiryDate, quantity });
    const list = expiringBatches([b('late', '2027-03-01'), b('soon', '2026-12-20'), b('past', '2026-12-01'), b('empty', '2026-12-18', 0), b('none', null)], 30, '2026-12-15');
    expect(list.map((x) => x.id)).toEqual(['past', 'soon']);
  });
});

describe('product checks', () => {
  const draft = (over: Partial<EcProductDraft>) => ({ isBundle: false, bundle: [], stockMode: 'tracked', digitalUrl: '', preorderShipDate: null, compareAt: null, sellPrice: 20, materials: [], ...over }) as EcProductDraft;
  it('needs a bundle’s contents and a sensible compare-at price', () => {
    expect(ecProductProblem(draft({ isBundle: true }))).toMatch(/in this bundle/);
    expect(ecProductProblem(draft({ compareAt: 15 }))).toMatch(/higher than the price/);
    expect(ecProductProblem(draft({ stockMode: 'digital', digitalUrl: 'ftp://x' }))).toMatch(/https/);
    expect(ecProductProblem(draft({ compareAt: 30 }))).toBeNull();
  });
});

describe('purchase orders', () => {
  const po = (over: Partial<PurchaseOrder>): PurchaseOrder => ({
    id: 'po',
    supplierId: 's',
    number: 'PO-0001',
    status: 'sent',
    currency: 'USD',
    fxRate: 1.5,
    orderDate: '2026-12-01',
    expectedDate: '2026-12-20',
    storeId: null,
    freight: 100,
    duty: 50,
    importGst: 80,
    insurance: 0,
    otherFees: 0,
    importGstClaimable: true,
    depositPercent: 30,
    notes: '',
    tracking: '',
    sentAt: null,
    arrivedAt: null,
    lines: [
      { id: 'a', variantId: 'v1', materialId: null, packagingId: null, description: '', quantity: 100, unitCost: 2, receivedQty: 0, damagedQty: 0, landedUnitCost: null },
      { id: 'b', variantId: 'v2', materialId: null, packagingId: null, description: '', quantity: 50, unitCost: 4, receivedQty: 20, damagedQty: 5, landedUnitCost: null },
    ],
    payments: [],
    ...over,
  });
  it('spreads freight and duty over the units by value', () => {
    // Goods 400 USD (200 + 200): each line carries half of the 150 extra.
    expect(poExtras(po({}))).toBe(150);
    expect(landedUnitCosts(po({}))).toEqual([3.75, 7.5]);
    expect(poLandedTotal(po({}))).toBe(750);
    // Import GST counts only when it can't be claimed back.
    expect(poExtras(po({ importGstClaimable: false }))).toBe(230);
  });
  it('splits deposit and balance', () => {
    expect(depositSplit(400, 30)).toEqual({ deposit: 120, balance: 280 });
  });
  it('knows when an order is late and what’s still on order', () => {
    expect(isPoLate(po({}), '2026-12-21')).toBe(true);
    expect(isPoLate(po({ arrivedAt: '2026-12-19T03:00:00Z' }), '2026-12-25')).toBe(false);
    expect(isPoLate(po({ status: 'draft' }), '2027-01-01')).toBe(false);
    expect(onOrderByVariant([po({})]).get('v2')).toBe(25);
    expect(onOrderByVariant([po({ status: 'completed' })]).size).toBe(0);
  });
  it('checks an order before saving', () => {
    expect(poProblem({ ...po({}), supplierId: null })).toMatch(/supplier/);
    expect(poProblem({ ...po({}), lines: [] })).toMatch(/at least one/);
    expect(poProblem({ ...po({}), fxRate: 0 })).toMatch(/exchange rate/);
    expect(poProblem(po({}))).toBeNull();
  });
});
