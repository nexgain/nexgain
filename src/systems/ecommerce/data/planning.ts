// NexGain E-commerce: Calendar & planning, Events & markets, Tasks & SOPs,
// Documents and compliance (part 7).
import { businessStore } from '@/data/business';
import { supabase } from '@/lib/supabase';
import { newId } from '@/lib/ids';

import { aiText } from './ai-text';
import { friendlyError, records } from './records';

// ---------------------------------------------------------------------------
// Plan items: launches, sale events, content and photoshoots
// ---------------------------------------------------------------------------

export type PlanKind = 'launch' | 'sale' | 'content' | 'photoshoot' | 'other';
export const PLAN_KIND_LABEL: Record<PlanKind, string> = { launch: 'Product launch', sale: 'Sale event', content: 'Content', photoshoot: 'Photoshoot', other: 'Other' };
export type PlanStatus = 'idea' | 'planned' | 'in_progress' | 'done' | 'cancelled';
export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = { idea: 'Idea', planned: 'Planned', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' };
export type CheckItem = { text: string; done: boolean };
export type PlanItem = {
  id: string | null;
  kind: PlanKind;
  title: string;
  startsOn: string;
  endsOn: string | null;
  status: PlanStatus;
  platform: string;
  productIds: string[];
  discountCode: string;
  checklist: CheckItem[];
  caption: string;
  location: string;
  budget: number | null;
  assigneeId: string | null;
  notes: string;
};
export const planItems = records<PlanItem>('ec_plan_items', { numeric: ['budget'], order: 'starts_on' });

/** Ready-made checklists for each kind of plan. */
export const PLAN_CHECKLISTS: Record<PlanKind, string[]> = {
  launch: [
    'Samples approved and stock ordered',
    'Product photos and video done',
    'Description, price, cost and SKU in NexGain',
    'Published to your store (and channels)',
    'Teaser posts scheduled',
    'Email to subscribers written',
    'Launch day post and story',
    'Check stock and reviews after a week',
  ],
  sale: [
    'Choose products and the discount',
    'Check you have enough stock (reorder now)',
    'Create the discount code',
    'Banner and product images ready',
    'Emails written: teaser, launch, last chance',
    'Social posts scheduled',
    'Ads planned (budget set)',
    'Packing supplies stocked and extra help rostered',
    'Turn the sale off afterwards',
  ],
  content: ['Idea and products chosen', 'Photos / video shot', 'Caption written', 'Posted', 'Reply to comments'],
  photoshoot: ['Shot list', 'Products and props packed', 'Location booked', 'Model / photographer confirmed', 'Photos edited', 'Photos added to products and the photo library'],
  other: [],
};

export const blankPlan = (kind: PlanKind, startsOn: string): PlanItem => ({
  id: null,
  kind,
  title: '',
  startsOn,
  endsOn: null,
  status: 'planned',
  platform: kind === 'content' ? 'instagram' : '',
  productIds: [],
  discountCode: '',
  checklist: PLAN_CHECKLISTS[kind].map((text) => ({ text, done: false })),
  caption: '',
  location: '',
  budget: null,
  assigneeId: null,
  notes: '',
});

const nthWeekday = (year: number, month: number, weekday: number, n: number) => {
  const d = new Date(year, month, 1, 12);
  d.setDate(1 + ((weekday - d.getDay() + 7) % 7) + (n - 1) * 7);
  return d;
};
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Big Australian online sale dates for a year (some are approximate; check each year). */
export function saleEvents(year: number): { id: string; title: string; date: string; note: string }[] {
  const blackFriday = nthWeekday(year, 10, 5, 4);
  const cyberMonday = new Date(blackFriday);
  cyberMonday.setDate(cyberMonday.getDate() + 3);
  return [
    { id: 'valentines', title: 'Valentine’s Day', date: `${year}-02-14`, note: 'Gift guides and bundles; order cut-off about a week before.' },
    { id: 'mothers_day', title: 'Mother’s Day', date: key(nthWeekday(year, 4, 0, 2)), note: 'Second Sunday in May. Ship-by cut-off about 5 days before.' },
    { id: 'eofy', title: 'EOFY sales', date: `${year}-06-30`, note: 'End of financial year: clear old stock through June.' },
    { id: 'fathers_day', title: 'Father’s Day', date: key(nthWeekday(year, 8, 0, 1)), note: 'First Sunday in September in Australia.' },
    { id: 'singles_day', title: 'Singles Day', date: `${year}-11-11`, note: 'Big with younger shoppers.' },
    { id: 'click_frenzy', title: 'Click Frenzy (The Main Event)', date: key(nthWeekday(year, 10, 2, 2)), note: 'Usually the second Tuesday of November (check clickfrenzy.com.au for the year’s dates).' },
    { id: 'black_friday', title: 'Black Friday', date: key(blackFriday), note: 'Day after US Thanksgiving. Many stores run the whole week.' },
    { id: 'cyber_monday', title: 'Cyber Monday', date: key(cyberMonday), note: 'The Monday after Black Friday.' },
    { id: 'christmas_cutoff', title: 'Christmas shipping cut-off', date: `${year}-12-18`, note: 'About the last day for standard parcel post to arrive before Christmas (check Australia Post’s dates; express is a few days later).' },
    { id: 'boxing_day', title: 'Boxing Day sales', date: `${year}-12-26`, note: 'Sales often run to New Year.' },
  ];
}

// ---------------------------------------------------------------------------
// Photo library
// ---------------------------------------------------------------------------

export type Photo = { id: string | null; path: string; productId: string | null; planItemId: string | null; tags: string[]; caption: string };
export const photos = records<Photo>('ec_photos', { order: 'created_at', ascending: false });

/** Uploads a photo (from the phone or computer) to the business's private files. */
export async function uploadFile(uri: string, folder: string, contentType: string, ext: string): Promise<string> {
  const biz = businessStore.get()?.id;
  if (!biz) throw new Error('Please log in again.');
  const body = await (await fetch(uri)).arrayBuffer();
  const path = `${biz}/${folder}/${Date.now()}-${newId().slice(0, 8)}.${ext}`;
  const { error } = await supabase.storage.from('business-files').upload(path, body, { contentType });
  if (error) throw new Error(friendlyError(error.message));
  return path;
}

/** A link to open a private file (works for about an hour). */
export async function fileUrl(path: string) {
  const { data } = await supabase.storage.from('business-files').createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

// ---------------------------------------------------------------------------
// Events & markets
// ---------------------------------------------------------------------------

export type MarketEvent = {
  id: string | null;
  name: string;
  startsOn: string;
  endsOn: string | null;
  venue: string;
  stallFee: number;
  otherCosts: number;
  locationId: string | null;
  status: 'planned' | 'booked' | 'done' | 'cancelled';
  notes: string;
};
export const marketEvents = records<MarketEvent>('ec_market_events', { numeric: ['stallFee', 'otherCosts'], order: 'starts_on', ascending: false });
export type MarketResult = { eventId: string; orders: number; sales: number; goods: number; fees: number; profit: number };

export async function loadMarketReport(): Promise<Map<string, MarketResult>> {
  const { data, error } = await supabase.rpc('ec_market_report');
  if (error) return new Map();
  return new Map(
    ((data ?? []) as Record<string, unknown>[]).map((r) => [
      String(r.event_id),
      { eventId: String(r.event_id), orders: Number(r.orders) || 0, sales: Number(r.sales) || 0, goods: Number(r.goods) || 0, fees: Number(r.fees) || 0, profit: Number(r.profit) || 0 },
    ]),
  );
}

/** Moves stock to (or back from) the market's stock location. */
export async function moveStock(variantId: string, from: string, to: string, quantity: number, note: string) {
  const { error } = await supabase.rpc('stock_transfer', { p_variant: variantId, p_from: from, p_to: to, p_quantity: quantity, p_note: note });
  return error ? friendlyError(error.message) : null;
}

/** Adds a "Market" stock location for stalls (the first time). */
export async function ensureMarketLocation(): Promise<{ id: string } | { error: string }> {
  const biz = businessStore.get()?.id;
  if (!biz) return { error: 'Please log in again.' };
  const { data } = await supabase.from('store_locations').select('id').eq('business_id', biz).eq('kind', 'market').limit(1).maybeSingle();
  if (data?.id) return { id: data.id as string };
  const { data: made, error } = await supabase.from('store_locations').insert({ business_id: biz, name: 'Market stall', kind: 'market' }).select('id').single();
  if (error) return { error: friendlyError(error.message) };
  return { id: made.id as string };
}

// ---------------------------------------------------------------------------
// Tasks, SOPs, documents, compliance
// ---------------------------------------------------------------------------

export type Task = {
  id: string | null;
  title: string;
  notes: string;
  dueOn: string | null;
  assigneeId: string | null;
  status: 'todo' | 'doing' | 'done';
  priority: 'low' | 'normal' | 'high';
  sopId: string | null;
  repeat: 'none' | 'daily' | 'weekly' | 'monthly';
  doneAt?: string | null;
};
export const tasks = records<Task>('ec_tasks', { order: 'due_on' });
export const blankTask = (): Task => ({ id: null, title: '', notes: '', dueOn: null, assigneeId: null, status: 'todo', priority: 'normal', sopId: null, repeat: 'none' });

export type Sop = { id: string | null; title: string; category: string; steps: string[]; staffCanSee: boolean };
export const sops = records<Sop>('ec_sops', { order: 'title' });

/** Starter SOPs for an online store (the owner edits them). */
export const SOP_TEMPLATES: Omit<Sop, 'id'>[] = [
  {
    title: 'Picking and packing an order',
    category: 'Packing',
    staffCanSee: true,
    steps: [
      'Pack express orders first, then oldest first.',
      'Read the order notes and gift message.',
      'Pick each item (scan it in Packing so the app warns about wrong items).',
      'Check for damage, sizes and colours.',
      'Pack with the right box / mailer and filler; add the packing slip and any gift note.',
      'Take a packing photo of the open parcel.',
      'Seal, weigh, add the shipping label.',
      'Mark it packed, then shipped once it’s handed to the courier.',
    ],
  },
  {
    title: 'Processing a return',
    category: 'Returns',
    staffCanSee: true,
    steps: [
      'Find the return (Shipping › Returns) and check the reason.',
      'Open the parcel and check the items against the return.',
      'Inspect: can it be resold, or is it damaged / faulty?',
      'Record the result (restock or write off).',
      'Refund, exchange or store credit as the owner decided.',
      'Let the customer know.',
    ],
  },
  {
    title: 'Receiving a supplier delivery',
    category: 'Receiving',
    staffCanSee: true,
    steps: ['Find the purchase order.', 'Count each item (scan barcodes) and note anything damaged or missing.', 'Record received and damaged amounts in the purchase order.', 'Put the stock away in its location.', 'Tell the owner about any problems.'],
  },
  {
    title: 'Replying to customers',
    category: 'Customer service',
    staffCanSee: true,
    steps: ['Reply within 24 hours (the inbox shows who has waited longest).', 'Open their orders before replying.', 'Be friendly and use their first name.', 'Never promise refunds outside the returns policy: ask the owner.', 'Use saved replies for common questions.'],
  },
];

export type DocumentKind = 'policy' | 'certificate' | 'contract' | 'licence' | 'insurance' | 'compliance' | 'supplier' | 'other';
export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  policy: 'Policy',
  certificate: 'Certificate',
  contract: 'Contract',
  licence: 'Licence',
  insurance: 'Insurance',
  compliance: 'Compliance',
  supplier: 'Supplier',
  other: 'Other',
};
export type EcDocument = {
  id: string | null;
  title: string;
  kind: DocumentKind;
  body: string;
  filePath: string | null;
  expiresOn: string | null;
  staffCanSee: boolean;
  notes: string;
};
export const documents = records<EcDocument>('ec_documents', { order: 'title' });

export const POLICY_TEMPLATES = [
  { id: 'returns', title: 'Returns & refunds policy' },
  { id: 'shipping', title: 'Shipping policy' },
  { id: 'privacy', title: 'Privacy policy' },
  { id: 'terms', title: 'Terms of service' },
  { id: 'warranty', title: 'Warranty policy' },
] as const;
export type PolicyKind = (typeof POLICY_TEMPLATES)[number]['id'];

/** The AI drafts a policy from the business's own settings (the owner checks it). */
export function draftPolicy(kind: PolicyKind, notes: string) {
  return aiText({ kind: `policy_${kind}`, notes });
}

/** Compliance check-ups for an Australian online store. */
export const COMPLIANCE_ITEMS: { key: string; title: string; detail: string; months: number }[] = [
  {
    key: 'accc_consumer_guarantees',
    title: 'Consumer guarantees (ACCC)',
    detail: 'Your returns policy can’t say “no refunds”: faulty, unsafe or not-as-described goods must be repaired, replaced or refunded. Change-of-mind returns are your choice.',
    months: 12,
  },
  { key: 'accc_pricing', title: 'Prices and claims (ACCC)', detail: 'Show the total price incl. GST; “was” prices must be real; no fake reviews or urgency; claims (eco, “best”, “Australian made”) must be true.', months: 6 },
  { key: 'tga_therapeutic', title: 'Therapeutic goods (TGA)', detail: 'Supplements, sunscreen, some cosmetics and health devices may need ARTG listing; no health claims unless allowed. Mark “not relevant” if you don’t sell these.', months: 12 },
  { key: 'labelling', title: 'Labelling', detail: 'Country of origin (food), ingredients (cosmetics), care labels (clothing), mandatory warnings and safety standards (toys, button batteries, baby products).', months: 12 },
  { key: 'product_safety', title: 'Product safety & recalls', detail: 'Check Product Safety Australia for bans and recalls in your products’ categories.', months: 6 },
  { key: 'spam_act', title: 'Email marketing (Spam Act)', detail: 'Only email people who agreed, say who you are and include a working unsubscribe link (NexGain adds it).', months: 12 },
  { key: 'privacy', title: 'Privacy', detail: 'A privacy policy on your store that says what you collect and why; keep customer data safe.', months: 12 },
  { key: 'gst_overseas', title: 'GST / overseas tax', detail: 'Registered for GST over $75,000 turnover; check overseas thresholds in Money › Cash Flow › Tax.', months: 3 },
  { key: 'insurance', title: 'Insurance', detail: 'Public & product liability (most markets require it), stock cover.', months: 12 },
];

export type ComplianceCheck = { key: string; checkedOn: string | null; nextDue: string | null; notRelevant: boolean; notes: string };
export async function loadCompliance(): Promise<ComplianceCheck[]> {
  const biz = businessStore.get()?.id;
  if (!biz) return [];
  const { data } = await supabase.from('ec_compliance_checks').select('key, checked_on, next_due, not_relevant, notes').eq('business_id', biz);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ key: String(r.key), checkedOn: (r.checked_on as string | null) ?? null, nextDue: (r.next_due as string | null) ?? null, notRelevant: r.not_relevant === true, notes: String(r.notes ?? '') }));
}
export async function saveCompliance(c: ComplianceCheck) {
  const biz = businessStore.get()?.id;
  if (!biz) return 'Please log in again.';
  const { error } = await supabase.from('ec_compliance_checks').upsert({ business_id: biz, key: c.key, checked_on: c.checkedOn, next_due: c.nextDue, not_relevant: c.notRelevant, notes: c.notes, reminded_for: null });
  return error ? friendlyError(error.message) : null;
}
