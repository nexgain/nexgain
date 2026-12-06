// NexGain Bookings (System 2): what the AI Assistant can look up for a booking
// business (barbers, hair and beauty salons, nails, tattoo, massage...).
//
//   Revenue   = the price of every booking that happened (completed, or booked
//               and its time has passed), the same as the app's dashboard,
//               plus paid invoices. Chair renters' bookings are NOT the shop's
//               revenue (their clients pay them); the shop gets their rent.
//   Commission= each completed booking saves the worker's share and the shop's
//               share (see 20261217000000_booking_pay_arrangements.sql).
// Dates are in the business's own time zone. Pure functions (no database):
// booking-data.ts loads the data.
import { addDays, dateKeyOf, formatDate, inRange, previousPeriod, resolvePeriod, startOfWeek, todayKey, type DateRange } from './dates.ts';
import { contractorsPaidIn } from './tools.ts';
import type { ActionCard, BusinessSnapshot, DateKey, ResultCard } from './types.ts';

export type BookingData = {
  timeZone: string;
  currency: string;
  /** The worker's % by default (null = not set). */
  defaultCommissionPercent: number | null;
  paymentCollector: 'shop' | 'worker';
  staff: { id: string; name: string; employeeId: string | null; isOwner: boolean; active: boolean }[];
  workers: { id: string; name: string; type: string; hasAbn: boolean | null; left: boolean }[];
  services: { id: string; name: string; price: number | null; minutes: number; active: boolean; category: string }[];
  arrangements: { employeeId: string; commissionPercent: number | null; rentAmount: number | null; rentPeriod: string | null }[];
  rent: { employeeId: string; periodStart: string; periodEnd: string; dueDate: string; amount: number; status: string; paidAt: string | null }[];
  settlements: { employeeId: string; weekStart: string; weekEnd: string; direction: string; amount: number }[];
  bookings: {
    id: string;
    staffId: string;
    service: string;
    price: number;
    startsAt: string;
    endsAt: string;
    status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
    source: string;
    cancelledBy: string | null;
    customer: string;
    /** Email, phone or name: to tell new and returning customers apart. */
    customerKey: string;
    deposit: number;
    depositStatus: string;
    depositRefunded: number;
    depositPaidAt: string | null;
    cancellationFee: number;
    feeStatus: string;
    commissionPercent: number | null;
    workerShare: number | null;
    shopShare: number | null;
    tip: number;
  }[];
};

export const BOOKING_PROMPT = `This business is an appointment business (NexGain Bookings), e.g. a barber, hair or beauty salon, nail bar, tattoo studio or massage clinic. Clients book appointments with a staff member for a service. It is not a trades business: never talk about jobs, job sites or quotes unless a tool returns them.
- Revenue = the price of every appointment that happened, plus any paid invoices. NEVER say revenue is $0 because there are no paid invoices. For revenue, takings, profit, costs or "how am I going", ALWAYS use booking_money (not get_revenue_and_profit).
- Appointments: use booking_appointments for anything about bookings on a day or in a period ("how many bookings tomorrow", "who's booked in today", "what's on Saturday", a client's bookings, a staff member's bookings). For tomorrow, pass the exact date as the period (YYYY-MM-DD..YYYY-MM-DD) or "tomorrow".
- Use booking_stats for no-shows, cancellations, best or most popular services, busiest days and times, revenue per staff member, and new vs returning clients. Use booking_services for the service list and prices.
- Workers can be on wages (employees), on commission (they keep a % of each service; the shop keeps the rest), or chair renters (they pay the shop rent and keep everything they earn). Use booking_commission for commission (each worker's share, the shop's share, who owes who, settled weeks) and booking_chair_rent for rent owed, paid and overdue. Commission workers and chair renters on their own ABN are not in payroll.
- Staff, the roster, hours and payroll use the usual team and payroll tools.
- Changes: you can't change bookings, prices or settings. Tell the owner where to do it in the app (e.g. "Open the booking and tap Move", "Bookings Settings > Commission").`;

const PERIOD = {
  type: 'string',
  description:
    'A period: today, tomorrow, yesterday, this_week, next_7_days, last_week, this_month, last_month, last_30_days, this_year, last_year, this_financial_year, "month:YYYY-MM", "since:YYYY-MM-DD" or "YYYY-MM-DD..YYYY-MM-DD" (a single day: the same date twice).',
};

export const BOOKING_TOOL_DEFINITIONS = [
  {
    name: 'booking_money',
    description:
      'Revenue from appointments (and paid invoices), deposits and cancellation fees taken, chair rent received, costs (wages + super from payroll, commission owed to commission workers on an ABN, contractors, expenses) and profit for a period, compared with the period before. Use for revenue, takings, profit or "how am I going".',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'booking_appointments',
    description:
      'The appointments in a period (past or upcoming): how many, by status (booked, completed, cancelled, no-show), and the list (date, time, client, service, staff member, price, deposit). Optionally only one staff member, client or status.',
    input_schema: {
      type: 'object',
      properties: {
        period: PERIOD,
        staff: { type: 'string', description: 'A staff member name (partial is fine).' },
        client: { type: 'string', description: 'A client name (partial is fine).' },
        status: { type: 'string', enum: ['booked', 'completed', 'cancelled', 'no_show', 'all'] },
        limit: { type: 'integer', description: 'Max appointments listed (default 30).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'booking_stats',
    description:
      'For a period: completed appointments, no-shows and cancellations (and their rates), the best services (by revenue and by count), revenue and appointments per staff member, the busiest days and hours, average price, and new vs returning clients, compared with the period before.',
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'booking_commission',
    description:
      "Commission workers for a week or period: each worker's split, total from their completed bookings, their share, the shop's share, tips, who owes who (depends on who collects the client payments), whether they're on an ABN or paid through payroll, and whether the week is settled. Default this_week.",
    input_schema: { type: 'object', properties: { period: PERIOD, worker: { type: 'string', description: 'A worker name (partial is fine).' } }, additionalProperties: false },
  },
  {
    name: 'booking_chair_rent',
    description: "Chair renters: each renter's rent and how often, what's owed now, what's overdue, the next rent due, and rent paid in a period.",
    input_schema: { type: 'object', properties: { period: PERIOD }, additionalProperties: false },
  },
  {
    name: 'booking_services',
    description: 'The services offered: name, price, how long it takes, and how many were booked in the last 30 days.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
] as const;

// ---------------------------------------------------------------------------
// Dates in the business's own time zone
// ---------------------------------------------------------------------------

/** The local date of a moment in a time zone, "YYYY-MM-DD". */
export function localDay(iso: string | Date, timeZone: string): DateKey {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone });
}
const localHour = (iso: string, timeZone: string) => Number(new Date(iso).toLocaleString('en-GB', { timeZone, hour: '2-digit', hour12: false }).slice(0, 2)) % 24;
const localTime = (iso: string, timeZone: string) => new Date(iso).toLocaleTimeString('en-AU', { timeZone, hour: 'numeric', minute: '2-digit' });

/**
 * The shared period helpers work in Brisbane time; this moves "now" so that
 * "today" there is today in the business's own time zone.
 */
export function shiftedNow(now: Date, timeZone: string) {
  const local = localDay(now, timeZone);
  const brisbane = todayKey(now);
  return local === brisbane ? now : new Date(now.getTime() + (local > brisbane ? 1 : -1) * 86_400_000);
}

type Range = Pick<DateRange, 'start' | 'end'> & { label: string };

/** A period, including the booking-only "tomorrow" and "next_7_days". */
function periodOf(input: unknown, now: Date, fallback: string): Range | { error: string } {
  const p = (typeof input === 'string' && input.trim() ? input.trim().toLowerCase() : fallback);
  const today = todayKey(now);
  if (p === 'tomorrow') return { start: addDays(today, 1), end: addDays(today, 2), label: `tomorrow (${formatDate(addDays(today, 1))})` };
  if (p === 'next_7_days') return { start: today, end: addDays(today, 7), label: 'the next 7 days' };
  // "this_week" means the whole week, including days still to come.
  if (p === 'this_week') {
    const week = startOfWeek(today);
    return { start: week, end: addDays(week, 7), label: `this week (${formatDate(week)} – ${formatDate(addDays(week, 6))})` };
  }
  const range = resolvePeriod(p, now);
  return range ?? { error: `I don't understand the period "${p}".` };
}

// ---------------------------------------------------------------------------
// The numbers
// ---------------------------------------------------------------------------

const round = (n: number) => Math.round(n * 100) / 100;
const pctChange = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const has = (text: string, q: string) => text.toLowerCase().includes(q.toLowerCase());
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STATUS_WORD: Record<string, string> = { confirmed: 'booked', completed: 'completed', cancelled: 'cancelled', no_show: 'no-show' };

type B = BookingData['bookings'][number];

/** Happened and counts as revenue: completed, or booked and its time has passed (as the app's dashboard). */
const earned = (b: B, now: Date) => b.status === 'completed' || (b.status === 'confirmed' && Date.parse(b.endsAt) <= now.getTime());

function staffName(d: BookingData, staffId: string) {
  return d.staff.find((s) => s.id === staffId)?.name ?? 'Unknown';
}
function workerOf(d: BookingData, staffId: string) {
  const st = d.staff.find((s) => s.id === staffId);
  return st?.employeeId ? d.workers.find((w) => w.id === st.employeeId) ?? null : null;
}
const isRenterBooking = (d: BookingData, b: B) => workerOf(d, b.staffId)?.type === 'Chair renter';

function bookingsIn(d: BookingData, r: Pick<DateRange, 'start' | 'end'>) {
  return d.bookings.filter((b) => inRange(localDay(b.startsAt, d.timeZone), r));
}

export function moneyFor(d: BookingData, s: BusinessSnapshot, r: Range, now: Date) {
  const list = bookingsIn(d, r);
  const happened = list.filter((b) => earned(b, now));
  const shop = happened.filter((b) => !isRenterBooking(d, b));
  const revenueBookings = round(shop.reduce((t, b) => t + b.price, 0));
  const revenueInvoices = round(s.invoices.filter((i) => i.status === 'Paid' && i.paidAt && inRange(dateKeyOf(i.paidAt), r)).reduce((t, i) => t + i.total, 0));
  const deposits = round(
    d.bookings.filter((b) => b.depositStatus === 'paid' && b.depositPaidAt && inRange(localDay(b.depositPaidAt, d.timeZone), r) && !isRenterBooking(d, b)).reduce((t, b) => t + b.deposit - b.depositRefunded, 0),
  );
  const fees = round(list.filter((b) => b.feeStatus === 'charged').reduce((t, b) => t + b.cancellationFee, 0));
  const rentReceived = round(d.rent.filter((c) => c.status === 'paid' && inRange(c.dueDate, r)).reduce((t, c) => t + c.amount, 0));
  const wages = round(s.payslips.filter((p) => inRange(p.payDate ?? p.periodEnd, r)).reduce((t, p) => t + p.gross + p.super, 0));
  // Commission workers on their own ABN are paid their share (not through payroll).
  const commissionToWorkers = round(
    happened
      .filter((b) => b.status === 'completed' && b.workerShare != null)
      .filter((b) => {
        const w = workerOf(d, b.staffId);
        return w?.type === 'Commission' && w.hasAbn === true;
      })
      .reduce((t, b) => t + (b.workerShare ?? 0) + b.tip, 0),
  );
  const contractors = contractorsPaidIn(s.contractorInvoices, r);
  const expenses = round(s.expenses.filter((e) => inRange(e.date, r)).reduce((t, e) => t + e.amount, 0));
  const revenue = round(revenueBookings + revenueInvoices + fees + rentReceived);
  const costs = round(wages + commissionToWorkers + contractors + expenses);
  return {
    revenue_total: revenue,
    revenue_from_appointments: revenueBookings,
    appointments: shop.length,
    average_price: shop.length ? round(revenueBookings / shop.length) : 0,
    revenue_from_paid_invoices: revenueInvoices,
    cancellation_fees_charged: fees,
    chair_rent_received: rentReceived,
    deposits_taken: deposits,
    costs: { wages_and_super: wages, commission_to_workers_on_abn: commissionToWorkers, contractors, expenses, total: costs },
    profit: round(revenue - costs),
  };
}

function statsFor(d: BookingData, r: Range, now: Date) {
  const list = bookingsIn(d, r);
  const happened = list.filter((b) => earned(b, now));
  const noShows = list.filter((b) => b.status === 'no_show');
  const cancelled = list.filter((b) => b.status === 'cancelled');
  const due = happened.length + noShows.length;
  const byService = new Map<string, { count: number; revenue: number }>();
  const byStaff = new Map<string, { count: number; revenue: number }>();
  const byDay = new Map<string, number>();
  const byHour = new Map<number, number>();
  for (const b of happened) {
    const sv = byService.get(b.service) ?? { count: 0, revenue: 0 };
    sv.count++;
    sv.revenue += b.price;
    byService.set(b.service, sv);
    const name = staffName(d, b.staffId);
    const st = byStaff.get(name) ?? { count: 0, revenue: 0 };
    st.count++;
    st.revenue += b.price;
    byStaff.set(name, st);
    const day = WEEKDAYS[new Date(`${localDay(b.startsAt, d.timeZone)}T00:00:00Z`).getUTCDay()];
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
    const h = localHour(b.startsAt, d.timeZone);
    byHour.set(h, (byHour.get(h) ?? 0) + 1);
  }
  // Returning = they had an appointment before this period.
  const before = new Set(d.bookings.filter((b) => localDay(b.startsAt, d.timeZone) < r.start && b.status !== 'cancelled').map((b) => b.customerKey));
  const clients = new Set(happened.map((b) => b.customerKey));
  const returning = [...clients].filter((c) => before.has(c)).length;
  const top = <T,>(m: Map<T, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const hourText = (h: number | null) => (h === null ? null : `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`);
  return {
    appointments_happened: happened.length,
    revenue: round(happened.reduce((t, b) => t + b.price, 0)),
    average_price: happened.length ? round(happened.reduce((t, b) => t + b.price, 0) / happened.length) : 0,
    no_shows: noShows.length,
    no_show_rate_percent: due ? Math.round((noShows.length / due) * 100) : 0,
    cancellations: cancelled.length,
    cancelled_by_client: cancelled.filter((b) => b.cancelledBy === 'customer').length,
    cancelled_by_business: cancelled.filter((b) => b.cancelledBy === 'business').length,
    services_by_revenue: [...byService.entries()].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 10).map(([name, v]) => ({ name, appointments: v.count, revenue: round(v.revenue) })),
    most_booked_service: [...byService.entries()].sort((a, b) => b[1].count - a[1].count)[0]?.[0] ?? null,
    by_staff: [...byStaff.entries()].sort((a, b) => b[1].revenue - a[1].revenue).map(([name, v]) => ({ name, appointments: v.count, revenue: round(v.revenue) })),
    busiest_day: top(byDay),
    busiest_hour: hourText(top(byHour)),
    clients: clients.size,
    new_clients: clients.size - returning,
    returning_clients: returning,
  };
}

function commissionFor(d: BookingData, r: Range, now: Date, who: string | null) {
  const workers = d.workers.filter((w) => w.type === 'Commission' && !w.left && (!who || has(w.name, who)));
  return workers.map((w) => {
    const st = d.staff.find((s) => s.employeeId === w.id);
    const done = bookingsIn(d, r).filter((b) => b.staffId === st?.id && b.status === 'completed' && b.workerShare != null);
    const sales = round(done.reduce((t, b) => t + b.price, 0));
    const share = round(done.reduce((t, b) => t + (b.workerShare ?? 0), 0));
    const shopShare = round(done.reduce((t, b) => t + (b.shopShare ?? 0), 0));
    const tips = round(done.reduce((t, b) => t + b.tip, 0));
    const depositsToShop = round(done.reduce((t, b) => t + (b.depositStatus === 'paid' ? b.deposit - b.depositRefunded : 0), 0));
    const own = d.arrangements.find((a) => a.employeeId === w.id)?.commissionPercent ?? null;
    const pct = own ?? d.defaultCommissionPercent;
    let owes: { who_owes: string; amount: number };
    if (w.hasAbn === false) owes = { who_owes: 'paid through payroll (an employee)', amount: round(share + tips) };
    else if (d.paymentCollector === 'shop') owes = { who_owes: `the shop owes ${w.name}`, amount: round(share + tips) };
    else {
      const net = round(shopShare - depositsToShop);
      owes = net >= 0 ? { who_owes: `${w.name} owes the shop`, amount: net } : { who_owes: `the shop owes ${w.name}`, amount: -net };
    }
    const settled = d.settlements.find((x) => x.employeeId === w.id && x.weekStart === r.start);
    return {
      name: w.name,
      on_abn: w.hasAbn,
      split: pct == null ? 'not set' : `${pct}% to them, ${round(100 - pct)}% to the shop${own == null ? ' (the default)' : ''}`,
      completed_bookings: done.length,
      total_from_bookings: sales,
      worker_share: share,
      shop_share: shopShare,
      tips,
      ...owes,
      settled: settled ? `yes (${settled.amount})` : 'no',
    };
  });
}

function rentFor(d: BookingData, r: Range | null, today: DateKey) {
  return d.workers
    .filter((w) => w.type === 'Chair renter' && !w.left)
    .map((w) => {
      const arr = d.arrangements.find((a) => a.employeeId === w.id);
      const mine = d.rent.filter((c) => c.employeeId === w.id);
      const unpaid = mine.filter((c) => c.status === 'unpaid').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      const overdue = unpaid.filter((c) => c.dueDate < today);
      const dueNow = unpaid.filter((c) => c.dueDate <= today);
      const next = unpaid.find((c) => c.dueDate >= today);
      return {
        name: w.name,
        on_abn: w.hasAbn,
        rent: arr?.rentAmount != null && arr.rentPeriod ? `${arr.rentAmount} ${arr.rentPeriod}` : 'not set',
        owed_now: round(dueNow.reduce((t, c) => t + c.amount, 0)),
        overdue: round(overdue.reduce((t, c) => t + c.amount, 0)),
        overdue_count: overdue.length,
        next_due: next ? { date: next.dueDate, amount: next.amount } : null,
        ...(r ? { paid_in_period: round(mine.filter((c) => c.status === 'paid' && inRange(c.dueDate, r)).reduce((t, c) => t + c.amount, 0)) } : {}),
      };
    });
}

// ---------------------------------------------------------------------------
// Running a lookup
// ---------------------------------------------------------------------------

export function runBookingTool(d: BookingData, s: BusinessSnapshot, name: string, input: Record<string, unknown>, realNow = new Date()): { result: unknown; cards?: ResultCard[]; actions?: ActionCard[] } {
  const now = shiftedNow(realNow, d.timeZone);
  const today = todayKey(now);
  switch (name) {
    case 'booking_money': {
      const r = periodOf(input.period, now, 'this_month');
      if ('error' in r) return { result: r };
      const before = previousPeriod(r as DateRange);
      const nowFigures = moneyFor(d, s, r, realNow);
      const prev = moneyFor(d, s, before, realNow);
      return {
        result: {
          period: r.label,
          currency: d.currency,
          ...nowFigures,
          compared_with: { period: before.label, revenue_total: prev.revenue_total, profit: prev.profit, revenue_change_percent: pctChange(nowFigures.revenue_total, prev.revenue_total) },
          note: "Revenue = appointments that happened (completed, or booked and the time has passed) + paid invoices + cancellation fees + chair rent received. Chair renters' own appointments aren't the shop's revenue. Deposits are part of the appointment price (not extra).",
        },
      };
    }
    case 'booking_appointments': {
      const r = periodOf(input.period, now, 'today');
      if ('error' in r) return { result: r };
      const staffQ = typeof input.staff === 'string' ? input.staff : null;
      const clientQ = typeof input.client === 'string' ? input.client : null;
      const status = typeof input.status === 'string' ? input.status : 'all';
      const wanted = status === 'booked' ? 'confirmed' : status;
      const list = bookingsIn(d, r)
        .filter((b) => !staffQ || has(staffName(d, b.staffId), staffQ))
        .filter((b) => !clientQ || has(b.customer, clientQ))
        .filter((b) => wanted === 'all' || b.status === wanted);
      const count = (st: string) => list.filter((b) => b.status === st).length;
      const limit = Math.min(Math.max(Number(input.limit) || 30, 1), 100);
      return {
        result: {
          period: r.label,
          total: list.length,
          booked: count('confirmed'),
          completed: count('completed'),
          cancelled: count('cancelled'),
          no_shows: count('no_show'),
          not_cancelled: list.length - count('cancelled'),
          appointments: list.slice(0, limit).map((b) => ({
            date: localDay(b.startsAt, d.timeZone),
            time: localTime(b.startsAt, d.timeZone),
            client: b.customer,
            service: b.service,
            staff: staffName(d, b.staffId),
            status: STATUS_WORD[b.status] ?? b.status,
            price: b.price,
            deposit: b.deposit > 0 ? `${b.deposit} (${b.depositStatus})` : 'none',
            online: b.source === 'online',
          })),
          ...(list.length > limit ? { more_not_listed: list.length - limit } : {}),
        },
      };
    }
    case 'booking_stats': {
      const r = periodOf(input.period, now, 'this_month');
      if ('error' in r) return { result: r };
      const before = previousPeriod(r as DateRange);
      const a = statsFor(d, r, realNow);
      const b = statsFor(d, before, realNow);
      return {
        result: {
          period: r.label,
          ...a,
          compared_with: { period: before.label, appointments_happened: b.appointments_happened, revenue: b.revenue, no_shows: b.no_shows, cancellations: b.cancellations, revenue_change_percent: pctChange(a.revenue, b.revenue) },
        },
      };
    }
    case 'booking_commission': {
      const r = periodOf(input.period, now, 'this_week');
      if ('error' in r) return { result: r };
      const who = typeof input.worker === 'string' && input.worker.trim() ? input.worker.trim() : null;
      const workers = commissionFor(d, r, realNow, who);
      return {
        result: {
          period: r.label,
          default_split: d.defaultCommissionPercent == null ? 'not set' : `${d.defaultCommissionPercent}% to the worker, ${round(100 - d.defaultCommissionPercent)}% to the shop`,
          who_collects_client_payments: d.paymentCollector === 'shop' ? 'the shop (it pays the worker their share)' : 'the worker (they pay the shop its share)',
          workers,
          ...(workers.length === 0 ? { note: 'No commission workers found.' } : {}),
        },
      };
    }
    case 'booking_chair_rent': {
      const r = input.period ? periodOf(input.period, now, 'this_month') : null;
      if (r && 'error' in r) return { result: r };
      const renters = rentFor(d, r, today);
      return {
        result: {
          ...(r ? { period: r.label } : {}),
          renters,
          total_owed_now: round(renters.reduce((t, x) => t + x.owed_now, 0)),
          total_overdue: round(renters.reduce((t, x) => t + x.overdue, 0)),
          ...(renters.length === 0 ? { note: 'No chair renters found.' } : {}),
        },
      };
    }
    case 'booking_services': {
      const month = { start: addDays(today, -29), end: addDays(today, 1) };
      const recent = bookingsIn(d, month).filter((b) => earned(b, realNow));
      return {
        result: {
          services: d.services
            .filter((sv) => sv.active)
            .map((sv) => ({ name: sv.name, price: sv.price, minutes: sv.minutes, category: sv.category || null, booked_last_30_days: recent.filter((b) => b.service === sv.name).length })),
        },
      };
    }
    default:
      return { result: { error: `Unknown lookup ${name}.` } };
  }
}
