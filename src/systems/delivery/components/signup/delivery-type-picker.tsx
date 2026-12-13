// Owner sign-up, NexGain Delivery & Logistics only: what kind of delivery
// business this is (Parcel delivery, Courier, Freight...). "Other – enter my
// own" lets them type their own. The types live in constants/delivery-types.ts.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Field, Icon, Input, SignupColors as C } from '@/components/signup/fields';
import type { SignupData } from '@/components/signup/types';
import { DELIVERY_CATEGORY, DELIVERY_TYPES, findDeliveryType, type DeliveryType } from '@/systems/delivery/constants/delivery-types';

type Props = {
  data: SignupData;
  update: (changes: Partial<SignupData>) => void;
  hasError: boolean;
  error?: string | false;
};

const check = { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' } as const;

export function DeliveryTypePicker({ data, update, hasError, error }: Props) {
  const chosen = findDeliveryType(data.deliveryType);
  const [own, setOwn] = useState(chosen?.other ? data.industryText : '');

  function pick(type: DeliveryType) {
    const name = type.other ? own.trim() : type.name;
    update({ deliveryType: type.id, industry: name ? { name, category: DELIVERY_CATEGORY } : null, industryText: name });
  }

  function typeOwn(text: string) {
    setOwn(text);
    const name = text.trim();
    update({ industry: name ? { name, category: DELIVERY_CATEGORY } : null, industryText: name });
  }

  return (
    <Field label="What kind of deliveries do you do?" error={error}>
      <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Delivery business type">
        {DELIVERY_TYPES.map((t) => {
          const selected = chosen?.id === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => pick(t)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={t.hint ? `${t.name}. ${t.hint}` : t.name}
              style={({ pressed }) => [styles.row, selected && styles.rowOn, pressed && styles.pressed]}>
              <View style={styles.icon}>
                <Icon name={t.icon} color={C.primary} size={16} />
              </View>
              <View style={styles.text}>
                <Text style={styles.rowTitle}>{t.name}</Text>
                {!!t.hint && <Text style={styles.rowHint}>{t.hint}</Text>}
              </View>
              {selected && <Icon name={check} color={C.primary} size={20} />}
            </Pressable>
          );
        })}
      </View>
      {chosen?.other && (
        <Input
          value={own}
          onChangeText={typeOwn}
          placeholder="Your type of business, e.g. Medical courier"
          accessibilityLabel="Your type of delivery business"
          maxLength={80}
          hasError={hasError && !own.trim()}
        />
      )}
    </Field>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  list: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 56,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  rowOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  icon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primarySoft },
  text: { flex: 1, gap: 2 },
  rowTitle: { color: C.text, fontSize: 15, fontWeight: '500' },
  rowHint: { color: C.textSecondary, fontSize: 13 },
});
