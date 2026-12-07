// "Delete Account": a red text button under "Log Out" on the More page (owners
// and employees, all six systems). It asks twice before anything happens:
//   1. "Before you delete": what happens, the billing rule, a reminder to keep
//      the records the law requires, "Export my data" (owners: the Accountant
//      export; workers: their payslips or invoices) and links to the Terms and
//      Privacy Policy. Then Continue / Cancel.
//   2. type DELETE to confirm
// Then the delete-account Edge Function deletes everything on the server. If it
// works they're logged out and see "Your account has been deleted." on the
// welcome screen; if anything fails nothing is deleted, they stay logged in,
// and the reason is shown.
import { useState } from 'react';
import { router as expoRouter } from 'expo-router';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider } from '@/components/keyboard/keyboard-aware';
import { BILLING_SUMMARY } from '@/constants/legal';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useCurrentEmployee } from '@/data/current-employee';
import { isContractor } from '@/data/employees';
import { deleteMyAccount } from '@/lib/auth';
import { router } from '@/lib/nav';

const TITLE = 'Delete your account?';
const MESSAGE = {
  owner:
    "Your account and all your business information will be permanently deleted straight away, including your workers' accounts with your business. No more payments will be taken. This can't be undone.",
  employee: 'Your account and all your information will be permanently deleted. This can’t be undone.',
} as const;

export function DeleteAccountButton({ audience }: { audience: 'owner' | 'employee' }) {
  const [step, setStep] = useState<'closed' | 'before' | 'typing'>('closed');

  return (
    <>
      <Pressable onPress={() => setStep('before')} accessibilityRole="button" accessibilityLabel="Delete Account" hitSlop={8} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>Delete Account</Text>
      </Pressable>
      <BeforeYouDeleteSheet audience={audience} visible={step === 'before'} onClose={() => setStep('closed')} onContinue={() => setStep('typing')} />
      <TypeDeleteSheet visible={step === 'typing'} onClose={() => setStep('closed')} />
    </>
  );
}

/** Step 1: what happens, export first, and the terms. */
function BeforeYouDeleteSheet({ audience, visible, onClose, onContinue }: { audience: 'owner' | 'employee'; visible: boolean; onClose: () => void; onContinue: () => void }) {
  const insets = useSafeAreaInsets();
  const me = useCurrentEmployee();
  const contractor = isContractor(me);
  const owner = audience === 'owner';

  function exportData() {
    onClose();
    // Owners: payroll, payslips, invoices, GST and tax records for the accountant. Workers: their payslips (or paid invoices).
    router.push((owner ? '/accountant-export' : contractor ? '/paid' : '/payslips') as never);
  }
  function openLegal(doc: 'owner_terms' | 'worker_terms' | 'privacy') {
    onClose();
    expoRouter.push({ pathname: '/legal/[doc]', params: { doc } });
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, styles.tall, { paddingBottom: insets.bottom + Spacing.three }]}>
        <ScrollView contentContainerStyle={styles.sheetContent}>
          <Text style={styles.title} accessibilityRole="header">
            {TITLE}
          </Text>
          <Text style={styles.body}>{MESSAGE[audience]}</Text>
          {owner ? (
            <>
              <View style={styles.box}>
                <Text style={styles.boxTitle}>Export your records first</Text>
                <Text style={styles.body}>
                  Download your payroll, payslips, invoices, GST and tax records before you delete. The law requires you to keep many of them for 5 to 7 years, and once your account is deleted we can’t get them back.
                </Text>
              </View>
              <Text style={styles.small}>{BILLING_SUMMARY} Deleting your account here deletes it now instead.</Text>
            </>
          ) : (
            <View style={styles.box}>
              <Text style={styles.boxTitle}>Keep your records</Text>
              <Text style={styles.body}>Download your {contractor ? 'invoices' : 'payslips'} before you delete. Your employer may still keep the records the law says they must.</Text>
            </View>
          )}
          <Pressable onPress={exportData} accessibilityRole="button" style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
            <Text style={styles.secondaryText}>Export my data</Text>
          </Pressable>
          <Text style={styles.small}>
            See the{' '}
            <Text style={styles.link} onPress={() => openLegal(owner ? 'owner_terms' : 'worker_terms')} accessibilityRole="link">
              {owner ? 'Terms of Service' : 'Worker Terms'}
            </Text>{' '}
            and{' '}
            <Text style={styles.link} onPress={() => openLegal('privacy')} accessibilityRole="link">
              Privacy Policy
            </Text>
            .
          </Text>
          <Pressable onPress={onContinue} accessibilityRole="button" style={({ pressed }) => [styles.danger, pressed && styles.pressed]}>
            <Text style={styles.dangerText}>Continue to delete</Text>
          </Pressable>
          <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

/** Step 2: type DELETE, then it's deleted. */
function TypeDeleteSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = text.trim().toUpperCase() === 'DELETE';

  function close() {
    if (busy) return;
    setText('');
    setError(null);
    onClose();
  }

  async function confirm() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const problem = await deleteMyAccount();
    setBusy(false);
    if (problem) {
      // Nothing was deleted: they stay logged in.
      setError(problem);
      return;
    }
    setText('');
    onClose();
    expoRouter.replace({ pathname: '/', params: { deleted: '1' } });
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <KeyboardAvoider>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <Text style={styles.title}>Type DELETE to confirm</Text>
          <Text style={styles.body}>This permanently deletes your account. It can’t be undone.</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="DELETE"
            placeholderTextColor={C.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            editable={!busy}
            accessibilityLabel="Type DELETE to confirm"
            style={styles.input}
          />
          {error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <Pressable
            onPress={confirm}
            disabled={!ready || busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready || busy }}
            style={({ pressed }) => [styles.danger, (!ready || busy) && styles.disabled, pressed && styles.pressed]}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.dangerText}>Delete Account</Text>}
          </Pressable>
          <Pressable onPress={close} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          {busy && <Text style={styles.body}>Deleting your account… please keep the app open.</Text>}
        </View>
      </KeyboardAvoider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
  button: { alignSelf: 'center', paddingVertical: Spacing.three - 4, paddingHorizontal: Spacing.three },
  buttonText: { color: C.danger, fontSize: 16, fontWeight: '600' },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { gap: Spacing.three - 4, padding: Spacing.three, borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  title: { color: C.text, fontSize: 20, fontWeight: '700' },
  body: { color: C.textSecondary, fontSize: 15, lineHeight: 21 },
  input: {
    minHeight: 50,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.inputBorder,
    backgroundColor: C.surface,
    color: C.text,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 2,
  },
  error: { color: C.danger, fontSize: 15, fontWeight: '600' },
  danger: { minHeight: 52, borderRadius: Radius.medium, alignItems: 'center', justifyContent: 'center', backgroundColor: C.danger },
  dangerText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  cancel: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: C.text, fontSize: 16, fontWeight: '600' },
  tall: { maxHeight: '88%' },
  sheetContent: { gap: Spacing.three - 4 },
  box: { gap: 4, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.warningSoft },
  boxTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  small: { color: C.textSecondary, fontSize: 13, lineHeight: 19 },
  link: { color: C.accent, fontWeight: '600', textDecorationLine: 'underline' },
  secondary: { minHeight: 48, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: C.text, fontSize: 16, fontWeight: '700' },
});
