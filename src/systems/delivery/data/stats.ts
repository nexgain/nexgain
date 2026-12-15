// The numbers on the owner's Home and Reports, and the driver's Today screen.
// Revenue = what clients pay for delivered (and failed) parcels. Costs =
// employee wages (hours x rate), subcontractor drops (drops x rate x cut),
// fuel and the tolls the business pays. No app imports except the Brisbane
// date helpers, so it's tested on its own.
import { addDaysKey, localParts } from '@/data/business-time';

import { cents } from './numbers';
import { currentAgreement, perDrop } from './pay-logic';
import { isMissedClockOut, workedMinutes } from './shift-logic';
import type { DeliveryData, Parcel } from './types';

const dayOf = (iso: string | null) => (iso ? localParts(iso).date : null);

/** Parcels for a day: due that day, or delivered / failed that day. */
export function parcelsOn(parcels: Parcel[], day: string) {
  return parcels.filter((p) => p.dueOn === day || dayOf(p.deliveredAt) === day || dayOf(p.failedAt) === day);
}

export type DayStats = {
  total: number;
  delivered: number;
  failed: number;
  /** Loaded or out on the road. */
  onBoard: number;
  /** Still at the depot (expected or arrived). */
  atDepot: number;
  progress: number;
  vansOut: number;
  driversOn: number;
  revenue: number;
  wages: number;
  subbies: number;
  fuel: number;
  tolls: number;
  costs: number;
  profit: number;
};

/** One day's numbers for the whole business. */
export function dayStats(d: DeliveryData, day: string, now = new Date()): DayStats {
  const list = parcelsOn(d.parcels, day);
  const delivered = list.filter((p) => p.status === 'delivered' && dayOf(p.deliveredAt) === day);
  const failed = list.filter((p) => p.status === 'failed' || (p.status === 'returned' && dayOf(p.failedAt) === day));
  const rate = new Map(d.clients.map((c) => [c.id, c]));
  const revenue = cents(
    delivered.reduce((s, p) => s + (rate.get(p.clientId ?? '')?.ratePerDrop ?? 0), 0) + failed.reduce((s, p) => s + (rate.get(p.clientId ?? '')?.ratePerFailed ?? 0), 0),
  );

  const kindOf = new Map(d.drivers.map((x) => [x.employeeId, x.kind]));
  // Employee wages: hours worked that day x their agreed hourly rate.
  let wages = 0;
  for (const s of d.shifts) {
    if (dayOf(s.startedAt) !== day || kindOf.get(s.employeeId) !== 'employee') continue;
    const a = currentAgreement(d.agreements, s.employeeId);
    wages += (workedMinutes(s, now) / 60) * (a?.hourlyRate ?? d.settings.defaultHourlyRate);
  }
  // Subcontractors: each drop x rate x cut.
  let subbies = 0;
  for (const p of delivered) {
    if (!p.employeeId || kindOf.get(p.employeeId) !== 'subcontractor') continue;
    const a = currentAgreement(d.agreements, p.employeeId);
    subbies += perDrop(a?.ratePerDrop ?? d.settings.defaultRatePerDrop, a?.cutPercent ?? d.settings.defaultSubbieCut);
  }
  const fuel = d.fuelFills.filter((f) => dayOf(f.filledAt) === day).reduce((s, f) => s + f.amount, 0);
  const tolls = d.tolls.filter((t) => dayOf(t.tripAt) === day && t.settlement === 'business').reduce((s, t) => s + t.amount, 0);
  const costs = cents(wages + subbies + fuel + tolls);

  const open = d.shifts.filter((s) => !s.endedAt && !isMissedClockOut(s, d.settings.maxShiftHours, now));
  const total = list.length;
  return {
    total,
    delivered: delivered.length,
    failed: failed.length,
    onBoard: list.filter((p) => p.status === 'loaded' || p.status === 'out').length,
    atDepot: list.filter((p) => p.status === 'expected' || p.status === 'arrived').length,
    progress: total ? Math.round(((delivered.length + failed.length) / total) * 100) : 0,
    vansOut: new Set(open.map((s) => s.vanId).filter(Boolean)).size,
    driversOn: open.length,
    revenue,
    wages: cents(wages),
    subbies: cents(subbies),
    fuel: cents(fuel),
    tolls: cents(tolls),
    costs,
    profit: cents(revenue - costs),
  };
}

/** The last `days` days (oldest first) for the Home chart. */
export function dailySeries(d: DeliveryData, endDay: string, days = 7, now = new Date()) {
  const keys = Array.from({ length: days }, (_, i) => addDaysKey(endDay, i - days + 1));
  const stats = keys.map((k) => dayStats(d, k, now));
  return { keys, revenue: stats.map((s) => s.revenue), costs: stats.map((s) => s.costs), delivered: stats.map((s) => s.delivered) };
}

/** A driver's stops for a day, in order (stop order, then address). */
export function myStops(d: DeliveryData, employeeId: string, day: string) {
  return d.parcels
    .filter((p) => p.employeeId === employeeId && (p.dueOn === day || dayOf(p.deliveredAt) === day || dayOf(p.failedAt) === day))
    .sort((a, b) => (a.stopOrder ?? 9999) - (b.stopOrder ?? 9999) || a.address.localeCompare(b.address));
}

/** Parcels still to deliver (loaded or out), in stop order; grouped by address into stops. */
export function remainingStops(stops: Parcel[]) {
  const left = stops.filter((p) => p.status === 'loaded' || p.status === 'out');
  const groups: Parcel[][] = [];
  for (const p of left) {
    const g = groups.find((x) => x[0].address === p.address && x[0].suburb === p.suburb);
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups;
}
