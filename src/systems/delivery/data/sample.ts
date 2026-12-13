// Sample data for NexGain Delivery & Logistics. Shown to a new owner until
// they add their first real van, driver or parcel (and they can switch it off
// in Settings), so every screen shows what it will look like. Nothing here is
// ever saved; actions on sample items are blocked with a friendly message.
import { addDaysKey, toTimestamp } from '@/data/business-time';

import { DEFAULT_DL_SETTINGS, type DeliveryData, type Parcel, type ParcelStatus } from './types';

export const SAMPLE_PREFIX = 'sample-';
export const isSampleId = (id: string | null | undefined) => !!id && id.startsWith(SAMPLE_PREFIX);

const STREETS = [
  ['Logan Rd', 'Mount Gravatt', '4122', -27.535, 153.08],
  ['Creek Rd', 'Carindale', '4152', -27.505, 153.1],
  ['Old Cleveland Rd', 'Camp Hill', '4152', -27.493, 153.075],
  ['Wynnum Rd', 'Cannon Hill', '4170', -27.47, 153.09],
  ['Beenleigh Rd', 'Sunnybank', '4109', -27.575, 153.06],
  ['Gympie Rd', 'Chermside', '4032', -27.385, 153.03],
] as const;
const NAMES = ['J. Nguyen', 'S. Patel', 'M. Brown', 'A. Smith', 'L. Chen', 'K. Wilson', 'R. Taylor', 'D. Martin', 'E. Walker', 'T. Young'];

/** Made-up but realistic data around `today` (Brisbane). */
export function sampleDelivery(today: string, now = new Date()): DeliveryData {
  const id = (s: string) => `${SAMPLE_PREFIX}${s}`;
  const at = (day: string, time: string) => toTimestamp(day, time);
  const drivers = [
    { employeeId: id('d1'), name: 'Jake Miller', phone: '0412 000 101', email: '', kind: 'employee' as const, licenceNumber: '091234567', licenceClass: 'C', licenceExpiry: addDaysKey(today, 400), etagProvider: 'Linkt', etagNumber: '0012345', vanId: id('v1') },
    { employeeId: id('d2'), name: 'Priya Singh', phone: '0412 000 102', email: '', kind: 'employee' as const, licenceNumber: '091234568', licenceClass: 'LR', licenceExpiry: addDaysKey(today, 21), etagProvider: 'Linkt', etagNumber: '0012346', vanId: id('v2') },
    { employeeId: id('d3'), name: 'Tom Haddad', phone: '0412 000 103', email: '', kind: 'subcontractor' as const, licenceNumber: '091234569', licenceClass: 'C', licenceExpiry: addDaysKey(today, 700), etagProvider: 'Linkt', etagNumber: '0099881', vanId: id('v3') },
    { employeeId: id('d4'), name: 'Mia Roberts', phone: '0412 000 104', email: '', kind: 'subcontractor' as const, licenceNumber: '091234570', licenceClass: 'C', licenceExpiry: addDaysKey(today, 300), etagProvider: '', etagNumber: '', vanId: null },
  ];
  const vans = [
    { id: id('v1'), name: 'Van 1', rego: '123ABC', makeModel: 'Toyota HiAce', regoExpiry: addDaysKey(today, 12), serviceDueOn: addDaysKey(today, 40), serviceDueKm: 120000, odometerKm: 118420, etagNumber: '0012345', tankLitres: 70, active: true, notes: '' },
    { id: id('v2'), name: 'Van 2', rego: '456DEF', makeModel: 'Ford Transit', regoExpiry: addDaysKey(today, 200), serviceDueOn: addDaysKey(today, 5), serviceDueKm: null, odometerKm: 64010, etagNumber: '0012346', tankLitres: 80, active: true, notes: '' },
    { id: id('v3'), name: 'Van 3', rego: '789GHI', makeModel: 'Hyundai Staria Load', regoExpiry: addDaysKey(today, 150), serviceDueOn: addDaysKey(today, 90), serviceDueKm: null, odometerKm: 30550, etagNumber: '', tankLitres: 75, active: true, notes: 'Owned by Tom (subbie)' },
  ];
  const clients = [
    { id: id('c1'), name: 'ParcelNet', contactName: 'Dispatch', phone: '1300 000 000', email: '', ratePerDrop: 4.2, ratePerFailed: 1, notes: '', active: true },
    { id: id('c2'), name: 'Homewares Online', contactName: 'Sarah', phone: '07 3000 0000', email: '', ratePerDrop: 6.5, ratePerFailed: 2, notes: '', active: true },
  ];
  const agreements = [
    { id: id('a1'), employeeId: id('d1'), kind: 'employee' as const, hourlyRate: 32, ratePerDrop: null, cutPercent: null, fuelPaidBy: 'business' as const, tollsPaidBy: 'business' as const, finesPaidBy: 'driver' as const, notes: '', status: 'accepted' as const, declineReason: '', respondedAt: at(addDaysKey(today, -30), '09:00'), createdAt: at(addDaysKey(today, -31), '09:00') },
    { id: id('a2'), employeeId: id('d2'), kind: 'employee' as const, hourlyRate: 33.5, ratePerDrop: null, cutPercent: null, fuelPaidBy: 'business' as const, tollsPaidBy: 'business' as const, finesPaidBy: 'driver' as const, notes: '', status: 'accepted' as const, declineReason: '', respondedAt: at(addDaysKey(today, -20), '09:00'), createdAt: at(addDaysKey(today, -21), '09:00') },
    { id: id('a3'), employeeId: id('d3'), kind: 'subcontractor' as const, hourlyRate: null, ratePerDrop: 2.8, cutPercent: 85, fuelPaidBy: 'driver' as const, tollsPaidBy: 'driver' as const, finesPaidBy: 'driver' as const, notes: '', status: 'accepted' as const, declineReason: '', respondedAt: at(addDaysKey(today, -60), '09:00'), createdAt: at(addDaysKey(today, -61), '09:00') },
    { id: id('a4'), employeeId: id('d4'), kind: 'subcontractor' as const, hourlyRate: null, ratePerDrop: 2.5, cutPercent: 85, fuelPaidBy: 'driver' as const, tollsPaidBy: 'driver' as const, finesPaidBy: 'driver' as const, notes: '', status: 'sent' as const, declineReason: '', respondedAt: null, createdAt: at(today, '07:00') },
  ];
  const nowIso = now.toISOString();
  const shifts = [
    { id: id('s1'), employeeId: id('d1'), vanId: id('v1'), startedAt: at(today, '06:02'), endedAt: null, startLat: -27.43, startLng: 153.09, endLat: null, endLng: null, breaks: [{ start: at(today, '10:30'), end: at(today, '11:00') }], status: 'open' as const, ownerEdited: false, editNote: '' },
    { id: id('s2'), employeeId: id('d2'), vanId: id('v2'), startedAt: at(today, '06:15'), endedAt: null, startLat: -27.43, startLng: 153.09, endLat: null, endLng: null, breaks: [], status: 'open' as const, ownerEdited: false, editNote: '' },
    { id: id('s3'), employeeId: id('d3'), vanId: id('v3'), startedAt: at(today, '05:50'), endedAt: null, startLat: -27.43, startLng: 153.09, endLat: null, endLng: null, breaks: [], status: 'open' as const, ownerEdited: false, editNote: '' },
    // Yesterday: one finished and waiting for approval, one missed clock-out.
    { id: id('s4'), employeeId: id('d1'), vanId: id('v1'), startedAt: at(addDaysKey(today, -1), '06:00'), endedAt: at(addDaysKey(today, -1), '15:10'), startLat: null, startLng: null, endLat: null, endLng: null, breaks: [{ start: at(addDaysKey(today, -1), '11:00'), end: at(addDaysKey(today, -1), '11:30') }], status: 'pending' as const, ownerEdited: false, editNote: '' },
    { id: id('s5'), employeeId: id('d2'), vanId: id('v2'), startedAt: at(addDaysKey(today, -2), '06:20'), endedAt: at(addDaysKey(today, -2), '14:45'), startLat: null, startLng: null, endLat: null, endLng: null, breaks: [], status: 'approved' as const, ownerEdited: false, editNote: '' },
  ];
  const runs = drivers.slice(0, 3).map((x, i) => ({ id: id(`r${i + 1}`), runDate: today, employeeId: x.employeeId, vanId: x.vanId, name: `Run ${i + 1}`, status: 'out' as const, startedAt: at(today, '07:10'), finishedAt: null, eodAt: null, eodReturned: null, eodNotes: '' }));

  // Today's parcels: most delivered, some out, a few failed / still at the depot.
  const parcels: Parcel[] = [];
  let n = 0;
  const make = (day: string, driver: number | null, status: ParcelStatus, client: number) => {
    n++;
    const [street, suburb, postcode, lat, lng] = STREETS[n % STREETS.length];
    const num = 2 + ((n * 7) % 180);
    const p: Parcel = {
      id: id(`p${n}`),
      manifestId: null,
      clientId: clients[client].id,
      runId: driver !== null && day === today ? runs[driver]?.id ?? null : null,
      employeeId: driver !== null ? drivers[driver].employeeId : null,
      barcode: `NG${String(100000 + n * 37).slice(-6)}AU`,
      senderName: clients[client].name,
      recipientName: NAMES[n % NAMES.length],
      recipientPhone: `0400 ${String(100 + n).padStart(3, '0')} ${String(200 + n).slice(-3)}`,
      address: `${num} ${street}`,
      suburb,
      postcode,
      lat: lat + ((n % 9) - 4) * 0.002,
      lng: lng + ((n % 7) - 3) * 0.002,
      notes: n % 11 === 0 ? 'Leave at the side gate' : '',
      dueOn: day,
      status,
      stopOrder: driver !== null ? n : null,
      loadedAt: ['loaded', 'out', 'delivered', 'failed'].includes(status) ? at(day, '06:40') : null,
      deliveredAt: status === 'delivered' ? at(day, `${String(8 + (n % 6)).padStart(2, '0')}:${String((n * 13) % 60).padStart(2, '0')}`) : null,
      proofPhotoPath: null,
      proofName: status === 'delivered' && n % 3 === 0 ? 'Signed by resident' : '',
      failedAt: status === 'failed' ? at(day, '10:15') : null,
      failedReason: status === 'failed' ? (n % 2 ? 'Nobody home, no safe place' : 'Address not found') : '',
      failedPhotoPath: null,
      returnedAt: null,
      smsSentAt: null,
    };
    parcels.push(p);
  };
  for (let i = 0; i < 64; i++) {
    const driver = i % 3;
    const status: ParcelStatus = i < 40 ? 'delivered' : i < 56 ? 'out' : i < 59 ? 'failed' : 'loaded';
    make(today, driver, status, i % 4 === 0 ? 1 : 0);
  }
  for (let i = 0; i < 8; i++) make(today, null, i < 5 ? 'arrived' : 'expected', 0);
  // The last 6 days (for the chart and reports).
  for (let back = 1; back <= 6; back++) {
    const day = addDaysKey(today, -back);
    const count = 50 + ((back * 17) % 25);
    for (let i = 0; i < count; i++) make(day, i % 3, i < count - 2 ? 'delivered' : 'failed', i % 5 === 0 ? 1 : 0);
  }
  // Tomorrow's manifest.
  for (let i = 0; i < 12; i++) make(addDaysKey(today, 1), null, 'expected', 0);

  const locations = [
    { employeeId: id('d1'), shiftId: id('s1'), at: nowIso, lat: -27.52, lng: 153.07 },
    { employeeId: id('d2'), shiftId: id('s2'), at: nowIso, lat: -27.49, lng: 153.1 },
    { employeeId: id('d3'), shiftId: id('s3'), at: nowIso, lat: -27.4, lng: 153.03 },
  ];

  return {
    loaded: true,
    sample: true,
    settings: { ...DEFAULT_DL_SETTINGS, depotAddress: '4 Freight Rd, Eagle Farm QLD 4009', depotLat: -27.43, depotLng: 153.09 },
    vans,
    drivers,
    agreements,
    shifts,
    locations,
    checks: [
      { id: id('k1'), employeeId: id('d2'), shiftId: id('s2'), vanId: id('v2'), items: [{ label: 'Tyres & wheels', ok: false, note: 'Front left looks low' }], allOk: false, odometerKm: 64010, notes: '', createdAt: at(today, '06:16') },
    ],
    clients,
    inbound: [
      { id: id('i1'), clientId: id('c1'), expectedOn: today, expectedTime: '05:30', reference: 'PN-48812', parcelCount: 72, status: 'arrived', arrivedAt: at(today, '05:40'), notes: '' },
      { id: id('i2'), clientId: id('c2'), expectedOn: addDaysKey(today, 1), expectedTime: '06:00', reference: 'HO-2210', parcelCount: 18, status: 'expected', arrivedAt: null, notes: '2 pallets' },
    ],
    manifests: [],
    runs,
    parcels,
    fuelCards: [
      { id: id('f1'), employeeId: id('d1'), vanId: id('v1'), provider: 'Shell Card', last4: '4821', expiry: '08/28', dailyLimit: 150, weeklyLimit: 500, addedBy: 'owner', active: true },
      { id: id('f2'), employeeId: id('d2'), vanId: id('v2'), provider: 'Ampol', last4: '7730', expiry: '03/27', dailyLimit: 150, weeklyLimit: 500, addedBy: 'owner', active: true },
    ],
    fuelFills: [
      { id: id('ff1'), cardId: id('f1'), employeeId: id('d1'), vanId: id('v1'), filledAt: at(addDaysKey(today, -1), '07:05'), litres: 61.2, amount: 118.4, station: 'Shell Eagle Farm', fuelType: 'Diesel', odometerKm: 118300, receiptPath: null, source: 'csv', paidWith: 'card' },
      { id: id('ff2'), cardId: id('f2'), employeeId: id('d2'), vanId: id('v2'), filledAt: at(addDaysKey(today, -2), '06:50'), litres: 72.0, amount: 139.7, station: 'Ampol Hendra', fuelType: 'Diesel', odometerKm: 63800, receiptPath: null, source: 'receipt', paidWith: 'card' },
      { id: id('ff3'), cardId: id('f2'), employeeId: id('d2'), vanId: id('v2'), filledAt: at(addDaysKey(today, -3), '19:40'), litres: 30.5, amount: 59.2, station: 'Ampol Hendra', fuelType: 'Diesel', odometerKm: null, receiptPath: null, source: 'csv', paidWith: 'card' },
    ],
    tolls: [
      { id: id('t1'), employeeId: id('d3'), vanId: id('v1'), direction: 'charge_driver', tripAt: at(addDaysKey(today, -1), '07:30'), road: 'Gateway Motorway', amount: 4.62, tagOrPlate: '0012345', reference: 'S-1', source: 'linkt', settlement: 'deduct', status: 'open', invoiceId: null },
      { id: id('t2'), employeeId: id('d1'), vanId: id('v1'), direction: 'charge_driver', tripAt: at(addDaysKey(today, -2), '12:10'), road: 'Clem7 Tunnel', amount: 6.1, tagOrPlate: '0012345', reference: 'S-2', source: 'linkt', settlement: 'business', status: 'settled', invoiceId: null },
      { id: id('t3'), employeeId: id('d3'), vanId: id('v3'), direction: 'reimburse_driver', tripAt: at(addDaysKey(today, -3), '09:00'), road: 'Logan Motorway', amount: 3.95, tagOrPlate: '', reference: 'S-3', source: 'driver', settlement: 'reimburse', status: 'open', invoiceId: null },
    ],
    fines: [
      { id: id('x1'), employeeId: id('d3'), vanId: id('v3'), kind: 'parking', offenceAt: at(addDaysKey(today, -5), '11:20'), location: 'Queen St, Brisbane City', amount: 81, reference: 'BCC-55102', dueOn: addDaysKey(today, 23), status: 'new', paidBy: 'driver', notes: '' },
    ],
    incidents: [
      { id: id('n1'), employeeId: id('d1'), vanId: id('v1'), parcelId: null, kind: 'damage', happenedAt: at(addDaysKey(today, -1), '09:40'), description: 'Box crushed on one corner, contents OK. Customer accepted it.', photoPaths: [], status: 'open', resolution: '' },
    ],
  };
}
