// Two-step login (MFA) for owners, needed before seeing any part of a TFN or
// sending payroll to the ATO. Uses Supabase Auth's authenticator-app (TOTP)
// MFA: the owner scans a QR code once, then types the 6-digit code when asked.
// A session that has passed MFA is "aal2"; the database and the stp Edge
// Function both check this themselves (the app can't skip it).
//
// Setup: Supabase > Authentication > Multi-Factor > "TOTP (App Authenticator)"
// must be enabled.
import { supabase } from '@/lib/supabase';

export type MfaState =
  | { kind: 'verified' }
  /** Has an authenticator set up; needs to type a code this session. */
  | { kind: 'needs_code'; factorId: string }
  /** No authenticator yet. */
  | { kind: 'needs_setup' }
  | { kind: 'error'; message: string };

export async function mfaState(): Promise<MfaState> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) return { kind: 'error', message: 'Couldn’t check your login security. Please try again.' };
  if (data.currentLevel === 'aal2') return { kind: 'verified' };
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) return { kind: 'error', message: 'Couldn’t check your login security. Please try again.' };
  const totp = factors.data.totp.find((f) => f.status === 'verified');
  return totp ? { kind: 'needs_code', factorId: totp.id } : { kind: 'needs_setup' };
}

/** Starts setting up an authenticator app: a QR code (SVG) and the secret to type in by hand. */
export async function startMfaSetup() {
  // Unfinished set-ups from before would block a new one.
  const factors = await supabase.auth.mfa.listFactors();
  for (const f of factors.data?.all ?? []) {
    if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `NexGain ${new Date().toISOString().slice(0, 10)}` });
  if (error || !data) {
    return { error: /disabled|not enabled/i.test(error?.message ?? '') ? 'Two-step login isn’t switched on for NexGain yet (Supabase > Authentication > Multi-Factor).' : 'Couldn’t start two-step login. Please try again.' } as const;
  }
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri } as const;
}

/** Checks a 6-digit code (finishing setup, or this session's check). */
export async function verifyMfaCode(factorId: string, code: string): Promise<string | null> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\D/g, '') });
  if (error) return 'That code didn’t work. Check your authenticator app and try again.';
  return null;
}
