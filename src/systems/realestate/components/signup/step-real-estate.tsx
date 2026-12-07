// Owner sign-up step 4, NexGain Real Estate only (in place of "Services"):
//   Option 1 "It's just me" (solo agent) or Option 2 "I run an agency with staff",
//   the default agency fee % (GST included) and, for agencies, the default
//   commission split (the agent's %). All changeable later in More › Real estate settings.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Field, Icon, Input, Note, SignupColors as C, type IconName } from '@/components/signup/fields';
import type { StepProps } from '@/components/signup/types';

const OPTIONS: { id: 'solo' | 'agency'; title: string; subtitle: string; icon: IconName }[] = [
  {
    id: 'solo',
    title: 'It’s just me',
    subtitle: 'A solo agent. Listings, leads, your fees, expenses and GST. No payroll or staff.',
    icon: { ios: 'person.fill', android: 'person', web: 'person' },
  },
  {
    id: 'agency',
    title: 'I run an agency with staff',
    subtitle: 'Agents and property managers, commission splits, rentals, payroll, super and STP.',
    icon: { ios: 'person.3.fill', android: 'groups', web: 'groups' },
  },
];

/** "2.2%" → 2.2; null if it isn't a number in range. */
export function parsePercent(text: string, max: number): number | null {
  const n = Number(text.replace(/[%\s]/g, ''));
  return text.trim() && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

export function StepRealEstate({ data, update, onNext }: StepProps) {
  const [tried, setTried] = useState(false);
  const agency = data.reMode === 'agency';
  const errors = {
    mode: !data.reMode && 'Choose how you work.',
    fee: parsePercent(data.reFeePercent, 20) === null && 'Enter your usual fee as a %, e.g. 2.2.',
    split: agency && parsePercent(data.reSplitPercent, 100) === null && 'Enter the agent’s share as a %, e.g. 40.',
  };

  return (
    <>
      <Field label="How do you work?" error={tried && errors.mode}>
        <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel="How do you work?">
          {OPTIONS.map((o) => {
            const selected = data.reMode === o.id;
            return (
              <Pressable
                key={o.id}
                onPress={() => update({ reMode: o.id })}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${o.title}. ${o.subtitle}`}
                style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.pressed]}>
                <View style={[styles.icon, selected && styles.iconSelected]}>
                  <Icon name={o.icon} color={selected ? C.onPrimary : C.primary} size={18} />
                </View>
                <View style={styles.text}>
                  <Text style={styles.title}>{o.title}</Text>
                  <Text style={styles.subtitle}>{o.subtitle}</Text>
                </View>
                {selected && <Icon name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} color={C.primary} size={20} />}
              </Pressable>
            );
          })}
        </View>
      </Field>

      <Field label="Your usual agency fee (%)" error={tried && errors.fee} hint="Including GST. Used for new listings; you can change it on each one.">
        <Input
          value={data.reFeePercent}
          onChangeText={(reFeePercent) => update({ reFeePercent })}
          placeholder="e.g. 2.2"
          keyboardType="decimal-pad"
          accessibilityLabel="Agency fee percent"
          icon={{ ios: 'percent', android: 'percent', web: 'percent' }}
          hasError={tried && !!errors.fee}
        />
      </Field>

      {agency && (
        <Field label="Default commission split (the agent’s %)" error={tried && errors.split} hint="The agent’s share of each sale’s agency fee. You can set a different split for each agent.">
          <Input
            value={data.reSplitPercent}
            onChangeText={(reSplitPercent) => update({ reSplitPercent })}
            placeholder="e.g. 40"
            keyboardType="decimal-pad"
            accessibilityLabel="Commission split percent"
            icon={{ ios: 'percent', android: 'percent', web: 'percent' }}
            hasError={tried && !!errors.split}
          />
        </Field>
      )}

      <Note>You can switch between these and change the numbers any time in More › Real estate settings.</Note>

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
  options: { gap: 10 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.field },
  optionSelected: { borderColor: C.primary, backgroundColor: C.primarySoft },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primarySoft },
  iconSelected: { backgroundColor: C.primary },
  text: { flex: 1, gap: 2 },
  title: { color: C.text, fontSize: 15, fontWeight: '600' },
  subtitle: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
});
