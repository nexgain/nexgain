import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { employeeSteps, maskLast4, type EmployeeSignupData, type EmployeeStepId, asksAboutAbn } from '@/components/employee-signup/types';
import { Button, fieldStyles, SignupColors as C } from '@/components/signup/fields';
import { choiceText } from '@/data/employee-super';
import { AgreeCheckbox } from '@/components/legal/agree-checkbox';

export function StepReview({
  data,
  onEdit,
  onCreate,
  busy,
  agreed,
  onAgree,
}: {
  data: EmployeeSignupData;
  /** Ticked "I agree to the Worker Terms and Privacy Policy" (Create Account needs it). */
  agreed: boolean;
  onAgree: (agreed: boolean) => void;
  /** Jump back to a step to change something. */
  onEdit: (step: EmployeeStepId) => void;
  onCreate: () => void;
  busy: boolean;
}) {
  const asksSuper = employeeSteps(data).some((s) => s.id === 'super');
  const contractor = data.employmentType === 'Contractor';
  const rows: { label: string; value: string; step: EmployeeStepId }[] = [
    { label: 'Full name', value: data.fullName, step: 'personal' },
    { label: 'Email', value: data.email, step: 'account' },
    { label: 'Phone', value: data.phone, step: 'personal' },
    { label: 'Position', value: data.position, step: 'personal' },
    { label: 'Employment type', value: data.employmentType ?? '—', step: 'personal' },
    ...(contractor
      ? [
          { label: 'Business name', value: data.businessName.trim() || 'Not given', step: 'personal' as const },
          { label: 'ABN', value: data.abn, step: 'personal' as const },
          { label: 'Registered for GST', value: data.gstRegistered ? 'Yes' : 'No', step: 'personal' as const },
        ]
      : []),
    // NexGain Bookings chair renters and commission workers.
    ...(asksAboutAbn(data.employmentType)
      ? [{ label: 'Working under an ABN', value: data.hasAbn === null ? '—' : data.hasAbn ? `Yes · ${data.abn}` : 'No', step: 'personal' as const }]
      : []),
    { label: 'Bank account', value: maskLast4(data.iban.replace(/\D/g, '').slice(-4) || data.accountNumber), step: 'bank' },
    // Australian businesses only (see businessUsesSuper).
    ...(asksSuper
      ? [
          {
            label: 'Superannuation',
            value: data.superForm.choice ? choiceText(data.superForm.choice, data.superForm.fundName.trim() || null, '') : 'Not chosen',
            step: 'super' as const,
          },
        ]
      : []),
    {
      label: contractor ? 'Licences' : 'Qualifications',
      value: data.qualifications.map((q) => q.name).join(', ') || 'None added',
      step: 'additional',
    },
    ...(contractor
      ? [
          {
            label: 'Insurance',
            value: data.insurance.map((i) => [i.kind, i.provider].filter(Boolean).join(' – ')).join(', ') || 'None added',
            step: 'additional' as const,
          },
        ]
      : []),
    { label: 'Business', value: data.business?.name ?? '—', step: 'join' },
  ];

  return (
    <>
      <View style={fieldStyles.card}>
        {rows.map((row, i) => (
          <View key={row.label} style={[styles.row, i > 0 && styles.divider]}>
            <View style={fieldStyles.flex}>
              <Text style={styles.label}>{row.label}</Text>
              <Text style={styles.value}>{row.value || '—'}</Text>
            </View>
            <Pressable
              onPress={() => onEdit(row.step)}
              accessibilityRole="link"
              accessibilityLabel={`Edit ${row.label}`}
              hitSlop={8}>
              <Text style={styles.edit}>Edit</Text>
            </Pressable>
          </View>
        ))}
      </View>

      {busy ? (
        <View style={styles.busy}>
          <ActivityIndicator color={C.primary} />
          <Text style={styles.muted}>Creating your account and joining {data.business?.name}…</Text>
        </View>
      ) : (
        <>
          <AgreeCheckbox docs={['worker_terms', 'privacy']} checked={agreed} onChange={onAgree} />
          <Button label="Create Account" arrow onPress={onCreate} disabled={!agreed} />
          {!agreed ? <Text style={styles.terms}>Tick the box above to create your account.</Text> : null}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 2,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingTop: 12,
  },
  label: {
    color: C.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  value: {
    color: C.text,
    fontSize: 15,
    fontWeight: '600',
    marginTop: 2,
  },
  edit: {
    color: C.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  busy: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 52,
  },
  muted: {
    color: C.textSecondary,
    fontSize: 14,
  },
  terms: {
    color: C.muted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  termsLink: {
    color: C.primary,
    fontWeight: '600',
  },
});
