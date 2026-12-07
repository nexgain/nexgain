// =============================================================================
//  TYRO — every call NexGain makes to Tyro goes through this file.
// =============================================================================
//
//  Tyro Connect (docs.connect.tyro.com), Australia only, AUD only. Three APIs:
//    Pay Online    /pay/requests, /pay/refunds        booking deposits
//    Pay Terminal  /pay-terminal/merchants/...        checks the business's MID
//                                                     and lists its EFTPOS machines
//    Reporting     /reporting/merchants/{mid}/...     the machines' sales (amounts only)
//
//  Secrets (Supabase > Edge Functions > Secrets; never in the app or a web page):
//    TYRO_CLIENT_ID, TYRO_CLIENT_SECRET  from Tyro once NexGain is an approved partner
//    TYRO_WEBHOOK_SECRET                 the signing key Tyro gives with the webhook URL
//    TYRO_ENV                            "sandbox" (default) while testing, "live" for real
//    TYRO_AUDIENCE (optional)            only if Tyro says to use one audience for everything
//
//  NOT CONFIRMED IN TYRO'S DOCS (ask Tyro; marked "CONFIRM" below):
//    - which token audience the Reporting API needs (we use the App audience),
//    - the webhook signature's encoding (we accept hex or base64 HMAC-SHA256),
//    - whether the sandbox has its own API address (the docs only list one).

export const TYRO_API = 'https://api.tyro.com/connect';
const TYRO_TOKEN_URL = 'https://auth.connect.tyro.com/oauth/token';

/** Token audiences from Tyro's authentication page. */
const APP_AUDIENCE = 'https://app.connect.tyro';
const POS_AUDIENCE = 'https://pos.connect.tyro';
export type TyroApi = 'pay' | 'terminal' | 'reporting';
const AUDIENCE: Record<TyroApi, string> = {
  pay: APP_AUDIENCE,
  terminal: POS_AUDIENCE,
  // CONFIRM: not stated in Tyro's docs.
  reporting: APP_AUDIENCE,
};

export const tyroLive = () => Deno.env.get('TYRO_ENV') === 'live';
export const tyroReady = () => !!Deno.env.get('TYRO_CLIENT_ID') && !!Deno.env.get('TYRO_CLIENT_SECRET');

export class TyroError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

type Db = {
  from: (table: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/**
 * An access token for one audience. Tokens last 12 hours and Tyro refuses more
 * than about 12 new ones in 11 hours, so each is saved (tyro_tokens) and reused.
 */
async function token(db: Db, audience: string): Promise<string> {
  const { data } = await db.from('tyro_tokens').select('access_token, expires_at').eq('audience', audience).maybeSingle();
  // Reused until 10 minutes before it runs out.
  if (data && Date.parse(data.expires_at) - Date.now() > 10 * 60_000) return data.access_token as string;

  const id = Deno.env.get('TYRO_CLIENT_ID');
  const secret = Deno.env.get('TYRO_CLIENT_SECRET');
  if (!id || !secret) throw new TyroError('Tyro isn’t set up yet (TYRO_CLIENT_ID / TYRO_CLIENT_SECRET are missing).', 503, 'not_set_up');
  const res = await fetch(TYRO_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret, audience }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.access_token !== 'string') {
    throw new TyroError(`Tyro login failed (${res.status}): ${body.error_description ?? body.error ?? 'no token'}`, res.status === 429 ? 429 : 503, 'auth');
  }
  const expiresIn = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600;
  await db
    .from('tyro_tokens')
    .upsert({ audience, access_token: body.access_token, expires_at: new Date(Date.now() + expiresIn * 1000).toISOString() }, { onConflict: 'audience' });
  return body.access_token as string;
}

/** One Tyro API call (JSON). Throws TyroError with Tyro's status code. */
export async function tyro<T = Record<string, unknown>>(
  db: Db,
  api: TyroApi,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const audience = Deno.env.get('TYRO_AUDIENCE') || AUDIENCE[api];
  const bearer = await token(db, audience);
  const res = await fetch(`${TYRO_API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return {} as T;
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // Not JSON: keep the text for the error.
  }
  if (!res.ok) {
    if (res.status === 401) {
      // The saved token may have been cancelled: get a new one next time.
      await db.from('tyro_tokens').delete().eq('audience', audience);
    }
    const message = (json.error as string) ?? (json.message as string) ?? text.slice(0, 200);
    throw new TyroError(`Tyro ${method} ${path} failed (${res.status}): ${message}`, res.status, (json.errorCode as string) ?? undefined);
  }
  return json as T;
}

// ---------------------------------------------------------------------------
// Pay Online (pay requests)
// ---------------------------------------------------------------------------

export type PayRequestStatus =
  | 'AWAITING_PAYMENT_INPUT'
  | 'AWAITING_AUTHENTICATION'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'FAILED'
  | 'VOIDED'
  | 'PARTIALLY_REFUNDED'
  | 'REFUNDED';

export type PayRequest = {
  id: string;
  paySecret?: string;
  locationId?: string;
  status: PayRequestStatus;
  origin?: { orderId?: string; orderReference?: string; name?: string };
  /** Cents. */
  total?: { amount: number; currency: string };
};

/** Paid (refunds after a payment still mean it was paid). */
export const payRequestPaid = (s: PayRequestStatus) => s === 'SUCCESS' || s === 'PARTIALLY_REFUNDED' || s === 'REFUNDED';
/** Still being paid: the customer can still finish it. */
export const payRequestOpen = (s: PayRequestStatus) => s === 'AWAITING_PAYMENT_INPUT' || s === 'AWAITING_AUTHENTICATION' || s === 'PROCESSING';

export const toCents = (dollars: number) => Math.round(dollars * 100);

export async function createPayRequest(
  db: Db,
  input: { locationId: string; orderId: string; reference: string; cents: number },
): Promise<PayRequest & { paySecret: string }> {
  return await tyro(db, 'pay', 'POST', '/pay/requests', {
    locationId: input.locationId,
    provider: { name: 'TYRO', method: 'CARD' },
    origin: { orderId: input.orderId, orderReference: input.reference.slice(0, 50), name: 'NexGain' },
    total: { amount: input.cents, currency: 'AUD' },
  });
}

export const getPayRequest = (db: Db, id: string) => tyro<PayRequest>(db, 'pay', 'GET', `/pay/requests/${encodeURIComponent(id)}`);

/** Gives back some (or all) of a paid pay request, to the card it was paid with. */
export async function refundPayRequest(db: Db, payRequestId: string, cents: number) {
  return await tyro<{ id: string; status: 'SUCCESS' | 'FAILED' | 'PROCESSING' }>(db, 'pay', 'POST', '/pay/refunds', {
    payRequestId,
    total: { amount: cents, currency: 'AUD' },
  });
}

// ---------------------------------------------------------------------------
// Pay Terminal: the business's MID and its EFTPOS machines
// ---------------------------------------------------------------------------

export type TyroMerchant = { mid: string; posReference?: string; isAuthorised: boolean; displayName?: string };
export type TyroTerminal = { tid: string; terminalName?: string; serialNumber?: string };

export const getMerchant = (db: Db, mid: string) => tyro<TyroMerchant>(db, 'terminal', 'GET', `/pay-terminal/merchants/${encodeURIComponent(mid)}`);

export async function listTerminals(db: Db, mid: string): Promise<TyroTerminal[]> {
  const r = await tyro<{ results?: TyroTerminal[] }>(db, 'terminal', 'GET', `/pay-terminal/merchants/${encodeURIComponent(mid)}/terminals`);
  return r.results ?? [];
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

export type TyroEvent = { type: string; data?: { id?: string; uri?: string; resource?: string } };

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Checks the Tyro-Connect-Signature header: HMAC-SHA256 of the raw body with
 * the signing key Tyro gave us. CONFIRM with Tyro whether it's hex or base64
 * (the docs don't say), so either is accepted. No key = nothing is trusted.
 */
export async function verifyTyroSignature(rawBody: string, header: string | null, secret: string | undefined) {
  if (!secret || !header) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)));
  const given = header.trim().replace(/^sha256=/i, '');
  return sameText(given.toLowerCase(), hex(mac)) || sameText(given, base64(mac));
}
