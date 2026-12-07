// Tyro (Australian businesses only): EFTPOS machine sales into NexGain, and
// booking deposits taken with Tyro instead of Stripe (the owner's choice).
// No keys are in the app: everything that talks to Tyro runs in the
// tyro-connect, sales-sync and tyro-webhook Edge Functions.
//
// Connecting is 4 steps (Integrations › Tyro): authorise NexGain in Tyro, enter
// the Merchant ID (MID), pair each EFTPOS machine (Terminal ID + serial
// number), then connected.
import { businessStore } from '@/data/business';
import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

export type TyroTerminal = { tid: string; name: string; serialEnd: string };

export type TyroConnection = {
  mid: string;
  merchantName: string;
  /** Tyro online payments location (booking deposits). */
  locationId: string;
  /** Tyro says NexGain is authorised for this MID. */
  authorised: boolean;
  /** Bring in the EFTPOS machines' sales. */
  terminalSales: boolean;
  /** Take booking deposits with Tyro instead of Stripe. */
  onlinePayments: boolean;
  connectedAt: string;
};

export type TyroStatus = {
  /** NexGain has its Tyro partner keys (until then nothing can connect). */
  configured: boolean;
  /** Real payments (false = Tyro's test sandbox). */
  live: boolean;
  connection: TyroConnection | null;
  terminals: TyroTerminal[];
};

/**
 * Where owners authorise NexGain as a POS partner in Tyro. Tyro's docs don't
 * give this address yet: put it here once Tyro confirms it (the button shows
 * then). Until then Step 1 explains what to do in words.
 */
export const TYRO_PORTAL_URL: string | null = null;

/** Tyro is only offered to Australian businesses (no country = signed up before countries were asked = Australian). */
export const isAustralia = (country: string | null | undefined) => !country || country.toUpperCase() === 'AU';

export const tyroStore = createStore<TyroStatus | null>(null);
export const useTyro = () => tyroStore.use();

export const tyroConnected = (s: TyroStatus | null) => !!s?.connection;

type Result = { ok: true; status: TyroStatus } | { ok: false; code?: string; message: string };

async function call(body: Record<string, unknown>, fallback: string): Promise<Result> {
  const { data, error } = await supabase.functions.invoke<TyroStatus>('tyro-connect', { body });
  if (error || !data) {
    const failure = await functionError(error, fallback);
    return { ok: false, code: failure.code, message: failure.message };
  }
  tyroStore.set(data);
  return { ok: true, status: data };
}

/** Whether Tyro is connected, its terminals and settings (Australian businesses only). */
export async function loadTyro() {
  if (!isAustralia(businessStore.get()?.country)) return null;
  const r = await call({ action: 'status' }, 'Couldn’t check Tyro.');
  return r.ok ? r.status : null;
}

export const connectTyro = (mid: string) => call({ action: 'connect', mid }, 'Couldn’t connect Tyro. Please try again.');
export const addTyroTerminal = (tid: string, serial: string) =>
  call({ action: 'add_terminal', tid, serial }, 'Couldn’t add that EFTPOS machine. Please try again.');
export const removeTyroTerminal = (tid: string) => call({ action: 'remove_terminal', tid }, 'Couldn’t remove that EFTPOS machine. Please try again.');
export const disconnectTyro = () => call({ action: 'disconnect' }, 'Couldn’t disconnect Tyro. Please try again.');
export const saveTyroSettings = (changes: { terminalSales?: boolean; onlinePayments?: boolean; locationId?: string }) =>
  call({ action: 'settings', ...changes }, 'Couldn’t save that. Please try again.');

/** A Merchant ID / Terminal ID as typed (spaces removed). */
export const cleanId = (text: string) => text.replace(/\s+/g, '').trim();
export const looksLikeId = (text: string) => /^[A-Za-z0-9-]{1,30}$/.test(cleanId(text));
