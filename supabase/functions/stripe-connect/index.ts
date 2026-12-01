// Supabase Edge Function: an owner connects their OWN Stripe account so their
// booking page can take deposits (Stripe Connect, direct charges, Australia).
//
// POST { action: 'start', businessId, redirect: <app address> }   (signed in as the owner)
//   -> { url: <Stripe's onboarding page> }
//   Makes the business a Stripe account the first time (country AU, full Stripe
//   Dashboard: the business is the merchant and pays its own Stripe fees), then
//   a one-time link to Stripe's own sign-up pages. The app opens it in the
//   in-app browser.
// POST { action: 'status', businessId }
//   -> { connected, chargesEnabled, detailsSubmitted }  (asks Stripe, saves it)
// GET  ?back=<app address>[&refresh=1]
//   Where Stripe sends the owner afterwards: straight back to the app.
//
// Setup: deploy as "stripe-connect" with "Verify JWT" OFF (Stripe's return link
// isn't signed in; the POST actions check the owner's login themselves).
// Secret: STRIPE_SECRET_KEY.
import { adminDb, CORS, env, isAppAddress, reply } from '../_shared/connections.ts';
import { stripe, STRIPE_COUNTRY, StripeError, type StripeAccount } from '../_shared/stripe.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** This function's own address (Stripe sends the owner back here). */
const selfUrl = () => `${env('SUPABASE_URL')}/functions/v1/stripe-connect`;

type Db = ReturnType<typeof adminDb>;
type Business = {
  id: string;
  name: string | null;
  country: string | null;
  owner_email: string | null;
  business_email: string | null;
  stripe_account_id: string | null;
};

/** The business, if the signed-in person owns it. */
async function ownedBusiness(req: Request, db: Db, businessId: unknown): Promise<Business | null> {
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!jwt || typeof businessId !== 'string' || !UUID.test(businessId)) return null;
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth.user) return null;
  const { data } = await db
    .from('businesses')
    .select('id, name, country, owner_email, business_email, stripe_account_id')
    .eq('id', businessId)
    .eq('owner_id', auth.user.id)
    .maybeSingle();
  return (data as Business | null) ?? null;
}

async function saveStatus(db: Db, account: StripeAccount) {
  await db
    .from('businesses')
    .update({ stripe_charges_enabled: account.charges_enabled === true, stripe_details_submitted: account.details_submitted === true })
    .eq('stripe_account_id', account.id);
  return { connected: true, chargesEnabled: account.charges_enabled === true, detailsSubmitted: account.details_submitted === true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  // Back from Stripe's pages: send the owner back into the app.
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
    const body = await req.json().catch(() => ({}));
    const db = adminDb();
    const biz = await ownedBusiness(req, db, body.businessId);
    if (!biz) return reply(403, { error: 'owner_only', message: 'Only the business owner can connect Stripe.' });

    if (body.action === 'status') {
      if (!biz.stripe_account_id) return reply(200, { connected: false, chargesEnabled: false, detailsSubmitted: false });
      const account = await stripe<StripeAccount>('GET', `accounts/${biz.stripe_account_id}`);
      return reply(200, await saveStatus(db, account));
    }

    if (body.action !== 'start') return reply(400, { error: 'action', message: 'Unknown action.' });
    if (!isAppAddress(body.redirect)) return reply(400, { error: 'redirect', message: 'Invalid return address.' });
    // Australia only for now (null = set up before countries existed: Australian).
    if (biz.country && biz.country.toUpperCase() !== STRIPE_COUNTRY) {
      return reply(400, { error: 'country', message: 'Stripe deposits are only available for Australian businesses for now.' });
    }

    let accountId = biz.stripe_account_id;
    if (!accountId) {
      const email = [biz.business_email, biz.owner_email].find((e) => !!e && /@/.test(e)) ?? undefined;
      const account = await stripe<StripeAccount>(
        'POST',
        'accounts',
        {
          country: STRIPE_COUNTRY,
          email,
          // Full Stripe Dashboard; the business pays its own Stripe fees; Stripe
          // handles disputes/losses and collects the business's details.
          controller: {
            stripe_dashboard: { type: 'full' },
            fees: { payer: 'account' },
            losses: { payments: 'stripe' },
            requirement_collection: 'stripe',
          },
          business_profile: biz.name ? { name: biz.name } : undefined,
          metadata: { nexgain_business_id: biz.id },
        },
        // Tapping twice never makes two accounts.
        { idempotencyKey: `nexgain-account-${biz.id}` },
      );
      accountId = account.id;
      const { error } = await db.from('businesses').update({ stripe_account_id: accountId }).eq('id', biz.id);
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
    const message = e instanceof Error ? e.message : String(e);
    console.error('stripe-connect:', message);
    if (e instanceof StripeError && e.code === 'not_set_up') {
      return reply(503, { error: 'not_set_up', message: 'Stripe isn’t set up on the server yet. Please try again later.' });
    }
    return reply(500, { error: 'server', message: 'Couldn’t reach Stripe. Please try again.' });
  }
});
