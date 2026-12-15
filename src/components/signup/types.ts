// Everything typed during owner sign-up. Held in memory while the owner moves
// between steps (so going back never loses anything) and saved as the business
// profile at the end. The password is never saved.
import type { EmailApp } from '@/data/business';
import type { ChosenApp } from '@/data/business-apps';
import type { SystemType } from '@/data/systems';
import type { ServiceDraft } from '@/systems/bookings/constants/booking-business-types';
import type { CategoryDraft } from '@/systems/retail/constants/retail-business-types';

export type SelectedIndustry = {
  name: string;
  /** null for a custom industry the owner typed themselves. */
  category: string | null;
};

export type SignupData = {
  // Step 1
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  /** Ticked "I agree to the Terms of Service and Privacy Policy" (unticked to start). */
  agreedToTerms: boolean;
  // Step 2
  businessName: string;
  logo: string | null;
  abn: string;
  /** Jobs & quotes (System 1), customer bookings (NexGain Bookings) or retail & stock (NexGain Retail). Blank until chosen. */
  systemType: SystemType | null;
  industryText: string;
  industry: SelectedIndustry | null;
  /** NexGain Bookings only: the business types chosen (ids from booking-business-types.ts), main one first. */
  bookingTypes: string[];
  /** NexGain Hospitality only: the food business type (an id from hospitality-types.ts). */
  hospitalityType: string | null;
  /** NexGain Retail only: the business type picked (an id from retail-business-types.ts). */
  retailType: string | null;
  /** NexGain Entertainment & Leisure only: the venue type (an id from leisure-types.ts). */
  leisureType: string | null;
  /** NexGain Delivery & Logistics only: the delivery business type (an id from delivery-types.ts). */
  deliveryType: string | null;
  // Step 3
  businessType: string;
  teamSize: string;
  vehicles: string;
  yearsOperating: string | null;
  /** Industry the Step 3 defaults were filled in for. */
  prefilledFor: string | null;
  // Step 4
  services: string[];
  /** Industry the Step 4 services were suggested for. */
  servicesFor: string | null;
  /** NexGain Bookings only: the services customers can book (name, length, price). */
  bookingServices: ServiceDraft[];
  /** The booking types the services were suggested for. */
  bookingServicesFor: string | null;
  /** NexGain Bookings only: "Do you do the work yourself?" (null until answered). */
  ownerWorks: boolean | null;
  /** NexGain Hospitality only: the starter menu categories (editable). */
  menuCategories: string[];
  /** The hospitality type the menu categories were suggested for. */
  menuCategoriesFor: string | null;
  /** NexGain Entertainment & Leisure only: the venue's sales types (editable). */
  leisureSalesTypes: string[];
  /** The venue type the sales types were suggested for. */
  leisureSalesTypesFor: string | null;
  /** NexGain Retail only: the product categories the shop starts with. */
  retailCategories: CategoryDraft[];
  /** The retail type the categories were suggested for. */
  retailCategoriesFor: string | null;
  /** NexGain Real Estate only: "It's just me" (solo) or "I run an agency with staff" (null until chosen). */
  reMode: 'solo' | 'agency' | null;
  /** NexGain Real Estate only: the default agency fee % (GST included), as typed. */
  reFeePercent: string;
  /** NexGain Real Estate agencies only: the default commission split (agent's %), as typed. */
  reSplitPercent: string;
  /** NexGain Delivery & Logistics only (step 4, "Your delivery setup"), as typed. */
  dlDepot: string;
  /** Employee drivers' usual hourly rate. */
  dlHourlyRate: string;
  /** Subcontractors' usual rate per drop, and their cut of it (%). */
  dlRatePerDrop: string;
  dlSubbieCut: string;
  /** Who pays for fuel by default. */
  dlFuelPaidBy: 'business' | 'driver';
  /** NexGain E-commerce only: the business type (src/systems/ecommerce/constants/ecommerce-types.ts). */
  ecType: string | null;
  /** NexGain E-commerce: where they sell (SELLING_CHANNELS ids). */
  ecChannels: string[];
  /** NexGain E-commerce: how they fulfil orders (FULFILMENT_METHODS ids). */
  ecFulfilment: string[];
  /** The business type the fulfilment methods were suggested for. */
  ecFulfilmentFor: string | null;
  /** NexGain E-commerce: "Do you have staff?" (null until answered). No = payroll etc. hidden. */
  ecHasStaff: boolean | null;
  /** NexGain E-commerce: "Do you use contractors?" (VAs, photographers...). */
  ecContractors: boolean | null;
  /** NexGain E-commerce: "Do you also sell in person?" (markets / pop-ups: card machine connections). */
  ecInPerson: boolean | null;
  /** NexGain E-commerce: the product categories they start with. */
  ecCategories: { key: string; name: string }[];
  /** The business type the categories were suggested for. */
  ecCategoriesFor: string | null;
  // Step 6
  financialYearStartMonth: number;
  gstRegistered: boolean;
  currency: string;
  /** e.g. "AU" (see COUNTRIES). Required; blank until chosen. */
  country: string;
  /** Australian businesses only: the default super fund for staff who choose it. */
  superFundName: string;
  superFundUsi: string;
  superFundAbn: string;
  /** New Zealand only: the owner's bank (see NZ_BANKS), which decides the payroll file. */
  bank: string;
  trackGstInReports: boolean;
  // Step 7
  emailApp: EmailApp;
  businessEmail: string;
  bankAccountName: string;
  bankBsb: string;
  bankAccountNumber: string;
  /** Apps the owner uses (not connected yet), saved once the business is created. */
  apps: ChosenApp[];
};

export const EMPTY_SIGNUP: SignupData = {
  fullName: '',
  email: '',
  password: '',
  confirmPassword: '',
  agreedToTerms: false,
  businessName: '',
  logo: null,
  abn: '',
  systemType: null,
  industryText: '',
  industry: null,
  bookingTypes: [],
  hospitalityType: null,
  retailType: null,
  leisureType: null,
  deliveryType: null,
  // The business structure (Sole Trader, Company...): empty until the owner picks one.
  businessType: '',
  teamSize: '1–5',
  vehicles: '0',
  yearsOperating: null,
  prefilledFor: null,
  services: [],
  servicesFor: null,
  bookingServices: [],
  bookingServicesFor: null,
  ownerWorks: null,
  menuCategories: [],
  menuCategoriesFor: null,
  leisureSalesTypes: [],
  leisureSalesTypesFor: null,
  retailCategories: [],
  retailCategoriesFor: null,
  reMode: null,
  reFeePercent: '2.2',
  reSplitPercent: '40',
  dlDepot: '',
  dlHourlyRate: '32',
  dlRatePerDrop: '2.50',
  dlSubbieCut: '85',
  dlFuelPaidBy: 'business',
  ecType: null,
  ecChannels: [],
  ecFulfilment: [],
  ecFulfilmentFor: null,
  ecHasStaff: null,
  ecContractors: null,
  ecInPerson: null,
  ecCategories: [],
  ecCategoriesFor: null,
  financialYearStartMonth: 7,
  gstRegistered: true,
  currency: 'AUD – Australian Dollar',
  country: '',
  superFundName: '',
  superFundUsi: '',
  superFundAbn: '',
  bank: '',
  trackGstInReports: true,
  emailApp: 'gmail',
  businessEmail: '',
  bankAccountName: '',
  bankBsb: '',
  bankAccountNumber: '',
  apps: [],
};

export type StepProps = {
  data: SignupData;
  update: (changes: Partial<SignupData>) => void;
  onNext: () => void;
};

export const STEP_NAMES = [
  'Create Account',
  'Business Details',
  'Business Type',
  'Services',
  'Subscription',
  'Financial Year',
  'Email & Bank',
  'Team & Payroll',
] as const;
