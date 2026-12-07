// Supabase Edge Function: an owner connects a Stripe account to NexGain
// (Stripe Connect, Australia). Two ways, both on NexGain's Connect platform:
//   * "I already use Stripe" (action 'oauth'): the owner logs into their own
//     existing Stripe account ("Connect with Stripe", OAuth) and allows access.
//     NexGain then reads its payments (sales tracking) and, for Bookings, can
//     take deposits on it.
//   * "I don't have Stripe yet" (action 'start'): NexGain makes a new Stripe
//     account for the business and opens Stripe's sign-up pages.
// One Stripe account can be connected to several businesses.
//
// POST { action: 'oauth', businessId, redirect: <app address> }  (signed in as the owner)
//   -> { url: <Stripe's "Connect with Stripe" page> }
// GET  ?code=ac_...&state=...  (Stripe sends the owner back here after Allow)
//   -> saves the account on the business, then back to the app.
// POST { action: 'disconnect', businessId }
//   -> NexGain stops using the account (an account connected with OAuth is also
//      disconnected on Stripe's side, unless another business still uses it).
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
// Secrets: STRIPE_SECRET_KEY, and STRIPE_CONNECT_CLIENT_ID (ca_..., from Stripe >
// Settings > Connect > Onboarding options > OAuth) for "I already use Stripe".
// That OAuth page must list this function's address as a redirect URI.
import { adminDb, CORS, env, isAppAddress, randomCode, reply } from '../_shared/connections.ts';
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
  stripe_connected_via: string | null;
};

/** The business, if the signed-in person owns it. */
async function ownedBusiness(req: Request, db: Db, businessId: unknown): Promise<Business | null> {
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!jwt || typeof businessId !== 'string' || !UUID.test(businessId)) return null;
  const { data: auth } = await db.auth.getUser(jwt);
  if (!auth.user) return null;
  const { data } = await db
    .from('businesses')
    .select('id, name, country, owner_email, business_email, stripe_account_id, stripe_connected_via')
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

/** Back from "Connect with Stripe": swap the code for the account id, save it, then back to the app. */
async function oauthReturn(q: URLSearchParams) {
  const db = adminDb();
  const state = q.get('state') ?? '';
  const { data: saved } = await db.from('oauth_states').select('business_id, app_redirect, expires_at, provider').eq('state', state).maybeSingle();
  if (saved) await db.from('oauth_states').delete().eq('state', state);
  const back = (status: string, message?: string) => {
    if (!saved || !isAppAddress(saved.app_redirect)) return new Response('You can close this page and go back to NexGain.', { status: 200 });
    const to = new URL(saved.app_redirect);
    to.searchParams.set('kind', 'stripe');
    to.searchParams.set('status', status);
    if (message) to.searchParams.set('message', message);
    return new Response(null, { status: 302, headers: { Location: to.toString() } });
  };
  if (!saved || saved.provider !== 'stripe' || new Date(saved.expires_at) < new Date()) {
    console.warn('stripe-connect: OAuth return with an unknown or expired state');
    return back('error', 'That took too long. Please tap Connect again.');
  }
  const stripeError = q.get('error');
  if (stripeError) {
    console.warn('stripe-connect: OAuth not allowed:', stripeError, q.get('error_description') ?? '');
    return back(stripeError === 'access_denied' ? 'cancelled' : 'error', stripeError === 'access_denied' ? undefined : 'Stripe didn’t connect. Please try again.');
  }
  try {
    const res = await fetch('https://connect.stripe.com/oauth/token', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code') ?? '' }),
    });
    const token = await res.json().catch(() => ({}));
    if (!res.ok || typeof token.stripe_user_id !== 'string') {
      console.error('stripe-connect: token exchange failed:', token.error ?? res.status, token.error_description ?? '');
      return back('error', 'Stripe didn’t connect. Please try again.');
    }
    const accountId: string = token.stripe_user_id;
    const account = await stripe<StripeAccount>('GET', `accounts/${accountId}`).catch(() => null);
    const { error } = await db
      .from('businesses')
      .update({
        stripe_account_id: accountId,
        stripe_connected_via: 'oauth',
        stripe_charges_enabled: account?.charges_enabled === true,
        stripe_details_submitted: account?.details_submitted === true,
      })
      .eq('id', saved.business_id);
    if (error) throw new Error(error.message);
    return back('done');
  } catch (e) {
    console.error('stripe-connect: OAuth return:', e instanceof Error ? e.message : e);
    return back('error', 'Stripe didn’t connect. Please try again.');
  }
}

/** NexGain stops using the business's Stripe account. Sales already brought in stay. */
async function disconnect(db: Db, biz: Business) {
  const account = biz.stripe_account_id;
  if (!account) return { connected: false };
  await db
    .from('businesses')
    .update({ stripe_account_id: null, stripe_connected_via: null, stripe_charges_enabled: false, stripe_details_submitted: false })
    .eq('id', biz.id);
  // Connected with OAuth and no other business still uses it: disconnect it on Stripe's side too.
  if (biz.stripe_connected_via === 'oauth') {
    const { count } = await db.from('businesses').select('id', { count: 'exact', head: true }).eq('stripe_account_id', account);
    const clientId = Deno.env.get('STRIPE_CONNECT_CLIENT_ID')?.trim();
    if (!count && clientId) {
      const res = await fetch('https://connect.stripe.com/oauth/deauthorize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, stripe_user_id: account }),
      });
      if (!res.ok) console.warn('stripe-connect: deauthorize failed:', res.status, await res.text());
    }
  }
  return { connected: false };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  // Back from Stripe's pages: send the owner back into the app.
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    // Back from "Connect with Stripe" (OAuth): ?code=... or ?error=..., with our state.
    if (q.get('state') && (q.get('code') || q.get('error'))) return await oauthReturn(q);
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
      if (!biz.stripe_account_id) return reply(200, { connected: false, chargesEnabled: false, detailsSubmitted: false, connectedVia: null });
      const account = await stripe<StripeAccount>('GET', `accounts/${biz.stripe_account_id}`);
      return reply(200, { ...(await saveStatus(db, account)), connectedVia: biz.stripe_connected_via });
    }

    if (body.action === 'disconnect') return reply(200, await disconnect(db, biz));

    if (body.action === 'oauth') {
      const clientId = Deno.env.get('STRIPE_CONNECT_CLIENT_ID')?.trim();
      if (!clientId) {
        console.error('stripe-connect: STRIPE_CONNECT_CLIENT_ID is not set');
        return reply(503, { error: 'not_set_up', message: 'Connecting an existing Stripe account isn’t set up yet. Please try again later.' });
      }
      if (!isAppAddress(body.redirect)) return reply(400, { error: 'redirect', message: 'Invalid return address.' });
      // A one-time code (10 minutes) so the return knows which business this is.
      const state = randomCode();
      await db.from('oauth_states').delete().lt('expires_at', new Date().toISOString());
      const { error } = await db.from('oauth_states').insert({
        state,
        business_id: biz.id,
        provider: 'stripe',
        code_verifier: 'none',
        app_redirect: body.redirect,
      });
      if (error) throw new Error(`saving the state: ${error.message}`);
      const url = new URL('https://connect.stripe.com/oauth/authorize');
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        // Stripe only offers ordinary apps full access; NexGain only reads payments.
        scope: 'read_write',
        redirect_uri: selfUrl(),
        state,
        ...(biz.owner_email ? { 'stripe_user[email]': biz.owner_email } : {}),
        ...(biz.name ? { 'stripe_user[business_name]': biz.name } : {}),
        'stripe_user[country]': STRIPE_COUNTRY,
      }).toString();
      return reply(200, { url: url.toString() });
    }

    if (body.action !== 'start') return reply(400, { error: 'action', message: 'Unknown action.' });
    if (biz.stripe_connected_via === 'oauth') {
      return reply(400, { error: 'already', message: 'Your own Stripe account is already connected. Manage it at dashboard.stripe.com.' });
    }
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
      const { error } = await db.from('businesses').update({ stripe_account_id: accountId, stripe_connected_via: 'created' }).eq('id', biz.id);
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
