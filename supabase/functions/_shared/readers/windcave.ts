// =============================================================================
//  Windcave terminals through HIT (Host Initiated Transactions, cloud).
//  Docs: https://windcave.com/merchant-attended-developer-hit
//
//  The owner enters their HIT username, HIT key (from Windcave) and the
//  terminal's Station ID. NexGain POSTs XML to Windcave:
//    Purchase / Refund  <Scr action="doScrHIT" user key>...<TxnType>Purchase</TxnType>
//    Status             the same TxnRef, until <Complete>1</Complete>
//    Cancel             TxnType UI, button B2 = CANCEL
//  Result: AP 1 = approved, 0 = not; CT card name; CN masked card; AC auth code;
//  AmtS surcharge / AmtT tip (cents); TR = DpsTxnRef (for matched refunds).
//
//  Secrets: WINDCAVE_POS_NAME and WINDCAVE_VENDOR_ID (agreed with Windcave at
//  certification), WINDCAVE_ENV ("uat" (default) or "live").
//  NOT CONFIRMED: the Content-Type Windcave wants (we send text/xml), the
//  polling interval (we check every 2 seconds), a separate "cancelled" value.
// =============================================================================
import { cleanText, last4Of, ReaderError, scrub, type Check, type LiveState, type StartInput } from './types.ts';

const live = () => Deno.env.get('WINDCAVE_ENV') === 'live';
const URL_ = () => (live() ? 'https://sec.windcave.com/hit/pos.aspx' : 'https://uat.windcave.com/hit/pos.aspx');

export const windcaveState = (): LiveState => (!Deno.env.get('WINDCAVE_POS_NAME') || !Deno.env.get('WINDCAVE_VENDOR_ID') ? 'waiting' : live() ? 'live' : 'test');

export type WindcaveSecret = { user: string; key: string };

const esc = (t: string) => t.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c);

/** The text inside <name>...</name> (first one), or ''. */
export function tag(xml: string, name: string) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
}

export function scr(s: WindcaveSecret, station: string, fields: Record<string, string>) {
  const body = Object.entries(fields)
    .map(([k, v]) => `<${k}>${esc(v)}</${k}>`)
    .join('');
  return `<Scr action="doScrHIT" user="${esc(s.user)}" key="${esc(s.key)}"><Station>${esc(station)}</Station>${body}</Scr>`;
}

async function post(xml: string) {
  const res = await fetch(URL_(), { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: xml });
  const text = await res.text();
  if (!res.ok) throw new ReaderError(`Windcave didn't answer (${res.status}).`);
  return text;
}

const vendor = () => ({ DeviceId: 'NexGain', PosName: Deno.env.get('WINDCAVE_POS_NAME') ?? 'NexGain', PosVersion: '1.0', VendorId: Deno.env.get('WINDCAVE_VENDOR_ID') ?? '' });

/** Windcave TxnRef: up to 40 letters / numbers. */
export const windcaveRef = (reference: string) => reference.replace(/[^A-Za-z0-9]/g, '').slice(0, 40);

export function checkDetails(f: { user: string; key: string; station: string }) {
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(f.user)) throw new ReaderError('Enter the HIT username Windcave gave you (letters and numbers).', 'bad_details');
  if (!/^[A-Za-z0-9]{1,64}$/.test(f.key)) throw new ReaderError('Enter the HIT key Windcave gave you.', 'bad_details');
  if (!/^[A-Za-z0-9-]{1,32}$/.test(f.station)) throw new ReaderError('Enter the terminal’s Station ID (it’s on the sticker or in the terminal’s settings).', 'bad_details');
}

/** Test connection: a Status request for a reference that doesn't exist. Windcave answering means the details work. */
export async function windcaveTest(s: WindcaveSecret, station: string) {
  if (windcaveState() === 'waiting') throw new ReaderError('Waiting on Windcave approval (NexGain’s Windcave POS name and vendor ID aren’t set up yet).', 'waiting_approval');
  const xml = await post(scr(s, station, { TxnType: 'Status', TxnRef: `TEST${Date.now()}` }));
  const reco = tag(xml, 'ReCo');
  const text = `${tag(xml, 'DL1')} ${tag(xml, 'DL2')}`.trim();
  if (/invalid|denied|unauthori[sz]ed|not found/i.test(text) && !/txn|transaction/i.test(text)) throw new ReaderError(`Windcave said: ${text}`, 'bad_details');
  if (!reco && !tag(xml, 'TxnType')) throw new ReaderError('Windcave sent an answer NexGain didn’t understand. Check the username and key.', 'bad_details');
  return 'Connected ✓ (Windcave answered)';
}

export async function windcaveStart(s: WindcaveSecret, station: string, input: StartInput) {
  if (windcaveState() === 'waiting') throw new ReaderError('Waiting on Windcave approval.', 'waiting_approval');
  const ref = windcaveRef(input.reference);
  const fields: Record<string, string> = {
    Amount: (input.cents / 100).toFixed(2),
    Cur: 'AUD',
    TxnType: input.kind === 'refund' ? 'Refund' : 'Purchase',
    TxnRef: ref,
    ...vendor(),
    MRef: `Order ${input.orderNumber}`.slice(0, 64),
  };
  if (input.kind === 'refund' && input.original?.providerRef) fields.DpsTxnRef = input.original.providerRef;
  const xml = await post(scr(s, station, fields));
  const reco = tag(xml, 'ReCo');
  // PC = a transaction is already running on this terminal.
  if (reco === 'PC') throw new ReaderError('The terminal is busy with another payment. Finish or cancel it on the terminal first.');
  return { providerRef: ref };
}

/** Reads a Status (or final) response. */
export function windcaveOutcome(xml: string): Check {
  if (tag(xml, 'Complete') !== '1') {
    return { status: 'pending', message: cleanText(`${tag(xml, 'DL1')} ${tag(xml, 'DL2')}`) || 'Waiting for the terminal…' };
  }
  const result = tag(xml, 'Result');
  const rt = cleanText(tag(result, 'RT'));
  const approved = tag(result, 'AP') === '1';
  const raw = scrub({ ReCo: tag(xml, 'ReCo'), RC: tag(result, 'RC'), RT: rt, CT: tag(result, 'CT'), TR: tag(result, 'TR'), TID: tag(result, 'TID'), MID: tag(result, 'MID'), AmtS: tag(result, 'AmtS'), AmtT: tag(result, 'AmtT') });
  return {
    status: approved ? 'approved' : /cancel/i.test(rt) || /cancel/i.test(tag(xml, 'DL1')) ? 'cancelled' : 'declined',
    cardType: cleanText(tag(result, 'CT'), 40),
    last4: last4Of(tag(result, 'CN')),
    approvalCode: cleanText(tag(result, 'AC'), 40),
    terminalId: cleanText(tag(result, 'TID'), 64),
    surcharge: Number(tag(result, 'AmtS')) > 0 ? Number(tag(result, 'AmtS')) / 100 : 0,
    tip: Number(tag(result, 'AmtT')) > 0 ? Number(tag(result, 'AmtT')) / 100 : 0,
    message: rt || cleanText(tag(xml, 'DL1')) || (approved ? 'Approved' : 'Declined'),
    raw,
    providerRef: cleanText(tag(result, 'TR'), 300) || undefined,
  };
}

export async function windcaveCheck(s: WindcaveSecret, station: string, ref: string): Promise<Check> {
  const xml = await post(scr(s, station, { TxnType: 'Status', TxnRef: ref }));
  // An unknown TxnRef: Windcave never started it.
  if (!tag(xml, 'Complete') && /not found|unknown/i.test(`${tag(xml, 'DL1')} ${tag(xml, 'DL2')}`)) return { status: 'not_found', message: 'The terminal never got this payment.' };
  return windcaveOutcome(xml);
}

export async function windcaveCancel(s: WindcaveSecret, station: string, ref: string) {
  await post(scr(s, station, { TxnType: 'UI', UiType: 'Bn', Name: 'B2', Val: 'CANCEL', TxnRef: ref }));
}
