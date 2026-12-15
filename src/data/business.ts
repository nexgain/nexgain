// The owner's business profile, created during owner sign-up and read by the
// Dashboard, Quotes & Invoices, Business Profile and employee sign-up.
// Stored online (Supabase "businesses" table) and loaded after logging in.
import { Platform } from 'react-native';

import type { PaySchedule } from '@/data/pay-schedule';
import { businessUsesGst } from '@/data/super-rules';
import { createStore } from '@/data/store';
import { toSystemType, type SystemType } from '@/data/systems';
import { supabase } from '@/lib/supabase';

/** Australian GST rate, charged on quotes and invoices when GST registered. */
export const GST_RATE = 0.1;

export type BusinessProfile = {
  /** Database id; null only while sign-up is still in progress. */
  id: string | null;
  ownerName: string;
  email: string;
  businessName: string;
  /** Logo as a data URI so it can be shown anywhere and printed on PDFs. */
  logo: string | null;
  abn: string;
  industry: string;
  industryCategory: string | null;
  businessType: string;
  teamSize: string;
  vehicles: string;
  yearsOperating: string;
  services: string[];
  plan: 'basic';
  /** Month the financial year starts (1 = January ... 7 = July). */
  financialYearStartMonth: number;
  gstRegistered: boolean;
  currency: string;
  /** Country chosen at sign-up, e.g. "AU" (null for older businesses not yet set). Decides the bank payment file. */
  country: string | null;
  trackGstInReports: boolean;
  bankConnected: boolean;
  accountingSoftware: string | null;
  /** Email app quotes and invoices are sent from. */
  emailApp: EmailApp;
  /** Address customers see and reply to (falls back to the login email). */
  businessEmail: string;
  /** Business phone, shown in job reminders. */
  phone: string;
  /** Automatic job reminders for clients (see src/data/reminders.ts). */
  reminders: ReminderSettings;
  /** The owner ticked "Don't show this again" on the quote "no time selected" pop-up. */
  hideNoTimeWarning?: boolean;
  /** Code employees will use to join this business. */
  inviteCode: string;
  createdAt: string;
  /** When overtime starts (owner only). Missing until loaded; see overtimeRulesOf(). */
  overtimeRules?: OvertimeRules;
  /** Super rate, e.g. 0.12. Missing until loaded; see superRateOf(). */
  superRate?: number;
  /** Which pay items count towards super. Missing until loaded; see superIncludesOf(). */
  superIncludes?: SuperIncludes;
  /**
   * Flat tax rate (e.g. 0.2) the owner entered, used only when there are no
   * tax brackets for the business's country yet (see config/tax-brackets.ts).
   */
  manualTaxRate?: number | null;
  /** "Link expenses to jobs" on the Transactions page: NexGain suggests which job each expense was for. Off by default. */
  linkExpensesToJobs?: boolean;
  /** Weekly or fortnightly, and the day pay periods start (see src/data/pay-schedule.ts). Missing = weekly, Monday to Sunday. */
  paySchedule?: PaySchedule;
  /**
   * Which NexGain system the business uses (see src/data/systems.ts): System 1
   * ('service') or NexGain Bookings ('bookings'). Set at sign-up; missing = 'service'.
   */
  systemType?: SystemType;
  /** Time zone, e.g. "Europe/London". Used by NexGain Bookings; System 1 shows Brisbane time. */
  timezone?: string;
};

/**
 * The business's overtime rules. Daily only for now; weekly, double-time or
 * weekend rules can be added here later.
 */
export type OvertimeRules = {
  /** Hours worked past this in a single day are overtime. */
  dailyAfterHours: number;
};

/**
 * Reminder emails sent to clients at 9:00 am business time, a week before and the
 * day before each job, by the server (send-reminders Edge Function). Blank subject
 * or message = the default wording.
 */
export type ReminderSettings = {
  enabled: boolean;
  weekBefore: boolean;
  dayBefore: boolean;
  subject: string;
  message: string;
  /** Which connected account sends them when both are connected (null = automatic). */
  provider: 'google' | 'microsoft' | null;
};

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false,
  weekBefore: true,
  dayBefore: true,
  subject: '',
  message: '',
  provider: null,
};

export const DEFAULT_OVERTIME_RULES: OvertimeRules = { dailyAfterHours: 8 };

/** The saved pay schedule, or undefined (weekly, Monday to Sunday) when it isn't set or isn't valid. */
function payScheduleFromRow(v: BusinessRow['pay_schedule']): PaySchedule | undefined {
  if (!v || (v.frequency !== 'weekly' && v.frequency !== 'fortnightly')) return undefined;
  const day = Number(v.start_day);
  if (!Number.isInteger(day) || day < 0 || day > 6 || !/^\d{4}-\d{2}-\d{2}$/.test(v.anchor ?? '')) return undefined;
  return { frequency: v.frequency, startDay: day, anchor: v.anchor!, from: v.from && /^\d{4}-\d{2}-\d{2}$/.test(v.from) ? v.from : null };
}

export function overtimeRulesOf(profile: BusinessProfile | null): OvertimeRules {
  return profile?.overtimeRules ?? DEFAULT_OVERTIME_RULES;
}

/**
 * Superannuation Guarantee rate (12%; Payday Super from 1 July 2026). The
 * business's saved rate (businesses.super_rate) is the one value payroll uses;
 * this is only the default until it's loaded.
 */
export const DEFAULT_SUPER_RATE = 0.12;

export function superRateOf(profile: BusinessProfile | null) {
  return profile?.superRate ?? DEFAULT_SUPER_RATE;
}

/** Kinds of pay. Commissions and allowances aren't entered anywhere yet (always $0). */
export type PayItemType = 'ordinary' | 'overtime' | 'commission' | 'allowance';

export const PAY_ITEM_TYPES: { type: PayItemType; label: string }[] = [
  { type: 'ordinary', label: 'Ordinary hours' },
  { type: 'overtime', label: 'Overtime' },
  { type: 'commission', label: 'Commissions' },
  { type: 'allowance', label: 'Allowances' },
];

/** "Includes super" yes/no for each kind of pay. Qualifying earnings = the pay items set to yes. */
export type SuperIncludes = Record<PayItemType, boolean>;

/** Ordinary pay, commissions and allowances count towards super; overtime doesn't. */
export const DEFAULT_SUPER_INCLUDES: SuperIncludes = { ordinary: true, overtime: false, commission: true, allowance: true };

export function superIncludesOf(profile: BusinessProfile | null): SuperIncludes {
  return profile?.superIncludes ?? DEFAULT_SUPER_INCLUDES;
}

/** "mail" is the Apple Mail app (iPhone only); "other" uses the phone's own email screen. */
export type EmailApp = 'gmail' | 'outlook' | 'mail' | 'other';

export const EMAIL_APPS: { value: EmailApp; label: string }[] = [
  { value: 'gmail', label: 'Gmail' },
  { value: 'outlook', label: 'Outlook' },
  { value: 'mail', label: 'Mail' },
  { value: 'other', label: 'Other' },
];

/** The email apps to offer on this phone: Mail is only on iPhone. */
export const EMAIL_APP_CHOICES = EMAIL_APPS.filter((a) => a.value !== 'mail' || Platform.OS === 'ios');

/** The choice to show as selected: off iPhone, "Mail" works like "Other". */
export function shownEmailApp(app: EmailApp): EmailApp {
  return app === 'mail' && Platform.OS !== 'ios' ? 'other' : app;
}

type BusinessRow = {
  id: string;
  owner_name: string;
  owner_email: string;
  name: string;
  logo: string | null;
  abn: string | null;
  industry: string | null;
  industry_category: string | null;
  business_type: string | null;
  team_size: string | null;
  vehicles: string | null;
  years_operating: string | null;
  services: string[];
  financial_year_start_month: number;
  gst_registered: boolean;
  currency: string;
  country?: string | null;
  track_gst_in_reports: boolean;
  email_app?: EmailApp;
  business_email?: string;
  phone?: string;
  reminders_enabled?: boolean;
  reminder_week_before?: boolean;
  reminder_day_before?: boolean;
  reminder_subject?: string;
  reminder_message?: string;
  reminder_provider?: 'google' | 'microsoft' | null;
  hide_no_time_warning?: boolean;
  invite_code: string;
  created_at: string;
  overtime_rules?: { daily_after_hours?: number | string } | null;
  super_rate?: number | string | null;
  pay_item_super?: Partial<SuperIncludes> | null;
  manual_tax_rate?: number | string | null;
  link_expenses_to_jobs?: boolean | null;
  pay_schedule?: { frequency?: string; start_day?: number; anchor?: string; from?: string | null } | null;
  system_type?: string | null;
  timezone?: string | null;
};

export function fromRow(row: BusinessRow): BusinessProfile {
  return {
    id: row.id,
    ownerName: row.owner_name,
    email: row.owner_email,
    businessName: row.name,
    logo: row.logo,
    abn: row.abn ?? '',
    industry: row.industry ?? '',
    industryCategory: row.industry_category,
    businessType: row.business_type ?? '',
    teamSize: row.team_size ?? '',
    vehicles: row.vehicles ?? '',
    yearsOperating: row.years_operating ?? '',
    services: row.services ?? [],
    plan: 'basic',
    financialYearStartMonth: row.financial_year_start_month,
    gstRegistered: row.gst_registered,
    currency: row.currency,
    country: row.country ?? null,
    trackGstInReports: row.track_gst_in_reports,
    // Not connected yet (no bank / accounting integrations exist).
    bankConnected: false,
    accountingSoftware: null,
    emailApp: row.email_app ?? 'other',
    businessEmail: row.business_email ?? '',
    phone: row.phone ?? '',
    reminders: {
      enabled: row.reminders_enabled ?? DEFAULT_REMINDER_SETTINGS.enabled,
      weekBefore: row.reminder_week_before ?? DEFAULT_REMINDER_SETTINGS.weekBefore,
      dayBefore: row.reminder_day_before ?? DEFAULT_REMINDER_SETTINGS.dayBefore,
      subject: row.reminder_subject ?? '',
      message: row.reminder_message ?? '',
      provider: row.reminder_provider ?? null,
    },
    hideNoTimeWarning: row.hide_no_time_warning ?? false,
    inviteCode: row.invite_code,
    createdAt: row.created_at,
    overtimeRules: {
      dailyAfterHours: Number(row.overtime_rules?.daily_after_hours ?? DEFAULT_OVERTIME_RULES.dailyAfterHours),
    },
    superRate: row.super_rate === null || row.super_rate === undefined ? DEFAULT_SUPER_RATE : Number(row.super_rate),
    superIncludes: { ...DEFAULT_SUPER_INCLUDES, ...row.pay_item_super },
    manualTaxRate: row.manual_tax_rate === null || row.manual_tax_rate === undefined ? null : Number(row.manual_tax_rate),
    linkExpensesToJobs: row.link_expenses_to_jobs ?? false,
    paySchedule: payScheduleFromRow(row.pay_schedule),
    systemType: toSystemType(row.system_type),
    timezone: row.timezone || 'Australia/Brisbane',
  };
}

/** Columns the owner can change after sign-up (invite code and owner stay fixed). */
function toColumns(p: Partial<BusinessProfile>) {
  const cols: Record<string, unknown> = {};
  if (p.ownerName !== undefined) cols.owner_name = p.ownerName;
  if (p.email !== undefined) cols.owner_email = p.email;
  if (p.businessName !== undefined) cols.name = p.businessName;
  if (p.logo !== undefined) cols.logo = p.logo;
  if (p.abn !== undefined) cols.abn = p.abn;
  if (p.industry !== undefined) cols.industry = p.industry;
  if (p.industryCategory !== undefined) cols.industry_category = p.industryCategory;
  if (p.businessType !== undefined) cols.business_type = p.businessType;
  if (p.teamSize !== undefined) cols.team_size = p.teamSize;
  if (p.vehicles !== undefined) cols.vehicles = p.vehicles;
  if (p.yearsOperating !== undefined) cols.years_operating = p.yearsOperating;
  if (p.services !== undefined) cols.services = p.services;
  if (p.financialYearStartMonth !== undefined) cols.financial_year_start_month = p.financialYearStartMonth;
  if (p.gstRegistered !== undefined) cols.gst_registered = p.gstRegistered;
  if (p.currency !== undefined) cols.currency = p.currency;
  if (p.country !== undefined) cols.country = p.country;
  if (p.trackGstInReports !== undefined) cols.track_gst_in_reports = p.trackGstInReports;
  if (p.overtimeRules !== undefined) cols.overtime_rules = { daily_after_hours: p.overtimeRules.dailyAfterHours };
  if (p.superIncludes !== undefined) cols.pay_item_super = p.superIncludes;
  if (p.manualTaxRate !== undefined) cols.manual_tax_rate = p.manualTaxRate;
  if (p.linkExpensesToJobs !== undefined) cols.link_expenses_to_jobs = p.linkExpensesToJobs;
  if (p.timezone !== undefined) cols.timezone = p.timezone;
  if (p.paySchedule !== undefined) {
    cols.pay_schedule = {
      frequency: p.paySchedule.frequency,
      start_day: p.paySchedule.startDay,
      anchor: p.paySchedule.anchor,
      from: p.paySchedule.from,
    };
  }
  if (p.emailApp !== undefined) cols.email_app = p.emailApp;
  if (p.businessEmail !== undefined) cols.business_email = p.businessEmail;
  if (p.phone !== undefined) cols.phone = p.phone;
  if (p.hideNoTimeWarning !== undefined) cols.hide_no_time_warning = p.hideNoTimeWarning;
  if (p.reminders !== undefined) {
    cols.reminders_enabled = p.reminders.enabled;
    cols.reminder_week_before = p.reminders.weekBefore;
    cols.reminder_day_before = p.reminders.dayBefore;
    cols.reminder_subject = p.reminders.subject;
    cols.reminder_message = p.reminders.message;
    cols.reminder_provider = p.reminders.provider;
  }
  return cols;
}

export const businessStore = createStore<BusinessProfile | null>(null);

export function useBusiness() {
  return businessStore.use();
}

/** Loads the signed-in person's business (an owner's own, or an employee's employer). */
export async function loadMyBusiness() {
  const { data, error } = await supabase.from('businesses').select('*').limit(1).maybeSingle<BusinessRow>();
  if (error) throw error;
  businessStore.set(data ? fromRow(data) : null);
  return businessStore.get();
}

export function clearBusiness() {
  pendingChanges = {};
  if (saveTimer) clearTimeout(saveTimer);
  businessStore.set(null);
}

/**
 * Creates the business online at the end of owner sign-up (the owner must be
 * signed in). The database picks a unique invite code, e.g. BUXTON2026.
 */
export async function createBusinessOnline(profile: Omit<BusinessProfile, 'id' | 'inviteCode' | 'createdAt'>) {
  const { data, error } = await supabase.rpc('create_business', {
    p: {
      ...toColumns(profile),
      name: profile.businessName,
      invite_base: inviteBase(profile.ownerName, profile.businessName),
    },
  });
  if (error) throw error;
  const created = fromRow(data as BusinessRow);
  // The email settings and country aren't part of create_business, so save them straight after.
  const { error: emailError } = await supabase
    .from('businesses')
    .update({ email_app: profile.emailApp, business_email: profile.businessEmail, country: profile.country })
    .eq('id', created.id);
  if (emailError) console.warn('Could not save email settings:', emailError.message);
  // NexGain Bookings businesses (System 2). Service businesses keep the database default.
  // Their time zone comes from the phone (e.g. "Europe/London"), so customers'
  // booking times are right wherever the business is.
  if (profile.systemType === 'bookings') {
    const timezone = deviceTimeZone();
    let { error: systemError } = await supabase
      .from('businesses')
      .update(timezone ? { system_type: 'bookings', timezone } : { system_type: 'bookings' })
      .eq('id', created.id);
    // A time zone the database doesn't know: keep the default rather than fail sign-up.
    if (systemError && timezone) {
      ({ error: systemError } = await supabase.from('businesses').update({ system_type: 'bookings' }).eq('id', created.id));
    }
    if (systemError) console.warn('Could not save the booking system:', systemError.message);
  }
  // NexGain Retail businesses (System 3).
  if (profile.systemType === 'retail') {
    const { error: systemError } = await supabase.from('businesses').update({ system_type: 'retail' }).eq('id', created.id);
    if (systemError) console.warn('Could not save the retail system:', systemError.message);
  }
  // NexGain Hospitality businesses (System 4).
  if (profile.systemType === 'hospitality') {
    const { error: systemError } = await supabase.from('businesses').update({ system_type: 'hospitality' }).eq('id', created.id);
    if (systemError) console.warn('Could not save the hospitality system:', systemError.message);
  }
  // NexGain Entertainment & Leisure venues (System 5).
  if (profile.systemType === 'leisure') {
    const { error: systemError } = await supabase.from('businesses').update({ system_type: 'leisure' }).eq('id', created.id);
    if (systemError) console.warn('Could not save the leisure system:', systemError.message);
  }
  // NexGain E-commerce (System 7).
  if (profile.systemType === 'ecommerce') {
    const { error: systemError } = await supabase.from('businesses').update({ system_type: 'ecommerce' }).eq('id', created.id);
    if (systemError) console.warn('Could not save the e-commerce system:', systemError.message);
  }
  // NexGain Real Estate (System 6).
  if (profile.systemType === 'realestate') {
    const { error: systemError } = await supabase.from('businesses').update({ system_type: 'realestate' }).eq('id', created.id);
    if (systemError) console.warn('Could not save the real estate system:', systemError.message);
  }
  // NexGain Delivery & Logistics (System 7).
  if (profile.systemType === 'delivery') {
    const { error: systemError } = await supabase.from('businesses').update({ system_type: 'delivery' }).eq('id', created.id);
    if (systemError) console.warn('Could not save the delivery system:', systemError.message);
  }
  const saved = {
    ...created,
    emailApp: profile.emailApp,
    businessEmail: profile.businessEmail,
    country: profile.country,
    systemType: toSystemType(profile.systemType),
  };
  businessStore.set(saved);
  return saved;
}

/** The phone's or computer's time zone, e.g. "Australia/Sydney" (null if it can't tell). */
function deviceTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(zone) ? zone : null;
  } catch {
    return null;
  }
}

// Edits show straight away and are saved online shortly after typing stops,
// so a field edited letter by letter doesn't send a request per keystroke.
let pendingChanges: Record<string, unknown> = {};
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function updateBusiness(changes: Partial<BusinessProfile>) {
  const current = businessStore.get();
  if (!current) return;
  businessStore.set({ ...current, ...changes });
  if (!current.id) return;

  pendingChanges = { ...pendingChanges, ...toColumns(changes) };
  if (saveTimer) clearTimeout(saveTimer);
  const id = current.id;
  saveTimer = setTimeout(async () => {
    const cols = pendingChanges;
    pendingChanges = {};
    const { error } = await supabase.from('businesses').update(cols).eq('id', id);
    if (error) console.warn('Could not save business changes:', error.message);
  }, 700);
}

/** Owner only: makes a new invite code. The old code stops working straight away. */
export async function regenerateInviteCode() {
  const { data, error } = await supabase.rpc('regenerate_invite_code');
  if (error) throw error;
  const code = data as string;
  businessStore.set((b) => (b ? { ...b, inviteCode: code } : b));
  return code;
}

/** The address quotes and invoices come from: the business email, or the login email. */
export function businessEmailAddress(profile: BusinessProfile | null) {
  return profile?.businessEmail.trim() || profile?.email || '';
}

export function ownerFirstName(profile: BusinessProfile | null) {
  return profile?.ownerName.trim().split(/\s+/)[0] ?? null;
}

/** GST rate for new quotes and invoices: none if the business isn't GST registered. */
export function currentGstRate() {
  // Only Australian GST-registered businesses add GST (see businessUsesGst).
  return businessUsesGst(businessStore.get()) ? GST_RATE : 0;
}

/** Letters the invite code starts with: the owner's surname, or the business name. */
export function inviteBase(ownerName: string, businessName: string) {
  const words = ownerName.trim().split(/\s+/).filter(Boolean);
  const base = (words.length > 1 ? words[words.length - 1] : businessName || words[0] || 'TEAM')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 10);
  return base || 'TEAM';
}

/** Preview of the invite code, e.g. "Theo Buxton" in 2026 -> "BUXTON2026". */
export function makeInviteCode(ownerName: string, businessName: string, year = new Date().getFullYear()) {
  return `${inviteBase(ownerName, businessName)}${year}`;
}

export function inviteLink(code: string) {
  // Opens the app via its "nexgain" scheme; employee sign-up reads the code from it.
  return `nexgain://join/${code}`;
}
