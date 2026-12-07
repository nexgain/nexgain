// NexGain Bookings commission: the split, who owes who, and payroll for
// commission workers who aren't on an ABN. FAKE people and bookings only.
import { describe, expect, it, jest } from '@jest/globals';

import { businessStore, type BusinessProfile } from '@/data/business';
import type { Employee } from '@/data/employees';
import { calculatePayLine } from '@/data/payroll';
import { bookingsStore, bookingStaffStore, type Booking, type BookingStaff } from '@/systems/bookings/data/bookings';
import { commissionWeek, commissionWeekOf, splitText, workerPercentFor } from '@/systems/bookings/data/commission';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const TZ = 'Australia/Brisbane';
const WEEK = { start: '2030-03-11', end: '2030-03-17' };

/** A completed booking, split 70/30 when it was completed (as the database saves it). */
const done = (id: string, day: string, price: number, changes: Partial<Booking> = {}) =>
  ({
    id, staffId: 'jake', status: 'completed', startsAt: `${day}T00:00:00Z`, price,
    workerShare: Math.round(price * 70) / 100, shopShare: Math.round(price * 30) / 100, commissionPercent: 70,
    tip: 0, depositAmount: 0, depositRefunded: 0, paymentStatus: 'none', customerName: 'Fake', serviceName: 'Cut',
    ...changes,
  }) as Booking;

const week = [
  done('a', '2030-03-11', 400),
  done('b', '2030-03-12', 350),
  done('c', '2030-03-14', 250),
  // Cancelled and no-show bookings don't count.
  done('x', '2030-03-13', 500, { status: 'cancelled', workerShare: null, shopShare: null }),
  done('y', '2030-03-13', 500, { status: 'no_show', workerShare: null, shopShare: null }),
];

describe('70/30 worker with $1,000 of bookings', () => {
  it('$700 to the worker, $300 to the shop', () => {
    const w = commissionWeek(week, 'jake', WEEK, TZ, 'shop');
    expect([w.sales, w.share, w.shopShare, w.bookings.length]).toEqual([1000, 700, 300, 3]);
  });
  it('the shop collects: the shop owes the worker $700', () => {
    expect(commissionWeek(week, 'jake', WEEK, TZ, 'shop').owes).toEqual({ from: 'shop', amount: 700 });
  });
  it('the worker collects: the worker owes the shop $300', () => {
    expect(commissionWeek(week, 'jake', WEEK, TZ, 'worker').owes).toEqual({ from: 'worker', amount: 300 });
  });
  it('the worker collects, but the shop already took a $50 deposit: the worker owes $250', () => {
    const withDeposit = [...week.slice(0, 2), done('c', '2030-03-14', 250, { depositAmount: 50, paymentStatus: 'paid' })];
    expect(commissionWeek(withDeposit, 'jake', WEEK, TZ, 'worker').owes).toEqual({ from: 'worker', amount: 250 });
  });
  it('tips are all the worker’s (added to what the shop owes them)', () => {
    const tipped = [...week.slice(0, 2), done('c', '2030-03-14', 250, { tip: 20 })];
    expect(commissionWeek(tipped, 'jake', WEEK, TZ, 'shop').owes).toEqual({ from: 'shop', amount: 720 });
  });
});

describe('the split', () => {
  it('a worker’s own split, otherwise the default', () => {
    expect(workerPercentFor(60, 70)).toBe(60);
    expect(workerPercentFor(null, 70)).toBe(70);
    expect(workerPercentFor(null, null)).toBeNull();
    expect(splitText(70)).toBe('70% to you, 30% to the shop');
  });
  it('weeks start on payroll’s start day', () => {
    expect(commissionWeekOf('2030-03-13', 1)).toEqual({ start: '2030-03-11', end: '2030-03-17' });
    expect(commissionWeekOf('2030-03-13', 3)).toEqual({ start: '2030-03-13', end: '2030-03-19' });
  });
});

describe('payroll', () => {
  it('a commission worker NOT on an ABN is paid their share as wages', () => {
    businessStore.set({ id: 'b1', country: 'AU', systemType: 'bookings' } as BusinessProfile);
    bookingStaffStore.set([{ id: 'jake', employeeId: 'e1' } as BookingStaff]);
    bookingsStore.set(week);
    const jake = { id: 'e1', employmentType: 'Commission', hasAbn: false, payRate: null, payType: 'hourly', overtimeRate: null, status: 'active', taxFreeThreshold: true } as unknown as Employee;
    const line = calculatePayLine(jake, { total: 30, ordinary: 30, overtime: 0 }, 'Pending', 1, { start: new Date(2030, 2, 11), end: new Date(2030, 2, 18) });
    expect(line.gross).toBe(700);
    expect(line.extraLines?.[0]).toMatchObject({ kind: 'commission', amount: 700 });
    // Super is worked out on the commission.
    expect(line.qualifyingEarnings).toBe(700);
  });
});
