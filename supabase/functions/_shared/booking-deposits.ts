// Booking deposits with Stripe (direct charges on each business's own Stripe
// account). Used by booking-page (customer pays / cancels), stripe-webhook
// (Stripe confirms) and stripe-refund (owner refunds).
//
// Every amount comes from the database (worked out by booking_create), never
// from the browser. Card details never touch NexGain: customers pay on Stripe's
// own Checkout page, with whatever the business switched on in its Stripe
// account: card (credit / debit, with Apple Pay and Google Pay) and, in
// Australia, PayTo and BECS Direct Debit. Bank payments are confirmed later (PayTo
// usually within a minute, direct debit up to 2 working days): until then the
// booking is "processing" and its time stays held (booking_deposit_processing).
import { bookingPageUrl, EMAIL } from './booking-mail.ts';
import { notifyCustomer, type View } from './booking-notify.ts';
import type { adminDb } from './connections.ts';
import { PLATFORM_FEE_CENTS, refundPayment, stripe, STRIPE_CURRENCY, toCents, type CheckoutSession } from './stripe.ts';

type Db = ReturnType<typeof adminDb>;

/** How long the customer has to pay on Stripe's page (Stripe's minimum is 30 minutes). */
const CHECKOUT_MINUTES = 31;
/** The time stays held a little longer than the payment page, in case Stripe's answer is slow. */
const HOLD_EXTRA_MINUTES = 5;

type DepositRow = {
  id: string;
  business_id: string;
  manage_token: string;
  status: string;
  service_name: string;
  starts_at: string;
  customer_email: string | null;
  deposit_amount: number | string;
  deposit_refunded: number | string;
  payment_status: string;
  payment_ref: string | null;
  checkout_session_id: string | null;
};

const ROW = 'id, business_id, manage_token, status, service_name, starts_at, customer_email, deposit_amount, deposit_refunded, payment_status, payment_ref, checkout_session_id';

export async function depositRow(db: Db, by: { id?: string; token?: string }) {
  const q = db.from('bookings').select(ROW);
  const { data } = await (by.id ? q.eq('id', by.id) : q.eq('manage_token', by.token ?? '')).maybeSingle();
  return (data as DepositRow | null) ?? null;
}

/** The business's Stripe account, if it can take payments. */
export async function businessStripe(db: Db, businessId: string) {
  const { data } = await db.from('businesses').select('name, stripe_account_id, stripe_charges_enabled').eq('id', businessId).maybeSingle();
  if (!data?.stripe_account_id || !data.stripe_charges_enabled) return null;
  return { account: data.stripe_account_id as string, name: (data.name as string) ?? '' };
}

/**
 * The Stripe account a booking's deposit goes to: a chair renter's own account
 * (NexGain Bookings pay arrangements), otherwise the business's. null = it
 * can't take payments. (anyStatus: for refunds of a deposit already taken.)
 */
export async function depositStripe(db: Db, row: { id: string; business_id: string }, anyStatus = false) {
  const biz = await db.from('businesses').select('name, stripe_account_id, stripe_charges_enabled').eq('id', row.business_id).maybeSingle();
  const name = (biz.data?.name as string) ?? '';
  const { data: bk } = await db.from('bookings').select('staff_id').eq('id', row.id).maybeSingle();
  if (bk?.staff_id) {
    const { data: st } = await db.from('booking_staff').select('employee_id').eq('id', bk.staff_id).maybeSingle();
    if (st?.employee_id) {
      const { data: emp } = await db.from('employees').select('employment_type').eq('id', st.employee_id).maybeSingle();
      if (emp?.employment_type === 'Chair renter') {
        // Missing until the pay arrangements update is run: then no account (no deposit).
        const { data: arr } = await db.from('worker_pay_arrangements').select('stripe_account_id, stripe_charges_enabled').eq('employee_id', st.employee_id).maybeSingle();
        if (!arr?.stripe_account_id || (!anyStatus && !arr.stripe_charges_enabled)) return null;
        return { account: arr.stripe_account_id as string, name };
      }
    }
  }
  if (!biz.data?.stripe_account_id || (!anyStatus && !biz.data.stripe_charges_enabled)) return null;
  return { account: biz.data.stripe_account_id as string, name };
}

async function rpc<T>(db: Db, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

const awaiting = (row: DepositRow) => row.status === 'confirmed' && row.payment_status === 'pending' && Number(row.deposit_amount) > 0;

export type CheckoutResult = { url: string } | { paid: true } | { processing: true } | { error: 'not_awaiting' | 'payments_off' };

/** Stripe's page was completed with a bank payment that hasn't cleared: hold the time, don't ask again. */
export async function markProcessing(db: Db, bookingId: string, sessionId: string) {
  return await rpc<boolean>(db, 'booking_deposit_processing', { p_booking: bookingId, p_session: sessionId });
}

/** Completed on Stripe's page but not paid yet = a bank payment waiting for the bank. */
const bankPending = (s: Pick<CheckoutSession, 'status' | 'payment_status'>) => s.status === 'complete' && s.payment_status === 'unpaid';

/**
 * Makes Stripe's payment page for a booking that's awaiting its deposit (a new
 * one each time, e.g. after "Try again"; the old one is closed so it can't be
 * paid as well). The time stays held while the customer pays.
 */
export async function startDepositCheckout(db: Db, token: string): Promise<CheckoutResult> {
  const row = await depositRow(db, { token });
  if (!row || !awaiting(row)) return { error: 'not_awaiting' };
  const biz = await depositStripe(db, row);
  if (!biz) return { error: 'payments_off' };

  // The last payment page: if it was paid after all, use that; otherwise close it.
  if (row.checkout_session_id) {
    try {
      const old = await stripe<CheckoutSession>('GET', `checkout/sessions/${row.checkout_session_id}`, {}, { account: biz.account });
      if (old.payment_status === 'paid') {
        await settlePaidSession(db, old, biz.account);
        return { paid: true };
      }
      // Paid by bank and waiting for the bank: never offer a second payment page.
      if (bankPending(old)) {
        await markProcessing(db, row.id, old.id);
        return { processing: true };
      }
      if (old.status === 'open') await stripe('POST', `checkout/sessions/${old.id}/expire`, {}, { account: biz.account });
    } catch (e) {
      console.warn('deposit checkout: old page', e instanceof Error ? e.message : e);
    }
  }

  const cents = toCents(Number(row.deposit_amount));
  const fee = PLATFORM_FEE_CENTS(cents);
  const expiresAt = Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60;
  const page = bookingPageUrl();
  const session = await stripe<CheckoutSession>(
    'POST',
    'checkout/sessions',
    {
      mode: 'payment',
      line_items: [
        {
          quantity: 1,
          price_data: { currency: STRIPE_CURRENCY, unit_amount: cents, product_data: { name: `Deposit: ${row.service_name}` } },
        },
      ],
      customer_email: row.customer_email && EMAIL.test(row.customer_email) ? row.customer_email : undefined,
      client_reference_id: row.id,
      metadata: { booking_id: row.id },
      payment_intent_data: {
        description: `Deposit: ${row.service_name}, ${biz.name}`.slice(0, 200),
        metadata: { booking_id: row.id },
        // NexGain's own fee: left out while it's 0 (Stripe only accepts a positive fee).
        application_fee_amount: fee > 0 ? fee : undefined,
      },
      expires_at: expiresAt,
      success_url: `${page}?m=${encodeURIComponent(row.manage_token)}&paid=1`,
      cancel_url: `${page}?m=${encodeURIComponent(row.manage_token)}&unpaid=1`,
    },
    { account: biz.account },
  );
  const holdUntil = new Date((expiresAt + HOLD_EXTRA_MINUTES * 60) * 1000).toISOString();
  const saved = await rpc<boolean>(db, 'booking_set_checkout', { p_booking: row.id, p_session: session.id, p_hold_until: holdUntil });
  if (!saved || !session.url) {
    // The booking stopped waiting meanwhile (e.g. it ran out of time): close the page again.
    await stripe('POST', `checkout/sessions/${session.id}/expire`, {}, { account: biz.account }).catch(() => {});
    return { error: 'not_awaiting' };
  }
  return { url: session.url };
}

/**
 * A payment page that Stripe says is paid: confirm the booking and send the
 * customer their confirmation (once). A payment for a booking that was
 * cancelled meanwhile, or a second payment, is refunded straight away.
 */
export async function settlePaidSession(db: Db, session: CheckoutSession, account: string) {
  const bookingId = session.metadata?.booking_id;
  if (!bookingId) return 'unpaid';
  // A bank payment (PayTo / direct debit): the bank confirms later. Keep the time held.
  if (bankPending(session)) {
    await markProcessing(db, bookingId, session.id);
    return 'processing';
  }
  if (session.payment_status !== 'paid' || !session.payment_intent) return 'unpaid';
  const pi = typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent as { id: string }).id;
  const result = await rpc<string>(db, 'booking_deposit_paid', { p_booking: bookingId, p_payment_intent: pi, p_account: account });
  if (result === 'paid') {
    const row = await depositRow(db, { id: bookingId });
    if (row) {
      const view = await rpc<View | null>(db, 'booking_by_token', { p_token: row.manage_token });
      if (view) await notifyCustomer(db, row.manage_token, 'booked', view);
    }
  } else if (result === 'duplicate' || result === 'cancelled') {
    // Nothing to keep this payment for: give it all back.
    await refundPayment({ account, paymentIntent: pi, amount: (session.amount_total ?? 0) / 100, key: `refund-unused-${pi}`, reason: result });
  }
  return result;
}

/** After returning from Stripe's page: ask Stripe straight away (in case its message hasn't arrived yet). */
export async function checkDepositPaid(db: Db, token: string) {
  const row = await depositRow(db, { token });
  if (!row || !row.checkout_session_id || !awaiting(row)) return;
  const biz = await depositStripe(db, row);
  if (!biz) return;
  const session = await stripe<CheckoutSession>('GET', `checkout/sessions/${row.checkout_session_id}`, {}, { account: biz.account });
  if (session.payment_status === 'paid' || bankPending(session)) await settlePaidSession(db, session, biz.account);
}

/** The customer gave up paying: close Stripe's page and free the time. */
export async function releaseUnpaid(db: Db, token: string) {
  const row = await depositRow(db, { token });
  if (!row || !awaiting(row)) return false;
  const biz = await depositStripe(db, row);
  if (biz && row.checkout_session_id) {
    const s = await stripe<CheckoutSession>('GET', `checkout/sessions/${row.checkout_session_id}`, {}, { account: biz.account }).catch(() => null);
    if (s?.payment_status === 'paid' || (s && bankPending(s))) {
      // Already paid, or paid by bank and waiting for the bank: keep the booking.
      await settlePaidSession(db, s, biz.account);
      return false;
    }
    if (s?.status === 'open') await stripe('POST', `checkout/sessions/${s.id}/expire`, {}, { account: biz.account }).catch(() => {});
  }
  if (!row.checkout_session_id) return false;
  return await rpc<boolean>(db, 'booking_deposit_expired', { p_booking: row.id, p_session: row.checkout_session_id });
}

export type RefundResult = { ok: true; refunded: number } | { ok: false; message: string };

/**
 * Gives back some or all of a paid deposit on the business's Stripe account.
 * The amount can't be more than what's left of the deposit.
 */
export async function refundDeposit(db: Db, bookingId: string, amount: number, why: string): Promise<RefundResult> {
  const row = await depositRow(db, { id: bookingId });
  if (!row || row.payment_status !== 'paid' || !row.payment_ref) return { ok: false, message: 'There’s no paid deposit to refund on this booking.' };
  const left = Math.round((Number(row.deposit_amount) - Number(row.deposit_refunded)) * 100) / 100;
  const value = Math.round(amount * 100) / 100;
  if (!(value > 0)) return { ok: false, message: 'Enter an amount to refund above 0.' };
  if (value > left) return { ok: false, message: `You can refund up to ${left.toFixed(2)}.` };
  const paidTo = await depositStripe(db, row, true);
  const biz = paidTo ? { stripe_account_id: paidTo.account } : null;
  if (!biz?.stripe_account_id) return { ok: false, message: 'Stripe isn’t connected, so this can’t be refunded here.' };
  const total = Math.round((Number(row.deposit_refunded) + value) * 100) / 100;
  await refundPayment({
    account: biz.stripe_account_id,
    paymentIntent: row.payment_ref,
    amount: value,
    // Same booking + same running total = the same refund (safe if tapped twice).
    key: `refund-${row.id}-${toCents(total)}`,
    reason: why,
  });
  await rpc(db, 'booking_set_refunded', { p_booking: row.id, p_total: total });
  return { ok: true, refunded: total };
}

/** A link back to the booking (for messages). */
export const manageLink = (token: string) => `${bookingPageUrl()}?m=${encodeURIComponent(token)}`;
