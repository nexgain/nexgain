// Everything typed during employee sign-up. Held in memory while moving between
// steps; sent to the database when "Create Account" is pressed. The password
// goes to Supabase's login system; bank details and TFN are stored encrypted.
import { EMPTY_SUPER_FORM, type SuperForm } from '@/data/employee-super';
import { businessUsesSuper } from '@/data/super-rules';
import type { BankForm } from '@/lib/payment-files/bank-details';

export type FoundBusiness = {
  id: string;
  name: string;
  logo: string | null;
  industry: string | null;
  industryCategory: string | null;
  /** e.g. "AU": decides which bank details are asked for. null for older businesses (treated as Australian). */
  country: string | null;
  /** Which NexGain system the business uses (e.g. 'bookings'); null if unknown. */
  systemType?: string | null;
  /** NexGain Bookings: the shop's default commission split (the worker's %, null = not set) and who collects payments. */
  commission?: { workerPercent: number | null; collector: 'shop' | 'worker' } | null;
};

export type PickedDocument = {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
};

/** A licence / ticket / certificate added during sign-up; saved once the account exists. */
export type SignupQualification = {
  id: string;
  name: string;
  /** Licence number (optional; asked of contractors). */
  licenceNumber: string;
  expiryDate: Date | null;
  file: PickedDocument | null;
};

/** Contractors' insurance (e.g. public liability) added during sign-up; saved once the account exists. */
export type SignupInsurance = {
  id: string;
  kind: string;
  provider: string;
  policyNumber: string;
  expiryDate: Date | null;
  file: PickedDocument | null;
};

export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Casual', 'Salary', 'Contractor'] as const;

/** NexGain Bookings only (barbers, salons...): extra worker types, shown only when joining a booking business. */
export const BOOKING_WORKER_TYPES = ['Commission', 'Chair renter'] as const;
export type WorkerType = (typeof EMPLOYMENT_TYPES)[number] | (typeof BOOKING_WORKER_TYPES)[number];

/** The worker types someone joining this business can pick. */
export const workerTypesFor = (business: FoundBusiness | null): readonly WorkerType[] =>
  business?.systemType === 'bookings' ? [...EMPLOYMENT_TYPES, ...BOOKING_WORKER_TYPES] : EMPLOYMENT_TYPES;

/** Chair renters and commission workers (NexGain Bookings) are asked "Are you working under an ABN?". */
export const asksAboutAbn = (type: WorkerType | null) => type === 'Commission' || type === 'Chair renter';

export const WORKER_TYPE_HINT: Partial<Record<WorkerType, string>> = {
  Commission: 'You keep a % of each service you do. Your employer confirms the details.',
  'Chair renter': 'You pay the shop rent and keep what you earn. Your employer confirms the rent.',
};

/** "51824753556" -> "51 824 753 556" while typing. */
export function formatAbnInput(text: string) {
  const d = text.replace(/\D/g, '').slice(0, 11);
  return [d.slice(0, 2), d.slice(2, 5), d.slice(5, 8), d.slice(8, 11)].filter(Boolean).join(' ');
}

export type EmployeeSignupData = {
  // Step 1
  fullName: string;
  email: string;
  password: string;
  // Step 2
  joinMode: 'code' | 'link';
  code: string;
  link: string;
  business: FoundBusiness | null;
  /** The code that `business` was found with. */
  businessCode: string | null;
  /** Set when they opened their personal invite link from the owner. */
  inviteId: string | null;
  // Step 3
  phone: string;
  dateOfBirth: Date | null;
  address: string;
  position: string;
  employmentType: WorkerType | null;
  /** Contractors only. */
  businessName: string;
  abn: string;
  /** NexGain Bookings chair renters and commission workers: "Are you working under an ABN?" (null = not answered). */
  hasAbn: boolean | null;
  gstRegistered: boolean | null;
  /** NexGain Real Estate agencies only: how they're paid (their agency confirms it). */
  rePayType: 'commission' | 'retainer' | 'salary_commission' | 'contractor' | 'wage' | 'casual' | 'trainee' | null;
  /** NexGain Real Estate: licence / registration number (needed by agents), months of sales experience,
   *  and for agents their commission split % and retainer (weekly) or salary (yearly), all as typed. */
  reLicence: string;
  reExperience: string;
  reSplit: string;
  reBasePay: string;
  // Step 4 (which of these are used depends on the business's country)
  accountName: string;
  /** BSB (AU), routing number (US) or sort code (UK). */
  bsb: string;
  accountNumber: string;
  /** US only. */
  accountType: 'checking' | 'savings' | '';
  /** Eurozone only. */
  iban: string;
  bic: string;
  // Step 5
  tfn: string;
  /** Where their super is paid (employees only; contractors manage their own). */
  superForm: SuperForm;
  emergencyName: string;
  emergencyPhone: string;
  qualifications: SignupQualification[];
  /** Contractors only. */
  insurance: SignupInsurance[];
  /** NexGain Delivery & Logistics drivers ("Driver details" step): licence, e-tag and fuel card.
   *  The fuel card number is sent once to the database, which encrypts it; only the last 4 are kept readable. */
  dlLicence: string;
  dlLicenceClass: string;
  dlLicenceExpiry: Date | null;
  dlEtagProvider: string;
  dlEtagNumber: string;
  /** "Do you have a fuel card for this work?" (null = not answered). */
  dlHasFuelCard: boolean | null;
  dlFuelProvider: string;
  dlFuelCardNumber: string;
  dlFuelExpiry: string;
};

export const EMPTY_EMPLOYEE_SIGNUP: EmployeeSignupData = {
  fullName: '',
  email: '',
  password: '',
  joinMode: 'code',
  code: '',
  link: '',
  business: null,
  businessCode: null,
  inviteId: null,
  phone: '',
  dateOfBirth: null,
  address: '',
  position: '',
  employmentType: null,
  businessName: '',
  abn: '',
  hasAbn: null,
  gstRegistered: null,
  rePayType: null,
  reLicence: '',
  reExperience: '',
  reSplit: '',
  reBasePay: '',
  accountName: '',
  bsb: '',
  accountNumber: '',
  accountType: '',
  iban: '',
  bic: '',
  tfn: '',
  superForm: EMPTY_SUPER_FORM,
  emergencyName: '',
  emergencyPhone: '',
  qualifications: [],
  insurance: [],
  dlLicence: '',
  dlLicenceClass: '',
  dlLicenceExpiry: null,
  dlEtagProvider: '',
  dlEtagNumber: '',
  dlHasFuelCard: null,
  dlFuelProvider: '',
  dlFuelCardNumber: '',
  dlFuelExpiry: '',
};

export type EmployeeStepProps = {
  data: EmployeeSignupData;
  update: (changes: Partial<EmployeeSignupData>) => void;
  onNext: () => void;
  /** "Next" label: returns to Review when a step was opened from there. */
  nextLabel: string;
};

export type EmployeeStepId = 'account' | 'join' | 'personal' | 'bank' | 'super' | 'additional' | 'driver' | 'review';

type StepInfo = { id: EmployeeStepId; name: string; title: string; subtitle: string };

const ALL_STEPS: StepInfo[] = [
  { id: 'account', name: 'Create Account', title: 'Create your account', subtitle: 'Join your employer on NexGain to access your schedule, job information and payments.' },
  { id: 'join', name: 'Join Business', title: 'Join your employer', subtitle: 'Enter the business code or invite link your employer gave you.' },
  { id: 'personal', name: 'Personal Details', title: 'Personal details', subtitle: 'Tell your employer a little about you.' },
  { id: 'bank', name: 'Bank Details', title: 'Bank details', subtitle: 'Where your pay will be sent.' },
  { id: 'super', name: 'Your Super Fund', title: 'Your super fund', subtitle: 'Where your employer pays your superannuation.' },
  { id: 'additional', name: 'Additional Info', title: 'Additional information', subtitle: 'An emergency contact and your qualifications.' },
  // NexGain Delivery & Logistics only (see employeeSteps).
  { id: 'driver', name: 'Driver Details', title: 'Driver details', subtitle: 'Your licence, e-tag and fuel card.' },
  { id: 'review', name: 'Review & Complete', title: 'Review & complete', subtitle: 'Check your details before creating your account.' },
];

/**
 * The steps for this person. "Your super fund" only appears for employees of
 * Australian businesses (see businessUsesSuper); contractors look after their own super.
 */
/** Contractors' "Additional info" step: their licences and insurance (no payroll questions). */
const CONTRACTOR_ADDITIONAL: StepInfo = {
  id: 'additional',
  name: 'Licences & Insurance',
  title: 'Licences & insurance',
  subtitle: 'An emergency contact, your licences and your insurance.',
};

export function employeeSteps(data: Pick<EmployeeSignupData, 'business' | 'employmentType'>): StepInfo[] {
  const contractor = data.employmentType === 'Contractor';
  // Chair renters (NexGain Bookings) aren't paid by the shop, so no super or TFN either.
  const superStep = businessUsesSuper(data.business) && !contractor && data.employmentType !== 'Chair renter';
  const driverStep = data.business?.systemType === 'delivery';
  return ALL_STEPS.filter((s) => (s.id !== 'super' || superStep) && (s.id !== 'driver' || driverStep)).map((s) => (contractor && s.id === 'additional' ? CONTRACTOR_ADDITIONAL : s));
}

export const SUPER_FUNDS = [
  'AustralianSuper',
  'Australian Retirement Trust',
  'Aware Super',
  'UniSuper',
  'Hostplus',
  'Cbus',
  'Rest',
  'HESTA',
  'CareSuper',
  'Colonial First State',
  'AMP',
  'MLC',
  'Spirit Super',
  'Other',
] as const;

/** Pulls the code out of an invite link like nexgain://join/BUXTON2026. */
export function codeFromLink(link: string) {
  const text = link.trim();
  const match = text.match(/join\/([A-Za-z0-9-]+)/i) ?? text.match(/[?&]code=([A-Za-z0-9-]+)/i);
  return match ? match[1].toUpperCase() : null;
}

/** The bank boxes in the shape the shared bank checks use. */
export function signupBankForm(data: EmployeeSignupData): BankForm {
  return {
    accountName: data.accountName,
    branchCode: data.bsb,
    accountNumber: data.accountNumber,
    accountType: data.accountType,
    iban: data.iban,
    bic: data.bic,
  };
}

/** "123456" -> "123-456" */
export const formatBsb = (t: string) => {
  const d = t.replace(/\D/g, '').slice(0, 6);
  return d.length > 3 ? `${d.slice(0, 3)}-${d.slice(3)}` : d;
};

/** "123456789" -> "123 456 789" */
export const formatTfn = (t: string) => t.replace(/\D/g, '').slice(0, 9).replace(/(\d{3})(?=\d)/g, '$1 ');

export const maskLast4 = (digits: string) => {
  const d = digits.replace(/\D/g, '');
  return d ? `**** ${d.slice(-4)}` : '—';
};
