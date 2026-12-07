// "Before you continue": shown over the whole app (all 6 systems, owners and
// workers) when the signed-in person hasn't accepted the current version of
// their documents (src/constants/legal: bump a version to ask everyone again).
// They can read each document (the overlay steps aside on the /legal pages),
// tick "I agree" and continue, or log out. Never shown during sign-up (they
// accept there), and never locks anyone out if the check itself fails.
import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Checkbox } from '@/components/signup/fields';
import { LEGAL_DOCS, type LegalDocId } from '@/constants/legal';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { getMyRole, logOut } from '@/lib/auth';
import { acceptTerms, termsToAccept } from '@/lib/legal';
import { supabase } from '@/lib/supabase';

type Need = { role: 'owner' | 'worker'; docs: LegalDocId[] };

/** Pages where the overlay never shows. */
const SKIP = ['/owner-signup', '/employee-signup', '/legal', '/reset-password', '/oauth-return'];

export function TermsGate() {
  const pathname = usePathname();
  const [userId, setUserId] = useState<string | null>(null);
  const [need, setNeed] = useState<Need | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setUserId(data.session?.user.id ?? null));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setUserId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  const check = useCallback(async () => {
    if (!userId) return setNeed(null);
    try {
      const role = await getMyRole();
      if (role !== 'owner' && role !== 'employee') return setNeed(null);
      const r = role === 'owner' ? 'owner' : 'worker';
      const docs = await termsToAccept(r);
      setNeed(docs && docs.length ? { role: r, docs } : null);
    } catch {
      // Offline or not set up yet: never lock anyone out.
      setNeed(null);
    }
  }, [userId]);

  // Checked when someone signs in, and again after sign-up finishes (leaving the sign-up page).
  const onSignup = pathname.startsWith('/owner-signup') || pathname.startsWith('/employee-signup');
  useEffect(() => {
    if (onSignup) return;
    // Just after the screen updates (it loads from the database).
    const id = setTimeout(check, 0);
    return () => clearTimeout(id);
  }, [check, onSignup]);

  if (!need || SKIP.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;

  const updated = need.docs.some((d) => LEGAL_DOCS[d].version !== '1.0');

  async function accept() {
    if (!need || !agreed || busy) return;
    setBusy(true);
    setError(null);
    const e = await acceptTerms(need.role, need.docs);
    setBusy(false);
    if (e) return setError(e);
    setAgreed(false);
    setNeed(null);
  }

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title} accessibilityRole="header">
            {updated ? 'We’ve updated our terms' : 'Before you continue'}
          </Text>
          <Text style={styles.body}>
            {updated
              ? 'Please read and accept the updated documents below to keep using NexGain.'
              : 'Please read and accept NexGain’s terms and privacy policy to keep using the app.'}
          </Text>
          <View style={styles.card}>
            {need.docs.map((d, i) => (
              <Pressable
                key={d}
                onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: d } })}
                accessibilityRole="link"
                style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
                <View style={styles.flex}>
                  <Text style={styles.docTitle}>{LEGAL_DOCS[d].title}</Text>
                  <Text style={styles.small}>
                    Version {LEGAL_DOCS[d].version} · Last updated {LEGAL_DOCS[d].updated}
                  </Text>
                </View>
                <Text style={styles.link}>Read</Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={() => setAgreed(!agreed)} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} style={styles.agree}>
            <Checkbox checked={agreed} />
            <Text style={[styles.body, styles.flex]}>I agree to the {need.docs.map((d) => LEGAL_DOCS[d].title).join(' and ')}.</Text>
          </Pressable>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable
            onPress={accept}
            disabled={!agreed || busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: !agreed || busy }}
            style={({ pressed }) => [styles.button, (!agreed || busy) && styles.disabled, pressed && styles.pressed]}>
            {busy ? <ActivityIndicator color={C.onAccent} /> : <Text style={styles.buttonText}>Accept and continue</Text>}
          </Pressable>
          <Pressable
            onPress={async () => {
              await logOut();
              setNeed(null);
              router.replace('/');
            }}
            accessibilityRole="button"
            style={styles.logout}>
            <Text style={styles.logoutText}>Log out</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000, elevation: 1000, backgroundColor: C.background },
  safe: { flex: 1 },
  content: { gap: Spacing.three, padding: Spacing.three, maxWidth: 640, width: '100%', alignSelf: 'center' },
  flex: { flex: 1 },
  title: { color: C.text, fontSize: 26, fontWeight: '800', marginTop: Spacing.three },
  body: { color: C.text, fontSize: 16, lineHeight: 23 },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: Radius.large, paddingHorizontal: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 60, paddingVertical: Spacing.two },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  docTitle: { color: C.text, fontSize: 16, fontWeight: '600' },
  small: { color: C.textSecondary, fontSize: 13 },
  link: { color: C.accent, fontSize: 15, fontWeight: '700' },
  agree: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, minHeight: 44 },
  error: { color: C.danger, fontSize: 14 },
  button: { minHeight: 52, borderRadius: Radius.medium, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: C.onAccent, fontSize: 17, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  logout: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  logoutText: { color: C.textSecondary, fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
