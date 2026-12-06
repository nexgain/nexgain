// The AI Assistant's booking lookups (supabase/functions/_shared/ai/booking.ts):
// the numbers the AI is given for a booking business. FAKE data only.
import { describe, expect, it } from '@jest/globals';

import { localDay, runBookingTool, shiftedNow, type BookingData } from '../../../../../supabase/functions/_shared/ai/booking';
import type { BusinessSnapshot } from '../../../../../supabase/functions/_shared/ai/types';

const TZ = 'Australia/Sydney';
// Wed 11 Mar 2026, 10 am in Sydney (AEDT, UTC+11).
const NOW = new Date('2026-03-10T23:00:00Z');

const at = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+11:00`).toISOString();
type B = BookingData['bookings'][number];
const booking = (id: string, day: string, hour: number, changes: Partial<B> = {}): B => ({
  id, staffId: 'sam', service: 'Haircut', price: 50, startsAt: at(day, hour), endsAt: at(day, hour + 1), status: 'completed',
  source: 'online', cancelledBy: null, customer: `Client ${id}`, customerKey: `c-${id}`, deposit: 0, depositStatus: 'none',
  depositRefunded: 0, depositPaidAt: null, cancellationFee: 0, feeStatus: 'none', commissionPercent: null, workerShare: null, shopShare: null, tip: 0,
  ...changes,
});

const data: BookingData = {
  timeZone: TZ,
  currency: 'AUD',
  defaultCommissionPercent: 70,
  paymentCollector: 'shop',
  staff: [
    { id: 'sam', name: 'Sam', employeeId: 'e-sam', isOwner: false, active: true },
    { id: 'jo', name: 'Jo', employeeId: 'e-jo', isOwner: false, active: true },
    { id: 'rae', name: 'Rae', employeeId: 'e-rae', isOwner: false, active: true },
  ],
  workers: [
    { id: 'e-sam', name: 'Sam', type: 'Full-time', hasAbn: null, left: false },
    { id: 'e-jo', name: 'Jo', type: 'Commission', hasAbn: true, left: false },
    { id: 'e-rae', name: 'Rae', type: 'Chair renter', hasAbn: true, left: false },
  ],
  services: [{ id: 's1', name: 'Haircut', price: 50, minutes: 30, active: true, category: '' }],
  arrangements: [{ employeeId: 'e-rae', commissionPercent: null, rentAmount: 400, rentPeriod: 'weekly' }],
  rent: [
    { employeeId: 'e-rae', periodStart: '2026-03-02', periodEnd: '2026-03-08', dueDate: '2026-03-02', amount: 400, status: 'unpaid', paidAt: null },
    { employeeId: 'e-rae', periodStart: '2026-03-09', periodEnd: '2026-03-15', dueDate: '2026-03-09', amount: 400, status: 'paid', paidAt: '2026-03-09T00:00:00Z' },
  ],
  settlements: [],
  bookings: [
    booking('a', '2026-03-02', 9),
    booking('b', '2026-03-03', 9, { price: 80, service: 'Colour' }),
    booking('c', '2026-03-04', 9, { status: 'no_show' }),
    booking('d', '2026-03-05', 9, { status: 'cancelled', cancelledBy: 'customer' }),
    // Jo (commission, on an ABN): $100 completed, 70/30, $10 tip.
    booking('e', '2026-03-09', 9, { staffId: 'jo', price: 100, commissionPercent: 70, workerShare: 70, shopShare: 30, tip: 10 }),
    // Rae (chair renter): her clients pay her, so not the shop's revenue.
    booking('f', '2026-03-09', 11, { staffId: 'rae', price: 120 }),
    // Tomorrow (Thu 12 Mar): two booked, one cancelled.
    booking('g', '2026-03-12', 9, { status: 'confirmed' }),
    booking('h', '2026-03-12', 23, { status: 'confirmed' }),
    booking('i', '2026-03-12', 10, { status: 'cancelled' }),
  ],
};

const snapshot = { invoices: [], payslips: [], contractorInvoices: [], expenses: [] } as unknown as BusinessSnapshot;
const run = (name: string, input: Record<string, unknown> = {}) => runBookingTool(data, snapshot, name, input, NOW).result as Record<string, any>;

describe('dates in the business time zone', () => {
  it('a booking at 11 pm in Sydney is that Sydney day (not Brisbane)', () => {
    expect(localDay(at('2026-03-12', 23), TZ)).toBe('2026-03-12');
    expect(localDay(shiftedNow(NOW, TZ), 'Australia/Brisbane')).toBe('2026-03-11');
  });
});

describe('booking lookups', () => {
  it('"How many bookings do I have tomorrow?": 2 booked (the cancelled one is listed separately)', () => {
    const r = run('booking_appointments', { period: 'tomorrow' });
    expect([r.booked, r.cancelled, r.not_cancelled]).toEqual([2, 1, 2]);
  });
  it('revenue this month: appointments that happened, not chair renters, plus rent received', () => {
    const r = run('booking_money', { period: 'this_month' });
    // a 50 + b 80 + e 100 = 230 (no-show, cancelled and Rae's $120 don't count); + $400 rent paid.
    expect(r.revenue_from_appointments).toBe(230);
    expect(r.chair_rent_received).toBe(400);
    expect(r.revenue_total).toBe(630);
    // Jo is on an ABN: her share + tip is a cost.
    expect(r.costs.commission_to_workers_on_abn).toBe(80);
  });
  it('stats: no-shows, cancellations, best service', () => {
    const r = run('booking_stats', { period: 'this_month' });
    // (Tomorrow's cancellation isn't in "this month so far".)
    expect([r.no_shows, r.cancellations]).toEqual([1, 1]);
    expect(r.services_by_revenue[0]).toMatchObject({ name: 'Haircut' });
  });
  it('commission: Jo’s share, the shop’s share and who owes who', () => {
    const r = run('booking_commission', { period: '2026-03-09..2026-03-15' });
    expect(r.workers[0]).toMatchObject({ name: 'Jo', total_from_bookings: 100, worker_share: 70, shop_share: 30, tips: 10, who_owes: 'the shop owes Jo', amount: 80 });
  });
  it('chair rent: $400 overdue for Rae', () => {
    const r = run('booking_chair_rent');
    expect(r.renters[0]).toMatchObject({ name: 'Rae', overdue: 400, overdue_count: 1 });
  });
});
