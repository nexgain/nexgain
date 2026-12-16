// NexGain E-commerce part 4: shipping sums. FAKE data only.
import { describe, expect, it, jest } from '@jest/globals';

import { compareRates, orderPageUrl, shippingProfit, slugify, zoneFor, type ShippingRate } from '../data/shipping';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-mail-composer', () => ({}));

const rate = (over: Partial<ShippingRate>): ShippingRate => ({ id: Math.random().toString(), carrier: 'AusPost', service: 'Parcel', zone: 'metro', maxWeightG: 500, maxLengthCm: null, price: 10, daysMin: 2, daysMax: 5, express: false, active: true, ...over });

describe('zones from postcodes', () => {
  it('knows metro, regional, remote and overseas', () => {
    expect(zoneFor('AU', '4000')).toBe('metro');
    expect(zoneFor('Australia', '2000')).toBe('metro');
    expect(zoneFor('AU', '4870')).toBe('remote');
    expect(zoneFor('AU', '0870')).toBe('remote');
    expect(zoneFor('AU', '2650')).toBe('regional');
    expect(zoneFor('NZ', '1010')).toBe('international');
  });
});

describe('courier comparison', () => {
  const rates = [
    rate({ id: 'a500', carrier: 'AusPost', maxWeightG: 500, price: 10.95, daysMax: 5 }),
    rate({ id: 'a1k', carrier: 'AusPost', maxWeightG: 1000, price: 14.5, daysMax: 5 }),
    rate({ id: 's500', carrier: 'Sendle', maxWeightG: 500, price: 8.9, daysMax: 6 }),
    rate({ id: 'x500', carrier: 'AusPost', service: 'Express', maxWeightG: 500, price: 15.6, daysMax: 2, express: true }),
    rate({ id: 'reg', zone: 'regional', price: 5 }),
    rate({ id: 'off', price: 1, active: false }),
  ];
  it('uses the smallest band that fits, cheapest first, and marks the fastest', () => {
    const r = compareRates(rates, { weightG: 400, lengthCm: null, zone: 'metro' });
    expect(r.list.map((x) => x.id)).toEqual(['s500', 'a500', 'x500']);
    expect(r.cheapest).toBe('s500');
    expect(r.fastest).toBe('x500');
  });
  it('moves up a weight band', () => {
    expect(compareRates(rates, { weightG: 800, lengthCm: null, zone: 'metro' }).list.map((x) => x.id)).toEqual(['a1k']);
  });
});

describe('shipping profit', () => {
  it('compares what customers paid with shipping and packaging', () => {
    const p = shippingProfit([
      { shipping_total: '10', shipping_cost: '8.5', packaging_cost: '1' },
      { shipping_total: '0', shipping_cost: '9', packaging_cost: '1' },
    ]);
    expect(p).toMatchObject({ charged: 10, cost: 17.5, packaging: 2, orders: 2, profit: -9.5, perOrder: -4.75 });
  });
});

describe('the tracking page link', () => {
  it('makes a link name and the page address', () => {
    expect(slugify('Luna & Co. Candles')).toBe('luna-co-candles');
    expect(orderPageUrl('luna', '#1001', 'jo@example.com')).toBe('https://nexgain.github.io/nexgain/order/?s=luna&o=%231001&e=jo%40example.com');
    expect(orderPageUrl(null)).toBeNull();
  });
});
