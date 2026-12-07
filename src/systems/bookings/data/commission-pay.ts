// NexGain Bookings ONLY: an employee on commission's pay for a pay period, for
// payroll (src/data/payroll.ts). Their pay is their commission share of each
// completed booking in the period (as saved on the booking), plus tips.
// Commission counts towards super (ordinary time earnings); tips are added to
// gross pay. (Decision: commission only, no hourly wage. NexGain shows a
// warning on the payroll page if it's under the minimum wage for the hours.)
import type { ExtraLine } from '@/data/leave/rules';
import { zonedParts } from '@/systems/bookings/data/booking-time';
import { bookingsStore, bookingStaffStore, businessTimeZone } from '@/systems/bookings/data/bookings';

const round = (n: number) => Math.round(n * 100) / 100;
const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Commission and tips for one employee in [start, end) (end is the day after the period). */
export function commissionForPay(employeeId: string, period: { start: Date; end: Date }) {
  const staff = bookingStaffStore.get().find((s) => s.employeeId === employeeId);
  const tz = businessTimeZone();
  const from = localKey(period.start);
  const until = localKey(period.end); // exclusive
  const list = bookingsStore.get().filter((b) => {
    if (!staff || b.staffId !== staff.id || b.status !== 'completed' || b.workerShare == null) return false;
    const day = zonedParts(b.startsAt, tz).date;
    return day >= from && day < until;
  });
  const commission = round(list.reduce((t, b) => t + (b.workerShare ?? 0), 0));
  const tips = round(list.reduce((t, b) => t + (b.tip ?? 0), 0));
  const percent = list.find((b) => b.commissionPercent != null)?.commissionPercent ?? null;
  const lines: ExtraLine[] = [];
  if (list.length > 0) {
    lines.push({ kind: 'commission', label: `Commission${percent != null ? ` (${percent}%)` : ''} · ${list.length} booking${list.length === 1 ? '' : 's'}`, hours: 0, percent, amount: commission });
  }
  if (tips > 0) lines.push({ kind: 'tips', label: 'Tips', hours: 0, percent: null, amount: tips });
  return { bookings: list.length, commission, tips, total: round(commission + tips), lines };
}

/**
 * Australia's national minimum wage per hour, for the "under the minimum"
 * warning on employees on commission. TODO: update each 1 July (Fair Work
 * annual wage review); awards can be higher. Not used to change any pay.
 */
export const MINIMUM_HOURLY_WAGE_AUD = 24.95;
