// Supabase Edge Function (NexGain Bookings only): a CHAIR RENTER connects
// their OWN Stripe account, so deposits for their bookings go straight to them
// (not the shop). The same as stripe-connect (the owner's), but for the
// signed-in renter; saved on worker_pay_arrangements.
//
// POST { action: 'start', redirect }  -> { url }  Stripe's own sign-up pages
// POST { action: 'status' }           -> { connected, chargesEnabled, detailsSubmitted }
// GET  ?back=<app address>            Stripe sends them back here, then into the app.
//
// Setup: deploy as "renter-stripe-connect" with "Verify JWT" OFF (Stripe's
// return link isn't signed in; the POST actions check the login themselves).
// Secret: STRIPE_SECRET_KEY (already set).
import { adminDb, CORS, env, isAppAddress, reply } from '../_shared/connections.ts';
import { stripe, STRIPE_COUNTRY, StripeError, type StripeAccount } from '../_shared/stripe.ts';

const selfUrl = () => `${env('SUPABASE_URL')}/functions/v1/renter-stripe-connect`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const back = q.get('back');
    if (!isAppAddress(back)) return new Response('You can close this page and go back to NexGain.', { status: 200 });
    const to = new URL(back);
    to.searchParams.set('kind', 'stripe');
    to.searchParams.set('status', q.get('refresh') ? 'refresh' : 'done');
    return new Response(null, { status: 302, headers: { Location: to.toString() } });
  }
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });

  try {
    const db = adminDb();
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const { data: auth } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
    if (!auth.user) return reply(401, { error: 'not_signed_in', message: 'Please log in again.' });

    // Only chair renters in a NexGain Bookings business.
    const { data: emp } = await db.from('employees').select('id, full_name, email, employment_type, business_id').eq('user_id', auth.user.id).maybeSingle();
    if (!emp || emp.employment_type !== 'Chair renter') return reply(403, { error: 'not_renter', message: 'Only chair renters connect their own Stripe account.' });
    const { data: biz } = await db.from('businesses').select('country, system_type').eq('id', emp.business_id).maybeSingle();
    if (biz?.system_type !== 'bookings') return reply(403, { error: 'not_renter', message: 'Only chair renters connect their own Stripe account.' });
    const { data: arr, error: arrError } = await db.from('worker_pay_arrangements').select('stripe_account_id').eq('employee_id', emp.id).maybeSingle();
    if (arrError) return reply(503, { error: 'not_ready', message: 'This isn’t switched on yet (the database update hasn’t been run).' });

    const body = await req.json().catch(() => ({}));
    if (body.action === 'status') {
      if (!arr?.stripe_account_id) return reply(200, { connected: false, chargesEnabled: false, detailsSubmitted: false });
      const account = await stripe<StripeAccount>('GET', `accounts/${arr.stripe_account_id}`);
      const status = { stripe_charges_enabled: account.charges_enabled === true, stripe_details_submitted: account.details_submitted === true };
      await db.from('worker_pay_arrangements').update(status).eq('employee_id', emp.id);
      return reply(200, { connected: true, chargesEnabled: status.stripe_charges_enabled, detailsSubmitted: status.stripe_details_submitted });
    }

    if (body.action !== 'start') return reply(400, { error: 'action', message: 'Unknown action.' });
    if (!isAppAddress(body.redirect)) return reply(400, { error: 'redirect', message: 'Invalid return address.' });
    if (biz.country && biz.country.toUpperCase() !== STRIPE_COUNTRY) {
      return reply(400, { error: 'country', message: 'Stripe deposits are only available in Australia for now.' });
    }

    let accountId = arr?.stripe_account_id ?? null;
    if (!accountId) {
      const account = await stripe<StripeAccount>(
        'POST',
        'accounts',
        {
          country: STRIPE_COUNTRY,
          email: emp.email && /@/.test(emp.email) ? emp.email : undefined,
          // Their own full Stripe account: they're the merchant and pay their own Stripe fees.
          controller: {
            stripe_dashboard: { type: 'full' },
            fees: { payer: 'account' },
            losses: { payments: 'stripe' },
            requirement_collection: 'stripe',
          },
          business_profile: emp.full_name ? { name: emp.full_name } : undefined,
          metadata: { nexgain_business_id: emp.business_id, nexgain_employee_id: emp.id },
        },
        { idempotencyKey: `nexgain-renter-account-${emp.id}` },
      );
      accountId = account.id;
      const { error } = await db.from('worker_pay_arrangements').upsert({ employee_id: emp.id, business_id: emp.business_id, stripe_account_id: accountId }, { onConflict: 'employee_id' });
      if (error) throw new Error(`saving the Stripe account: ${error.message}`);
    }

    const back = encodeURIComponent(body.redirect);
    const link = await stripe<{ url: string }>('POST', 'account_links', {
      account: accountId,
      type: 'account_onboarding',
      return_url: `${selfUrl()}?back=${back}`,
      refresh_url: `${selfUrl()}?back=${back}&refresh=1`,
    });
    return reply(200, { url: link.url });
  } catch (e) {
    console.error('renter-stripe-connect:', e instanceof Error ? e.message : String(e));
    if (e instanceof StripeError && e.code === 'not_set_up') {
      return reply(503, { error: 'not_set_up', message: 'Stripe isn’t set up on the server yet. Please try again later.' });
    }
    return reply(500, { error: 'server', message: 'Couldn’t reach Stripe. Please try again.' });
  }
});
