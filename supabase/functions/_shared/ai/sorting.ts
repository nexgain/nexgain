// Sorting bank transactions, shared by the bank sync (Edge Functions), the app
// and the tests. Pure functions only (no database).
//
// How a transaction gets its category, in order:
//   1. The owner's earlier choice for the same merchant ("learned").
//   2. Known merchant rules: Ampol -> Fuel, Bunnings -> Materials... ("rule").
//   3. A best guess from clues in the bank's text, the bank's own label and
//      repeating payments, with a confidence score ("ai"). Unsure ones go to
//      "Needs review" with a one-tap question.
// It also matches money coming in to unpaid invoices, and suggests which job
// an expense was for (when "Link expenses to jobs" is on).
//
// Each NexGain system has its own set of categories (a "scheme"). System 1 and
// System 2 use SERVICE_SCHEME (the categories below). NexGain Retail (System 3)
// uses RETAIL_SCHEME (at the end of this file): Stock purchases, Rent, Wages...
// NexGain Hospitality (System 4) uses HOSPITALITY_SCHEME: food & drink
// expense categories, and its own categories for money coming in (Card / till
// sales, Delivery apps...).
// Everything defaults to SERVICE_SCHEME, so Systems 1 and 2 work as before.
import { cleanMerchantName } from './transactions.ts';

// Must match the names in the app (src/data/bank.ts and EXPENSE_CATEGORIES in src/data/finance.ts).
export type Category =
  | 'Income'
  | 'Transfers'
  | 'Fuel'
  | 'Materials & supplies'
  | 'Equipment & tools'
  | 'Vehicle'
  | 'Rent'
  | 'Utilities'
  | 'Insurance'
  | 'Phone & internet'
  | 'Software & subscriptions'
  | 'Advertising'
  | 'Wages & super'
  | 'Bank fees'
  | 'Tax'
  | 'Other';

// Checked in order: the first match wins (so "google ads" is Advertising, not Software).
export const RULES: [Category, RegExp][] = [
  ['Tax', /\b(ato|australian taxation|tax office|bas payment)\b/],
  ['Wages & super', /\b(wages?|salary|payroll|superannuation|super fund|clearing house|australiansuper|rest super|hostplus|cbus)\b/],
  ['Advertising', /\b(google\s*\*?\s*ads|facebk|facebook|meta ads|instagram|hipages|airtasker|oneflare|service seeking|yellow pages|advertis\w*|marketing)\b/],
  [
    'Fuel',
    /\b(fuel|petrol|diesel|service station|bp|shell|caltex|ampol|7-eleven|7 eleven|united petroleum|puma energy|metro petroleum|liberty oil|mobil|eg fuel|on the run|otr)\b/,
  ],
  [
    'Materials & supplies',
    /\b(bunnings|mitre 10|home timber|hardware|timber|reece|tradelink|middys|rexel|lawrence and hanson|l&h|beacon lighting|plumbing|electrical wholesal\w*|building supplies|bowens|dulux|taubmans|paint|concrete|cement|boral|officeworks|supplies|materials)\b/,
  ],
  ['Equipment & tools', /\b(total tools|sydney tools|tools?|kennards|coates|equipment|machinery)\b/],
  [
    'Vehicle',
    /\b(rego|registration|service nsw|vicroads|tmr|mechanic|tyres?|tyrepower|bob jane|repco|supercheap|autobarn|car wash|linkt|e-?toll|tolls?|parking|wilson parking|secure parking|motor vehicle|automotive)\b/,
  ],
  ['Insurance', /\b(insurance|insure|nrma|allianz|suncorp|qbe|aami|gio|racv|racq|budget direct|youi|cgu|zurich)\b/],
  ['Phone & internet', /\b(telstra|optus|vodafone|tpg|aussie broadband|belong|iinet|dodo|amaysim|boost mobile|internet|broadband|nbn)\b/],
  [
    'Utilities',
    /\b(agl|origin energy|energyaustralia|energy australia|red energy|alinta|simply energy|electricity|power|gas|water|sydney water|yarra valley water|council rates)\b/,
  ],
  ['Rent', /\b(rent|rental|lease|real estate|property management)\b/],
  [
    'Software & subscriptions',
    /\b(xero|myob|quickbooks|adobe|microsoft|google|apple\.com|dropbox|canva|zoom|slack|software|subscription|app store|itunes)\b/,
  ],
  ['Bank fees', /\b(account fee|monthly fee|bank fee|merchant fee|dishonour fee|overdrawn fee|international transaction fee|fee)\b/],
];

/** NexGain Retail's expense categories (RETAIL_CATEGORIES below). */
export type RetailCategory =
  | 'Stock purchases'
  | 'Rent'
  | 'Wages'
  | 'Shipping & postage'
  | 'Packaging'
  | 'Marketing'
  | 'Utilities'
  | 'Shop fit-out & equipment'
  | 'Other';

/** NexGain Hospitality's categories for money out (HOSPITALITY_CATEGORIES at the end of this file). */
export type HospitalityCategory =
  | 'Food & Supplies'
  | 'Drinks'
  | 'Wages'
  | 'Rent'
  | 'Utilities'
  | 'Equipment'
  | 'Packaging'
  | 'Cleaning'
  | 'Other';

/** NexGain Hospitality's categories for money coming in. */
export type HospitalityIncomeCategory = 'Card / till sales' | 'Delivery apps' | 'Cash deposits' | 'Catering & functions' | 'Other income';

/** NexGain Entertainment & Leisure's categories for money out (LEISURE_CATEGORIES at the end of this file). */
export type LeisureCategory =
  | 'Wages'
  | 'Rent'
  | 'Food & drink stock'
  | 'Power & gas'
  | 'Machine repairs & servicing'
  | 'Arcade prizes'
  | 'Equipment leases'
  | 'Insurance & licences'
  | 'Marketing'
  | 'Other';

/** NexGain Real Estate's categories for money out (REAL_ESTATE_CATEGORIES at the end of this file). */
export type RealEstateCategory =
  | 'Property advertising'
  | 'Car and fuel'
  | 'Licence and insurance'
  | 'Photos and signboards'
  | 'Phone and software'
  | 'Wages'
  | 'Other';

/** A category in any system's scheme. */
export type AnyCategory = Category | RetailCategory | HospitalityCategory | HospitalityIncomeCategory | LeisureCategory | RealEstateCategory;

export const INCOME: Category = 'Income';
export const TRANSFERS: Category = 'Transfers';
export const WAGES: Category = 'Wages & super';

// ---------------------------------------------------------------------------
// The six "Expenses by category" groups on the Transactions page
// ---------------------------------------------------------------------------

export type SpendGroupId = 'materials' | 'labour' | 'tools' | 'fuel' | 'vehicle' | 'other';
/** NexGain Retail's groups (RETAIL_SPEND_GROUPS at the end of this file). */
export type RetailSpendGroupId = 'stock' | 'rent' | 'wages' | 'shipping' | 'packaging' | 'marketing' | 'utilities' | 'fitout' | 'other';
/** NexGain Hospitality's groups (HOSPITALITY_SPEND_GROUPS at the end of this file). */
export type HospitalitySpendGroupId = 'food' | 'drinks' | 'wages' | 'rent' | 'utilities' | 'equipment' | 'packaging' | 'cleaning' | 'other';
/** NexGain Entertainment & Leisure's groups (LEISURE_SPEND_GROUPS at the end of this file). */
export type LeisureSpendGroupId = 'wages' | 'rent' | 'stock' | 'power' | 'repairs' | 'prizes' | 'leases' | 'insurance' | 'marketing' | 'other';
/** NexGain Real Estate's groups (REAL_ESTATE_SPEND_GROUPS at the end of this file). */
export type RealEstateSpendGroupId = 'advertising' | 'car' | 'licence' | 'photos' | 'software' | 'wages' | 'other';

export type SpendGroup<Id extends string = SpendGroupId> = {
  id: Id;
  name: string;
  description: string;
  /** The detailed categories in this group ("other" takes everything else that's money out). */
  categories: AnyCategory[];
  /** The category used when the owner picks this group in "Needs review". */
  pick: AnyCategory;
};

export const SPEND_GROUPS: SpendGroup[] = [
  { id: 'materials', name: 'Materials', description: 'Timber, fixings and supplies', categories: ['Materials & supplies'], pick: 'Materials & supplies' },
  { id: 'labour', name: 'Labour', description: 'Wages and contractor payments', categories: ['Wages & super'], pick: 'Wages & super' },
  { id: 'tools', name: 'Tools', description: 'Tools and equipment hire', categories: ['Equipment & tools'], pick: 'Equipment & tools' },
  { id: 'fuel', name: 'Fuel', description: 'Petrol and diesel', categories: ['Fuel'], pick: 'Fuel' },
  { id: 'vehicle', name: 'Vehicle', description: 'Rego, servicing, tolls and parking', categories: ['Vehicle'], pick: 'Vehicle' },
  {
    id: 'other',
    name: 'Other',
    description: 'Phone, insurance, software and more',
    categories: ['Rent', 'Utilities', 'Insurance', 'Phone & internet', 'Software & subscriptions', 'Advertising', 'Bank fees', 'Tax', 'Other'],
    pick: 'Other',
  },
];

/** Which group a category belongs to. Income and transfers aren't spending (null). */
export function groupOf<Id extends string = SpendGroupId>(category: string, groups: SpendGroup<Id>[] = SPEND_GROUPS as SpendGroup<Id>[]): Id | 'other' | null {
  if (category === INCOME || category === TRANSFERS || isHospitalityIncome(category)) return null;
  return groups.find((g) => g.id !== 'other' && (g.categories as string[]).includes(category))?.id ?? 'other';
}

export const groupById = <Id extends string = SpendGroupId>(id: string, groups: SpendGroup<Id>[] = SPEND_GROUPS as SpendGroup<Id>[]) =>
  groups.find((g) => g.id === id) ?? null;

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

export type SortMethod = 'rule' | 'learned' | 'ai' | 'owner';

export type Sorting = {
  category: AnyCategory;
  /** 0 to 1: how sure NexGain is. */
  confidence: number;
  method: SortMethod;
  /** Why, in plain English (shown on the transaction). */
  reason: string;
};

/** Below this, the owner is asked to check the category ("Needs review"). */
export const REVIEW_BELOW = 0.6;

export type SortInput = {
  /** Money in positive, money out negative. */
  amount: number;
  description: string;
  merchant: string | null;
  /** The bank's own label for the kind of spending, when it has one. */
  bankCategory?: string | null;
  /** "YYYY-MM-DD" */
  date: string;
};

export type SortContext = {
  /** The owner's remembered choices: merchant key -> category. */
  learned: Map<string, string>;
  /** Contractors' names (payments to them are Labour). */
  contractorNames: string[];
  /** Other money-out transactions, to spot repeating payments (subscriptions). */
  history: SortInput[];
};

/** The merchant's name as the owner's remembered choices are saved under, e.g. "bunnings". */
export function merchantKey(t: Pick<SortInput, 'merchant' | 'description'>) {
  return cleanMerchantName(t.merchant?.trim() || t.description || '')
    .toLowerCase()
    .trim();
}

const TRANSFER_WORDS = /\b(transfer (to|from)|internal transfer|tfr|own account|to savings|from savings|between accounts)\b/;

/** Clues for the best guess: words in the bank's text or label, by category. */
const CLUES: [Category, RegExp, number][] = [
  ['Materials & supplies', /\b(brick|bricks|sand|gravel|soil|mulch|landscap\w*|nursery|garden centre|fencing|roofing|plaster\w*|gyprock|tiles?|tiling|glass|steel|metal|fastener\w*|fixings?|screws?|nails|bolts|hinges|sealant|silicone|adhesive|chemicals?|cleaning supplies|janitorial|pool supplies|irrigation|pipe|cable|wholesal\w*|trade (centre|depot|supplies)|building|construction)\b/, 0.75],
  ['Equipment & tools', /\b(hire|rental equipment|power tools|makita|milwaukee|dewalt|ryobi|stihl|husqvarna|ladder|compressor|generator|blower|mower|trailer hire)\b/, 0.7],
  ['Fuel', /\b(servo|petroleum|gas station|truck stop|roadhouse|lpg|adblue)\b/, 0.75],
  ['Vehicle', /\b(auto|motors?|smash|panel ?beat\w*|car service|service centre|transmission|windscreen|towing|roadside|green slip|ctp|toll|parking|park)\b/, 0.7],
  ['Wages & super', /\b(contract(or|ing)?|labour hire|labou?r|subbie|sub-?contract\w*|staffing|recruitment)\b/, 0.7],
  ['Phone & internet', /\b(mobile|telco|telecom\w*|sim|data plan)\b/, 0.65],
  ['Software & subscriptions', /\b(\.com|\.io|app|cloud|online|digital|saas|hosting|domain|website)\b/, 0.6],
  ['Insurance', /\b(underwrit\w*|policy|cover)\b/, 0.6],
  ['Advertising', /\b(ads|promo\w*|signage|printing|flyers?|business cards)\b/, 0.6],
];

/** Same merchant charging about the same amount in 3 or more different months. */
function isRepeating(t: SortInput, history: SortInput[]) {
  const key = merchantKey(t);
  if (!key) return false;
  const same = history.filter((h) => h.amount < 0 && merchantKey(h) === key && Math.abs(h.amount - t.amount) <= Math.abs(t.amount) * 0.1);
  return new Set(same.map((h) => h.date.slice(0, 7))).size >= 3;
}

/** The category for one bank transaction, how sure NexGain is, and why. */
export function sortTransaction(t: SortInput, ctx: SortContext, scheme: SortingScheme = SERVICE_SCHEME): Sorting {
  const text = [t.merchant, t.description, t.bankCategory].filter(Boolean).join(' ').toLowerCase();
  if (TRANSFER_WORDS.test(text)) return { category: TRANSFERS, confidence: 0.9, method: 'rule', reason: 'Looks like a transfer between accounts.' };
  if (t.amount > 0) {
    // NexGain Hospitality: card/till payouts, delivery apps, cash... (anything else is asked about).
    if (scheme.income) {
      for (const [category, pattern] of scheme.income.rules) {
        if (pattern.test(text)) return { category, confidence: 0.95, method: 'rule', reason: `${cleanMerchantName(t.merchant || t.description)} looks like ${category.toLowerCase()}.` };
      }
      return { category: scheme.income.fallback, confidence: 0.4, method: 'rule', reason: 'NexGain couldn’t tell what this money was for.' };
    }
    return { category: INCOME, confidence: 0.95, method: 'rule', reason: 'Money coming in.' };
  }

  const key = merchantKey(t);
  const learned = key ? ctx.learned.get(key) : undefined;
  if (learned) {
    return { category: learned as Category, confidence: 1, method: 'learned', reason: `You sorted ${cleanMerchantName(t.merchant || t.description)} as ${learned} before.` };
  }

  const contractor = ctx.contractorNames.find((name) => name.trim().length >= 4 && text.includes(name.toLowerCase().trim()));
  if (contractor) return { category: scheme.wages, confidence: 0.9, method: 'rule', reason: `A payment to your contractor ${contractor}.` };

  for (const [category, pattern] of scheme.rules) {
    if (pattern.test(text)) {
      return { category, confidence: 0.95, method: 'rule', reason: `${cleanMerchantName(t.merchant || t.description)} is a known ${category.toLowerCase()} merchant.` };
    }
  }

  // Best guess from clues, more sure when several point the same way.
  let best: { category: AnyCategory; score: number; word: string } | null = null;
  for (const [category, pattern, weight] of scheme.clues) {
    const hits = text.match(new RegExp(pattern.source, 'g')) ?? [];
    if (hits.length === 0) continue;
    const score = Math.min(0.9, weight + (hits.length - 1) * 0.08);
    if (!best || score > best.score) best = { category, score, word: hits[0] ?? '' };
  }
  if (scheme.subscription && isRepeating(t, ctx.history) && (!best || best.score < 0.65)) {
    return { category: scheme.subscription, confidence: 0.65, method: 'ai', reason: 'The same amount is charged every month, so it looks like a subscription.' };
  }
  if (best) return { category: best.category, confidence: best.score, method: 'ai', reason: `The bank's description mentions "${best.word}".` };
  return { category: 'Other', confidence: 0.3, method: 'ai', reason: 'NexGain couldn’t tell what this was for.' };
}

// ---------------------------------------------------------------------------
// Money in -> unpaid invoices
// ---------------------------------------------------------------------------

export type UnpaidInvoice = {
  id: string;
  number: string;
  clientName: string;
  total: number;
  /** The payment reference printed on the invoice, if any. */
  reference: string;
};

export type PaymentMatch =
  | { kind: 'one'; invoice: UnpaidInvoice; why: string }
  | { kind: 'several'; invoices: UnpaidInvoice[] }
  | { kind: 'none' };

const digits = (s: string) => s.replace(/\D/g, '');
const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);

/**
 * Which unpaid invoice a payment is for: the amount first, then (if several
 * have that amount) the payment reference or invoice number, then the payer's name.
 */
export function matchPayment(t: Pick<SortInput, 'amount' | 'description' | 'merchant'>, invoices: UnpaidInvoice[]): PaymentMatch {
  if (t.amount <= 0) return { kind: 'none' };
  const cents = Math.round(t.amount * 100);
  const sameAmount = invoices.filter((i) => Math.round(i.total * 100) === cents);
  if (sameAmount.length === 0) return { kind: 'none' };
  const text = `${t.merchant ?? ''} ${t.description}`.toLowerCase();

  // The payment reference, or the invoice's number (e.g. "1042" for INV-1042), in the bank's text.
  const byRef = sameAmount.filter((i) => {
    const ref = i.reference.trim().toLowerCase();
    const num = digits(i.number).replace(/^0+/, '');
    return (ref.length >= 3 && text.includes(ref)) || (num.length >= 3 && new RegExp(`(^|\\D)0*${num}(\\D|$)`).test(text));
  });
  if (byRef.length === 1) return { kind: 'one', invoice: byRef[0], why: `same amount and the reference ${byRef[0].reference || byRef[0].number}` };

  const payer = new Set(words(text));
  const byName = (byRef.length > 1 ? byRef : sameAmount).filter((i) => words(i.clientName).some((w) => payer.has(w)));
  // A first name AND surname match, or a unique surname match.
  if (byName.length === 1) return { kind: 'one', invoice: byName[0], why: `same amount and the payer's name (${byName[0].clientName})` };
  if (sameAmount.length === 1) return { kind: 'one', invoice: sameAmount[0], why: 'the same amount (the only unpaid invoice for it)' };
  return { kind: 'several', invoices: byName.length > 1 ? byName : sameAmount };
}

// ---------------------------------------------------------------------------
// Expense -> job (when "Link expenses to jobs" is on)
// ---------------------------------------------------------------------------

export type JobOption = {
  id: string;
  /** e.g. "Smith deck" */
  label: string;
  /** "YYYY-MM-DD" */
  date: string;
  status: string;
  /** e.g. "Ipswich" (from the job's address), for travel costs. */
  suburb?: string | null;
};

/** Expense groups that are usually bought for a particular job (not wages: those cover many jobs). */
const JOB_GROUPS: SpendGroupId[] = ['materials', 'tools', 'fuel'];

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The job an expense was most likely for: a job on the same day, or within 3 days after the purchase. */
export function suggestJob(t: Pick<SortInput, 'amount' | 'date'> & { category: string }, jobs: JobOption[]): JobOption | null {
  const group = groupOf(t.category);
  if (t.amount >= 0 || !group || !JOB_GROUPS.includes(group)) return null;
  const near = jobs
    .filter((j) => j.status !== 'cancelled')
    .map((j) => ({ job: j, days: dayDiff(t.date, j.date) }))
    .filter((x) => x.days >= -1 && x.days <= 3)
    .sort((a, b) => Math.abs(a.days) - Math.abs(b.days));
  if (near.length === 0) return null;
  // Two jobs equally close: don't guess.
  if (near.length > 1 && Math.abs(near[0].days) === Math.abs(near[1].days)) return null;
  return near[0].job;
}

/** "12 Smith St, Ipswich QLD 4305" -> "Ipswich". */
export function suburbOf(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1] ?? '';
  // "Ipswich QLD 4305": drop the state and postcode.
  const suburb = last.replace(/\b(QLD|NSW|VIC|SA|WA|TAS|NT|ACT)\b/gi, '').replace(/\d{4}/g, '').replace(/\s+/g, ' ').trim();
  return suburb || (parts.length > 2 ? (parts[parts.length - 2] ?? null) : null);
}

export type TravelCost = { suburb: string; jobs: number; fuel: number };

/**
 * Fuel bought in the same suburb as jobs, around the job days, e.g. two jobs in
 * Ipswich and about $120 of fuel from Ipswich servos. Suburbs where fuel is also
 * bought on ordinary days (the local servo near home) don't count. Biggest first.
 */
export function travelCosts(
  fuel: Pick<SortInput, 'amount' | 'description' | 'date'>[],
  jobs: Pick<JobOption, 'suburb' | 'date' | 'status'>[],
): TravelCost[] {
  const bySuburb = new Map<string, { name: string; jobs: number; dates: string[] }>();
  for (const j of jobs) {
    if (!j.suburb || j.status === 'cancelled') continue;
    const key = j.suburb.toLowerCase();
    const entry = bySuburb.get(key) ?? { name: j.suburb, jobs: 0, dates: [] };
    entry.jobs++;
    entry.dates.push(j.date);
    bySuburb.set(key, entry);
  }
  const out: TravelCost[] = [];
  for (const [key, entry] of bySuburb) {
    const word = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const there = fuel.filter((f) => f.amount < 0 && word.test(f.description));
    const nearAJob = (f: (typeof there)[number]) => !!f.date && entry.dates.some((d) => Math.abs(dayDiff(f.date, d)) <= 2);
    if (there.length === 0 || !there.every(nearAJob)) continue;
    const spent = there.reduce((sum, f) => sum - f.amount, 0);
    if (spent > 0) out.push({ suburb: entry.name, jobs: entry.jobs, fuel: Math.round(spent * 100) / 100 });
  }
  return out.sort((a, b) => b.fuel - a.fuel);
}

// ---------------------------------------------------------------------------
// Category schemes: which categories, rules and groups each system uses
// ---------------------------------------------------------------------------

export type SortingScheme = {
  id: 'service' | 'retail' | 'hospitality' | 'leisure' | 'realestate';
  /** Every expense category, in the order they're offered (Income and Transfers aren't spending, so aren't listed). */
  categories: AnyCategory[];
  /** Known merchants: the first match wins. */
  rules: [AnyCategory, RegExp][];
  /** Clues for the best guess, with how sure each one makes NexGain. */
  clues: [AnyCategory, RegExp, number][];
  /** The groups on the Transactions page ("Expenses by category"). */
  groups: SpendGroup<SpendGroupId | RetailSpendGroupId | HospitalitySpendGroupId | LeisureSpendGroupId | RealEstateSpendGroupId>[];
  /** Payments to staff and contractors. */
  wages: AnyCategory;
  /** The same amount every month (null = no guess from that alone). */
  subscription: AnyCategory | null;
  /** Money in is matched to unpaid customer invoices (NexGain Retail has none). */
  matchesInvoices: boolean;
  /**
   * NexGain Hospitality only: categories for money coming in, with known names
   * (Square, Uber Eats...). Anything else gets `fallback` and is asked about.
   * Without this, money in is just "Income".
   */
  income?: { categories: AnyCategory[]; rules: [AnyCategory, RegExp][]; fallback: AnyCategory };
  /** false = never mark an invoice paid by itself (NexGain Hospitality always asks the owner first). */
  autoMatchesInvoices?: boolean;
};

/** Systems 1 and 2: trades and service businesses, and booking businesses. Unchanged. */
export const SERVICE_SCHEME: SortingScheme = {
  id: 'service',
  categories: [
    'Fuel',
    'Materials & supplies',
    'Equipment & tools',
    'Vehicle',
    'Rent',
    'Utilities',
    'Insurance',
    'Phone & internet',
    'Software & subscriptions',
    'Advertising',
    'Wages & super',
    'Bank fees',
    'Tax',
    'Other',
  ],
  rules: RULES,
  clues: CLUES,
  groups: SPEND_GROUPS,
  wages: WAGES,
  subscription: 'Software & subscriptions',
  matchesInvoices: true,
};

/** NexGain Retail's categories, in the order they're offered. */
export const RETAIL_CATEGORIES: RetailCategory[] = [
  'Stock purchases',
  'Rent',
  'Wages',
  'Shipping & postage',
  'Packaging',
  'Marketing',
  'Utilities',
  'Shop fit-out & equipment',
  'Other',
];

// Checked in order: the first match wins (so "google ads" is Marketing). Tax,
// bank fees, insurance and software have no retail category of their own: Other.
export const RETAIL_RULES: [RetailCategory, RegExp][] = [
  ['Wages', /\b(wages?|salary|payroll|superannuation|super fund|clearing house|australiansuper|rest super|hostplus|cbus)\b/],
  ['Marketing', /\b(google\s*\*?\s*ads|facebk|facebook|meta ads|instagram|tiktok|pinterest|mailchimp|klaviyo|influencer\w*|advertis\w*|marketing)\b/],
  [
    'Shipping & postage',
    /\b(auspost|australia post|aust post|startrack|sendle|aramex|fastway|couriers? please|dhl|fedex|tnt|ups|shippit|ezypost|parcel ?point|postage|freight|courier\w*|shipping)\b/,
  ],
  ['Packaging', /\b(packaging|noissue|hero packaging|packhub|carton\w*|mailer bags?|satchels?|tissue paper|bubble wrap|swing tags?)\b/],
  [
    'Utilities',
    /\b(agl|origin energy|energyaustralia|energy australia|red energy|alinta|simply energy|electricity|gas|water|sydney water|yarra valley water|telstra|optus|vodafone|tpg|aussie broadband|belong|iinet|internet|broadband|nbn)\b/,
  ],
  ['Rent', /\b(rent|rental|lease|real estate|property management|westfield|scentre|vicinity centres|stockland|shopping centre|market stall)\b/],
  [
    'Shop fit-out & equipment',
    /\b(shop ?fit\w*|fit-?out|shelving|display stands?|mannequins?|clothing racks?|signage|pos hardware|cash register|barcode scanner|label printer|eftpos terminal|ikea)\b/,
  ],
  ['Stock purchases', /\b(wholesal\w*|stock order|inventory|faire|alibaba|aliexpress|trade order|distributor\w*|merchandise)\b/],
];

const RETAIL_CLUES: [RetailCategory, RegExp, number][] = [
  [
    'Stock purchases',
    /\b(supply|supplies|supplier|trading|imports?|apparel|fashion|textiles?|garments?|clothing|footwear|cosmetics|pharma\w*|distribution|brands?|goods)\b/,
    0.7,
  ],
  ['Wages', /\b(contract(or|ing)?|labour hire|staffing|recruitment|casual staff)\b/, 0.7],
  ['Shipping & postage', /\b(post|parcel|deliver(y|ies)|express|logistics|transport)\b/, 0.65],
  ['Packaging', /\b(bags?|boxes|box|wrap\w*|tape|stickers?)\b/, 0.6],
  ['Marketing', /\b(ads|promo\w*|social|media|flyers?|photograph\w*|campaign)\b/, 0.6],
  ['Shop fit-out & equipment', /\b(furniture|fixtures?|racks?|hangers|lighting|joinery|cabinet\w*|hardware|equipment)\b/, 0.6],
  ['Utilities', /\b(mobile|telco|energy|power)\b/, 0.6],
];

/** NexGain Retail's groups: one per category, so a one-tap answer in "Needs review" is exact. */
export const RETAIL_SPEND_GROUPS: SpendGroup<RetailSpendGroupId>[] = [
  { id: 'stock', name: 'Stock', description: 'Stock bought from suppliers', categories: ['Stock purchases'], pick: 'Stock purchases' },
  { id: 'rent', name: 'Rent', description: 'Shop rent and leases', categories: ['Rent'], pick: 'Rent' },
  // Payroll's own wages entries are called "Wages & super".
  { id: 'wages', name: 'Wages', description: 'Staff pay, super and contractors', categories: ['Wages', 'Wages & super'], pick: 'Wages' },
  { id: 'shipping', name: 'Shipping & postage', description: 'Postage and couriers', categories: ['Shipping & postage'], pick: 'Shipping & postage' },
  { id: 'packaging', name: 'Packaging', description: 'Bags, boxes and wrapping', categories: ['Packaging'], pick: 'Packaging' },
  { id: 'marketing', name: 'Marketing', description: 'Ads, social media and promotions', categories: ['Marketing'], pick: 'Marketing' },
  { id: 'utilities', name: 'Utilities', description: 'Power, water, phone and internet', categories: ['Utilities'], pick: 'Utilities' },
  {
    id: 'fitout',
    name: 'Shop fit-out & equipment',
    description: 'Shelving, displays and shop equipment',
    categories: ['Shop fit-out & equipment'],
    pick: 'Shop fit-out & equipment',
  },
  { id: 'other', name: 'Other', description: 'Bank fees, insurance, software and more', categories: ['Other'], pick: 'Other' },
];

/** System 3: NexGain Retail. */
export const RETAIL_SCHEME: SortingScheme = {
  id: 'retail',
  categories: RETAIL_CATEGORIES,
  rules: RETAIL_RULES,
  clues: RETAIL_CLUES,
  groups: RETAIL_SPEND_GROUPS,
  wages: 'Wages',
  subscription: null,
  matchesInvoices: false,
};

// ---------------------------------------------------------------------------
// System 4: NexGain Hospitality (cafes, restaurants, bars...)
// ---------------------------------------------------------------------------

/** NexGain Hospitality's categories for money out, in the order they're offered. */
export const HOSPITALITY_CATEGORIES: HospitalityCategory[] = ['Food & Supplies', 'Drinks', 'Wages', 'Rent', 'Utilities', 'Equipment', 'Packaging', 'Cleaning', 'Other'];

/** NexGain Hospitality's categories for money coming in, in the order they're offered. */
export const HOSPITALITY_INCOME_CATEGORIES: HospitalityIncomeCategory[] = ['Card / till sales', 'Delivery apps', 'Cash deposits', 'Catering & functions', 'Other income'];

export function isHospitalityIncome(category: string | null | undefined) {
  return (HOSPITALITY_INCOME_CATEGORIES as string[]).includes(category ?? '');
}

// Money in, checked in order: the first match wins. Card and till payouts
// (Square, Tyro, Stripe, bank EFTPOS...) are matched to the day's sales in the
// app; delivery apps are just labelled.
export const HOSPITALITY_INCOME_RULES: [HospitalityIncomeCategory, RegExp][] = [
  ['Delivery apps', /\b(uber\s*\*?\s*eats|ubereats|doordash|door dash|menulog|deliveroo|easi|hungrypanda|hungry panda|mr yum|mryum)\b/],
  [
    'Card / till sales',
    /\b(square|sq \*|squareup|tyro|stripe|lightspeed|zeller|eftpos|merchant (settlement|stl|sttl|deposit)|settlement|smartpay|windcave|kounta|abacus|loyverse|bepoz|swiftpos|shopify payments|paypal|card sales)\b/,
  ],
  ['Cash deposits', /\b(cash dep\w*|atm dep\w*|coin dep\w*|branch deposit|quick deposit)\b/],
  ['Catering & functions', /\b(catering|function|event booking|venue hire|room hire)\b/],
];

// Money out, checked in order: the first match wins (so "origin energy" is
// Utilities, not Food). Bank fees and tax have no hospitality category: Other.
export const HOSPITALITY_RULES: [HospitalityCategory, RegExp][] = [
  ['Wages', /\b(wages?|salary|payroll|superannuation|super fund|clearing house|australiansuper|rest super|hostplus|cbus|aware super)\b/],
  [
    'Utilities',
    /\b(agl|origin energy|energyaustralia|energy australia|red energy|alinta|simply energy|lumo|electricity|elgas|supagas|kleenheat|sydney water|yarra valley water|telstra|optus|vodafone|tpg|aussie broadband|belong|iinet|internet|broadband|nbn)\b/,
  ],
  ['Rent', /\b(rent|rental|lease|real estate|property management|westfield|scentre|vicinity centres|stockland|shopping centre)\b/],
  [
    'Drinks',
    /\b(carlton united|cub|lion nathan|lion beer|asahi|coca[- ]?cola|ccep|schweppes|pepsi\w*|bws|dan murphys?|liquorland|liquor|bottle ?shop|brewing|brewery|distiller\w*|winery|wines?|beverages?)\b/,
  ],
  ['Packaging', /\b(biopak|detpak|packaging|takeaway containers?|coffee cups?|napkins|serviettes|paper bags?|bunzl)\b/],
  ['Cleaning', /\b(ecolab|cleaning|cleaners?|janitorial|jani-?king|hygiene|chemicals?|pest control|flick|rentokil|linen|laundry)\b/],
  [
    'Equipment',
    /\b(la marzocco|coffee machine|espresso machine|kitchen equipment|catering equipment|fridge|freezer|oven|dishwasher|ikea|bunnings|harvey norman|jb hi-?fi|officeworks|equipment|appliances?)\b/,
  ],
  [
    'Food & Supplies',
    /\b(bidfood|pfd|foodservice|food service|coles|woolworths|aldi|costco|iga|harris farm|metcash|campbells|ritchies|butcher\w*|seafood|fresh produce|fruit|vegetables?|dairy|milk|bakery|bread|eggs|poultry|campos|vittoria|lavazza|grinders|single o|five senses|roasters?)\b/,
  ],
];

const HOSPITALITY_CLUES: [HospitalityCategory, RegExp, number][] = [
  ['Food & Supplies', /\b(foods?|fresh|farms?|markets?|meats?|grocer\w*|wholesal\w*|produce|provisions|pantry|supplies|supplier|trading)\b/, 0.7],
  ['Drinks', /\b(drinks?|bev\w*|bottl\w*|cellars?|kegs?)\b/, 0.65],
  ['Wages', /\b(contract(or|ing)?|labour hire|staffing|recruitment|casual staff)\b/, 0.7],
  ['Equipment', /\b(hardware|kitchen|repair\w*|maintenance|furniture|fixtures?)\b/, 0.6],
  ['Cleaning', /\b(hygien\w*|sanit\w*|wash\w*)\b/, 0.6],
  ['Packaging', /\b(bags?|boxes|box|containers?|wrap\w*|foil|straws?)\b/, 0.6],
  ['Utilities', /\b(mobile|telco|energy|power|gas)\b/, 0.6],
];

/** NexGain Hospitality's groups: one per category, so a one-tap answer in "Needs review" is exact. */
export const HOSPITALITY_SPEND_GROUPS: SpendGroup<HospitalitySpendGroupId>[] = [
  { id: 'food', name: 'Food & Supplies', description: 'Food, coffee and kitchen supplies', categories: ['Food & Supplies'], pick: 'Food & Supplies' },
  { id: 'drinks', name: 'Drinks', description: 'Drinks, beer, wine and spirits', categories: ['Drinks'], pick: 'Drinks' },
  // Payroll's own wages entries are called "Wages & super".
  { id: 'wages', name: 'Wages', description: 'Staff pay, super and contractors', categories: ['Wages', 'Wages & super'], pick: 'Wages' },
  { id: 'rent', name: 'Rent', description: 'Rent and leases', categories: ['Rent'], pick: 'Rent' },
  { id: 'utilities', name: 'Utilities', description: 'Power, gas, water, phone and internet', categories: ['Utilities'], pick: 'Utilities' },
  { id: 'equipment', name: 'Equipment', description: 'Kitchen equipment and repairs', categories: ['Equipment'], pick: 'Equipment' },
  { id: 'packaging', name: 'Packaging', description: 'Takeaway cups, containers and bags', categories: ['Packaging'], pick: 'Packaging' },
  { id: 'cleaning', name: 'Cleaning', description: 'Cleaning, linen and pest control', categories: ['Cleaning'], pick: 'Cleaning' },
  { id: 'other', name: 'Other', description: 'Bank fees, insurance, software and more', categories: ['Other'], pick: 'Other' },
];

/** System 4: NexGain Hospitality. Payments are matched to invoices only after the owner says yes. */
export const HOSPITALITY_SCHEME: SortingScheme = {
  id: 'hospitality',
  categories: HOSPITALITY_CATEGORIES,
  rules: HOSPITALITY_RULES,
  clues: HOSPITALITY_CLUES,
  groups: HOSPITALITY_SPEND_GROUPS,
  wages: 'Wages',
  subscription: null,
  matchesInvoices: true,
  autoMatchesInvoices: false,
  income: { categories: HOSPITALITY_INCOME_CATEGORIES, rules: HOSPITALITY_INCOME_RULES, fallback: 'Other income' },
};

// ---------------------------------------------------------------------------
// System 5: NexGain Entertainment & Leisure (bowling, arcades, golf, cinemas...)
// ---------------------------------------------------------------------------

/** NexGain Entertainment & Leisure's categories for money out, in the order they're offered. */
export const LEISURE_CATEGORIES: LeisureCategory[] = [
  'Wages',
  'Rent',
  'Food & drink stock',
  'Power & gas',
  'Machine repairs & servicing',
  'Arcade prizes',
  'Equipment leases',
  'Insurance & licences',
  'Marketing',
  'Other',
];

// Money out, checked in order: the first match wins. Bank fees and tax: Other.
export const LEISURE_RULES: [LeisureCategory, RegExp][] = [
  ['Wages', /\b(wages?|salary|payroll|superannuation|super fund|clearing house|australiansuper|rest super|hostplus|cbus|aware super)\b/],
  [
    'Power & gas',
    /\b(agl|origin energy|energyaustralia|energy australia|red energy|alinta|simply energy|lumo|electricity|elgas|supagas|kleenheat|gas)\b/,
  ],
  ['Equipment leases', /\b(silver chef|silverchef|equipment lease|equipment finance|leasing|lease finance|rental agreement|flexirent)\b/],
  ['Rent', /\b(rent|rental|real estate|property management|westfield|scentre|vicinity centres|stockland|shopping centre)\b/],
  ['Insurance & licences', /\b(insurance|qbe|allianz|suncorp|gio|cgu|zurich|aami|nrma|chubb|liability|liquor licen[cs]e|licen[cs]e fee|apra amcos|ppca|onelicense)\b/],
  [
    'Machine repairs & servicing',
    /\b(brunswick|qubicaamf|qubica|amf bowling|bowling service|machine repairs?|arcade (repairs?|service)|service call|repairs?|maintenance|technician|lift service|elevator)\b/,
  ],
  ['Arcade prizes', /\b(prizes?|prize warehouse|redemption|plush|toys?|novelt\w*|crane machine|claw)\b/],
  [
    'Food & drink stock',
    /\b(carlton united|cub|lion nathan|lion beer|asahi|coca[- ]?cola|ccep|schweppes|pepsi\w*|bws|dan murphys?|liquorland|liquor|bidfood|pfd|costco|coles|woolworths|aldi|iga|metcash|campbells|snacks?|confectionery|popcorn|beverages?)\b/,
  ],
  ['Marketing', /\b(facebook|meta platforms|instagram|google ads|tiktok|ads|advertising|marketing|flyers?|printing|vistaprint|canva)\b/],
];

const LEISURE_CLUES: [LeisureCategory, RegExp, number][] = [
  ['Food & drink stock', /\b(foods?|drinks?|bev\w*|bottl\w*|kegs?|wholesal\w*|grocer\w*|supplies)\b/, 0.65],
  ['Wages', /\b(contract(or|ing)?|labour hire|staffing|recruitment|casual staff)\b/, 0.7],
  ['Machine repairs & servicing', /\b(repair\w*|service|servic\w*|parts|electrical|plumb\w*|hvac|aircon)\b/, 0.6],
  ['Arcade prizes', /\b(prize|gift|merch\w*)\b/, 0.55],
  ['Marketing', /\b(promo\w*|social|media|campaign|sign\w*)\b/, 0.6],
  ['Power & gas', /\b(energy|power|utility|utilities)\b/, 0.6],
];

/** NexGain Entertainment & Leisure's groups: one per category, so a one-tap answer in "Needs review" is exact. */
export const LEISURE_SPEND_GROUPS: SpendGroup<LeisureSpendGroupId>[] = [
  // Payroll's own wages entries are called "Wages & super".
  { id: 'wages', name: 'Wages & super', description: 'Staff pay and super', categories: ['Wages', 'Wages & super'], pick: 'Wages' },
  { id: 'rent', name: 'Rent', description: 'Rent for the venue', categories: ['Rent'], pick: 'Rent' },
  { id: 'stock', name: 'Food & drink stock', description: 'Bar, kiosk and candy bar stock', categories: ['Food & drink stock'], pick: 'Food & drink stock' },
  { id: 'power', name: 'Power & gas', description: 'Electricity and gas', categories: ['Power & gas'], pick: 'Power & gas' },
  {
    id: 'repairs',
    name: 'Machine repairs & servicing',
    description: 'Lanes, games, rides and equipment',
    categories: ['Machine repairs & servicing'],
    pick: 'Machine repairs & servicing',
  },
  { id: 'prizes', name: 'Arcade prizes', description: 'Prizes for the redemption counter', categories: ['Arcade prizes'], pick: 'Arcade prizes' },
  { id: 'leases', name: 'Equipment leases', description: 'Leased machines and equipment', categories: ['Equipment leases'], pick: 'Equipment leases' },
  { id: 'insurance', name: 'Insurance & licences', description: 'Insurance, music and liquor licences', categories: ['Insurance & licences'], pick: 'Insurance & licences' },
  { id: 'marketing', name: 'Marketing', description: 'Ads, social media and printing', categories: ['Marketing'], pick: 'Marketing' },
  { id: 'other', name: 'Other', description: 'Bank fees, phone, software and more', categories: ['Other'], pick: 'Other' },
];

/**
 * System 5: NexGain Entertainment & Leisure. Its own spending categories; money
 * coming in uses the same venue categories and engine as Hospitality (card
 * machine payouts matched to the day's sales, invoices only marked paid after
 * the owner says yes). On screen, the money-in names are worded for venues
 * (see leisureCategoryLabel in src/systems/leisure/data/labels.ts).
 */
export const LEISURE_SCHEME: SortingScheme = {
  id: 'leisure',
  categories: LEISURE_CATEGORIES,
  rules: LEISURE_RULES,
  clues: LEISURE_CLUES,
  groups: LEISURE_SPEND_GROUPS,
  wages: 'Wages',
  subscription: null,
  matchesInvoices: true,
  autoMatchesInvoices: false,
  income: {
    categories: HOSPITALITY_INCOME_CATEGORIES.filter((c) => c !== 'Delivery apps'),
    rules: HOSPITALITY_INCOME_RULES.filter(([c]) => c !== 'Delivery apps'),
    fallback: 'Other income',
  },
};

// ---------------------------------------------------------------------------
// System 6: NexGain Real Estate (solo agents and agencies)
// ---------------------------------------------------------------------------

/** NexGain Real Estate's categories for money out, in the order they're offered. */
export const REAL_ESTATE_CATEGORIES: RealEstateCategory[] = [
  'Property advertising',
  'Car and fuel',
  'Licence and insurance',
  'Photos and signboards',
  'Phone and software',
  'Wages',
  'Other',
];

// Money out, checked in order: the first match wins. Bank fees, rent and tax: Other.
export const REAL_ESTATE_RULES: [RealEstateCategory, RegExp][] = [
  ['Wages', /\b(wages?|salary|payroll|superannuation|super fund|clearing house|australiansuper|rest super|hostplus|cbus|aware super)\b/],
  [
    'Property advertising',
    /\b(realestate\.com\.au|realestate com au|rea group|domain\.com\.au|domain group|domain holdings|allhomes|homely|realestateview|view\.com\.au|onthehouse|ratemyagent|openagent|facebook|meta platforms|instagram|google ads|campaign agent|campaigntrack|listing upgrade)\b/,
  ],
  [
    'Car and fuel',
    /\b(bp|shell|ampol|caltex|7-?eleven|united petroleum|puma energy|liberty oil|metro petroleum|coles express|fuel|petrol|diesel|linkt|e-?toll|eastlink|citylink|tolls?|wilson parking|secure parking|parking|car wash|tyres?|mechanic|car service|rego|registration|transport for nsw|tmr|vicroads)\b/,
  ],
  [
    'Licence and insurance',
    /\b(reiq|reinsw|reiv|reisa|reiwa|real estate institute|fair trading|consumer affairs|office of fair trading|licen[cs]e|registration certificate|cpd|insurance|professional indemnity|qbe|allianz|suncorp|gio|cgu|zurich|aami|nrma|chubb|bizcover|lloyds)\b/,
  ],
  [
    'Photos and signboards',
    /\b(photograph\w*|photo\w*|drone|floor ?plans?|virtual tour|matterport|styling|stylist|signboards?|signs?|signage|sign install\w*|brochures?|printing|print|vistaprint|officeworks print|realhub)\b/,
  ],
  [
    'Phone and software',
    /\b(telstra|optus|vodafone|tpg|aussie broadband|belong|iinet|internet|broadband|nbn|rex software|agentbox|vaultre|vault re|console cloud|propertyme|property me|ailo|palace|mri software|inspection express|docusign|xero|myob|quickbooks|microsoft|google|apple\.com|dropbox|canva|zoom|adobe|software|subscription)\b/,
  ],
];

const REAL_ESTATE_CLUES: [RealEstateCategory, RegExp, number][] = [
  ['Property advertising', /\b(advertis\w*|marketing|listing|portal|campaign|ads?)\b/, 0.6],
  ['Car and fuel', /\b(auto\w*|motor\w*|car|vehicle|petroleum|service station)\b/, 0.6],
  ['Photos and signboards', /\b(media|creative|studio|design|signs?)\b/, 0.55],
  ['Phone and software', /\b(mobile|telco|cloud|app|digital)\b/, 0.55],
  ['Wages', /\b(contract(or|ing)?|labour hire|staffing|recruitment)\b/, 0.7],
];

/** NexGain Real Estate's groups: one per category, so a one-tap answer in "Needs review" is exact. */
export const REAL_ESTATE_SPEND_GROUPS: SpendGroup<RealEstateSpendGroupId>[] = [
  { id: 'advertising', name: 'Property advertising', description: 'Listing portals, ads and campaigns', categories: ['Property advertising'], pick: 'Property advertising' },
  { id: 'car', name: 'Car and fuel', description: 'Fuel, tolls, parking and car costs', categories: ['Car and fuel'], pick: 'Car and fuel' },
  { id: 'licence', name: 'Licence and insurance', description: 'Licence, institute fees and insurance', categories: ['Licence and insurance'], pick: 'Licence and insurance' },
  { id: 'photos', name: 'Photos and signboards', description: 'Photos, floor plans, signboards and printing', categories: ['Photos and signboards'], pick: 'Photos and signboards' },
  { id: 'software', name: 'Phone and software', description: 'Phone, internet and real estate software', categories: ['Phone and software'], pick: 'Phone and software' },
  // Payroll's own wages entries are called "Wages & super".
  { id: 'wages', name: 'Wages & super', description: 'Staff pay, super and commission', categories: ['Wages', 'Wages & super'], pick: 'Wages' },
  { id: 'other', name: 'Other', description: 'Rent, bank fees and everything else', categories: ['Other'], pick: 'Other' },
];

/** System 6: NexGain Real Estate. No customer invoices: income is settled sales' fees. */
export const REAL_ESTATE_SCHEME: SortingScheme = {
  id: 'realestate',
  categories: REAL_ESTATE_CATEGORIES,
  rules: REAL_ESTATE_RULES,
  clues: REAL_ESTATE_CLUES,
  groups: REAL_ESTATE_SPEND_GROUPS,
  wages: 'Wages',
  subscription: 'Phone and software',
  matchesInvoices: false,
};

/** The scheme for a business's system (businesses.system_type). Anything else is the usual one. */
export const schemeForSystem = (systemType: string | null | undefined) =>
  systemType === 'retail'
    ? RETAIL_SCHEME
    : systemType === 'hospitality'
      ? HOSPITALITY_SCHEME
      : systemType === 'leisure'
        ? LEISURE_SCHEME
        : systemType === 'realestate'
          ? REAL_ESTATE_SCHEME
          : SERVICE_SCHEME;

/** Hospitality and Entertainment & Leisure: the venue money-in engine (payouts vs sales, ask before matching invoices). */
export const isVenueScheme = (id: SortingScheme['id']) => id === 'hospitality' || id === 'leisure';
