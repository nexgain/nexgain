// NexGain Delivery & Logistics: "Needs attention" for Home and the Insights
// page. Two sources, shown together, most urgent first:
//   - quick checks worked out on the phone from the live data (missed
//     clock-outs, failed parcels, fuel and fleet alerts, pay agreements...), and
//   - the AI health check's findings (saved by the ai-insights Edge Function).
// Each one says how serious it is and where to go to fix it.
import { localParts } from '@/data/business-time';

import { bySeverity, fleetAlerts, fuelAlerts, type Alert, type Severity } from './alerts';
import { latestAgreement } from './pay-logic';
import { isMissedClockOut } from './shift-logic';
import { parcelsOn } from './stats';
import type { DeliveryData } from './types';

export type Insight = Alert & { source: 'check' | 'ai'; suggestion?: string; jump?: string };

type ServerInsight = { id: string; severity: Severity; title: string; summary: string; suggestion: string; check: string };

/** Where an AI finding is fixed (by its check name). */
function hrefForCheck(check: string): { href: string; jump: string } {
  if (/fuel/.test(check)) return { href: '/delivery/fuel', jump: 'Open Fuel' };
  if (/toll|fine/.test(check)) return { href: '/delivery/tolls', jump: 'Open Tolls' };
  if (/fail|parcel|client/.test(check)) return { href: '/delivery/calendar', jump: 'Open Calendar' };
  if (/shift|hours|overtime|timesheet/.test(check)) return { href: '/delivery/timesheets', jump: 'Open Timesheets' };
  if (/van|fleet|service|rego/.test(check)) return { href: '/delivery/fleet', jump: 'Open Fleet' };
  if (/driver|subbie|agreement/.test(check)) return { href: '/delivery/drivers', jump: 'Open Drivers' };
  if (/profit|revenue|cost/.test(check)) return { href: '/delivery/reports', jump: 'Open Reports' };
  return { href: '/delivery/insights', jump: 'See details' };
}

export function deliveryInsights(d: DeliveryData, ai: ServerInsight[], today: string, now = new Date()): Insight[] {
  const out: Insight[] = [];
  const name = (id: string | null) => d.drivers.find((x) => x.employeeId === id)?.name ?? 'A driver';

  for (const s of d.shifts.filter((x) => isMissedClockOut(x, d.settings.maxShiftHours, now))) {
    out.push({ id: `missed:${s.id}`, source: 'check', severity: 'high', area: 'team', title: `${name(s.employeeId)} didn’t clock out`, detail: `Clocked in ${localParts(s.startedAt).date} at ${localParts(s.startedAt).time}. Fix it before payroll.`, href: `/delivery/timesheet/${s.id}`, jump: 'Fix the shift' });
  }
  const pending = d.shifts.filter((s) => s.status === 'pending');
  if (pending.length) out.push({ id: 'pending-shifts', source: 'check', severity: 'low', area: 'team', title: `${pending.length} shift${pending.length === 1 ? '' : 's'} to approve`, detail: 'Check the hours before you run payroll.', href: '/delivery/timesheets', jump: 'Open Timesheets' });

  const failed = parcelsOn(d.parcels, today).filter((p) => p.status === 'failed');
  if (failed.length) out.push({ id: `failed:${today}`, source: 'check', severity: failed.length >= 5 ? 'high' : 'medium', area: 'parcels', title: `${failed.length} parcel${failed.length === 1 ? '' : 's'} couldn’t be delivered today`, detail: [...new Set(failed.map((p) => p.failedReason).filter(Boolean))].slice(0, 3).join(' · ') || 'See the reasons in Calendar.', href: '/delivery/calendar', jump: 'Open Calendar' });

  const notLoaded = parcelsOn(d.parcels, today).filter((p) => (p.status === 'arrived' || p.status === 'expected') && !p.employeeId);
  if (notLoaded.length && now.getHours() >= 8) out.push({ id: `unassigned:${today}`, source: 'check', severity: 'medium', area: 'parcels', title: `${notLoaded.length} parcel${notLoaded.length === 1 ? '' : 's'} for today not given to a driver`, detail: 'Assign them in Calendar, or a driver can scan them onto their run.', href: '/delivery/calendar', jump: 'Assign parcels' });

  const todayChecks = d.checks.filter((c) => !c.allOk && localParts(c.createdAt).date === today);
  for (const c of todayChecks) {
    const items = c.items.filter((i) => !i.ok).map((i) => `${i.label}${i.note ? ` (${i.note})` : ''}`);
    out.push({ id: `check:${c.id}`, source: 'check', severity: 'high', area: 'fleet', title: `${d.vans.find((v) => v.id === c.vanId)?.name ?? 'A van'} failed its pre-start check`, detail: `${name(c.employeeId)}: ${items.join(', ')}`, href: '/delivery/fleet', jump: 'Open Fleet' });
  }

  for (const x of d.drivers) {
    const a = latestAgreement(d.agreements, x.employeeId);
    if (!a) out.push({ id: `agreement:${x.employeeId}`, source: 'check', severity: 'medium', area: 'team', title: `${x.name} has no pay agreement`, detail: 'They can’t clock in until they’ve accepted one.', href: `/delivery/driver/${x.employeeId}`, jump: 'Send one' });
    else if (a.status === 'declined') out.push({ id: `declined:${a.id}`, source: 'check', severity: 'medium', area: 'team', title: `${x.name} declined their pay agreement`, detail: a.declineReason || 'No reason given.', href: `/delivery/driver/${x.employeeId}`, jump: 'Change it' });
  }

  const openIncidents = d.incidents.filter((i) => i.status === 'open');
  if (openIncidents.length) out.push({ id: 'incidents', source: 'check', severity: openIncidents.some((i) => i.kind === 'injury' || i.kind === 'accident') ? 'high' : 'medium', area: 'team', title: `${openIncidents.length} open incident${openIncidents.length === 1 ? '' : 's'}`, detail: openIncidents[0].description.slice(0, 120), href: '/delivery/incidents', jump: 'Open Incidents' });

  const finesDue = d.fines.filter((f) => f.status === 'new' && f.dueOn && f.dueOn <= addDays(today, 7));
  if (finesDue.length) out.push({ id: 'fines-due', source: 'check', severity: 'high', area: 'tolls', title: `${finesDue.length} fine${finesDue.length === 1 ? '' : 's'} due within a week`, detail: 'Nominate the driver or pay it before the due date to avoid extra fees.', href: '/delivery/tolls', jump: 'Open Fines' });

  const openTolls = d.tolls.filter((t) => t.status === 'open' && !t.employeeId);
  if (openTolls.length) out.push({ id: 'tolls-unmatched', source: 'check', severity: 'low', area: 'tolls', title: `${openTolls.length} toll${openTolls.length === 1 ? '' : 's'} not matched to a driver`, detail: 'Choose who was driving so they’re charged or paid back.', href: '/delivery/tolls', jump: 'Open Tolls' });

  for (const a of [...fuelAlerts(d), ...fleetAlerts(d, today)]) out.push({ ...a, source: 'check', href: a.href ?? (a.area === 'fuel' ? '/delivery/fuel' : '/delivery/fleet'), jump: a.area === 'fuel' ? 'Open Fuel' : a.area === 'team' ? 'Open driver' : 'Open Fleet' });

  for (const i of ai) {
    const where = hrefForCheck(i.check);
    out.push({ id: `ai:${i.id}`, source: 'ai', severity: i.severity, area: 'parcels', title: i.title, detail: i.summary, suggestion: i.suggestion, href: where.href, jump: where.jump });
  }
  return out.sort(bySeverity);
}

function addDays(key: string, n: number) {
  const [y, m, dd] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
}
