// Small building blocks for the STP screens, in NexGain's clean white style
// (the owner kit in src/components/owner, the same colours and spacing).
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Checkbox } from '@/components/owner/form';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

import { systemLink } from '@/components/leave/links';
import { router } from '@/lib/nav';

/** Opens an STP page in whichever system the business uses. */
export function openStp(path: string) {
  router.push(systemLink(path) as never);
}

/** A coloured note: info (blue), warning (amber), danger (red), success (green). */
export function Note({ tone = 'info', title, children, action }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: string; children?: ReactNode; action?: ReactNode }) {
  const t = TONES[tone];
  return (
    <View style={[styles.note, { backgroundColor: t.bg, borderColor: t.border }]} accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}>
      {title ? <Text style={styles.noteTitle}>{title}</Text> : null}
      {typeof children === 'string' ? <Text style={styles.noteText}>{children}</Text> : children}
      {action}
    </View>
  );
}

const TONES = {
  info: { bg: C.accentSoft, border: C.infoBorder },
  warning: { bg: C.warningSoft, border: C.warningBorder },
  danger: { bg: C.dangerSoft, border: C.dangerBorder },
  success: { bg: C.successSoft, border: C.successBorder },
} as const;

/** "Label ....... value" */
export function Row({ label, value, strong, last }: { label: string; value: string; strong?: boolean; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowDivider]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, strong && styles.strong]} selectable>
        {value}
      </Text>
    </View>
  );
}

/** A tappable choice (radio style). */
export function Choice({ label, hint, selected, onPress }: { label: string; hint?: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.choice, selected && styles.choiceOn, pressed && styles.pressed]}>
      <View style={[styles.radio, selected && styles.radioOn]}>{selected ? <View style={styles.radioDot} /> : null}</View>
      <View style={styles.flex}>
        <Text style={styles.choiceLabel}>{label}</Text>
        {hint ? <Text style={styles.muted}>{hint}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A tick box with a label. */
export function Tick({ label, checked, onPress }: { label: string; checked: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked }} style={({ pressed }) => [styles.tick, pressed && styles.pressed]}>
      <Checkbox checked={checked} />
      <Text style={[styles.flex, styles.tickText]}>{label}</Text>
    </Pressable>
  );
}

export const money = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const prettyDate = (key: string | null | undefined) => {
  if (!key) return '—';
  const [y, m, d] = key.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const stpStyles = StyleSheet.create({
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  text: { color: C.text, fontSize: 15, lineHeight: 22 },
  strong: { fontWeight: '700' },
  flex: { flex: 1 },
  gap: { gap: Spacing.two },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  link: { color: C.accent, fontSize: 15, fontWeight: '600' },
  big: { color: C.text, fontSize: 22, fontWeight: '700', letterSpacing: 1 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.two + 2 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});

const styles = StyleSheet.create({
  ...stpStyles,
  note: { gap: Spacing.one, padding: Spacing.three, borderRadius: Radius.medium, borderWidth: 1 },
  noteTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  noteText: { color: C.text, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three, paddingVertical: Spacing.two },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  rowLabel: { color: C.textSecondary, fontSize: 14, flexShrink: 1 },
  rowValue: { color: C.text, fontSize: 14, textAlign: 'right', flexShrink: 1 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4, padding: Spacing.three - 4, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  choiceOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  choiceLabel: { color: C.text, fontSize: 15, fontWeight: '600' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: C.inputBorder, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: C.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
  tick: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two + 2, paddingVertical: Spacing.two },
  tickText: { color: C.text, fontSize: 14, lineHeight: 20 },
});
