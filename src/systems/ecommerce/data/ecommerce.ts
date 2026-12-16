// =============================================================================
//  NexGain E-commerce (System 8): the business's settings, sales channels,
//  dashboard totals, and the Orders / Products lists.
//
//  Tables: supabase/migrations/20261231000000_ecommerce.sql
//    ec_settings, ec_channels, ec_orders (+ ec_order_items), ec_daily_totals.
//  Products, variants, stock, suppliers and purchase orders are NexGain
//  Retail's tables (scoped to the business), so stock works the same way.
//
//  Efficiency (docs/ecommerce/RULES.md):
//    * the dashboard reads cached daily totals (ec_dashboard), never every order
//    * Orders and Products load 30 at a time ("Load more")
//    * only new / changed orders are live (Supabase Realtime on ec_orders)
// =============================================================================
import { useEffect } from 'react';

import { addDaysKey, todayKey } from '@/data/business-time';
import { businessStore, useBusiness } from '@/data/business';
import { createStore } from '@/data/store';
import { systemOf } from '@/data/systems';
import { supabase } from '@/lib/supabase';

import { channelName, type ChannelKind, type FulfilmentMethod } from '../constants/ecommerce-types';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

// ---------------------------------------------------------------------------
// Settings (the answers from sign-up; changeable in More › Settings)
// ---------------------------------------------------------------------------

export type EcSettings = {
  businessType: string;
  channels: string[];
  fulfilment: FulfilmentMethod[];
  /** "Do you have staff?" No = payroll, roster, employees, super, STP and invites are hidden. */
  hasStaff: boolean;
  usesContractors: boolean;
  /** Sells at markets / pop-ups: the card machine connections (Square, Stripe, Tyro) show. */
  sellsInPerson: boolean;
  /** Orders not shipped this many days after they're placed count as late. */
  shipWithinDays: number;
};

export const DEFAULT_EC_SETTINGS: EcSettings = {
  businessType: 'other',
  channels: [],
  fulfilment: [],
  hasStaff: false,
  usesContractors: false,
  sellsInPerson: false,
  shipWithinDays: 2,
};

function settingsFrom(r: Row | null): EcSettings {
  if (!r) return DEFAULT_EC_SETTINGS;
  return {
    businessType: str(r.business_type) || 'other',
    channels: Array.isArray(r.channels) ? (r.channels as string[]) : [],
    fulfilment: Array.isArray(r.fulfilment) ? (r.fulfilment as FulfilmentMethod[]) : [],
    hasStaff: r.has_staff === true,
    usesContractors: r.uses_contractors === true,
    sellsInPerson: r.sells_in_person === true,
    shipWithinDays: Number.isFinite(Number(r.ship_within_days)) ? Number(r.ship_within_days) : 2,
  };
}

// ---------------------------------------------------------------------------
// Sales channels
// ---------------------------------------------------------------------------

export type ChannelStatus = 'not_connected' | 'connected' | 'error' | 'disconnected';

export type EcChannel = {
  id: string;
  kind: ChannelKind;
  name: string;
  status: ChannelStatus;
  lastSyncedAt: string | null;
  lastError: string;
};

function channelFrom(r: Row): EcChannel {
  const status = str(r.status);
  return {
    id: str(r.id),
    kind: str(r.kind) as ChannelKind,
    name: str(r.name) || channelName(str(r.kind)),
    status: status === 'connected' || status === 'error' || status === 'disconnected' ? status : 'not_connected',
    lastSyncedAt: (r.last_synced_at as string | null) ?? null,
    lastError: str(r.last_error),
  };
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

export type EcommerceState = {
  loaded: boolean;
  /** The database update (20261231000000_ecommerce.sql) hasn't been run yet. */
  notReady: boolean;
  settings: EcSettings;
  channels: EcChannel[];
};

const EMPTY: EcommerceState = { loaded: false, notReady: false, settings: DEFAULT_EC_SETTINGS, channels: [] };
export const ecommerceStore = createStore<EcommerceState>(EMPTY);
export const useEcommerce = () => ecommerceStore.use();
export const useEcSettings = () => ecommerceStore.use().settings;
/** True when the owner said they have staff (payroll, roster, employees... show). */
export const useEcHasStaff = () => ecommerceStore.use().settings.hasStaff;

export const notReadyError = (m: string) => /could not find|does not exist|schema cache/i.test(m);
const businessId = () => businessStore.get()?.id ?? null;

export async function loadEcommerce() {
  const id = businessId();
  if (!id) return;
  const [st, ch] = await Promise.all([
    supabase.from('ec_settings').select('*').eq('business_id', id).maybeSingle(),
    supabase.from('ec_channels').select('id, kind, name, status, last_synced_at, last_error, sort').eq('business_id', id).order('sort'),
  ]);
  const err = st.error ?? ch.error;
  if (err) {
    if (!notReadyError(err.message)) console.warn('Could not load e-commerce settings:', err.message);
    ecommerceStore.set({ ...EMPTY, loaded: true, notReady: notReadyError(err.message) });
    return;
  }
  ecommerceStore.set({
    loaded: true,
    notReady: false,
    settings: settingsFrom(st.data as Row | null),
    channels: ((ch.data ?? []) as Row[]).map(channelFrom),
  });
}

/** Loads the e-commerce settings and channels (owner and staff layouts). */
export function useEcommerceSync() {
  const business = useBusiness();
  const id = business?.id ?? null;
  const on = systemOf(business) === 'ecommerce';
  useEffect(() => {
    if (!id || !on) return;
    loadEcommerce().catch(() => {});
    return () => ecommerceStore.set(EMPTY);
  }, [id, on]);
}

const friendly = (m: string, what: string) =>
  notReadyError(m)
    ? 'E-commerce isn’t switched on yet (the database update hasn’t been run).'
    : /network|fetch/i.test(m)
      ? 'Couldn’t save. Check your internet connection and try again.'
      : `Couldn’t save the ${what}. Please try again.`;

/** Settings: change any of the sign-up answers (e.g. switch staff on later). */
export async function saveEcSettings(changes: Partial<EcSettings>): Promise<string | null> {
  const id = businessId();
  if (!id) return 'Please log in again.';
  const next = { ...ecommerceStore.get().settings, ...changes };
  const { error } = await supabase.from('ec_settings').upsert({
    business_id: id,
    business_type: next.businessType,
    channels: next.channels,
    fulfilment: next.fulfilment,
    has_staff: next.hasStaff,
    uses_contractors: next.usesContractors,
    sells_in_person: next.sellsInPerson,
    ship_within_days: Math.max(0, Math.min(60, Math.round(next.shipWithinDays))),
    updated_at: new Date().toISOString(),
  });
  if (error) return friendly(error.message, 'settings');
  ecommerceStore.set((s) => ({ ...s, settings: next }));
  return null;
}

/** Adds a sales channel for each newly ticked place they sell (never removes one with orders). */
export async function addMissingChannels(kinds: string[]): Promise<string | null> {
  const id = businessId();
  if (!id) return 'Please log in again.';
  const have = new Set(ecommerceStore.get().channels.map((c) => c.kind));
  const rows = kinds
    .filter((k) => !have.has(k as ChannelKind))
    .map((kind, i) => ({ business_id: id, kind, name: channelName(kind), sort: 50 + i }));
  if (rows.length === 0) return null;
  const { error } = await supabase.from('ec_channels').insert(rows);
  if (error && !/duplicate key/i.test(error.message)) return friendly(error.message, 'sales channels');
  await loadEcommerce();
  return null;
}

export type EcSignup = {
  type: string;
  channels: string[];
  fulfilment: string[];
  hasStaff: boolean;
  contractors: boolean;
  inPerson: boolean;
  categories: string[];
};

/** Sign-up: the answers, a sales channel for each place they sell, and their product categories. */
export async function saveEcommerceSignup(s: EcSignup): Promise<string | null> {
  const { error } = await supabase.rpc('ec_save_signup', {
    p_type: s.type,
    p_channels: s.channels,
    p_fulfilment: s.fulfilment,
    p_has_staff: s.hasStaff,
    p_contractors: s.contractors,
    p_in_person: s.inPerson,
    p_categories: s.categories,
  });
  return error ? friendly(error.message, 'store details') : null;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export type DashPeriod = 'today' | 'week' | 'month';

/** The first and last day ("YYYY-MM-DD", inclusive) of today, this week (from Monday) or this month. */
export function periodRange(period: DashPeriod, now = new Date()): { from: string; to: string } {
  const today = todayKey(now);
  if (period === 'today') return { from: today, to: today };
  if (period === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  const [y, m, d] = today.split('-').map(Number);
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  return { from: addDaysKey(today, -weekday), to: today };
}

export type Dashboard = {
  orders: number;
  revenue: number;
  /** Real profit: sales (less GST and refunds) less product costs, fees, shipping, packaging, write-offs, ad spend and expenses. */
  profit: number;
  /** The same before ad spend, expenses and write-offs. */
  grossProfit: number;
  adSpend: number;
  expenses: number;
  unanswered: number;
  overdueInvoices: number;
  tasksDue: number;
  averageOrder: number;
  units: number;
  /** False until products have costs (profit then = sales less fees and shipping only). */
  costsKnown: boolean;
  toShip: number;
  late: number;
  lowStock: number;
  deliveriesDue: number;
  products: number;
  channels: number;
  connected: number;
};

export const EMPTY_DASHBOARD: Dashboard = {
  orders: 0,
  revenue: 0,
  profit: 0,
  grossProfit: 0,
  adSpend: 0,
  expenses: 0,
  unanswered: 0,
  overdueInvoices: 0,
  tasksDue: 0,
  averageOrder: 0,
  units: 0,
  costsKnown: false,
  toShip: 0,
  late: 0,
  lowStock: 0,
  deliveriesDue: 0,
  products: 0,
  channels: 0,
  connected: 0,
};

export function dashboardFrom(r: Row | null | undefined): Dashboard {
  if (!r) return EMPTY_DASHBOARD;
  return {
    orders: num(r.orders),
    revenue: num(r.revenue),
    profit: num(r.profit),
    // Before the part 7 database update there's no separate gross profit.
    grossProfit: r.grossProfit == null ? num(r.profit) : num(r.grossProfit),
    adSpend: num(r.adSpend),
    expenses: num(r.expenses),
    unanswered: num(r.unanswered),
    overdueInvoices: num(r.overdueInvoices),
    tasksDue: num(r.tasksDue),
    averageOrder: num(r.averageOrder),
    units: num(r.units),
    costsKnown: r.costsKnown === true,
    toShip: num(r.toShip),
    late: num(r.late),
    lowStock: num(r.lowStock),
    deliveriesDue: num(r.deliveriesDue),
    products: num(r.products),
    channels: num(r.channels),
    connected: num(r.connected),
  };
}

/** The dashboard numbers for a period (one database call; totals are cached per day). */
export async function loadDashboard(period: DashPeriod): Promise<{ data: Dashboard; error: string | null; notReady: boolean }> {
  const { from, to } = periodRange(period);
  const { data, error } = await supabase.rpc('ec_dashboard', { p_from: from, p_to: to });
  if (error) {
    const notReady = notReadyError(error.message);
    if (!notReady) console.warn('Could not load the dashboard:', error.message);
    return { data: EMPTY_DASHBOARD, error: notReady ? null : 'Couldn’t load your numbers. Pull down to try again.', notReady };
  }
  return { data: dashboardFrom(data as Row), error: null, notReady: false };
}

// ---------------------------------------------------------------------------
// Orders (30 at a time; new and changed orders show up live)
// ---------------------------------------------------------------------------

export type OrderStatus = 'unfulfilled' | 'packing' | 'packed' | 'shipped' | 'delivered' | 'returned' | 'on_hold' | 'cancelled';
export type PaymentStatus = 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  unfulfilled: 'To pack',
  packing: 'Packing',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  returned: 'Returned',
  on_hold: 'On hold',
  cancelled: 'Cancelled',
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: 'Unpaid',
  paid: 'Paid',
  partially_refunded: 'Part refunded',
  refunded: 'Refunded',
  failed: 'Payment failed',
};

export type RiskLevel = 'none' | 'low' | 'medium' | 'high';

export type EcOrder = {
  id: string;
  channelId: string | null;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  customerEmail: string;
  total: number;
  refundedTotal: number;
  placedAt: string;
  shipBy: string | null;
  priority: boolean;
  shippingMethod: string;
  riskLevel: RiskLevel;
  riskCleared: boolean;
  packedByName: string;
  trackingNumber: string;
  expectedShipDate: string | null;
};

export const ORDER_COLUMNS =
  'id, channel_id, order_number, status, payment_status, customer_name, customer_email, total, refunded_total, placed_at, ship_by, priority, shipping_method, risk_level, risk_cleared, packed_by_name, tracking_number, expected_ship_date';

export function orderFrom(r: Row): EcOrder {
  return {
    id: str(r.id),
    channelId: (r.channel_id as string | null) ?? null,
    orderNumber: str(r.order_number),
    status: (str(r.status) || 'unfulfilled') as OrderStatus,
    paymentStatus: (str(r.payment_status) || 'paid') as PaymentStatus,
    customerName: str(r.customer_name),
    customerEmail: str(r.customer_email),
    total: num(r.total),
    refundedTotal: num(r.refunded_total),
    placedAt: str(r.placed_at),
    shipBy: (r.ship_by as string | null) ?? null,
    priority: r.priority === true,
    shippingMethod: str(r.shipping_method),
    riskLevel: (['low', 'medium', 'high'].includes(str(r.risk_level)) ? r.risk_level : 'none') as RiskLevel,
    riskCleared: r.risk_cleared === true,
    packedByName: str(r.packed_by_name),
    trackingNumber: str(r.tracking_number),
    expectedShipDate: (r.expected_ship_date as string | null) ?? null,
  };
}

/**
 * One status to show for an order (payment and fulfilment together): New,
 * Paid, Unpaid, On hold, Packing, Packed, Shipped, Delivered, Returned,
 * Refunded, Partly refunded, Cancelled.
 */
export function orderStatusLabel(o: Pick<EcOrder, 'status' | 'paymentStatus' | 'placedAt'>, now = Date.now()) {
  if (o.status === 'cancelled') return 'Cancelled';
  if (o.paymentStatus === 'refunded') return 'Refunded';
  if (o.status === 'returned') return 'Returned';
  if (o.paymentStatus === 'partially_refunded' && (o.status === 'shipped' || o.status === 'delivered')) return 'Partly refunded';
  if (o.status !== 'unfulfilled') return ORDER_STATUS_LABEL[o.status];
  if (o.paymentStatus === 'pending' || o.paymentStatus === 'failed') return 'Unpaid';
  return now - new Date(o.placedAt).getTime() < 24 * 3600_000 ? 'New' : 'Paid';
}

export type OrderFilter = 'all' | 'to_ship' | 'priority' | 'unpaid' | 'risky' | 'late' | 'shipped' | 'returned' | 'refunded' | 'cancelled';

export const ORDER_FILTERS: { id: OrderFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'to_ship', label: 'To pack & ship' },
  { id: 'priority', label: 'Express' },
  { id: 'unpaid', label: 'Unpaid' },
  { id: 'risky', label: 'Check first' },
  { id: 'late', label: 'Late' },
  { id: 'shipped', label: 'Shipped' },
  { id: 'returned', label: 'Returned' },
  { id: 'refunded', label: 'Refunded' },
  { id: 'cancelled', label: 'Cancelled' },
];

export const OPEN_STATUSES: OrderStatus[] = ['unfulfilled', 'packing', 'packed'];
const OPEN = OPEN_STATUSES;

/** True when an order should have shipped by now and hasn't. */
export function isLate(o: Pick<EcOrder, 'status' | 'shipBy'>, today = todayKey()) {
  return (OPEN.includes(o.status) || o.status === 'on_hold') && !!o.shipBy && o.shipBy < today;
}

/** Orders flagged as risky that haven't been checked by the owner. */
export const needsCheck = (o: Pick<EcOrder, 'riskLevel' | 'riskCleared'>) => (o.riskLevel === 'high' || o.riskLevel === 'medium') && !o.riskCleared;

export const PAGE_SIZE = 30;

export type OrderQuery = {
  filter: OrderFilter;
  channelId?: string | null;
  /** "YYYY-MM-DD" (inclusive), in the business's time. */
  from?: string | null;
  to?: string | null;
  /** Orders containing this product. */
  productId?: string | null;
  /** Packed by this worker (employee id). */
  packedBy?: string | null;
  search?: string;
};

/** One page of orders (express first when packing, otherwise newest first). */
export async function loadOrdersPage(query: OrderQuery | OrderFilter, page: number): Promise<{ orders: EcOrder[]; more: boolean; error: string | null; notReady: boolean }> {
  const qy: OrderQuery = typeof query === 'string' ? { filter: query } : query;
  const id = businessId();
  if (!id) return { orders: [], more: false, error: 'Please log in again.', notReady: false };
  let q = supabase.from('ec_orders').select(ORDER_COLUMNS).eq('business_id', id);
  const f = qy.filter;
  if (f === 'to_ship') q = q.in('status', OPEN).in('payment_status', ['paid', 'partially_refunded']);
  if (f === 'priority') q = q.in('status', OPEN).eq('priority', true);
  if (f === 'unpaid') q = q.eq('payment_status', 'pending').neq('status', 'cancelled');
  if (f === 'risky') q = q.in('risk_level', ['medium', 'high']).eq('risk_cleared', false).neq('status', 'cancelled');
  if (f === 'shipped') q = q.in('status', ['shipped', 'delivered']);
  if (f === 'returned') q = q.eq('status', 'returned');
  if (f === 'refunded') q = q.in('payment_status', ['refunded', 'partially_refunded']);
  if (f === 'cancelled') q = q.eq('status', 'cancelled');
  if (f === 'late') q = q.in('status', [...OPEN, 'on_hold']).lt('ship_by', todayKey());
  if (qy.channelId) q = q.eq('channel_id', qy.channelId);
  if (qy.from) q = q.gte('placed_at', `${qy.from}T00:00:00+10:00`);
  if (qy.to) q = q.lt('placed_at', `${addDaysKey(qy.to, 1)}T00:00:00+10:00`);
  if (qy.packedBy) q = q.eq('packed_by', qy.packedBy);
  const term = (qy.search ?? '').trim().replace(/[%_,()]/g, ' ').trim();
  if (term) q = q.or(`order_number.ilike.%${term}%,customer_name.ilike.%${term}%,customer_email.ilike.%${term}%,tracking_number.ilike.%${term}%`);
  if (qy.productId) {
    const { data: items } = await supabase.from('ec_order_items').select('order_id').eq('business_id', id).eq('product_id', qy.productId).limit(1000);
    const ids = [...new Set(((items ?? []) as Row[]).map((r) => str(r.order_id)))];
    if (ids.length === 0) return { orders: [], more: false, error: null, notReady: false };
    q = q.in('id', ids);
  }
  const fromRow = page * PAGE_SIZE;
  const ordered = f === 'to_ship' || f === 'priority' ? q.order('priority', { ascending: false }).order('placed_at', { ascending: true }) : q.order('placed_at', { ascending: false });
  // One extra row tells us whether there's another page.
  const { data, error } = await ordered.range(fromRow, fromRow + PAGE_SIZE);
  if (error) {
    const notReady = notReadyError(error.message);
    return { orders: [], more: false, error: notReady ? null : 'Couldn’t load orders. Please try again.', notReady };
  }
  const rows = (data ?? []) as Row[];
  return { orders: rows.slice(0, PAGE_SIZE).map(orderFrom), more: rows.length > PAGE_SIZE, error: null, notReady: false };
}

/** Moves an order on (owner or a packer): packing, packed, shipped, delivered, on hold, cancelled, returned. */
export async function setOrderStatus(orderId: string, status: OrderStatus, photo?: string): Promise<string | null> {
  const { error } = await supabase.rpc('ec_set_order_status', { p_order: orderId, p_status: status, p_photo: photo ?? null });
  if (!error) return null;
  return /flagged as risky|only the owner|can’t change/i.test(error.message) ? error.message.replace(/^.*?ERROR:\s*/i, '') : 'Couldn’t update the order. Please try again.';
}

export type ManualOrder = {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: { address1: string; city: string; province: string; zip: string; country: string } | null;
  channel: 'manual' | 'in_person';
  paid: boolean;
  shipping: number;
  discount: number;
  note: string;
  giftNote: string;
  giftWrap: boolean;
  hidePrices: boolean;
  priority: boolean;
  items: { variantId: string; quantity: number; unitPrice: number }[];
};

/** A phone / DM / market order. Stock comes off straight away. Returns the order id. */
export async function createManualOrder(o: ManualOrder): Promise<{ id: string } | { error: string }> {
  if (o.items.length === 0) return { error: 'Add at least one product.' };
  if (o.items.some((i) => !(i.quantity >= 1) || !(i.unitPrice >= 0))) return { error: 'Check the quantities and prices.' };
  const { data, error } = await supabase.rpc('ec_create_manual_order', {
    p: {
      customer_name: o.customerName.trim(),
      customer_email: o.customerEmail.trim(),
      customer_phone: o.customerPhone.trim(),
      shipping_address: o.address ? { name: o.customerName.trim(), ...o.address } : null,
      channel: o.channel,
      paid: o.paid,
      shipping: o.shipping,
      discount: o.discount,
      note: o.note,
      gift_note: o.giftNote,
      gift_wrap: o.giftWrap,
      hide_prices: o.hidePrices,
      priority: o.priority,
      items: o.items.map((i) => ({ variant_id: i.variantId, quantity: i.quantity, unit_price: i.unitPrice })),
    },
  });
  if (error) return { error: notReadyError(error.message) ? 'E-commerce isn’t switched on yet (the database updates haven’t been run).' : 'Couldn’t save the order. Please try again.' };
  return { id: data as string };
}

/**
 * Calls `onChange` (at most every half second) when an order is added or
 * changed: from a channel's webhook, a worker packing it, or the owner.
 */
export function useOrdersLive(onChange: () => void) {
  const id = useBusiness()?.id ?? null;
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(onChange, 500);
    };
    // Each screen listening gets its own connection (Home and Orders can both be open).
    const channel = supabase
      .channel(`ec-orders-${id}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ec_orders', filter: `business_id=eq.${id}` }, changed)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
    // onChange is read when the timer fires; the subscription only depends on the business.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}

// ---------------------------------------------------------------------------
// Products (NexGain Retail's products table; 30 at a time)
// ---------------------------------------------------------------------------

export type EcProduct = {
  id: string;
  name: string;
  categoryId: string | null;
  productType: string;
  sellPrice: number | null;
  costPrice: number | null;
  photo: string | null;
};

export const PRODUCT_TYPE_LABEL: Record<string, string> = {
  physical: 'Physical',
  digital: 'Digital',
  made_to_order: 'Made to order',
  print_on_demand: 'Print-on-demand',
  dropship: 'Dropship',
  subscription: 'Subscription',
  bundle: 'Bundle',
};

export async function loadProductsPage(search: string, page: number): Promise<{ products: EcProduct[]; more: boolean; error: string | null }> {
  const id = businessId();
  if (!id) return { products: [], more: false, error: 'Please log in again.' };
  let q = supabase.from('products').select('id, name, category_id, product_type, sell_price, cost_price, photos').eq('business_id', id).eq('archived', false);
  const term = search.trim().replace(/[%_,()]/g, ' ').trim();
  if (term) q = q.ilike('name', `%${term}%`);
  const fromRow = page * PAGE_SIZE;
  const { data, error } = await q.order('name').range(fromRow, fromRow + PAGE_SIZE);
  if (error) return { products: [], more: false, error: notReadyError(error.message) ? null : 'Couldn’t load products. Please try again.' };
  const rows = (data ?? []) as Row[];
  return {
    products: rows.slice(0, PAGE_SIZE).map((r) => ({
      id: str(r.id),
      name: str(r.name),
      categoryId: (r.category_id as string | null) ?? null,
      productType: str(r.product_type) || 'physical',
      sellPrice: r.sell_price == null ? null : num(r.sell_price),
      costPrice: r.cost_price == null ? null : num(r.cost_price),
      photo: Array.isArray(r.photos) && typeof r.photos[0] === 'string' ? (r.photos[0] as string) : null,
    })),
    more: rows.length > PAGE_SIZE,
    error: null,
  };
}
