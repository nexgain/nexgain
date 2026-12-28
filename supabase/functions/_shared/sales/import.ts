// =============================================================================
//  SALES IMPORT — the one place every till / online shop's sales are saved.
// =============================================================================
//
//  Each platform (Square now; Shopify, WooCommerce and CSV next) turns its own
//  orders into a SaleIn (below) and calls saveSale(). That saves it ONCE (the
//  same sale arriving twice just updates the totals), then the database
//  (public.pos_apply_sale) puts it into the business type's own tables:
//    café -> menu_sales, retail -> sales (stock goes down), bookings -> booking paid.
//
//  Lightspeed Retail X-Series: lightspeed.ts (returns are their own sales, voids reverse).
//
//  ADDING ANOTHER PLATFORM LATER (Shopify, Doshii, Tyro, Zeller...):
//    1. supabase/functions/_shared/sales/<platform>.ts: fetch its sales and turn
//       each one into a SaleIn (see square.ts as the example).
//    2. Its login in _shared/connections.ts (PROVIDERS) if it uses one.
//    3. A <platform>-webhook function that checks the platform's signature and
//       calls saveSale(); and a case in sales-sync/index.ts for the first import.
//    4. Add its name to SALE_SOURCES below and to the pos_sales.source check in
//       the database (a new migration), and to src/data/sales-connections.ts.
import type { adminDb } from '../connections.ts';

type Db = ReturnType<typeof adminDb>;

export const SALE_SOURCES = ['square', 'stripe', 'shopify', 'woocommerce', 'csv', 'tyro', 'lightspeed', 'zeller', 'nexgain', 'fpos', 'linkly', 'windcave', 'smartpay', 'quest'] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

export type Channel = 'in_person' | 'online' | 'qr_table' | 'pickup_delivery';
export type PaymentMethod = 'card' | 'cash' | 'other' | 'mixed';

export type SaleLineIn = {
  /** How this item is recognised next time: the platform's item id, or "name:..." */
  itemKey: string;
  name: string;
  /** e.g. "Large", "M / Black" */
  variation: string;
  sku: string;
  quantity: number;
  /** What was paid for this line, after discounts, incl. GST (dollars). */
  total: number;
  gst: number;
  /** A payment with no items (saved with its description; never "matched"). */
  oneOff?: boolean;
  /** The discount given on this line (dollars), where the platform says (Lightspeed). */
  discount?: number;
};

export type SaleIn = {
  source: SaleSource;
  /** The sale's id on the platform (never changes). */
  externalId: string;
  channel: Channel;
  paymentMethod: PaymentMethod;
  /** e.g. "Visa ••4242" — never a card number. */
  paymentDetail: string;
  /** What the customer paid for the sale, incl. GST, without tips (dollars). */
  total: number;
  gst: number;
  tip: number;
  /** The platform's fees. */
  fees: number;
  refunded: number;
  staffName: string;
  locationName: string;
  /** ISO time it was sold. */
  soldAt: string;
  /** The payment's own description, e.g. "Payment for Table 4" or "Invoice INV-0004". */
  description?: string;
  /** The customer's email (matches service invoices). */
  customerEmail?: string;
  /**
   * The customer, ONLY when the sale came with their details (an online order,
   * or an email / phone given at the till). Anonymous sales leave this out.
   * consent = they ticked the checkout's own "send me offers" box.
   */
  customer?: { name: string; email: string; phone: string; address: string; consent: boolean } | null;
  /**
   * Lightspeed (and later tills that work the same way): 'voided' = cancelled after
   * it was rung up, so its revenue and stock are reversed. Left out = completed.
   */
  status?: 'completed' | 'voided';
  /**
   * A return rung up as its own sale (Lightspeed): the original sale's id on the
   * platform. Its lines have negative quantities (the items coming back).
   */
  returnOfExternalId?: string | null;
  lines: SaleLineIn[];
};

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const cut = (text: string | null | undefined, max: number) => (text ?? '').trim().slice(0, max);

/** "name:flat white|large": the key for an item the platform gives no id for. */
export const nameKey = (name: string, variation = '') =>
  `name:${`${name}|${variation}`.toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim()}`.slice(0, 300);

/** "Flat White ×2, Muffin" */
export function summaryOf(lines: SaleLineIn[]) {
  const text = lines
    .filter((l) => l.quantity > 0)
    .map((l) => `${l.name}${l.variation ? ` (${l.variation})` : ''}${l.quantity !== 1 ? ` ×${Number(l.quantity.toFixed(2))}` : ''}`)
    .join(', ');
  return cut(text || 'Sale', 300);
}

/**
 * Saves one sale (new or updated) and puts it into the business type's tables.
 * The items are saved the first time only, so stock is never taken off twice.
 */
export async function saveSale(db: Db, businessId: string, sale: SaleIn): Promise<string> {
  const row = {
    business_id: businessId,
    source: sale.source,
    external_id: cut(sale.externalId, 200),
    channel: sale.channel,
    payment_method: sale.paymentMethod,
    payment_detail: cut(sale.paymentDetail, 100),
    total: round2(sale.total),
    gst: round2(sale.gst),
    tip: round2(sale.tip),
    fees: round2(sale.fees),
    refunded: Math.max(round2(sale.refunded), 0),
    summary: summaryOf(sale.lines),
    staff_name: cut(sale.staffName, 100),
    location_name: cut(sale.locationName, 100),
    sold_at: sale.soldAt,
    description: cut(sale.description, 500),
    customer_email: cut(sale.customerEmail, 200),
    updated_at: new Date().toISOString(),
    // Only sent by platforms that use them (needs 20261229000000_lightspeed.sql).
    ...(sale.status ? { status: sale.status } : {}),
  };
  if (sale.returnOfExternalId) {
    const { data: original } = await db
      .from('pos_sales')
      .select('id')
      .eq('business_id', businessId)
      .eq('source', sale.source)
      .eq('external_id', cut(sale.returnOfExternalId, 200))
      .maybeSingle();
    // The original may arrive later (the database links it then), or never (sold before
    // the first 90 days): the return still counts on its own.
    Object.assign(row, { return_of: original?.id ?? null, return_of_external: cut(sale.returnOfExternalId, 200) });
  }
  const { data, error } = await db.from('pos_sales').upsert(row, { onConflict: 'business_id,source,external_id' }).select('id').single();
  if (error || !data) throw new Error(`saving the sale: ${error?.message}`);
  const saleId = data.id as string;

  const { count } = await db.from('pos_sale_lines').select('id', { count: 'exact', head: true }).eq('sale_id', saleId);
  if (!count && sale.lines.length) {
    const { error: linesError } = await db.from('pos_sale_lines').insert(
      sale.lines.slice(0, 200).map((l, i) => ({
        sale_id: saleId,
        business_id: businessId,
        item_key: cut(l.itemKey, 300) || nameKey(l.name, l.variation),
        name: cut(l.name, 200) || 'Item',
        variation: cut(l.variation, 200),
        sku: cut(l.sku, 100),
        quantity: round2(l.quantity),
        total: round2(l.total),
        gst: round2(l.gst),
        one_off: !!l.oneOff,
        // Only sent by platforms that give it (needs 20261229000000_lightspeed.sql).
        ...(l.discount !== undefined ? { discount: round2(l.discount) } : {}),
        sort: i,
      })),
    );
    if (linesError) throw new Error(`saving the items: ${linesError.message}`);
  }
  const { error: applyError } = await db.rpc('pos_apply_sale', { p_sale: saleId });
  if (applyError) throw new Error(`filing the sale: ${applyError.message}`);
  // Retail Customers: only sales that came with an email or phone (never anonymous ones).
  const c = sale.customer;
  if (c && (c.email.trim() || c.phone.trim())) {
    const { error: customerError } = await db.rpc('pos_link_customer', {
      p_sale: saleId,
      p_name: c.name,
      p_email: c.email,
      p_phone: c.phone,
      p_address: c.address,
      p_consent: c.consent,
    });
    // Not there until the clients database file has been run: the sale is still saved.
    if (customerError) console.warn('saving the customer:', customerError.message);
  }
  return saleId;
}

/** Notes how a connection's syncing went (shown as "last synced ..."). */
export async function noteSync(db: Db, businessId: string, source: SaleSource, changes: Record<string, unknown>) {
  await db.from('pos_sync_state').upsert({ business_id: businessId, source, ...changes }, { onConflict: 'business_id,source' });
}

/** Has this webhook event been handled already? Then mark it handled after. */
export async function seenEvent(db: Db, source: SaleSource, eventId: string) {
  const { data } = await db.from('pos_webhook_events').select('event_id').eq('source', source).eq('event_id', eventId).maybeSingle();
  return !!data;
}
export async function markEvent(db: Db, source: SaleSource, eventId: string) {
  await db.from('pos_webhook_events').upsert({ source, event_id: eventId }, { onConflict: 'source,event_id', ignoreDuplicates: true });
}
