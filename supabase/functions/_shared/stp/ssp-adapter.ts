// The sending service provider (SSP) adapter: the ONE file that talks to the
// SSP, which sends NexGain's STP reports to the ATO. Changing SSP means
// changing only this file. Runs on the server only (the stp Edge Function):
// keys live in Supabase secrets, never in the app.
//
//   createSubscription(business) -> the business's Software ID (SSID)
//   sendPayEvent(report)         -> a submission ID
//   sendUpdateEvent(report)      -> a submission ID (updates, corrections, finalisation)
//   checkStatus(submissionId)    -> pending / accepted / rejected (+ the ATO's messages)
//
// STP_MODE (Supabase secret):
//   mock (default) - nothing leaves NexGain: fake Software IDs, and results
//                    that are usually Accepted, sometimes Rejected with
//                    realistic ATO-style messages, so every screen can be tested.
//   test           - the SSP's test (sandbox) service.
//   live           - real reports to the ATO.
//
// Secrets for test / live: SSP_API_URL, SSP_API_KEY, SSP_NAME, SSP_ABN,
// NEXGAIN_PRODUCT_ID, NEXGAIN_SOFTWARE_NAME, NEXGAIN_SOFTWARE_VERSION.
import type { StpReport } from './report.ts';

export type StpMode = 'mock' | 'test' | 'live';
export type SubmissionStatus = 'pending' | 'accepted' | 'rejected';
export type AtoMessage = { code: string; text: string; severity: 'error' | 'warning' | 'info' };

export function stpMode(): StpMode {
  const m = (Deno.env.get('STP_MODE') ?? 'mock').toLowerCase();
  return m === 'live' || m === 'test' ? m : 'mock';
}

/** Shown to owners (Connect NexGain to the ATO). */
export function sspDetails() {
  const mock = stpMode() === 'mock';
  return {
    name: Deno.env.get('SSP_NAME') ?? (mock ? 'Test SSP (mock mode)' : ''),
    abn: Deno.env.get('SSP_ABN') ?? (mock ? '00 000 000 000' : ''),
    mode: stpMode(),
  };
}

/** Software name, version and ATO Product ID: must EXACTLY match NexGain's ATO registration. */
export function softwareDetails() {
  return {
    name: Deno.env.get('NEXGAIN_SOFTWARE_NAME') ?? 'NexGain',
    version: Deno.env.get('NEXGAIN_SOFTWARE_VERSION') ?? '1.0.0',
    // TODO(ATO): the Product ID the ATO issues when NexGain's software is registered.
    productId: Deno.env.get('NEXGAIN_PRODUCT_ID') ?? (stpMode() === 'mock' ? 'MOCK-PRODUCT-ID' : ''),
  };
}

function liveConfig() {
  const url = Deno.env.get('SSP_API_URL');
  const key = Deno.env.get('SSP_API_KEY');
  if (!url || !key) throw new Error('STP isn’t connected to a sending service provider yet (SSP_API_URL / SSP_API_KEY missing).');
  if (!softwareDetails().productId) throw new Error('NEXGAIN_PRODUCT_ID is missing.');
  return { url: url.replace(/\/$/, ''), key };
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const { url, key } = liveConfig();
  // TODO(SSP): the SSP's real authentication header and paths.
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`The sending service replied ${res.status}.`);
  return json as T;
}

// ---------------------------------------------------------------------------
// The four functions
// ---------------------------------------------------------------------------

/** This business's Software Subscription ID (SSID): the owner gives it to the ATO in Access Manager. */
export async function createSubscription(business: { id: string; abn: string; legalName: string }): Promise<string> {
  if (stpMode() === 'mock') {
    // A stable fake ID per business (so it doesn't change when the screen reopens).
    const digits = [...business.id.replace(/-/g, '')].map((c) => parseInt(c, 16) % 10).join('').slice(0, 10);
    return `MOCK${digits}`;
  }
  // TODO(SSP): the SSP's "create subscription / SSID" request and response shape.
  const r = await call<{ ssid?: string; softwareSubscriptionId?: string }>('POST', '/subscriptions', {
    abn: business.abn.replace(/\D/g, ''),
    name: business.legalName,
    reference: business.id,
  });
  const ssid = r.ssid ?? r.softwareSubscriptionId;
  if (!ssid) throw new Error('The sending service didn’t return a Software ID.');
  return ssid;
}

export function sendPayEvent(report: StpReport) {
  return send('payevnt', report);
}

/** Update events, corrections and end-of-year finalisation. */
export function sendUpdateEvent(report: StpReport) {
  return send('update', report);
}

async function send(kind: 'payevnt' | 'update', report: StpReport): Promise<string> {
  if (stpMode() === 'mock') return `mock-${kind}-${crypto.randomUUID()}`;
  // TODO(SSP): the SSP's endpoint for PAYEVNT (pay events) and its update
  // message, and whether it takes NexGain's JSON (toSspPayload) or ATO XBRL.
  const r = await call<{ submissionId?: string; id?: string }>('POST', kind === 'payevnt' ? '/stp/pay-events' : '/stp/update-events', toSspPayload(report));
  const id = r.submissionId ?? r.id;
  if (!id) throw new Error('The sending service didn’t return a submission ID.');
  return id;
}

/** Realistic ATO-style rejections for mock mode (TODO(ATO): real codes come back from the SSP). */
const MOCK_REJECTIONS: AtoMessage[][] = [
  [{ code: 'CMN.ATO.PAYEVNT.EM92036', text: 'The payee’s date of birth is missing or not a valid date.', severity: 'error' }],
  [{ code: 'CMN.ATO.AUTH.001', text: 'Your software is not authorised to lodge for this ABN. Notify the ATO of your hosted SBR software service in Access Manager.', severity: 'error' }],
  [{ code: 'CMN.ATO.PAYEVNT.EM93041', text: 'The pay/update date is invalid: it must not be more than 30 days in the future.', severity: 'error' }],
];

export async function checkStatus(submissionId: string): Promise<{ status: SubmissionStatus; messages: AtoMessage[] }> {
  if (stpMode() === 'mock') {
    // Mostly accepted; about 1 in 5 rejected, picked from the ID so checking again gives the same answer.
    const n = [...submissionId].reduce((t, c) => t + c.charCodeAt(0), 0);
    if (n % 5 === 0) return { status: 'rejected', messages: MOCK_REJECTIONS[n % MOCK_REJECTIONS.length] };
    return { status: 'accepted', messages: [{ code: 'CMN.ATO.GEN.OK', text: 'Received and processed by the ATO (mock).', severity: 'info' }] };
  }
  // TODO(SSP): the SSP's status endpoint and how it reports the ATO response.
  const r = await call<{ status?: string; messages?: { code?: string; text?: string; message?: string; severity?: string }[] }>('GET', `/stp/submissions/${encodeURIComponent(submissionId)}`);
  const s = (r.status ?? '').toLowerCase();
  const status: SubmissionStatus = /accept|success|complete/.test(s) ? 'accepted' : /reject|fail|error/.test(s) ? 'rejected' : 'pending';
  return {
    status,
    messages: (r.messages ?? []).map((m) => ({
      code: m.code ?? '',
      text: m.text ?? m.message ?? '',
      severity: m.severity === 'warning' ? 'warning' : m.severity === 'info' ? 'info' : 'error',
    })),
  };
}

/**
 * NexGain's report in the shape the SSP wants. TODO(SSP): map to the SSP's
 * exact field names (or ATO PAYEVNT / PAYEVNTEMP) once their spec is known.
 * Field list (BIG): payer ABN, branch, BMS ID, name, contact, pay/update date,
 * run date/time, totals; software ID; declaration; each payee's TFN, payroll
 * ID, names, DOB, address, email, dates, cessation, employment basis, tax
 * treatment, income type, period, final event flag and YTD amounts.
 */
export function toSspPayload(report: StpReport) {
  return {
    eventType: report.kind === 'pay_event' ? 'PAYEVNT' : 'UPDATE',
    isFinalisation: report.kind === 'finalisation',
    financialYear: report.financialYear,
    payer: report.payer,
    payDate: report.payDate,
    runDateTime: report.runDateTime,
    totals: report.totals,
    software: report.software,
    declaration: report.declaration,
    payees: report.payees,
  };
}
