// NexGain Delivery & Logistics: the shapes of everything the app works with.
// Stored in Supabase (supabase/migrations/20261230000000_delivery.sql).

export type DriverKind = 'employee' | 'subcontractor';
export type PaidBy = 'business' | 'driver';

export type DlSettings = {
  depotAddress: string;
  depotLat: number | null;
  depotLng: number | null;
  defaultHourlyRate: number;
  defaultRatePerDrop: number;
  defaultSubbieCut: number;
  defaultFuelPaidBy: PaidBy;
  checklist: string[];
  maxShiftHours: number;
  showSample: boolean;
};

export const DEFAULT_CHECKLIST = [
  'Tyres & wheels',
  'Lights & indicators',
  'Mirrors & windscreen',
  'Brakes',
  'Oil & coolant',
  'Body damage',
  'Load area clean & secure',
  'Fuel level OK',
];

export const DEFAULT_DL_SETTINGS: DlSettings = {
  depotAddress: '',
  depotLat: null,
  depotLng: null,
  defaultHourlyRate: 32,
  defaultRatePerDrop: 2.5,
  defaultSubbieCut: 85,
  defaultFuelPaidBy: 'business',
  checklist: DEFAULT_CHECKLIST,
  maxShiftHours: 12,
  showSample: true,
};

export type Van = {
  id: string;
  name: string;
  rego: string;
  makeModel: string;
  /** "YYYY-MM-DD" */
  regoExpiry: string | null;
  serviceDueOn: string | null;
  serviceDueKm: number | null;
  odometerKm: number | null;
  etagNumber: string;
  tankLitres: number | null;
  active: boolean;
  notes: string;
};

/** A driver: an employee of the business, plus their driver details. */
export type Driver = {
  employeeId: string;
  name: string;
  phone: string;
  email: string;
  kind: DriverKind;
  licenceNumber: string;
  licenceClass: string;
  licenceExpiry: string | null;
  etagProvider: string;
  etagNumber: string;
  vanId: string | null;
};

export type AgreementStatus = 'sent' | 'accepted' | 'declined' | 'replaced';
export type PayAgreement = {
  id: string;
  employeeId: string;
  kind: DriverKind;
  hourlyRate: number | null;
  ratePerDrop: number | null;
  cutPercent: number | null;
  fuelPaidBy: PaidBy;
  tollsPaidBy: PaidBy;
  finesPaidBy: PaidBy;
  notes: string;
  status: AgreementStatus;
  declineReason: string;
  respondedAt: string | null;
  createdAt: string;
};

export type ShiftBreak = { start: string; end: string | null };
export type ShiftStatus = 'open' | 'pending' | 'approved';
export type Shift = {
  id: string;
  employeeId: string;
  vanId: string | null;
  startedAt: string;
  endedAt: string | null;
  startLat: number | null;
  startLng: number | null;
  endLat: number | null;
  endLng: number | null;
  breaks: ShiftBreak[];
  status: ShiftStatus;
  ownerEdited: boolean;
  editNote: string;
};

export type DriverLocation = { employeeId: string; shiftId: string | null; at: string; lat: number; lng: number };

export type CheckItem = { label: string; ok: boolean; note: string };
export type VanCheck = {
  id: string;
  employeeId: string;
  shiftId: string | null;
  vanId: string | null;
  items: CheckItem[];
  allOk: boolean;
  odometerKm: number | null;
  notes: string;
  createdAt: string;
};

export type Client = {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  ratePerDrop: number;
  ratePerFailed: number;
  notes: string;
  active: boolean;
};

export type InboundStatus = 'expected' | 'arrived' | 'cancelled';
export type Inbound = {
  id: string;
  clientId: string | null;
  expectedOn: string;
  expectedTime: string;
  reference: string;
  parcelCount: number;
  status: InboundStatus;
  arrivedAt: string | null;
  notes: string;
};

export type Manifest = { id: string; clientId: string | null; manifestDate: string; name: string; source: 'manual' | 'csv'; createdAt: string };

export type RunStatus = 'planned' | 'loading' | 'out' | 'done';
export type Run = {
  id: string;
  runDate: string;
  employeeId: string | null;
  vanId: string | null;
  name: string;
  status: RunStatus;
  startedAt: string | null;
  finishedAt: string | null;
  eodAt: string | null;
  eodReturned: number | null;
  eodNotes: string;
};

export type ParcelStatus = 'expected' | 'arrived' | 'loaded' | 'out' | 'delivered' | 'failed' | 'returned';
export const PARCEL_STATUSES: ParcelStatus[] = ['expected', 'arrived', 'loaded', 'out', 'delivered', 'failed', 'returned'];
export const PARCEL_STATUS_LABEL: Record<ParcelStatus, string> = {
  expected: 'Expected',
  arrived: 'Arrived',
  loaded: 'Loaded',
  out: 'Out for delivery',
  delivered: 'Delivered',
  failed: 'Failed',
  returned: 'Returned',
};

export type Parcel = {
  id: string;
  manifestId: string | null;
  clientId: string | null;
  runId: string | null;
  employeeId: string | null;
  barcode: string;
  senderName: string;
  recipientName: string;
  recipientPhone: string;
  address: string;
  suburb: string;
  postcode: string;
  lat: number | null;
  lng: number | null;
  notes: string;
  dueOn: string;
  status: ParcelStatus;
  stopOrder: number | null;
  loadedAt: string | null;
  deliveredAt: string | null;
  proofPhotoPath: string | null;
  proofName: string;
  failedAt: string | null;
  failedReason: string;
  failedPhotoPath: string | null;
  returnedAt: string | null;
  smsSentAt: string | null;
};

export type FuelCard = {
  id: string;
  employeeId: string | null;
  vanId: string | null;
  provider: string;
  last4: string;
  expiry: string;
  dailyLimit: number | null;
  weeklyLimit: number | null;
  addedBy: 'owner' | 'driver';
  active: boolean;
};

export type FuelFill = {
  id: string;
  cardId: string | null;
  employeeId: string | null;
  vanId: string | null;
  filledAt: string;
  litres: number | null;
  amount: number;
  station: string;
  fuelType: string;
  odometerKm: number | null;
  receiptPath: string | null;
  source: 'receipt' | 'csv' | 'manual';
  paidWith: 'card' | 'driver';
};

export type TollDirection = 'charge_driver' | 'reimburse_driver';
export type TollSettlement = 'deduct' | 'reimburse' | 'business' | 'direct';
export type Toll = {
  id: string;
  employeeId: string | null;
  vanId: string | null;
  direction: TollDirection;
  tripAt: string;
  road: string;
  amount: number;
  tagOrPlate: string;
  reference: string;
  source: 'linkt' | 'manual' | 'driver';
  settlement: TollSettlement;
  status: 'open' | 'settled';
  invoiceId: string | null;
};

export type FineKind = 'speeding' | 'parking' | 'red_light' | 'toll' | 'mobile_phone' | 'other';
export const FINE_KIND_LABEL: Record<FineKind, string> = {
  speeding: 'Speeding',
  parking: 'Parking',
  red_light: 'Red light',
  toll: 'Unpaid toll',
  mobile_phone: 'Mobile phone',
  other: 'Other',
};
export type FineStatus = 'new' | 'nominated' | 'paid' | 'deducted' | 'disputed';
export const FINE_STATUS_LABEL: Record<FineStatus, string> = { new: 'New', nominated: 'Driver nominated', paid: 'Paid', deducted: 'Deducted', disputed: 'Disputed' };
export type Fine = {
  id: string;
  employeeId: string | null;
  vanId: string | null;
  kind: FineKind;
  offenceAt: string;
  location: string;
  amount: number;
  reference: string;
  dueOn: string | null;
  status: FineStatus;
  paidBy: PaidBy;
  notes: string;
};

export type IncidentKind = 'damage' | 'accident' | 'injury' | 'theft' | 'customer' | 'other';
export const INCIDENT_KIND_LABEL: Record<IncidentKind, string> = {
  damage: 'Damaged parcel',
  accident: 'Vehicle accident',
  injury: 'Injury',
  theft: 'Theft',
  customer: 'Customer complaint',
  other: 'Other',
};
export type Incident = {
  id: string;
  employeeId: string | null;
  vanId: string | null;
  parcelId: string | null;
  kind: IncidentKind;
  happenedAt: string;
  description: string;
  photoPaths: string[];
  status: 'open' | 'closed';
  resolution: string;
};

/** Everything the delivery screens show. */
export type DeliveryData = {
  loaded: boolean;
  /** True while showing made-up sample data (nothing real added yet). */
  sample: boolean;
  settings: DlSettings;
  vans: Van[];
  drivers: Driver[];
  agreements: PayAgreement[];
  shifts: Shift[];
  locations: DriverLocation[];
  checks: VanCheck[];
  clients: Client[];
  inbound: Inbound[];
  manifests: Manifest[];
  runs: Run[];
  parcels: Parcel[];
  fuelCards: FuelCard[];
  fuelFills: FuelFill[];
  tolls: Toll[];
  fines: Fine[];
  incidents: Incident[];
};

export const EMPTY_DELIVERY: DeliveryData = {
  loaded: false,
  sample: false,
  settings: DEFAULT_DL_SETTINGS,
  vans: [],
  drivers: [],
  agreements: [],
  shifts: [],
  locations: [],
  checks: [],
  clients: [],
  inbound: [],
  manifests: [],
  runs: [],
  parcels: [],
  fuelCards: [],
  fuelFills: [],
  tolls: [],
  fines: [],
  incidents: [],
};
