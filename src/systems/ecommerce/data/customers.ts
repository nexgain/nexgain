// =============================================================================
//  NexGain E-commerce part 5: customers, the Customer Inbox, reviews and
//  marketing (discounts, follow-up flows, influencers & affiliates, loyalty,
//  gift cards). supabase/migrations/20270104000000_ec_customers_marketing.sql
//  Emails always go from the owner's own Gmail / Outlook (ec-inbox, ec-flows).
// =============================================================================
import { businessStore } from '@/data/business';
import { functionError } from '@/data/connected-accounts';
import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const businessId = () => businessStore.get()?.id ?? null;
const friendly = (m: string) =>
  /does not exist|schema cache/i.test(m)
    ? 'This isn’t switched on yet (the database update hasn’t been run).'
    : /unsubscribed|can’t|only \$/i.test(m)
      ? m.replace(/^.*?ERROR:\s*/i, '')
      : /duplicate|unique/i.test(m)
        ? 'That code is already used.'
        : 'Couldn’t save. Please try again.';

async function fn<T>(name: string, body: Row): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) return { data: null, error: (await functionError(error, 'Something went wrong. Please try again.')).message };
  return { data: data as T, error: null };
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export type CustomerGroup = 'vip' | 'repeat' | 'one_time' | 'at_risk' | 'new' | 'none';
export const GROUP_LABEL: Record<CustomerGroup, string> = { vip: 'VIP', repeat: 'Repeat', one_time: 'One-time', at_risk: 'At risk', new: 'New', none: 'No orders' };

export type Customer = {
  id: string;
  name: string;
  email: string;
  phone: string;
  tags: string[];
  channels: string[];
  totalSpent: number;
  ordersCount: number;
  averageOrder: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  marketing: boolean;
  unsubscribed: boolean;
  group: CustomerGroup;
};

export async function loadCustomers(search: string, group: CustomerGroup | 'all', sort: 'recent' | 'spent' | 'orders' | 'name', page: number) {
  const { data, error } = await supabase.rpc('ec_customer_list', { p_search: search, p_group: group, p_sort: sort, p_page: page });
  if (error) return { list: [] as Customer[], total: 0, error: friendly(error.message) };
  const rows = (data ?? []) as Row[];
  return {
    list: rows.map((r) => ({
      id: str(r.id),
      name: str(r.name),
      email: str(r.email),
      phone: str(r.phone),
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      channels: Array.isArray(r.channels) ? (r.channels as string[]) : [],
      totalSpent: num(r.total_spent) ?? 0,
      ordersCount: num(r.orders_count) ?? 0,
      averageOrder: num(r.average_order) ?? 0,
      firstOrderAt: (r.first_order_at as string | null) ?? null,
      lastOrderAt: (r.last_order_at as string | null) ?? null,
      marketing: r.marketing_consent === true,
      unsubscribed: r.unsubscribed === true,
      group: (str(r.customer_group) || 'none') as CustomerGroup,
    })),
    total: num(rows[0]?.total_rows) ?? 0,
    error: null as string | null,
  };
}

export type CustomerDetail = {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  tags: string[];
  notes: string;
  birthday: string | null;
  marketing: boolean;
  unsubscribed: boolean;
  totalSpent: number;
  ordersCount: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  channels: string[];
  orders: { id: string; number: string; placedAt: string; total: number; status: string; paymentStatus: string }[];
  points: number;
  storeCredit: number;
};

export async function loadCustomer(id: string): Promise<CustomerDetail | null> {
  const { data } = await supabase.from('pos_customers').select('*').eq('id', id).maybeSingle();
  if (!data) return null;
  const r = data as Row;
  const [orders, points, credit] = await Promise.all([
    supabase.from('ec_orders').select('id, order_number, placed_at, total, status, payment_status').eq('customer_id', id).order('placed_at', { ascending: false }).limit(100),
    supabase.from('ec_loyalty_ledger').select('points').eq('customer_id', id),
    supabase.from('ec_store_credit').select('amount').ilike('customer_email', str(r.email) || '-'),
  ]);
  return {
    id,
    name: str(r.name),
    email: str(r.email),
    phone: str(r.phone),
    address: str(r.address),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    notes: str(r.notes),
    birthday: (r.birthday as string | null) ?? null,
    marketing: r.marketing_consent === true && !r.unsubscribed_at,
    unsubscribed: !!r.unsubscribed_at,
    totalSpent: num(r.total_spent) ?? 0,
    ordersCount: num(r.orders_count) ?? 0,
    firstOrderAt: (r.first_order_at as string | null) ?? null,
    lastOrderAt: (r.last_order_at as string | null) ?? null,
    channels: Array.isArray(r.channels) ? (r.channels as string[]) : [],
    orders: ((orders.data ?? []) as Row[]).map((o) => ({
      id: str(o.id),
      number: str(o.order_number),
      placedAt: str(o.placed_at),
      total: num(o.total) ?? 0,
      status: str(o.status),
      paymentStatus: str(o.payment_status),
    })),
    points: ((points.data ?? []) as Row[]).reduce((t, x) => t + (num(x.points) ?? 0), 0),
    storeCredit: ((credit.data ?? []) as Row[]).reduce((t, x) => t + (num(x.amount) ?? 0), 0),
  };
}

export async function updateCustomer(id: string, c: { tags: string[]; notes: string; birthday: string | null; marketing: boolean }) {
  if (c.birthday && !/^\d{4}-\d{2}-\d{2}$/.test(c.birthday)) return 'Enter the birthday as YYYY-MM-DD.';
  const { error } = await supabase.rpc('ec_update_customer', { p_id: id, p_tags: c.tags, p_notes: c.notes, p_birthday: c.birthday, p_consent: c.marketing });
  return error ? friendly(error.message) : null;
}

/** Lifetime value: what they've spent so far, and the average customer's (for comparing). */
export function lifetimeValue(c: Pick<Customer, 'totalSpent' | 'ordersCount' | 'firstOrderAt' | 'lastOrderAt'>, now = Date.now()) {
  if (!c.ordersCount || !c.firstOrderAt) return { value: 0, perYear: 0 };
  const years = Math.max((now - new Date(c.firstOrderAt).getTime()) / (365 * 86_400_000), 1 / 12);
  return { value: Math.round(c.totalSpent * 100) / 100, perYear: Math.round((c.totalSpent / years) * 100) / 100 };
}

// ---------------------------------------------------------------------------
// Customer Inbox
// ---------------------------------------------------------------------------

export type Conversation = {
  id: string;
  channel: string;
  customerId: string | null;
  customerName: string;
  customerHandle: string;
  subject: string;
  status: 'open' | 'closed';
  assignedTo: string | null;
  orderId: string | null;
  unread: boolean;
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  firstResponseSeconds: number | null;
};

const convFrom = (r: Row): Conversation => ({
  id: str(r.id),
  channel: str(r.channel),
  customerId: (r.customer_id as string | null) ?? null,
  customerName: str(r.customer_name),
  customerHandle: str(r.customer_handle),
  subject: str(r.subject),
  status: r.status === 'closed' ? 'closed' : 'open',
  assignedTo: (r.assigned_to as string | null) ?? null,
  orderId: (r.order_id as string | null) ?? null,
  unread: r.unread === true,
  lastMessageAt: str(r.last_message_at),
  lastInboundAt: (r.last_inbound_at as string | null) ?? null,
  lastOutboundAt: (r.last_outbound_at as string | null) ?? null,
  firstResponseSeconds: num(r.first_response_seconds),
});

/** Waiting for a reply: their last message is newer than ours. */
export const isUnanswered = (c: Pick<Conversation, 'status' | 'lastInboundAt' | 'lastOutboundAt'>) =>
  c.status === 'open' && !!c.lastInboundAt && (!c.lastOutboundAt || c.lastOutboundAt < c.lastInboundAt);

export async function loadConversations(filter: 'open' | 'unanswered' | 'closed' | 'all') {
  const id = businessId();
  let q = supabase.from('ec_conversations').select('*').order('last_message_at', { ascending: false }).limit(200);
  if (id) q = q.eq('business_id', id);
  if (filter === 'open' || filter === 'unanswered') q = q.eq('status', 'open');
  if (filter === 'closed') q = q.eq('status', 'closed');
  const { data } = await q;
  const list = ((data ?? []) as Row[]).map(convFrom);
  return filter === 'unanswered' ? list.filter(isUnanswered) : list;
}

/** Average first reply time and how many are waiting, for the inbox header. */
export function replyStats(list: Conversation[]) {
  const timed = list.filter((c) => c.firstResponseSeconds != null);
  const avg = timed.length ? Math.round(timed.reduce((t, c) => t + (c.firstResponseSeconds ?? 0), 0) / timed.length) : null;
  return { waiting: list.filter(isUnanswered).length, averageFirstReplyMinutes: avg == null ? null : Math.round(avg / 60) };
}

export type Message = { id: string; direction: 'in' | 'out'; body: string; senderName: string; createdAt: string; status: string };

export async function loadConversation(id: string) {
  const [{ data: c }, { data: m }] = await Promise.all([
    supabase.from('ec_conversations').select('*').eq('id', id).maybeSingle(),
    supabase.from('ec_conversation_messages').select('*').eq('conversation_id', id).order('created_at').limit(500),
  ]);
  if (!c) return null;
  if ((c as Row).unread) await supabase.from('ec_conversations').update({ unread: false }).eq('id', id);
  return {
    conversation: convFrom(c as Row),
    messages: ((m ?? []) as Row[]).map((x) => ({ id: str(x.id), direction: (x.direction === 'out' ? 'out' : 'in') as Message['direction'], body: str(x.body), senderName: str(x.sender_name), createdAt: str(x.created_at), status: str(x.status) })),
  };
}

export const syncInbox = () => fn<{ added: number }>('ec-inbox', { action: 'sync' });
export const sendCustomerReply = (conversationId: string, body: string) => fn<{ ok: boolean }>('ec-inbox', { action: 'reply', conversationId, body });
export const draftCustomerReply = (conversationId: string) => fn<{ text: string }>('ec-inbox', { action: 'draft', conversationId });
export const draftReviewReply = (reviewId: string) => fn<{ text: string }>('ec-inbox', { action: 'review_reply', reviewId });
export const writeForProduct = (productId: string, kind: 'description' | 'caption', notes = '') => fn<{ text: string }>('ec-inbox', { action: 'write', kind, productId, notes });

export async function updateConversation(id: string, cols: { status?: 'open' | 'closed'; assigned_to?: string | null }) {
  const { error } = await supabase.from('ec_conversations').update(cols).eq('id', id);
  return error ? friendly(error.message) : null;
}

/** A conversation the owner starts (e.g. a phone call or DM to note down). */
export async function startConversation(c: { customerName: string; customerHandle: string; subject: string; body: string; channel: 'email' | 'manual' }) {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  const res = await supabase
    .from('ec_conversations')
    .insert({ business_id: biz, channel: c.channel, customer_name: c.customerName, customer_handle: c.customerHandle.trim().toLowerCase(), subject: c.subject, status: 'open', unread: false })
    .select('id')
    .single();
  if (res.error) return { error: friendly(res.error.message) };
  return { id: (res.data as Row).id as string };
}

export type SavedReply = { id: string; title: string; body: string };
export const DEFAULT_SAVED_REPLIES: Omit<SavedReply, 'id'>[] = [
  { title: 'Where’s my order?', body: 'Hi {first_name}, thanks for getting in touch! Your order {order_number} is {status}. You can track it here: {tracking}. Let me know if there’s anything else I can help with.' },
  { title: 'Returns', body: 'Hi {first_name}, no problem at all. You can start a return on our returns page: {returns_page}. Once it arrives back with us we’ll sort out your refund or exchange.' },
  { title: 'Sizing', body: 'Hi {first_name}, great question! Our sizing runs true to size. If you’re between sizes we suggest sizing up. Happy to help with exact measurements if you tell me which item.' },
  { title: 'Shipping times', body: 'Hi {first_name}, we send orders within 1–2 business days. Delivery usually takes 2–6 business days depending on where you are. You’ll get a tracking link as soon as it ships.' },
];

export async function loadSavedReplies(): Promise<SavedReply[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_saved_replies').select('id, title, body').eq('business_id', id).order('sort');
  return ((data ?? []) as Row[]).map((r) => ({ id: str(r.id), title: str(r.title), body: str(r.body) }));
}

export async function saveSavedReply(r: { id: string | null; title: string; body: string }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!r.title.trim() || !r.body.trim()) return 'Add a title and the message.';
  const { error } = r.id
    ? await supabase.from('ec_saved_replies').update({ title: r.title.trim(), body: r.body }).eq('id', r.id)
    : await supabase.from('ec_saved_replies').insert({ business_id: biz, title: r.title.trim(), body: r.body });
  return error ? friendly(error.message) : null;
}

/** Fills a saved reply's {first_name}, {order_number}, {status}, {tracking}, {returns_page}. */
export function fillSavedReply(body: string, v: { firstName: string; orderNumber: string; status: string; tracking: string; returnsPage: string }) {
  return body
    .replace(/\{first_name\}/g, v.firstName || 'there')
    .replace(/\{order_number\}/g, v.orderNumber || 'your order')
    .replace(/\{status\}/g, v.status || 'on its way')
    .replace(/\{tracking\}/g, v.tracking || '(tracking coming soon)')
    .replace(/\{returns_page\}/g, v.returnsPage || '(our returns page)');
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export type Review = { id: string; productId: string | null; channelId: string | null; rating: number; title: string; body: string; author: string; reviewedOn: string; reply: string; repliedAt: string | null };

export async function loadReviews(): Promise<Review[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_reviews').select('*').eq('business_id', id).order('reviewed_on', { ascending: false }).limit(500);
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    productId: (r.product_id as string | null) ?? null,
    channelId: (r.channel_id as string | null) ?? null,
    rating: num(r.rating) ?? 5,
    title: str(r.title),
    body: str(r.body),
    author: str(r.author),
    reviewedOn: str(r.reviewed_on),
    reply: str(r.reply),
    repliedAt: (r.replied_at as string | null) ?? null,
  }));
}

export async function saveReview(r: Omit<Review, 'id' | 'repliedAt'> & { id: string | null }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!(r.rating >= 1 && r.rating <= 5)) return 'Choose 1 to 5 stars.';
  const cols = {
    product_id: r.productId,
    channel_id: r.channelId,
    rating: r.rating,
    title: r.title.slice(0, 200),
    body: r.body.slice(0, 5000),
    author: r.author.slice(0, 120),
    reviewed_on: r.reviewedOn || new Date().toISOString().slice(0, 10),
    reply: r.reply.slice(0, 5000),
    replied_at: r.reply.trim() ? new Date().toISOString() : null,
  };
  const { error } = r.id ? await supabase.from('ec_reviews').update(cols).eq('id', r.id) : await supabase.from('ec_reviews').insert({ ...cols, business_id: biz });
  return error ? friendly(error.message) : null;
}

/** Average rating and count per product. */
export function ratingsByProduct(reviews: Pick<Review, 'productId' | 'rating'>[]) {
  const m = new Map<string, { total: number; count: number }>();
  for (const r of reviews) {
    if (!r.productId) continue;
    const x = m.get(r.productId) ?? { total: 0, count: 0 };
    x.total += r.rating;
    x.count += 1;
    m.set(r.productId, x);
  }
  return [...m.entries()].map(([productId, x]) => ({ productId, average: Math.round((x.total / x.count) * 10) / 10, count: x.count })).sort((a, b) => a.average - b.average);
}

// ---------------------------------------------------------------------------
// Discounts
// ---------------------------------------------------------------------------

export type Discount = {
  id: string;
  code: string;
  title: string;
  kind: 'percent' | 'amount' | 'free_shipping';
  value: number;
  startsAt: string;
  endsAt: string | null;
  usageLimit: number | null;
  oncePerCustomer: boolean;
  minSubtotal: number | null;
  channelId: string | null;
  externalId: string | null;
  syncError: string;
  active: boolean;
};

export async function loadDiscounts(): Promise<Discount[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_discounts').select('*').eq('business_id', id).order('created_at', { ascending: false });
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    code: str(r.code),
    title: str(r.title),
    kind: (r.kind === 'amount' || r.kind === 'free_shipping' ? r.kind : 'percent') as Discount['kind'],
    value: num(r.value) ?? 0,
    startsAt: str(r.starts_at),
    endsAt: (r.ends_at as string | null) ?? null,
    usageLimit: num(r.usage_limit),
    oncePerCustomer: r.once_per_customer === true,
    minSubtotal: num(r.min_subtotal),
    channelId: (r.channel_id as string | null) ?? null,
    externalId: (r.external_id as string | null) ?? null,
    syncError: str(r.sync_error),
    active: r.active !== false,
  }));
}

export type DiscountDraft = Omit<Discount, 'id' | 'externalId' | 'syncError'>;

export function discountProblem(d: DiscountDraft) {
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(d.code)) return 'Codes use letters, numbers, - or _ (2–40).';
  if (d.kind === 'percent' && !(d.value > 0 && d.value <= 100)) return 'Enter a percent from 1 to 100.';
  if (d.kind === 'amount' && !(d.value > 0)) return 'Enter the dollar amount off.';
  if (d.endsAt && d.endsAt < d.startsAt) return 'The end date is before the start.';
  return null;
}

/** Saves a discount, and creates it on Shopify too when it's for a connected Shopify store (% or $ off). */
export async function saveDiscount(d: DiscountDraft, shopifyChannelId: string | null): Promise<string | null> {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  const problem = discountProblem(d);
  if (problem) return problem;
  const res = await supabase
    .from('ec_discounts')
    .insert({
      business_id: biz,
      code: d.code.toUpperCase(),
      title: d.title || d.code.toUpperCase(),
      kind: d.kind,
      value: d.kind === 'free_shipping' ? 0 : d.value,
      starts_at: d.startsAt,
      ends_at: d.endsAt,
      usage_limit: d.usageLimit,
      once_per_customer: d.oncePerCustomer,
      min_subtotal: d.minSubtotal,
      channel_id: shopifyChannelId,
      active: d.active,
    })
    .select('id')
    .single();
  if (res.error) return friendly(res.error.message);
  if (shopifyChannelId && d.kind !== 'free_shipping') {
    const r = await fn<{ id: string | null }>('ec-channel-connect', {
      action: 'discount',
      channelId: shopifyChannelId,
      title: d.title || d.code.toUpperCase(),
      code: d.code.toUpperCase(),
      percent: d.kind === 'percent' ? d.value : null,
      amount: d.kind === 'amount' ? d.value : null,
      startsAt: d.startsAt,
      endsAt: d.endsAt,
      usageLimit: d.usageLimit,
      oncePerCustomer: d.oncePerCustomer,
      minSubtotal: d.minSubtotal,
    });
    await supabase
      .from('ec_discounts')
      .update(r.error ? { sync_error: r.error.slice(0, 300) } : { external_id: r.data?.id ?? null, sync_error: '' })
      .eq('id', (res.data as Row).id as string);
    if (r.error) return `Saved in NexGain, but not created on Shopify: ${r.error}`;
  }
  return null;
}

export async function loadDiscountReport() {
  const { data } = await supabase.rpc('ec_discount_report', { p_days: 365 });
  return new Map(((data ?? []) as Row[]).map((r) => [str(r.code), { uses: num(r.uses) ?? 0, revenue: num(r.revenue) ?? 0, discount: num(r.discount) ?? 0, profit: num(r.profit) ?? 0 }]));
}

// ---------------------------------------------------------------------------
// Flows (automatic follow-up emails)
// ---------------------------------------------------------------------------

export type FlowKind = 'welcome' | 'post_purchase' | 'review_request' | 'win_back' | 'birthday' | 'back_in_stock';
export type Flow = { id: string | null; kind: FlowKind; enabled: boolean; delayDays: number; subject: string; message: string; discountCode: string };

export const FLOW_DEFAULTS: Record<FlowKind, Omit<Flow, 'id' | 'enabled'> & { title: string; when: string }> = {
  welcome: {
    kind: 'welcome',
    title: 'Welcome',
    when: 'days after their first order',
    delayDays: 1,
    subject: 'Welcome to {business_name}!',
    message: 'Hi {first_name},\n\nThanks so much for your first order with {business_name}. We hope you love it!\n\nAny questions at all, just reply to this email.\n\n{business_name}',
    discountCode: '',
  },
  post_purchase: {
    kind: 'post_purchase',
    title: 'After purchase',
    when: 'days after it ships',
    delayDays: 3,
    subject: 'How’s your {product}?',
    message: 'Hi {first_name},\n\nYour {product} should be with you by now. We hope you love it! Here are a few tips to get the most out of it…\n\n{business_name}',
    discountCode: '',
  },
  review_request: {
    kind: 'review_request',
    title: 'Review request',
    when: 'days after delivery',
    delayDays: 7,
    subject: 'Would you leave a quick review?',
    message: 'Hi {first_name},\n\nWe’d love to hear what you think of your {product}. A quick review helps other customers and our small business a lot.\n\nThank you!\n{business_name}',
    discountCode: '',
  },
  win_back: {
    kind: 'win_back',
    title: 'Win-back',
    when: 'days since their last order',
    delayDays: 90,
    subject: 'We miss you, {first_name}',
    message: 'Hi {first_name},\n\nIt’s been a while! Here’s a little something to welcome you back: use code {discount_code} at checkout.\n\n{business_name}',
    discountCode: '',
  },
  birthday: {
    kind: 'birthday',
    title: 'Birthday',
    when: 'days before their birthday',
    delayDays: 0,
    subject: 'Happy birthday, {first_name}!',
    message: 'Hi {first_name},\n\nHappy birthday from all of us at {business_name}! Treat yourself with code {discount_code}.\n\n{business_name}',
    discountCode: '',
  },
  back_in_stock: {
    kind: 'back_in_stock',
    title: 'Back in stock',
    when: 'days after it’s back (0 = straight away)',
    delayDays: 0,
    subject: '{product} is back in stock',
    message: 'Hi {first_name},\n\nGood news: {product} is back in stock. It sold out fast last time, so grab yours while you can!\n\n{business_name}',
    discountCode: '',
  },
};
export const FLOW_KINDS = Object.keys(FLOW_DEFAULTS) as FlowKind[];

export async function loadFlows(): Promise<Flow[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_flows').select('*').eq('business_id', id);
  const rows = (data ?? []) as Row[];
  return FLOW_KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    const d = FLOW_DEFAULTS[kind];
    return r
      ? { id: str(r.id), kind, enabled: r.enabled === true, delayDays: num(r.delay_days) ?? d.delayDays, subject: str(r.subject) || d.subject, message: str(r.message) || d.message, discountCode: str(r.discount_code) }
      : { id: null, kind, enabled: false, delayDays: d.delayDays, subject: d.subject, message: d.message, discountCode: '' };
  });
}

export async function saveFlow(f: Flow) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (f.enabled && (!f.subject.trim() || !f.message.trim())) return 'Add a subject and message first.';
  if (f.enabled && /\{discount_code\}/.test(f.message) && !f.discountCode.trim()) return 'This message uses {discount_code}: add the code.';
  const { error } = await supabase.from('ec_flows').upsert(
    { business_id: biz, kind: f.kind, enabled: f.enabled, delay_days: Math.max(0, Math.round(f.delayDays)), subject: f.subject.slice(0, 200), message: f.message.slice(0, 5000), discount_code: f.discountCode.trim(), updated_at: new Date().toISOString() },
    { onConflict: 'business_id,kind' },
  );
  return error ? friendly(error.message) : null;
}

export async function addBackInStock(variantId: string, email: string, name: string) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Enter their email address.';
  const { error } = await supabase.from('ec_back_in_stock').insert({ business_id: biz, variant_id: variantId, email: email.trim().toLowerCase(), name: name.trim() });
  return error ? (/duplicate|unique/i.test(error.message) ? 'They’re already on the list for this product.' : friendly(error.message)) : null;
}

// ---------------------------------------------------------------------------
// Influencers & affiliates, loyalty, gift cards
// ---------------------------------------------------------------------------

export type Partner = {
  id: string;
  kind: 'influencer' | 'affiliate';
  name: string;
  handle: string;
  platform: string;
  email: string;
  discountCode: string;
  commissionPercent: number;
  commissionPaid: number;
  posted: boolean;
  postUrl: string;
  gifts: { variantId: string; quantity: number; date: string }[];
  notes: string;
};

export async function loadPartners() {
  const id = businessId();
  if (!id) return { list: [] as Partner[], report: new Map<string, { orders: number; sales: number; earned: number; owed: number }>() };
  const [{ data }, rep] = await Promise.all([supabase.from('ec_partners').select('*').eq('business_id', id).order('name'), supabase.rpc('ec_partner_report')]);
  return {
    list: ((data ?? []) as Row[]).map((r) => ({
      id: str(r.id),
      kind: (r.kind === 'affiliate' ? 'affiliate' : 'influencer') as Partner['kind'],
      name: str(r.name),
      handle: str(r.handle),
      platform: str(r.platform),
      email: str(r.email),
      discountCode: str(r.discount_code),
      commissionPercent: num(r.commission_percent) ?? 0,
      commissionPaid: num(r.commission_paid) ?? 0,
      posted: r.posted === true,
      postUrl: str(r.post_url),
      gifts: Array.isArray(r.gifts) ? (r.gifts as { variant_id: string; quantity: number; date: string }[]).map((g) => ({ variantId: g.variant_id, quantity: g.quantity, date: g.date })) : [],
      notes: str(r.notes),
    })),
    report: new Map(((rep.data ?? []) as Row[]).map((r) => [str(r.partner_id), { orders: num(r.orders) ?? 0, sales: num(r.sales) ?? 0, earned: num(r.commission_earned) ?? 0, owed: num(r.commission_owed) ?? 0 }])),
  };
}

export async function savePartner(p: Omit<Partner, 'id'> & { id: string | null }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!p.name.trim()) return 'Enter their name.';
  const cols = {
    kind: p.kind,
    name: p.name.trim(),
    handle: p.handle.trim(),
    platform: p.platform.trim(),
    email: p.email.trim(),
    discount_code: p.discountCode.trim().toUpperCase(),
    commission_percent: Math.max(0, Math.min(100, p.commissionPercent)),
    commission_paid: Math.max(0, p.commissionPaid),
    posted: p.posted,
    post_url: p.postUrl.trim(),
    gifts: p.gifts.map((g) => ({ variant_id: g.variantId, quantity: g.quantity, date: g.date })),
    notes: p.notes,
    updated_at: new Date().toISOString(),
  };
  const { error } = p.id ? await supabase.from('ec_partners').update(cols).eq('id', p.id) : await supabase.from('ec_partners').insert({ ...cols, business_id: biz });
  return error ? friendly(error.message) : null;
}

export type LoyaltySettings = { enabled: boolean; pointsPerDollar: number; valuePer100: number };
export async function loadLoyalty(): Promise<LoyaltySettings> {
  const id = businessId();
  const { data } = id ? await supabase.from('ec_loyalty_settings').select('*').eq('business_id', id).maybeSingle() : { data: null };
  const r = (data ?? {}) as Row;
  return { enabled: r.enabled === true, pointsPerDollar: num(r.points_per_dollar) ?? 1, valuePer100: num(r.value_per_100_points) ?? 5 };
}
export async function saveLoyalty(l: LoyaltySettings) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  const { error } = await supabase
    .from('ec_loyalty_settings')
    .upsert({ business_id: biz, enabled: l.enabled, points_per_dollar: l.pointsPerDollar, value_per_100_points: l.valuePer100, updated_at: new Date().toISOString() });
  return error ? friendly(error.message) : null;
}

export type GiftCard = { id: string; code: string; initialValue: number; balance: number; customerEmail: string; expiresOn: string | null; note: string };
export async function loadGiftCards(): Promise<GiftCard[]> {
  const id = businessId();
  if (!id) return [];
  const { data } = await supabase.from('ec_gift_cards').select('*').eq('business_id', id).order('created_at', { ascending: false });
  return ((data ?? []) as Row[]).map((r) => ({
    id: str(r.id),
    code: str(r.code),
    initialValue: num(r.initial_value) ?? 0,
    balance: num(r.balance) ?? 0,
    customerEmail: str(r.customer_email),
    expiresOn: (r.expires_on as string | null) ?? null,
    note: str(r.note),
  }));
}

/** A new gift card code like "GIFT-7K3P-Q9XM". */
export function newGiftCode(random: () => number = Math.random) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => Array.from({ length: 4 }, () => chars[Math.floor(random() * chars.length)]).join('');
  return `GIFT-${part()}-${part()}`;
}

export async function createGiftCard(g: { code: string; value: number; customerEmail: string; expiresOn: string | null; note: string }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!(g.value > 0)) return 'Enter the card’s value.';
  const { error } = await supabase
    .from('ec_gift_cards')
    .insert({ business_id: biz, code: g.code.trim().toUpperCase(), initial_value: g.value, balance: g.value, customer_email: g.customerEmail.trim(), expires_on: g.expiresOn, note: g.note });
  return error ? friendly(error.message) : null;
}

export async function changeGiftCard(id: string, amount: number, note: string) {
  const { error } = await supabase.rpc('ec_gift_card_change', { p_card: id, p_amount: amount, p_note: note });
  return error ? friendly(error.message) : null;
}
