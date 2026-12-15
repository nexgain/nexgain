import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

/* eslint-disable import/first */
import { isIncomeCategory, isMovedMoney, PAYOUTS_CATEGORY, payoutSourceOf, withPayouts, type BankTransaction } from '@/data/bank';
import { channelMatches, SALES_OPTIONS, salesByDayTotals, salesOptionsFor, salesIncome, salesSystemOf, statusLine, timeAgo, type DayTotal } from '@/data/sales-connections';

const txn = (id: string, amount: number, merchant: string, category = 'Income') =>
  ({ id, amount, merchant, description: merchant, category, date: '2026-12-02' }) as unknown as BankTransaction;

describe('payouts from connected services', () => {
  it('recognises Square, Shopify and Stripe payouts (money in only)', () => {
    expect(payoutSourceOf(txn('a', 1180, 'SQUARE AUSTRALIA PTY LTD SQ SETTLEMENT'))).toBe('square');
    expect(payoutSourceOf(txn('b', 50, 'SQ *SETTLEMENT'))).toBe('square');
    expect(payoutSourceOf(txn('c', 300, 'SHOPIFY PAYMENTS'))).toBe('shopify');
    expect(payoutSourceOf(txn('d', 90, 'STRIPE PAYOUT'))).toBe('stripe');
    expect(payoutSourceOf(txn('g', 640, 'TYRO PAYMENTS LTD SETTLEMENT'))).toBe('tyro');
    expect(payoutSourceOf(txn('h', 640, 'TYROLEAN CAFE'))).toBeNull();
    expect(payoutSourceOf(txn('e', -20, 'SQUARE FEES'))).toBeNull();
    expect(payoutSourceOf(txn('f', 500, 'J SMITH TRANSFER'))).toBeNull();
  });

  it('marks payouts only for connected services, so sales are not counted twice', () => {
    const list = [txn('a', 1180, 'SQUARE AUSTRALIA'), txn('b', 300, 'SHOPIFY PAYMENTS'), txn('c', 500, 'CASH DEPOSIT')];
    const out = withPayouts(list, new Set(['square']));
    expect(out.map((t) => t.category)).toEqual([PAYOUTS_CATEGORY, 'Income', 'Income']);
    expect(withPayouts(list, new Set())).toBe(list);
    expect(isMovedMoney(PAYOUTS_CATEGORY)).toBe(true);
    expect(isMovedMoney('Transfers')).toBe(true);
    expect(isIncomeCategory(PAYOUTS_CATEGORY)).toBe(false);
  });
});

describe('till and online sales as income', () => {
  const totals: DayTotal[] = [
    { day: '2026-12-01', source: 'square', channel: 'in_person', sales: 40, total: 1000, refunded: 20, fees: 15, gst: 90, tips: 5 },
    { day: '2026-12-01', source: 'square', channel: 'qr_table', sales: 5, total: 100, refunded: 0, fees: 2, gst: 9, tips: 0 },
    { day: '2026-12-01', source: 'square', channel: 'online', sales: 3, total: 60, refunded: 0, fees: 1, gst: 5, tips: 0 },
  ];

  it('makes one line per day for in person and one for online (net of refunds)', () => {
    const lines = salesIncome(totals);
    expect(lines).toHaveLength(2);
    const inPerson = lines.find((l) => l.title.endsWith('in person'))!;
    const online = lines.find((l) => l.title.endsWith('online'))!;
    expect(inPerson.amount).toBe(980);
    expect(inPerson.subtitle).toBe('40 sales · fees $15.00');
    expect(online.amount).toBe(160);
    expect(online.subtitle).toBe('8 sales · fees $3.00');
    expect(online.source).toBe('sales');
  });

  it('adds up each day for matching payouts', () => {
    expect(salesByDayTotals(totals).get('2026-12-01')).toBe(1140);
  });

  it('filters in person / online', () => {
    expect(channelMatches('all', 'online')).toBe(true);
    expect(channelMatches('in_person', 'in_person')).toBe(true);
    expect(channelMatches('in_person', 'qr_table')).toBe(false);
    expect(channelMatches('online', 'pickup_delivery')).toBe(true);
    expect(channelMatches('online', 'in_person')).toBe(false);
  });
});

describe('connection status', () => {
  const now = Date.parse('2026-12-02T10:00:00Z');
  it('says how long ago', () => {
    expect(timeAgo('2026-12-02T09:58:00Z', now)).toBe('2 mins ago');
    expect(timeAgo('2026-12-02T07:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgo('2026-12-01T09:00:00Z', now)).toBe('yesterday');
  });
  it('shows the last sale synced, or what needs doing', () => {
    expect(statusLine(undefined, true)).toBe('Bringing in your sales…');
    expect(statusLine({ source: 'square', lastSyncedAt: null, lastSaleAt: null, backfillDoneAt: null, lastError: '' }, false)).toBe('Connected ✓');
    expect(statusLine({ source: 'square', lastSyncedAt: null, lastSaleAt: null, backfillDoneAt: null, lastError: 'Square 403 reconnect' }, false)).toBe('Needs connecting again');
  });
});

describe('every system can connect Square and Stripe', () => {
  it('offers both to all five systems', () => {
    for (const system of ['service', 'bookings', 'retail', 'hospitality', 'leisure']) {
      expect(salesSystemOf(system)).toBe(system);
      // (Tyro too, shown to Australian businesses only: see "Tyro" below. Lightspeed: retail and leisure only, below.)
      expect(SALES_OPTIONS[salesSystemOf(system)!].map((o) => o.source).filter((s) => s !== 'lightspeed')).toEqual(['square', 'stripe', 'tyro']);
    }
    expect(salesSystemOf('something else')).toBeNull();
  });
  it('offers Lightspeed Retail to shops and entertainment & leisure venues only', () => {
    const offers = (system: string) => SALES_OPTIONS[salesSystemOf(system)!].some((o) => o.source === 'lightspeed');
    expect(['retail', 'leisure'].map(offers)).toEqual([true, true]);
    expect(['service', 'bookings', 'hospitality'].map(offers)).toEqual([false, false, false]);
    // Real estate: only Tyro (see "Tyro" below), never Lightspeed.
    expect(SALES_OPTIONS.realestate.some((o) => o.source === 'lightspeed')).toBe(false);
  });
  it('makes Stripe income lines too', () => {
    const lines = salesIncome([{ day: '2026-12-01', source: 'stripe', channel: 'online', sales: 2, total: 90, refunded: 15, fees: 1.84, gst: 0, tips: 0 }]);
    expect(lines[0]).toMatchObject({ title: 'Stripe sales — online', amount: 75, subtitle: '2 sales · fees $1.84' });
  });
});

describe('Tyro', () => {
  it('is offered to Australian businesses only, in every system (only Tyro in real estate)', () => {
    expect(salesOptionsFor('retail', 'AU').map((o) => o.source)).toEqual(['lightspeed', 'square', 'stripe', 'tyro']);
    expect(salesOptionsFor('retail', null).map((o) => o.source)).toContain('tyro');
    expect(salesOptionsFor('retail', 'GB').map((o) => o.source)).toEqual(['lightspeed', 'square', 'stripe']);
    expect(salesOptionsFor('realestate', 'AU').map((o) => o.source)).toEqual(['tyro']);
    expect(salesOptionsFor('realestate', 'NZ')).toEqual([]);
    expect(salesSystemOf('realestate')).toBe('realestate');
  });
});
