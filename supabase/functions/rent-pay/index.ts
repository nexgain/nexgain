// Supabase Edge Function (NexGain Bookings only): a chair renter pays their
// rent to the shop in the app, with Stripe. The money goes to the SHOP's own
// Stripe account (direct charge, like booking deposits); the shop pays
// Stripe's fees. Card details never touch NexGain.
//
// POST { action: 'start', chargeId, redirect }  (signed in as the renter)
//   -> { url }  Stripe's payment page
// POST { action: 'check', chargeId }            (the renter or the owner)
//   -> { paid }  asks Stripe; marks the rent paid once Stripe says so
// GET  ?back=<app address>                      Stripe sends them back here, then into the app.
//
// Setup: deploy as "rent-pay" with "Verify JWT" OFF (Stripe's return link
// isn't signed in; the POST actions check the login themselves).
// Secret: STRIPE_SECRET_KEY (already set for deposits).
import { adminDb, CORS, env, isAppAddress, reply } from '../_shared/connections.ts';
import { stripe, STRIPE_CURRENCY, stripeReady, toCents, type CheckoutSession } from '../_shared/stripe.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const selfUrl = () => `${env('SUPABASE_URL')}/functions/v1/rent-pay`;

type Charge = {
  id: string; business_id: string; employee_id: string; amount: number | string; status: string;
  due_date: string; period_start: string; period_end: string; stripe_session_id: string | null;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  if (req.method === 'GET') {
    const back = new URL(req.url).searchParams.get('back');
    if (!isAppAddress(back)) return new Response('You can close this page and go back to NexGain.', { status: 200 });
    const to = new URL(back);
    to.searchParams.set('kind', 'rent');
    return new Response(null, { status: 302, headers: { Location: to.toString() } });
  }
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  if (!stripeReady()) return reply(503, { error: 'not_ready', message: 'Paying rent in the app isn’t set up yet. Pay your rent the usual way for now.' });

  try {
    const db = adminDb();
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
    const user = auth.user;
    if (!user) return reply(401, { error: 'not_signed_in', message: 'Please log in again.' });

    const body = await req.json().catch(() => ({}));
    if (typeof body.chargeId !== 'string' || !UUID.test(body.chargeId)) return reply(400, { error: 'bad_request', message: 'Choose the rent to pay.' });
    const { data: charge } = await db.from('rent_charges').select('id, business_id, employee_id, amount, status, due_date, period_start, period_end, stripe_session_id').eq('id', body.chargeId).maybeSingle<Charge>();
    if (!charge) return reply(404, { error: 'not_found', message: 'That rent wasn’t found.' });

    // Who's asking: the renter themselves, or (for 'check') the shop owner.
    const { data: renter } = await db.from('employees').select('id, user_id, full_name').eq('id', charge.employee_id).maybeSingle();
    const { data: biz } = await db.from('businesses').select('id, name, owner_id, stripe_account_id, stripe_charges_enabled').eq('id', charge.business_id).maybeSingle();
    const isRenter = renter?.user_id === user.id;
    const isOwner = biz?.owner_id === user.id;
    if (!isRenter && !(isOwner && body.action === 'check')) return reply(403, { error: 'not_allowed', message: 'This isn’t your rent.' });
    if (!biz?.stripe_account_id || !biz.stripe_charges_enabled) {
      return reply(409, { error: 'shop_not_connected', message: 'The shop hasn’t connected Stripe yet, so rent can’t be paid in the app. Pay it the usual way.' });
    }
    const account = biz.stripe_account_id as string;

    if (body.action === 'check') {
      if (charge.status === 'paid') return reply(200, { paid: true });
      if (!charge.stripe_session_id) return reply(200, { paid: false });
      const session = await stripe<CheckoutSession>('GET', `checkout/sessions/${charge.stripe_session_id}`, {}, { account });
      if (session.payment_status === 'paid') {
        await db.rpc('rent_paid_by_stripe_as_service', { p_charge: charge.id, p_session: session.id });
        return reply(200, { paid: true });
      }
      return reply(200, { paid: false });
    }

    if (body.action === 'start') {
      if (charge.status !== 'unpaid') return reply(409, { error: 'already_paid', message: 'This rent is already paid.' });
      if (!isAppAddress(body.redirect)) return reply(400, { error: 'bad_request', message: 'Please try again from the app.' });
      const back = `${selfUrl()}?back=${encodeURIComponent(body.redirect)}`;
      const name = `Chair rent ${charge.period_start === charge.period_end ? charge.period_start : `${charge.period_start} to ${charge.period_end}`}`;
      const session = await stripe<CheckoutSession>(
        'POST',
        'checkout/sessions',
        {
          mode: 'payment',
          line_items: [{ quantity: 1, price_data: { currency: STRIPE_CURRENCY, unit_amount: toCents(Number(charge.amount)), product_data: { name } } }],
          client_reference_id: charge.id,
          metadata: { rent_charge_id: charge.id },
          payment_intent_data: { description: `${name}, ${renter?.full_name ?? ''}`.slice(0, 200), metadata: { rent_charge_id: charge.id } },
          success_url: back,
          cancel_url: back,
        },
        { account },
      );
      await db.from('rent_charges').update({ stripe_session_id: session.id }).eq('id', charge.id);
      return reply(200, { url: session.url });
    }
    return reply(400, { error: 'unknown_action', message: 'Unknown request.' });
  } catch (e) {
    console.error('rent-pay:', e instanceof Error ? e.message : 'error');
    return reply(500, { error: 'failed', message: 'Something went wrong. Please try again.' });
  }
});
