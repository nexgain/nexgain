// Payroll screens lock after 15 minutes without a tap (or 15 minutes with the
// app in the background), hiding the pay and tax details on screen. Owners
// with two-step login type their code to unlock. Used on Payroll and the STP
// screens in all five systems.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Modal, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { supabase } from '@/lib/supabase';

import { verifyMfaCode } from '../mfa';

export const PAYROLL_TIMEOUT_MINUTES = 15;

export function PayrollSessionTimeout({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  // When the screen was last used (set when the timer starts, then on each tap).
  const last = useRef(0);
  const [locked, setLocked] = useState(false);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const limit = PAYROLL_TIMEOUT_MINUTES * 60 * 1000;

  const lock = useCallback(async () => {
    setLocked(true);
    const { data } = await supabase.auth.mfa.listFactors();
    setFactorId(data?.totp.find((f) => f.status === 'verified')?.id ?? null);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (!last.current) last.current = Date.now();
    const timer = setInterval(() => {
      if (!locked && Date.now() - last.current > limit) lock();
    }, 30_000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && Date.now() - last.current > limit) lock();
      if (s !== 'active') last.current = Math.min(last.current, Date.now());
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [enabled, limit, lock, locked]);

  async function unlock() {
    if (factorId) {
      const e = await verifyMfaCode(factorId, code);
      if (e) return setError(e);
    }
    last.current = Date.now();
    setCode('');
    setError(null);
    setLocked(false);
  }

  return (
    <View style={styles.flex} onTouchStart={() => (last.current = Date.now())}>
      {locked ? <View style={styles.cover} /> : children}
      <Modal visible={locked} transparent animationType="fade" onRequestClose={() => {}}>
        <View style={styles.backdrop}>
          <View style={styles.box}>
            <Text style={styles.title}>Payroll locked</Text>
            <Text style={styles.text}>
              For security, payroll locks after {PAYROLL_TIMEOUT_MINUTES} minutes without activity.
              {factorId ? ' Type the code from your authenticator app to carry on.' : ''}
            </Text>
            {factorId ? (
              <FormField label="6-digit code" error={error ?? undefined}>
                <TextField value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" placeholder="123456" accessibilityLabel="Authenticator code" />
              </FormField>
            ) : null}
            <Button label="Unlock" onPress={unlock} disabled={!!factorId && code.length !== 6} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cover: { flex: 1, backgroundColor: C.background },
  backdrop: { flex: 1, backgroundColor: C.overlay, alignItems: 'center', justifyContent: 'center', padding: Spacing.four },
  box: { width: '100%', maxWidth: 420, gap: Spacing.three, backgroundColor: C.surface, borderRadius: Radius.large, padding: Spacing.four },
  title: { color: C.text, fontSize: 18, fontWeight: '700' },
  text: { color: C.text, fontSize: 15, lineHeight: 22 },
});
