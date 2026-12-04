// "Delete Account": a red text button under "Log Out" on the More page (owners
// and employees, all five systems). It asks twice before anything happens:
//   1. "Delete your account?" with Cancel / Delete Account
//   2. type DELETE to confirm
// Then the delete-account Edge Function deletes everything on the server. If it
// works they're logged out and see "Your account has been deleted." on the
// welcome screen; if anything fails nothing is deleted, they stay logged in,
// and the reason is shown.
import { useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoider } from '@/components/keyboard/keyboard-aware';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { deleteMyAccount } from '@/lib/auth';

const TITLE = 'Delete your account?';
const MESSAGE = {
  owner:
    "Your account and all your business information will be permanently deleted. You've already paid for this month, so no more payments will be taken after this month. This can't be undone.",
  employee: 'Your account and all your information will be permanently deleted. This can’t be undone.',
} as const;

export function DeleteAccountButton({ audience }: { audience: 'owner' | 'employee' }) {
  const [typing, setTyping] = useState(false);

  function ask() {
    // Step 1: "Delete your account?"
    if (Platform.OS === 'web') {
      if (window.confirm(`${TITLE}\n\n${MESSAGE[audience]}`)) setTyping(true);
      return;
    }
    Alert.alert(TITLE, MESSAGE[audience], [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete Account', style: 'destructive', onPress: () => setTyping(true) },
    ]);
  }

  return (
    <>
      <Pressable onPress={ask} accessibilityRole="button" accessibilityLabel="Delete Account" hitSlop={8} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>Delete Account</Text>
      </Pressable>
      <TypeDeleteSheet visible={typing} onClose={() => setTyping(false)} />
    </>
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
    router.replace({ pathname: '/', params: { deleted: '1' } });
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
});
