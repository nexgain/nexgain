// Square (till, Square Online website and QR / order-at-table): read-only.
// Turns Square orders and their payments into sales (see import.ts).
//
// Needs the owner's Square connection with these permissions (connections.ts):
//   MERCHANT_PROFILE_READ (business + locations), PAYMENTS_READ (payments,
//   fees and refunds), ORDERS_READ (orders and their items), ITEMS_READ (item
//   SKUs / barcodes), EMPLOYEES_READ (who served).
// NexGain can never take, move or refund money through this connection.
import { ACCOUNT_COLUMNS, ReconnectNeeded, SQUARE_BASE, workingAccessToken, type AccountRow, type adminDb } from '../connections.ts';
import { nameKey, saveSale, type Channel, type PaymentMethod, type SaleIn, type SaleLineIn } from './import.ts';

type Db = ReturnType<typeof adminDb>;
type Money = { amount?: number; currency?: string } | null | undefined;

export type SquarePayment = {
  id: string;
  status?: string;
  created_at: string;
  order_id?: string;
  location_id?: string;
  amount_money?: Money;
  tip_money?: Money;
  total_money?: Money;
  refunded_money?: Money;
  processing_fee?: { amount_money?: Money }[];
  source_type?: string;
  team_member_id?: string;
  card_details?: { card?: { card_brand?: string; last_4?: string } };
  application_details?: { square_product?: string };
  note?: string;
  /** The email the customer gave for their receipt (till) or at checkout (online). */
  buyer_email_address?: string;
};

type SquareLine = {
  uid?: string;
  name?: string;
  variation_name?: string;
  quantity?: string;
  catalog_object_id?: string;
  total_money?: Money;
  total_tax_money?: Money;
};

export type SquareOrder = {
  id: string;
  location_id?: string;
  state?: string;
  created_at?: string;
  closed_at?: string;
  source?: { name?: string };
  ticket_name?: string;
  line_items?: SquareLine[];
  fulfillments?: {
    type?: string;
    pickup_details?: { recipient?: SquareRecipient };
    shipment_details?: { recipient?: SquareRecipient };
    delivery_details?: { recipient?: SquareRecipient };
  }[];
  tenders?: { payment_id?: string; type?: string }[];
  total_money?: Money;
  total_tax_money?: Money;
  total_tip_money?: Money;
};

type SquareRecipient = {
  display_name?: string;
  email_address?: string;
  phone_number?: string;
  address?: { address_line_1?: string; address_line_2?: string; locality?: string; administrative_district_level_1?: string; postal_code?: string };
};

const dollars = (m: Money) => (m?.amount ?? 0) / 100;

/**
 * The customer, only when the sale came with their details: an online order's
 * pickup / delivery / shipping contact, or an email given for a till receipt.
 * Square doesn't say whether they agreed to offers, so consent is never assumed.
 */
export function customerOf(order: SquareOrder | null, payments: SquarePayment[]) {
  const r = (order?.fulfillments ?? [])
    .map((f) => f.shipment_details?.recipient ?? f.delivery_details?.recipient ?? f.pickup_details?.recipient)
    .find((x) => !!x);
  const email = r?.email_address || payments.find((p) => p.buyer_email_address)?.buyer_email_address || '';
  const phone = r?.phone_number || '';
  if (!email.trim() && !phone.trim()) return null;
  const a = r?.address;
  const address = a
    ? [a.address_line_1, a.address_line_2, a.locality, [a.administrative_district_level_1, a.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : '';
  return { name: r?.display_name ?? '', email, phone, address, consent: false };
}

/** Square's API with a working token. 401/403 = connect again (e.g. new permissions needed). */
export class SquareClient {
  private locations: Map<string, string> | null = null;
  private staff = new Map<string, string>();
  constructor(private token: string) {}

  static async forBusiness(db: Db, businessId: string) {
    const { data } = await db.from('connected_accounts').select(`${ACCOUNT_COLUMNS}, external_id`).eq('business_id', businessId).eq('provider', 'square').maybeSingle();
    if (!data) return null;
    return new SquareClient(await workingAccessToken(db, data as unknown as AccountRow));
  }

  async call<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
    const res = await fetch(`${SQUARE_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (res.status === 401 || res.status === 403) throw new ReconnectNeeded(await res.text());
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Square ${res.status}: ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
    return body as T;
  }

  async payment(id: string) {
    return (await this.call<{ payment?: SquarePayment }>(`/v2/payments/${encodeURIComponent(id)}`)).payment ?? null;
  }

  /** Payments from `begin` (oldest first), one page at a time. */
  async paymentsPage(begin: string, cursor: string | null) {
    const q = new URLSearchParams({ begin_time: begin, sort_order: 'ASC', limit: '100' });
    if (cursor) q.set('cursor', cursor);
    const body = await this.call<{ payments?: SquarePayment[]; cursor?: string }>(`/v2/payments?${q}`);
    return { payments: body.payments ?? [], cursor: body.cursor ?? null };
  }

  async orders(ids: string[]) {
    if (!ids.length) return [];
    const out: SquareOrder[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const body = await this.call<{ orders?: SquareOrder[] }>('/v2/orders/batch-retrieve', { method: 'POST', body: { order_ids: ids.slice(i, i + 100) } });
      out.push(...(body.orders ?? []));
    }
    return out;
  }

  /** SKU (or barcode) for each item variation id. */
  async skus(variationIds: string[]) {
    const skus = new Map<string, string>();
    const ids = [...new Set(variationIds)].filter(Boolean);
    for (let i = 0; i < ids.length; i += 1000) {
      try {
        const body = await this.call<{ objects?: { id: string; item_variation_data?: { sku?: string; upc?: string } }[] }>('/v2/catalog/batch-retrieve', {
          method: 'POST',
          body: { object_ids: ids.slice(i, i + 1000), include_related_objects: false },
        });
        for (const o of body.objects ?? []) {
          const sku = o.item_variation_data?.sku || o.item_variation_data?.upc || '';
          if (sku) skus.set(o.id, sku);
        }
      } catch (e) {
        if (e instanceof ReconnectNeeded) throw e;
        console.warn('square skus:', e instanceof Error ? e.message : e);
      }
    }
    return skus;
  }

  async locationName(id: string | undefined) {
    if (!id) return '';
    if (!this.locations) {
      this.locations = new Map();
      try {
        const body = await this.call<{ locations?: { id: string; name?: string }[] }>('/v2/locations');
        for (const l of body.locations ?? []) this.locations.set(l.id, l.name ?? '');
      } catch (e) {
        if (e instanceof ReconnectNeeded) throw e;
      }
    }
    return this.locations.get(id) ?? '';
  }

  /** The first name of who took the payment (blank when unknown). */
  async staffName(id: string | undefined) {
    if (!id) return '';
    if (!this.staff.has(id)) {
      let name = '';
      try {
        const body = await this.call<{ team_member?: { given_name?: string; family_name?: string } }>(`/v2/team-members/${encodeURIComponent(id)}`);
        name = [body.team_member?.given_name, body.team_member?.family_name].filter(Boolean).join(' ');
      } catch (e) {
        if (e instanceof ReconnectNeeded) throw e;
      }
      this.staff.set(id, name);
    }
    return this.staff.get(id) ?? '';
  }
}

// ---------- Square -> a NexGain sale ----------

const ONLINE_PRODUCTS = new Set(['ONLINE_STORE', 'ECOMMERCE_API', 'EXTERNAL_API', 'INVOICES']);

/** In person, online, QR / table, or pickup / delivery. */
export function channelOf(order: SquareOrder | null, payments: SquarePayment[]): Channel {
  const text = `${order?.source?.name ?? ''} ${order?.ticket_name ?? ''}`.toLowerCase();
  const types = (order?.fulfillments ?? []).map((f) => (f.type ?? '').toUpperCase());
  if (types.includes('DINE_IN') || /\b(qr|table)\b/.test(text)) return 'qr_table';
  if (types.some((t) => t === 'PICKUP' || t === 'DELIVERY' || t === 'SHIPMENT')) return 'pickup_delivery';
  if (payments.some((p) => ONLINE_PRODUCTS.has((p.application_details?.square_product ?? '').toUpperCase())) || /online/.test(text)) return 'online';
  return 'in_person';
}

export function methodOf(payments: SquarePayment[]): PaymentMethod {
  const kinds = new Set(
    payments.map((p) => {
      const t = (p.source_type ?? '').toUpperCase();
      return t === 'CASH' ? 'cash' : t === 'CARD' || t === 'WALLET' ? 'card' : 'other';
    }),
  );
  if (kinds.size === 0) return 'other';
  if (kinds.size > 1) return 'mixed';
  return [...kinds][0] as PaymentMethod;
}

const BRANDS: Record<string, string> = { VISA: 'Visa', MASTERCARD: 'Mastercard', AMERICAN_EXPRESS: 'Amex', EFTPOS: 'EFTPOS', DISCOVER: 'Discover', JCB: 'JCB' };

/** "Visa ••4242", "Cash" ... */
export function detailOf(payments: SquarePayment[]) {
  const card = payments.find((p) => p.card_details?.card);
  if (card?.card_details?.card) {
    const c = card.card_details.card;
    const brand = BRANDS[(c.card_brand ?? '').toUpperCase()] ?? (c.card_brand ? c.card_brand.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase()) : 'Card');
    return c.last_4 ? `${brand} ••${c.last_4}` : brand;
  }
  if (payments.some((p) => (p.source_type ?? '').toUpperCase() === 'CASH')) return 'Cash';
  return '';
}

/** One Square sale: an order with its completed payments (or a payment with no order). */
export async function toSale(sq: SquareClient, order: SquareOrder | null, allPayments: SquarePayment[], skus: Map<string, string>): Promise<SaleIn | null> {
  const payments = allPayments.filter((p) => (p.status ?? '').toUpperCase() === 'COMPLETED');
  if (!payments.length && (order?.state ?? '').toUpperCase() !== 'COMPLETED') return null;
  const first = payments[0];
  const lines: SaleLineIn[] = (order?.line_items ?? []).map((l) => ({
    itemKey: l.catalog_object_id ? `sq:${l.catalog_object_id}` : nameKey(l.name ?? '', l.variation_name ?? ''),
    name: l.name ?? 'Item',
    // Square calls the only option "Regular": leave it out.
    variation: /^regular$/i.test(l.variation_name ?? '') ? '' : (l.variation_name ?? ''),
    sku: (l.catalog_object_id && skus.get(l.catalog_object_id)) || '',
    quantity: Number(l.quantity ?? '1') || 1,
    total: dollars(l.total_money),
    gst: dollars(l.total_tax_money),
  }));
  const paid = payments.reduce((sum, p) => sum + dollars(p.amount_money), 0);
  const tip = payments.reduce((sum, p) => sum + dollars(p.tip_money), 0) || dollars(order?.total_tip_money);
  return {
    source: 'square',
    externalId: order?.id ?? first.id,
    channel: channelOf(order, payments),
    paymentMethod: methodOf(payments),
    paymentDetail: detailOf(payments),
    total: payments.length ? paid : dollars(order?.total_money) - dollars(order?.total_tip_money),
    gst: dollars(order?.total_tax_money),
    tip,
    fees: payments.reduce((sum, p) => sum + (p.processing_fee ?? []).reduce((s, f) => s + dollars(f.amount_money), 0), 0),
    refunded: payments.reduce((sum, p) => sum + dollars(p.refunded_money), 0),
    staffName: await sq.staffName(first?.team_member_id),
    locationName: await sq.locationName(order?.location_id ?? first?.location_id),
    soldAt: order?.closed_at ?? first?.created_at ?? order?.created_at ?? new Date().toISOString(),
    customerEmail: customerOf(order, payments)?.email ?? '',
    customer: customerOf(order, payments),
    lines,
  };
}

/**
 * Saves a batch of Square payments as sales: their orders (with items) are
 * fetched, any other payments on those orders too, and each sale is saved once.
 */
export async function importPayments(db: Db, businessId: string, sq: SquareClient, payments: SquarePayment[]) {
  const byOrder = new Map<string, SquarePayment[]>();
  const loose: SquarePayment[] = [];
  for (const p of payments) {
    if (p.order_id) byOrder.set(p.order_id, [...(byOrder.get(p.order_id) ?? []), p]);
    else loose.push(p);
  }
  const orders = await sq.orders([...byOrder.keys()]);
  const skus = await sq.skus(orders.flatMap((o) => (o.line_items ?? []).map((l) => l.catalog_object_id ?? '')));
  let saved = 0;
  for (const order of orders) {
    const have = byOrder.get(order.id) ?? [];
    // Split payments: fetch the order's other payments too.
    for (const t of order.tenders ?? []) {
      if (t.payment_id && !have.some((p) => p.id === t.payment_id)) {
        const extra = await sq.payment(t.payment_id).catch(() => null);
        if (extra) have.push(extra);
      }
    }
    const sale = await toSale(sq, order, have, skus);
    if (sale) {
      await saveSale(db, businessId, sale);
      saved++;
    }
  }
  for (const p of loose) {
    const sale = await toSale(sq, null, [p], skus);
    if (sale) {
      await saveSale(db, businessId, sale);
      saved++;
    }
  }
  return saved;
}

/** One order (from a webhook): fetch it with its payments and save it. */
export async function importOrder(db: Db, businessId: string, sq: SquareClient, orderId: string) {
  const [order] = await sq.orders([orderId]);
  if (!order) return 0;
  const payments: SquarePayment[] = [];
  for (const t of order.tenders ?? []) {
    if (!t.payment_id) continue;
    const p = await sq.payment(t.payment_id).catch(() => null);
    if (p) payments.push(p);
  }
  const skus = await sq.skus((order.line_items ?? []).map((l) => l.catalog_object_id ?? ''));
  const sale = await toSale(sq, order, payments, skus);
  if (!sale) return 0;
  await saveSale(db, businessId, sale);
  return 1;
}
