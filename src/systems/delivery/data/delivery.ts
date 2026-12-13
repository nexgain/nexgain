// NexGain Delivery & Logistics (System 7): loading, live updates and saving.
// Everything is stored in Supabase (supabase/migrations/20261230000000_delivery.sql).
// Row level security does the sharing: an owner loads their whole company, a
// driver loads only their own shifts, parcels, fuel, tolls and agreements.
//
// Until the owner adds a real van, driver or parcel, useDelivery() shows
// sample data (src/systems/delivery/data/sample.ts) so every screen has
// something to show. Saving is blocked on sample items.
import { useEffect } from 'react';

import { businessStore, useBusiness } from '@/data/business';
import { todayKey } from '@/data/business-time';
import { currentEmployeeStore, useCurrentEmployee } from '@/data/current-employee';
import { employeesStore, useEmployees, type Employee } from '@/data/employees';
import { createStore } from '@/data/store';
import { systemOf } from '@/data/systems';
import type { SignupData } from '@/components/signup/types';
import { supabase } from '@/lib/supabase';

import { parseAmount, parsePercentText } from './numbers';
import type { AgreementDraft } from './pay-logic';
import { isSampleId, sampleDelivery } from './sample';
import {
  DEFAULT_DL_SETTINGS,
  EMPTY_DELIVERY,
  type CheckItem,
  type Client,
  type DeliveryData,
  type DlSettings,
  type Driver,
  type Fine,
  type FuelCard,
  type FuelFill,
  type Inbound,
  type Incident,
  type Parcel,
  type ParcelStatus,
  type PayAgreement,
  type Run,
  type Shift,
  type ShiftBreak,
  type Toll,
  type Van,
} from './types';

// ---------------------------------------------------------------------------
// Rows (the database's snake_case) -> app shapes
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const sn = (v: unknown) => (typeof v === 'string' && v ? v : null);
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const n0 = (v: unknown) => Number(v ?? 0) || 0;

const toSettings = (r: Row | null): DlSettings =>
  r
    ? {
        depotAddress: s(r.depot_address),
        depotLat: n(r.depot_lat),
        depotLng: n(r.depot_lng),
        defaultHourlyRate: n0(r.default_hourly_rate),
        defaultRatePerDrop: n0(r.default_rate_per_drop),
        defaultSubbieCut: n0(r.default_subbie_cut),
        defaultFuelPaidBy: r.default_fuel_paid_by === 'driver' ? 'driver' : 'business',
        checklist: Array.isArray(r.checklist) && r.checklist.length ? (r.checklist as string[]) : DEFAULT_DL_SETTINGS.checklist,
        maxShiftHours: n0(r.max_shift_hours) || 12,
        showSample: r.show_sample !== false,
      }
    : DEFAULT_DL_SETTINGS;

const toVan = (r: Row): Van => ({
  id: s(r.id),
  name: s(r.name),
  rego: s(r.rego),
  makeModel: s(r.make_model),
  regoExpiry: sn(r.rego_expiry),
  serviceDueOn: sn(r.service_due_on),
  serviceDueKm: n(r.service_due_km),
  odometerKm: n(r.odometer_km),
  etagNumber: s(r.etag_number),
  tankLitres: n(r.tank_litres),
  active: r.active !== false,
  notes: s(r.notes),
});

const toAgreement = (r: Row): PayAgreement => ({
  id: s(r.id),
  employeeId: s(r.employee_id),
  kind: r.kind === 'subcontractor' ? 'subcontractor' : 'employee',
  hourlyRate: n(r.hourly_rate),
  ratePerDrop: n(r.rate_per_drop),
  cutPercent: n(r.cut_percent),
  fuelPaidBy: r.fuel_paid_by === 'driver' ? 'driver' : 'business',
  tollsPaidBy: r.tolls_paid_by === 'driver' ? 'driver' : 'business',
  finesPaidBy: r.fines_paid_by === 'business' ? 'business' : 'driver',
  notes: s(r.notes),
  status: (r.status as PayAgreement['status']) ?? 'sent',
  declineReason: s(r.decline_reason),
  respondedAt: sn(r.responded_at),
  createdAt: s(r.created_at),
});

const toShift = (r: Row): Shift => ({
  id: s(r.id),
  employeeId: s(r.employee_id),
  vanId: sn(r.van_id),
  startedAt: s(r.started_at),
  endedAt: sn(r.ended_at),
  startLat: n(r.start_lat),
  startLng: n(r.start_lng),
  endLat: n(r.end_lat),
  endLng: n(r.end_lng),
  breaks: Array.isArray(r.breaks) ? (r.breaks as ShiftBreak[]) : [],
  status: (r.status as Shift['status']) ?? 'open',
  ownerEdited: r.owner_edited === true,
  editNote: s(r.edit_note),
});

const toClient = (r: Row): Client => ({
  id: s(r.id),
  name: s(r.name),
  contactName: s(r.contact_name),
  phone: s(r.phone),
  email: s(r.email),
  ratePerDrop: n0(r.rate_per_drop),
  ratePerFailed: n0(r.rate_per_failed),
  notes: s(r.notes),
  active: r.active !== false,
});

const toInbound = (r: Row): Inbound => ({
  id: s(r.id),
  clientId: sn(r.client_id),
  expectedOn: s(r.expected_on),
  expectedTime: s(r.expected_time),
  reference: s(r.reference),
  parcelCount: n0(r.parcel_count),
  status: (r.status as Inbound['status']) ?? 'expected',
  arrivedAt: sn(r.arrived_at),
  notes: s(r.notes),
});

const toRun = (r: Row): Run => ({
  id: s(r.id),
  runDate: s(r.run_date),
  employeeId: sn(r.employee_id),
  vanId: sn(r.van_id),
  name: s(r.name),
  status: (r.status as Run['status']) ?? 'planned',
  startedAt: sn(r.started_at),
  finishedAt: sn(r.finished_at),
  eodAt: sn(r.eod_at),
  eodReturned: n(r.eod_returned),
  eodNotes: s(r.eod_notes),
});

export const toParcel = (r: Row): Parcel => ({
  id: s(r.id),
  manifestId: sn(r.manifest_id),
  clientId: sn(r.client_id),
  runId: sn(r.run_id),
  employeeId: sn(r.employee_id),
  barcode: s(r.barcode),
  senderName: s(r.sender_name),
  recipientName: s(r.recipient_name),
  recipientPhone: s(r.recipient_phone),
  address: s(r.address),
  suburb: s(r.suburb),
  postcode: s(r.postcode),
  lat: n(r.lat),
  lng: n(r.lng),
  notes: s(r.notes),
  dueOn: s(r.due_on),
  status: (r.status as ParcelStatus) ?? 'expected',
  stopOrder: n(r.stop_order),
  loadedAt: sn(r.loaded_at),
  deliveredAt: sn(r.delivered_at),
  proofPhotoPath: sn(r.proof_photo_path),
  proofName: s(r.proof_name),
  failedAt: sn(r.failed_at),
  failedReason: s(r.failed_reason),
  failedPhotoPath: sn(r.failed_photo_path),
  returnedAt: sn(r.returned_at),
  smsSentAt: sn(r.sms_sent_at),
});

const toFuelCard = (r: Row): FuelCard => ({
  id: s(r.id),
  employeeId: sn(r.employee_id),
  vanId: sn(r.van_id),
  provider: s(r.provider),
  last4: s(r.last4),
  expiry: s(r.expiry),
  dailyLimit: n(r.daily_limit),
  weeklyLimit: n(r.weekly_limit),
  addedBy: r.added_by === 'driver' ? 'driver' : 'owner',
  active: r.active !== false,
});

const toFill = (r: Row): FuelFill => ({
  id: s(r.id),
  cardId: sn(r.card_id),
  employeeId: sn(r.employee_id),
  vanId: sn(r.van_id),
  filledAt: s(r.filled_at),
  litres: n(r.litres),
  amount: n0(r.amount),
  station: s(r.station),
  fuelType: s(r.fuel_type),
  odometerKm: n(r.odometer_km),
  receiptPath: sn(r.receipt_path),
  source: (r.source as FuelFill['source']) ?? 'manual',
  paidWith: r.paid_with === 'driver' ? 'driver' : 'card',
});

const toToll = (r: Row): Toll => ({
  id: s(r.id),
  employeeId: sn(r.employee_id),
  vanId: sn(r.van_id),
  direction: r.direction === 'reimburse_driver' ? 'reimburse_driver' : 'charge_driver',
  tripAt: s(r.trip_at),
  road: s(r.road),
  amount: n0(r.amount),
  tagOrPlate: s(r.tag_or_plate),
  reference: s(r.reference),
  source: (r.source as Toll['source']) ?? 'manual',
  settlement: (r.settlement as Toll['settlement']) ?? 'deduct',
  status: r.status === 'settled' ? 'settled' : 'open',
  invoiceId: sn(r.invoice_id),
});

const toFine = (r: Row): Fine => ({
  id: s(r.id),
  employeeId: sn(r.employee_id),
  vanId: sn(r.van_id),
  kind: (r.kind as Fine['kind']) ?? 'other',
  offenceAt: s(r.offence_at),
  location: s(r.location),
  amount: n0(r.amount),
  reference: s(r.reference),
  dueOn: sn(r.due_on),
  status: (r.status as Fine['status']) ?? 'new',
  paidBy: r.paid_by === 'business' ? 'business' : 'driver',
  notes: s(r.notes),
});

const toIncident = (r: Row): Incident => ({
  id: s(r.id),
  employeeId: sn(r.employee_id),
  vanId: sn(r.van_id),
  parcelId: sn(r.parcel_id),
  kind: (r.kind as Incident['kind']) ?? 'other',
  happenedAt: s(r.happened_at),
  description: s(r.description),
  photoPaths: Array.isArray(r.photo_paths) ? (r.photo_paths as string[]) : [],
  status: r.status === 'closed' ? 'closed' : 'open',
  resolution: s(r.resolution),
});

type DriverRow = { employee_id: string; licence_number: string; licence_class: string; licence_expiry: string | null; etag_provider: string; etag_number: string; van_id: string | null };

/** Every employee of a delivery business is a driver; their driver details come from dl_drivers. */
export function toDrivers(employees: Employee[], rows: DriverRow[]): Driver[] {
  const byId = new Map(rows.map((r) => [r.employee_id, r]));
  return employees
    .filter((e) => e.status !== 'inactive')
    .map((e) => {
      const r = byId.get(e.id);
      return {
        employeeId: e.id,
        name: `${e.firstName} ${e.lastName}`.trim() || e.email,
        phone: e.phone,
        email: e.email,
        kind: e.employmentType === 'Contractor' ? 'subcontractor' : 'employee',
        licenceNumber: r?.licence_number ?? '',
        licenceClass: r?.licence_class ?? '',
        licenceExpiry: r?.licence_expiry ?? null,
        etagProvider: r?.etag_provider ?? '',
        etagNumber: r?.etag_number ?? '',
        vanId: r?.van_id ?? null,
      } satisfies Driver;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

type Raw = Omit<DeliveryData, 'drivers' | 'sample'> & { driverRows: DriverRow[] };
const EMPTY_RAW: Raw = { ...EMPTY_DELIVERY, driverRows: [] };
export const deliveryStore = createStore<Raw>(EMPTY_RAW);

const businessId = () => businessStore.get()?.id ?? currentEmployeeStore.get()?.businessId ?? null;
const myEmployeeId = () => currentEmployeeStore.get()?.id ?? null;
const notReady = (m: string) => /could not find|does not exist|schema cache/i.test(m);

/** Loads everything this person may see (the database decides what that is). */
export async function loadDelivery() {
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const sinceDay = since.slice(0, 10);
  const locSince = new Date(Date.now() - 18 * 3_600_000).toISOString();
  const bid = businessId();
  const owner = !myEmployeeId();
  const q = <T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>) => p;
  const [settings, vans, drivers, agreements, shifts, locations, checks, clients, inbound, manifests, runs, parcels, cards, fills, tolls, fines, incidents] = await Promise.all([
    q(bid ? supabase.from('dl_settings').select('*').eq('business_id', bid).maybeSingle() : Promise.resolve({ data: null, error: null })),
    q(supabase.from('dl_vans').select('*').order('name')),
    q(supabase.from('dl_drivers').select('employee_id, licence_number, licence_class, licence_expiry, etag_provider, etag_number, van_id')),
    q(supabase.from('dl_pay_agreements').select('*').order('created_at', { ascending: false })),
    q(supabase.from('dl_shifts').select('*').gte('started_at', since).order('started_at', { ascending: false })),
    q(owner ? supabase.from('dl_locations').select('employee_id, shift_id, at, lat, lng').gte('at', locSince).order('at', { ascending: false }).limit(2000) : Promise.resolve({ data: [], error: null })),
    q(supabase.from('dl_checks').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(500)),
    q(owner ? supabase.from('dl_clients').select('*').order('name') : Promise.resolve({ data: [], error: null })),
    q(owner ? supabase.from('dl_inbound').select('*').gte('expected_on', sinceDay).order('expected_on') : Promise.resolve({ data: [], error: null })),
    q(owner ? supabase.from('dl_manifests').select('*').gte('manifest_date', sinceDay).order('manifest_date', { ascending: false }) : Promise.resolve({ data: [], error: null })),
    q(supabase.from('dl_runs').select('*').gte('run_date', sinceDay).order('run_date', { ascending: false })),
    q(supabase.from('dl_parcels').select('*').gte('due_on', sinceDay).order('due_on', { ascending: false }).limit(20000)),
    q(supabase.from('dl_fuel_cards').select('id, employee_id, van_id, provider, last4, expiry, daily_limit, weekly_limit, added_by, active').order('created_at')),
    q(supabase.from('dl_fuel_fills').select('*').gte('filled_at', since).order('filled_at', { ascending: false })),
    q(supabase.from('dl_tolls').select('*').gte('trip_at', since).order('trip_at', { ascending: false })),
    q(supabase.from('dl_fines').select('*').order('offence_at', { ascending: false }).limit(500)),
    q(supabase.from('dl_incidents').select('*').order('happened_at', { ascending: false }).limit(500)),
  ]);
  const err = [settings, vans, drivers, agreements, shifts, parcels].find((r) => r.error)?.error;
  if (err) {
    if (!notReady(err.message)) console.warn('Could not load delivery data:', err.message);
    deliveryStore.set((d) => ({ ...d, loaded: true }));
    return;
  }
  const rows = <T>(r: { data: unknown }, map: (x: Row) => T) => ((r.data as Row[] | null) ?? []).map(map);
  // Only the newest position for each driver (the live map).
  const latest = new Map<string, Row>();
  for (const l of (locations.data as Row[] | null) ?? []) if (!latest.has(s(l.employee_id))) latest.set(s(l.employee_id), l);
  deliveryStore.set({
    loaded: true,
    settings: toSettings(settings.data as Row | null),
    vans: rows(vans, toVan),
    driverRows: (drivers.data as DriverRow[] | null) ?? [],
    agreements: rows(agreements, toAgreement),
    shifts: rows(shifts, toShift),
    locations: [...latest.values()].map((l) => ({ employeeId: s(l.employee_id), shiftId: sn(l.shift_id), at: s(l.at), lat: n0(l.lat), lng: n0(l.lng) })),
    checks: rows(checks, (r) => ({
      id: s(r.id),
      employeeId: s(r.employee_id),
      shiftId: sn(r.shift_id),
      vanId: sn(r.van_id),
      items: Array.isArray(r.items) ? (r.items as CheckItem[]) : [],
      allOk: r.all_ok !== false,
      odometerKm: n(r.odometer_km),
      notes: s(r.notes),
      createdAt: s(r.created_at),
    })),
    clients: rows(clients, toClient),
    inbound: rows(inbound, toInbound),
    manifests: rows(manifests, (r) => ({ id: s(r.id), clientId: sn(r.client_id), manifestDate: s(r.manifest_date), name: s(r.name), source: r.source === 'csv' ? 'csv' : 'manual', createdAt: s(r.created_at) })),
    runs: rows(runs, toRun),
    parcels: rows(parcels, toParcel),
    fuelCards: rows(cards, toFuelCard),
    fuelFills: rows(fills, toFill),
    tolls: rows(tolls, toToll),
    fines: rows(fines, toFine),
    incidents: rows(incidents, toIncident),
  });
}

/** Loads the data and keeps it live (owner and drivers). Use once, in the delivery layouts. */
export function useDeliverySync() {
  const business = useBusiness();
  const me = useCurrentEmployee();
  const id = business?.id ?? me?.businessId ?? null;
  const on = systemOf(business) === 'delivery';
  useEffect(() => {
    if (!id || !on) return;
    loadDelivery().catch(() => {});
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => loadDelivery().catch(() => {}), 500);
    };
    const filter = `business_id=eq.${id}`;
    let channel = supabase.channel(`delivery-${id}`);
    for (const table of ['dl_parcels', 'dl_shifts', 'dl_runs', 'dl_pay_agreements', 'dl_checks', 'dl_incidents', 'dl_drivers', 'dl_locations']) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, reload);
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
      deliveryStore.set(EMPTY_RAW);
    };
  }, [id, on]);
}

/**
 * The delivery data for screens. Owners with nothing real yet see sample data
 * (data.sample = true) unless they switched it off in Settings.
 */
export function useDelivery(): DeliveryData {
  const raw = deliveryStore.use();
  const employees = useEmployees();
  const me = useCurrentEmployee();
  const team = me ? [me] : employees;
  const empty = raw.vans.length === 0 && team.length === 0 && raw.parcels.length === 0 && raw.clients.length === 0;
  if (!me && raw.loaded && empty && raw.settings.showSample) return sampleDelivery(todayKey());
  const { driverRows, ...rest } = raw;
  return { ...rest, sample: false, drivers: toDrivers(team, driverRows) };
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export const SAMPLE_MESSAGE = 'This is sample data. Add your first van, driver or parcel to start using your own.';

/** Friendly words for a database error. */
function friendly(m: string, what: string) {
  if (notReady(m)) return 'Delivery & Logistics isn’t switched on yet (the database update hasn’t been run).';
  const plain = m.replace(/^.*?ERROR:\s*/i, '');
  if (/isn.t part of this business|already|isn.t yours|enter the|starts on a monday|can.t make|whole card number|only drivers/i.test(plain)) return plain;
  if (/duplicate key|unique/i.test(m)) return `That ${what} is already in the list.`;
  if (/network|fetch/i.test(m)) return 'Couldn’t save. Check your internet connection and try again.';
  return `Couldn’t save the ${what}. Please try again.`;
}

async function run(what: string, p: PromiseLike<{ error: { message: string } | null }>, reload = true): Promise<string | null> {
  const { error } = await p;
  if (error) return friendly(error.message, what);
  if (reload) await loadDelivery().catch(() => {});
  return null;
}

/** Owner sign-up: the depot and the usual driver pay. Returns an error message, or null. */
export async function saveSignupDeliverySettings(bid: string, data: Pick<SignupData, 'dlDepot' | 'dlHourlyRate' | 'dlRatePerDrop' | 'dlSubbieCut' | 'dlFuelPaidBy'>) {
  const { error } = await supabase.from('dl_settings').upsert({
    business_id: bid,
    depot_address: data.dlDepot.trim().slice(0, 200),
    default_hourly_rate: parseAmount(data.dlHourlyRate, 500) ?? 32,
    default_rate_per_drop: parseAmount(data.dlRatePerDrop, 100) ?? 2.5,
    default_subbie_cut: parsePercentText(data.dlSubbieCut) ?? 85,
    default_fuel_paid_by: data.dlFuelPaidBy,
    updated_at: new Date().toISOString(),
  });
  return error ? friendly(error.message, 'settings') : null;
}

export async function saveSettings(changes: Partial<DlSettings>) {
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  const row: Row = { business_id: bid, updated_at: new Date().toISOString() };
  if (changes.depotAddress !== undefined) row.depot_address = changes.depotAddress.trim().slice(0, 200);
  if (changes.depotLat !== undefined) row.depot_lat = changes.depotLat;
  if (changes.depotLng !== undefined) row.depot_lng = changes.depotLng;
  if (changes.defaultHourlyRate !== undefined) row.default_hourly_rate = changes.defaultHourlyRate;
  if (changes.defaultRatePerDrop !== undefined) row.default_rate_per_drop = changes.defaultRatePerDrop;
  if (changes.defaultSubbieCut !== undefined) row.default_subbie_cut = changes.defaultSubbieCut;
  if (changes.defaultFuelPaidBy !== undefined) row.default_fuel_paid_by = changes.defaultFuelPaidBy;
  if (changes.checklist !== undefined) row.checklist = changes.checklist.map((c) => c.trim()).filter(Boolean).slice(0, 30);
  if (changes.maxShiftHours !== undefined) row.max_shift_hours = changes.maxShiftHours;
  if (changes.showSample !== undefined) row.show_sample = changes.showSample;
  return run('settings', supabase.from('dl_settings').upsert(row));
}

// Vans -----------------------------------------------------------------------

export type VanDraft = Omit<Van, 'id'> & { id?: string };
export async function saveVan(v: VanDraft) {
  if (isSampleId(v.id)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  if (!v.name.trim()) return 'Give the van a name, e.g. Van 1.';
  const row = {
    business_id: bid,
    name: v.name.trim().slice(0, 60),
    rego: v.rego.trim().toUpperCase().slice(0, 12),
    make_model: v.makeModel.trim().slice(0, 80),
    rego_expiry: v.regoExpiry,
    service_due_on: v.serviceDueOn,
    service_due_km: v.serviceDueKm,
    odometer_km: v.odometerKm,
    etag_number: v.etagNumber.trim().slice(0, 40),
    tank_litres: v.tankLitres,
    active: v.active,
    notes: v.notes.trim().slice(0, 500),
    updated_at: new Date().toISOString(),
  };
  return run('van', v.id ? supabase.from('dl_vans').update(row).eq('id', v.id) : supabase.from('dl_vans').insert(row));
}

export async function deleteVan(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('van', supabase.from('dl_vans').delete().eq('id', id));
}

// Drivers --------------------------------------------------------------------

/** The owner gives a driver a van (or none). */
export async function assignVan(employeeId: string, vanId: string | null) {
  if (isSampleId(employeeId)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  return run('van', supabase.from('dl_drivers').upsert({ employee_id: employeeId, business_id: bid, van_id: vanId }));
}

export type DriverDetails = Pick<Driver, 'licenceNumber' | 'licenceClass' | 'licenceExpiry' | 'etagProvider' | 'etagNumber'>;

/** Licence and e-tag details (the driver for themselves, or the owner). */
export async function saveDriverDetails(employeeId: string, d: DriverDetails) {
  if (isSampleId(employeeId)) return SAMPLE_MESSAGE;
  const bid = businessId();
  if (!bid) return 'Please log in again.';
  const row = {
    employee_id: employeeId,
    business_id: bid,
    licence_number: d.licenceNumber.trim().toUpperCase().slice(0, 30),
    licence_class: d.licenceClass.trim().toUpperCase().slice(0, 10),
    licence_expiry: d.licenceExpiry,
    etag_provider: d.etagProvider.trim().slice(0, 40),
    etag_number: d.etagNumber.trim().slice(0, 40),
  };
  const exists = deliveryStore.get().driverRows.some((r) => r.employee_id === employeeId);
  return run('driver details', exists ? supabase.from('dl_drivers').update(row).eq('employee_id', employeeId) : supabase.from('dl_drivers').insert(row));
}

// Pay agreements -------------------------------------------------------------

/** The owner sends a driver a pay agreement (it replaces one still waiting). */
export async function sendAgreement(employeeId: string, a: AgreementDraft) {
  if (isSampleId(employeeId)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  return run(
    'pay agreement',
    supabase.from('dl_pay_agreements').insert({
      business_id: bid,
      employee_id: employeeId,
      kind: a.kind,
      hourly_rate: a.kind === 'employee' ? a.hourlyRate : null,
      rate_per_drop: a.kind === 'subcontractor' ? a.ratePerDrop : null,
      cut_percent: a.kind === 'subcontractor' ? a.cutPercent : null,
      fuel_paid_by: a.fuelPaidBy,
      tolls_paid_by: a.tollsPaidBy,
      fines_paid_by: a.finesPaidBy,
      notes: a.notes.trim().slice(0, 1000),
    }),
  );
}

/** The driver accepts (or declines, with a reason) their pay agreement. */
export async function respondAgreement(id: string, accept: boolean, reason = '') {
  return run('pay agreement', supabase.rpc('dl_respond_agreement', { p_id: id, p_accept: accept, p_reason: reason }));
}

// Shifts ---------------------------------------------------------------------

type Point = { lat: number; lng: number } | null;

/** Clock in (with where they are, when allowed). Returns the new shift's id, or an error. */
export async function clockIn(vanId: string | null, at: Point): Promise<{ id: string | null; error: string | null }> {
  const me = myEmployeeId();
  const bid = businessId();
  if (!me || !bid) return { id: null, error: 'Please log in again.' };
  const { data, error } = await supabase
    .from('dl_shifts')
    .insert({ business_id: bid, employee_id: me, van_id: vanId, start_lat: at?.lat ?? null, start_lng: at?.lng ?? null })
    .select('id')
    .single();
  if (error) return { id: null, error: /one_open|duplicate/i.test(error.message) ? 'You’re already clocked in.' : friendly(error.message, 'shift') };
  await loadDelivery().catch(() => {});
  return { id: (data as { id: string }).id, error: null };
}

function shiftById(id: string) {
  return deliveryStore.get().shifts.find((x) => x.id === id) ?? null;
}

export async function startBreak(shiftId: string) {
  const sh = shiftById(shiftId);
  if (!sh || sh.endedAt) return 'You’re not clocked in.';
  if (sh.breaks.some((b) => !b.end)) return null;
  return run('break', supabase.from('dl_shifts').update({ breaks: [...sh.breaks, { start: new Date().toISOString(), end: null }] }).eq('id', shiftId));
}

export async function endBreak(shiftId: string) {
  const sh = shiftById(shiftId);
  if (!sh) return 'You’re not clocked in.';
  const now = new Date().toISOString();
  return run('break', supabase.from('dl_shifts').update({ breaks: sh.breaks.map((b) => (b.end ? b : { ...b, end: now })) }).eq('id', shiftId));
}

export async function clockOut(shiftId: string, at: Point) {
  const sh = shiftById(shiftId);
  if (!sh) return 'You’re not clocked in.';
  const now = new Date().toISOString();
  return run(
    'shift',
    supabase
      .from('dl_shifts')
      .update({ ended_at: now, end_lat: at?.lat ?? null, end_lng: at?.lng ?? null, breaks: sh.breaks.map((b) => (b.end ? b : { ...b, end: now })) })
      .eq('id', shiftId),
  );
}

/** A GPS point while on shift (live map). Never reloads (it's frequent). */
export async function sendLocation(shiftId: string, p: { lat: number; lng: number; accuracy: number | null }) {
  const me = myEmployeeId();
  const bid = businessId();
  if (!me || !bid) return;
  await supabase.from('dl_locations').insert({ business_id: bid, employee_id: me, shift_id: shiftId, lat: p.lat, lng: p.lng, accuracy_m: p.accuracy });
}

/** The owner fixes a shift's times / breaks (Timesheets). */
export async function editShift(id: string, changes: { startedAt: string; endedAt: string | null; breaks: ShiftBreak[]; editNote: string }) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  if (changes.endedAt && changes.endedAt < changes.startedAt) return 'The finish time is before the start time.';
  return run('timesheet', supabase.from('dl_shifts').update({ started_at: changes.startedAt, ended_at: changes.endedAt, breaks: changes.breaks, edit_note: changes.editNote.trim().slice(0, 300) }).eq('id', id));
}

/** The owner adds a shift a driver forgot to clock. */
export async function addShift(employeeId: string, startedAt: string, endedAt: string, breaks: ShiftBreak[], note: string) {
  if (isSampleId(employeeId)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  if (endedAt < startedAt) return 'The finish time is before the start time.';
  return run('timesheet', supabase.from('dl_shifts').insert({ business_id: bid, employee_id: employeeId, started_at: startedAt, ended_at: endedAt, breaks, status: 'pending', owner_edited: true, edit_note: note.trim().slice(0, 300) }));
}

export async function approveShifts(ids: string[], approved = true) {
  const real = ids.filter((id) => !isSampleId(id));
  if (real.length === 0) return ids.length ? SAMPLE_MESSAGE : null;
  return run('timesheet', supabase.from('dl_shifts').update({ status: approved ? 'approved' : 'pending' }).in('id', real));
}

export async function deleteShift(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('timesheet', supabase.from('dl_shifts').delete().eq('id', id));
}

/** The pre-start van check (opened by clocking in). */
export async function saveCheck(c: { shiftId: string | null; vanId: string | null; items: CheckItem[]; odometerKm: number | null; notes: string; photoPath: string | null }) {
  const me = myEmployeeId();
  const bid = businessId();
  if (!me || !bid) return 'Please log in again.';
  return run(
    'van check',
    supabase.from('dl_checks').insert({
      business_id: bid,
      employee_id: me,
      shift_id: c.shiftId,
      van_id: c.vanId,
      items: c.items.map((i) => ({ label: i.label.slice(0, 80), ok: i.ok, note: i.note.trim().slice(0, 200) })),
      all_ok: c.items.every((i) => i.ok),
      odometer_km: c.odometerKm,
      notes: c.notes.trim().slice(0, 1000),
      photo_path: c.photoPath,
    }),
  );
}

// Parcels, runs, manifests -------------------------------------------------

export type ScanResult = { result: 'ok' | 'other_driver' | 'unknown' | 'already' | 'wrong_status'; message: string; parcel: Parcel | null };

/** Scans a barcode: 'load' (loading the van), 'stop' (at a stop) or 'return' (end of day). */
export async function scanParcel(barcode: string, mode: 'load' | 'stop' | 'return', addUnknown = false): Promise<{ scan: ScanResult | null; error: string | null }> {
  const { data, error } = await supabase.rpc('dl_scan', { p_barcode: barcode, p_mode: mode, p_add_unknown: addUnknown });
  if (error) return { scan: null, error: friendly(error.message, 'scan') };
  const r = data as { result: ScanResult['result']; message: string; parcel?: Row };
  if (r.result === 'ok') loadDelivery().catch(() => {});
  return { scan: { result: r.result, message: r.message, parcel: r.parcel ? toParcel(r.parcel) : null }, error: null };
}

/** Driver: delivered (with a photo / who took it) or couldn't deliver (with a reason and photo). */
export async function markParcel(ids: string[], outcome: { status: 'delivered'; proofPhotoPath: string | null; proofName: string } | { status: 'failed'; reason: string; photoPath: string | null } | { status: 'out' }) {
  if (ids.some(isSampleId)) return SAMPLE_MESSAGE;
  const row: Row =
    outcome.status === 'delivered'
      ? { status: 'delivered', proof_photo_path: outcome.proofPhotoPath, proof_name: outcome.proofName.trim().slice(0, 100) }
      : outcome.status === 'failed'
        ? { status: 'failed', failed_reason: outcome.reason.trim().slice(0, 300), failed_photo_path: outcome.photoPath }
        : { status: 'out' };
  return run('parcel', supabase.from('dl_parcels').update(row).in('id', ids));
}

/** Remembers that the customer was texted. */
export async function markSmsSent(ids: string[]) {
  if (ids.some(isSampleId)) return null;
  return run('parcel', supabase.from('dl_parcels').update({ sms_sent_at: new Date().toISOString() }).in('id', ids), false);
}

export type ParcelDraft = Pick<Parcel, 'barcode' | 'recipientName' | 'recipientPhone' | 'address' | 'suburb' | 'postcode' | 'notes' | 'dueOn'> & {
  clientId: string | null;
  employeeId?: string | null;
  status?: ParcelStatus;
};

/** Adds parcels (typed in, or a manifest). Barcodes already on that day are skipped. */
export async function addParcels(list: ParcelDraft[], manifest?: { name: string; clientId: string | null; date: string; source: 'manual' | 'csv' }): Promise<{ added: number; error: string | null }> {
  const bid = businessStore.get()?.id;
  if (!bid) return { added: 0, error: 'Please log in again.' };
  if (list.length === 0) return { added: 0, error: 'Add at least one parcel.' };
  let manifestId: string | null = null;
  if (manifest) {
    const { data, error } = await supabase
      .from('dl_manifests')
      .insert({ business_id: bid, client_id: manifest.clientId, manifest_date: manifest.date, name: manifest.name.trim().slice(0, 100), source: manifest.source })
      .select('id')
      .single();
    if (error) return { added: 0, error: friendly(error.message, 'manifest') };
    manifestId = (data as { id: string }).id;
  }
  const clients = new Map(deliveryStore.get().clients.map((c) => [c.id, c.name]));
  const rows = list.map((p) => ({
    business_id: bid,
    manifest_id: manifestId,
    client_id: p.clientId,
    employee_id: p.employeeId ?? null,
    sender_name: clients.get(p.clientId ?? '') ?? '',
    barcode: p.barcode.trim().toUpperCase().slice(0, 80),
    recipient_name: p.recipientName.trim().slice(0, 100),
    recipient_phone: p.recipientPhone.trim().slice(0, 30),
    address: p.address.trim().slice(0, 200),
    suburb: p.suburb.trim().slice(0, 60),
    postcode: p.postcode.trim().slice(0, 10),
    notes: p.notes.trim().slice(0, 500),
    due_on: p.dueOn,
    status: p.status ?? 'expected',
  }));
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await supabase.from('dl_parcels').upsert(rows.slice(i, i + 500), { onConflict: 'business_id,barcode,due_on', ignoreDuplicates: true }).select('id');
    if (error) return { added, error: friendly(error.message, 'parcels') };
    added += (data as unknown[] | null)?.length ?? 0;
  }
  await loadDelivery().catch(() => {});
  return { added, error: null };
}

/** The owner changes parcels: assign to a driver, set a status, set stop order. */
export async function updateParcels(ids: string[], changes: Partial<Pick<Parcel, 'employeeId' | 'status' | 'runId' | 'dueOn' | 'address' | 'suburb' | 'postcode' | 'recipientName' | 'recipientPhone' | 'notes' | 'clientId' | 'lat' | 'lng'>>) {
  if (ids.some(isSampleId)) return SAMPLE_MESSAGE;
  const row: Row = {};
  if (changes.employeeId !== undefined) row.employee_id = changes.employeeId;
  if (changes.status !== undefined) row.status = changes.status;
  if (changes.runId !== undefined) row.run_id = changes.runId;
  if (changes.dueOn !== undefined) row.due_on = changes.dueOn;
  if (changes.address !== undefined) row.address = changes.address.trim().slice(0, 200);
  if (changes.suburb !== undefined) row.suburb = changes.suburb.trim().slice(0, 60);
  if (changes.postcode !== undefined) row.postcode = changes.postcode.trim().slice(0, 10);
  if (changes.recipientName !== undefined) row.recipient_name = changes.recipientName.trim().slice(0, 100);
  if (changes.recipientPhone !== undefined) row.recipient_phone = changes.recipientPhone.trim().slice(0, 30);
  if (changes.notes !== undefined) row.notes = changes.notes.trim().slice(0, 500);
  if (changes.clientId !== undefined) row.client_id = changes.clientId;
  if (changes.lat !== undefined) row.lat = changes.lat;
  if (changes.lng !== undefined) row.lng = changes.lng;
  return run('parcels', supabase.from('dl_parcels').update(row).in('id', ids));
}

export async function deleteParcels(ids: string[]) {
  if (ids.some(isSampleId)) return SAMPLE_MESSAGE;
  return run('parcels', supabase.from('dl_parcels').delete().in('id', ids));
}

/** Saves a new stop order (Routes › Auto-sort, or dragging). */
export async function saveStopOrder(order: { id: string; stopOrder: number }[]) {
  if (order.some((o) => isSampleId(o.id))) return SAMPLE_MESSAGE;
  for (const o of order) {
    const { error } = await supabase.from('dl_parcels').update({ stop_order: o.stopOrder }).eq('id', o.id);
    if (error) return friendly(error.message, 'route');
  }
  await loadDelivery().catch(() => {});
  return null;
}

/** A run for a driver and day (made if needed). Returns its id. */
export async function ensureRun(employeeId: string, day: string, vanId: string | null): Promise<{ id: string | null; error: string | null }> {
  const found = deliveryStore.get().runs.find((r) => r.employeeId === employeeId && r.runDate === day);
  if (found) return { id: found.id, error: null };
  const bid = businessId();
  if (!bid) return { id: null, error: 'Please log in again.' };
  const { data, error } = await supabase.from('dl_runs').insert({ business_id: bid, employee_id: employeeId, run_date: day, van_id: vanId }).select('id').single();
  if (error) return { id: null, error: friendly(error.message, 'run') };
  return { id: (data as { id: string }).id, error: null };
}

export async function updateRun(id: string, changes: Partial<Pick<Run, 'status' | 'eodReturned' | 'eodNotes' | 'vanId' | 'name'>> & { eod?: boolean }) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  const row: Row = { updated_at: new Date().toISOString() };
  if (changes.status !== undefined) {
    row.status = changes.status;
    if (changes.status === 'out') row.started_at = new Date().toISOString();
    if (changes.status === 'done') row.finished_at = new Date().toISOString();
  }
  if (changes.eodReturned !== undefined) row.eod_returned = changes.eodReturned;
  if (changes.eodNotes !== undefined) row.eod_notes = changes.eodNotes.trim().slice(0, 1000);
  if (changes.vanId !== undefined) row.van_id = changes.vanId;
  if (changes.name !== undefined) row.name = changes.name.trim().slice(0, 60);
  if (changes.eod) row.eod_at = new Date().toISOString();
  return run('run', supabase.from('dl_runs').update(row).eq('id', id));
}

// Clients and inbound -------------------------------------------------------

export async function saveClient(c: Omit<Client, 'id'> & { id?: string }) {
  if (isSampleId(c.id)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  if (!c.name.trim()) return 'Enter the client’s name.';
  const row = {
    business_id: bid,
    name: c.name.trim().slice(0, 100),
    contact_name: c.contactName.trim().slice(0, 100),
    phone: c.phone.trim().slice(0, 30),
    email: c.email.trim().slice(0, 120),
    rate_per_drop: c.ratePerDrop,
    rate_per_failed: c.ratePerFailed,
    notes: c.notes.trim().slice(0, 500),
    active: c.active,
    updated_at: new Date().toISOString(),
  };
  return run('client', c.id ? supabase.from('dl_clients').update(row).eq('id', c.id) : supabase.from('dl_clients').insert(row));
}

export async function deleteClient(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('client', supabase.from('dl_clients').delete().eq('id', id));
}

export async function saveInbound(i: Omit<Inbound, 'id' | 'arrivedAt'> & { id?: string }) {
  if (isSampleId(i.id)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  const row = {
    business_id: bid,
    client_id: i.clientId,
    expected_on: i.expectedOn,
    expected_time: i.expectedTime.trim().slice(0, 20),
    reference: i.reference.trim().slice(0, 80),
    parcel_count: Math.max(0, Math.round(i.parcelCount)),
    status: i.status,
    arrived_at: i.status === 'arrived' ? new Date().toISOString() : null,
    notes: i.notes.trim().slice(0, 1000),
    updated_at: new Date().toISOString(),
  };
  return run('delivery', i.id ? supabase.from('dl_inbound').update(row).eq('id', i.id) : supabase.from('dl_inbound').insert(row));
}

export async function deleteInbound(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('delivery', supabase.from('dl_inbound').delete().eq('id', id));
}

// Fuel -----------------------------------------------------------------------

/** Adds a fuel card. The number is encrypted by the database; only the last 4 are kept readable. */
export async function addFuelCard(c: { number: string; provider: string; expiry: string; employeeId?: string | null; vanId?: string | null; dailyLimit?: number | null; weeklyLimit?: number | null }) {
  if (isSampleId(c.employeeId) || isSampleId(c.vanId)) return SAMPLE_MESSAGE;
  return run(
    'fuel card',
    supabase.rpc('dl_add_fuel_card', {
      p: {
        number: c.number,
        provider: c.provider,
        expiry: c.expiry,
        employee_id: c.employeeId ?? '',
        van_id: c.vanId ?? '',
        daily_limit: c.dailyLimit ?? '',
        weekly_limit: c.weeklyLimit ?? '',
      },
    }),
  );
}

export async function updateFuelCard(id: string, changes: Partial<Pick<FuelCard, 'employeeId' | 'vanId' | 'provider' | 'expiry' | 'dailyLimit' | 'weeklyLimit' | 'active'>>) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  const row: Row = {};
  if (changes.employeeId !== undefined) row.employee_id = changes.employeeId;
  if (changes.vanId !== undefined) row.van_id = changes.vanId;
  if (changes.provider !== undefined) row.provider = changes.provider.trim().slice(0, 40);
  if (changes.expiry !== undefined) row.expiry = changes.expiry.trim().slice(0, 7);
  if (changes.dailyLimit !== undefined) row.daily_limit = changes.dailyLimit;
  if (changes.weeklyLimit !== undefined) row.weekly_limit = changes.weeklyLimit;
  if (changes.active !== undefined) row.active = changes.active;
  return run('fuel card', supabase.from('dl_fuel_cards').update(row).eq('id', id));
}

export async function deleteFuelCard(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('fuel card', supabase.from('dl_fuel_cards').delete().eq('id', id));
}

export type FillDraft = Omit<FuelFill, 'id'> & { externalRef?: string };
export async function addFuelFills(list: FillDraft[]): Promise<{ added: number; error: string | null }> {
  const bid = businessId();
  if (!bid) return { added: 0, error: 'Please log in again.' };
  const me = myEmployeeId();
  const rows = list.map((f) => ({
    business_id: bid,
    card_id: f.cardId,
    employee_id: me ?? f.employeeId,
    van_id: f.vanId,
    filled_at: f.filledAt,
    litres: f.litres,
    amount: f.amount,
    station: f.station.trim().slice(0, 120),
    fuel_type: f.fuelType.trim().slice(0, 30),
    odometer_km: f.odometerKm,
    receipt_path: f.receiptPath,
    source: f.source,
    paid_with: f.paidWith,
    external_ref: f.externalRef ? `csv:${f.externalRef}` : null,
  }));
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const res = chunk.some((r) => r.external_ref)
      ? await supabase.from('dl_fuel_fills').upsert(chunk, { onConflict: 'business_id,external_ref', ignoreDuplicates: true }).select('id')
      : await supabase.from('dl_fuel_fills').insert(chunk).select('id');
    if (res.error) return { added, error: friendly(res.error.message, 'fill-up') };
    added += (res.data as unknown[] | null)?.length ?? 0;
  }
  await loadDelivery().catch(() => {});
  return { added, error: null };
}

export async function deleteFuelFill(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('fill-up', supabase.from('dl_fuel_fills').delete().eq('id', id));
}

// Tolls and fines -------------------------------------------------------------

export type TollDraft = Omit<Toll, 'id' | 'invoiceId' | 'status'> & { status?: Toll['status'] };
export async function addTolls(list: TollDraft[]): Promise<{ added: number; error: string | null }> {
  const bid = businessId();
  if (!bid) return { added: 0, error: 'Please log in again.' };
  const me = myEmployeeId();
  const rows = list.map((t) => ({
    business_id: bid,
    employee_id: me ?? t.employeeId,
    van_id: t.vanId,
    direction: me ? 'reimburse_driver' : t.direction,
    trip_at: t.tripAt,
    road: t.road.trim().slice(0, 120),
    amount: t.amount,
    tag_or_plate: t.tagOrPlate.slice(0, 40),
    reference: t.reference.slice(0, 80),
    source: me ? 'driver' : t.source,
    settlement: me ? 'reimburse' : t.settlement,
    status: me ? 'open' : (t.status ?? (t.settlement === 'business' ? 'settled' : 'open')),
  }));
  let added = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const res = me
      ? await supabase.from('dl_tolls').insert(chunk).select('id')
      : await supabase.from('dl_tolls').upsert(chunk, { onConflict: 'business_id,reference', ignoreDuplicates: true }).select('id');
    if (res.error) return { added, error: friendly(res.error.message, 'toll') };
    added += (res.data as unknown[] | null)?.length ?? 0;
  }
  await loadDelivery().catch(() => {});
  return { added, error: null };
}

export async function updateTolls(ids: string[], changes: Partial<Pick<Toll, 'employeeId' | 'settlement' | 'status' | 'direction'>>) {
  if (ids.some(isSampleId)) return SAMPLE_MESSAGE;
  const row: Row = {};
  if (changes.employeeId !== undefined) row.employee_id = changes.employeeId;
  if (changes.settlement !== undefined) row.settlement = changes.settlement;
  if (changes.direction !== undefined) row.direction = changes.direction;
  if (changes.status !== undefined) {
    row.status = changes.status;
    row.settled_at = changes.status === 'settled' ? new Date().toISOString() : null;
  }
  return run('toll', supabase.from('dl_tolls').update(row).in('id', ids));
}

export async function deleteToll(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('toll', supabase.from('dl_tolls').delete().eq('id', id));
}

export async function saveFine(f: Omit<Fine, 'id'> & { id?: string }) {
  if (isSampleId(f.id)) return SAMPLE_MESSAGE;
  const bid = businessStore.get()?.id;
  if (!bid) return 'Please log in again.';
  if (!(f.amount >= 0)) return 'Enter the fine amount.';
  const row = {
    business_id: bid,
    employee_id: f.employeeId,
    van_id: f.vanId,
    kind: f.kind,
    offence_at: f.offenceAt,
    location: f.location.trim().slice(0, 160),
    amount: f.amount,
    reference: f.reference.trim().slice(0, 80),
    due_on: f.dueOn,
    status: f.status,
    paid_by: f.paidBy,
    notes: f.notes.trim().slice(0, 1000),
    updated_at: new Date().toISOString(),
  };
  return run('fine', f.id ? supabase.from('dl_fines').update(row).eq('id', f.id) : supabase.from('dl_fines').insert(row));
}

export async function deleteFine(id: string) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('fine', supabase.from('dl_fines').delete().eq('id', id));
}

/** Who was driving a van at a time (from shifts), for matching tolls and fines. */
export async function driverAt(vanId: string, at: string): Promise<string | null> {
  if (isSampleId(vanId)) return null;
  const { data } = await supabase.rpc('dl_driver_at', { p_van: vanId, p_at: at });
  return typeof data === 'string' ? data : null;
}

// Incidents ------------------------------------------------------------------

export async function reportIncident(i: Pick<Incident, 'kind' | 'description' | 'photoPaths' | 'vanId' | 'parcelId'> & { happenedAt?: string; employeeId?: string | null }) {
  const bid = businessId();
  if (!bid) return 'Please log in again.';
  if (!i.description.trim()) return 'Say what happened.';
  return run(
    'incident',
    supabase.from('dl_incidents').insert({
      business_id: bid,
      employee_id: myEmployeeId() ?? i.employeeId ?? null,
      van_id: i.vanId,
      parcel_id: i.parcelId,
      kind: i.kind,
      happened_at: i.happenedAt ?? new Date().toISOString(),
      description: i.description.trim().slice(0, 2000),
      photo_paths: i.photoPaths,
    }),
  );
}

export async function closeIncident(id: string, resolution: string, open = false) {
  if (isSampleId(id)) return SAMPLE_MESSAGE;
  return run('incident', supabase.from('dl_incidents').update({ status: open ? 'open' : 'closed', resolution: resolution.trim().slice(0, 1000), updated_at: new Date().toISOString() }).eq('id', id));
}

// Subcontractor invoices ----------------------------------------------------

/** Makes a subcontractor's invoice for a week now (normally made automatically every Monday). */
export async function makeWeeklyInvoice(employeeId: string, weekStart: string) {
  if (isSampleId(employeeId)) return SAMPLE_MESSAGE;
  return run('invoice', supabase.rpc('dl_make_weekly_invoice', { p_employee: employeeId, p_week_start: weekStart }), false);
}

// Photos ---------------------------------------------------------------------

const BUCKET = 'delivery';

/** Uploads a photo to <business>/<employee or "owner">/<what>/... Returns its storage path. */
export async function uploadPhoto(what: 'proof' | 'failed' | 'check' | 'receipt' | 'incident' | 'fine', photo: { uri: string; mimeType?: string | null }): Promise<{ path: string | null; error: string | null }> {
  const bid = businessId();
  if (!bid) return { path: null, error: 'Please log in again.' };
  try {
    const body = await (await fetch(photo.uri)).arrayBuffer();
    const ext = photo.mimeType?.includes('png') ? 'png' : 'jpg';
    const path = `${bid}/${myEmployeeId() ?? 'owner'}/${what}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: photo.mimeType || 'image/jpeg' });
    if (error) return { path: null, error: /bucket/i.test(error.message) ? 'Photos aren’t switched on yet (run the database update).' : 'Couldn’t upload that photo. Please try again.' };
    return { path, error: null };
  } catch {
    return { path: null, error: 'Couldn’t upload that photo. Check your internet connection.' };
  }
}

/** A short-lived link to show a stored photo. */
export async function photoUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

/** The employees list as the owner sees it (for screens that need emails / phones). */
export const teamNow = () => employeesStore.get();

/**
 * Worker sign-up (delivery drivers): their licence and e-tag, and their fuel
 * card (the database encrypts the number; only the last 4 are readable).
 * Returns a list of things that didn't save (shown on the success screen).
 */
export async function registerDriver(saved: { id: string; businessId: string }, d: {
  dlLicence: string;
  dlLicenceClass: string;
  dlLicenceExpiry: Date | null;
  dlEtagProvider: string;
  dlEtagNumber: string;
  dlHasFuelCard: boolean | null;
  dlFuelProvider: string;
  dlFuelCardNumber: string;
  dlFuelExpiry: string;
}): Promise<string[]> {
  const failed: string[] = [];
  const pad = (x: number) => String(x).padStart(2, '0');
  const expiry = d.dlLicenceExpiry ? `${d.dlLicenceExpiry.getFullYear()}-${pad(d.dlLicenceExpiry.getMonth() + 1)}-${pad(d.dlLicenceExpiry.getDate())}` : null;
  const { error } = await supabase.from('dl_drivers').insert({
    employee_id: saved.id,
    business_id: saved.businessId,
    licence_number: d.dlLicence.trim().toUpperCase().slice(0, 30),
    licence_class: d.dlLicenceClass.trim().toUpperCase().slice(0, 10),
    licence_expiry: expiry,
    etag_provider: d.dlEtagProvider.trim().slice(0, 40),
    etag_number: d.dlEtagNumber.trim().slice(0, 40),
  });
  if (error) failed.push('Driver’s licence and e-tag (add them in Profile)');
  if (d.dlHasFuelCard && d.dlFuelCardNumber.replace(/\D/g, '').length >= 8) {
    const res = await supabase.rpc('dl_add_fuel_card', { p: { number: d.dlFuelCardNumber, provider: d.dlFuelProvider, expiry: d.dlFuelExpiry } });
    if (res.error) failed.push('Fuel card (add it in Fuel & tolls)');
  }
  return failed;
}

export type FuelReading = { station: string | null; date: string | null; time: string | null; litres: number | null; amount: number | null; fuelType: string | null; odometer: number | null };

/** Has the AI read an uploaded fuel docket photo (nothing is saved; they check it first). */
export async function readFuelReceipt(path: string): Promise<{ reading: FuelReading | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke<{ status: 'ready' | 'failed'; message?: string; reading?: FuelReading }>('delivery-fuel-receipt', { body: { path } });
  if (error || !data) return { reading: null, error: 'Couldn’t read the receipt. Type the details in yourself.' };
  if (data.status !== 'ready' || !data.reading) return { reading: null, error: data.message ?? 'Couldn’t read the receipt.' };
  return { reading: data.reading, error: null };
}

/** Saves where parcels are on the map (route planning). Doesn't reload: it's done once at the end. */
export async function saveParcelPosition(ids: string[], lat: number, lng: number) {
  if (ids.some(isSampleId)) return SAMPLE_MESSAGE;
  return run('parcels', supabase.from('dl_parcels').update({ lat, lng }).in('id', ids), false);
}
