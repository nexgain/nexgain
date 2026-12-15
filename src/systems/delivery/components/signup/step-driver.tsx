// Worker sign-up, NexGain Delivery & Logistics only: "Driver details".
//   Driver's licence (number, class, expiry: needed to drive).
//   E-tag (for matching tolls to the driver).
//   Fuel card (optional): the whole number is sent once to the database, which
//   encrypts it straight away; only the last 4 digits can ever be shown.
// After joining, the owner sends their pay agreement and they accept it in the
// app (Today asks before they can clock in).
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { EmployeeStepProps } from '@/components/employee-signup/types';
import { useNativePicker } from '@/components/pickers/use-native-picker';
import { Button, Field, Icon, Input, Note, SignupColors as C, YesNo } from '@/components/signup/fields';
import { formatShortDate } from '@/data/employee-roster';

const PICKER_THEME = { sheet: C.card, border: C.border, text: C.text, muted: C.textSecondary, accent: C.primary, dark: false };

/** "4111 1111 1111 1111" while typing (digits only, groups of 4). */
const cardFormat = (t: string) => t.replace(/\D/g, '').slice(0, 19).replace(/(.{4})/g, '$1 ').trim();
/** "0828" -> "08/28". */
const expiryFormat = (t: string) => {
  const d = t.replace(/\D/g, '').slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
};

export function StepDriver({ data, update, onNext, nextLabel }: EmployeeStepProps) {
  const [tried, setTried] = useState(false);
  const [now] = useState(() => Date.now());
  const digits = data.dlFuelCardNumber.replace(/\D/g, '');
  const errors = {
    licence: !data.dlLicence.trim() && 'Enter your driver’s licence number.',
    expiry: (!data.dlLicenceExpiry ? 'Choose when your licence expires.' : data.dlLicenceExpiry.getTime() < now - 86_400_000 ? 'That licence has expired.' : false) as string | false,
    hasCard: data.dlHasFuelCard === null && 'Choose Yes or No.',
    card: data.dlHasFuelCard === true && (digits.length < 8 || digits.length > 19) && 'Enter the whole card number.',
  };
  const picker = useNativePicker({
    mode: 'date',
    value: data.dlLicenceExpiry ?? new Date(),
    onChange: (d) => update({ dlLicenceExpiry: d }),
    title: 'Licence expiry',
    theme: PICKER_THEME,
  });

  return (
    <>
      <Field label="Driver’s licence number" error={tried && errors.licence}>
        <Input
          value={data.dlLicence}
          onChangeText={(dlLicence) => update({ dlLicence })}
          placeholder="e.g. 091234567"
          autoCapitalize="characters"
          maxLength={30}
          accessibilityLabel="Driver's licence number"
          icon={{ ios: 'person.text.rectangle', android: 'badge', web: 'badge' }}
          hasError={tried && !!errors.licence}
        />
      </Field>
      <Field label="Licence class (optional)">
        <Input value={data.dlLicenceClass} onChangeText={(dlLicenceClass) => update({ dlLicenceClass })} placeholder="e.g. C, LR, MR" autoCapitalize="characters" maxLength={10} accessibilityLabel="Licence class" />
      </Field>
      <Field label="Licence expiry" error={tried && errors.expiry}>
        <Pressable onPress={picker.open} accessibilityRole="button" accessibilityLabel="Licence expiry" style={[styles.dateBox, tried && !!errors.expiry && styles.boxError]}>
          <Text style={[styles.dateText, !data.dlLicenceExpiry && styles.placeholder]}>{data.dlLicenceExpiry ? formatShortDate(data.dlLicenceExpiry) : 'Choose a date'}</Text>
          <Icon name={{ ios: 'calendar', android: 'calendar_month', web: 'calendar_month' }} color={C.textSecondary} size={16} />
        </Pressable>
        {picker.element}
      </Field>

      <Field label="E-tag provider (optional)" hint="Tolls on your tag are matched to you.">
        <Input value={data.dlEtagProvider} onChangeText={(dlEtagProvider) => update({ dlEtagProvider })} placeholder="e.g. Linkt" maxLength={40} accessibilityLabel="E-tag provider" />
      </Field>
      <Field label="E-tag number (optional)">
        <Input value={data.dlEtagNumber} onChangeText={(dlEtagNumber) => update({ dlEtagNumber })} maxLength={40} accessibilityLabel="E-tag number" />
      </Field>

      <Field label="Do you have a fuel card for this work?" error={tried && errors.hasCard}>
        <YesNo value={data.dlHasFuelCard === true} onChange={(v) => update({ dlHasFuelCard: v })} label="Fuel card" />
      </Field>
      {data.dlHasFuelCard === true && (
        <View style={styles.group}>
          <Field label="Card provider">
            <Input value={data.dlFuelProvider} onChangeText={(dlFuelProvider) => update({ dlFuelProvider })} placeholder="e.g. Shell Card, Ampol, Fuelcard" maxLength={40} accessibilityLabel="Fuel card provider" />
          </Field>
          <Field label="Card number" error={tried && errors.card} hint="Stored encrypted. Only the last 4 digits are ever shown.">
            <Input
              value={data.dlFuelCardNumber}
              onChangeText={(t) => update({ dlFuelCardNumber: cardFormat(t) })}
              placeholder="0000 0000 0000 0000"
              keyboardType="number-pad"
              autoComplete="off"
              accessibilityLabel="Fuel card number"
              icon={{ ios: 'creditcard', android: 'credit_card', web: 'credit_card' }}
              hasError={tried && !!errors.card}
            />
          </Field>
          <Field label="Expiry (optional)">
            <Input value={data.dlFuelExpiry} onChangeText={(t) => update({ dlFuelExpiry: expiryFormat(t) })} placeholder="MM/YY" keyboardType="number-pad" accessibilityLabel="Fuel card expiry" />
          </Field>
        </View>
      )}

      <Note>After you join, your employer sends your pay agreement. You’ll read it and accept it in the app before your first shift.</Note>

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
  group: { gap: 12 },
  dateBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.field },
  dateText: { color: C.text, fontSize: 15 },
  placeholder: { color: C.muted },
  boxError: { borderColor: C.danger },
});
