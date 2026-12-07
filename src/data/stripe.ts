// Stripe for NexGain Bookings deposits (Australia, AUD). Each business connects
// its OWN Stripe account (Stripe Connect, direct charges): the business is the
// merchant and pays its own Stripe fees. No keys are in the app: everything
// that talks to Stripe runs in the stripe-connect / stripe-refund Edge Functions.
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { businessStore } from '@/data/business';
import { functionError } from '@/data/connected-accounts';
import { createStore } from '@/data/store';
import { supabase } from '@/lib/supabase';

export type StripeStatus = {
  /** A Stripe account has been made for the business. */
  connected: boolean;
  /** Stripe says it can take payments (deposits can be switched on). */
  chargesEnabled: boolean;
  /** The owner finished Stripe's sign-up pages (Stripe may still be checking). */
  detailsSubmitted: boolean;
  /** 'oauth' = their own existing account ("I already use Stripe"); 'created' = made through NexGain. */
  connectedVia?: 'oauth' | 'created' | null;
};

const NOT_CONNECTED: StripeStatus = { connected: false, chargesEnabled: false, detailsSubmitted: false };

export const stripeStatusStore = createStore<StripeStatus | null>(null);
export const useStripeStatus = () => stripeStatusStore.use();

/** "Stripe connected ✓", "Finish setting up Stripe", ... (what to show the owner). */
export function stripeLabel(s: StripeStatus | null) {
  if (!s) return 'Checking Stripe…';
  if (s.chargesEnabled) return 'Stripe connected ✓';
  if (s.connected && s.detailsSubmitted) return 'Stripe is checking your details';
  if (s.connected) return 'Finish setting up Stripe';
  return 'Stripe not connected';
}

/** What's saved on the business (quick; no call to Stripe). */
export async function loadStripeStatus() {
  const id = businessStore.get()?.id;
  if (!id) return;
  const { data, error } = await supabase
    .from('businesses')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  // Not there until the Stripe database file has been run.
  if (error) return stripeStatusStore.set(NOT_CONNECTED);
  stripeStatusStore.set({
    connected: !!data?.stripe_account_id,
    chargesEnabled: !!data?.stripe_charges_enabled,
    detailsSubmitted: !!data?.stripe_details_submitted,
    connectedVia: data?.stripe_connected_via ?? null,
  });
}

/** Asks Stripe for the latest (e.g. after the owner comes back from Stripe's pages). */
export async function refreshStripeStatus() {
  const businessId = businessStore.get()?.id;
  if (!businessId) return;
  const before = stripeStatusStore.get();
  if (!before?.connected) return loadStripeStatus();
  const { data, error } = await supabase.functions.invoke<StripeStatus>('stripe-connect', { body: { action: 'status', businessId } });
  if (!error && data) stripeStatusStore.set(data);
  else await loadStripeStatus();
}

export type StripeConnectResult = { ok: true; status: StripeStatus } | { ok: false; message: string };

/**
 * Opens Stripe's own sign-up pages in the app. The first time, a Stripe account
 * is made for the business; after that it carries on where the owner left off.
 */
export async function connectStripe(): Promise<StripeConnectResult> {
  const businessId = businessStore.get()?.id;
  if (!businessId) return { ok: false, message: 'Your business isn’t loaded yet. Please try again.' };
  const redirect = Linking.createURL('oauth-return');
  const { data, error } = await supabase.functions.invoke<{ url: string }>('stripe-connect', { body: { action: 'start', businessId, redirect } });
  if (error || !data?.url) {
    const failure = await functionError(error, 'Couldn’t open Stripe. Please try again.');
    return { ok: false, message: failure.message };
  }
  await WebBrowser.openAuthSessionAsync(data.url, redirect);
  // Back in the app (finished, or closed part-way): ask Stripe where it's up to.
  await loadStripeStatus();
  await refreshStripeStatus();
  return { ok: true, status: stripeStatusStore.get() ?? NOT_CONNECTED };
}

/**
 * "I already use Stripe": the owner logs into their own existing Stripe account
 * (Stripe's "Connect with Stripe" page opens in the app) and allows NexGain.
 * NexGain then reads its payments as sales (and Bookings can take deposits on it).
 */
export async function connectExistingStripe(): Promise<StripeConnectResult | { ok: false; message: string; cancelled: true }> {
  const businessId = businessStore.get()?.id;
  if (!businessId) return { ok: false, message: 'Your business isn’t loaded yet. Please try again.' };
  const redirect = Linking.createURL('oauth-return');
  const { data, error } = await supabase.functions.invoke<{ url: string }>('stripe-connect', { body: { action: 'oauth', businessId, redirect } });
  if (error || !data?.url) {
    const failure = await functionError(error, 'Couldn’t open Stripe. Please try again.');
    return { ok: false, message: failure.message };
  }
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirect);
  let status: string | undefined;
  let message: string | undefined;
  if (result.type === 'success') {
    const { queryParams } = Linking.parse(result.url);
    status = typeof queryParams?.status === 'string' ? queryParams.status : undefined;
    message = typeof queryParams?.message === 'string' ? queryParams.message : undefined;
  }
  await loadStripeStatus();
  const now = stripeStatusStore.get() ?? NOT_CONNECTED;
  if (status === 'error') return { ok: false, message: message || 'Stripe didn’t connect. Please try again.' };
  if (!now.connected) return { ok: false, message: '', cancelled: true };
  return { ok: true, status: now };
}

/** NexGain stops using the Stripe account (sales already brought in stay). */
export async function disconnectStripe(): Promise<string | null> {
  const businessId = businessStore.get()?.id;
  if (!businessId) return 'Your business isn’t loaded yet. Please try again.';
  const { error } = await supabase.functions.invoke('stripe-connect', { body: { action: 'disconnect', businessId } });
  if (error) return (await functionError(error, 'Couldn’t disconnect Stripe. Please try again.')).message;
  stripeStatusStore.set(NOT_CONNECTED);
  return null;
}

/** The owner refunds some or all of a booking's paid deposit (back to the customer's card). */
export async function refundBookingDeposit(bookingId: string, amount: number): Promise<string | null> {
  const { error } = await supabase.functions.invoke('stripe-refund', { body: { bookingId, amount } });
  if (!error) return null;
  return (await functionError(error, 'Couldn’t refund the deposit. Please try again.')).message;
}
