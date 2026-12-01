// NexGain Hospitality: a change the AI offers to make, shown in the AI chat as
// a simple card: "Add Chicken Burger – $18.50?" with big Yes / No buttons.
// Nothing is saved until the owner taps Yes (see data/ai-actions.ts).
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { answerAction, type ActionCard } from '@/data/ai-chat';
import { performAction } from '@/systems/hospitality/data/ai-actions';

const TICK = { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } as const;
const CROSS = { ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' } as const;

export function AiActionCard({ messageId, action, done }: { messageId: string; action: ActionCard; done?: 'yes' | 'no' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function yes() {
    setBusy(true);
    setError(null);
    try {
      const result = await performAction(action);
      answerAction(messageId, action.id, 'yes', result);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Couldn’t save that. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.card, done === 'yes' && styles.cardDone]} accessibilityRole="summary">
      <Text style={styles.question}>{action.question}</Text>
      {action.details.map((d) => (
        <Text key={d} style={styles.detail}>
          {d}
        </Text>
      ))}
      {done ? (
        <View style={styles.doneRow}>
          <Icon name={done === 'yes' ? TICK : CROSS} color={done === 'yes' ? C.success : C.textSecondary} size={20} />
          <Text style={[styles.doneText, done === 'yes' && styles.doneYes]}>{done === 'yes' ? 'Saved' : 'Cancelled: nothing was changed'}</Text>
        </View>
      ) : (
        <>
          <View style={styles.buttons}>
            <Pressable
              onPress={yes}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={`Yes. ${action.question}`}
              style={({ pressed }) => [styles.button, styles.yes, (pressed || busy) && styles.pressed]}>
              <Text style={styles.yesText}>{busy ? 'Saving…' : 'Yes'}</Text>
            </Pressable>
            <Pressable
              onPress={() => answerAction(messageId, action.id, 'no', 'No problem, nothing was changed.')}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="No, cancel"
              style={({ pressed }) => [styles.button, styles.no, pressed && styles.pressed]}>
              <Text style={styles.noText}>No</Text>
            </Pressable>
          </View>
          {error && <Text style={styles.error}>{error}</Text>}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.large - 4, borderWidth: 1.5, borderColor: C.accent, backgroundColor: C.surface },
  cardDone: { borderColor: C.success },
  question: { color: C.text, fontSize: 19, fontWeight: '800' },
  detail: { color: C.textSecondary, fontSize: 15 },
  buttons: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.one },
  button: { flex: 1, minHeight: 54, borderRadius: Radius.medium, alignItems: 'center', justifyContent: 'center' },
  yes: { backgroundColor: C.accent },
  no: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  yesText: { color: C.onAccent, fontSize: 18, fontWeight: '800' },
  noText: { color: C.text, fontSize: 18, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  doneText: { color: C.textSecondary, fontSize: 16, fontWeight: '600' },
  doneYes: { color: C.success },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
});
