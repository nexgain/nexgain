// NexGain Bookings pay arrangements: who's in payroll, own hours, earnings and
// the sign-up worker types. FAKE people and bookings only.
import { describe, expect, it, jest } from '@jest/globals';

import { workerTypesFor } from '@/components/employee-signup/types';
import { bookableWindows } from '@/systems/bookings/data/free-times';
import type { Booking, StaffDay } from '@/systems/bookings/data/bookings';
import { earningsFor, monthOf, weekOf } from '@/systems/bookings/data/commission';
import type { BusinessProfile } from '@/data/business';
import { getsSuper } from '@/data/employees';
import { isStpEmployee } from '@/modules/stp/store';
import {
  abnUnconfirmed,
  getsEarningsPage,
  isEmployeeOnCommission,
  isOffPayrollWorker,
  setsOwnHours,
  type PayArrangement,
} from '@/systems/bookings/data/pay-arrangements';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const arrangement = (employeeId: string, changes: Partial<PayArrangement> = {}): PayArrangement => ({
  employeeId,
  commissionPercent: 70,
  commissionKind: null,
  commissionBasis: null,
  rentAmount: null,
  rentPeriod: null,
  rentStartDate: null,
  availabilityMode: 'rostered',
  stripeConnected: false,
  stripeChargesEnabled: false,
  ...changes,
});

describe('who is paid how (the ABN answer)', () => {
  const list = [arrangement('e1', { availabilityMode: 'own_hours' })];
  const renterAbn = { id: 'r1', employmentType: 'Chair renter', hasAbn: true };
  const commissionAbn = { id: 'c1', employmentType: 'Commission', hasAbn: true };
  const commissionEmployee = { id: 'e1', employmentType: 'Commission', hasAbn: false };
  const commissionUnknown = { id: 'u1', employmentType: 'Commission', hasAbn: null };
  it('on an ABN: out of the Employees page, payroll, super and STP', () => {
    for (const w of [renterAbn, commissionAbn]) {
      expect(isOffPayrollWorker(w)).toBe(true);
      expect(getsSuper(w, { country: 'AU' } as BusinessProfile)).toBe(false);
      expect(isStpEmployee(w)).toBe(false);
      expect(getsEarningsPage(w)).toBe(true);
    }
  });
  it('commission NOT on an ABN: an employee (payroll, super, STP)', () => {
    expect(isOffPayrollWorker(commissionEmployee)).toBe(false);
    expect(isEmployeeOnCommission(commissionEmployee)).toBe(true);
    expect(getsSuper(commissionEmployee, { country: 'AU' } as BusinessProfile)).toBe(true);
    expect(isStpEmployee(commissionEmployee)).toBe(true);
  });
  it('not answered yet: left out of payroll and flagged', () => {
    expect(isOffPayrollWorker(commissionUnknown)).toBe(true);
    expect(abnUnconfirmed(commissionUnknown)).toBe(true);
    expect(abnUnconfirmed(commissionEmployee)).toBe(false);
  });
  it('everyone else is unchanged', () => {
    for (const t of ['Full-time', 'Part-time', 'Casual', 'Salary']) expect(isOffPayrollWorker({ id: 'x', employmentType: t })).toBe(false);
    expect(abnUnconfirmed({ id: 'x', employmentType: 'Full-time', hasAbn: null })).toBe(false);
  });
  it('chair renters always set their own hours; commission workers only when switched', () => {
    expect(setsOwnHours(renterAbn, list)).toBe(true);
    expect(setsOwnHours(commissionEmployee, list)).toBe(true);
    expect(setsOwnHours(commissionAbn, list)).toBe(false);
  });
});

describe('sign-up worker types', () => {
  it('only booking businesses offer Commission and Chair renter', () => {
    const base = { id: 'b', name: 'B', logo: null, industry: null, industryCategory: null, country: 'AU' };
    expect(workerTypesFor({ ...base, systemType: 'bookings' })).toContain('Chair renter');
    expect(workerTypesFor({ ...base, systemType: 'service' })).not.toContain('Commission');
    expect(workerTypesFor(null)).not.toContain('Commission');
  });
});

describe('own hours', () => {
  const hours: StaffDay[] = Array.from({ length: 7 }, (_, i) => ({ working: i < 5, start: '09:00', end: '17:30' }));
  it('uses their own hours instead of the roster', () => {
    const settings = { openingHours: [] };
    // 2030-03-11 is a Monday; 2030-03-16 a Saturday.
    expect(bookableWindows({ employeeId: 'r1', isOwner: false, ownHours: hours }, '2030-03-11', settings, [])).toEqual([{ start: 540, end: 1050 }]);
    expect(bookableWindows({ employeeId: 'r1', isOwner: false, ownHours: hours }, '2030-03-16', settings, [])).toEqual([]);
    expect(bookableWindows({ employeeId: 'r1', isOwner: false, ownHours: null }, '2030-03-11', settings, [])).toEqual([]);
  });
});

describe('earnings', () => {
  const b = (id: string, startsAt: string, changes: Partial<Booking> = {}) =>
    ({ id, staffId: 's1', status: 'completed', startsAt, price: 100, workerShare: 70, shopShare: 30, tip: 0, commissionPayoutId: null, ...changes }) as Booking;
  it('adds up the worker share and tips for the period (tips are all theirs)', () => {
    const list = [
      b('a', '2030-03-11T00:00:00Z', { tip: 10 }),
      b('b', '2030-03-12T00:00:00Z'),
      b('c', '2030-03-12T01:00:00Z', { status: 'cancelled' }),
      b('d', '2030-03-20T00:00:00Z'),
      b('e', '2030-03-12T02:00:00Z', { commissionPayoutId: 'p1' }),
    ];
    const week = weekOf('2030-03-13');
    expect(week).toEqual({ start: '2030-03-11', end: '2030-03-17' });
    const all = earningsFor(list, 's1', week, 'Australia/Brisbane');
    expect([all.share, all.tips, all.total, all.shopShare]).toEqual([210, 10, 220, 90]);
    expect(earningsFor(list, 's1', week, 'Australia/Brisbane', { unpaidOnly: true }).total).toBe(150);
    expect(monthOf('2030-02-10')).toEqual({ start: '2030-02-01', end: '2030-02-28' });
  });
});
