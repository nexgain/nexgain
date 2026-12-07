// NexGain Real Estate (System 6): the app's data. Everything is stored in
// Supabase (supabase/migrations/20261221000000_real_estate.sql); row level
// security means an owner only ever sees their own business.
//
//   Settings     Solo ("It's just me") or Agency, default fee %, default split %.
//   Listings     Appraisal -> Listed -> Under offer -> Settling -> Settled. The
//                database works out the fee when one is marked Settled.
//   Leads        Buyer / seller leads with automatic follow-up dates.
//   Events       The schedule: open homes, appraisals, inspections, calls.
//   Rentals      The rent roll (agencies).
//   Agents       An agency's agents and their pay setup (agencies).
//   Commissions  One per settled sale with an agent (agencies).
// Listings, leads, events, rentals and commissions are linked to an agent_id,
// ready for the agent app later.
import { useEffect } from 'react';

import { businessStore, useBusiness } from '@/data/business';
import { createStore } from '@/data/store';
import { systemOf } from '@/data/systems';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReMode = 'solo' | 'agency';
export type ReSettings = {
  mode: ReMode;
  defaultFeePercent: number;
  defaultSplitPercent: number;
  /** Commission-only employees: the award's minimum earnings test, per year (set by the owner; null = not set). */
  coMinAnnual?: number | null;
};
export const DEFAULT_RE_SETTINGS: ReSettings = { mode: 'solo', defaultFeePercent: 2.2, defaultSplitPercent: 40, coMinAnnual: null };

// Stored names (kept from the first version): listed = For sale, settling = Under contract, settled = Sold.
export type Stage = 'appraisal' | 'listed' | 'under_offer' | 'settling' | 'settled' | 'for_lease' | 'leased' | 'withdrawn';
export const STAGES: Stage[] = ['appraisal', 'listed', 'under_offer', 'settling', 'settled', 'for_lease', 'leased', 'withdrawn'];
export type ListingType = 'sale' | 'lease';
/** The statuses a sale or a lease listing can have. */
export const STAGES_FOR: Record<ListingType, Stage[]> = {
  sale: ['appraisal', 'listed', 'under_offer', 'settling', 'settled', 'withdrawn'],
  lease: ['for_lease', 'leased', 'withdrawn'],
};
export const STAGE_LABEL: Record<Stage, string> = {
  appraisal: 'Appraisal',
  listed: 'For sale',
  under_offer: 'Under offer',
  settling: 'Under contract',
  settled: 'Sold',
  for_lease: 'For lease',
  leased: 'Leased',
  withdrawn: 'Withdrawn',
};
/** What each status means (shown under the status picker). */
export const STAGE_HELP: Record<Stage, string> = {
  appraisal: 'You’ve appraised it or are pitching for it. Not on the market yet.',
  listed: 'On the market and taking enquiries.',
  under_offer: 'An offer is being negotiated.',
  settling: 'Contracts exchanged: waiting for finance and settlement.',
  settled: 'Sold. Enter the sale price, contract date and settlement date. Commission is payable on settlement.',
  for_lease: 'On the market for rent.',
  leased: 'Leased. Enter the weekly rent and the lease dates.',
  withdrawn: 'Taken off the market.',
};
/** Listed, under offer or under contract: still being worked on. */
export const ACTIVE: Stage[] = ['listed', 'under_offer', 'settling'];

export type ApprovalStatus = 'pending' | 'changes_needed' | 'approved';
export const APPROVAL_LABEL: Record<ApprovalStatus, string> = { pending: 'Pending approval', changes_needed: 'Changes needed', approved: 'Active' };

/** A photo on a listing: its storage path and a short-lived link to show it. */
export type ListingPhoto = { path: string; uri: string | null };

export type Listing = {
  id: string;
  agentId: string | null;
  address: string;
  suburb: string;
  state: string;
  postcode: string;
  propertyType: string;
  beds: number | null;
  baths: number | null;
  cars: number | null;
  priceText: string;
  priceLow: number | null;
  priceHigh: number | null;
  stage: Stage;
  listingType: ListingType;
  landSize: string;
  description: string;
  photos: ListingPhoto[];
  contractDate: string | null;
  weeklyRent: number | null;
  leaseStart: string | null;
  leaseEnd: string | null;
  feeType: 'percent' | 'flat';
  feeFlat: number | null;
  /** A second (selling) agent sharing the sale, and their % of the agents' commission. */
  secondAgentId: string | null;
  secondAgentShare: number;
  /** approved = live ("Active"); pending = waiting for the owner; changes_needed = sent back with a reason. */
  approvalStatus: ApprovalStatus;
  rejectionReason: string;
  submittedAt: string | null;
  /** e.g. "Reassigned from Sam to Jess by the owner", oldest first. */
  history: { at: string; text: string }[];
  vendorName: string;
  vendorPhone: string;
  vendorEmail: string;
  enquiries: number;
  offers: number;
  note: string;
  listedOn: string | null;
  financeDate: string | null;
  settlementDate: string | null;
  salePrice: number | null;
  feePercent: number | null;
  /** Worked out by the database when it settles. */
  feeAmount: number | null;
  gstAmount: number | null;
  settledAt: string | null;
  createdAt: string;
};

export type LeadKind = 'buyer' | 'seller' | 'landlord' | 'tenant' | 'other';
export type LeadStatus = 'new' | 'contacted' | 'hot' | 'won' | 'lost';
export const LEAD_KIND_LABEL: Record<LeadKind, string> = { buyer: 'Buyer', seller: 'Seller', landlord: 'Landlord', tenant: 'Tenant', other: 'Other' };
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = { new: 'New', contacted: 'Contacted', hot: 'Hot', won: 'Won', lost: 'Lost' };

export type Lead = {
  id: string;
  agentId: string | null;
  listingId: string | null;
  name: string;
  phone: string;
  email: string;
  kind: LeadKind;
  wants: string;
  status: LeadStatus;
  followUpDays: number;
  nextFollowUp: string | null;
  lastContactedAt: string | null;
  notes: string;
  createdAt: string;
};

export type EventKind = 'open_home' | 'appraisal' | 'inspection' | 'call' | 'auction' | 'settlement' | 'meeting' | 'other';
export const EVENT_KIND_LABEL: Record<EventKind, string> = {
  open_home: 'Open home',
  appraisal: 'Appraisal',
  inspection: 'Private inspection',
  call: 'Call',
  auction: 'Auction',
  settlement: 'Settlement',
  meeting: 'Meeting',
  other: 'Other',
};

export type ReEvent = {
  id: string;
  agentId: string | null;
  listingId: string | null;
  kind: EventKind;
  title: string;
  startsAt: string;
  endsAt: string | null;
  notes: string;
  done: boolean;
  /** Open homes: how many groups came through (optional). */
  groupsCount: number | null;
};

export type Rental = {
  id: string;
  agentId: string | null;
  address: string;
  suburb: string;
  landlordName: string;
  tenantName: string;
  tenantPhone: string;
  tenantEmail: string;
  weeklyRent: number;
  leaseStart: string | null;
  leaseEnd: string | null;
  paidTo: string | null;
  vacant: boolean;
  notes: string;
};

/**
 * How an agent is paid (Australian real estate):
 *   retainer   salary / wage + commission: payroll, super on both
 *   wage       salary / wage only (property managers, admin): payroll, the usual rules
 *   commission commission-only EMPLOYEE (Real Estate Industry Award): payroll, super, leave
 *   contractor commission-only ABN contractor: invoices, no payroll, super or leave
 */
/**
 * How someone works with the agency (chosen at sign-up; the owner can change it).
 *   GROUP A, AGENTS (list and sell their own properties):
 *     commission         commission only (an employee: payroll, super, leave on commission)
 *     retainer           retainer (base wage) + commission
 *     salary_commission  salary + commission / bonus
 *     contractor         independent contractor (own ABN): invoices, no payroll or super
 *   GROUP B, STAFF (work for the agency; no listings; shifts instead):
 *     wage               salary only (full-time / part-time)
 *     casual             casual (hourly)
 *     trainee            trainee / junior / learning
 * The rest of the app only checks the group (workerGroupOf), as the database does.
 */
export type PayType = 'commission' | 'retainer' | 'salary_commission' | 'contractor' | 'wage' | 'casual' | 'trainee';
export type WorkerGroup = 'agent' | 'staff';
export const AGENT_PAY_TYPES: PayType[] = ['commission', 'retainer', 'salary_commission', 'contractor'];
export const STAFF_PAY_TYPES: PayType[] = ['wage', 'casual', 'trainee'];
export const PAY_TYPES: PayType[] = [...AGENT_PAY_TYPES, ...STAFF_PAY_TYPES];
export const workerGroupOf = (p: PayType): WorkerGroup => (AGENT_PAY_TYPES.includes(p) ? 'agent' : 'staff');
export const PAY_TYPE_LABEL: Record<PayType, string> = {
  commission: 'Commission only',
  retainer: 'Retainer + commission',
  salary_commission: 'Salary + commission / bonus',
  contractor: 'Independent contractor (own ABN)',
  wage: 'Salary only (full-time or part-time)',
  casual: 'Casual (hourly)',
  trainee: 'Trainee / junior / learning',
};
/** The short description under each option (sign-up and the owner's agent page). */
export const PAY_TYPE_HELP: Record<PayType, string> = {
  commission: 'You earn a share of the commission on every sale. No base wage.',
  retainer: 'You get a base wage (retainer) plus commission on your sales.',
  salary_commission: 'You get a regular salary plus commission or bonuses for sales.',
  contractor: 'You run your own business under the agency’s brand and pay a desk fee or commission split.',
  wage: 'You get a regular wage for set hours, e.g. sales associate, assistant agent, admin or property management support.',
  casual: 'You’re paid by the hour for shifts you’re given.',
  trainee: 'You’re new and learning on the job.',
};
/** How it's paid, for the owner (payroll and super). */
export const PAY_TYPE_PAYROLL: Record<PayType, string> = {
  commission: 'Payroll: commission when it’s payable, with super and leave (Real Estate Industry Award).',
  retainer: 'Payroll: a weekly retainer plus commission when it’s due. Super on both.',
  salary_commission: 'Payroll: their salary each pay plus commission or bonuses when due. Super on both.',
  contractor: 'Not on payroll: no super or leave. They invoice the agency.',
  wage: 'Payroll, like the other systems: their wage for set hours, leave and overtime.',
  casual: 'Payroll: paid by the hour for the shifts they work (clock in / out, casual loading in their rate).',
  trainee: 'Payroll: their wage, like other staff, while they learn.',
};
/** Commission only needs 21+, 12+ months' sales experience and a licence number (also checked by the database). */
export function commissionOnlyProblem(p: { dateOfBirth: Date | null; experienceMonths: number | null; licenceNumber: string }, today = new Date()) {
  if (p.dateOfBirth) {
    const age21 = new Date(p.dateOfBirth.getFullYear() + 21, p.dateOfBirth.getMonth(), p.dateOfBirth.getDate());
    if (age21 > today) return 'Commission only is for agents aged 21 or over. Choose Retainer + commission instead.';
  }
  if ((p.experienceMonths ?? 0) < 12) return 'Commission only needs at least 12 months of real estate sales experience. Choose Retainer + commission instead.';
  if (!p.licenceNumber.trim()) return 'Commission only needs your licence or registration number. Choose Retainer + commission instead.';
  return null;
}
export const AGENT_ROLES = ['Sales Agent', 'Property Manager', 'Sales Associate / Assistant', 'Admin'] as const;
/** A higher split once the agent's agency fees this financial year pass "from". */
export type SplitTier = { from: number; percent: number };

export type Agent = {
  id: string;
  employeeId: string | null;
  name: string;
  email: string;
  phone: string;
  role: string;
  payType: PayType;
  splitPercent: number;
  retainerWeekly: number;
  /** Agents (Group A) list and sell; staff (Group B) have shifts. Worked out from the pay type. */
  workerGroup: WorkerGroup;
  licenceNumber: string;
  experienceMonths: number | null;
  /** Salary + commission: their yearly base salary. */
  baseSalaryAnnual: number;
  /** Retainer agents: commission on top of the retainer, or the retainer offset against it (a draw). */
  retainerMode: 'on_top' | 'draw';
  tiers: SplitTier[];
  /** Property managers: a fixed bonus per new lease / new management. */
  leaseBonus: number;
  managementBonus: number;
  /** Commission-only employees: what the owner confirmed. */
  coLicenceOk: boolean;
  coExperienceOk: boolean;
  coAgreementOk: boolean;
  coAgreementPath: string | null;
  /** Set up by the agent at sign-up: the owner should check the pay setup. */
  needsReview: boolean;
  active: boolean;
};

/** pending = sold, owed once it settles; ready = payable (approve it). */
export type CommissionStatus = 'pending' | 'ready' | 'in_payroll' | 'invoiced' | 'paid';
export type Commission = {
  id: string;
  /** '' for a new-management bonus (that one has a rental). */
  listingId: string;
  rentalId: string | null;
  kind: 'sale' | 'lease_bonus' | 'management_bonus';
  /** Sales: the listing agent or the second (selling) agent. */
  agentRole: 'listing' | 'selling' | 'bonus';
  payableOn: string | null;
  agentId: string | null;
  payType: PayType;
  salePrice: number;
  feeAmount: number;
  splitPercent: number;
  agentAmount: number;
  agencyAmount: number;
  status: CommissionStatus;
  payPeriodStart: string | null;
  payRunId: string | null;
  createdAt: string;
};

// ---------------------------------------------------------------------------
// Rows <-> app
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const sn = (v: unknown) => (typeof v === 'string' && v ? v : null);

const listingFrom = (r: Row): Listing => ({
  id: s(r.id),
  agentId: sn(r.agent_id),
  address: s(r.address),
  suburb: s(r.suburb),
  state: s(r.state),
  postcode: s(r.postcode),
  propertyType: s(r.property_type) || 'House',
  beds: n(r.beds),
  baths: n(r.baths),
  cars: n(r.cars),
  priceText: s(r.price_text),
  priceLow: n(r.price_low),
  priceHigh: n(r.price_high),
  stage: (s(r.stage) || 'appraisal') as Stage,
  listingType: r.listing_type === 'lease' ? 'lease' : 'sale',
  landSize: s(r.land_size),
  description: s(r.description),
  photos: (Array.isArray(r.photos) ? (r.photos as unknown[]) : []).filter((x): x is string => typeof x === 'string').map((path) => ({ path, uri: null })),
  contractDate: sn(r.contract_date),
  weeklyRent: n(r.weekly_rent),
  leaseStart: sn(r.lease_start),
  leaseEnd: sn(r.lease_end),
  feeType: r.fee_type === 'flat' ? 'flat' : 'percent',
  feeFlat: n(r.fee_flat),
  secondAgentId: sn(r.second_agent_id),
  secondAgentShare: n(r.second_agent_share) ?? 50,
  approvalStatus: r.approval_status === 'pending' || r.approval_status === 'changes_needed' ? r.approval_status : 'approved',
  rejectionReason: s(r.rejection_reason),
  submittedAt: sn(r.submitted_at),
  history: (Array.isArray(r.history) ? (r.history as Row[]) : []).map((h) => ({ at: s(h.at), text: s(h.text) })),
  vendorName: s(r.vendor_name),
  vendorPhone: s(r.vendor_phone),
  vendorEmail: s(r.vendor_email),
  enquiries: n(r.enquiries) ?? 0,
  offers: n(r.offers) ?? 0,
  note: s(r.note),
  listedOn: sn(r.listed_on),
  financeDate: sn(r.finance_date),
  settlementDate: sn(r.settlement_date),
  salePrice: n(r.sale_price),
  feePercent: n(r.fee_percent),
  feeAmount: n(r.fee_amount),
  gstAmount: n(r.gst_amount),
  settledAt: sn(r.settled_at),
  createdAt: s(r.created_at),
});

const leadFrom = (r: Row): Lead => ({
  id: s(r.id),
  agentId: sn(r.agent_id),
  listingId: sn(r.listing_id),
  name: s(r.name),
  phone: s(r.phone),
  email: s(r.email),
  kind: (s(r.kind) || 'buyer') as LeadKind,
  wants: s(r.wants),
  status: (s(r.status) || 'new') as LeadStatus,
  followUpDays: n(r.follow_up_days) ?? 3,
  nextFollowUp: sn(r.next_follow_up),
  lastContactedAt: sn(r.last_contacted_at),
  notes: s(r.notes),
  createdAt: s(r.created_at),
});

const eventFrom = (r: Row): ReEvent => ({
  id: s(r.id),
  agentId: sn(r.agent_id),
  listingId: sn(r.listing_id),
  kind: (s(r.kind) || 'other') as EventKind,
  title: s(r.title),
  startsAt: s(r.starts_at),
  endsAt: sn(r.ends_at),
  notes: s(r.notes),
  done: r.done === true,
  groupsCount: n(r.groups_count),
});

const rentalFrom = (r: Row): Rental => ({
  id: s(r.id),
  agentId: sn(r.agent_id),
  address: s(r.address),
  suburb: s(r.suburb),
  landlordName: s(r.landlord_name),
  tenantName: s(r.tenant_name),
  tenantPhone: s(r.tenant_phone),
  tenantEmail: s(r.tenant_email),
  weeklyRent: n(r.weekly_rent) ?? 0,
  leaseStart: sn(r.lease_start),
  leaseEnd: sn(r.lease_end),
  paidTo: sn(r.paid_to),
  vacant: r.vacant === true,
  notes: s(r.notes),
});

const agentFrom = (r: Row): Agent => ({
  id: s(r.id),
  employeeId: sn(r.employee_id),
  name: s(r.name),
  email: s(r.email),
  phone: s(r.phone),
  role: s(r.role) || 'Sales agent',
  payType: (s(r.pay_type) || 'commission') as PayType,
  splitPercent: n(r.split_percent) ?? 0,
  retainerWeekly: n(r.retainer_weekly) ?? 0,
  workerGroup: r.worker_group === 'staff' || r.worker_group === 'agent' ? r.worker_group : workerGroupOf((s(r.pay_type) || 'commission') as PayType),
  licenceNumber: s(r.licence_number),
  experienceMonths: n(r.experience_months),
  baseSalaryAnnual: n(r.base_salary_annual) ?? 0,
  retainerMode: r.retainer_mode === 'draw' ? 'draw' : 'on_top',
  tiers: (Array.isArray(r.tiers) ? (r.tiers as Row[]) : [])
    .map((x) => ({ from: Number(x.from), percent: Number(x.percent) }))
    .filter((x) => Number.isFinite(x.from) && Number.isFinite(x.percent))
    .sort((a, b) => a.from - b.from),
  leaseBonus: n(r.lease_bonus) ?? 0,
  managementBonus: n(r.management_bonus) ?? 0,
  coLicenceOk: r.co_licence_ok === true,
  coExperienceOk: r.co_experience_ok === true,
  coAgreementOk: r.co_agreement_ok === true,
  coAgreementPath: sn(r.co_agreement_path),
  needsReview: r.needs_review === true,
  active: r.active !== false,
});

const commissionFrom = (r: Row): Commission => ({
  id: s(r.id),
  listingId: s(r.listing_id),
  rentalId: sn(r.rental_id),
  kind: r.kind === 'lease_bonus' || r.kind === 'management_bonus' ? r.kind : 'sale',
  agentRole: r.agent_role === 'selling' || r.agent_role === 'bonus' ? r.agent_role : 'listing',
  payableOn: sn(r.payable_on),
  agentId: sn(r.agent_id),
  payType: (s(r.pay_type) || 'commission') as PayType,
  salePrice: n(r.sale_price) ?? 0,
  feeAmount: n(r.fee_amount) ?? 0,
  splitPercent: n(r.split_percent) ?? 0,
  agentAmount: n(r.agent_amount) ?? 0,
  agencyAmount: n(r.agency_amount) ?? 0,
  status: (s(r.status) || 'ready') as CommissionStatus,
  payPeriodStart: sn(r.pay_period_start),
  payRunId: sn(r.pay_run_id),
  createdAt: s(r.created_at),
});

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

export type RealEstateState = {
  loaded: boolean;
  /** The database update hasn't been run yet. */
  notReady: boolean;
  settings: ReSettings;
  listings: Listing[];
  leads: Lead[];
  events: ReEvent[];
  rentals: Rental[];
  agents: Agent[];
  commissions: Commission[];
};

const EMPTY: RealEstateState = { loaded: false, notReady: false, settings: DEFAULT_RE_SETTINGS, listings: [], leads: [], events: [], rentals: [], agents: [], commissions: [] };
export const realEstateStore = createStore<RealEstateState>(EMPTY);
export const useRealEstate = () => realEstateStore.use();
export const useReSettings = () => realEstateStore.use().settings;
export const useIsAgency = () => realEstateStore.use().settings.mode === 'agency';

const notReadyError = (m: string) => /could not find|does not exist|schema cache/i.test(m);
const businessId = () => businessStore.get()?.id ?? null;

export async function loadRealEstate() {
  const id = businessId();
  if (!id) return;
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const [st, listings, leads, events, rentals, agents, commissions] = await Promise.all([
    supabase.from('re_settings').select('*').eq('business_id', id).maybeSingle(),
    supabase.from('re_listings').select('*').eq('business_id', id).order('created_at', { ascending: false }).limit(2000),
    supabase.from('re_leads').select('*').eq('business_id', id).order('created_at', { ascending: false }).limit(2000),
    supabase.from('re_events').select('*').eq('business_id', id).gte('starts_at', since).order('starts_at').limit(2000),
    supabase.from('re_rentals').select('*').eq('business_id', id).order('address').limit(5000),
    supabase.from('re_agents').select('*').eq('business_id', id).order('name'),
    supabase.from('re_commissions').select('*').eq('business_id', id).order('created_at', { ascending: false }).limit(2000),
  ]);
  const err = st.error ?? listings.error ?? leads.error ?? events.error ?? rentals.error ?? agents.error ?? commissions.error;
  if (err) {
    if (!notReadyError(err.message)) console.warn('Could not load real estate data:', err.message);
    realEstateStore.set({ ...EMPTY, loaded: true, notReady: notReadyError(err.message) });
    return;
  }
  const row = st.data as Row | null;
  realEstateStore.set({
    loaded: true,
    notReady: false,
    settings: row
      ? { mode: row.mode === 'agency' ? 'agency' : 'solo', defaultFeePercent: n(row.default_fee_percent) ?? 2.2, defaultSplitPercent: n(row.default_split_percent) ?? 40, coMinAnnual: n(row.co_min_annual) }
      : DEFAULT_RE_SETTINGS,
    listings: await withPhotoLinks(((listings.data ?? []) as Row[]).map(listingFrom)),
    leads: ((leads.data ?? []) as Row[]).map(leadFrom),
    events: ((events.data ?? []) as Row[]).map(eventFrom),
    rentals: ((rentals.data ?? []) as Row[]).map(rentalFrom),
    agents: ((agents.data ?? []) as Row[]).map(agentFrom),
    commissions: ((commissions.data ?? []) as Row[]).map(commissionFrom),
  });
}

/** Loads the real estate data for a NexGain Real Estate business (owner layout). */
export function useRealEstateSync() {
  const business = useBusiness();
  const id = business?.id ?? null;
  const on = systemOf(business) === 'realestate';
  useEffect(() => {
    if (!id || !on) return;
    loadRealEstate();
    // Listings an agent adds or changes (and commission when a sale settles)
    // show on the owner's phone straight away, and the owner's changes on the agent's.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => loadRealEstate().catch(() => {}), 400);
    };
    const channel = supabase
      .channel(`realestate-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 're_listings', filter: `business_id=eq.${id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 're_commissions', filter: `business_id=eq.${id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 're_agents', filter: `business_id=eq.${id}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 're_events', filter: `business_id=eq.${id}` }, reload)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
      realEstateStore.set(EMPTY);
    };
  }, [id, on]);
}

const friendly = (m: string, what: string) =>
  notReadyError(m)
    ? 'Real estate isn’t switched on yet (the database update hasn’t been run).'
    : /sale price/i.test(m)
      ? 'Enter the sale price to mark it as sold.'
      : /commission only|only agents can|only be given to agents|waiting for the owner|licence or registration/i.test(m)
        ? m.replace(/^.*?ERROR:\s*/i, '')
      : /already being paid/i.test(m)
        ? m.replace(/^.*?ERROR:\s*/i, '')
        : /network|fetch/i.test(m)
          ? 'Couldn’t save. Check your internet connection and try again.'
          : `Couldn’t save the ${what}. Please try again.`;

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export async function saveReSettings(changes: Partial<ReSettings>): Promise<string | null> {
  const id = businessId();
  if (!id) return 'Please log in again.';
  const next = { ...realEstateStore.get().settings, ...changes };
  const { error } = await supabase.from('re_settings').upsert({
    business_id: id,
    mode: next.mode,
    default_fee_percent: next.defaultFeePercent,
    default_split_percent: next.defaultSplitPercent,
    ...(next.coMinAnnual !== undefined ? { co_min_annual: next.coMinAnnual } : {}),
    updated_at: new Date().toISOString(),
  });
  if (error) return friendly(error.message, 'settings');
  realEstateStore.set((st) => ({ ...st, settings: next }));
  return null;
}

/** Sign-up: the first settings for a new business (it isn't in the store yet). */
export async function saveSignupReSettings(id: string, settings: ReSettings): Promise<string | null> {
  const { error } = await supabase.from('re_settings').upsert({
    business_id: id,
    mode: settings.mode,
    default_fee_percent: settings.defaultFeePercent,
    default_split_percent: settings.defaultSplitPercent,
  });
  return error ? friendly(error.message, 'settings') : null;
}

export type ListingDraft = Omit<Listing, 'id' | 'feeAmount' | 'gstAmount' | 'settledAt' | 'createdAt' | 'approvalStatus' | 'rejectionReason' | 'submittedAt' | 'history'> & { id: string | null };

export async function saveListing(d: ListingDraft): Promise<{ listing: Listing | null; error: string | null }> {
  const id = businessId();
  if (!id) return { listing: null, error: 'Please log in again.' };
  const cols = {
    business_id: id,
    agent_id: d.agentId,
    address: d.address.trim(),
    suburb: d.suburb.trim(),
    state: d.state.trim(),
    postcode: d.postcode.trim(),
    property_type: d.propertyType,
    beds: d.beds,
    baths: d.baths,
    cars: d.cars,
    price_text: d.priceText.trim(),
    price_low: d.priceLow,
    price_high: d.priceHigh,
    stage: d.stage,
    vendor_name: d.vendorName.trim(),
    vendor_phone: d.vendorPhone.trim(),
    vendor_email: d.vendorEmail.trim(),
    enquiries: d.enquiries,
    offers: d.offers,
    note: d.note.trim(),
    listed_on: d.listedOn,
    finance_date: d.financeDate,
    settlement_date: d.settlementDate,
    sale_price: d.salePrice,
    fee_percent: d.feePercent,
    listing_type: d.listingType,
    land_size: d.landSize.trim(),
    description: d.description.trim(),
    photos: d.photos.map((ph) => ph.path),
    contract_date: d.contractDate,
    weekly_rent: d.weeklyRent,
    lease_start: d.leaseStart,
    lease_end: d.leaseEnd,
    fee_type: d.feeType,
    fee_flat: d.feeFlat,
    second_agent_id: d.secondAgentId,
    second_agent_share: d.secondAgentShare,
  };
  const q = d.id ? supabase.from('re_listings').update(cols).eq('id', d.id) : supabase.from('re_listings').insert(cols);
  const { data, error } = await q.select('*').single();
  if (error) return { listing: null, error: friendly(error.message, 'listing') };
  // Keep the photo links already shown (new ones are signed below).
  const saved = { ...listingFrom(data as Row), photos: d.photos.map((ph) => ({ path: ph.path, uri: ph.uri })) };
  realEstateStore.set((st) => ({ ...st, listings: [saved, ...st.listings.filter((l) => l.id !== saved.id)] }));
  // Settling may have made (or removed) a commission.
  if (realEstateStore.get().settings.mode === 'agency') loadCommissions();
  return { listing: saved, error: null };
}

export async function deleteListing(listingId: string): Promise<string | null> {
  const { error } = await supabase.from('re_listings').delete().eq('id', listingId);
  if (error) return friendly(error.message, 'listing');
  realEstateStore.set((st) => ({ ...st, listings: st.listings.filter((l) => l.id !== listingId) }));
  return null;
}

/** Quick change of stage from a listing card. */
export async function setListingStage(listing: Listing, stage: Stage, salePrice?: number | null) {
  return saveListing({ ...listing, stage, salePrice: salePrice !== undefined ? salePrice : listing.salePrice });
}

export type LeadDraft = Omit<Lead, 'id' | 'createdAt' | 'lastContactedAt'> & { id: string | null };

export async function saveLead(d: LeadDraft): Promise<{ lead: Lead | null; error: string | null }> {
  const id = businessId();
  if (!id) return { lead: null, error: 'Please log in again.' };
  const cols = {
    business_id: id,
    agent_id: d.agentId,
    listing_id: d.listingId,
    name: d.name.trim(),
    phone: d.phone.trim(),
    email: d.email.trim(),
    kind: d.kind,
    wants: d.wants.trim(),
    status: d.status,
    follow_up_days: d.followUpDays,
    next_follow_up: d.nextFollowUp,
    notes: d.notes.trim(),
  };
  const q = d.id ? supabase.from('re_leads').update(cols).eq('id', d.id) : supabase.from('re_leads').insert(cols);
  const { data, error } = await q.select('*').single();
  if (error) return { lead: null, error: friendly(error.message, 'lead') };
  const saved = leadFrom(data as Row);
  realEstateStore.set((st) => ({ ...st, leads: [saved, ...st.leads.filter((l) => l.id !== saved.id)] }));
  return { lead: saved, error: null };
}

/** Called or emailed: the next follow-up moves on by the lead's follow-up days (worked out by the database). */
export async function markContacted(lead: Lead): Promise<string | null> {
  const { data, error } = await supabase
    .from('re_leads')
    .update({ last_contacted_at: new Date().toISOString(), status: lead.status === 'new' ? 'contacted' : lead.status })
    .eq('id', lead.id)
    .select('*')
    .single();
  if (error) return friendly(error.message, 'lead');
  const saved = leadFrom(data as Row);
  realEstateStore.set((st) => ({ ...st, leads: st.leads.map((l) => (l.id === saved.id ? saved : l)) }));
  return null;
}

export async function deleteLead(leadId: string): Promise<string | null> {
  const { error } = await supabase.from('re_leads').delete().eq('id', leadId);
  if (error) return friendly(error.message, 'lead');
  realEstateStore.set((st) => ({ ...st, leads: st.leads.filter((l) => l.id !== leadId) }));
  return null;
}

export type EventDraft = Omit<ReEvent, 'id'> & { id: string | null };

export async function saveEvent(d: EventDraft): Promise<string | null> {
  const id = businessId();
  if (!id) return 'Please log in again.';
  const cols = {
    business_id: id,
    agent_id: d.agentId,
    listing_id: d.listingId,
    kind: d.kind,
    title: d.title.trim(),
    starts_at: d.startsAt,
    ends_at: d.endsAt,
    notes: d.notes.trim(),
    done: d.done,
    ...(d.groupsCount !== undefined ? { groups_count: d.groupsCount } : {}),
  };
  const q = d.id ? supabase.from('re_events').update(cols).eq('id', d.id) : supabase.from('re_events').insert(cols);
  const { data, error } = await q.select('*').single();
  if (error) return friendly(error.message, 'appointment');
  const saved = eventFrom(data as Row);
  realEstateStore.set((st) => ({ ...st, events: [...st.events.filter((e) => e.id !== saved.id), saved].sort((a, b) => a.startsAt.localeCompare(b.startsAt)) }));
  return null;
}

export async function deleteEvent(eventId: string): Promise<string | null> {
  const { error } = await supabase.from('re_events').delete().eq('id', eventId);
  if (error) return friendly(error.message, 'appointment');
  realEstateStore.set((st) => ({ ...st, events: st.events.filter((e) => e.id !== eventId) }));
  return null;
}

export type RentalDraft = Omit<Rental, 'id'> & { id: string | null };

export async function saveRental(d: RentalDraft): Promise<string | null> {
  const id = businessId();
  if (!id) return 'Please log in again.';
  const cols = {
    business_id: id,
    agent_id: d.agentId,
    address: d.address.trim(),
    suburb: d.suburb.trim(),
    landlord_name: d.landlordName.trim(),
    tenant_name: d.tenantName.trim(),
    tenant_phone: d.tenantPhone.trim(),
    tenant_email: d.tenantEmail.trim(),
    weekly_rent: d.weeklyRent,
    lease_start: d.leaseStart,
    lease_end: d.leaseEnd,
    paid_to: d.paidTo,
    vacant: d.vacant,
    notes: d.notes.trim(),
  };
  const q = d.id ? supabase.from('re_rentals').update(cols).eq('id', d.id) : supabase.from('re_rentals').insert(cols);
  const { data, error } = await q.select('*').single();
  if (error) return friendly(error.message, 'rental');
  const saved = rentalFrom(data as Row);
  realEstateStore.set((st) => ({ ...st, rentals: [...st.rentals.filter((r) => r.id !== saved.id), saved].sort((a, b) => a.address.localeCompare(b.address)) }));
  return null;
}

export async function deleteRental(rentalId: string): Promise<string | null> {
  const { error } = await supabase.from('re_rentals').delete().eq('id', rentalId);
  if (error) return friendly(error.message, 'rental');
  realEstateStore.set((st) => ({ ...st, rentals: st.rentals.filter((r) => r.id !== rentalId) }));
  return null;
}

export type AgentDraft = Omit<Agent, 'id' | 'workerGroup'> & { id: string | null };

export async function saveAgent(d: AgentDraft): Promise<{ agent: Agent | null; error: string | null }> {
  const id = businessId();
  if (!id) return { agent: null, error: 'Please log in again.' };
  const cols = {
    business_id: id,
    employee_id: d.employeeId,
    name: d.name.trim(),
    email: d.email.trim(),
    phone: d.phone.trim(),
    role: d.role.trim() || 'Sales agent',
    pay_type: d.payType,
    split_percent: d.splitPercent,
    retainer_weekly: d.payType === 'retainer' ? d.retainerWeekly : 0,
    retainer_mode: d.retainerMode,
    licence_number: d.licenceNumber.trim(),
    experience_months: d.experienceMonths,
    base_salary_annual: d.payType === 'salary_commission' ? d.baseSalaryAnnual : 0,
    tiers: d.tiers,
    lease_bonus: d.leaseBonus,
    management_bonus: d.managementBonus,
    co_licence_ok: d.coLicenceOk,
    co_experience_ok: d.coExperienceOk,
    co_agreement_ok: d.coAgreementOk,
    co_agreement_path: d.coAgreementPath,
    ...(d.payType === 'commission' && d.coLicenceOk && d.coExperienceOk && d.coAgreementOk ? { co_confirmed_at: new Date().toISOString() } : {}),
    // Saved by the owner: they've checked the pay setup.
    needs_review: false,
    active: d.active,
  };
  const q = d.id ? supabase.from('re_agents').update(cols).eq('id', d.id) : supabase.from('re_agents').insert(cols);
  const { data, error } = await q.select('*').single();
  if (error) return { agent: null, error: /unique/i.test(error.message) ? 'That staff member is already linked to another agent.' : friendly(error.message, 'agent') };
  const saved = agentFrom(data as Row);
  realEstateStore.set((st) => ({ ...st, agents: [...st.agents.filter((a) => a.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)) }));
  return { agent: saved, error: null };
}

export async function loadCommissions() {
  const id = businessId();
  if (!id) return;
  const { data, error } = await supabase.from('re_commissions').select('*').eq('business_id', id).order('created_at', { ascending: false }).limit(2000);
  if (!error) realEstateStore.set((st) => ({ ...st, commissions: ((data ?? []) as Row[]).map(commissionFrom) }));
}

/** Agencies: an employee's commission goes into a pay period's payroll; a contractor's is marked as invoiced or paid. */
export async function setCommissionStatus(c: Commission, status: CommissionStatus, payPeriodStart: string | null = null): Promise<string | null> {
  const { data, error } = await supabase
    .from('re_commissions')
    .update({ status, pay_period_start: payPeriodStart, updated_at: new Date().toISOString() })
    .eq('id', c.id)
    .select('*')
    .single();
  if (error) return friendly(error.message, 'commission');
  const saved = commissionFrom(data as Row);
  realEstateStore.set((st) => ({ ...st, commissions: st.commissions.map((x) => (x.id === saved.id ? saved : x)) }));
  return null;
}

// ---------------------------------------------------------------------------
// Listing photos (private storage: <business id>/<listing id>/<file>)
// ---------------------------------------------------------------------------

const PHOTO_BUCKET = 're-listing-photos';

/** Short-lived links for showing listing photos (1 hour). */
async function withPhotoLinks(listings: Listing[]): Promise<Listing[]> {
  const paths = [...new Set(listings.flatMap((l) => l.photos.map((p) => p.path)))];
  if (paths.length === 0) return listings;
  const { data } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600);
  const links = new Map((data ?? []).filter((x) => x.signedUrl && x.path).map((x) => [x.path as string, x.signedUrl]));
  return listings.map((l) => (l.photos.length ? { ...l, photos: l.photos.map((p) => ({ path: p.path, uri: links.get(p.path) ?? null })) } : l));
}

/** Uploads a photo picked on the phone; returns it ready to add to a listing's photos. */
export async function uploadListingPhoto(listingKey: string, photo: { uri: string; mimeType?: string | null; fileName?: string | null }): Promise<{ photo: ListingPhoto | null; error: string | null }> {
  const id = businessId();
  if (!id) return { photo: null, error: 'Please log in again.' };
  try {
    const body = await (await fetch(photo.uri)).arrayBuffer();
    const ext = (photo.fileName?.split('.').pop() ?? (photo.mimeType?.includes('png') ? 'png' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${id}/${listingKey}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, body, { contentType: photo.mimeType || 'image/jpeg' });
    if (error) return { photo: null, error: notReadyError(error.message) || /bucket/i.test(error.message) ? 'Photos aren’t switched on yet (run the database update).' : 'Couldn’t upload that photo. Please try again.' };
    const { data } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrl(path, 3600);
    return { photo: { path, uri: data?.signedUrl ?? photo.uri }, error: null };
  } catch {
    return { photo: null, error: 'Couldn’t upload that photo. Check your internet connection.' };
  }
}

/** Removes a photo's file (after it's taken off the listing). */
export async function removeListingPhoto(path: string) {
  await supabase.storage.from(PHOTO_BUCKET).remove([path]);
}

// ---------------------------------------------------------------------------
// The agent app
// ---------------------------------------------------------------------------

/** Agent sign-up: their role and how they're paid (the owner checks and confirms it). */
export async function registerAsAgent(
  role: string,
  payType: PayType,
  extra: { licence: string; experienceMonths: number | null; splitPercent: number | null; basePay: number | null } = { licence: '', experienceMonths: null, splitPercent: null, basePay: null },
): Promise<string | null> {
  const { error } = await supabase.rpc('re_register_me', {
    p_role: role,
    p_pay_type: payType,
    p_licence: extra.licence.trim(),
    p_experience_months: extra.experienceMonths,
    p_split: extra.splitPercent,
    p_base: extra.basePay,
  });
  if (!error) return null;
  console.warn('Agent setup was not saved at sign-up:', error.message);
  return 'your role and pay type (ask your agency to set them on the Agents page)';
}

/** ABN contractors: their payable commission was added to an invoice. */
export async function markMyCommissionInvoiced(ids: string[]): Promise<string | null> {
  if (ids.length === 0) return null;
  const { error } = await supabase.rpc('re_mark_my_commission_invoiced', { p_ids: ids });
  if (error) return friendly(error.message, 'commission');
  realEstateStore.set((st) => ({ ...st, commissions: st.commissions.map((c) => (ids.includes(c.id) && c.status === 'ready' ? { ...c, status: 'invoiced' } : c)) }));
  return null;
}

// ---------------------------------------------------------------------------
// Listing approval and reassigning (owner only; the database checks it too)
// ---------------------------------------------------------------------------

async function updateListing(listingId: string, cols: Record<string, unknown>, what: string): Promise<string | null> {
  const { data, error } = await supabase.from('re_listings').update(cols).eq('id', listingId).select('*').single();
  if (error) return friendly(error.message, what);
  const saved = listingFrom(data as Row);
  realEstateStore.set((st) => ({
    ...st,
    listings: st.listings.map((l) => (l.id === saved.id ? { ...saved, photos: l.photos } : l)),
  }));
  return null;
}

/** Owner: approve an agent's listing (it goes live, "Active"). */
export const approveListing = (listingId: string) => updateListing(listingId, { approval_status: 'approved', rejection_reason: '' }, 'listing');

/** Owner: send a listing back to the agent with a reason ("Changes needed"). */
export function sendBackListing(listingId: string, reason: string) {
  if (!reason.trim()) return Promise.resolve('Type the reason so the agent knows what to fix.');
  return updateListing(listingId, { approval_status: 'changes_needed', rejection_reason: reason.trim().slice(0, 1000) }, 'listing');
}

/** Owner: give a listing to another agent (Group A only), or take it off its agent (null). Kept in its history. */
export const reassignListing = (listingId: string, agentId: string | null) => updateListing(listingId, { agent_id: agentId }, 'listing');

/** Listings that need a new agent: current ones with no agent, or whose agent left / moved to staff. */
export function needsAgent(listings: Listing[], agents: Agent[]) {
  const ok = new Set(agents.filter((a) => a.active && a.workerGroup === 'agent').map((a) => a.id));
  return listings.filter((l) => !['settled', 'leased', 'withdrawn'].includes(l.stage) && (!l.agentId || !ok.has(l.agentId)));
}
