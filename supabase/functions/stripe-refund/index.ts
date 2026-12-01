// Supabase Edge Function: the owner refunds some or all of a booking's paid
// deposit (e.g. after cancelling the booking). The refund is made on the
// business's own Stripe account and goes back to the customer's card.
//
// POST { bookingId, amount }   (signed in as the business owner)
//   -> { ok: true, refunded: <total refunded so far> } or { message }
//
// The amount is checked here against what's left of the deposit (never more).
//
// Setup: deploy as "stripe-refund" with "Verify JWT" ON (the default).
// Secret: STRIPE_SECRET_KEY.
import { refundDeposit } from '../_shared/booking-deposits.ts';
import { adminDb, CORS, reply } from '../_shared/connections.ts';
import { StripeError } from '../_shared/stripe.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  try {
    const body = await req.json().catch(() => ({}));
    const bookingId = typeof body.bookingId === 'string' && UUID.test(body.bookingId) ? body.bookingId : null;
    const amount = Number(body.amount);
    if (!bookingId || !Number.isFinite(amount)) return reply(400, { message: 'Please enter an amount to refund.' });

    const db = adminDb();
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
    if (!auth.user) return reply(401, { message: 'Please sign in again.' });
    // Only the owner of the booking's business.
    const { data: bk } = await db.from('bookings').select('id, business_id').eq('id', bookingId).maybeSingle();
    const { data: biz } = bk ? await db.from('businesses').select('owner_id').eq('id', bk.business_id).maybeSingle() : { data: null };
    if (!bk || biz?.owner_id !== auth.user.id) return reply(403, { message: 'Only the business owner can refund deposits.' });

    const result = await refundDeposit(db, bookingId, amount, 'owner_refund');
    return result.ok ? reply(200, result) : reply(400, { message: result.message });
  } catch (e) {
    console.error('stripe-refund:', e instanceof Error ? e.message : e);
    const message = e instanceof StripeError ? `Stripe said: ${e.message}` : 'Couldn’t reach Stripe. Please try again.';
    return reply(500, { message });
  }
});
