// NexGain E-commerce: small form pieces used across its screens (money and
// number boxes, choice chips, label / value rows, a pick-one sheet with
// search). Built on the owner kit's FormField / TextField.
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FormField, TextField } from '@/components/owner/form';
import { Icon } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

/** "12.50" -> 12.5; "" -> null; anything else -> NaN (shown as a problem). */
export function parseAmount(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
export const amountText = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : String(Math.round(n * 10000) / 10000));

/** A number box that keeps what's typed and reports a number (or null when empty). */
export function NumberField({
  label,
  value,
  onChange,
  placeholder,
  integer,
  hint,
}: {
  label: string;
  value: number | null;
  onChange: (n: number | null) => void;
  placeholder?: string;
  integer?: boolean;
  hint?: string;
}) {
  const [text, setText] = useState(amountText(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (parseAmount(text) !== value) setText(amountText(value));
  }
  const parsed = parseAmount(text);
  const bad = parsed !== null && (Number.isNaN(parsed) || (integer && !Number.isInteger(parsed)));
  return (
    <FormField label={label} error={bad ? (integer ? 'Enter a whole number.' : 'Enter a number.') : undefined}>
      <TextField
        value={text}
        onChangeText={(t) => {
          setText(t);
          const n = parseAmount(t);
          if (n === null || (!Number.isNaN(n) && (!integer || Number.isInteger(n)))) {
            setSeen(n);
            onChange(n);
          }
        }}
        keyboardType={integer ? 'number-pad' : 'decimal-pad'}
        placeholder={placeholder}
        accessibilityLabel={label}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </FormField>
  );
}

/** Choice chips: one (radio) or many. */
export function Chips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[];
  value: T | T[] | null;
  onChange: (v: T) => void;
}) {
  const on = (id: T) => (Array.isArray(value) ? value.includes(id) : value === id);
  return (
    <View style={styles.chips}>
      {options.map((o) => (
        <Pressable
          key={o.id}
          onPress={() => onChange(o.id)}
          accessibilityRole={Array.isArray(value) ? 'checkbox' : 'radio'}
          accessibilityState={Array.isArray(value) ? { checked: on(o.id) } : { selected: on(o.id) }}
          style={({ pressed }) => [styles.chip, on(o.id) && styles.chipOn, pressed && styles.pressed]}>
          <Text style={[styles.chipText, on(o.id) && styles.chipTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** "Label ......... value" on one line. */
export function InfoRow({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'good' | 'bad' | 'warn' }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.rowValue, strong && styles.strong, tone === 'good' && styles.good, tone === 'bad' && styles.bad, tone === 'warn' && styles.warn]}>
        {value}
      </Text>
    </View>
  );
}

export type PickOption = { id: string; label: string; detail?: string };

/** A box that opens a searchable list to pick one option. */
export function PickField({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose…',
  allowNone,
}: {
  label: string;
  value: string | null;
  options: PickOption[];
  onChange: (id: string | null) => void;
  placeholder?: string;
  allowNone?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.id === value);
  return (
    <FormField label={label}>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.box, pressed && styles.pressed]}>
        <Text style={[styles.boxText, !chosen && styles.placeholder]} numberOfLines={1}>
          {chosen?.label ?? (value === null && allowNone ? allowNone : placeholder)}
        </Text>
        <Icon name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }} color={C.textSecondary} size={14} />
      </Pressable>
      <PickSheet
        visible={open}
        title={label}
        options={allowNone ? [{ id: '', label: allowNone }, ...options] : options}
        onPick={(id) => {
          onChange(id === '' ? null : id);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </FormField>
  );
}

/** A bottom sheet listing options, with a search box when there are many. */
export function PickSheet({ visible, title, options, onPick, onClose }: { visible: boolean; title: string; options: PickOption[]; onPick: (id: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((o) => words.every((w) => `${o.label} ${o.detail ?? ''}`.toLowerCase().includes(w))).slice(0, 200);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.two }]}>
        <Text style={styles.sheetTitle}>{title}</Text>
        {options.length > 8 ? (
          <TextInput value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor={C.textSecondary} style={styles.search} accessibilityLabel="Search" autoCorrect={false} />
        ) : null}
        <ScrollView keyboardShouldPersistTaps="handled">
          {shown.map((o, i) => (
            <Pressable key={o.id || 'none'} onPress={() => onPick(o.id)} accessibilityRole="button" style={({ pressed }) => [styles.option, i > 0 && styles.divider, pressed && styles.pressed]}>
              <Text style={styles.optionText}>{o.label}</Text>
              {o.detail ? <Text style={styles.hint}>{o.detail}</Text> : null}
            </Pressable>
          ))}
          {shown.length === 0 ? <Text style={[styles.hint, styles.empty]}>Nothing matches.</Text> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  hint: { color: C.textSecondary, fontSize: 12, lineHeight: 17 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { minHeight: 36, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.accent },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: 3 },
  rowLabel: { flex: 1, color: C.textSecondary, fontSize: 14 },
  rowValue: { color: C.text, fontSize: 14, fontWeight: '600' },
  strong: { color: C.text, fontWeight: '800', fontSize: 15 },
  good: { color: C.success },
  bad: { color: C.danger },
  warn: { color: C.warning },
  box: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three - 2, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.inputBorder, backgroundColor: C.surface },
  boxText: { flex: 1, color: C.text, fontSize: 15 },
  placeholder: { color: C.textSecondary },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '80%', borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.surface, paddingHorizontal: Spacing.three, paddingTop: Spacing.three },
  sheetTitle: { color: C.text, fontSize: 18, fontWeight: '700', marginBottom: Spacing.two },
  search: { minHeight: 44, borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, paddingHorizontal: Spacing.three - 4, color: C.text, fontSize: 15, marginBottom: Spacing.two },
  option: { paddingVertical: Spacing.three - 4, minHeight: 48, justifyContent: 'center' },
  optionText: { color: C.text, fontSize: 16 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  empty: { paddingVertical: Spacing.three },
});
