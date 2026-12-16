// NexGain E-commerce part 3: orders. FAKE orders only.
import { describe, expect, it, jest } from '@jest/globals';

import { pickList, type SlipOrder } from '../data/documents';
import { isLate, needsCheck, orderStatusLabel } from '../data/ecommerce';
import { orderProfit } from '../data/order-profit';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('order status shown', () => {
  const now = new Date('2026-12-16T10:00:00Z').getTime();
  const o = (status: string, paymentStatus: string, hoursAgo = 2) => ({ status, paymentStatus, placedAt: new Date(now - hoursAgo * 3600_000).toISOString() }) as never;
  it('combines payment and fulfilment', () => {
    expect(orderStatusLabel(o('unfulfilled', 'paid'), now)).toBe('New');
    expect(orderStatusLabel(o('unfulfilled', 'paid', 30), now)).toBe('Paid');
    expect(orderStatusLabel(o('unfulfilled', 'pending'), now)).toBe('Unpaid');
    expect(orderStatusLabel(o('packed', 'paid'), now)).toBe('Packed');
    expect(orderStatusLabel(o('shipped', 'partially_refunded'), now)).toBe('Partly refunded');
    expect(orderStatusLabel(o('delivered', 'refunded'), now)).toBe('Refunded');
    expect(orderStatusLabel(o('returned', 'paid'), now)).toBe('Returned');
    expect(orderStatusLabel(o('cancelled', 'refunded'), now)).toBe('Cancelled');
  });
  it('flags late and risky orders', () => {
    expect(isLate({ status: 'packed', shipBy: '2026-12-10' }, '2026-12-16')).toBe(true);
    expect(isLate({ status: 'returned', shipBy: '2026-12-10' }, '2026-12-16')).toBe(false);
    expect(needsCheck({ riskLevel: 'high', riskCleared: false })).toBe(true);
    expect(needsCheck({ riskLevel: 'high', riskCleared: true })).toBe(false);
    expect(needsCheck({ riskLevel: 'low', riskCleared: false })).toBe(false);
  });
});

describe('profit on an order', () => {
  it('takes off GST, refunds, costs, shipping, packaging and fees', () => {
    const p = orderProfit({ total: 110, taxTotal: 10, refundedTotal: 0, costTotal: 30, shippingCost: 9.5, packagingCost: 1.2, feesTotal: 2.2, platformFees: 0.8 }, true);
    expect(p).toMatchObject({ sale: 100, goods: 30, shipping: 9.5, packaging: 1.2, fees: 3, profit: 56.3, margin: 56.3, missingCosts: false });
  });
  it('counts refunds ex GST and spots missing costs', () => {
    const p = orderProfit({ total: 110, taxTotal: 10, refundedTotal: 55, costTotal: 0, shippingCost: 0, packagingCost: 0, feesTotal: 0, platformFees: 0, items: [{ unitCost: null, quantity: 2, refunded: 1 }] }, true);
    expect(p.refunds).toBe(50);
    expect(p.profit).toBe(50);
    expect(p.missingCosts).toBe(true);
    expect(orderProfit({ total: 50, taxTotal: 0, refundedTotal: 0, costTotal: 20, shippingCost: 0, packagingCost: 0, feesTotal: 0, platformFees: 0 }, false).profit).toBe(30);
  });
});

describe('pick list', () => {
  const order = (n: string, items: [string, string, number][]): SlipOrder => ({
    id: n, orderNumber: n, placedAt: '2026-12-16', customerName: '', address: null, shippingMethod: '', giftNote: '', giftWrap: false, hidePrices: false, priority: false,
    notes: '', subtotal: 0, shipping: 0, discount: 0, total: 0,
    items: items.map(([variantId, variantName, quantity]) => ({ name: 'Tee', variantName, sku: '', quantity, unitPrice: 0, total: 0, properties: [], variantId })),
  });
  it('adds up each product across orders, grouped by location', () => {
    const lines = pickList([order('#1', [['m', 'M', 1], ['l', 'L', 2]]), order('#2', [['m', 'M', 3]])], (v) => (v === 'l' ? 'Garage' : 'Shelf A'));
    expect(lines).toEqual([
      { name: 'Tee', variantName: 'L', sku: '', location: 'Garage', quantity: 2, orders: ['#1'] },
      { name: 'Tee', variantName: 'M', sku: '', location: 'Shelf A', quantity: 4, orders: ['#1', '#2'] },
    ]);
  });
});
