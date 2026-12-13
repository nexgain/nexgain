import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { suggestRoles } from '@/components/employee-signup/roles';
import { asksAboutAbn, formatAbnInput, WORKER_TYPE_HINT, workerTypesFor, type EmployeeStepProps } from '@/components/employee-signup/types';
import { useNativePicker } from '@/components/pickers/use-native-picker';
import { Button, Field, Icon, Input, SignupColors as C } from '@/components/signup/fields';
import { formatShortDate } from '@/data/employee-roster';
import { AGENT_PAY_TYPES, AGENT_ROLES, commissionOnlyProblem, PAY_TYPE_HELP, PAY_TYPE_LABEL, STAFF_PAY_TYPES, workerGroupOf } from '@/systems/realestate/data/realestate';

const PICKER_THEME = {
  sheet: C.card,
  border: C.border,
  text: C.text,
  muted: C.textSecondary,
  accent: C.primary,
  dark: false,
};

export function StepPersonal({ data, update, onNext, nextLabel }: EmployeeStepProps) {
  const [tried, setTried] = useState(false);
  // NexGain Real Estate agencies: agent roles and "How are you paid?" (Australian real estate pay arrangements).
  const realEstate = data.business?.systemType === 'realestate';
  // NexGain Delivery & Logistics: contractors are called subcontractors (their own ABN, invoiced weekly).
  const delivery = data.business?.systemType === 'delivery';
  const agentChoice = !!data.rePayType && workerGroupOf(data.rePayType) === 'agent';
  const roles = realEstate ? [...AGENT_ROLES] : suggestRoles(data.business?.industry ?? null, data.business?.industryCategory ?? null);
  const today = new Date();
  const dobPicker = useNativePicker({
    mode: 'date',
    value: data.dateOfBirth ?? new Date(today.getFullYear() - 25, 0, 1),
    onChange: (dateOfBirth) => update({ dateOfBirth }),
    title: 'Date of birth',
    theme: PICKER_THEME,
    maximumDate: today,
  });

  const phoneDigits = data.phone.replace(/\D/g, '');
  const contractor = data.employmentType === 'Contractor';
  // NexGain Bookings chair renters and commission workers: "Are you working under an ABN?"
  const abnQuestion = asksAboutAbn(data.employmentType);
  const errors = {
    fullName: !data.fullName.trim() && 'Enter your full name.',
    phone: phoneDigits.length < 8 && 'Enter a valid phone number.',
    dateOfBirth: !data.dateOfBirth && 'Choose your date of birth.',
    position: !data.position.trim() && 'Choose or type your position.',
    employmentType: !data.employmentType && 'Choose your employment type.',
    rePayType:
      realEstate &&
      ((!data.rePayType && 'Choose how you work with the agency.') ||
        // Commission only: 21 or over, 12+ months' sales experience and a licence number.
        (data.rePayType === 'commission' &&
          (commissionOnlyProblem({ dateOfBirth: data.dateOfBirth, experienceMonths: data.reExperience.trim() ? Number(data.reExperience) : null, licenceNumber: data.reLicence }) ?? false))),
    reLicence: realEstate && agentChoice && !data.reLicence.trim() && 'Enter your licence or registration certificate number.',
    reSplit: realEstate && agentChoice && data.reSplit.trim() !== '' && !(Number(data.reSplit) >= 0 && Number(data.reSplit) <= 100) && 'Your share is a % from 0 to 100, e.g. 60.',
    // Only asked of contractors.
    abn: (contractor || (abnQuestion && data.hasAbn === true)) && data.abn.replace(/\D/g, '').length !== 11 && 'Enter your 11-digit ABN (numbers only).',
    hasAbn: abnQuestion && data.hasAbn === null && 'Choose Yes or No.',
    gstRegistered: contractor && data.gstRegistered === null && 'Tell us if you’re registered for GST.',
  };

  return (
    <>
      <Field label="Full name" error={tried && errors.fullName}>
        <Input
          value={data.fullName}
          onChangeText={(fullName) => update({ fullName })}
          autoCapitalize="words"
          accessibilityLabel="Full name"
          icon={{ ios: 'person', android: 'person', web: 'person' }}
          hasError={tried && !!errors.fullName}
        />
      </Field>
      <Field label="Phone number" error={tried && errors.phone}>
        <Input
          value={data.phone}
          onChangeText={(phone) => update({ phone: phone.replace(/[^\d+ ]/g, '') })}
          placeholder="04xx xxx xxx"
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          accessibilityLabel="Phone number"
          icon={{ ios: 'phone', android: 'call', web: 'call' }}
          hasError={tried && !!errors.phone}
        />
      </Field>
      <Field label="Date of birth" error={tried && errors.dateOfBirth}>
        <Pressable
          onPress={dobPicker.open}
          accessibilityRole="button"
          accessibilityLabel="Date of birth"
          style={[styles.dateBox, tried && !!errors.dateOfBirth && styles.dateBoxError]}>
          <Icon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} color={C.muted} size={16} />
          <Text style={[styles.dateText, !data.dateOfBirth && styles.placeholder]}>
            {data.dateOfBirth ? formatShortDate(data.dateOfBirth) : 'Select your date of birth'}
          </Text>
        </Pressable>
        {dobPicker.element}
      </Field>
      <Field label="Address" optional>
        <Input
          value={data.address}
          onChangeText={(address) => update({ address })}
          placeholder="Street, suburb, state, postcode"
          textContentType="fullStreetAddress"
          accessibilityLabel="Address"
          icon={{ ios: 'mappin.and.ellipse', android: 'location_on', web: 'location_on' }}
        />
      </Field>

      <Field label="Position / Role" error={tried && errors.position} hint={`Suggested for ${data.business?.name ?? 'your business'}`}>
        <View style={styles.chips}>
          {roles.map((role) => {
            const selected = data.position.trim().toLowerCase() === role.toLowerCase();
            return (
              <Pressable
                key={role}
                onPress={() => update({ position: role })}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                style={[styles.chip, selected && styles.chipSelected]}>
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{role}</Text>
              </Pressable>
            );
          })}
        </View>
        <Input
          value={data.position}
          onChangeText={(position) => update({ position })}
          placeholder="Or type your own"
          autoCapitalize="words"
          accessibilityLabel="Position"
          hasError={tried && !!errors.position}
        />
      </Field>

      <Field label="Employment type" error={tried && errors.employmentType}>
        <View style={styles.types} accessibilityRole="radiogroup">
          {/* NexGain Bookings businesses also offer Commission and Chair renter. */}
          {workerTypesFor(data.business).map((type) => {
            const selected = data.employmentType === type;
            return (
              <Pressable
                key={type}
                // Real estate: a contractor is paid as an ABN contractor; an employee can't be.
                onPress={() =>
                  update({
                    employmentType: type,
                    ...(realEstate && type === 'Contractor' ? { rePayType: 'contractor' as const } : {}),
                    ...(realEstate && type !== 'Contractor' && data.rePayType === 'contractor' ? { rePayType: null } : {}),
                  })
                }
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                style={[styles.type, selected && styles.typeSelected]}>
                <Text style={[styles.typeText, selected && styles.typeTextSelected]}>{delivery && type === 'Contractor' ? 'Subcontractor' : type}</Text>
              </Pressable>
            );
          })}
        </View>
        {delivery && data.employmentType ? (
          <Text style={styles.typeHint}>
            {data.employmentType === 'Contractor'
              ? 'You have your own ABN. You’re paid per drop and send a weekly invoice (made for you automatically). No payroll or super.'
              : 'You’re paid by the hour through payroll, with tax and super.'}
          </Text>
        ) : data.employmentType && WORKER_TYPE_HINT[data.employmentType] ? (
          <Text style={styles.typeHint}>{WORKER_TYPE_HINT[data.employmentType]}</Text>
        ) : null}
      </Field>

      {realEstate && (
        <>
          <Field label="How do you work with this agency?" error={tried && errors.rePayType} hint="Your agency checks this and can change it later.">
            {[
              { title: 'Agents: you list and sell your own properties under the agency', types: AGENT_PAY_TYPES },
              { title: 'Staff: you work for the agency and don’t have your own listings', types: STAFF_PAY_TYPES },
            ].map((g) => (
              <View key={g.title} style={styles.payTypes} accessibilityRole="radiogroup" accessibilityLabel={g.title}>
                <Text style={styles.groupTitle}>{g.title}</Text>
                {g.types.map((p) => {
                  const selected = data.rePayType === p;
                  return (
                    <Pressable
                      key={p}
                      onPress={() =>
                        update({
                          rePayType: p,
                          // An ABN contractor signs up as a contractor (invoices, no payroll or super);
                          // a casual as casual. Choosing something else undoes it.
                          ...(p === 'contractor'
                            ? { employmentType: 'Contractor' as const }
                            : p === 'casual'
                              ? { employmentType: 'Casual' as const }
                              : data.employmentType === 'Contractor' || data.employmentType === 'Casual'
                                ? { employmentType: null }
                                : {}),
                        })
                      }
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      style={[styles.payType, selected && styles.typeSelected]}>
                      <Text style={[styles.payTypeTitle, selected && styles.typeTextSelected]}>{PAY_TYPE_LABEL[p]}</Text>
                      <Text style={[styles.typeHint, selected && styles.typeTextSelected]}>{PAY_TYPE_HELP[p]}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </Field>

          <Field label="Licence or registration certificate number" optional={!agentChoice} error={tried && errors.reLicence}>
            <Input
              value={data.reLicence}
              onChangeText={(reLicence) => update({ reLicence })}
              autoCapitalize="characters"
              accessibilityLabel="Licence or registration number"
              hasError={tried && !!errors.reLicence}
            />
          </Field>
          <Field label="Months of real estate sales experience" optional hint="e.g. 18 for a year and a half. 0 if you’re new.">
            <Input
              value={data.reExperience}
              onChangeText={(t) => update({ reExperience: t.replace(/\D/g, '').slice(0, 4) })}
              keyboardType="number-pad"
              accessibilityLabel="Months of sales experience"
            />
          </Field>
          {agentChoice && (
            <>
              <Field label="Your commission split (your %)" optional error={tried && errors.reSplit} hint="e.g. 60 for a 60/40 split. Your agency can change it.">
                <Input
                  value={data.reSplit}
                  onChangeText={(t) => update({ reSplit: t.replace(/[^\d.]/g, '').slice(0, 5) })}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Commission split percent"
                  hasError={tried && !!errors.reSplit}
                />
              </Field>
              {data.rePayType === 'retainer' || data.rePayType === 'salary_commission' ? (
                <Field label={data.rePayType === 'retainer' ? 'Retainer per week ($)' : 'Salary per year ($)'} optional hint="If you know it. Your agency can change it.">
                  <Input
                    value={data.reBasePay}
                    onChangeText={(t) => update({ reBasePay: t.replace(/[^\d.]/g, '').slice(0, 9) })}
                    keyboardType="decimal-pad"
                    accessibilityLabel={data.rePayType === 'retainer' ? 'Retainer per week' : 'Salary per year'}
                  />
                </Field>
              ) : null}
            </>
          )}
        </>
      )}

      {/* NexGain Bookings: the commission split the owner set (read only). */}
      {data.employmentType === 'Commission' && (
        <View style={styles.splitBox}>
          <Text style={styles.splitTitle}>
            {data.business?.commission?.workerPercent != null
              ? `Your commission: ${data.business.commission.workerPercent}% to you, ${Math.round((100 - data.business.commission.workerPercent) * 100) / 100}% to the shop`
              : 'Your commission split hasn’t been set by the shop owner yet.'}
          </Text>
          {data.business?.commission ? (
            <Text style={styles.typeHint}>
              {data.business.commission.collector === 'worker'
                ? 'You collect your clients’ payments and pay the shop its share.'
                : 'The shop collects your clients’ payments and pays you your share.'}
            </Text>
          ) : null}
          <Text style={styles.typeHint}>This is set by the shop owner. If it doesn’t match what you agreed, talk to the owner. They can update it.</Text>
        </View>
      )}

      {abnQuestion && (
        <>
          <Field label="Are you working under an ABN?" error={tried && errors.hasAbn}>
            <View style={styles.types} accessibilityRole="radiogroup">
              {([true, false] as const).map((value) => {
                const selected = data.hasAbn === value;
                return (
                  <Pressable
                    key={String(value)}
                    onPress={() => update({ hasAbn: value })}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Working under an ABN: ${value ? 'Yes' : 'No'}`}
                    style={[styles.type, selected && styles.typeSelected]}>
                    <Text style={[styles.typeText, selected && styles.typeTextSelected]}>{value ? 'Yes' : 'No'}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.typeHint}>
              Only choose Yes if you have your own ABN and run your own business (e.g. you rent a chair or work on commission as a contractor). If you choose No, you’ll be added as an employee and paid through the shop’s payroll, with tax and super taken care of.
            </Text>
            {data.employmentType === 'Chair renter' && data.hasAbn === false ? (
              <Text style={styles.abnNote}>Chair renters usually need an ABN. Check with the shop owner.</Text>
            ) : null}
          </Field>
          {data.hasAbn === true && (
            <Field label="ABN" error={tried && errors.abn} hint="Your Australian Business Number (11 digits).">
              <Input
                value={data.abn}
                onChangeText={(abn) => update({ abn: formatAbnInput(abn) })}
                placeholder="12 345 678 901"
                keyboardType="number-pad"
                accessibilityLabel="ABN"
                icon={{ ios: 'number', android: 'tag', web: 'tag' }}
                hasError={tried && !!errors.abn}
              />
            </Field>
          )}
        </>
      )}

      {contractor && (
        <>
          <Field label="Business name" optional hint="Your business or trading name, if you have one. Shown on your invoices.">
            <Input
              value={data.businessName}
              onChangeText={(businessName) => update({ businessName })}
              placeholder="e.g. Smith Electrical Pty Ltd"
              autoCapitalize="words"
              accessibilityLabel="Business name"
              icon={{ ios: 'building.2', android: 'business', web: 'business' }}
            />
          </Field>
          <Field label="ABN" error={tried && errors.abn} hint="Your Australian Business Number, shown on your invoices.">
            <Input
              value={data.abn}
              onChangeText={(abn) => update({ abn: formatAbnInput(abn) })}
              placeholder="12 345 678 901"
              keyboardType="number-pad"
              accessibilityLabel="ABN"
              icon={{ ios: 'number', android: 'tag', web: 'tag' }}
              hasError={tried && !!errors.abn}
            />
          </Field>
          <Field label="Registered for GST?" error={tried && errors.gstRegistered} hint="If yes, 10% GST is added to your invoices.">
            <View style={styles.types} accessibilityRole="radiogroup">
              {([true, false] as const).map((value) => {
                const selected = data.gstRegistered === value;
                return (
                  <Pressable
                    key={String(value)}
                    onPress={() => update({ gstRegistered: value })}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Registered for GST: ${value ? 'Yes' : 'No'}`}
                    style={[styles.type, selected && styles.typeSelected]}>
                    <Text style={[styles.typeText, selected && styles.typeTextSelected]}>{value ? 'Yes' : 'No'}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Field>
        </>
      )}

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

const styles = StyleSheet.create({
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
  dateBoxError: {
    borderColor: C.danger,
  },
  dateText: {
    color: C.text,
    fontSize: 16,
  },
  placeholder: {
    color: C.muted,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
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
    fontSize: 14,
    fontWeight: '600',
  },
  chipTextSelected: {
    color: C.primary,
  },
  types: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  type: {
    flexGrow: 1,
    flexBasis: '45%',
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  typeSelected: {
    borderColor: C.primary,
    backgroundColor: C.primarySoft,
  },
  typeText: {
    color: C.textSecondary,
    fontSize: 15,
    fontWeight: '600',
  },
  typeTextSelected: {
    color: C.primary,
  },
  payTypes: {
    gap: 8,
  },
  payType: {
    gap: 2,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  groupTitle: {
    color: C.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 6,
  },
  payTypeTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '600',
  },
  typeHint: {
    color: C.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 8,
  },
  splitBox: {
    gap: 2,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.primarySoft,
  },
  splitTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  abnNote: {
    color: C.warning ?? C.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    marginTop: 6,
  },
});
