import { useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { type EmployeeStepProps, type PickedDocument } from '@/components/employee-signup/types';
import { useNativePicker } from '@/components/pickers/use-native-picker';
import { Button, Field, fieldStyles, Icon, Input, SignupColors as C } from '@/components/signup/fields';
import { INSURANCE_TYPES } from '@/data/contractors';
import { formatShortDate } from '@/data/employee-roster';
import { MAX_DOCUMENT_BYTES, QUALIFICATION_TYPES } from '@/data/qualifications';
import { newId } from '@/lib/ids';

const SUGGESTED_QUALIFICATIONS = QUALIFICATION_TYPES.filter((q) => q !== 'Other');

const PICKER_THEME = {
  sheet: C.card,
  border: C.border,
  text: C.text,
  muted: C.textSecondary,
  accent: C.primary,
  dark: false,
};

export function StepAdditional({ data, update, onNext, nextLabel }: EmployeeStepProps) {
  const [tried, setTried] = useState(false);
  // Super and the TFN have their own step for employees of Australian businesses.
  // Contractors are paid by invoice, so they're never asked for a TFN or super.
  const contractor = data.employmentType === 'Contractor';
  const errors = {
    emergencyName: !data.emergencyName.trim() && 'Enter an emergency contact name.',
    emergencyPhone: data.emergencyPhone.replace(/\D/g, '').length < 8 && 'Enter a valid emergency contact phone.',
  };

  return (
    <>
      <Field label="Emergency contact name" error={tried && errors.emergencyName}>
        <Input
          value={data.emergencyName}
          onChangeText={(emergencyName) => update({ emergencyName })}
          placeholder="e.g. Sam Smith"
          autoCapitalize="words"
          accessibilityLabel="Emergency contact name"
          icon={{ ios: 'person.2', android: 'group', web: 'group' }}
          hasError={tried && !!errors.emergencyName}
        />
      </Field>
      <Field label="Emergency contact phone" error={tried && errors.emergencyPhone}>
        <Input
          value={data.emergencyPhone}
          onChangeText={(t) => update({ emergencyPhone: t.replace(/[^\d+ ]/g, '') })}
          placeholder="04xx xxx xxx"
          keyboardType="phone-pad"
          accessibilityLabel="Emergency contact phone"
          icon={{ ios: 'phone', android: 'call', web: 'call' }}
          hasError={tried && !!errors.emergencyPhone}
        />
      </Field>

      <QualificationsField data={data} update={update} contractor={contractor} />
      {contractor && <InsuranceField data={data} update={update} />}

      <Button
        label={nextLabel}
        arrow
        onPress={() => {
          setTried(true);
          if (!Object.values(errors).some(Boolean)) onNext();
        }}
      />
    </>
  );
}

/** Licences, tickets and certificates: name, (contractors) licence number, expiry date and an optional photo/PDF. */
function QualificationsField({ data, update, contractor }: Pick<EmployeeStepProps, 'data' | 'update'> & { contractor: boolean }) {
  const [name, setName] = useState('');
  const [licenceNumber, setLicenceNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState<Date | null>(null);
  const [file, setFile] = useState<PickedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const expiryPicker = useNativePicker({
    mode: 'date',
    value: expiryDate ?? new Date(),
    onChange: setExpiryDate,
    title: 'Expiry date',
    theme: PICKER_THEME,
  });

  async function pickFile() {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
    if (result.canceled) return;
    const asset = result.assets[0];
    if ((asset.size ?? 0) > MAX_DOCUMENT_BYTES) {
      setError('That file is larger than 10MB. Please choose a smaller one.');
      return;
    }
    setFile({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? '', size: asset.size ?? 0 });
  }

  function add() {
    if (!name.trim()) {
      setError('Enter the name of the qualification, e.g. White Card.');
      return;
    }
    update({ qualifications: [...data.qualifications, { id: newId(), name: name.trim(), licenceNumber: licenceNumber.trim(), expiryDate, file }] });
    setName('');
    setLicenceNumber('');
    setExpiryDate(null);
    setFile(null);
    setError(null);
  }

  return (
    <Field
      label={contractor ? 'Licences' : 'Qualifications, licences & tickets'}
      optional
      hint={contractor ? 'Add each licence you hold. You can add, renew or update them later in your Profile.' : undefined}
      error={error ?? undefined}>
      {data.qualifications.length > 0 && (
        <View style={fieldStyles.card}>
          {data.qualifications.map((q, i) => (
            <View key={q.id} style={[styles.docRow, i > 0 && styles.divider]}>
              <View style={styles.docIcon}>
                <Icon name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} color={C.done} size={18} />
              </View>
              <View style={fieldStyles.flex}>
                <Text style={styles.docKind}>{q.name}</Text>
                <Text style={styles.docName} numberOfLines={1}>
                  {[q.licenceNumber && `No. ${q.licenceNumber}`, q.expiryDate ? `Expires ${formatShortDate(q.expiryDate)}` : 'No expiry', q.file?.name]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Pressable
                onPress={() => update({ qualifications: data.qualifications.filter((x) => x.id !== q.id) })}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${q.name}`}
                hitSlop={8}>
                <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.muted} size={20} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <View style={fieldStyles.card}>
        <View style={styles.chips}>
          {SUGGESTED_QUALIFICATIONS.slice(0, 6).map((q) => (
            <Pressable
              key={q}
              onPress={() => setName(q)}
              accessibilityRole="button"
              style={[styles.chip, name === q && styles.chipSelected]}>
              <Text style={[styles.chipText, name === q && styles.chipTextSelected]}>{q}</Text>
            </Pressable>
          ))}
        </View>
        <Input
          value={name}
          onChangeText={setName}
          placeholder={contractor ? 'Licence name or type, e.g. Electrical Licence' : 'Qualification name, e.g. Forklift Licence'}
          autoCapitalize="words"
          accessibilityLabel={contractor ? 'Licence name or type' : 'Qualification name'}
        />
        {contractor && (
          <Input
            value={licenceNumber}
            onChangeText={setLicenceNumber}
            placeholder="Licence number"
            autoCapitalize="characters"
            accessibilityLabel="Licence number"
          />
        )}
        <View style={styles.dateBox}>
          <Pressable onPress={expiryPicker.open} accessibilityRole="button" accessibilityLabel="Expiry date" style={styles.dateButton}>
            <Icon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} color={C.muted} size={16} />
            <Text style={[styles.dateText, !expiryDate && styles.placeholder]}>
              {expiryDate ? `Expires ${formatShortDate(expiryDate)}` : 'Expiry date (leave blank if none)'}
            </Text>
          </Pressable>
          {expiryDate && (
            <Pressable onPress={() => setExpiryDate(null)} accessibilityRole="button" accessibilityLabel="Clear expiry date" hitSlop={8}>
              <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.muted} size={18} />
            </Pressable>
          )}
        </View>
        {expiryPicker.element}
        <View style={styles.docRow}>
          <Text style={[styles.docName, fieldStyles.flex]} numberOfLines={1}>
            {file ? file.name : 'Photo or PDF (optional, up to 10MB)'}
          </Text>
          {file ? (
            <Pressable onPress={() => setFile(null)} accessibilityRole="button" accessibilityLabel="Remove file" hitSlop={8}>
              <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.muted} size={20} />
            </Pressable>
          ) : (
            <Pressable
              onPress={pickFile}
              accessibilityRole="button"
              accessibilityLabel="Attach a photo or PDF"
              style={({ pressed }) => [styles.uploadButton, pressed && styles.pressed]}>
              <Text style={styles.uploadText}>Attach file</Text>
            </Pressable>
          )}
        </View>
        <Pressable onPress={add} accessibilityRole="button" style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
          <Icon name={{ ios: 'plus', android: 'add', web: 'add' }} color={C.onPrimary} size={16} />
          <Text style={styles.addText}>{contractor ? 'Add licence' : 'Add qualification'}</Text>
        </Pressable>
      </View>
    </Field>
  );
}

/** Contractors' insurance (e.g. public liability): type, provider, policy number, expiry date and a file. */
function InsuranceField({ data, update }: Pick<EmployeeStepProps, 'data' | 'update'>) {
  const [kind, setKind] = useState<string>(INSURANCE_TYPES[0]);
  const [provider, setProvider] = useState('');
  const [policyNumber, setPolicyNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState<Date | null>(null);
  const [file, setFile] = useState<PickedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const expiryPicker = useNativePicker({
    mode: 'date',
    value: expiryDate ?? new Date(),
    onChange: setExpiryDate,
    title: 'Expiry date',
    theme: PICKER_THEME,
  });

  async function pickFile() {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
    if (result.canceled) return;
    const asset = result.assets[0];
    if ((asset.size ?? 0) > MAX_DOCUMENT_BYTES) {
      setError('That file is larger than 10MB. Please choose a smaller one.');
      return;
    }
    setFile({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? '', size: asset.size ?? 0 });
  }

  function add() {
    if (!provider.trim()) {
      setError('Enter your insurance provider, e.g. QBE.');
      return;
    }
    update({
      insurance: [...data.insurance, { id: newId(), kind, provider: provider.trim(), policyNumber: policyNumber.trim(), expiryDate, file }],
    });
    setProvider('');
    setPolicyNumber('');
    setExpiryDate(null);
    setFile(null);
    setError(null);
  }

  return (
    <Field label="Insurance" optional hint="For example public liability. You can add or renew it later in your Profile." error={error ?? undefined}>
      {data.insurance.length > 0 && (
        <View style={fieldStyles.card}>
          {data.insurance.map((ins, i) => (
            <View key={ins.id} style={[styles.docRow, i > 0 && styles.divider]}>
              <View style={styles.docIcon}>
                <Icon name={{ ios: 'checkmark.shield.fill', android: 'verified_user', web: 'verified_user' }} color={C.done} size={18} />
              </View>
              <View style={fieldStyles.flex}>
                <Text style={styles.docKind}>{ins.kind}</Text>
                <Text style={styles.docName} numberOfLines={1}>
                  {[ins.provider, ins.policyNumber && `Policy ${ins.policyNumber}`, ins.expiryDate ? `Expires ${formatShortDate(ins.expiryDate)}` : 'No expiry', ins.file?.name]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Pressable
                onPress={() => update({ insurance: data.insurance.filter((x) => x.id !== ins.id) })}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${ins.kind}`}
                hitSlop={8}>
                <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.muted} size={20} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <View style={fieldStyles.card}>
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
        <Input value={provider} onChangeText={setProvider} placeholder="Insurance provider, e.g. QBE" autoCapitalize="words" accessibilityLabel="Insurance provider" />
        <Input value={policyNumber} onChangeText={setPolicyNumber} placeholder="Policy number" autoCapitalize="characters" accessibilityLabel="Policy number" />
        <View style={styles.dateBox}>
          <Pressable onPress={expiryPicker.open} accessibilityRole="button" accessibilityLabel="Insurance expiry date" style={styles.dateButton}>
            <Icon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} color={C.muted} size={16} />
            <Text style={[styles.dateText, !expiryDate && styles.placeholder]}>
              {expiryDate ? `Expires ${formatShortDate(expiryDate)}` : 'Expiry date'}
            </Text>
          </Pressable>
          {expiryDate && (
            <Pressable onPress={() => setExpiryDate(null)} accessibilityRole="button" accessibilityLabel="Clear expiry date" hitSlop={8}>
              <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.muted} size={18} />
            </Pressable>
          )}
        </View>
        {expiryPicker.element}
        <View style={styles.docRow}>
          <Text style={[styles.docName, fieldStyles.flex]} numberOfLines={1}>
            {file ? file.name : 'Certificate of currency: photo or PDF (optional, up to 10MB)'}
          </Text>
          {file ? (
            <Pressable onPress={() => setFile(null)} accessibilityRole="button" accessibilityLabel="Remove file" hitSlop={8}>
              <Icon name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }} color={C.muted} size={20} />
            </Pressable>
          ) : (
            <Pressable
              onPress={pickFile}
              accessibilityRole="button"
              accessibilityLabel="Attach a photo or PDF of your insurance"
              style={({ pressed }) => [styles.uploadButton, pressed && styles.pressed]}>
              <Text style={styles.uploadText}>Attach file</Text>
            </Pressable>
          )}
        </View>
        <Pressable onPress={add} accessibilityRole="button" style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
          <Icon name={{ ios: 'plus', android: 'add', web: 'add' }} color={C.onPrimary} size={16} />
          <Text style={styles.addText}>Add insurance</Text>
        </Pressable>
      </View>
    </Field>
  );
}

const styles = StyleSheet.create({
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
  dateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 50,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  dateButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    alignSelf: 'stretch',
  },
  dateText: {
    flex: 1,
    color: C.text,
    fontSize: 16,
  },
  placeholder: {
    color: C.muted,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: C.primary,
  },
  addText: {
    color: C.onPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  docRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 4,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingTop: 12,
  },
  docIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.track,
  },
  docKind: {
    color: C.text,
    fontSize: 15,
    fontWeight: '600',
  },
  docName: {
    color: C.textSecondary,
    fontSize: 13,
  },
  uploadButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.primary,
  },
  uploadText: {
    color: C.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.7,
  },
});
