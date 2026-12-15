// NexGain Delivery & Logistics: the data the AI Assistant and the daily health
// check read (last 60 days). Loaded with the owner's own login in the chat (so
// Row Level Security limits it to their business), or with the service key by
// the daily check. Returns null for any business that isn't a delivery business
// (or before the database update has been run).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { DeliveryData } from './delivery.ts';

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const sn = (v: unknown) => (typeof v === 'string' && v ? v : null);

export async function loadDeliveryData(db: SupabaseClient, businessId: string): Promise<DeliveryData | null> {
  const { data: business } = await db.from('businesses').select('system_type').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'delivery') return null;
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const sinceDay = since.slice(0, 10);
  const [settings, employees, drivers, agreements, shifts, parcels, clients, vans, fills, tolls, fines] = await Promise.all([
    db.from('dl_settings').select('*').eq('business_id', businessId).maybeSingle(),
    db.from('employees').select('id, full_name, employment_type').eq('business_id', businessId),
    db.from('dl_drivers').select('employee_id, van_id, licence_expiry').eq('business_id', businessId),
    db.from('dl_pay_agreements').select('employee_id, status, hourly_rate, rate_per_drop, cut_percent, created_at').eq('business_id', businessId),
    db.from('dl_shifts').select('id, employee_id, van_id, started_at, ended_at, breaks, status').eq('business_id', businessId).gte('started_at', since).limit(10000),
    db.from('dl_parcels').select('id, client_id, employee_id, barcode, address, suburb, due_on, status, delivered_at, failed_at, failed_reason').eq('business_id', businessId).gte('due_on', sinceDay).limit(50000),
    db.from('dl_clients').select('id, name, rate_per_drop, rate_per_failed').eq('business_id', businessId),
    db.from('dl_vans').select('id, name, rego, rego_expiry, service_due_on, service_due_km, odometer_km, active').eq('business_id', businessId),
    db.from('dl_fuel_fills').select('id, employee_id, van_id, filled_at, litres, amount').eq('business_id', businessId).gte('filled_at', since).limit(10000),
    db.from('dl_tolls').select('id, employee_id, trip_at, amount, direction, settlement, status').eq('business_id', businessId).gte('trip_at', since).limit(10000),
    db.from('dl_fines').select('id, employee_id, kind, offence_at, amount, due_on, status, paid_by').eq('business_id', businessId).limit(2000),
  ]);
  const err = settings.error ?? employees.error ?? drivers.error ?? agreements.error ?? shifts.error ?? parcels.error;
  if (err) {
    console.warn('delivery data:', err.message);
    return null;
  }
  const rows = (r: { data: unknown }) => (r.data as Row[] | null) ?? [];
  const byEmp = new Map(rows(drivers).map((r) => [s(r.employee_id), r]));
  const st = settings.data as Row | null;
  return {
    businessId,
    maxShiftHours: n(st?.max_shift_hours) ?? 12,
    defaultHourlyRate: n(st?.default_hourly_rate) ?? 32,
    drivers: rows(employees).map((e) => ({
      id: s(e.id),
      name: s(e.full_name),
      kind: e.employment_type === 'Contractor' ? 'subcontractor' : 'employee',
      vanId: sn(byEmp.get(s(e.id))?.van_id),
      licenceExpiry: sn(byEmp.get(s(e.id))?.licence_expiry),
    })),
    agreements: rows(agreements).map((a) => ({ employeeId: s(a.employee_id), status: s(a.status), hourlyRate: n(a.hourly_rate), ratePerDrop: n(a.rate_per_drop), cutPercent: n(a.cut_percent), createdAt: s(a.created_at) })),
    shifts: rows(shifts).map((x) => ({ id: s(x.id), employeeId: s(x.employee_id), vanId: sn(x.van_id), startedAt: s(x.started_at), endedAt: sn(x.ended_at), breaks: Array.isArray(x.breaks) ? (x.breaks as { start: string; end: string | null }[]) : [], status: s(x.status) })),
    parcels: rows(parcels).map((p) => ({ id: s(p.id), clientId: sn(p.client_id), employeeId: sn(p.employee_id), barcode: s(p.barcode), address: s(p.address), suburb: s(p.suburb), dueOn: s(p.due_on), status: s(p.status), deliveredAt: sn(p.delivered_at), failedAt: sn(p.failed_at), failedReason: s(p.failed_reason) })),
    clients: rows(clients).map((c) => ({ id: s(c.id), name: s(c.name), ratePerDrop: n(c.rate_per_drop) ?? 0, ratePerFailed: n(c.rate_per_failed) ?? 0 })),
    vans: rows(vans).map((v) => ({ id: s(v.id), name: s(v.name), rego: s(v.rego), regoExpiry: sn(v.rego_expiry), serviceDueOn: sn(v.service_due_on), serviceDueKm: n(v.service_due_km), odometerKm: n(v.odometer_km), active: v.active !== false })),
    fills: rows(fills).map((f) => ({ id: s(f.id), employeeId: sn(f.employee_id), vanId: sn(f.van_id), filledAt: s(f.filled_at), litres: n(f.litres), amount: n(f.amount) ?? 0 })),
    tolls: rows(tolls).map((t) => ({ id: s(t.id), employeeId: sn(t.employee_id), tripAt: s(t.trip_at), amount: n(t.amount) ?? 0, direction: s(t.direction), settlement: s(t.settlement), status: s(t.status) })),
    fines: rows(fines).map((f) => ({ id: s(f.id), employeeId: sn(f.employee_id), kind: s(f.kind), offenceAt: s(f.offence_at), amount: n(f.amount) ?? 0, dueOn: sn(f.due_on), status: s(f.status), paidBy: s(f.paid_by) })),
  };
}
