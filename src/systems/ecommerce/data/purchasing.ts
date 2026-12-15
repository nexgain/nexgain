// =============================================================================
//  NexGain E-commerce: suppliers, purchase orders, samples.
//
//  Suppliers are NexGain Retail's suppliers table (with e-commerce's extra
//  details: country, currency, minimum order, payment terms, files). Purchase
//  orders are e-commerce's own (ec_purchase_orders): the full status list,
//  currency rate, deposits and balances, landed costs and receiving. The PDF
//  emailed to the supplier is the shared purchase order layout Retail and
//  Hospitality use (src/components/purchase-order/purchase-order.ts).
// =============================================================================
import { useEffect } from 'react';

import { businessStore, useBusiness } from '@/data/business';
import { systemOf } from '@/data/systems';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';
import { loadStockData, stockError, type Product, type Supplier } from '@/systems/retail/data/stock';

import { loadEcCatalog } from './catalog';

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const businessId = () => businessStore.get()?.id ?? null;

// ---------------------------------------------------------------------------
// Suppliers (Retail's table + extras)
// ---------------------------------------------------------------------------

export type SupplierExtra = { country: string; currency: string; minOrderQty: number | null; paymentTerms: string; files: string[] };
export type SupplierProduct = { id: string; supplierId: string; variantId: string; supplierSku: string; supplierPrice: number | null; moq: number | null };

export type PoStatus =
  | 'draft'
  | 'sent'
  | 'confirmed'
  | 'deposit_paid'
  | 'in_production'
  | 'shipped'
  | 'in_transit'
  | 'arrived'
  | 'partially_received'
  | 'completed'
  | 'cancelled';

export const PO_STATUSES: { id: PoStatus; label: string }[] = [
  { id: 'draft', label: 'Draft' },
  { id: 'sent', label: 'Sent' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'deposit_paid', label: 'Deposit paid' },
  { id: 'in_production', label: 'In production' },
  { id: 'shipped', label: 'Shipped' },
  { id: 'in_transit', label: 'In transit' },
  { id: 'arrived', label: 'Arrived' },
  { id: 'partially_received', label: 'Partially received' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' },
];
export const poStatusLabel = (s: PoStatus) => PO_STATUSES.find((x) => x.id === s)?.label ?? s;
/** Still on its way (counts as "on order" and "deliveries due"). */
export const isOpenPo = (s: PoStatus) => !['draft', 'completed', 'cancelled'].includes(s);
/** Statuses the owner can move a PO to by hand (receiving sets partially received / completed). */
export const MANUAL_NEXT: Record<PoStatus, PoStatus[]> = {
  draft: ['sent', 'cancelled'],
  sent: ['confirmed', 'deposit_paid', 'in_production', 'shipped', 'cancelled'],
  confirmed: ['deposit_paid', 'in_production', 'shipped', 'cancelled'],
  deposit_paid: ['in_production', 'shipped', 'cancelled'],
  in_production: ['shipped', 'in_transit', 'cancelled'],
  shipped: ['in_transit', 'arrived'],
  in_transit: ['arrived'],
  arrived: [],
  partially_received: ['completed'],
  completed: [],
  cancelled: ['draft'],
};

export type PoLine = {
  id: string | null;
  variantId: string | null;
  materialId: string | null;
  packagingId: string | null;
  description: string;
  quantity: number;
  /** In the supplier's currency. */
  unitCost: number;
  receivedQty: number;
  damagedQty: number;
  landedUnitCost: number | null;
};

export type PoPayment = { id: string | null; kind: 'deposit' | 'balance' | 'other'; amount: number; dueDate: string | null; paidAt: string | null };

export type PurchaseOrder = {
  id: string;
  supplierId: string | null;
  number: string;
  status: PoStatus;
  currency: string;
  fxRate: number;
  orderDate: string;
  expectedDate: string | null;
  storeId: string | null;
  freight: number;
  duty: number;
  importGst: number;
  insurance: number;
  otherFees: number;
  importGstClaimable: boolean;
  depositPercent: number;
  notes: string;
  tracking: string;
  sentAt: string | null;
  arrivedAt: string | null;
  lines: PoLine[];
  payments: PoPayment[];
};

export type Sample = {
  id: string;
  supplierId: string | null;
  name: string;
  status: 'ordered' | 'received' | 'approved' | 'rejected';
  cost: number | null;
  currency: string;
  orderedOn: string;
  receivedOn: string | null;
  notes: string;
  photos: string[];
};

export type Scorecard = {
  supplierId: string;
  orders: number;
  onTimePct: number | null;
  faultyPct: number | null;
  priceRises: number;
  priceDrops: number;
  avgRisePct: number | null;
};

export type PurchasingState = {
  loaded: boolean;
  supplierExtras: Map<string, SupplierExtra>;
  supplierProducts: SupplierProduct[];
  orders: PurchaseOrder[];
  samples: Sample[];
};

const EMPTY: PurchasingState = { loaded: false, supplierExtras: new Map(), supplierProducts: [], orders: [], samples: [] };
export const purchasingStore = createStore<PurchasingState>(EMPTY);
export const usePurchasing = () => purchasingStore.use();
export const clearPurchasing = () => purchasingStore.set(EMPTY);

function poFrom(r: Row): PurchaseOrder {
  const lines = ((r.ec_po_lines ?? []) as Row[])
    .sort((a, b) => (num(a.sort) ?? 0) - (num(b.sort) ?? 0))
    .map((l) => ({
      id: str(l.id),
      variantId: (l.variant_id as string | null) ?? null,
      materialId: (l.material_id as string | null) ?? null,
      packagingId: (l.packaging_id as string | null) ?? null,
      description: str(l.description),
      quantity: num(l.quantity) ?? 0,
      unitCost: num(l.unit_cost) ?? 0,
      receivedQty: num(l.received_qty) ?? 0,
      damagedQty: num(l.damaged_qty) ?? 0,
      landedUnitCost: num(l.landed_unit_cost),
    }));
  const payments = ((r.ec_po_payments ?? []) as Row[])
    .map((p) => ({
      id: str(p.id),
      kind: (p.kind === 'balance' || p.kind === 'other' ? p.kind : 'deposit') as PoPayment['kind'],
      amount: num(p.amount) ?? 0,
      dueDate: (p.due_date as string | null) ?? null,
      paidAt: (p.paid_at as string | null) ?? null,
    }))
    .sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  return {
    id: str(r.id),
    supplierId: (r.supplier_id as string | null) ?? null,
    number: str(r.number),
    status: (PO_STATUSES.some((s) => s.id === r.status) ? r.status : 'draft') as PoStatus,
    currency: str(r.currency) || 'AUD',
    fxRate: num(r.fx_rate) ?? 1,
    orderDate: str(r.order_date),
    expectedDate: (r.expected_date as string | null) ?? null,
    storeId: (r.store_id as string | null) ?? null,
    freight: num(r.freight) ?? 0,
    duty: num(r.duty) ?? 0,
    importGst: num(r.import_gst) ?? 0,
    insurance: num(r.insurance) ?? 0,
    otherFees: num(r.other_fees) ?? 0,
    importGstClaimable: r.import_gst_claimable !== false,
    depositPercent: num(r.deposit_percent) ?? 0,
    notes: str(r.notes),
    tracking: str(r.tracking),
    sentAt: (r.sent_at as string | null) ?? null,
    arrivedAt: (r.arrived_at as string | null) ?? null,
    lines,
    payments,
  };
}

export async function loadPurchasing() {
  const id = businessId();
  if (!id) return;
  const [suppliers, sp, orders, samples] = await Promise.all([
    supabase.from('suppliers').select('id, country, currency, min_order_qty, payment_terms, files').eq('business_id', id),
    supabase.from('ec_supplier_products').select('id, supplier_id, variant_id, supplier_sku, supplier_price, moq').eq('business_id', id),
    supabase
      .from('ec_purchase_orders')
      .select('*, ec_po_lines (*), ec_po_payments (*)')
      .eq('business_id', id)
      .order('created_at', { ascending: false })
      .limit(500),
    supabase.from('ec_samples').select('*').eq('business_id', id).order('ordered_on', { ascending: false }).limit(500),
  ]);
  const rows = (r: { data: unknown; error: unknown }) => (r.error ? [] : ((r.data ?? []) as Row[]));
  purchasingStore.set({
    loaded: true,
    supplierExtras: new Map(
      rows(suppliers).map((r) => [
        str(r.id),
        {
          country: str(r.country),
          currency: str(r.currency) || 'AUD',
          minOrderQty: num(r.min_order_qty),
          paymentTerms: str(r.payment_terms),
          files: Array.isArray(r.files) ? (r.files as string[]) : [],
        },
      ]),
    ),
    supplierProducts: rows(sp).map((r) => ({
      id: str(r.id),
      supplierId: str(r.supplier_id),
      variantId: str(r.variant_id),
      supplierSku: str(r.supplier_sku),
      supplierPrice: num(r.supplier_price),
      moq: num(r.moq),
    })),
    orders: rows(orders).map(poFrom),
    samples: rows(samples).map((r) => ({
      id: str(r.id),
      supplierId: (r.supplier_id as string | null) ?? null,
      name: str(r.name),
      status: (['received', 'approved', 'rejected'].includes(str(r.status)) ? r.status : 'ordered') as Sample['status'],
      cost: num(r.cost),
      currency: str(r.currency) || 'AUD',
      orderedOn: str(r.ordered_on),
      receivedOn: (r.received_on as string | null) ?? null,
      notes: str(r.notes),
      photos: Array.isArray(r.photos) ? (r.photos as string[]) : [],
    })),
  });
}

export const supplierExtra = (s: PurchasingState, supplierId: string | null): SupplierExtra =>
  (supplierId && s.supplierExtras.get(supplierId)) || { country: '', currency: 'AUD', minOrderQty: null, paymentTerms: '', files: [] };

export type SupplierDraft = Omit<Supplier, 'id'> & SupplierExtra & { id: string | null };

export async function saveSupplier(d: SupplierDraft): Promise<{ id: string } | { error: string }> {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  if (!d.name.trim()) return { error: 'Enter the supplier’s name.' };
  if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return { error: 'Check the supplier’s email address.' };
  if (!/^[A-Z]{3}$/.test(d.currency)) return { error: 'Choose the supplier’s currency.' };
  const cols = {
    name: d.name.trim().slice(0, 100),
    contact_name: d.contactName.trim().slice(0, 100),
    phone: d.phone.trim().slice(0, 40),
    email: d.email.trim().slice(0, 200),
    website: d.website.trim().slice(0, 200),
    notes: d.notes.trim().slice(0, 1000),
    address: d.address.trim().slice(0, 300),
    lead_time_days: Math.max(0, Math.min(365, Math.round(d.leadTimeDays))),
    country: d.country.trim().slice(0, 60),
    currency: d.currency,
    min_order_qty: d.minOrderQty,
    payment_terms: d.paymentTerms.trim().slice(0, 200),
    files: d.files.slice(0, 20),
    updated_at: new Date().toISOString(),
  };
  const saved = d.id
    ? await supabase.from('suppliers').update(cols).eq('id', d.id).select('id').single()
    : await supabase.from('suppliers').insert({ ...cols, business_id: biz }).select('id').single();
  if (saved.error) return { error: stockError(saved.error) };
  await Promise.all([loadStockData(), loadPurchasing()]);
  return { id: (saved.data as Row).id as string };
}

/** What a supplier sells you: their SKU, price (in their currency) and minimum order, per variant. */
export async function saveSupplierProduct(p: { supplierId: string; variantId: string; supplierSku: string; supplierPrice: number | null; moq: number | null }) {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  const { error } = await supabase.from('ec_supplier_products').upsert(
    {
      business_id: biz,
      supplier_id: p.supplierId,
      variant_id: p.variantId,
      supplier_sku: p.supplierSku.trim().slice(0, 80),
      supplier_price: p.supplierPrice,
      moq: p.moq,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'supplier_id,variant_id' },
  );
  if (error) return stockError(error);
  await loadPurchasing();
  return null;
}

export async function removeSupplierProduct(id: string) {
  const { error } = await supabase.from('ec_supplier_products').delete().eq('id', id);
  if (error) return stockError(error);
  await loadPurchasing();
  return null;
}

// ---------------------------------------------------------------------------
// Purchase orders: working things out (pure, tested)
// ---------------------------------------------------------------------------

/** The order's total in the supplier's currency. */
export const poGoodsTotal = (lines: Pick<PoLine, 'quantity' | 'unitCost'>[]) => Math.round(lines.reduce((t, l) => t + l.quantity * l.unitCost, 0) * 100) / 100;

/** Freight, duty, insurance and other fees (and import GST when it can't be claimed back), in the business's currency. */
export const poExtras = (o: Pick<PurchaseOrder, 'freight' | 'duty' | 'importGst' | 'insurance' | 'otherFees' | 'importGstClaimable'>) =>
  Math.round((o.freight + o.duty + o.insurance + o.otherFees + (o.importGstClaimable ? 0 : o.importGst)) * 100) / 100;

/**
 * The landed cost of one unit on each line (business's currency): supplier
 * price x rate, plus the line's share of the extras by value. The same sum
 * the database does when the order is received.
 */
export function landedUnitCosts(o: Pick<PurchaseOrder, 'fxRate' | 'freight' | 'duty' | 'importGst' | 'insurance' | 'otherFees' | 'importGstClaimable'> & { lines: Pick<PoLine, 'quantity' | 'unitCost'>[] }) {
  const value = o.lines.reduce((t, l) => t + l.quantity * l.unitCost, 0);
  const extras = poExtras(o);
  return o.lines.map((l) => {
    const share = value > 0 ? (extras * (l.quantity * l.unitCost)) / value / l.quantity : extras / Math.max(1, l.quantity);
    return Math.round((l.unitCost * o.fxRate + share) * 10000) / 10000;
  });
}

/** Total landed cost (business's currency): goods x rate + extras. */
export const poLandedTotal = (o: Parameters<typeof landedUnitCosts>[0]) => Math.round((poGoodsTotal(o.lines) * o.fxRate + poExtras(o)) * 100) / 100;

/** The deposit and balance (supplier's currency) for a deposit percent, e.g. 30 / 70. */
export function depositSplit(total: number, depositPercent: number) {
  const deposit = Math.round(total * (depositPercent / 100) * 100) / 100;
  return { deposit, balance: Math.round((total - deposit) * 100) / 100 };
}

/** True when an order arrived after its expected date (or is still out and past it). */
export function isPoLate(o: Pick<PurchaseOrder, 'status' | 'expectedDate' | 'arrivedAt'>, today: string) {
  if (!o.expectedDate || o.status === 'cancelled' || o.status === 'draft') return false;
  if (o.arrivedAt) return o.arrivedAt.slice(0, 10) > o.expectedDate;
  return o.expectedDate < today;
}

/** Units on order per variant (open orders, not yet received). */
export function onOrderByVariant(orders: PurchaseOrder[]) {
  const m = new Map<string, number>();
  for (const o of orders) {
    if (!isOpenPo(o.status)) continue;
    for (const l of o.lines) {
      if (!l.variantId) continue;
      m.set(l.variantId, (m.get(l.variantId) ?? 0) + Math.max(0, l.quantity - l.receivedQty - l.damagedQty));
    }
  }
  return m;
}

// ---------------------------------------------------------------------------
// Purchase orders: saving
// ---------------------------------------------------------------------------

export type PoDraft = Omit<PurchaseOrder, 'id' | 'number' | 'status' | 'sentAt' | 'arrivedAt'> & { id: string | null; status?: PoStatus };

export function poProblem(d: PoDraft) {
  if (!d.supplierId) return 'Choose the supplier.';
  if (d.lines.length === 0) return 'Add at least one product to the order.';
  if (d.lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) return 'Each line needs a quantity of 1 or more.';
  if (d.lines.some((l) => !(l.unitCost >= 0))) return 'Check the prices on the order.';
  if (!(d.fxRate > 0)) return 'Enter the exchange rate (1 unit of their currency = how many of yours).';
  if (d.expectedDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.expectedDate)) return 'Enter the expected date as YYYY-MM-DD.';
  if (d.payments.some((p) => p.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(p.dueDate))) return 'Enter payment due dates as YYYY-MM-DD.';
  return null;
}

export async function savePurchaseOrder(d: PoDraft): Promise<{ id: string } | { error: string }> {
  const biz = businessId();
  if (!biz) return { error: 'Please log in again.' };
  const problem = poProblem(d);
  if (problem) return { error: problem };
  const cols = {
    supplier_id: d.supplierId,
    currency: d.currency,
    fx_rate: d.fxRate,
    order_date: d.orderDate || new Date().toISOString().slice(0, 10),
    expected_date: d.expectedDate,
    store_id: d.storeId,
    freight: d.freight,
    duty: d.duty,
    import_gst: d.importGst,
    insurance: d.insurance,
    other_fees: d.otherFees,
    import_gst_claimable: d.importGstClaimable,
    deposit_percent: d.depositPercent,
    notes: d.notes.trim().slice(0, 2000),
    tracking: d.tracking.trim().slice(0, 200),
    ...(d.status ? { status: d.status } : {}),
  };
  const saved = d.id
    ? await supabase.from('ec_purchase_orders').update(cols).eq('id', d.id).select('id').single()
    : await supabase.from('ec_purchase_orders').insert({ ...cols, business_id: biz }).select('id').single();
  if (saved.error) return { error: stockError(saved.error) };
  const id = (saved.data as Row).id as string;

  // Lines: replaced while nothing's been received; once receiving starts, only quantities and prices change.
  const existing = purchasingStore.get().orders.find((o) => o.id === id);
  const receiving = existing?.lines.some((l) => l.receivedQty + l.damagedQty > 0);
  if (!receiving) {
    await supabase.from('ec_po_lines').delete().eq('purchase_order_id', id);
    const { error } = await supabase.from('ec_po_lines').insert(
      d.lines.map((l, sort) => ({
        business_id: biz,
        purchase_order_id: id,
        variant_id: l.variantId,
        material_id: l.materialId,
        packaging_id: l.packagingId,
        description: l.description.slice(0, 200),
        quantity: l.quantity,
        unit_cost: l.unitCost,
        sort,
      })),
    );
    if (error) return { error: stockError(error) };
  } else {
    for (const l of d.lines.filter((x) => x.id)) {
      await supabase.from('ec_po_lines').update({ quantity: l.quantity, unit_cost: l.unitCost }).eq('id', l.id!);
    }
  }

  // Payments: unpaid ones replaced, paid ones kept.
  await supabase.from('ec_po_payments').delete().eq('purchase_order_id', id).is('paid_at', null);
  const unpaid = d.payments.filter((p) => !p.paidAt && p.amount > 0);
  if (unpaid.length) {
    const { error } = await supabase
      .from('ec_po_payments')
      .insert(unpaid.map((p) => ({ business_id: biz, purchase_order_id: id, kind: p.kind, amount: p.amount, due_date: p.dueDate })));
    if (error) return { error: stockError(error) };
  }
  await loadPurchasing();
  return { id };
}

export async function setPoStatus(id: string, status: PoStatus): Promise<string | null> {
  const cols: Row = { status };
  if (status === 'sent') cols.sent_at = new Date().toISOString();
  if (status === 'arrived') cols.arrived_at = new Date().toISOString();
  const { error } = await supabase.from('ec_purchase_orders').update(cols).eq('id', id);
  if (error) return stockError(error);
  await loadPurchasing();
  return null;
}

export async function markPaymentPaid(paymentId: string, paid = true): Promise<string | null> {
  const { error } = await supabase.from('ec_po_payments').update({ paid_at: paid ? new Date().toISOString() : null }).eq('id', paymentId);
  if (error) return stockError(error);
  // A paid deposit moves a sent / confirmed order to "Deposit paid".
  const po = purchasingStore.get().orders.find((o) => o.payments.some((p) => p.id === paymentId));
  const pay = po?.payments.find((p) => p.id === paymentId);
  if (paid && po && pay?.kind === 'deposit' && (po.status === 'sent' || po.status === 'confirmed')) await setPoStatus(po.id, 'deposit_paid');
  else await loadPurchasing();
  return null;
}

export async function deletePurchaseOrder(id: string): Promise<string | null> {
  const { error } = await supabase.from('ec_purchase_orders').delete().eq('id', id);
  if (error) return stockError(error);
  await loadPurchasing();
  return null;
}

export type ReceiveLine = { lineId: string; received: number; damaged: number; batch: string; expiry: string | null };

/** Receives items into a location (good ones into stock, damaged ones written off). Returns an error or null. */
export async function receivePurchaseOrder(poId: string, storeId: string | null, lines: ReceiveLine[]): Promise<string | null> {
  const clean = lines.filter((l) => l.received > 0 || l.damaged > 0);
  if (clean.length === 0) return 'Count at least one item.';
  if (clean.some((l) => l.expiry && !/^\d{4}-\d{2}-\d{2}$/.test(l.expiry))) return 'Enter expiry dates as YYYY-MM-DD.';
  const { error } = await supabase.rpc('ec_po_receive', {
    p_po: poId,
    p_store: storeId,
    p_lines: clean.map((l) => ({ line: l.lineId, received: l.received, damaged: l.damaged, batch: l.batch, expiry: l.expiry })),
  });
  if (error) return stockError(error);
  await Promise.all([loadPurchasing(), loadStockData(), loadEcCatalog()]);
  return null;
}

/** One line's description for the PDF and lists. */
export function poLineLabel(l: Pick<PoLine, 'variantId' | 'description'>, products: Product[]) {
  if (l.variantId) {
    for (const p of products) {
      const v = p.variants.find((x) => x.id === l.variantId);
      if (v) return [p.name, [v.size, v.colour].filter(Boolean).join(' / ')].filter(Boolean).join(' · ');
    }
  }
  return l.description || 'Item';
}

// ---------------------------------------------------------------------------
// Samples and scorecard
// ---------------------------------------------------------------------------

export async function saveSample(s: Omit<Sample, 'id'> & { id: string | null }): Promise<string | null> {
  const biz = businessId();
  if (!biz) return 'Please log in again.';
  if (!s.name.trim()) return 'Enter what the sample is.';
  const cols = {
    supplier_id: s.supplierId,
    name: s.name.trim().slice(0, 150),
    status: s.status,
    cost: s.cost,
    currency: s.currency,
    ordered_on: s.orderedOn,
    received_on: s.status !== 'ordered' ? (s.receivedOn ?? new Date().toISOString().slice(0, 10)) : null,
    notes: s.notes.trim().slice(0, 2000),
    photos: s.photos.slice(0, 8),
    updated_at: new Date().toISOString(),
  };
  const { error } = s.id ? await supabase.from('ec_samples').update(cols).eq('id', s.id) : await supabase.from('ec_samples').insert({ ...cols, business_id: biz });
  if (error) return stockError(error);
  await loadPurchasing();
  return null;
}

export async function loadScorecards(): Promise<Scorecard[]> {
  const { data, error } = await supabase.rpc('ec_supplier_scorecard');
  if (error) return [];
  return ((data ?? []) as Row[]).map((r) => ({
    supplierId: str(r.supplier_id),
    orders: num(r.orders) ?? 0,
    onTimePct: num(r.on_time_pct),
    faultyPct: num(r.faulty_pct),
    priceRises: num(r.price_rises) ?? 0,
    priceDrops: num(r.price_drops) ?? 0,
    avgRisePct: num(r.avg_rise_pct),
  }));
}

export const CURRENCIES = ['AUD', 'USD', 'CNY', 'NZD', 'GBP', 'EUR', 'CAD', 'JPY', 'HKD', 'SGD', 'INR', 'VND', 'THB', 'IDR', 'PHP', 'KRW', 'TWD', 'MYR', 'TRY', 'MXN'];

/** Loads suppliers' details and purchase orders (owner layout), and keeps orders live. */
export function usePurchasingSync() {
  const business = useBusiness();
  const id = business?.id ?? null;
  const on = systemOf(business) === 'ecommerce';
  useEffect(() => {
    if (!id || !on) return;
    loadPurchasing().catch(() => {});
    const channel = supabase
      .channel(`ec-po-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ec_purchase_orders', filter: `business_id=eq.${id}` }, () => loadPurchasing().catch(() => {}))
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      clearPurchasing();
    };
  }, [id, on]);
}
