// NexGain Delivery & Logistics (System 7): what the AI Assistant can look up,
// what it can offer to change (only after the owner taps Yes), and the daily
// health checks (AI Insights).
//
//   Revenue  = delivered parcels × the client's rate per drop (+ failed attempts
//              × the client's failed rate).
//   Costs    = employee wages (hours worked × agreed hourly rate), subcontractor
//              drops (drops × rate per drop × cut %), fuel, and tolls the business pays.
//   Profit   = revenue − those costs (the bank feed's other spending is in the
//              usual tools).
// Pure functions (no database): delivery-data.ts loads the data.
import { addDays, dateKeyOf, formatDate, inRange, previousPeriod, resolvePeriod, startOfWeek, todayKey, type DateRange } from './dates.ts';
import type { ActionCard, ActionKind, DateKey, Insight } from './types.ts';

export type DlDriver = { id: string; name: string; kind: 'employee' | 'subcontractor'; vanId: string | null; licenceExpiry: DateKey | null };
export type DlAgreement = { employeeId: string; status: string; hourlyRate: number | null; ratePerDrop: number | null; cutPercent: number | null; createdAt: string };
export type DlShift = { id: string; employeeId: string; vanId: string | null; startedAt: string; endedAt: string | null; breaks: { start: string; end: string | null }[]; status: string };
export type DlParcel = { id: string; clientId: string | null; employeeId: string | null; barcode: string; address: string; suburb: string; dueOn: DateKey; status: string; deliveredAt: string | null; failedAt: string | null; failedReason: string };
export type DlClient = { id: string; name: string; ratePerDrop: number; ratePerFailed: number };
export type DlVan = { id: string; name: string; rego: string; regoExpiry: DateKey | null; serviceDueOn: DateKey | null; serviceDueKm: number | null; odometerKm: number | null; active: boolean };
export type DlFill = { id: string; employeeId: string | null; vanId: string | null; filledAt: string; litres: number | null; amount: number };
export type DlToll = { id: string; employeeId: string | null; tripAt: string; amount: number; direction: string; settlement: string; status: string };
export type DlFine = { id: string; employeeId: string | null; kind: string; offenceAt: string; amount: number; dueOn: DateKey | null; status: string; paidBy: string };

export type DeliveryData = {
  businessId: string;
  maxShiftHours: number;
  defaultHourlyRate: number;
  drivers: DlDriver[];
  agreements: DlAgreement[];
  shifts: DlShift[];
  parcels: DlParcel[];
  clients: DlClient[];
  vans: DlVan[];
  fills: DlFill[];
  tolls: DlToll[];
  fines: DlFine[];
};

// ---------------------------------------------------------------------------
// Maths
// ---------------------------------------------------------------------------

const round = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${round(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function agreementOf(d: DeliveryData, employeeId: string) {
  return d.agreements.filter((a) => a.employeeId === employeeId && a.status === 'accepted').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** Minutes worked in a shift (minus breaks; open shifts up to now). */
export function workedMinutes(s: Pick<DlShift, 'startedAt' | 'endedAt' | 'breaks'>, now = new Date()) {
  const end = s.endedAt ? Date.parse(s.endedAt) : now.getTime();
  let breaks = 0;
  for (const b of s.breaks) {
    const a = Date.parse(b.start);
    const e = b.end ? Date.parse(b.end) : end;
    if (e > a) breaks += Math.min(e, end) - a;
  }
  return Math.max(0, Math.round((end - Date.parse(s.startedAt) - breaks) / 60_000));
}

const delivered = (d: DeliveryData, r: Pick<DateRange, 'start' | 'end'>) => d.parcels.filter((p) => p.status === 'delivered' && p.deliveredAt && inRange(dateKeyOf(p.deliveredAt), r));
const failed = (d: DeliveryData, r: Pick<DateRange, 'start' | 'end'>) => d.parcels.filter((p) => (p.status === 'failed' || p.status === 'returned') && p.failedAt && inRange(dateKeyOf(p.failedAt), r));
const kindOf = (d: DeliveryData, id: string | null) => d.drivers.find((x) => x.id === id)?.kind ?? 'employee';

export function moneyFor(d: DeliveryData, r: Pick<DateRange, 'start' | 'end'>, now = new Date()) {
  const rates = new Map(d.clients.map((c) => [c.id, c]));
  const done = delivered(d, r);
  const fail = failed(d, r);
  const revenue = done.reduce((s, p) => s + (rates.get(p.clientId ?? '')?.ratePerDrop ?? 0), 0) + fail.reduce((s, p) => s + (rates.get(p.clientId ?? '')?.ratePerFailed ?? 0), 0);
  let wages = 0;
  let hours = 0;
  for (const s of d.shifts) {
    if (!inRange(dateKeyOf(s.startedAt), r) || kindOf(d, s.employeeId) !== 'employee') continue;
    const h = workedMinutes(s, now) / 60;
    hours += h;
    wages += h * (agreementOf(d, s.employeeId)?.hourlyRate ?? d.defaultHourlyRate);
  }
  let subbies = 0;
  for (const p of done) {
    if (!p.employeeId || kindOf(d, p.employeeId) !== 'subcontractor') continue;
    const a = agreementOf(d, p.employeeId);
    subbies += round(((a?.ratePerDrop ?? 0) * (a?.cutPercent ?? 0)) / 100);
  }
  const fuel = d.fills.filter((f) => inRange(dateKeyOf(f.filledAt), r)).reduce((s, f) => s + f.amount, 0);
  const tolls = d.tolls.filter((t) => inRange(dateKeyOf(t.tripAt), r) && t.settlement === 'business').reduce((s, t) => s + t.amount, 0);
  const costs = wages + subbies + fuel + tolls;
  return {
    delivered: done.length,
    failed: fail.length,
    revenue: round(revenue),
    employee_hours: round(hours),
    wages_estimate: round(wages),
    subcontractor_pay: round(subbies),
    fuel: round(fuel),
    tolls_business_pays: round(tolls),
    costs: round(costs),
    profit: round(revenue - costs),
    revenue_per_drop: done.length ? round(revenue / done.length) : null,
    cost_per_drop: done.length ? round(costs / done.length) : null,
  };
}

// ---------------------------------------------------------------------------
// Prompt and tools
// ---------------------------------------------------------------------------

export const DELIVERY_PROMPT = `This business is a courier / parcel delivery business (NexGain Delivery & Logistics). It is not a trades business and not a shop.
- Drivers are EMPLOYEES (paid by the hour through payroll, with super and STP) or SUBCONTRACTORS (their own ABN; paid per drop: drops × rate per drop × their cut %, by a weekly invoice made automatically, minus tolls and fines they pay; no super, not in payroll). Each driver has a pay agreement they accept in the app.
- Revenue is delivered parcels × each client's rate per drop. NEVER say revenue is $0 because there are no paid invoices. For revenue, costs, profit, per-drop numbers or "how am I going", use delivery_money (not get_revenue_and_profit).
- For today's progress, vans out and failed parcels use delivery_today. For one driver or all drivers (drops, failure rate, hours, pay) use delivery_drivers. For finding parcels (by barcode, address, status, day, driver) use delivery_parcels. For fuel use delivery_fuel; tolls and fines delivery_tolls_fines; vans, rego and servicing delivery_fleet.
- You can OFFER to: give parcels to a driver (delivery_propose_assign_parcels), approve finished timesheets (delivery_propose_approve_timesheets) and re-book failed parcels for another day (delivery_propose_rebook_failed). These show a Yes / No card; nothing changes until the owner taps Yes. Never say something was changed until they have.`;

const PERIOD = { type: 'string', description: 'A period: today, yesterday, this_week, last_week, this_month, last_month, last_30_days, this_financial_year, "month:YYYY-MM", "since:YYYY-MM-DD" or "YYYY-MM-DD..YYYY-MM-DD".' };

export const DELIVERY_TOOL_DEFINITIONS = [
  { name: 'delivery_today', description: 'Today: parcels total / delivered / failed / still to go, each driver on shift (van, progress, hours so far), failed parcels with reasons, parcels not given to a driver.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'delivery_money', description: 'Revenue (delivered × client rates), employee wages (hours × rate), subcontractor pay (drops × rate × cut), fuel, tolls, profit and per-drop numbers for a period, compared with the period before.', input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false } },
  { name: 'delivery_drivers', description: 'Each driver (or one by name): employee or subcontractor, pay agreement, drops, failed, failure rate, hours worked and pay earned in a period.', input_schema: { type: 'object', properties: { period: PERIOD, name: { type: 'string' } }, additionalProperties: false } },
  { name: 'delivery_parcels', description: 'Find parcels: by barcode or address text, status (expected, arrived, loaded, out, delivered, failed, returned), day (YYYY-MM-DD), driver name, or "unassigned". Up to 50.', input_schema: { type: 'object', properties: { search: { type: 'string' }, status: { type: 'string' }, day: { type: 'string' }, driver: { type: 'string' } }, additionalProperties: false } },
  { name: 'delivery_fuel', description: 'Fuel spend, litres and price per litre for a period, by driver and van, and fuel per delivered parcel.', input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false } },
  { name: 'delivery_tolls_fines', description: 'Tolls (open, owed by drivers, to pay back, business-paid) and fines (status, due dates, who pays).', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'delivery_fleet', description: 'Vans: rego and expiry, service due (date / km), odometer, who drives it; drivers’ licence expiries.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  {
    name: 'delivery_propose_assign_parcels',
    description: 'Offer to give parcels to a driver: either the unassigned parcels for a day, or the listed barcodes. Shows a Yes / No card.',
    input_schema: { type: 'object', properties: { driver: { type: 'string' }, day: { type: 'string', description: 'YYYY-MM-DD (today if not said)' }, barcodes: { type: 'array', items: { type: 'string' } } }, required: ['driver'], additionalProperties: false },
  },
  { name: 'delivery_propose_approve_timesheets', description: 'Offer to approve every finished shift waiting for approval (optionally one driver). Shows a Yes / No card.', input_schema: { type: 'object', properties: { driver: { type: 'string' } }, additionalProperties: false } },
  { name: 'delivery_propose_rebook_failed', description: 'Offer to re-book failed parcels from a day onto another day (tomorrow if not said). Shows a Yes / No card.', input_schema: { type: 'object', properties: { from_day: { type: 'string' }, to_day: { type: 'string' } }, additionalProperties: false } },
] as const;

/** General lookups a delivery business doesn't use (jobs; revenue comes from delivery_money). */
export const NOT_FOR_DELIVERY = new Set(['search_jobs', 'get_revenue_and_profit']);

let actionCount = 0;
function propose(kind: ActionKind, question: string, details: string[], payload: Record<string, string | number | null>) {
  const card: ActionCard = { id: `dl-${Date.now().toString(36)}-${actionCount++}`, kind, question, details, payload };
  return { result: { status: 'waiting_for_owner', shown_to_owner: question, note: 'Nothing is changed until the owner taps Yes on the card.' }, actions: [card] };
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const findDriver = (d: DeliveryData, said: string | null) => {
  if (!said) return null;
  const s = said.toLowerCase();
  return d.drivers.find((x) => x.name.toLowerCase() === s) ?? d.drivers.find((x) => x.name.toLowerCase().includes(s)) ?? null;
};
const dayOr = (v: unknown, fallback: DateKey) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fallback);
const period = (v: unknown, now: Date) => resolvePeriod(typeof v === 'string' ? v : 'this_week', now) ?? resolvePeriod('this_week', now)!;

export function runDeliveryTool(d: DeliveryData, name: string, input: Record<string, unknown>, now = new Date()): { result: unknown; actions?: ActionCard[] } {
  const today = todayKey(now);
  const nameOf = (id: string | null) => d.drivers.find((x) => x.id === id)?.name ?? null;
  switch (name) {
    case 'delivery_today': {
      const list = d.parcels.filter((p) => p.dueOn === today || (p.deliveredAt && dateKeyOf(p.deliveredAt) === today) || (p.failedAt && dateKeyOf(p.failedAt) === today));
      const open = d.shifts.filter((s) => !s.endedAt);
      return {
        result: {
          date: today,
          parcels: list.length,
          delivered: list.filter((p) => p.status === 'delivered').length,
          failed: list.filter((p) => p.status === 'failed').length,
          on_the_road: list.filter((p) => p.status === 'loaded' || p.status === 'out').length,
          at_depot: list.filter((p) => p.status === 'expected' || p.status === 'arrived').length,
          not_given_to_a_driver: list.filter((p) => !p.employeeId && (p.status === 'expected' || p.status === 'arrived')).length,
          drivers_on_shift: open.map((s) => {
            const mine = list.filter((p) => p.employeeId === s.employeeId);
            return { name: nameOf(s.employeeId), van: d.vans.find((v) => v.id === s.vanId)?.name ?? null, hours_so_far: round(workedMinutes(s, now) / 60), delivered: mine.filter((p) => p.status === 'delivered').length, to_go: mine.filter((p) => p.status === 'loaded' || p.status === 'out').length, failed: mine.filter((p) => p.status === 'failed').length };
          }),
          failed_parcels: list.filter((p) => p.status === 'failed').slice(0, 20).map((p) => ({ barcode: p.barcode, address: `${p.address}, ${p.suburb}`, driver: nameOf(p.employeeId), reason: p.failedReason })),
        },
      };
    }
    case 'delivery_money': {
      const r = period(input.period, now);
      const before = previousPeriod(r);
      return { result: { period: r.label, ...moneyFor(d, r, now), previous: { period: before.label, ...moneyFor(d, before, now) } } };
    }
    case 'delivery_drivers': {
      const r = period(input.period, now);
      const only = findDriver(d, str(input.name));
      const rows = (only ? [only] : d.drivers).map((x) => {
        const a = agreementOf(d, x.id);
        const done = delivered(d, r).filter((p) => p.employeeId === x.id).length;
        const fail = failed(d, r).filter((p) => p.employeeId === x.id).length;
        const mins = d.shifts.filter((s) => s.employeeId === x.id && inRange(dateKeyOf(s.startedAt), r)).reduce((s, sh) => s + workedMinutes(sh, now), 0);
        const pay = x.kind === 'employee' ? (mins / 60) * (a?.hourlyRate ?? d.defaultHourlyRate) : done * round(((a?.ratePerDrop ?? 0) * (a?.cutPercent ?? 0)) / 100);
        return {
          name: x.name,
          type: x.kind,
          pay_agreement: a ? (x.kind === 'employee' ? `${money(a.hourlyRate ?? 0)}/hour` : `${a.cutPercent}% of ${money(a.ratePerDrop ?? 0)} per drop`) : 'none accepted yet',
          delivered: done,
          failed: fail,
          failure_rate: done + fail ? `${Math.round((fail / (done + fail)) * 100)}%` : null,
          hours: round(mins / 60),
          pay_earned: round(pay),
        };
      });
      return { result: { period: r.label, drivers: rows } };
    }
    case 'delivery_parcels': {
      const search = str(input.search)?.toLowerCase() ?? null;
      const status = str(input.status);
      const day = str(input.day);
      const driverText = str(input.driver);
      const driver = driverText && driverText !== 'unassigned' ? findDriver(d, driverText) : null;
      const found = d.parcels.filter(
        (p) =>
          (!search || p.barcode.toLowerCase().includes(search) || `${p.address} ${p.suburb}`.toLowerCase().includes(search)) &&
          (!status || p.status === status) &&
          (!day || p.dueOn === day) &&
          (driverText === 'unassigned' ? !p.employeeId : !driver || p.employeeId === driver.id),
      );
      return { result: { count: found.length, parcels: found.slice(0, 50).map((p) => ({ barcode: p.barcode, address: `${p.address}, ${p.suburb}`, due: p.dueOn, status: p.status, driver: nameOf(p.employeeId), failed_reason: p.failedReason || undefined })) } };
    }
    case 'delivery_fuel': {
      const r = period(input.period, now);
      const fills = d.fills.filter((f) => inRange(dateKeyOf(f.filledAt), r));
      const total = fills.reduce((s, f) => s + f.amount, 0);
      const litres = fills.reduce((s, f) => s + (f.litres ?? 0), 0);
      const drops = delivered(d, r).length;
      const by = (key: (f: DlFill) => string | null) => {
        const m = new Map<string, number>();
        for (const f of fills) m.set(key(f) ?? 'Unknown', (m.get(key(f) ?? 'Unknown') ?? 0) + f.amount);
        return Object.fromEntries([...m].map(([k, v]) => [k, round(v)]));
      };
      return { result: { period: r.label, spend: round(total), litres: round(litres), price_per_litre: litres ? round(total / litres) : null, fuel_per_drop: drops ? round(total / drops) : null, by_driver: by((f) => nameOf(f.employeeId)), by_van: by((f) => d.vans.find((v) => v.id === f.vanId)?.name ?? null) } };
    }
    case 'delivery_tolls_fines': {
      const open = d.tolls.filter((t) => t.status === 'open');
      return {
        result: {
          open_tolls: round(open.reduce((s, t) => s + t.amount, 0)),
          owed_by_drivers: round(open.filter((t) => t.direction === 'charge_driver' && t.settlement !== 'business').reduce((s, t) => s + t.amount, 0)),
          to_pay_back_to_drivers: round(open.filter((t) => t.direction === 'reimburse_driver').reduce((s, t) => s + t.amount, 0)),
          not_matched_to_a_driver: open.filter((t) => !t.employeeId).length,
          fines: d.fines.map((f) => ({ kind: f.kind, amount: f.amount, date: formatDate(dateKeyOf(f.offenceAt)), driver: nameOf(f.employeeId), due: f.dueOn, status: f.status, paid_by: f.paidBy })),
        },
      };
    }
    case 'delivery_fleet':
      return {
        result: {
          vans: d.vans.map((v) => ({ name: v.name, rego: v.rego, rego_expiry: v.regoExpiry, service_due: v.serviceDueOn, service_due_km: v.serviceDueKm, odometer_km: v.odometerKm, on_the_road: v.active, drivers: d.drivers.filter((x) => x.vanId === v.id).map((x) => x.name) })),
          licences: d.drivers.map((x) => ({ name: x.name, licence_expiry: x.licenceExpiry })),
        },
      };
    case 'delivery_propose_assign_parcels': {
      const driver = findDriver(d, str(input.driver));
      if (!driver) return { result: { error: `There’s no driver called "${str(input.driver) ?? ''}". Drivers: ${d.drivers.map((x) => x.name).join(', ') || 'none yet'}.` } };
      const day = dayOr(input.day, today);
      const codes = Array.isArray(input.barcodes) ? (input.barcodes as unknown[]).map((c) => String(c).toUpperCase()) : [];
      const list = codes.length
        ? d.parcels.filter((p) => codes.includes(p.barcode.toUpperCase()) && p.status !== 'delivered')
        : d.parcels.filter((p) => p.dueOn === day && !p.employeeId && (p.status === 'expected' || p.status === 'arrived'));
      if (list.length === 0) return { result: { error: codes.length ? 'None of those barcodes are open parcels.' : `There are no unassigned parcels for ${formatDate(day)}.` } };
      return propose('dl_assign_parcels', `Give ${list.length} parcel${list.length === 1 ? '' : 's'} to ${driver.name}?`, [codes.length ? `Barcodes: ${list.slice(0, 5).map((p) => p.barcode).join(', ')}${list.length > 5 ? '…' : ''}` : `The unassigned parcels for ${formatDate(day)}`], { driver_id: driver.id, driver_name: driver.name, parcel_ids: list.map((p) => p.id).join(',') });
    }
    case 'delivery_propose_approve_timesheets': {
      const driver = findDriver(d, str(input.driver));
      const list = d.shifts.filter((s) => s.status === 'pending' && (!driver || s.employeeId === driver.id));
      if (list.length === 0) return { result: { error: 'There are no finished shifts waiting for approval.' } };
      const hours = list.reduce((s, sh) => s + workedMinutes(sh, now), 0) / 60;
      return propose('dl_approve_shifts', `Approve ${list.length} shift${list.length === 1 ? '' : 's'}${driver ? ` for ${driver.name}` : ''}?`, [`${round(hours)} hours in total`, 'Employee hours then go to payroll'], { shift_ids: list.map((s) => s.id).join(',') });
    }
    case 'delivery_propose_rebook_failed': {
      const from = dayOr(input.from_day, today);
      const to = dayOr(input.to_day, addDays(from, 1));
      const list = d.parcels.filter((p) => p.status === 'failed' && (p.dueOn === from || (p.failedAt && dateKeyOf(p.failedAt) === from)));
      if (list.length === 0) return { result: { error: `No failed parcels on ${formatDate(from)}.` } };
      return propose('dl_rebook_failed', `Re-book ${list.length} failed parcel${list.length === 1 ? '' : 's'} for ${formatDate(to)}?`, ['They go back to "Arrived" at the depot, ready to load', 'Their driver stays the same'], { parcel_ids: list.map((p) => p.id).join(','), to_day: to });
    }
    default:
      return { result: { error: `Unknown lookup ${name}.` } };
  }
}

// ---------------------------------------------------------------------------
// Daily health check (AI Insights)
// ---------------------------------------------------------------------------

/** The general checks that make sense for a delivery business (no jobs or quotes). */
export const DELIVERY_GENERAL_CHECKS = new Set(['super_overdue', 'contractor_insurance_expiring', 'qualification_expiring', 'recurring_costs', 'unusual_spending', 'supplier_costs_more', 'spending_category_increase', 'labour_cost_high']);

export function deliveryInsights(d: DeliveryData, now = new Date()): Insight[] {
  const out: Insight[] = [];
  const today = todayKey(now);
  const week = { start: addDays(today, -7), end: today };
  const before = { start: addDays(today, -14), end: addDays(today, -7) };
  const add = (i: Omit<Insight, 'related' | 'placements' | 'estimatedSaving'> & Partial<Pick<Insight, 'placements' | 'estimatedSaving'>>) =>
    out.push({ related: [], placements: i.severity === 'high' ? ['attention', 'analytics', 'notification'] : ['attention', 'analytics'], estimatedSaving: null, ...i });

  // 1. Failed deliveries are high (more than 5% of attempts last week).
  const done = delivered(d, week).length;
  const fail = failed(d, week).length;
  if (done + fail >= 20 && fail / (done + fail) > 0.05) {
    const reasons = new Map<string, number>();
    for (const p of failed(d, week)) reasons.set(p.failedReason || 'No reason', (reasons.get(p.failedReason || 'No reason') ?? 0) + 1);
    const top = [...reasons].sort((a, b) => b[1] - a[1])[0];
    add({ key: `dl_fail_rate:${week.start}`, check: 'delivery_fail_rate', area: 'jobs', severity: fail / (done + fail) > 0.1 ? 'high' : 'medium', title: `${Math.round((fail / (done + fail)) * 100)}% of deliveries failed last week`, summary: `${fail} of ${done + fail} parcels couldn’t be delivered. Most common reason: ${top[0]} (${top[1]}).`, suggestion: 'Text customers before arriving (the Text button on each stop), and ask clients for safe-place instructions on their manifests.', metrics: { failed: fail, attempts: done + fail } });
  }

  // 2. A driver failing far more than the others.
  for (const x of d.drivers) {
    const mine = delivered(d, week).filter((p) => p.employeeId === x.id).length;
    const myFail = failed(d, week).filter((p) => p.employeeId === x.id).length;
    if (mine + myFail >= 30 && myFail / (mine + myFail) > Math.max(0.08, (fail / Math.max(1, done + fail)) * 2)) {
      add({ key: `dl_driver_fail:${x.id}:${week.start}`, check: 'delivery_driver_fail', area: 'team', severity: 'medium', title: `${x.name} is failing more deliveries than the team`, summary: `${myFail} of ${mine + myFail} (${Math.round((myFail / (mine + myFail)) * 100)}%) last week.`, suggestion: 'Check their run isn’t too big, and go through the failed reasons with them.', metrics: { failed: myFail, attempts: mine + myFail } });
    }
  }

  // 3. A client that loses money (rate per drop below the cost per drop).
  const m = moneyFor(d, { start: addDays(today, -30), end: today }, now);
  if (m.cost_per_drop !== null) {
    for (const c of d.clients) {
      const drops = d.parcels.filter((p) => p.clientId === c.id && p.status === 'delivered' && p.deliveredAt && inRange(dateKeyOf(p.deliveredAt), { start: addDays(today, -30), end: today })).length;
      if (drops >= 50 && c.ratePerDrop < m.cost_per_drop) {
        add({ key: `dl_client_loss:${c.id}`, check: 'delivery_client_profit', area: 'finance', severity: 'high', title: `${c.name} pays less than a drop costs you`, summary: `They pay ${money(c.ratePerDrop)} a drop; your costs are about ${money(m.cost_per_drop)} a drop (${drops} drops in 30 days).`, suggestion: 'Raise their rate, or give their parcels to your lowest-cost runs.', estimatedSaving: round((m.cost_per_drop - c.ratePerDrop) * drops), metrics: { rate: c.ratePerDrop, cost_per_drop: m.cost_per_drop, drops } });
      }
    }
  }

  // 4. Fuel per drop up more than 15% on the week before.
  const fuelNow = moneyFor(d, week, now);
  const fuelBefore = moneyFor(d, before, now);
  if (fuelNow.delivered >= 50 && fuelBefore.delivered >= 50) {
    const a = fuelNow.fuel / fuelNow.delivered;
    const b = fuelBefore.fuel / fuelBefore.delivered;
    if (b > 0 && a > b * 1.15) add({ key: `dl_fuel_per_drop:${week.start}`, check: 'delivery_fuel', area: 'spending', severity: 'medium', title: 'Fuel per parcel is up', summary: `${money(a)} a drop last week, up from ${money(b)} the week before.`, suggestion: 'Check fill-ups for anything odd (Fuel › Alerts), and use Routes › Auto-sort so runs don’t double back.', estimatedSaving: round((a - b) * fuelNow.delivered), metrics: { now: round(a), before: round(b) } });
  }

  // 5. Missed clock-outs and shifts waiting before payroll.
  const missed = d.shifts.filter((s) => !s.endedAt && now.getTime() - Date.parse(s.startedAt) > d.maxShiftHours * 3_600_000);
  for (const s of missed) add({ key: `dl_missed:${s.id}`, check: 'delivery_timesheets', area: 'team', severity: 'high', title: `${d.drivers.find((x) => x.id === s.employeeId)?.name ?? 'A driver'} didn’t clock out`, summary: `Clocked in ${formatDate(dateKeyOf(s.startedAt))} and still on. Their hours will be wrong in payroll.`, suggestion: 'Open Timesheets and set the real finish time.', metrics: {} });
  const pending = d.shifts.filter((s) => s.status === 'pending' && dateKeyOf(s.startedAt) < startOfWeek(today));
  if (pending.length) add({ key: `dl_pending:${startOfWeek(today)}`, check: 'delivery_timesheets', area: 'team', severity: 'medium', title: `${pending.length} shift${pending.length === 1 ? '' : 's'} from last week not approved`, summary: 'Approve them so payroll pays the right hours.', suggestion: 'Open Timesheets and approve them (or ask me to).', metrics: { shifts: pending.length } });

  // 6. Rego, service and licences.
  for (const v of d.vans.filter((x) => x.active)) {
    if (v.regoExpiry && v.regoExpiry <= addDays(today, 14)) add({ key: `dl_rego:${v.id}:${v.regoExpiry}`, check: 'delivery_fleet', area: 'spending', severity: v.regoExpiry < today ? 'high' : 'medium', title: v.regoExpiry < today ? `${v.name}’s rego has expired` : `${v.name}’s rego is due ${formatDate(v.regoExpiry)}`, summary: `Rego ${v.rego || '—'}. Driving unregistered isn’t insured.`, suggestion: 'Renew it online with your state’s transport department.', metrics: {} });
    if (v.serviceDueOn && v.serviceDueOn <= addDays(today, 7)) add({ key: `dl_service:${v.id}:${v.serviceDueOn}`, check: 'delivery_fleet', area: 'spending', severity: v.serviceDueOn < today ? 'high' : 'low', title: `${v.name} is due for a service`, summary: `Due ${formatDate(v.serviceDueOn)}.`, suggestion: 'Book it in on a quiet day, and swap the driver into a spare van.', metrics: {} });
  }
  for (const x of d.drivers) {
    if (x.licenceExpiry && x.licenceExpiry <= addDays(today, 30)) add({ key: `dl_licence:${x.id}:${x.licenceExpiry}`, check: 'delivery_licence', area: 'team', severity: x.licenceExpiry < today ? 'high' : 'medium', title: x.licenceExpiry < today ? `${x.name}’s licence has expired` : `${x.name}’s licence expires ${formatDate(x.licenceExpiry)}`, summary: 'They can’t legally drive for you without a current licence.', suggestion: 'Ask them to renew it and update it in their Profile.', metrics: {} });
  }

  // 7. Fines about to be overdue.
  for (const f of d.fines.filter((x) => (x.status === 'new' || x.status === 'nominated') && x.dueOn && x.dueOn <= addDays(today, 7))) {
    add({ key: `dl_fine:${f.id}`, check: 'delivery_fines', area: 'spending', severity: 'high', title: `A ${money(f.amount)} ${f.kind.replace('_', ' ')} fine is due ${formatDate(f.dueOn!)}`, summary: f.employeeId ? `Driver: ${d.drivers.find((x) => x.id === f.employeeId)?.name ?? 'unknown'}.` : 'The driver isn’t known yet.', suggestion: 'Nominate the driver or pay it before the due date, or late fees are added.', metrics: { amount: f.amount } });
  }

  // 8. Profit down a lot on the week before.
  if (fuelNow.revenue > 0 && fuelBefore.revenue > 0 && fuelNow.profit < fuelBefore.profit * 0.7) {
    add({ key: `dl_profit:${week.start}`, check: 'delivery_profit', area: 'finance', severity: 'medium', title: 'Profit dropped last week', summary: `${money(fuelNow.profit)} last week vs ${money(fuelBefore.profit)} the week before (revenue ${money(fuelNow.revenue)}, costs ${money(fuelNow.costs)}).`, suggestion: 'Open Reports to see whether it was fewer drops, more hours or more fuel.', metrics: { now: fuelNow.profit, before: fuelBefore.profit } });
  }
  return out;
}

/** The general checks that fit, plus the delivery ones. */
export function deliveryHealthCheck(general: Insight[], d: DeliveryData, now = new Date()) {
  return [...general.filter((i) => DELIVERY_GENERAL_CHECKS.has(i.check)), ...deliveryInsights(d, now)];
}
