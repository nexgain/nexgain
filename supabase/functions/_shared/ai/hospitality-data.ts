// NexGain Hospitality (cafes and restaurants): the business data the AI
// Assistant and the daily Insights read. Loaded with the caller's database
// client: in the AI Assistant that's the owner's own login, so Row Level
// Security limits it to their business; the daily check uses the service key
// and the business id. Returns null for any business that isn't hospitality.
//
// Revenue comes from ONE table, menu_sales (sales recorded in the app now; card
// machine / POS / Stripe / online orders later go into the same table), plus
// paid invoices (catering & functions), exactly like the app's getRevenue().
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { dateKeyOf } from './dates.ts';
import type { HExpense, HInvoice, HMenuItem, HOrder, HPriceChange, HProduct, HSale, HSupplier, HospitalityData } from './hospitality-types.ts';
import type { BusinessSnapshot, DateKey } from './types.ts';

export type { HExpense, HInvoice, HMenuItem, HOrder, HPriceChange, HProduct, HSale, HSupplier, HospitalityData } from './hospitality-types.ts';

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const DAYS_BACK = 400;

/** Every row of a query, 1000 at a time (missing table = none). */
async function all<T>(query: (from: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await query(from);
    if (error) {
      console.warn('hospitality data:', error.message);
      return out;
    }
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/**
 * Paid invoices come from the business snapshot (loadSnapshot), which works out
 * each invoice's total exactly as the app does.
 */
export async function loadHospitalityData(db: SupabaseClient, businessId: string, snapshot: BusinessSnapshot): Promise<HospitalityData | null> {
  const { data: business } = await db.from('businesses').select('system_type, gst_registered').eq('id', businessId).maybeSingle();
  if (business?.system_type !== 'hospitality') return null;
  const since = new Date(Date.now() - DAYS_BACK * 86_400_000).toISOString();
  const sinceDay = since.slice(0, 10);

  const [categories, items, sales, expenses, suppliers, orders, products, prices] = await Promise.all([
    all<{ id: string; name: string }>((f) => db.from('menu_categories').select('id, name').eq('business_id', businessId).range(f, f + 999)),
    all<{ id: string; name: string; price: number | string; cost: number | string | null; category_id: string | null; active: boolean }>((f) =>
      db.from('menu_items').select('id, name, price, cost, category_id, active').eq('business_id', businessId).range(f, f + 999),
    ),
    all<{
      id: string;
      sold_at: string;
      total: number | string;
      source: string;
      menu_sale_items: { menu_item_id: string | null; item_name: string; quantity: number | string; unit_price: number | string }[];
    }>((f) =>
      db
        .from('menu_sales')
        .select('id, sold_at, total, source, menu_sale_items (menu_item_id, item_name, quantity, unit_price)')
        .eq('business_id', businessId)
        .gte('sold_at', since)
        .order('sold_at')
        .range(f, f + 999),
    ),
    all<{ id: string; date: string; amount: number | string; category: string; description: string; payee?: string | null; supplier_id?: string | null; source?: string | null }>((f) =>
      db.from('expenses').select('*').eq('business_id', businessId).gte('date', sinceDay).range(f, f + 999),
    ),
    all<{ id: string; name: string; email: string }>((f) => db.from('hospitality_suppliers').select('id, name, email').eq('business_id', businessId).range(f, f + 999)),
    all<{
      id: string;
      number: string;
      supplier_id: string | null;
      supplier_name: string;
      status: string;
      sent_at: string | null;
      created_at: string;
      invoice_amount?: number | string | null;
      invoice_paid?: boolean | null;
      hospitality_order_items: { name: string; unit: string; quantity: number | string }[];
    }>((f) =>
      db.from('hospitality_orders').select('*, hospitality_order_items (name, unit, quantity)').eq('business_id', businessId).gte('created_at', since).range(f, f + 999),
    ),
    all<{ id: string; supplier_id: string; name: string; unit: string; price: number | string | null }>((f) =>
      db.from('hospitality_supplier_products').select('id, supplier_id, name, unit, price').eq('business_id', businessId).range(f, f + 999),
    ),
    all<{ product_id: string; supplier_id: string; old_price: number | string | null; new_price: number | string | null; changed_at: string }>((f) =>
      db.from('hospitality_product_price_history').select('product_id, supplier_id, old_price, new_price, changed_at').eq('business_id', businessId).gte('changed_at', since).range(f, f + 999),
    ),
  ]);

  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  return {
    businessId,
    gstRegistered: !!business.gst_registered,
    menu: items.map((i) => ({ id: i.id, name: i.name, price: Number(i.price), cost: num(i.cost), category: (i.category_id && categoryName.get(i.category_id)) || '', active: i.active })),
    sales: sales.map((s) => ({
      id: s.id,
      day: dateKeyOf(s.sold_at),
      total: Number(s.total),
      source: s.source,
      lines: (s.menu_sale_items ?? []).map((l) => ({
        menuItemId: l.menu_item_id,
        name: l.item_name,
        quantity: Number(l.quantity),
        total: Math.round(Number(l.quantity) * Number(l.unit_price) * 100) / 100,
      })),
    })),
    invoices: snapshot.invoices.filter((i) => i.status === 'Paid' && i.paidAt && i.paidAt.slice(0, 10) >= sinceDay).map((i) => ({ day: dateKeyOf(i.paidAt!), total: i.total })),
    expenses: expenses.map((e) => ({
      id: e.id,
      day: e.date,
      amount: Number(e.amount),
      category: e.category,
      description: e.description ?? '',
      payee: e.payee ?? '',
      supplierId: e.supplier_id ?? null,
      source: e.source ?? 'manual',
    })),
    suppliers,
    orders: orders.map((o) => ({
      id: o.id,
      number: o.number,
      supplierId: o.supplier_id,
      supplierName: o.supplier_name,
      status: o.status === 'sent' ? 'pending' : o.status,
      day: dateKeyOf(o.sent_at ?? o.created_at),
      invoiceAmount: num(o.invoice_amount),
      invoicePaid: !!o.invoice_paid,
      items: (o.hospitality_order_items ?? []).map((i) => ({ name: i.name, unit: i.unit, quantity: Number(i.quantity) })),
    })),
    products: products.map((p) => ({ id: p.id, supplierId: p.supplier_id, name: p.name, unit: p.unit, price: num(p.price) })),
    priceChanges: prices.map((p) => ({ productId: p.product_id, supplierId: p.supplier_id, oldPrice: num(p.old_price), newPrice: num(p.new_price), day: dateKeyOf(p.changed_at) })),
  };
}
