// NexGain E-commerce part 7: money, analytics, planning, wholesale and
// subscription maths. FAKE numbers only.
import { describe, expect, it, jest } from '@jest/globals';

import { depositMatches, loanLeft, loanPerMonth, blankLoan } from '../data/money';
import { saleEvents } from '../data/planning';
import {
  breakEven,
  bucketOf,
  budgetVsActual,
  byChannel,
  byProduct,
  cashForecast,
  countryCode,
  customerMetrics,
  goalProgress,
  orderProfit,
  previousRange,
  profitOverTime,
  profitTotals,
  rankProducts,
  repeatDates,
  sellThrough,
  type RData,
  type ROrder,
} from '../data/reports';
import { churn, mrr, nextDate, wholesalePrice, wholesaleProblem, blankSubscription } from '../data/wholesale';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const order = (o: Partial<ROrder>): ROrder => ({
  id: 'o',
  number: '#1',
  placedAt: '2027-03-10T03:00:00.000Z',
  channelId: null,
  channel: 'Shopify',
  status: 'shipped',
  paymentStatus: 'paid',
  customerId: null,
  customerName: '',
  total: 110,
  tax: 10,
  refunded: 0,
  shippingCost: 8,
  packaging: 2,
  fees: 3,
  cost: 40,
  country: 'AU',
  region: 'QLD',
  wholesale: false,
  items: [{ productId: 'p1', variantId: 'v1', name: 'Candle', quantity: 2, total: 110 }],
  ...o,
});
const MARCH = { from: '2027-03-01', to: '2027-03-31' };

describe('real profit', () => {
  it('takes GST, product costs, shipping, packaging and fees off each order', () => {
    expect(orderProfit(order({}), true)).toBe(47); // 110 - 10 - 40 - 8 - 2 - 3
    expect(orderProfit(order({}), false)).toBe(57);
    // A half refund takes half the GST with it.
    expect(orderProfit(order({ refunded: 55 }), true)).toBe(-3); // 55 - 5 - 53
  });

  it('then takes off write-offs, ad spend and other expenses (but not the ad expense lines twice)', () => {
    const d: RData = {
      usesGst: true,
      orders: [order({}), order({ id: 'c', status: 'cancelled' }), order({ id: 'x', placedAt: '2027-04-02T03:00:00.000Z' })],
      ads: [{ day: '2027-03-05', spend: 12 }],
      expenses: [
        { date: '2027-03-06', amount: 20, category: 'Rent', source: '' },
        { date: '2027-03-31', amount: 12, category: 'Advertising', source: 'ads' },
      ],
      writeOffs: [{ date: '2027-03-07', total: 5 }],
    };
    const t = profitTotals(d, MARCH);
    expect(t).toMatchObject({ orders: 1, sales: 110, gst: 10, grossProfit: 47, ads: 12, expenses: 20, writeOffs: 5, profit: 10 });
    expect(t.margin).toBe(10);
    const weeks = profitOverTime(d, MARCH, 'month');
    expect(weeks).toEqual([{ key: '2027-03-01', sales: 110, grossProfit: 47, costs: 37, profit: 10 }]);
  });

  it('groups by week starting Monday and compares with the period before', () => {
    expect(bucketOf('2027-03-10', 'week')).toBe('2027-03-08');
    expect(bucketOf('2027-03-10', 'month')).toBe('2027-03-01');
    expect(previousRange(MARCH)).toEqual({ from: '2027-01-29', to: '2027-02-28' });
  });
});

describe('analytics', () => {
  const d: RData = {
    usesGst: false,
    orders: [
      order({ id: '1', customerId: 'a', channel: 'Shopify' }),
      order({ id: '2', customerId: 'a', channel: 'Etsy', placedAt: '2027-03-12T03:00:00.000Z', status: 'returned', refunded: 110 }),
      order({ id: '3', customerId: 'b', channel: 'Shopify', items: [{ productId: 'p2', variantId: 'v2', name: 'Soap', quantity: 1, total: 110 }] }),
    ],
    ads: [],
    expenses: [],
    writeOffs: [],
  };
  it('splits sales and profit by channel and product', () => {
    expect(byChannel(d, MARCH)[0]).toMatchObject({ key: 'Shopify', orders: 2, sales: 220 });
    const products = byProduct(d, MARCH);
    expect(products.find((p) => p.productId === 'p1')).toMatchObject({ units: 4, revenue: 110 });
    const ranked = rankProducts(products, 'units', 1);
    expect(ranked.best[0].productId).toBe('p1');
    expect(ranked.worst[0].productId).toBe('p2');
  });
  it('works out average order, repeat rate, lifetime value and returns rate', () => {
    expect(customerMetrics(d, MARCH)).toMatchObject({ orders: 3, averageOrder: 73.33, customers: 2, repeatRate: 50, lifetimeValue: 110, returnsRate: 33.3 });
    expect(sellThrough(30, 10)).toBe(75);
    expect(sellThrough(0, 0)).toBeNull();
  });
  it('goal progress knows how far through the period you are', () => {
    expect(goalProgress('sales', 500, 3100, MARCH, '2027-03-05')).toMatchObject({ pct: 16, onTrack: true });
    expect(goalProgress('sales', 500, 3100, MARCH, '2027-03-20')).toMatchObject({ onTrack: false });
  });
  it('reads the country from a shipping address', () => {
    expect(countryCode({ country_code: 'gb' })).toBe('GB');
    expect(countryCode({ country: 'Australia' })).toBe('AU');
    expect(countryCode(null)).toBe('');
  });
});

describe('cash flow, budget and break-even', () => {
  it('repeats bills and runs the balance week by week', () => {
    expect(repeatDates('2027-03-05', 'monthly', '2027-05-10', '2027-03-01')).toEqual(['2027-03-05', '2027-04-05', '2027-05-05']);
    const w = cashForecast({ start: 1000, today: '2027-03-01', weeks: 3, weeklyIn: 500, weeklyOut: 300, bills: [{ date: '2027-03-09', label: 'Deposit', amount: 1500 }] });
    expect(w.map((x) => x.balance)).toEqual([1200, -100, 100]);
  });
  it('budget vs actual includes Meta ad spend under Advertising', () => {
    const rows = budgetVsActual('2027-03-01', [{ category: 'Advertising', amount: 100 }], {
      usesGst: false,
      orders: [],
      ads: [{ day: '2027-03-03', spend: 130 }],
      expenses: [{ date: '2027-03-04', amount: 40, category: 'Rent', source: '' }],
      writeOffs: [],
    });
    expect(rows[0]).toMatchObject({ category: 'Advertising', spent: 130, over: true, left: -30 });
    expect(rows[1]).toMatchObject({ category: 'Rent', spent: 40, budget: 0 });
  });
  it('break-even = fixed costs ÷ what each dollar of sales leaves', () => {
    expect(breakEven(2000, 0.4, 50)).toEqual({ sales: 5000, orders: 100 });
    expect(breakEven(2000, 0, 50)).toBeNull();
  });
  it('matches payouts to bank deposits of the same amount a few days later', () => {
    const deposits = [
      { id: 'a', date: '2027-03-03', amount: 512.4, description: 'SHOPIFY' },
      { id: 'b', date: '2027-03-20', amount: 512.4, description: 'SHOPIFY' },
      { id: 'c', date: '2027-03-03', amount: 99, description: 'OTHER' },
    ];
    expect(depositMatches({ net: 512.4, paidOn: '2027-03-01' }, deposits, new Set()).map((d) => d.id)).toEqual(['a']);
    expect(depositMatches({ net: 512.4, paidOn: '2027-03-01' }, deposits, new Set(['a']))).toEqual([]);
  });
  it('loans: what is left and the monthly repayment', () => {
    const l = { ...blankLoan(), id: 'l', amountBorrowed: 10000, totalToRepay: 11000, repayment: 250, frequency: 'weekly' as const };
    expect(loanLeft(l, [{ id: 'p', loanId: 'l', paidOn: '2027-03-01', amount: 1000, notes: '' }])).toBe(10000);
    expect(Math.round(loanPerMonth(l))).toBe(1083);
  });
});

describe('wholesale and subscriptions', () => {
  const list = { id: 'pl', name: 'Wholesale', percentOff: 50, minOrderValue: 200, notes: '' };
  it('prices from the price list, else retail less the % off', () => {
    expect(wholesalePrice(40, 'v1', list, [{ priceListId: 'pl', variantId: 'v1', price: 18, moq: 6 }])).toEqual({ price: 18, moq: 6 });
    expect(wholesalePrice(40, 'v2', list, [])).toEqual({ price: 20, moq: 1 });
  });
  it('checks minimum quantities, minimum order value and credit limit', () => {
    const line = { variantId: 'v1', name: 'Candle', quantity: 4, unitPrice: 18, moq: 6 };
    expect(wholesaleProblem([line], list, 0, null)).toMatch(/minimum order is 6/);
    expect(wholesaleProblem([{ ...line, quantity: 6 }], list, 0, null)).toMatch(/minimum wholesale order/);
    expect(wholesaleProblem([{ ...line, quantity: 12 }], list, 900, 1000)).toMatch(/credit limit/);
    expect(wholesaleProblem([{ ...line, quantity: 12 }], list, 0, 1000)).toBeNull();
  });
  it('MRR, next renewal and churn', () => {
    const base = blankSubscription('2027-01-01');
    const subs = [
      { ...base, id: '1', price: 30, every: 'month' as const },
      { ...base, id: '2', price: 120, every: 'year' as const },
      { ...base, id: '3', price: 10, every: 'week' as const, status: 'paused' as const },
      { ...base, id: '4', price: 30, status: 'cancelled' as const, cancelledOn: '2027-03-05' },
    ];
    expect(mrr(subs)).toBe(40);
    expect(nextDate('2027-01-31', 'month')).toBe('2027-03-03');
    expect(nextDate('2027-03-01', 'fortnight')).toBe('2027-03-15');
    expect(churn(subs, '2027-03-20')).toBe(25);
  });
  it('sale dates land on the right days', () => {
    const e = Object.fromEntries(saleEvents(2027).map((x) => [x.id, x.date]));
    expect(e.black_friday).toBe('2027-11-26');
    expect(e.cyber_monday).toBe('2027-11-29');
    expect(e.mothers_day).toBe('2027-05-09');
    expect(e.fathers_day).toBe('2027-09-05');
    expect(e.boxing_day).toBe('2027-12-26');
  });
});
