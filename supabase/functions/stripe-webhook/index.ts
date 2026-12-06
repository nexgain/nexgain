// Supabase Edge Function: Stripe tells NexGain what happened to payments on
// businesses' own Stripe accounts (a Stripe webhook for "Connected accounts").
//
//   checkout.session.completed / async_payment_succeeded
//       -> the deposit is paid: payment_status 'paid', payment_ref = the PaymentIntent,
//          and the customer gets their confirmation (once)
//   checkout.session.expired   -> unpaid: the booking is cancelled, the time is free
//   checkout.session.async_payment_failed -> the same
//   charge.refunded            -> how much of the deposit has been refunded (also refunds
//                                 made in the business's own Stripe Dashboard)
//   account.updated            -> whether the business's Stripe account can take payments
//
// Every message is checked against STRIPE_WEBHOOK_SECRET (the signature Stripe
// adds), and each event is only handled once (public.stripe_events), so Stripe
// sending the same event twice does nothing the second time.
//
// Setup: deploy as "stripe-webhook" with "Verify JWT" OFF (Stripe isn't signed in
// to NexGain; the signature check replaces it). Secret: STRIPE_WEBHOOK_SECRET.
import { depositStripe, settlePaidSession } from '../_shared/booking-deposits.ts';
import { adminDb } from '../_shared/connections.ts';
import { verifyStripeSignature, type CheckoutSession } from '../_shared/stripe.ts';

type StripeEvent = {
  id: string;
  type: string;
  /** The business's connected account the event happened on. */
  account?: string;
  data: { object: Record<string, unknown> };
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!secret) {
    console.error('stripe-webhook: STRIPE_WEBHOOK_SECRET is not set');
    return json(500, { error: 'not_set_up' });
  }
  const raw = await req.text();
  if (!(await verifyStripeSignature(raw, req.headers.get('Stripe-Signature'), secret))) {
    return json(400, { error: 'bad_signature' });
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(raw);
  } catch {
    return json(400, { error: 'bad_json' });
  }

  const db = adminDb();
  // Already handled (Stripe sent it again): nothing to do.
  const { data: seen } = await db.from('stripe_events').select('id').eq('id', event.id).maybeSingle();
  if (seen) return json(200, { received: true, duplicate: true });

  try {
    const obj = event.data?.object ?? {};
    const account = event.account ?? '';
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = obj as unknown as CheckoutSession;
        if (account && session.metadata?.booking_id) {
          const result = await settlePaidSession(db, session, account);
          console.log('stripe-webhook paid:', session.metadata.booking_id, result);
        }
        break;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed': {
        const session = obj as unknown as CheckoutSession;
        const bookingId = session.metadata?.booking_id;
        if (bookingId) await db.rpc('booking_deposit_expired', { p_booking: bookingId, p_session: session.id });
        break;
      }
      case 'charge.refunded': {
        const pi = typeof obj.payment_intent === 'string' ? obj.payment_intent : null;
        if (pi && account) {
          const { data: bk } = await db.from('bookings').select('id, business_id').eq('payment_ref', pi).maybeSingle();
          // The account the deposit was taken on (a chair renter's own, or the business's).
          const paidTo = bk ? await depositStripe(db, bk, true) : null;
          if (bk && paidTo?.account === account) {
            await db.rpc('booking_set_refunded', { p_booking: bk.id, p_total: Number(obj.amount_refunded ?? 0) / 100 });
          }
        }
        break;
      }
      case 'account.updated': {
        const id = typeof obj.id === 'string' ? obj.id : account;
        if (id) {
          await db
            .from('businesses')
            .update({ stripe_charges_enabled: obj.charges_enabled === true, stripe_details_submitted: obj.details_submitted === true })
            .eq('stripe_account_id', id);
          // NexGain Bookings chair renters' own accounts.
          await db
            .from('worker_pay_arrangements')
            .update({ stripe_charges_enabled: obj.charges_enabled === true, stripe_details_submitted: obj.details_submitted === true })
            .eq('stripe_account_id', id);
        }
        break;
      }
      default:
        break;
    }
    await db.from('stripe_events').insert({ id: event.id, type: event.type });
    return json(200, { received: true });
  } catch (e) {
    // Stripe tries again later (and the steps above are safe to repeat).
    console.error('stripe-webhook:', event.type, e instanceof Error ? e.message : e);
    return json(500, { error: 'failed' });
  }
});
