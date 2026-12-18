// NexGain E-commerce part 8: team permissions, packing checks, contractor
// currency maths. FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import { accuracy, applyRole, billAud, checkScan, DEFAULT_PERMISSIONS, packRate, pickByLocation, ROLE_PRESETS, togglePermission, type PackOrder } from '../data/team';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('staff permissions', () => {
  it('no preset role switches on Profit & money', () => {
    for (const p of Object.values(ROLE_PRESETS)) expect(p.view_money).toBe(false);
    expect(DEFAULT_PERMISSIONS.view_money).toBe(false);
  });
  it('a role keeps Profit & money as the owner set it', () => {
    const withMoney = { ...DEFAULT_PERMISSIONS, view_money: true };
    expect(applyRole(withMoney, 'customer_service')).toMatchObject({ role: 'customer_service', reply_customers: true, view_customers: true, pack_orders: false, view_money: true });
    expect(applyRole(DEFAULT_PERMISSIONS, 'warehouse')).toMatchObject({ receiving: true, view_stock: true, edit_products: true, suppliers: true, view_money: false });
  });
  it('receiving and changing stock need stock; packing needs orders', () => {
    const none = { ...DEFAULT_PERMISSIONS, view_stock: false, view_orders: false, pack_orders: false };
    expect(togglePermission(none, 'receiving')).toMatchObject({ receiving: true, view_stock: true, role: 'custom' });
    expect(togglePermission({ ...none, view_stock: true, receiving: true, edit_products: true }, 'view_stock')).toMatchObject({ view_stock: false, receiving: false, edit_products: false });
    expect(togglePermission(none, 'pack_orders')).toMatchObject({ pack_orders: true, view_orders: true });
  });
});

const order = (number: string, items: PackOrder['items']): PackOrder => ({
  id: number, number, status: 'unfulfilled', placedAt: '', shipBy: null, priority: false, shippingMethod: '', customerName: '', address: null, notes: '',
  giftNote: '', giftWrap: false, risky: false, packedBy: '', packedAt: null, packingPhoto: '', trackingNumber: '', carrier: '', channel: 'Shopify', items,
});
const candle = { id: 'i1', variantId: 'v1', name: 'Candle', variantName: 'Large', sku: 'CAN-L', quantity: 2, barcodes: ['9300000000011'], locations: [{ name: 'Shelf A', quantity: 10 }] };
const soap = { id: 'i2', variantId: 'v2', name: 'Soap', variantName: '', sku: 'SOAP', quantity: 1, barcodes: [], locations: [{ name: 'Shelf B', quantity: 4 }] };

describe('packing', () => {
  it('accepts the right items, warns about wrong ones and too many', () => {
    expect(checkScan([candle, soap], {}, '9300000000011')).toEqual({ ok: true, itemId: 'i1', done: false });
    expect(checkScan([candle, soap], { i1: 1 }, '9300000000011')).toEqual({ ok: true, itemId: 'i1', done: true });
    expect(checkScan([candle, soap], { i1: 2 }, '9300000000011')).toMatchObject({ ok: false, reason: expect.stringMatching(/Too many/) });
    expect(checkScan([candle, soap], {}, 'soap')).toMatchObject({ ok: true, itemId: 'i2' });
    expect(checkScan([candle, soap], {}, '123')).toMatchObject({ ok: false, reason: expect.stringMatching(/Wrong item/) });
  });
  it('builds the pick list by location across orders', () => {
    const lines = pickByLocation([order('#1', [candle, soap]), order('#2', [{ ...candle, id: 'x' }])]);
    expect(lines).toEqual([
      { location: 'Shelf A', name: 'Candle – Large', sku: 'CAN-L', quantity: 4, orders: ['#1', '#2'] },
      { location: 'Shelf B', name: 'Soap', sku: 'SOAP', quantity: 1, orders: ['#1'] },
    ]);
  });
  it('performance: packed per hour and scan accuracy', () => {
    const p = { employeeId: 'e', name: 'A', ordersPacked: 40, avgMinutesToPack: 4, wrongScans: 2, replies: 0, tasksDone: 0, hours: 8 };
    expect(packRate(p)).toBe(5);
    expect(accuracy(p)).toBe(95);
    expect(accuracy({ ...p, ordersPacked: 0 })).toBeNull();
  });
});

describe('contractor invoices', () => {
  it('converts per-hour invoices to AUD', () => {
    expect(billAud({ quantity: 12.5, rate: 20, fxRate: 1.52 })).toBe(380);
  });
});
