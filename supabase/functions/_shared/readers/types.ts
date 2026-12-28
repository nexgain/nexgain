// =============================================================================
//  NexGain card readers: what every provider's code returns, so the till and
//  the timer treat them all the same. One file per provider in this folder.
// =============================================================================

export type ProviderId = 'zeller' | 'linkly' | 'windcave' | 'smartpay' | 'quest' | 'tyro';

/** live = real payments; test = the provider's sandbox; waiting = NexGain isn't approved yet. */
export type LiveState = 'live' | 'test' | 'waiting';

/** The outcome of a payment, once the machine says. */
export type Outcome = {
  status: 'approved' | 'declined' | 'cancelled';
  cardType: string;
  /** Last 4 digits only, or ''. */
  last4: string;
  approvalCode: string;
  terminalId: string;
  /** Dollars. */
  surcharge: number;
  tip: number;
  message: string;
  /** The provider's answer with card numbers removed. */
  raw: Record<string, unknown>;
  /** A reference the provider needs later (e.g. to refund it). */
  providerRef?: string;
};

/** Still waiting: what the machine is showing, and any question it's asking. */
export type Waiting = {
  status: 'pending';
  message: string;
  question?: { id: string; text: string; options: string[] } | null;
};

/** The provider has no record of it: it never reached the machine (safe to try again). */
export type NotFound = { status: 'not_found'; message: string };

export type Check = Outcome | Waiting | NotFound;

export type Reader = { id: string; business_id: string; provider: ProviderId; name: string; status: string; terminal_id: string; details: Record<string, unknown> };

export type StartInput = {
  /** NexGain's unique reference for this attempt. */
  reference: string;
  kind: 'purchase' | 'refund';
  /** Cents. */
  cents: number;
  orderId: string;
  orderNumber: number;
  /** Refunds: the original payment's provider reference / raw answer. */
  original?: { providerRef: string; raw: Record<string, unknown> } | null;
  /** Where the provider sends the result, when it does (Linkly). */
  notifyUrl: string;
  notifyAuth: string;
  businessName: string;
};

export class ReaderError extends Error {
  constructor(
    message: string,
    readonly code: 'not_set_up' | 'bad_details' | 'provider' | 'waiting_approval' | 'not_supported' = 'provider',
  ) {
    super(message);
  }
}

/** "4242" from a masked or full card number; never more than the last 4. */
export function last4Of(pan: unknown) {
  const digits = String(pan ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
}

/** Removes anything that looks like a card number, track data or expiry. */
export function scrub(value: unknown): Record<string, unknown> {
  const drop = /^(pan|track2|track|dateexpiry|cardnumber|cn|elidedpan|cardholder|ch)$/i;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (drop.test(k)) continue;
        out[k] = walk(x);
      }
      return out;
    }
    if (typeof v === 'string' && /\b\d{12,19}\b/.test(v)) return v.replace(/\b\d{12,19}\b/g, '••••');
    return v;
  };
  return (walk(value) ?? {}) as Record<string, unknown>;
}

export const cleanText = (v: unknown, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
