// =============================================================================
//  Bank EFTPOS machines through Linkly Cloud (formerly PC-EFTPOS): CommBank,
//  NAB, Westpac, ANZ, Bendigo, Suncorp, BOQ and others.
//  Docs: https://linkly.com.au/apidoc/REST/ (Cloud REST API).
//
//  Pairing: the owner's Linkly Cloud username + password + the pairing code the
//  PIN pad shows -> a "secret" (kept encrypted; it doesn't expire). Each call:
//  secret -> a token (24 h) -> POST /v1/sessions/{session}/transaction?async=true
//  with a Notification address (card-reader-notify). If no answer comes, GET the
//  same session to ask the machine what happened (never sent twice).
//
//  Secrets: LINKLY_POS_VENDOR_ID (the UUID Linkly gives NexGain at accreditation),
//  LINKLY_ENV ("sandbox" (default) or "live").
//  NOT CONFIRMED in Linkly's page: the sandbox "decline" cent values; whether a
//  vendor ID is needed before sandbox use (we wait for one).
// =============================================================================
import { cleanText, last4Of, ReaderError, scrub, type Check, type LiveState, type StartInput } from './types.ts';

const live = () => Deno.env.get('LINKLY_ENV') === 'live';
const AUTH = () => (live() ? 'https://auth.cloud.pceftpos.com' : 'https://auth.sandbox.cloud.pceftpos.com');
const REST = () => (live() ? 'https://rest.pos.cloud.pceftpos.com' : 'https://rest.pos.sandbox.cloud.pceftpos.com');
const POS_NAME = 'NexGain';
const POS_VERSION = '1.0';

export const linklyState = (): LiveState => (!Deno.env.get('LINKLY_POS_VENDOR_ID') ? 'waiting' : live() ? 'live' : 'test');

export type LinklySecret = { secret: string; posId: string };

async function call(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers ?? {}) } });
  const text = await res.text();
  let body: Record<string, unknown> | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

/** Pairs the PIN pad: username, password and the code it shows. */
export async function linklyPair(fields: { username: string; password: string; pairCode: string }): Promise<LinklySecret> {
  if (!fields.username || !fields.password || !fields.pairCode) throw new ReaderError('Enter your Linkly Cloud username, password and the pairing code on the machine.', 'bad_details');
  const r = await call(`${AUTH()}/v1/pairing/cloudpos`, { method: 'POST', body: JSON.stringify({ username: fields.username, password: fields.password, pairCode: fields.pairCode }) });
  if (r.status === 401) throw new ReaderError('Linkly said the username, password or pairing code is wrong. Check them and get a new code on the machine.', 'bad_details');
  if (r.status !== 200 || typeof r.body?.secret !== 'string') throw new ReaderError(`Linkly didn't pair the machine (${r.status}). Try again in a minute.`);
  return { secret: r.body.secret, posId: crypto.randomUUID() };
}

async function token(s: LinklySecret) {
  const vendor = Deno.env.get('LINKLY_POS_VENDOR_ID');
  if (!vendor) throw new ReaderError('Waiting on Linkly approval (NexGain’s Linkly vendor ID isn’t set up yet).', 'waiting_approval');
  const r = await call(`${AUTH()}/v1/tokens/cloudpos`, {
    method: 'POST',
    body: JSON.stringify({ secret: s.secret, posName: POS_NAME, posVersion: POS_VERSION, posId: s.posId, posVendorId: vendor }),
  });
  if (r.status === 401) throw new ReaderError('Linkly no longer accepts this pairing (the Linkly password may have changed). Connect the machine again.', 'bad_details');
  if (r.status !== 200 || typeof r.body?.token !== 'string') throw new ReaderError(`Linkly login failed (${r.status}).`);
  return r.body.token;
}

/** Linkly session ids: a UUID v4 written as 32 hex characters. */
export const linklySession = (reference: string) => reference.replace(/-/g, '').toLowerCase().slice(0, 32);

/** Test connection: asks the PIN pad for its status. */
export async function linklyTest(s: LinklySecret) {
  const t = await token(s);
  const r = await call(`${REST()}/v1/sessions/${crypto.randomUUID().replace(/-/g, '')}/status?async=false`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}` },
    body: JSON.stringify({ Request: { Merchant: '00', StatusType: '0' } }),
  });
  const res = (r.body?.Response ?? {}) as Record<string, unknown>;
  if (r.status !== 200) throw new ReaderError(`The machine didn't answer (${r.status}).`);
  if (res.Success !== true) throw new ReaderError(`The machine answered: ${cleanText(res.ResponseText) || 'not ready'}.`);
  return `Connected ✓ ${cleanText(res.PinPadSerialNumber) ? `(PIN pad ${cleanText(res.PinPadSerialNumber)})` : ''}`.trim();
}

export async function linklyStart(s: LinklySecret, input: StartInput) {
  const t = await token(s);
  const session = linklySession(input.reference);
  const request: Record<string, unknown> = {
    Merchant: '00',
    TxnType: input.kind === 'refund' ? 'R' : 'P',
    AmtPurchase: input.cents,
    TxnRef: `NX${input.orderNumber}`.slice(0, 16),
    CurrencyCode: 'AUD',
    CutReceipt: '0',
    ReceiptAutoPrint: '0',
    Application: '00',
  };
  const rfn = (input.original?.raw?.PurchaseAnalysisData as Record<string, unknown> | undefined)?.RFN;
  if (input.kind === 'refund' && rfn) request.PurchaseAnalysisData = { RFN: rfn };
  const r = await call(`${REST()}/v1/sessions/${session}/transaction?async=true`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}` },
    body: JSON.stringify({ Request: request, Notification: { Uri: input.notifyUrl, AuthorizationHeader: input.notifyAuth } }),
  });
  if (r.status === 202 || r.status === 200) return { providerRef: session };
  if (r.status === 400) throw new ReaderError('Linkly refused the payment request.');
  // 408 / 5xx: it may or may not have reached the machine; the status check will find out.
  return { providerRef: session, uncertain: true };
}

/** Reads a Linkly transaction response (from the postback or the status check). */
export function linklyOutcome(res: Record<string, unknown>): Check {
  const code = cleanText(res.ResponseCode, 4).toUpperCase();
  const pad = (res.PurchaseAnalysisData ?? {}) as Record<string, unknown>;
  const status = res.Success === true && code === '00' ? 'approved' : code === 'TM' || code === 'TI' ? 'cancelled' : 'declined';
  return {
    status,
    cardType: cleanText(res.CardType, 40),
    last4: last4Of(res.Pan),
    approvalCode: cleanText(res.AuthCode, 40),
    terminalId: cleanText(res.Catid, 64),
    surcharge: Number(pad.SUR) > 0 ? Number(pad.SUR) / 100 : 0,
    tip: Number(res.AmtTip) > 0 ? Number(res.AmtTip) / 100 : 0,
    message: cleanText(res.ResponseText) || (status === 'approved' ? 'Approved' : 'Not approved'),
    raw: scrub(res),
  };
}

export async function linklyCheck(s: LinklySecret, session: string): Promise<Check> {
  const t = await token(s);
  const r = await call(`${REST()}/v1/sessions/${session}/transaction?async=false`, { method: 'GET', headers: { Authorization: `Bearer ${t}` } });
  if (r.status === 200 && r.body?.Response) return linklyOutcome(r.body.Response as Record<string, unknown>);
  if (r.status === 404) return { status: 'not_found', message: 'The machine never got this payment.' };
  return { status: 'pending', message: 'Waiting for the machine…' };
}

export async function linklyCancel(s: LinklySecret, session: string) {
  const t = await token(s);
  await call(`${REST()}/v1/sessions/${session}/sendkey?async=true`, { method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: JSON.stringify({ Request: { Key: '0' } }) });
}

