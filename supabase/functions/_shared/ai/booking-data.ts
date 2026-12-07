// NexGain Bookings (System 2): loads what the AI Assistant needs for ONE booking
// business (barbers, salons, nails, tattoo...). Runs with the signed-in owner's
// own login, so Row Level Security applies to every read, and every query is
// also filtered to the business's id. Returns null for every other system.
//
// Tables added by later database updates (commission split, chair rent, the
// ABN question) are optional: if one isn't there yet, that part is just empty.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { BookingData } from './booking.ts';

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const s = (v: unknown) => (typeof v === 'string' ? v : '');

/** Reads a table for this business; a missing optional table or column gives no rows (never an error). */
async function read(db: SupabaseClient, table: string, columns: string, businessId: string, extra?: (q: any) => any): Promise<Row[]> {
  let q = db.from(table).select(columns).eq('business_id', businessId);
  if (extra) q = extra(q);
  const { data, error } = await q.limit(10000);
  if (error) {
    console.warn(`Could not read ${table}:`, error.message);
    return [];
  }
  return (data ?? []) as unknown as Row[];
}

const BASE = 'id, staff_id, service_name, price, starts_at, ends_at, status, source, cancelled_by, customer_name, customer_email, customer_phone, deposit_amount, payment_status';
const EXTRA = 'deposit_refunded, deposit_paid_at, cancellation_fee, fee_status';
const SPLIT = 'commission_percent, worker_share, shop_share, tip';

export async function loadBookingData(db: SupabaseClient, businessId: string): Promise<BookingData | null> {
  const { data: business } = await db.from('businesses').select('system_type, timezone, currency').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'bookings') return null;

  // About 13 months back (a year of comparisons) and 3 months ahead (upcoming bookings).
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const until = new Date(Date.now() + 92 * 86_400_000).toISOString();
  const window = (q: any) => q.gte('starts_at', since).lte('starts_at', until).order('starts_at');
  // Newest columns first, dropping ones a database that hasn't been updated yet doesn't have.
  let bookings: Row[] = [];
  for (const columns of [`${BASE}, ${EXTRA}, ${SPLIT}`, `${BASE}, ${EXTRA}`, BASE]) {
    const { data, error } = await window(db.from('bookings').select(columns).eq('business_id', businessId)).limit(10000);
    if (!error) {
      bookings = (data ?? []) as unknown as Row[];
      break;
    }
  }

  const [settings, staff, services, arrangements, rent, settlements, employees] = await Promise.all([
    db.from('booking_settings').select('*').eq('business_id', businessId).maybeSingle().then((r) => (r.data ?? {}) as Row),
    read(db, 'booking_staff', 'id, name, employee_id, is_owner, active', businessId),
    read(db, 'booking_services', 'id, name, price, duration_minutes, active, category', businessId),
    read(db, 'worker_pay_arrangements', 'employee_id, commission_percent, rent_amount, rent_period', businessId),
    read(db, 'rent_charges', 'id, employee_id, period_start, period_end, due_date, amount, status, paid_at', businessId),
    read(db, 'commission_settlements', 'employee_id, week_start, week_end, direction, amount, settled_at', businessId),
    read(db, 'employees', 'id, full_name, employment_type, has_abn, deleted_at', businessId).then(async (r) =>
      // has_abn comes with the ABN update; without it, read the rest.
      r.length ? r : read(db, 'employees', 'id, full_name, employment_type, deleted_at', businessId),
    ),
  ]);

  return {
    timeZone: s(business.timezone) || 'Australia/Brisbane',
    currency: (s(business.currency) || 'AUD').slice(0, 3).toUpperCase(),
    defaultCommissionPercent: n(settings.default_commission_percent),
    paymentCollector: settings.payment_collector === 'worker' ? 'worker' : 'shop',
    staff: staff.map((r) => ({ id: s(r.id), name: s(r.name), employeeId: (r.employee_id as string | null) ?? null, isOwner: r.is_owner === true, active: r.active !== false })),
    workers: employees.map((r) => ({
      id: s(r.id),
      name: s(r.full_name).trim(),
      type: s(r.employment_type),
      hasAbn: typeof r.has_abn === 'boolean' ? r.has_abn : null,
      left: !!r.deleted_at,
    })),
    services: services.map((r) => ({ id: s(r.id), name: s(r.name), price: n(r.price), minutes: n(r.duration_minutes) ?? 0, active: r.active !== false, category: s(r.category) })),
    arrangements: arrangements.map((r) => ({ employeeId: s(r.employee_id), commissionPercent: n(r.commission_percent), rentAmount: n(r.rent_amount), rentPeriod: s(r.rent_period) || null })),
    rent: rent.map((r) => ({ employeeId: s(r.employee_id), periodStart: s(r.period_start), periodEnd: s(r.period_end), dueDate: s(r.due_date), amount: n(r.amount) ?? 0, status: s(r.status), paidAt: (r.paid_at as string | null) ?? null })),
    settlements: settlements.map((r) => ({ employeeId: s(r.employee_id), weekStart: s(r.week_start), weekEnd: s(r.week_end), direction: s(r.direction), amount: n(r.amount) ?? 0 })),
    bookings: bookings.map((r) => ({
      id: s(r.id),
      staffId: s(r.staff_id),
      service: s(r.service_name),
      price: n(r.price) ?? 0,
      startsAt: s(r.starts_at),
      endsAt: s(r.ends_at),
      status: s(r.status) as BookingData['bookings'][number]['status'],
      source: s(r.source),
      cancelledBy: (r.cancelled_by as string | null) ?? null,
      customer: s(r.customer_name),
      customerKey: (s(r.customer_email) || s(r.customer_phone).replace(/\D/g, '') || s(r.customer_name)).toLowerCase(),
      deposit: n(r.deposit_amount) ?? 0,
      depositStatus: s(r.payment_status) || 'none',
      depositRefunded: n(r.deposit_refunded) ?? 0,
      depositPaidAt: (r.deposit_paid_at as string | null) ?? null,
      cancellationFee: n(r.cancellation_fee) ?? 0,
      feeStatus: s(r.fee_status) || 'none',
      commissionPercent: n(r.commission_percent),
      workerShare: n(r.worker_share),
      shopShare: n(r.shop_share),
      tip: n(r.tip) ?? 0,
    })),
  };
}
