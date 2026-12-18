// NexGain E-commerce: the team (part 8). Staff permissions with preset roles,
// orders to pack (without money), packing steps, staff performance, and
// contractor invoices in other currencies converted to AUD.
// supabase/migrations/20270107000000_ec_team.sql
import { useEffect, useState } from 'react';

import { businessStore } from '@/data/business';
import { useCurrentEmployee } from '@/data/current-employee';
import { saveExpense } from '@/data/finance';
import { newId } from '@/lib/ids';
import { supabase } from '@/lib/supabase';

import { friendlyError, records } from './records';

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

export type Permission =
  | 'view_orders'
  | 'pack_orders'
  | 'view_stock'
  | 'edit_products'
  | 'receiving'
  | 'reply_customers'
  | 'content'
  | 'reviews'
  | 'analytics'
  | 'view_money'
  | 'suppliers'
  | 'marketing';
export type Role = 'packer' | 'customer_service' | 'warehouse' | 'marketing' | 'manager' | 'custom';
export type Permissions = Record<Permission, boolean> & { view_customers: boolean; role: Role };

export const PERMISSION_LIST: { id: Permission; label: string; detail: string }[] = [
  { id: 'view_orders', label: 'Orders', detail: 'See orders (no money unless Profit & money is on)' },
  { id: 'pack_orders', label: 'Packing', detail: 'Pick, pack, label and ship' },
  { id: 'view_stock', label: 'Products & stock', detail: 'See products and stock levels' },
  { id: 'edit_products', label: 'Change stock', detail: 'Adjust stock counts' },
  { id: 'receiving', label: 'Receiving', detail: 'Receive supplier deliveries' },
  { id: 'reply_customers', label: 'Customer inbox', detail: 'Read and reply to customers' },
  { id: 'content', label: 'Content', detail: 'Content calendar and photos' },
  { id: 'reviews', label: 'Reviews', detail: 'Read and reply to reviews' },
  { id: 'analytics', label: 'Analytics', detail: 'Best sellers (units, no money)' },
  { id: 'view_money', label: 'Profit & money', detail: 'Sales totals, costs, profit, payouts, expenses' },
  { id: 'suppliers', label: 'Suppliers', detail: 'Suppliers and purchase orders' },
  { id: 'marketing', label: 'Marketing', detail: 'Discount codes and campaigns' },
];

const NONE: Record<Permission, boolean> = {
  view_orders: false,
  pack_orders: false,
  view_stock: false,
  edit_products: false,
  receiving: false,
  reply_customers: false,
  content: false,
  reviews: false,
  analytics: false,
  view_money: false,
  suppliers: false,
  marketing: false,
};
export const ROLE_LABEL: Record<Role, string> = { packer: 'Packer', customer_service: 'Customer Service', warehouse: 'Warehouse', marketing: 'Marketing', manager: 'Manager', custom: 'Custom' };
/** Preset roles. Profit & money is never switched on by a preset: the owner turns it on per person. */
export const ROLE_PRESETS: Record<Exclude<Role, 'custom'>, Record<Permission, boolean>> = {
  packer: { ...NONE, view_orders: true, pack_orders: true, view_stock: true },
  customer_service: { ...NONE, view_orders: true, reply_customers: true, reviews: true },
  warehouse: { ...NONE, view_orders: true, pack_orders: true, view_stock: true, edit_products: true, receiving: true, suppliers: true },
  marketing: { ...NONE, content: true, reviews: true, analytics: true, marketing: true },
  manager: { ...NONE, view_orders: true, pack_orders: true, view_stock: true, edit_products: true, receiving: true, reply_customers: true, content: true, reviews: true, analytics: true, suppliers: true, marketing: true },
};
/** The defaults before the owner chooses (the database's defaults: a packer). */
export const DEFAULT_PERMISSIONS: Permissions = { ...ROLE_PRESETS.packer, view_customers: false, role: 'custom' };

/** Applies a preset role (keeping Profit & money as it was). */
export function applyRole(p: Permissions, role: Role): Permissions {
  if (role === 'custom') return { ...p, role };
  const preset = ROLE_PRESETS[role];
  return { ...p, ...preset, view_money: p.view_money, view_customers: preset.reply_customers || preset.marketing, role };
}
/** Turns one permission on or off; some need another one (receiving and changing stock need stock; replying needs customers). */
export function togglePermission(p: Permissions, id: Permission): Permissions {
  const on = !p[id];
  const next: Permissions = { ...p, [id]: on, role: 'custom' };
  if (on && (id === 'receiving' || id === 'edit_products')) next.view_stock = true;
  if (!on && id === 'view_stock') {
    next.receiving = false;
    next.edit_products = false;
  }
  if (on && id === 'pack_orders') next.view_orders = true;
  next.view_customers = next.reply_customers || next.marketing;
  return next;
}

type Row = Record<string, unknown>;
const permsFrom = (r: Row | null | undefined): Permissions =>
  r
    ? {
        view_orders: r.view_orders !== false,
        pack_orders: r.pack_orders !== false,
        view_stock: r.view_stock !== false,
        edit_products: r.edit_products === true,
        receiving: r.receiving === true,
        reply_customers: r.reply_customers === true,
        view_customers: r.view_customers === true,
        content: r.content === true,
        reviews: r.reviews === true,
        analytics: r.analytics === true,
        view_money: r.view_money === true,
        suppliers: r.suppliers === true,
        marketing: r.marketing === true,
        role: (typeof r.role === 'string' ? r.role : 'custom') as Role,
      }
    : DEFAULT_PERMISSIONS;

/** Every team member's permissions (owner). */
export async function loadTeamPermissions(): Promise<Map<string, Permissions>> {
  const biz = businessStore.get()?.id;
  if (!biz) return new Map();
  const { data } = await supabase.from('ec_staff_permissions').select('*').eq('business_id', biz);
  return new Map(((data ?? []) as Row[]).map((r) => [String(r.employee_id), permsFrom(r)]));
}
export async function savePermissions(employeeId: string, p: Permissions) {
  const biz = businessStore.get()?.id;
  if (!biz) return 'Please log in again.';
  const { error } = await supabase.from('ec_staff_permissions').upsert({ employee_id: employeeId, business_id: biz, ...p, updated_at: new Date().toISOString() });
  return error ? friendlyError(error.message) : null;
}

/** The signed-in team member's own permissions (null while loading). */
export function useMyPermissions(): Permissions | null {
  const me = useCurrentEmployee();
  const [p, setP] = useState<Permissions | null>(null);
  useEffect(() => {
    if (!me?.id) return;
    let live = true;
    supabase
      .from('ec_staff_permissions')
      .select('*')
      .eq('employee_id', me.id)
      .maybeSingle()
      .then(({ data }) => live && setP(permsFrom(data as Row | null)));
    return () => {
      live = false;
    };
  }, [me?.id]);
  return p;
}

// ---------------------------------------------------------------------------
// Packing (no money)
// ---------------------------------------------------------------------------

export type PackItem = { id: string; variantId: string | null; name: string; variantName: string; sku: string; quantity: number; barcodes: string[]; locations: { name: string; quantity: number }[] };
export type PackOrder = {
  id: string;
  number: string;
  status: 'unfulfilled' | 'packing' | 'packed' | 'shipped' | string;
  placedAt: string;
  shipBy: string | null;
  priority: boolean;
  shippingMethod: string;
  customerName: string;
  address: Row | null;
  notes: string;
  giftNote: string;
  giftWrap: boolean;
  risky: boolean;
  packedBy: string;
  packedAt: string | null;
  packingPhoto: string;
  trackingNumber: string;
  carrier: string;
  channel: string;
  items: PackItem[];
};
export type PackQueue = { orders: PackOrder[]; packedToday: number; packedTodayByMe: number };

export async function loadPackQueue(orderId?: string): Promise<PackQueue | { error: string }> {
  const { data, error } = await supabase.rpc('ec_staff_orders', orderId ? { p_order: orderId } : {});
  if (error) return { error: friendlyError(error.message) };
  const r = (data ?? {}) as Row;
  return {
    packedToday: Number(r.packedToday) || 0,
    packedTodayByMe: Number(r.packedTodayByMe) || 0,
    orders: ((r.orders ?? []) as Row[]).map((o) => ({
      id: String(o.id),
      number: String(o.number ?? ''),
      status: String(o.status ?? ''),
      placedAt: String(o.placedAt ?? ''),
      shipBy: (o.shipBy as string | null) ?? null,
      priority: o.priority === true,
      shippingMethod: String(o.shippingMethod ?? ''),
      customerName: String(o.customerName ?? ''),
      address: (o.address as Row | null) ?? null,
      notes: String(o.notes ?? ''),
      giftNote: String(o.giftNote ?? ''),
      giftWrap: o.giftWrap === true,
      risky: o.risky === true,
      packedBy: String(o.packedBy ?? ''),
      packedAt: (o.packedAt as string | null) ?? null,
      packingPhoto: String(o.packingPhoto ?? ''),
      trackingNumber: String(o.trackingNumber ?? ''),
      carrier: String(o.carrier ?? ''),
      channel: String(o.channel ?? ''),
      items: ((o.items ?? []) as Row[]).map((i) => ({
        id: String(i.id),
        variantId: (i.variantId as string | null) ?? null,
        name: String(i.name ?? ''),
        variantName: String(i.variantName ?? ''),
        sku: String(i.sku ?? ''),
        quantity: Number(i.quantity) || 0,
        barcodes: ((i.barcodes ?? []) as string[]).filter(Boolean),
        locations: ((i.locations ?? []) as Row[]).map((l) => ({ name: String(l.name ?? ''), quantity: Number(l.quantity) || 0 })),
      })),
    })),
  };
}

export async function packStep(orderId: string, action: 'start' | 'wrong_item' | 'note' | 'photo' | 'packed' | 'shipped', value?: string, carrier?: string) {
  const { error } = await supabase.rpc('ec_staff_pack', { p_order: orderId, p_action: action, p_value: value ?? null, p_carrier: carrier ?? null });
  return error ? friendlyError(error.message) : null;
}

/** Uploads a packing photo to <business>/packing/ and saves it on the order. */
export async function savePackingPhoto(orderId: string, businessId: string, uri: string) {
  const body = await (await fetch(uri)).arrayBuffer();
  const path = `${businessId}/packing/${Date.now()}-${newId().slice(0, 8)}.jpg`;
  const { error } = await supabase.storage.from('business-files').upload(path, body, { contentType: 'image/jpeg' });
  if (error) return friendlyError(error.message);
  return packStep(orderId, 'photo', path);
}

/** Scanning while packing: which line a barcode is (or why it's wrong). */
export function checkScan(items: PackItem[], scanned: Record<string, number>, code: string): { ok: true; itemId: string; done: boolean } | { ok: false; reason: string } {
  const c = code.trim().toLowerCase();
  const item = items.find((i) => i.barcodes.some((b) => b.toLowerCase() === c) || (i.sku && i.sku.toLowerCase() === c));
  if (!item) return { ok: false, reason: 'Wrong item: that isn’t in this order.' };
  const have = scanned[item.id] ?? 0;
  if (have >= item.quantity) return { ok: false, reason: `Too many: the order only has ${item.quantity} × ${item.name}.` };
  return { ok: true, itemId: item.id, done: have + 1 >= item.quantity };
}

/** The pick list: every item across these orders, grouped by where most of it is kept. */
export function pickByLocation(orders: PackOrder[]) {
  const m = new Map<string, { location: string; name: string; sku: string; quantity: number; orders: string[] }>();
  for (const o of orders)
    for (const i of o.items) {
      const location = i.locations[0]?.name ?? 'No stock recorded';
      const key = `${location}|${i.variantId ?? i.name}`;
      const x = m.get(key) ?? { location, name: i.variantName ? `${i.name} – ${i.variantName}` : i.name, sku: i.sku, quantity: 0, orders: [] };
      x.quantity += i.quantity;
      if (!x.orders.includes(o.number)) x.orders.push(o.number);
      m.set(key, x);
    }
  return [...m.values()].sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Staff extras: tasks, reviews, best sellers
// ---------------------------------------------------------------------------

export async function setMyTask(taskId: string, status: 'todo' | 'doing' | 'done') {
  const { error } = await supabase.rpc('ec_staff_task', { p_task: taskId, p_status: status });
  return error ? friendlyError(error.message) : null;
}
export async function staffReviewReply(reviewId: string, reply: string) {
  const { error } = await supabase.rpc('ec_staff_review_reply', { p_review: reviewId, p_reply: reply });
  return error ? friendlyError(error.message) : null;
}
export async function staffBestSellers(days = 30) {
  const { data } = await supabase.rpc('ec_staff_best_sellers', { p_days: days });
  return ((data ?? []) as Row[]).map((r) => ({ name: String(r.name), units: Number(r.units) || 0, orders: Number(r.orders) || 0 }));
}

// ---------------------------------------------------------------------------
// Staff performance (owner)
// ---------------------------------------------------------------------------

export type StaffPerformance = { employeeId: string; name: string; ordersPacked: number; avgMinutesToPack: number | null; wrongScans: number; replies: number; tasksDone: number; hours: number };
export async function loadPerformance(from: string, to: string): Promise<StaffPerformance[] | { error: string }> {
  const { data, error } = await supabase.rpc('ec_staff_performance', { p_from: from, p_to: to });
  if (error) return { error: friendlyError(error.message) };
  return ((data ?? []) as Row[]).map((r) => ({
    employeeId: String(r.employee_id),
    name: String(r.name),
    ordersPacked: Number(r.orders_packed) || 0,
    avgMinutesToPack: r.avg_minutes_to_pack == null ? null : Number(r.avg_minutes_to_pack),
    wrongScans: Number(r.wrong_scans) || 0,
    replies: Number(r.replies) || 0,
    tasksDone: Number(r.tasks_done) || 0,
    hours: Number(r.hours) || 0,
  }));
}
/** Orders packed per hour worked, and how accurate their scans were. */
export const packRate = (p: StaffPerformance) => (p.hours > 0 ? Math.round((p.ordersPacked / p.hours) * 10) / 10 : null);
export const accuracy = (p: StaffPerformance) => (p.ordersPacked > 0 ? Math.max(0, Math.round((1 - p.wrongScans / Math.max(p.ordersPacked, 1)) * 100)) : null);

// ---------------------------------------------------------------------------
// Contractor invoices in other currencies
// ---------------------------------------------------------------------------

export type ContractorBill = {
  id: string | null;
  employeeId: string | null;
  contractorName: string;
  invoiceNumber: string;
  description: string;
  payBasis: 'hour' | 'job' | 'fixed';
  quantity: number;
  rate: number;
  currency: string;
  fxRate: number;
  amount?: number;
  amountAud?: number;
  invoiceDate: string;
  dueDate: string | null;
  paidAt: string | null;
  expenseId?: string | null;
};
export const contractorBills = records<ContractorBill>('ec_contractor_bills', { numeric: ['quantity', 'rate', 'fxRate', 'amount', 'amountAud'], order: 'invoice_date', ascending: false });
export const billAud = (b: Pick<ContractorBill, 'quantity' | 'rate' | 'fxRate'>) => Math.round(b.quantity * b.rate * b.fxRate * 100) / 100;

/** Today's exchange rate to AUD (Frankfurter, European Central Bank rates; no account needed). */
export async function fxToAud(currency: string): Promise<number | null> {
  if (currency === 'AUD') return 1;
  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(currency)}&symbols=AUD`);
    const json = (await res.json()) as { rates?: { AUD?: number } };
    return json.rates?.AUD ?? null;
  } catch {
    return null;
  }
}

/** Marks a contractor invoice paid and adds it to Expenses (in AUD). */
export async function payContractorBill(b: ContractorBill) {
  const aud = billAud(b);
  let expenseId: string | null = null;
  try {
    const saved = await saveExpense({
      date: new Date().toISOString().slice(0, 10),
      amount: aud,
      category: 'Other',
      description: `Contractor invoice ${b.invoiceNumber || ''} (${b.currency} ${(b.quantity * b.rate).toFixed(2)} at ${b.fxRate})`.replace(/\s+/g, ' '),
      payee: b.contractorName,
    });
    expenseId = saved.id;
  } catch (e) {
    return e instanceof Error ? e.message : 'Couldn’t add it to Expenses.';
  }
  const r = await contractorBills.save({ ...b, paidAt: new Date().toISOString(), expenseId });
  return 'error' in r ? r.error : null;
}
