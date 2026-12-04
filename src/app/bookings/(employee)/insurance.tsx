import { useEffect, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { Redirect } from 'expo-router';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { DateField } from '@/systems/bookings/components/employee/date-field';
import { FormField } from '@/systems/bookings/components/employee/form-fields';
import { Card, Icon, IconBadge, type IconName } from '@/systems/bookings/components/employee/ui';
import { KeyboardAwareScrollView } from '@/components/keyboard/keyboard-aware';
import { EmployeeColors as C } from '@/constants/employee-theme';
import { Radius, Spacing } from '@/constants/theme';
import {
  deleteInsurance,
  expiryLabel,
  INSURANCE_TYPES,
  loadInsurance,
  saveInsurance,
  useInsurance,
  type ContractorInsurance,
} from '@/data/contractors';
import { useCurrentEmployee } from '@/data/current-employee';
import { formatShortDate } from '@/data/employee-roster';
import { isContractor } from '@/data/employees';
import { MAX_DOCUMENT_BYTES } from '@/data/qualifications';
import { fromDateKey, toDateKey } from '@/data/shifts';
import { useDesktopPageStyle } from '@/hooks/use-desktop';

const SHIELD_ICON: IconName = { ios: 'checkmark.shield.fill', android: 'verified_user', web: 'verified_user' };

type PickedFile = { uri: string; name: string; mimeType: string; size: number };

// Contractors only: their insurance (e.g. public liability). They can add,
// update or renew, and remove it; their owner sees it on the Contractors page.
export default function MyInsuranceScreen() {
  const desktopPage = useDesktopPageStyle('form');
  const me = useCurrentEmployee();
  const items = useInsurance(me?.id);
  const [loadError, setLoadError] = useState(false);
  // null = no form open; 'new' = adding; otherwise the policy being updated.
  const [editing, setEditing] = useState<ContractorInsurance | 'new' | null>(null);

  useEffect(() => {
    if (!me?.id || !isContractor(me)) return;
    loadInsurance(me.id)
      .then(() => setLoadError(false))
      .catch(() => setLoadError(true));
  }, [me]);

  if (me && !isContractor(me)) return <Redirect href="/bookings/home" />;

  return (
    <KeyboardAwareScrollView style={styles.screen} contentContainerStyle={[styles.content, desktopPage]} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
      <Text style={styles.description}>
        Keep your insurance up to date, such as public liability. Your employer can see it, and is reminded when it&apos;s about to expire.
      </Text>

      {loadError && <Text style={styles.error}>Couldn&apos;t load your insurance. Check your internet connection.</Text>}

      {editing ? (
        <InsuranceForm key={editing === 'new' ? 'new' : editing.id} existing={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      ) : (
        <Pressable
          onPress={() => setEditing('new')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Icon name={{ ios: 'plus', android: 'add', web: 'add' }} color={C.onPrimary} size={16} />
          <Text style={styles.primaryText}>Add Insurance</Text>
        </Pressable>
      )}

      {items === null ? (
        loadError ? null : <ActivityIndicator color={C.primary} />
      ) : items.length === 0 ? (
        <Card style={styles.emptyCard}>
          <IconBadge name={SHIELD_ICON} />
          <Text style={styles.emptyTitle}>No insurance added yet</Text>
          <Text style={styles.emptyBody}>Tap &ldquo;Add Insurance&rdquo; to add your public liability or other cover.</Text>
        </Card>
      ) : (
        items.map((item) => <InsuranceCard key={item.id} item={item} onEdit={() => setEditing(item)} />)
      )}
    </KeyboardAwareScrollView>
  );
}

function InsuranceCard({ item, onEdit }: { item: ContractorInsurance; onEdit: () => void }) {
  const warning = expiryLabel(item.expiryDate);
  const tone = warning?.tone === 'expired' ? { text: C.danger, bg: C.dangerSoft } : warning ? { text: C.warning, bg: C.warningSoft } : { text: C.success, bg: C.successSoft };

  function remove() {
    const go = () => deleteInsurance(item).catch(() => Alert.alert('Couldn’t remove it', 'Check your internet connection and try again.'));
    if (Platform.OS === 'web') {
      if (window.confirm(`Remove your ${item.kind} insurance?`)) go();
      return;
    }
    Alert.alert(`Remove your ${item.kind} insurance?`, undefined, [
      { text: 'Remove', style: 'destructive', onPress: go },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.name}>{item.kind}</Text>
      <Text style={styles.meta}>{[item.provider, item.policyNumber && `Policy ${item.policyNumber}`].filter(Boolean).join(' · ') || '—'}</Text>
      <Text style={styles.meta}>{item.expiryDate ? `Expires ${formatShortDate(fromDateKey(item.expiryDate))}` : 'No expiry date'}</Text>
      <View style={[styles.badge, { backgroundColor: tone.bg }]}>
        <Text style={[styles.badgeText, { color: tone.text }]}>{warning?.label ?? 'Current'}</Text>
      </View>
      <View style={styles.actions}>
        {item.document?.uri ? (
          <Pressable onPress={() => Linking.openURL(item.document!.uri!)} accessibilityRole="link" hitSlop={6}>
            <Text style={styles.link}>View file</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onEdit} accessibilityRole="button" hitSlop={6}>
          <Text style={styles.link}>Update or renew</Text>
        </Pressable>
        <Pressable onPress={remove} accessibilityRole="button" hitSlop={6}>
          <Text style={styles.danger}>Remove</Text>
        </Pressable>
      </View>
    </Card>
  );
}

function InsuranceForm({ existing, onDone }: { existing: ContractorInsurance | null; onDone: () => void }) {
  const me = useCurrentEmployee();
  const [kind, setKind] = useState(existing?.kind ?? INSURANCE_TYPES[0]);
  const [provider, setProvider] = useState(existing?.provider ?? '');
  const [policyNumber, setPolicyNumber] = useState(existing?.policyNumber ?? '');
  const [expiryDate, setExpiryDate] = useState<Date | null>(existing?.expiryDate ? fromDateKey(existing.expiryDate) : null);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function pickFile() {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'application/pdf'], copyToCacheDirectory: true });
    if (result.canceled) return;
    const asset = result.assets[0];
    if ((asset.size ?? 0) > MAX_DOCUMENT_BYTES) {
      setError('That file is larger than 10MB. Please choose a smaller one.');
      return;
    }
    setFile({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? '', size: asset.size ?? 0 });
  }

  async function save() {
    if (!me || saving) return;
    if (!provider.trim()) {
      setError('Enter your insurance provider, e.g. QBE.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveInsurance(
        me,
        { kind, provider, policyNumber, expiryDate: expiryDate ? toDateKey(expiryDate) : null, document: file },
        existing ?? undefined,
      );
      onDone();
    } catch {
      setError('Couldn’t save your insurance. Check your internet connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card style={styles.form}>
      <Text style={styles.name}>{existing ? 'Update insurance' : 'Add insurance'}</Text>
      <FormField label="Type">
        <View style={styles.chips}>
          {INSURANCE_TYPES.map((t) => (
            <Pressable
              key={t}
              onPress={() => setKind(t)}
              accessibilityRole="radio"
              accessibilityState={{ selected: kind === t }}
              style={[styles.chip, kind === t && styles.chipSelected]}>
              <Text style={[styles.chipText, kind === t && styles.chipTextSelected]}>{t}</Text>
            </Pressable>
          ))}
        </View>
      </FormField>
      <FormField label="Provider">
        <TextInput value={provider} onChangeText={setProvider} placeholder="e.g. QBE" placeholderTextColor={C.textMuted} style={styles.input} autoCapitalize="words" accessibilityLabel="Insurance provider" />
      </FormField>
      <FormField label="Policy Number">
        <TextInput value={policyNumber} onChangeText={setPolicyNumber} placeholder="e.g. PL-1234567" placeholderTextColor={C.textMuted} style={styles.input} autoCapitalize="characters" accessibilityLabel="Policy number" />
      </FormField>
      <FormField label="Expiry Date">
        <DateField label="Expiry Date" value={expiryDate} onChange={setExpiryDate} placeholder="Select date" clearable />
      </FormField>
      <FormField label={existing?.document ? 'Replace File (optional)' : 'Certificate of Currency (optional)'}>
        <View style={styles.fileRow}>
          <Text style={styles.meta} numberOfLines={1}>
            {file ? file.name : existing?.document ? `Current: ${existing.document.name}` : 'Photo or PDF, up to 10MB'}
          </Text>
          {file ? (
            <Pressable onPress={() => setFile(null)} accessibilityRole="button" accessibilityLabel="Remove file" hitSlop={8}>
              <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.textMuted} size={20} />
            </Pressable>
          ) : (
            <Pressable onPress={pickFile} accessibilityRole="button" style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
              <Text style={styles.link}>Choose file</Text>
            </Pressable>
          )}
        </View>
      </FormField>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.formButtons}>
        <Pressable onPress={onDone} accessibilityRole="button" style={({ pressed }) => [styles.secondaryButton, styles.flex, pressed && styles.pressed]}>
          <Text style={styles.link}>Cancel</Text>
        </Pressable>
        <Pressable onPress={save} disabled={saving} accessibilityRole="button" style={({ pressed }) => [styles.primaryButton, styles.flex, (pressed || saving) && styles.pressed]}>
          {saving ? <ActivityIndicator color={C.onPrimary} /> : <Text style={styles.primaryText}>Save</Text>}
        </Pressable>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: C.background,
  },
  content: {
    padding: Spacing.four - 4,
    gap: Spacing.three - 4,
  },
  description: {
    color: C.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    marginBottom: Spacing.two,
  },
  error: {
    color: C.danger,
    fontSize: 14,
  },
  pressed: {
    opacity: 0.7,
  },
  flex: {
    flex: 1,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: Spacing.three - 2,
    borderRadius: Radius.medium,
    backgroundColor: C.primary,
  },
  primaryText: {
    color: C.onPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  secondaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three - 4,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.primary,
  },
  emptyCard: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.five,
    paddingHorizontal: Spacing.four,
  },
  emptyTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  emptyBody: {
    color: C.textSecondary,
    fontSize: 14,
    textAlign: 'center',
  },
  card: {
    gap: 4,
    padding: Spacing.three,
    alignItems: 'flex-start',
  },
  form: {
    gap: Spacing.three - 4,
    padding: Spacing.three,
  },
  name: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  meta: {
    flexShrink: 1,
    color: C.textSecondary,
    fontSize: 13,
  },
  badge: {
    marginTop: 2,
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.three,
    marginTop: Spacing.two,
  },
  link: {
    color: C.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  danger: {
    color: C.danger,
    fontSize: 14,
    fontWeight: '600',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.card,
  },
  chipSelected: {
    borderColor: C.primary,
    backgroundColor: C.primarySoft,
  },
  chipText: {
    color: C.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  chipTextSelected: {
    color: C.primary,
  },
  input: {
    minHeight: 50,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    color: C.text,
    fontSize: 16,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  formButtons: {
    flexDirection: 'row',
    gap: Spacing.three - 4,
  },
});
