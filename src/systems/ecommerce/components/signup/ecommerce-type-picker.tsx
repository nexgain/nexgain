// Owner sign-up, NexGain E-commerce only: what kind of online business this is.
// "Other online store" lets them type their own. Types and their preset
// categories: src/systems/ecommerce/constants/ecommerce-types.ts.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Field, Icon, Input, SignupColors as C } from '@/components/signup/fields';
import type { SignupData } from '@/components/signup/types';
import { ECOMMERCE_TYPES, findEcommerceType, type EcommerceType } from '@/systems/ecommerce/constants/ecommerce-types';

const CATEGORY = 'Online Retail';

type Props = {
  data: SignupData;
  update: (changes: Partial<SignupData>) => void;
  hasError: boolean;
  error?: string | false;
};

export function EcommerceTypePicker({ data, update, hasError, error }: Props) {
  const chosen = findEcommerceType(data.ecType);

  function pick(type: EcommerceType) {
    const name = type.other ? '' : type.name;
    update({ ecType: type.id, industry: name ? { name, category: CATEGORY } : null, industryText: name });
  }

  function typeOwn(text: string) {
    update({ industryText: text, industry: text.trim() ? { name: text.trim(), category: CATEGORY } : null });
  }

  return (
    <Field label="What do you sell online?" error={error}>
      <View style={styles.grid} accessibilityRole="radiogroup">
        {ECOMMERCE_TYPES.map((t) => {
          const on = t.id === chosen?.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => pick(t)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${t.name}. ${t.hint}`}
              style={({ pressed }) => [styles.card, on && styles.cardOn, pressed && styles.pressed]}>
              <View style={[styles.cardIcon, on && styles.cardIconOn]}>
                <Icon name={t.icon} color={on ? C.onPrimary : C.primary} size={18} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.cardText} numberOfLines={2}>
                  {t.name}
                </Text>
                <Text style={styles.hint} numberOfLines={2}>
                  {t.hint}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {chosen?.other && (
        <Input
          value={data.industryText}
          onChangeText={typeOwn}
          placeholder="What you sell, e.g. Surfboards"
          accessibilityLabel="What you sell"
          maxLength={80}
          hasError={hasError && !data.industryText.trim()}
        />
      )}
    </Field>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: {
    flexGrow: 1,
    flexBasis: 220,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  cardOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  cardIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primarySoft },
  cardIconOn: { backgroundColor: C.primary },
  cardText: { color: C.text, fontSize: 14, fontWeight: '600' },
  hint: { color: C.textSecondary, fontSize: 12, lineHeight: 16 },
});
