// =============================================================================
//  NexGain card readers: one place that sends each action to the right
//  provider (Linkly, Windcave, Smartpay, Tyro), and the providers still
//  waiting for developer access (Zeller, Quest), which save their details but
//  never pretend to take a payment.
//
//  Zeller: Zeller Developer Suite (developer.myzeller.com) is behind a developer
//    login; NexGain needs ZELLER_CLIENT_ID / ZELLER_CLIENT_SECRET and Zeller's
//    Terminal API reference before payments can be built against it.
//  Quest: Quest Cloud EFTPOS needs Quest's software and approval first
//    (QUEST_API_KEY when they give one).
//  Both: their sales can already come in from the transaction report (CSV).
// =============================================================================
import { decrypt, encrypt } from '../connections.ts';
import { linklyCancel, linklyCheck, linklyPair, linklyStart, linklyState, linklyTest, type LinklySecret } from './linkly.ts';
import { smartpayCheck, smartpayPair, smartpayStart, smartpayState, type SmartpaySecret } from './smartpay.ts';
import { tyroAnswer, tyroCancel, tyroCheck, tyroStart, tyroTerminalState } from './tyro-terminal.ts';
import { ReaderError, type Check, type LiveState, type ProviderId, type Reader, type StartInput } from './types.ts';
import { checkDetails, windcaveCancel, windcaveCheck, windcaveStart, windcaveState, windcaveTest, type WindcaveSecret } from './windcave.ts';

// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any };

export const PROVIDER_NAME: Record<ProviderId, string> = {
  zeller: 'Zeller',
  linkly: 'Bank EFTPOS machine (via Linkly)',
  windcave: 'Windcave',
  smartpay: 'Shift4 (Smartpay)',
  quest: 'Quest',
  tyro: 'Tyro',
};

export function providerState(p: ProviderId | 'fpos'): LiveState {
  switch (p) {
    case 'linkly':
      return linklyState();
    case 'windcave':
      return windcaveState();
    case 'smartpay':
      return smartpayState();
    case 'tyro':
      return tyroTerminalState();
    case 'fpos':
      // FPOS is a till (its sales come from the CSV export): nothing to approve.
      return 'live';
    default:
      return 'waiting';
  }
}

export const isProvider = (v: unknown): v is ProviderId => typeof v === 'string' && v in PROVIDER_NAME;

const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** What gets saved when a reader is connected. */
export type Connected = { status: 'connected' | 'waiting_approval'; terminalId: string; details: Record<string, unknown>; secret: Record<string, unknown> | null; message: string };

/** Pairs / checks the details the owner typed (each provider's own way). */
export async function connectReader(db: Db, businessId: string, provider: ProviderId, name: string, f: Record<string, unknown>, businessName: string): Promise<Connected> {
  switch (provider) {
    case 'linkly': {
      const secret = await linklyPair({ username: text(f.username, 100), password: text(f.password, 100), pairCode: text(f.pairCode, 20) });
      return { status: 'connected', terminalId: text(f.terminalId, 64), details: { bank: text(f.bank, 40) }, secret, message: 'Paired ✓' };
    }
    case 'windcave': {
      const d = { user: text(f.username, 32), key: text(f.key, 64), station: text(f.stationId, 32) };
      checkDetails(d);
      return { status: windcaveState() === 'waiting' ? 'waiting_approval' : 'connected', terminalId: d.station, details: {}, secret: { user: d.user, key: d.key }, message: 'Saved' };
    }
    case 'smartpay': {
      const secret = await smartpayPair(text(f.pairCode, 20), name, businessName);
      return { status: 'connected', terminalId: text(f.terminalId, 64), details: {}, secret, message: 'Paired ✓' };
    }
    case 'tyro': {
      const tid = text(f.tid, 30);
      const { data: conn } = await db.from('tyro_connections').select('mid, authorised').eq('business_id', businessId).maybeSingle();
      if (!conn) throw new ReaderError('Connect Tyro first (Integrations › Sales & payments › Tyro), then add the machine here.', 'bad_details');
      const { data: term } = await db.from('tyro_terminals').select('tid').eq('business_id', businessId).eq('tid', tid).maybeSingle();
      if (!term) throw new ReaderError('That machine isn’t paired with NexGain yet. Pair it in Integrations › Tyro first.', 'bad_details');
      return { status: tyroTerminalState() === 'waiting' ? 'waiting_approval' : 'connected', terminalId: tid, details: { mid: conn.mid }, secret: null, message: 'Saved' };
    }
    case 'zeller': {
      const tid = text(f.terminalId, 64);
      if (!/^[A-Za-z0-9-]{4,64}$/.test(tid)) throw new ReaderError('Enter the terminal’s serial number (Settings › About on the Zeller Terminal).', 'bad_details');
      return { status: 'waiting_approval', terminalId: tid, details: { site: text(f.site, 100) }, secret: null, message: 'Saved. Waiting on Zeller approval before payments can be sent to it.' };
    }
    case 'quest': {
      const tid = text(f.terminalId, 64);
      if (!/^[A-Za-z0-9-]{4,64}$/.test(tid)) throw new ReaderError('Enter the terminal ID (TID) printed on a Quest receipt or the sticker on the terminal.', 'bad_details');
      return { status: 'waiting_approval', terminalId: tid, details: { mid: text(f.merchantId, 30) }, secret: null, message: 'Saved. Waiting on Quest approval before payments can be sent to it.' };
    }
  }
}

export async function saveSecret(db: Db, reader: { id: string; business_id: string }, secret: Record<string, unknown> | null) {
  if (!secret) return;
  await db.from('card_reader_secrets').upsert({ reader_id: reader.id, business_id: reader.business_id, secret: await encrypt(JSON.stringify(secret)), updated_at: new Date().toISOString() });
}

async function secretOf<T>(db: Db, readerId: string): Promise<T> {
  const { data } = await db.from('card_reader_secrets').select('secret').eq('reader_id', readerId).maybeSingle();
  if (!data?.secret) throw new ReaderError('This reader needs connecting again.', 'bad_details');
  return JSON.parse(await decrypt(data.secret)) as T;
}

const waitingFor = (p: ProviderId) => new ReaderError(`Waiting on ${PROVIDER_NAME[p]} approval: payments can’t be sent to this reader yet. Take the payment on the machine itself for now.`, 'waiting_approval');

export async function testReader(db: Db, r: Reader): Promise<string> {
  switch (r.provider) {
    case 'linkly':
      return linklyTest(await secretOf<LinklySecret>(db, r.id));
    case 'windcave':
      return windcaveTest(await secretOf<WindcaveSecret>(db, r.id), r.terminal_id);
    case 'smartpay':
      if (smartpayState() === 'waiting') throw waitingFor('smartpay');
      await secretOf<SmartpaySecret>(db, r.id);
      return 'Paired ✓ (Smartpay has no test call: try a $1 payment and refund it)';
    case 'tyro':
      if (tyroTerminalState() === 'waiting') throw waitingFor('tyro');
      return 'Ready ✓ (uses your Tyro connection)';
    default:
      throw waitingFor(r.provider);
  }
}

export async function startPayment(db: Db, r: Reader, input: StartInput): Promise<{ providerRef: string; uncertain?: boolean }> {
  switch (r.provider) {
    case 'linkly':
      return linklyStart(await secretOf<LinklySecret>(db, r.id), input);
    case 'windcave':
      return windcaveStart(await secretOf<WindcaveSecret>(db, r.id), r.terminal_id, input);
    case 'smartpay':
      return smartpayStart(await secretOf<SmartpaySecret>(db, r.id), input);
    case 'tyro':
      return tyroStart(db, String(r.details.mid ?? ''), r.terminal_id, input);
    default:
      throw waitingFor(r.provider);
  }
}

export async function checkPayment(db: Db, r: Reader, providerRef: string): Promise<Check> {
  if (!providerRef) return { status: 'not_found', message: 'The payment never reached the machine.' };
  switch (r.provider) {
    case 'linkly':
      return linklyCheck(await secretOf<LinklySecret>(db, r.id), providerRef);
    case 'windcave':
      return windcaveCheck(await secretOf<WindcaveSecret>(db, r.id), r.terminal_id, providerRef);
    case 'smartpay':
      return smartpayCheck(providerRef);
    case 'tyro':
      return tyroCheck(db, providerRef);
    default:
      return { status: 'not_found', message: 'Not supported yet.' };
  }
}

export async function cancelPayment(db: Db, r: Reader, providerRef: string) {
  switch (r.provider) {
    case 'linkly':
      return linklyCancel(await secretOf<LinklySecret>(db, r.id), providerRef);
    case 'windcave':
      return windcaveCancel(await secretOf<WindcaveSecret>(db, r.id), r.terminal_id, providerRef);
    case 'tyro':
      await tyroCancel(db, providerRef);
      return;
    default:
      throw new ReaderError('Cancel it on the machine (press Cancel or the red X).', 'not_supported');
  }
}

export async function answerPrompt(db: Db, r: Reader, providerRef: string, decisionId: string, answer: string) {
  if (r.provider !== 'tyro') throw new ReaderError('Answer on the machine itself.', 'not_supported');
  await tyroAnswer(db, providerRef, decisionId, answer);
}
