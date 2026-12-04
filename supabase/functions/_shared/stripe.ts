// =============================================================================
//  STRIPE — every call NexGain makes to Stripe goes through this file.
// =============================================================================
//
//  Stripe Connect with direct charges: each business connects its OWN Stripe
//  account (full Stripe Dashboard). Deposits are charged on the business's
//  account (the "Stripe-Account" header), so the business is the merchant and
//  pays its own Stripe fees. NexGain never sees or stores card details: the
//  customer types their card on Stripe's own Checkout page.
//
//  Secrets (Supabase > Edge Functions > Secrets; never in the app or a web page):
//    STRIPE_SECRET_KEY      sk_test_... (test mode) or sk_live_... (live)
//    STRIPE_WEBHOOK_SECRET  whsec_... (from the Stripe webhook, "Connected accounts")
//
//  Australia only for now: accounts are created in AU and deposits are in AUD.

/** NexGain's own fee per deposit, in cents. 0 for now (Stripe needs it left out when 0). */
export const PLATFORM_FEE_CENTS = (_depositCents: number) => 0;

export const STRIPE_COUNTRY = 'AU';
export const STRIPE_CURRENCY = 'aud';

export class StripeError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export const stripeReady = () => !!Deno.env.get('STRIPE_SECRET_KEY');

/** Turns { a: { b: 1 } } into a[b]=1, the way Stripe's API expects. */
function form(params: Record<string, unknown>, prefix = '', out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) value.forEach((v, i) => (typeof v === 'object' ? form(v as Record<string, unknown>, `${name}[${i}]`, out) : out.append(`${name}[${i}]`, String(v))));
    else if (typeof value === 'object') form(value as Record<string, unknown>, name, out);
    else out.append(name, String(value));
  }
  return out;
}

/**
 * One Stripe API call. `account` = the business's connected account (acct_...)
 * for anything done on its behalf (Checkout pages, refunds).
 */
export async function stripe<T = Record<string, unknown>>(
  // DELETE: e.g. cancelling a subscription (delete-account).
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  params: Record<string, unknown> = {},
  opts: { account?: string | null; idempotencyKey?: string } = {},
): Promise<T> {
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) throw new StripeError('Stripe isn’t set up yet (STRIPE_SECRET_KEY is missing).', 503, 'not_set_up');
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (opts.account) headers['Stripe-Account'] = opts.account;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  const body = form(params);
  let url = `https://api.stripe.com/v1/${path}`;
  if (method === 'GET' || method === 'DELETE') {
    if ([...body.keys()].length) url += `?${body}`;
  } else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  const res = await fetch(url, { method, headers, body: method === 'POST' ? body : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (json as { error?: { message?: string; code?: string } }).error;
    throw new StripeError(err?.message ?? `Stripe error ${res.status}`, res.status, err?.code);
  }
  return json as T;
}

export type StripeAccount = { id: string; charges_enabled: boolean; details_submitted: boolean; country?: string };

export type CheckoutSession = {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  payment_intent: string | null;
  amount_total: number | null;
  metadata: Record<string, string> | null;
};

/** Dollars -> cents, e.g. 12.5 -> 1250. */
export const toCents = (amount: number) => Math.round(amount * 100);

/**
 * Refunds some of a deposit on the business's account. Returns the refund id.
 * `key` makes it safe to try again (Stripe won't refund twice for the same key).
 */
export async function refundPayment(input: { account: string; paymentIntent: string; amount: number; key: string; reason?: string }) {
  const refund = await stripe<{ id: string; status: string }>(
    'POST',
    'refunds',
    {
      payment_intent: input.paymentIntent,
      amount: toCents(input.amount),
      metadata: input.reason ? { reason: input.reason } : undefined,
    },
    { account: input.account, idempotencyKey: input.key },
  );
  return refund.id;
}

// ---------- Webhook signatures ----------

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Checks the Stripe-Signature header: HMAC-SHA256 of "<t>.<raw body>" with the
 * webhook secret must match one of the v1 signatures, and t must be recent (5 min).
 */
export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, toleranceSeconds = 300) {
  if (!header) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2).map((x) => x?.trim());
    if (k === 't') timestamp = v ?? '';
    else if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || !signatures.length) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`)));
  if (!signatures.some((s) => sameText(s, expected))) return false;
  return Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds;
}
