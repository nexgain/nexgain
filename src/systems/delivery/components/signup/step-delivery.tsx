// Owner sign-up step 4, NexGain Delivery & Logistics only (in place of
// "Services"): the depot address and the usual pay for drivers. These become
// the starting point for each driver's pay agreement (Drivers › Pay agreement),
// and can be changed any time in More › Settings.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Field, Input, Note, SignupColors as C } from '@/components/signup/fields';
import type { StepProps } from '@/components/signup/types';
import { parseAmount, parsePercentText } from '@/systems/delivery/data/numbers';

const FUEL: { id: 'business' | 'driver'; label: string }[] = [
  { id: 'business', label: 'The business' },
  { id: 'driver', label: 'The driver' },
];

export function StepDelivery({ data, update, onNext }: StepProps) {
  const [tried, setTried] = useState(false);
  const errors = {
    hourly: parseAmount(data.dlHourlyRate, 500) === null && 'Enter an hourly rate, e.g. 32.',
    drop: parseAmount(data.dlRatePerDrop, 100) === null && 'Enter a rate per drop, e.g. 2.50.',
    cut: parsePercentText(data.dlSubbieCut) === null && 'Enter a % from 0 to 100, e.g. 85.',
  };

  return (
    <>
      <Field label="Depot address (optional)" hint="Where vans load up. Used to start routes and for the live map.">
        <Input
          value={data.dlDepot}
          onChangeText={(dlDepot) => update({ dlDepot })}
          placeholder="e.g. 4 Freight Rd, Eagle Farm QLD"
          accessibilityLabel="Depot address"
          maxLength={200}
          icon={{ ios: 'mappin.and.ellipse', android: 'warehouse', web: 'warehouse' }}
        />
      </Field>

      <Field label="Employee drivers: usual hourly rate ($)" error={tried && errors.hourly} hint="Their hours go to payroll, with super and STP.">
        <Input
          value={data.dlHourlyRate}
          onChangeText={(dlHourlyRate) => update({ dlHourlyRate })}
          placeholder="e.g. 32"
          keyboardType="decimal-pad"
          accessibilityLabel="Hourly rate"
          icon={{ ios: 'dollarsign.circle', android: 'payments', web: 'payments' }}
          hasError={tried && !!errors.hourly}
        />
      </Field>

      <Field label="Subcontractors: usual rate per drop ($)" error={tried && errors.drop} hint="What a delivered parcel is worth, before the subbie's cut.">
        <Input
          value={data.dlRatePerDrop}
          onChangeText={(dlRatePerDrop) => update({ dlRatePerDrop })}
          placeholder="e.g. 2.50"
          keyboardType="decimal-pad"
          accessibilityLabel="Rate per drop"
          icon={{ ios: 'shippingbox', android: 'package_2', web: 'package_2' }}
          hasError={tried && !!errors.drop}
        />
      </Field>

      <Field label="Subcontractors: their cut (%)" error={tried && errors.cut} hint="Their weekly invoice is drops × rate × cut, minus tolls and fines.">
        <Input
          value={data.dlSubbieCut}
          onChangeText={(dlSubbieCut) => update({ dlSubbieCut })}
          placeholder="e.g. 85"
          keyboardType="decimal-pad"
          accessibilityLabel="Subcontractor cut percent"
          icon={{ ios: 'percent', android: 'percent', web: 'percent' }}
          hasError={tried && !!errors.cut}
        />
      </Field>

      <Field label="Who usually pays for fuel?">
        <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel="Who pays for fuel">
          {FUEL.map((o) => {
            const selected = data.dlFuelPaidBy === o.id;
            return (
              <Pressable
                key={o.id}
                onPress={() => update({ dlFuelPaidBy: o.id })}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={o.label}
                style={({ pressed }) => [styles.option, selected && styles.optionOn, pressed && styles.pressed]}>
                <Text style={[styles.optionText, selected && styles.optionTextOn]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Field>

      <Note>Each driver gets their own pay agreement, starting from these numbers. They accept it in the driver app.</Note>

      <Button
        label="Next"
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
  pressed: { opacity: 0.7 },
  options: { flexDirection: 'row', gap: 8 },
  option: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.field },
  optionOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  optionText: { color: C.text, fontSize: 15, fontWeight: '500' },
  optionTextOn: { color: C.primary, fontWeight: '700' },
});
