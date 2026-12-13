// Alerts for NexGain Delivery & Logistics: fuel (over a card's limit, more
// litres than the tank holds, two fills close together, a fill while the
// driver wasn't on shift) and fleet (rego, service, licences coming up).
import { addDaysKey, localParts } from '@/data/business-time';

import { money } from './numbers';
import type { DeliveryData, FuelFill } from './types';

export type Severity = 'high' | 'medium' | 'low';
export type Alert = { id: string; severity: Severity; title: string; detail: string; area: 'fuel' | 'fleet' | 'tolls' | 'team' | 'parcels'; href?: string };

const dayOf = (iso: string) => localParts(iso).date;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Fuel alerts for the fills in the list (newest first). */
export function fuelAlerts(d: Pick<DeliveryData, 'fuelCards' | 'fuelFills' | 'vans' | 'shifts' | 'drivers'>): Alert[] {
  const out: Alert[] = [];
  const cards = new Map(d.fuelCards.map((c) => [c.id, c]));
  const vans = new Map(d.vans.map((v) => [v.id, v]));
  const name = (id: string | null) => d.drivers.find((x) => x.employeeId === id)?.name ?? 'A driver';
  const byCardDay = new Map<string, number>();
  const byCardWeek = new Map<string, number>();
  for (const f of d.fuelFills) {
    if (!f.cardId) continue;
    const day = dayOf(f.filledAt);
    byCardDay.set(`${f.cardId}|${day}`, (byCardDay.get(`${f.cardId}|${day}`) ?? 0) + f.amount);
    const monday = addDaysKey(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
    byCardWeek.set(`${f.cardId}|${monday}`, (byCardWeek.get(`${f.cardId}|${monday}`) ?? 0) + f.amount);
  }
  for (const [k, total] of byCardDay) {
    const [cardId, day] = k.split('|');
    const c = cards.get(cardId);
    if (c?.dailyLimit && total > c.dailyLimit) {
      out.push({ id: `fuel-day:${k}`, severity: 'high', area: 'fuel', title: `Card •••• ${c.last4} went over its daily limit`, detail: `${money(total)} on ${day} (limit ${money(c.dailyLimit)}).` });
    }
  }
  for (const [k, total] of byCardWeek) {
    const [cardId, monday] = k.split('|');
    const c = cards.get(cardId);
    if (c?.weeklyLimit && total > c.weeklyLimit) {
      out.push({ id: `fuel-week:${k}`, severity: 'medium', area: 'fuel', title: `Card •••• ${c.last4} went over its weekly limit`, detail: `${money(total)} in the week of ${monday} (limit ${money(c.weeklyLimit)}).` });
    }
  }
  const sorted = [...d.fuelFills].sort((a, b) => a.filledAt.localeCompare(b.filledAt));
  sorted.forEach((f, i) => {
    const van = f.vanId ? vans.get(f.vanId) : undefined;
    if (van?.tankLitres && f.litres && f.litres > van.tankLitres * 1.05) {
      out.push({ id: `fuel-tank:${f.id}`, severity: 'high', area: 'fuel', title: `${f.litres} L into ${van.name}`, detail: `More than its ${van.tankLitres} L tank. Check the receipt with ${name(f.employeeId)}.` });
    }
    const prev = sorted.slice(0, i).reverse().find((x) => (f.cardId && x.cardId === f.cardId) || (f.vanId && x.vanId === f.vanId));
    if (prev && Date.parse(f.filledAt) - Date.parse(prev.filledAt) < 2 * 3_600_000) {
      out.push({ id: `fuel-twice:${f.id}`, severity: 'medium', area: 'fuel', title: 'Two fill-ups within 2 hours', detail: `${name(f.employeeId)}: ${money(prev.amount)} then ${money(f.amount)}.` });
    }
    if (f.employeeId && !onShift(d.shifts, f)) {
      out.push({ id: `fuel-offshift:${f.id}`, severity: 'medium', area: 'fuel', title: 'Fuel bought off shift', detail: `${name(f.employeeId)} wasn’t clocked in at ${localParts(f.filledAt).time} on ${dayOf(f.filledAt)} (${money(f.amount)}).` });
    }
  });
  return out;
}

/** True when the driver was clocked in within an hour of the fill. */
function onShift(shifts: DeliveryData['shifts'], f: FuelFill) {
  const at = Date.parse(f.filledAt);
  const hour = 3_600_000;
  return shifts.some((s) => s.employeeId === f.employeeId && Date.parse(s.startedAt) - hour <= at && (s.endedAt ? Date.parse(s.endedAt) + hour : Infinity) >= at);
}

/** Rego, service and licence reminders. */
export function fleetAlerts(d: Pick<DeliveryData, 'vans' | 'drivers'>, today: string): Alert[] {
  const out: Alert[] = [];
  for (const v of d.vans.filter((x) => x.active)) {
    if (v.regoExpiry) {
      const left = daysBetween(today, v.regoExpiry);
      if (left <= 30) out.push({ id: `rego:${v.id}`, severity: left < 0 ? 'high' : left <= 14 ? 'medium' : 'low', area: 'fleet', title: left < 0 ? `${v.name}: rego expired` : `${v.name}: rego due in ${left} day${left === 1 ? '' : 's'}`, detail: `Rego ${v.rego || '—'} expires ${v.regoExpiry}.`, href: '/delivery/fleet' });
    }
    if (v.serviceDueOn) {
      const left = daysBetween(today, v.serviceDueOn);
      if (left <= 14) out.push({ id: `service:${v.id}`, severity: left < 0 ? 'high' : 'medium', area: 'fleet', title: left < 0 ? `${v.name}: service overdue` : `${v.name}: service due in ${left} day${left === 1 ? '' : 's'}`, detail: `Due ${v.serviceDueOn}.`, href: '/delivery/fleet' });
    }
    if (v.serviceDueKm && v.odometerKm && v.serviceDueKm - v.odometerKm <= 1000) {
      const left = v.serviceDueKm - v.odometerKm;
      out.push({ id: `service-km:${v.id}`, severity: left < 0 ? 'high' : 'medium', area: 'fleet', title: left < 0 ? `${v.name}: service overdue (km)` : `${v.name}: service in ${left.toLocaleString()} km`, detail: `Odometer ${v.odometerKm.toLocaleString()} km, due at ${v.serviceDueKm.toLocaleString()} km.`, href: '/delivery/fleet' });
    }
  }
  for (const x of d.drivers) {
    if (!x.licenceExpiry) continue;
    const left = daysBetween(today, x.licenceExpiry);
    if (left <= 30) out.push({ id: `licence:${x.employeeId}`, severity: left < 0 ? 'high' : 'medium', area: 'team', title: left < 0 ? `${x.name}'s licence has expired` : `${x.name}'s licence expires in ${left} day${left === 1 ? '' : 's'}`, detail: `Expiry ${x.licenceExpiry}. They shouldn’t drive without a current licence.`, href: `/delivery/driver/${x.employeeId}` });
  }
  return out;
}

export const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
export const bySeverity = (a: Alert, b: Alert) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
