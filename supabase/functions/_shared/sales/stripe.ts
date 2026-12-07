// Stripe sales: every payment on a business's own Stripe account (website,
// QR ordering page, payment links, Stripe invoices, Stripe Terminal) becomes a
// sale in NexGain (see import.ts), the same way Square sales do.
//
// NexGain reads the account with its platform key and the "Stripe-Account"
// header (the business connected it with "Connect with Stripe", or made it
// through NexGain). Read only in practice: nothing here creates, changes or
// refunds anything.
//
// Payments NexGain itself makes on the account are skipped (they're already
// counted): booking deposits (metadata booking_id / the booking's payment_ref),
// and anything tagged metadata nexgain = "1".
import type { adminDb } from '../connections.ts';
import { stripe } from '../stripe.ts';
import { nameKey, saveSale, type Channel, type PaymentMethod, type SaleIn, type SaleLineIn } from './import.ts';

type Db = ReturnType<typeof adminDb>;

export type StripeCharge = {
  id: string;
  object?: string;
  amount: number;
  amount_refunded?: number;
  created: number;
  currency?: string;
  description?: string | null;
  paid?: boolean;
  status?: string;
  invoice?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  receipt_email?: string | null;
  billing_details?: { email?: string | null; name?: string | null; phone?: string | null } | null;
  shipping?: { name?: string | null; phone?: string | null; address?: StripeAddress | null } | null;
  calculated_statement_descriptor?: string | null;
  balance_transaction?: string | { fee?: number } | null;
  payment_intent?: string | { id: string; metadata?: Record<string, string> | null; description?: string | null } | null;
  payment_method_details?: {
    type?: string;
    card?: { brand?: string; last4?: string; wallet?: { type?: string } | null } | null;
    card_present?: { brand?: string; last4?: string } | null;
    interac_present?: { brand?: string; last4?: string } | null;
  } | null;
};

type StripeAddress = { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null };

const addressText = (a: StripeAddress | null | undefined) =>
  a ? [a.line1, a.line2, a.city, [a.state, a.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';

type StripeLine = {
  description?: string | null;
  quantity?: number | null;
  amount?: number;
  amount_total?: number;
  amount_tax?: number;
  tax_amounts?: { amount?: number }[];
  price?: { id?: string; product?: string | { id: string; name?: string } | null; nickname?: string | null } | null;
};

const dollars = (cents: number | null | undefined) => (cents ?? 0) / 100;
const idOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : (x?.id ?? null));

/** The charges on the account, newest first, one page at a time (with fees and the payment's notes). */
export async function chargesPage(account: string, createdFrom: number, startingAfter: string | null) {
  const body = await stripe<{ data: StripeCharge[]; has_more: boolean }>(
    'GET',
    'charges',
    {
      limit: 100,
      created: { gte: createdFrom },
      starting_after: startingAfter ?? undefined,
      expand: ['data.balance_transaction', 'data.payment_intent'],
    },
    { account },
  );
  const data = body.data ?? [];
  return { charges: data, next: body.has_more && data.length ? data[data.length - 1].id : null };
}

/** One charge with its fees and notes (webhook events don't include them). */
export const fetchCharge = (account: string, id: string) =>
  stripe<StripeCharge>('GET', `charges/${encodeURIComponent(id)}`, { expand: ['balance_transaction', 'payment_intent'] }, { account });

/** Was this made by NexGain itself (a booking deposit...)? Then it's already counted. */
export async function madeByNexGain(db: Db, charge: StripeCharge) {
  const pi = typeof charge.payment_intent === 'object' ? charge.payment_intent : null;
  const notes = { ...(pi?.metadata ?? {}), ...(charge.metadata ?? {}) };
  if (notes.nexgain === '1' || notes.booking_id) return true;
  const piId = idOf(charge.payment_intent);
  if (!piId) return false;
  const { data } = await db.from('bookings').select('id').eq('payment_ref', piId).limit(1);
  return !!data?.length;
}

/**
 * What was bought: Stripe invoice lines, or Checkout / payment link items (empty
 * when Stripe doesn't know), and whether the customer ticked the checkout's own
 * "send me offers" box (Checkout's consent collection).
 */
async function linesOf(account: string, charge: StripeCharge): Promise<{ lines: SaleLineIn[]; consent: boolean }> {
  const toLine = (l: StripeLine): SaleLineIn => {
    const product = l.price?.product;
    const productId = typeof product === 'string' ? product : (product?.id ?? null);
    const name = (l.description || (typeof product === 'object' ? product?.name : '') || 'Item').trim();
    const quantity = l.quantity && l.quantity > 0 ? l.quantity : 1;
    const total = dollars(l.amount_total ?? l.amount);
    const gst = l.amount_tax !== undefined ? dollars(l.amount_tax) : dollars((l.tax_amounts ?? []).reduce((s, t) => s + (t.amount ?? 0), 0));
    return {
      itemKey: productId ? `stripe:${productId}` : nameKey(name),
      name,
      variation: l.price?.nickname ?? '',
      sku: '',
      quantity,
      total,
      gst,
    };
  };
  try {
    const invoiceId = idOf(charge.invoice);
    if (invoiceId) {
      const body = await stripe<{ data: StripeLine[] }>('GET', `invoices/${encodeURIComponent(invoiceId)}/lines`, { limit: 100 }, { account });
      return { lines: (body.data ?? []).map(toLine), consent: false };
    }
    const piId = idOf(charge.payment_intent);
    if (piId) {
      const body = await stripe<{ data: { line_items?: { data: StripeLine[] }; consent?: { promotions?: string | null } | null }[] }>(
        'GET',
        'checkout/sessions',
        { payment_intent: piId, expand: ['data.line_items'] },
        { account },
      );
      const session = body.data?.[0];
      return { lines: (session?.line_items?.data ?? []).map(toLine), consent: session?.consent?.promotions === 'opt_in' };
    }
  } catch (e) {
    console.warn('stripe sales: items for', charge.id, e instanceof Error ? e.message : e);
  }
  return { lines: [], consent: false };
}

/** Stripe card reader = in person; everything else (website, QR page, links, invoices) = online. */
export function channelOf(charge: StripeCharge): Channel {
  const type = charge.payment_method_details?.type ?? '';
  return type === 'card_present' || type === 'interac_present' ? 'in_person' : 'online';
}

export function methodOf(charge: StripeCharge): PaymentMethod {
  const type = charge.payment_method_details?.type ?? '';
  return type === 'card' || type === 'card_present' || type === 'interac_present' ? 'card' : 'other';
}

const BRANDS: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'Amex', eftpos_au: 'EFTPOS', discover: 'Discover', jcb: 'JCB', unionpay: 'UnionPay' };
const WALLETS: Record<string, string> = { apple_pay: 'Apple Pay', google_pay: 'Google Pay', samsung_pay: 'Samsung Pay', link: 'Link' };

/** "Visa ••4242", "Apple Pay (Visa ••4242)", "Afterpay"... (never a card number). */
export function detailOf(charge: StripeCharge) {
  const d = charge.payment_method_details;
  const card = d?.card ?? d?.card_present ?? d?.interac_present ?? null;
  if (card) {
    const brand = BRANDS[(card.brand ?? '').toLowerCase()] ?? (card.brand ? card.brand[0].toUpperCase() + card.brand.slice(1) : 'Card');
    const text = card.last4 ? `${brand} ••${card.last4}` : brand;
    const wallet = d?.card?.wallet?.type ? (WALLETS[d.card.wallet.type] ?? null) : null;
    return wallet ? `${wallet} (${text})` : text;
  }
  const type = (d?.type ?? '').replace(/_/g, ' ');
  return type ? type[0].toUpperCase() + type.slice(1) : '';
}

/** The customer, only when the payment came with an email or phone (Stripe asks for them at checkout). */
export function customerOf(charge: StripeCharge, consent: boolean) {
  const email = (charge.billing_details?.email || charge.receipt_email || '').trim();
  const phone = (charge.shipping?.phone || charge.billing_details?.phone || '').trim();
  if (!email && !phone) return null;
  return {
    name: (charge.shipping?.name || charge.billing_details?.name || '').trim(),
    email,
    phone,
    address: addressText(charge.shipping?.address),
    consent,
  };
}

/** One Stripe charge as a NexGain sale (null when it isn't a completed payment). */
export async function toSale(account: string, charge: StripeCharge): Promise<SaleIn | null> {
  if (charge.status !== 'succeeded' || charge.paid === false) return null;
  const pi = typeof charge.payment_intent === 'object' ? charge.payment_intent : null;
  const description = (charge.description || pi?.description || charge.calculated_statement_descriptor || '').trim();
  const found = await linesOf(account, charge);
  let lines = found.lines;
  // No items from Stripe: a one-off sale named from the payment's description.
  const oneOff = lines.length === 0;
  if (oneOff) {
    lines = [{ itemKey: 'stripe:one-off', name: description || 'Stripe payment', variation: '', sku: '', quantity: 1, total: dollars(charge.amount), gst: 0 }];
  }
  const fee = typeof charge.balance_transaction === 'object' && charge.balance_transaction ? dollars(charge.balance_transaction.fee) : 0;
  return {
    source: 'stripe',
    externalId: charge.id,
    channel: channelOf(charge),
    paymentMethod: methodOf(charge),
    paymentDetail: detailOf(charge),
    total: dollars(charge.amount),
    gst: lines.reduce((s, l) => s + l.gst, 0),
    tip: 0,
    fees: fee,
    refunded: dollars(charge.amount_refunded),
    staffName: '',
    locationName: '',
    soldAt: new Date(charge.created * 1000).toISOString(),
    description,
    customerEmail: (charge.billing_details?.email || charge.receipt_email || '').trim(),
    customer: customerOf(charge, found.consent),
    lines: lines.map((l) => ({ ...l, oneOff })),
  };
}

/** Saves charges as sales for one business. Returns how many were saved (NexGain's own are skipped). */
export async function importCharges(db: Db, businessId: string, account: string, charges: StripeCharge[]) {
  let saved = 0;
  for (const charge of charges) {
    if (await madeByNexGain(db, charge)) continue;
    const sale = await toSale(account, charge);
    if (!sale) continue;
    await saveSale(db, businessId, sale);
    saved++;
  }
  return saved;
}
