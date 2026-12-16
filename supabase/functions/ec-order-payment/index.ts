// Supabase Edge Function: "Request payment" for a NexGain E-commerce manual
// order (phone, DM, market). Reuses NexGain's Stripe Connect: a Stripe
// Checkout page on the business's own Stripe account, the same way chair rent
// and booking deposits are paid.
//
// POST (signed in as the owner):
//   { action: 'link', orderId }   -> { url }  (a payment link to send the customer)
//   { action: 'check', orderId }  -> { paid }  (marks the order paid once Stripe says so)
// GET ?done=1                      -> a simple "thank you" page after paying.
//
// Setup: deploy as "ec-order-payment" with "Verify JWT" OFF (the thank-you page
// is opened by the customer; the POST actions check the owner's login themselves).
import { adminDb, CORS, env, ownerBusinessId, reply } from '../_shared/connections.ts';
import { stripe, STRIPE_CURRENCY, StripeError, toCents, type CheckoutSession } from '../_shared/stripe.ts';

const selfUrl = () => `${env('SUPABASE_URL')}/functions/v1/ec-order-payment`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') {
    return new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Thank you</title><body style="font-family:system-ui;padding:32px;max-width:520px;margin:auto"><h2>Thank you!</h2><p>Your payment has gone through. You can close this page.</p></body>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  const db = adminDb();
  try {
    const businessId = await ownerBusinessId(req, db);
    if (!businessId) return reply(403, { error: 'Only the business owner can do this.' });
    const body = await req.json().catch(() => ({}));
    const { data: order } = await db.from('ec_orders').select('*').eq('id', body.orderId).maybeSingle();
    if (!order || order.business_id !== businessId) return reply(404, { error: 'That order wasn’t found.' });
    const { data: biz } = await db.from('businesses').select('name, stripe_account_id, stripe_charges_enabled').eq('id', businessId).single();
    if (!biz?.stripe_account_id || !biz.stripe_charges_enabled) {
      return reply(409, { error: 'no_stripe', message: 'Connect Stripe first (More › Integrations) to take payments by link.' });
    }
    const account = biz.stripe_account_id as string;

    if (body.action === 'check') {
      if (!order.payment_session_id) return reply(200, { paid: order.payment_status === 'paid' });
      const s = await stripe<CheckoutSession>('GET', `checkout/sessions/${order.payment_session_id}`, {}, { account });
      if (s.payment_status === 'paid' && order.payment_status !== 'paid') {
        await db.from('ec_orders').update({ payment_status: 'paid', paid_at: new Date().toISOString() }).eq('id', order.id);
        await db.from('ec_order_events').insert({ order_id: order.id, business_id: businessId, kind: 'payment', message: 'Paid by card (payment link).' });
      }
      return reply(200, { paid: s.payment_status === 'paid' });
    }

    if (body.action === 'link') {
      if (order.payment_status === 'paid') return reply(409, { error: 'paid', message: 'This order is already paid.' });
      if (!(Number(order.total) > 0)) return reply(400, { error: 'total', message: 'This order has nothing to pay.' });
      const name = `${biz.name || 'Order'} ${order.order_number}`.trim();
      const session = await stripe<CheckoutSession>(
        'POST',
        'checkout/sessions',
        {
          mode: 'payment',
          line_items: [{ quantity: 1, price_data: { currency: STRIPE_CURRENCY, unit_amount: toCents(Number(order.total)), product_data: { name } } }],
          client_reference_id: order.id,
          metadata: { ec_order_id: order.id },
          payment_intent_data: { description: name.slice(0, 200), metadata: { ec_order_id: order.id } },
          ...(order.customer_email ? { customer_email: order.customer_email } : {}),
          success_url: `${selfUrl()}?done=1`,
          cancel_url: `${selfUrl()}?done=0`,
        },
        { account, idempotencyKey: `ec-order-${order.id}-${Number(order.total).toFixed(2)}` },
      );
      await db.from('ec_orders').update({ payment_session_id: session.id, payment_link_url: session.url ?? '' }).eq('id', order.id);
      await db.from('ec_order_events').insert({ order_id: order.id, business_id: businessId, kind: 'payment', message: 'Payment link made.' });
      return reply(200, { url: session.url });
    }
    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    const message = e instanceof StripeError ? e.message : 'Something went wrong. Please try again.';
    console.error('ec-order-payment', e instanceof Error ? e.message : e);
    return reply(500, { error: 'failed', message });
  }
});
