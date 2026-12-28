// =============================================================================
//  NexGain card readers: saving what the machine said onto the payment, and
//  the "what happened?" check when the connection drops.
//
//  Rules (so a payment is never charged twice or lost):
//    - one payment in progress per order at a time;
//    - every attempt has its own reference, sent to the machine;
//    - no answer after 3 minutes = "unknown": NexGain keeps asking the machine
//      (every minute, for a day) and the till can't start another card payment
//      on that order until the machine says what happened;
//    - only "approved" pays the order (till_payment_done).
// =============================================================================
import { env, toBase64 } from '../connections.ts';
import type { Check } from './types.ts';

// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };

export const UNKNOWN_AFTER_MS = 3 * 60_000;

/** The password the provider sends back with its result (Linkly), unique per payment. */
export async function notifyAuth(paymentId: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('TOKEN_ENCRYPTION_KEY')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`card-reader-notify:${paymentId}`));
  return `Bearer ${toBase64(new Uint8Array(sig)).replace(/[^A-Za-z0-9]/g, '')}`;
}

export const notifyUrl = (paymentId: string) => `${env('SUPABASE_URL')}/functions/v1/card-reader-notify?payment=${paymentId}`;

export type PaymentRow = {
  id: string;
  business_id: string;
  till_order_id: string;
  reader_id: string | null;
  provider: string;
  kind: 'purchase' | 'refund';
  amount: number;
  status: string;
  reference: string;
  provider_ref: string;
  raw?: Record<string, unknown>;
  created_at: string;
};

/** Saves the machine's answer. Returns the order's new state when the payment finished. */
export async function applyCheck(db: Db, p: PaymentRow, check: Check) {
  const now = new Date().toISOString();
  if (check.status === 'pending') {
    const late = Date.now() - Date.parse(p.created_at) > UNKNOWN_AFTER_MS;
    await db
      .from('card_payments')
      .update({ status: late ? 'unknown' : 'pending', message: (late ? 'No answer from the machine yet: checking what happened…' : check.message).slice(0, 300), checked_at: now, raw: check.question ? { question: check.question } : {} })
      .eq('id', p.id)
      .in('status', ['pending', 'unknown']);
    return null;
  }
  if (check.status === 'not_found') {
    // Only after a little while (it may still be on its way); then it never reached the machine: safe to try again.
    if (Date.now() - Date.parse(p.created_at) < 60_000) return null;
    await db.from('card_payments').update({ status: 'cancelled', message: check.message, checked_at: now, completed_at: now }).eq('id', p.id).in('status', ['pending', 'unknown']);
    return null;
  }
  const { data: updated } = await db
    .from('card_payments')
    .update({
      status: check.status,
      card_type: check.cardType,
      last4: check.last4,
      approval_code: check.approvalCode,
      terminal_id: check.terminalId,
      surcharge: check.surcharge,
      tip: check.tip,
      message: check.message.slice(0, 300),
      raw: check.raw,
      ...(check.providerRef ? { provider_ref: check.providerRef } : {}),
      checked_at: now,
      completed_at: now,
    })
    .eq('id', p.id)
    .in('status', ['pending', 'unknown'])
    .select('id');
  // Already finished by another check (postback + polling): nothing more to do.
  if (!updated?.length) return null;
  if (check.status === 'approved') {
    const { data } = await db.rpc('till_payment_done', { p_payment: p.id });
    return data;
  }
  return null;
}
