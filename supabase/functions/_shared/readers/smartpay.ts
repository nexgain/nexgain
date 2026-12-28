// =============================================================================
//  Shift4 (formerly Smartpay), Australia & NZ, through SmartConnect (cloud).
//
//  Pairing: the owner gets an 8-digit pairing code on the terminal
//  (Menu › Config › POS Integrations › Authorise POS) and types it in NexGain:
//    PUT  {base}/Pairing/{code}   (form: POSRegisterID, POSRegisterName,
//                                  POSBusinessName, POSVendorName)
//  Payment:
//    POST {base}/Transaction      (form: ..., TransactionMode=ASYNC,
//                                  TransactionType=Card.Purchase | Card.Refund,
//                                  AmountTotal in cents) -> transactionId + data.PollingUrl
//    GET  PollingUrl              transactionStatus PENDING, or data.TransactionResult
//                                 OK-ACCEPTED / OK-DECLINED / CANCELLED / ...
//
//  Smartpay's own reference (smartpaydev.com) wasn't reachable; these calls come
//  from an open-source SmartConnect integration. NOT CONFIRMED: the card type /
//  auth code field names in the result, the polling interval (we use 2 s),
//  cancelling from the POS (the customer / staff cancel on the terminal).
//  Secrets: SMARTPAY_VENDOR_NAME (NexGain's name as registered with Smartpay),
//  SMARTPAY_ENV ("dev" (default) or "live").
// =============================================================================
import { cleanText, last4Of, ReaderError, scrub, type Check, type LiveState, type StartInput } from './types.ts';

const live = () => Deno.env.get('SMARTPAY_ENV') === 'live';
const BASE = () => (live() ? 'https://api.smart-connect.cloud/POS' : 'https://api-dev.smart-connect.cloud/POS');

export const smartpayState = (): LiveState => (!Deno.env.get('SMARTPAY_VENDOR_NAME') ? 'waiting' : live() ? 'live' : 'test');

export type SmartpaySecret = { registerId: string };

const base = (registerId: string, businessName: string) => ({
  POSRegisterID: registerId,
  POSBusinessName: businessName.slice(0, 100) || 'NexGain business',
  POSVendorName: Deno.env.get('SMARTPAY_VENDOR_NAME') ?? 'NexGain',
});

async function json(res: Response) {
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return { error: text.slice(0, 200) };
  }
}

export async function smartpayPair(code: string, readerName: string, businessName: string): Promise<SmartpaySecret> {
  const clean = code.replace(/\s/g, '');
  if (!/^[A-Za-z0-9]{4,12}$/.test(clean)) throw new ReaderError('Enter the pairing code shown on the terminal (usually 8 digits).', 'bad_details');
  if (smartpayState() === 'waiting') throw new ReaderError('Waiting on Shift4 (Smartpay) approval: NexGain isn’t registered with SmartConnect yet.', 'waiting_approval');
  const registerId = crypto.randomUUID();
  const res = await fetch(`${BASE()}/Pairing/${encodeURIComponent(clean)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...base(registerId, businessName), POSRegisterName: readerName.slice(0, 60) }),
  });
  if (res.status === 200) return { registerId };
  const body = await json(res);
  throw new ReaderError(res.status === 400 ? `Smartpay said: ${cleanText(body.error) || 'that pairing code didn’t work'}. Get a new code on the terminal and try again.` : `Smartpay didn't pair the terminal (${res.status}).`, 'bad_details');
}

export async function smartpayStart(s: SmartpaySecret, input: StartInput) {
  if (smartpayState() === 'waiting') throw new ReaderError('Waiting on Shift4 (Smartpay) approval.', 'waiting_approval');
  const res = await fetch(`${BASE()}/Transaction`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...base(s.registerId, input.businessName),
      TransactionMode: 'ASYNC',
      TransactionType: input.kind === 'refund' ? 'Card.Refund' : 'Card.Purchase',
      AmountTotal: String(input.cents),
    }),
  });
  const body = await json(res);
  const data = (body.data ?? {}) as Record<string, unknown>;
  if (res.status !== 200 || typeof data.PollingUrl !== 'string') throw new ReaderError(`Smartpay refused the payment (${res.status}${body.error ? `: ${cleanText(body.error)}` : ''}).`);
  // The polling address is kept as the reference (it identifies the transaction).
  return { providerRef: String(data.PollingUrl), transactionId: cleanText(body.transactionId, 100) };
}

/** Reads a SmartConnect polling answer. */
export function smartpayOutcome(body: Record<string, unknown>): Check {
  if (String(body.transactionStatus ?? '').toUpperCase() === 'PENDING') return { status: 'pending', message: 'Waiting for the terminal…' };
  const data = (body.data ?? {}) as Record<string, unknown>;
  const result = String(data.TransactionResult ?? '').toUpperCase();
  const status = result === 'OK-ACCEPTED' ? 'approved' : result === 'CANCELLED' ? 'cancelled' : 'declined';
  const message =
    result === 'OK-ACCEPTED' ? 'Approved' : result === 'OK-DECLINED' ? 'Declined' : result === 'CANCELLED' ? 'Cancelled' : result === 'OK-UNAVAILABLE' ? 'Smartpay is unavailable right now' : cleanText(data.Result) || 'Not approved';
  return {
    status,
    cardType: cleanText(data.AcceptedCardType ?? data.CardType, 40),
    last4: last4Of(data.CardPan ?? data.MaskedPan ?? data.CardNumber),
    approvalCode: cleanText(data.AuthId ?? data.AuthCode, 40),
    terminalId: cleanText(data.TerminalId ?? data.TerminalID, 64),
    surcharge: Number(data.AmountSurcharge) > 0 ? Number(data.AmountSurcharge) / 100 : 0,
    tip: Number(data.AmountTip) > 0 ? Number(data.AmountTip) / 100 : 0,
    message,
    raw: scrub(body),
  };
}

export async function smartpayCheck(pollingUrl: string): Promise<Check> {
  if (!/^https:\/\/[a-z0-9.-]*smart-connect\.cloud\//i.test(pollingUrl)) return { status: 'not_found', message: 'This payment has no Smartpay address.' };
  const res = await fetch(pollingUrl);
  if (res.status === 404) return { status: 'not_found', message: 'Smartpay has no record of this payment.' };
  if (res.status === 400 || res.status === 429 || res.status >= 500) return { status: 'pending', message: 'Waiting for Smartpay…' };
  return smartpayOutcome(await json(res));
}
