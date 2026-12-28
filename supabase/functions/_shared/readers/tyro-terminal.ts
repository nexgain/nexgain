// =============================================================================
//  Tyro EFTPOS machines in NexGain's till: Tyro Connect "Pay In-Person"
//  (Pay Terminal API). Docs: https://docs.connect.tyro.com/pos/pay-terminal
//
//  Uses the business's existing Tyro connection (MID) and paired machines (TID)
//  from Integrations › Tyro; nothing about the Tyro sales import changes.
//    POST   /pay-terminal/requests            { mid, tid, origin {orderId, transactionId}, total {...} }
//    GET    /pay-terminal/requests/{id}       status + transactionOutcome
//    PUT    /pay-terminal/requests/{id}       answer a question on the machine
//    DELETE /pay-terminal/requests/{id}       cancel
//  Same secrets as Tyro today: TYRO_CLIENT_ID, TYRO_CLIENT_SECRET, TYRO_ENV.
//  NOT CONFIRMED: the sandbox address (Tyro lists one), how a refund is tied to
//  the original sale (Tyro's docs don't say: refunds are "refund amount" requests).
// =============================================================================
import { tyro, TyroError, tyroLive, tyroReady } from '../tyro.ts';
import { cleanText, last4Of, ReaderError, scrub, type Check, type LiveState, type StartInput } from './types.ts';

// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any };

export const tyroTerminalState = (): LiveState => (!tyroReady() ? 'waiting' : tyroLive() ? 'live' : 'test');

const wrap = async <T>(f: () => Promise<T>) => {
  try {
    return await f();
  } catch (e) {
    if (e instanceof TyroError && e.code === 'not_set_up') throw new ReaderError('Waiting on Tyro approval (NexGain’s Tyro partner keys aren’t set up yet).', 'waiting_approval');
    throw new ReaderError(e instanceof Error ? e.message : 'Tyro didn’t answer.');
  }
};

export async function tyroStart(db: Db, mid: string, tid: string, input: StartInput) {
  const total =
    input.kind === 'refund'
      ? { goodsAndServicesAmount: 0, cashoutAmount: 0, refundAmount: input.cents, currency: 'AUD' }
      : { goodsAndServicesAmount: input.cents, cashoutAmount: 0, refundAmount: 0, currency: 'AUD' };
  const r = await wrap(() =>
    tyro<{ id?: string }>(db, 'terminal', 'POST', '/pay-terminal/requests', {
      mid,
      tid,
      origin: { orderId: input.orderId, transactionId: input.reference, name: `Order ${input.orderNumber}` },
      total,
    }),
  );
  if (!r.id) throw new ReaderError('Tyro didn’t start the payment.');
  return { providerRef: r.id };
}

/** Reads a Pay Terminal request. */
export function tyroOutcome(r: Record<string, unknown>): Check {
  const status = String(r.status ?? '');
  const outcome = (r.transactionOutcome ?? null) as Record<string, unknown> | null;
  if (status !== 'SUCCESS' && status !== 'FAILED') {
    const d = (r.pendingDecision ?? null) as { decisionId?: string; question?: string; options?: string[] } | null;
    const progress = (r.terminalProgress ?? r.transactionProgress ?? {}) as { description?: string };
    return {
      status: 'pending',
      message: cleanText(progress.description) || 'Waiting for the machine…',
      question: d?.decisionId ? { id: d.decisionId, text: cleanText(d.question), options: (d.options ?? []).map((o) => cleanText(o, 40)) } : null,
    };
  }
  const result = String(outcome?.transactionResult ?? '');
  return {
    status: result === 'Approved' ? 'approved' : result === 'Cancelled' || result === 'Terminated' ? 'cancelled' : 'declined',
    cardType: cleanText(outcome?.cardType, 40),
    last4: last4Of(outcome?.elidedPan),
    approvalCode: cleanText(outcome?.authorisationNumber ?? outcome?.approvalCode, 40),
    terminalId: cleanText(r.tid, 64),
    surcharge: Number(outcome?.surchargeAmount) > 0 ? Number(outcome?.surchargeAmount) / 100 : 0,
    tip: Number(outcome?.tipAmount) > 0 ? Number(outcome?.tipAmount) / 100 : 0,
    message: result || (status === 'FAILED' ? 'The payment didn’t go through' : 'Done'),
    raw: scrub({ status, transactionOutcome: outcome, id: r.id }),
  };
}

export async function tyroCheck(db: Db, id: string): Promise<Check> {
  try {
    return tyroOutcome(await tyro(db, 'terminal', 'GET', `/pay-terminal/requests/${encodeURIComponent(id)}`));
  } catch (e) {
    if (e instanceof TyroError && e.status === 404) return { status: 'not_found', message: 'Tyro has no record of this payment.' };
    return { status: 'pending', message: 'Waiting for Tyro…' };
  }
}

export const tyroAnswer = (db: Db, id: string, decisionId: string, answer: string) =>
  wrap(() => tyro(db, 'terminal', 'PUT', `/pay-terminal/requests/${encodeURIComponent(id)}`, { decisionId, answer }));

export const tyroCancel = (db: Db, id: string) => wrap(() => tyro(db, 'terminal', 'DELETE', `/pay-terminal/requests/${encodeURIComponent(id)}`));
